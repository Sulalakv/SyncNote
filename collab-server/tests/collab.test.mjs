import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import WebSocket from 'ws';

import {
  createCollabServer,
  MSG_SYNC,
  MSG_AUTH_ERROR,
  MSG_SAVED_ACK,
  MSG_GENERATION_INVALIDATED,
  MSG_ROLE_UPDATED,
} from '../src/server.mjs';

function signTicket(payload, secret) {
  const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${hdr}.${body}`).digest('base64url');
  return `${hdr}.${body}.${sig}`;
}

function createMemoryPersistence() {
  const snapshots = new Map(); // noteId:gen -> { coveredSequence, stateB64 }
  const updates = new Map(); // noteId:gen -> [{ sequence, updateB64 }]
  return {
    snapshots,
    updates,
    async loadState(noteId, generation) {
      const key = `${noteId}:${generation}`;
      const snap = snapshots.get(key) || null;
      const list = updates.get(key) || [];
      const covered = snap ? snap.coveredSequence : 0;
      const tail = list.filter((u) => u.sequence > covered).map((u) => u.updateB64);
      const lastSeq = list.length ? list[list.length - 1].sequence : covered;
      return {
        note_id: noteId,
        generation,
        snapshot_b64: snap ? snap.stateB64 : null,
        covered_sequence: covered,
        updates_b64: tail,
        last_sequence: lastSeq,
      };
    },
    async appendUpdate(noteId, { generation, updateB64 }) {
      const key = `${noteId}:${generation}`;
      if (!updates.has(key)) updates.set(key, []);
      const list = updates.get(key);
      const sequence = list.length + 1;
      list.push({ sequence, updateB64 });
      return { sequence, generation, saved_at: new Date().toISOString() };
    },
    async saveSnapshot(noteId, { generation, coveredSequence, stateB64 }) {
      const key = `${noteId}:${generation}`;
      const entry = {
        id: crypto.randomUUID(),
        generation,
        coveredSequence,
        stateB64,
      };
      snapshots.set(key, entry);
      return entry;
    },
  };
}

function connectClient(url, doc) {
  const events = [];
  let ws;
  let syncedResolve;
  const synced = new Promise((r) => {
    syncedResolve = r;
  });

  const onUpdate = (u, origin) => {
    if (origin === 'remote') return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, u);
      ws.send(encoding.toUint8Array(enc));
    }
  };
  doc.on('update', onUpdate);

  const ready = new Promise((resolve, reject) => {
    ws = new WebSocket(url, { headers: { Origin: 'http://localhost:5173' } });
    ws.binaryType = 'arraybuffer';
    ws.on('open', () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));
      resolve();
    });
    ws.on('error', reject);
    ws.on('message', (data) => {
      const dec = decoding.createDecoder(new Uint8Array(data));
      const t = decoding.readVarUint(dec);
      if (t === MSG_SYNC) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        const st = syncProtocol.readSyncMessage(dec, enc, doc, 'remote');
        if (st === syncProtocol.messageYjsSyncStep2) syncedResolve();
        if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
      } else if (t === MSG_SAVED_ACK) {
        events.push({ type: 'saved', payload: JSON.parse(decoding.readVarString(dec)) });
      } else if (t === MSG_AUTH_ERROR) {
        events.push({ type: 'auth_error', code: decoding.readVarString(dec) });
      } else if (t === MSG_GENERATION_INVALIDATED) {
        events.push({ type: 'gen_invalidated', gen: decoding.readVarUint(dec) });
      } else if (t === MSG_ROLE_UPDATED) {
        events.push({ type: 'role_updated', role: decoding.readVarString(dec) });
      }
    });
  });

  return {
    ws: () => ws,
    ready,
    synced,
    events,
    destroy() {
      doc.off('update', onUpdate);
      if (ws) ws.close();
    },
  };
}

async function waitFor(fn, ms = 2000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out');
}

test('collab-server: hydration, saved ack, compaction, live revoke & generation invalidation', async () => {
  const ticketSecret = 'collab-test-ticket-secret';
  const internalSecret = 'collab-test-internal-secret';
  const persistence = createMemoryPersistence();

  const srv = createCollabServer({
    ticketSecret,
    internalSecret,
    persistence,
    allowedOrigins: ['http://localhost:5173'],
    compactEveryUpdates: 2,
  });
  const port = await srv.listen(0);
  const noteId = '11111111-1111-1111-1111-111111111111';
  const exp = Math.floor(Date.now() / 1000) + 120;

  // Origin enforcement check
  await assert.rejects(
    () =>
      new Promise((res, rej) => {
        const t = signTicket(
          { sub: 'u1', username: 'A', note_id: noteId, generation: 1, role: 'owner', typ: 'socket_ticket', exp },
          ticketSecret
        );
        const bad = new WebSocket(`ws://127.0.0.1:${port}/ws/notes/${noteId}?ticket=${t}`, {
          headers: { Origin: 'https://evil.example.com' },
        });
        bad.on('open', res);
        bad.on('error', rej);
      })
  );

  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const tA = signTicket(
    { sub: 'user-a', username: 'Alice', note_id: noteId, generation: 1, role: 'owner', typ: 'socket_ticket', exp },
    ticketSecret
  );
  const tB = signTicket(
    { sub: 'user-b', username: 'Bob', note_id: noteId, generation: 1, role: 'editor', typ: 'socket_ticket', exp },
    ticketSecret
  );

  const cA = connectClient(`ws://127.0.0.1:${port}/ws/notes/${noteId}?ticket=${tA}`, docA);
  const cB = connectClient(`ws://127.0.0.1:${port}/ws/notes/${noteId}?ticket=${tB}`, docB);
  await Promise.all([cA.ready, cB.ready]);
  await Promise.all([cA.synced, cB.synced]);

  // Two updates trigger durable ack + automatic compaction snapshot (compactEveryUpdates=2)
  docA.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')]);
  docA.getText('meta').insert(0, 'Hello');

  await waitFor(() => cA.events.some((e) => e.type === 'saved'));
  await waitFor(() => persistence.snapshots.has(`${noteId}:1`));

  // Live role downgrade for user-b -> editor to viewer
  const downgradeRes = await fetch(`http://127.0.0.1:${port}/internal/rooms/${noteId}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Internal-Secret': internalSecret },
    body: JSON.stringify({ user_id: 'user-b', new_role: 'viewer' }),
  });
  assert.equal(downgradeRes.status, 200);
  await waitFor(() => cB.events.some((e) => e.type === 'role_updated' && e.role === 'viewer'));

  // Now Bob is viewer -> subsequent edit must be blocked with read_only_violation
  docB.getText('meta').insert(0, 'BLOCKED ');
  await waitFor(() => cB.events.some((e) => e.type === 'auth_error' && e.code === 'read_only_violation'));

  // Generation invalidation closes active sockets cleanly
  const genRes = await fetch(
    `http://127.0.0.1:${port}/internal/rooms/${noteId}/invalidate-generation`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Secret': internalSecret },
      body: JSON.stringify({ new_generation: 2 }),
    }
  );
  assert.equal(genRes.status, 200);
  await waitFor(() => cA.events.some((e) => e.type === 'gen_invalidated' && e.gen === 2));

  cA.destroy();
  cB.destroy();
  await srv.close();
});
