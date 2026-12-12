import crypto from 'node:crypto';
import http from 'node:http';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { WebSocketServer } from 'ws';

import { extractPlainTextFromYDoc } from './yjsExtract.mjs';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_QUERY_AWARENESS = 2;
export const MSG_AUTH_ERROR = 3;
export const MSG_SAVED_ACK = 4;
export const MSG_GENERATION_INVALIDATED = 5;
export const MSG_ROLE_UPDATED = 6;

export function verifySocketTicket(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed ticket');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  if (header.alg !== 'HS256') throw new Error('Unsupported ticket algorithm');

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid ticket signature');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (payload.typ !== 'socket_ticket' || !payload.sub || !payload.note_id) {
    throw new Error('Invalid ticket claims');
  }
  if (!payload.exp || Date.now() / 1000 > payload.exp) {
    throw new Error('Ticket expired');
  }
  return payload;
}

export function createHttpPersistenceAdapter({ apiBaseUrl, internalSecret }) {
  const base = apiBaseUrl.replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json',
    'X-Internal-Secret': internalSecret,
  };

  return {
    async loadState(noteId, generation) {
      const res = await fetch(
        `${base}/internal/collab/notes/${encodeURIComponent(noteId)}/state?generation=${generation}`,
        { headers: { 'X-Internal-Secret': internalSecret } }
      );
      if (!res.ok) {
        const err = new Error(`Failed to load note state (${res.status})`);
        err.status = res.status;
        throw err;
      }
      return res.json();
    },

    async appendUpdate(noteId, { generation, updateB64, actorId, plainTextPreview }) {
      const res = await fetch(
        `${base}/internal/collab/notes/${encodeURIComponent(noteId)}/updates`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            generation,
            update_b64: updateB64,
            actor_id: actorId,
            plain_text_preview: plainTextPreview,
          }),
        }
      );
      if (!res.ok) {
        const err = new Error(`Failed to append update (${res.status})`);
        err.status = res.status;
        throw err;
      }
      return res.json();
    },

    async saveSnapshot(
      noteId,
      { generation, coveredSequence, stateB64, plainTextPreview, label, isHistoryCheckpoint, createdBy }
    ) {
      const res = await fetch(
        `${base}/internal/collab/notes/${encodeURIComponent(noteId)}/snapshots`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            generation,
            covered_sequence: coveredSequence,
            state_b64: stateB64,
            plain_text_preview: plainTextPreview,
            label: label ?? null,
            is_history_checkpoint: Boolean(isHistoryCheckpoint),
            created_by: createdBy ?? null,
          }),
        }
      );
      if (!res.ok) {
        const err = new Error(`Failed to save snapshot (${res.status})`);
        err.status = res.status;
        throw err;
      }
      return res.json();
    },
  };
}

class CollabRoom {
  constructor({ noteId, generation, persistence, snapshotIntervalMs = 30_000, compactEveryUpdates = 25 }) {
    this.noteId = noteId;
    this.generation = generation;
    this.persistence = persistence;
    this.snapshotIntervalMs = snapshotIntervalMs;
    this.compactEveryUpdates = compactEveryUpdates;

    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.conns = new Map(); // ws -> { userId, username, role, clientIds: Set<number> }
    this.lastSequence = 0;
    this.updatesSinceSnapshot = 0;
    this.hydratingPromise = null;
    this.hydrated = false;
    this.persistChain = Promise.resolve();
    this.destroyed = false;

    this.compactTimer = setInterval(() => {
      if (this.updatesSinceSnapshot > 0) {
        this.enqueueSnapshot({ isHistoryCheckpoint: false }).catch(() => {});
      }
    }, this.snapshotIntervalMs);
    if (typeof this.compactTimer.unref === 'function') {
      this.compactTimer.unref();
    }

    this.doc.on('update', (update, origin) => {
      if (origin === 'hydration' || this.destroyed) return;

      // Broadcast binary update to other active room participants immediately
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const broadcastBuf = encoding.toUint8Array(encoder);

      for (const [conn] of this.conns) {
        if (conn !== origin && conn.readyState === 1) {
          conn.send(broadcastBuf);
        }
      }

      // Enqueue durable append in strict sequential order
      const senderMeta = this.conns.get(origin);
      const actorId = senderMeta?.userId ?? null;
      const updateB64 = Buffer.from(update).toString('base64');
      const plainTextPreview = extractPlainTextFromYDoc(this.doc);

      this.persistChain = this.persistChain
        .then(async () => {
          if (this.destroyed) return;
          const saved = await this.persistence.appendUpdate(this.noteId, {
            generation: this.generation,
            updateB64,
            actorId,
            plainTextPreview,
          });
          this.lastSequence = saved.sequence;
          this.updatesSinceSnapshot += 1;

          // Notify sender & room of durable persistence
          const ackEnc = encoding.createEncoder();
          encoding.writeVarUint(ackEnc, MSG_SAVED_ACK);
          encoding.writeVarString(
            ackEnc,
            JSON.stringify({
              sequence: saved.sequence,
              generation: saved.generation,
              saved_at: saved.saved_at,
            })
          );
          const ackBuf = encoding.toUint8Array(ackEnc);
          for (const [conn] of this.conns) {
            if (conn.readyState === 1) {
              conn.send(ackBuf);
            }
          }

          if (this.updatesSinceSnapshot >= this.compactEveryUpdates) {
            await this.saveSnapshotNow({ isHistoryCheckpoint: false, createdBy: actorId });
          }
        })
        .catch((err) => {
          if (err?.status === 409) {
            this.invalidateGeneration(this.generation + 1);
          }
        });
    });

    this.awareness.on('update', ({ added, updated, removed }, origin) => {
      const changed = added.concat(updated, removed);
      if (origin && this.conns.has(origin)) {
        const meta = this.conns.get(origin);
        for (const id of added) meta.clientIds.add(id);
        for (const id of removed) meta.clientIds.delete(id);
      }
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        enc,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed)
      );
      const buf = encoding.toUint8Array(enc);
      for (const [conn] of this.conns) {
        if (conn !== origin && conn.readyState === 1) {
          conn.send(buf);
        }
      }
    });
  }

  async hydrate() {
    if (this.hydrated) return;
    if (!this.hydratingPromise) {
      this.hydratingPromise = (async () => {
        const state = await this.persistence.loadState(this.noteId, this.generation);
        if (state.snapshot_b64) {
          const snapBytes = new Uint8Array(Buffer.from(state.snapshot_b64, 'base64'));
          if (snapBytes.byteLength > 0) {
            Y.applyUpdate(this.doc, snapBytes, 'hydration');
          }
        }
        for (const updB64 of state.updates_b64 || []) {
          const updBytes = new Uint8Array(Buffer.from(updB64, 'base64'));
          if (updBytes.byteLength > 0) {
            Y.applyUpdate(this.doc, updBytes, 'hydration');
          }
        }
        this.lastSequence = state.last_sequence || 0;
        this.hydrated = true;
      })();
    }
    return this.hydratingPromise;
  }

  async saveSnapshotNow({ isHistoryCheckpoint = false, label = null, createdBy = null } = {}) {
    const stateBytes = Y.encodeStateAsUpdate(this.doc);
    const stateB64 = Buffer.from(stateBytes).toString('base64');
    const plainTextPreview = extractPlainTextFromYDoc(this.doc);
    const saved = await this.persistence.saveSnapshot(this.noteId, {
      generation: this.generation,
      coveredSequence: this.lastSequence,
      stateB64,
      plainTextPreview,
      label,
      isHistoryCheckpoint,
      createdBy,
    });
    this.updatesSinceSnapshot = 0;
    return saved;
  }

  enqueueSnapshot(opts = {}) {
    this.persistChain = this.persistChain.then(() => this.saveSnapshotNow(opts));
    return this.persistChain;
  }

  invalidateGeneration(newGeneration) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, MSG_GENERATION_INVALIDATED);
    encoding.writeVarUint(enc, newGeneration);
    const msg = encoding.toUint8Array(enc);
    for (const [conn] of this.conns) {
      if (conn.readyState === 1) {
        conn.send(msg);
        conn.close(4409, 'generation_invalidated');
      }
    }
  }

  revokeUser(userId, newRole = null) {
    for (const [conn, meta] of this.conns) {
      if (meta.userId !== userId) continue;
      if (newRole && (newRole === 'editor' || newRole === 'viewer')) {
        meta.role = newRole;
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_ROLE_UPDATED);
        encoding.writeVarString(enc, newRole);
        if (conn.readyState === 1) conn.send(encoding.toUint8Array(enc));
      } else {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_AUTH_ERROR);
        encoding.writeVarString(enc, 'access_revoked');
        if (conn.readyState === 1) {
          conn.send(encoding.toUint8Array(enc));
          conn.close(4403, 'access_revoked');
        }
      }
    }
  }

  async destroy() {
    if (this.destroyed) return;
    clearInterval(this.compactTimer);
    try {
      await this.persistChain;
      if (this.updatesSinceSnapshot > 0) {
        await this.saveSnapshotNow({ isHistoryCheckpoint: false });
      }
    } catch {
      // Best-effort flush on teardown
    }
    this.destroyed = true;
    this.awareness.destroy();
    this.doc.destroy();
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export function createCollabServer({
  ticketSecret,
  internalSecret,
  persistence,
  allowedOrigins = [],
  maxMessageBytes = 512 * 1024,
  snapshotIntervalMs = 30_000,
  compactEveryUpdates = 25,
}) {
  const rooms = new Map(); // `${noteId}:${generation}` -> CollabRoom

  function getRoom(noteId, generation) {
    const key = `${noteId}:${generation}`;
    let room = rooms.get(key);
    if (!room) {
      room = new CollabRoom({
        noteId,
        generation,
        persistence,
        snapshotIntervalMs,
        compactEveryUpdates,
      });
      rooms.set(key, room);
    }
    return room;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy', active_rooms: rooms.size }));
      return;
    }

    // Internal control endpoints called by FastAPI
    if (url.pathname.startsWith('/internal/rooms/')) {
      const provided = req.headers['x-internal-secret'];
      if (!provided || provided !== internalSecret) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Unauthorized' }));
        return;
      }

      const revokeMatch = url.pathname.match(/^\/internal\/rooms\/([A-Za-z0-9-]+)\/revoke$/);
      const genMatch = url.pathname.match(
        /^\/internal\/rooms\/([A-Za-z0-9-]+)\/invalidate-generation$/
      );
      const ckptMatch = url.pathname.match(/^\/internal\/rooms\/([A-Za-z0-9-]+)\/checkpoint$/);

      try {
        const body = await readJsonBody(req);
        if (revokeMatch && req.method === 'POST') {
          const noteId = revokeMatch[1];
          for (const room of rooms.values()) {
            if (room.noteId === noteId) {
              room.revokeUser(body.user_id, body.new_role ?? null);
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (genMatch && req.method === 'POST') {
          const noteId = genMatch[1];
          const newGen = Number(body.new_generation || 0);
          for (const [key, room] of rooms.entries()) {
            if (room.noteId === noteId && room.generation < newGen) {
              room.invalidateGeneration(newGen);
              await room.destroy();
              rooms.delete(key);
            }
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (ckptMatch && req.method === 'POST') {
          const noteId = ckptMatch[1];
          const generation = Number(body.generation || 1);
          const room = rooms.get(`${noteId}:${generation}`);
          if (!room) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ detail: 'Room not active' }));
            return;
          }
          const saved = await room.enqueueSnapshot({
            isHistoryCheckpoint: true,
            label: body.label || 'Manual checkpoint',
            createdBy: body.created_by ?? null,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(saved));
          return;
        }
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'Bad request' }));
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'Not found' }));
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes });

  server.on('upgrade', (req, socket, head) => {
    try {
      const origin = req.headers.origin;
      if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const url = new URL(req.url || '/', 'http://localhost');
      const match = url.pathname.match(/^\/ws\/notes\/([A-Za-z0-9-]+)$/);
      if (!match) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const noteId = match[1];
      const ticket = url.searchParams.get('ticket');
      const claims = verifySocketTicket(ticket, ticketSecret);
      if (claims.note_id !== noteId) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, claims);
      });
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', async (ws, _req, claims) => {
    const roomKey = `${claims.note_id}:${claims.generation}`;
    const room = getRoom(claims.note_id, claims.generation);
    const meta = {
      userId: claims.sub,
      username: claims.username || 'User',
      role: claims.role,
      clientIds: new Set(),
    };
    room.conns.set(ws, meta);

    ws.on('error', () => {});

    // Buffer incoming messages until hydration finishes so early SyncStep1 isn't lost
    const pendingMessages = [];
    const earlyListener = (data, isBinary) => {
      pendingMessages.push([data, isBinary]);
    };
    ws.on('message', earlyListener);

    try {
      await room.hydrate();
    } catch (err) {
      ws.off('message', earlyListener);
      room.conns.delete(ws);
      ws.close(err?.status === 409 ? 4409 : 1011, err?.status === 409 ? 'stale_generation' : 'hydration_failed');
      if (room.conns.size === 0) {
        await room.destroy();
        rooms.delete(roomKey);
      }
      return;
    }

    if (ws.readyState !== 1) {
      room.conns.delete(ws);
      return;
    }

    // Send initial SyncStep1 + existing Awareness
    const syncEnc = encoding.createEncoder();
    encoding.writeVarUint(syncEnc, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEnc, room.doc);
    ws.send(encoding.toUint8Array(syncEnc));

    const awStates = room.awareness.getStates();
    if (awStates.size > 0) {
      const awEnc = encoding.createEncoder();
      encoding.writeVarUint(awEnc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEnc,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awStates.keys()))
      );
      ws.send(encoding.toUint8Array(awEnc));
    }

    const handleFrame = (data, isBinary) => {
      if (!isBinary) {
        ws.close(1003, 'Binary frames required');
        return;
      }
      const buf = new Uint8Array(data);
      if (buf.byteLength > maxMessageBytes) {
        ws.close(1009, 'Frame too large');
        return;
      }
      try {
        const dec = decoding.createDecoder(buf);
        const msgType = decoding.readVarUint(dec);

        if (msgType === MSG_SYNC) {
          const syncType = decoding.readVarUint(dec);
          const isWrite =
            syncType === syncProtocol.messageYjsSyncStep2 ||
            syncType === syncProtocol.messageYjsUpdate;

          if (isWrite && meta.role === 'viewer') {
            const payload = decoding.readVarUint8Array(dec);
            const hasMutations = payload.byteLength > 2;
            if (syncType === syncProtocol.messageYjsUpdate || hasMutations) {
              const errEnc = encoding.createEncoder();
              encoding.writeVarUint(errEnc, MSG_AUTH_ERROR);
              encoding.writeVarString(errEnc, 'read_only_violation');
              ws.send(encoding.toUint8Array(errEnc));
              return;
            }
          }

          const fullDec = decoding.createDecoder(buf);
          decoding.readVarUint(fullDec);
          const replyEnc = encoding.createEncoder();
          encoding.writeVarUint(replyEnc, MSG_SYNC);
          syncProtocol.readSyncMessage(fullDec, replyEnc, room.doc, ws);
          if (encoding.length(replyEnc) > 1) {
            ws.send(encoding.toUint8Array(replyEnc));
          }
        } else if (msgType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(dec);
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        } else if (msgType === MSG_QUERY_AWARENESS) {
          const states = room.awareness.getStates();
          if (states.size > 0) {
            const awEnc = encoding.createEncoder();
            encoding.writeVarUint(awEnc, MSG_AWARENESS);
            encoding.writeVarUint8Array(
              awEnc,
              awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(states.keys()))
            );
            ws.send(encoding.toUint8Array(awEnc));
          }
        }
      } catch {
        ws.close(1007, 'Malformed frame');
      }
    };

    ws.off('message', earlyListener);
    for (const [data, isBinary] of pendingMessages) {
      handleFrame(data, isBinary);
    }
    ws.on('message', handleFrame);

    ws.on('close', async () => {
      room.conns.delete(ws);
      if (meta.clientIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(
          room.awareness,
          Array.from(meta.clientIds),
          null
        );
      }
      if (room.conns.size === 0) {
        await room.destroy();
        rooms.delete(roomKey);
      }
    });
  });

  return {
    server,
    wss,
    rooms,
    async listen(port = 8001, host = '127.0.0.1') {
      await new Promise((resolve) => server.listen(port, host, resolve));
      return server.address().port;
    },
    async close() {
      for (const ws of wss.clients) {
        ws.terminate();
      }
      for (const room of rooms.values()) {
        await room.destroy();
      }
      rooms.clear();
      await new Promise((resolve) => wss.close(resolve));
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
