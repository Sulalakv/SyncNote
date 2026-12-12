import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import WebSocket from 'ws';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';

import {
  createCrdtPocServer,
  signTestTicket,
  MSG_SYNC,
  MSG_AWARENESS,
  MSG_AUTH_ERROR,
} from './server.mjs';

// Setup minimal DOM for TipTap headless tests
const dom = new JSDOM('<!doctype html><html><body></body></html>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.Node = dom.window.Node;
globalThis.DOMParser = dom.window.DOMParser;
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
test.after(() => dom.window.close());

function createYjsWsClient(url, doc) {
  const awareness = new awarenessProtocol.Awareness(doc);
  const authErrors = [];
  let ws = null;
  let syncedResolve;
  const synced = new Promise((res) => {
    syncedResolve = res;
  });

  const onDocUpdate = (update, origin) => {
    if (origin === 'remote') return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      ws.send(encoding.toUint8Array(enc));
    }
  };
  doc.on('update', onDocUpdate);

  const onAwarenessUpdate = ({ added, updated, removed }, origin) => {
    if (origin === 'remote') return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const changed = added.concat(updated, removed);
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        enc,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
      );
      ws.send(encoding.toUint8Array(enc));
    }
  };
  awareness.on('update', onAwarenessUpdate);

  function connect() {
    return new Promise((resolve, reject) => {
      ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      ws.on('open', () => {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        syncProtocol.writeSyncStep1(enc, doc);
        ws.send(encoding.toUint8Array(enc));

        // Send initial local awareness
        const awEnc = encoding.createEncoder();
        encoding.writeVarUint(awEnc, MSG_AWARENESS);
        encoding.writeVarUint8Array(
          awEnc,
          awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID])
        );
        ws.send(encoding.toUint8Array(awEnc));
        resolve();
      });
      ws.on('error', reject);
      ws.on('message', (data) => {
        const buf = new Uint8Array(data);
        const dec = decoding.createDecoder(buf);
        const msgType = decoding.readVarUint(dec);
        if (msgType === MSG_SYNC) {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, MSG_SYNC);
          const syncType = syncProtocol.readSyncMessage(dec, enc, doc, 'remote');
          if (syncType === syncProtocol.messageYjsSyncStep2) {
            syncedResolve();
          }
          if (encoding.length(enc) > 1) {
            ws.send(encoding.toUint8Array(enc));
          }
        } else if (msgType === MSG_AWARENESS) {
          const upd = decoding.readVarUint8Array(dec);
          awarenessProtocol.applyAwarenessUpdate(awareness, upd, 'remote');
        } else if (msgType === MSG_AUTH_ERROR) {
          authErrors.push(decoding.readVarString(dec));
        }
      });
    });
  }

  function disconnect() {
    if (ws) {
      ws.close();
      ws = null;
    }
  }

  function destroy() {
    doc.off('update', onDocUpdate);
    awareness.off('update', onAwarenessUpdate);
    awareness.destroy();
    disconnect();
  }

  return { doc, awareness, authErrors, synced, connect, disconnect, destroy };
}

function createTipTap(doc) {
  return new Editor({
    extensions: [
      StarterKit.configure({ history: false }),
      Collaboration.configure({ document: doc }),
    ],
  });
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

test('1. TipTap + Yjs simultaneous edits, formatting, awareness, and convergence', async () => {
  const secret = 'test-secret';
  const srv = createCrdtPocServer({ secret });
  const port = await srv.listen();

  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const edA = createTipTap(docA);
  const edB = createTipTap(docB);

  const ticketA = signTestTicket({ sub: 'u1', note_id: 'note-1', role: 'owner' }, secret);
  const ticketB = signTestTicket({ sub: 'u2', note_id: 'note-1', role: 'editor' }, secret);

  const clientA = createYjsWsClient(`ws://127.0.0.1:${port}/ws/notes/note-1?ticket=${ticketA}`, docA);
  const clientB = createYjsWsClient(`ws://127.0.0.1:${port}/ws/notes/note-1?ticket=${ticketB}`, docB);

  clientA.awareness.setLocalStateField('user', { name: 'Alice', color: '#203C59' });
  clientB.awareness.setLocalStateField('user', { name: 'Bob', color: '#16845B' });

  await Promise.all([clientA.connect(), clientB.connect()]);
  await Promise.all([clientA.synced, clientB.synced]);

  // Seed initial heading from Alice
  edA.commands.setContent('<h1>Project Plan</h1><p>Initial paragraph.</p>');
  await waitFor(() => edB.getHTML().includes('Initial paragraph.'));

  // Simultaneous edits: Alice inserts bold text at start, Bob appends bullet list
  edA.chain().setTextSelection(1).toggleBold().insertContent('URGENT ').run();
  edB.chain().setTextSelection(edB.state.doc.content.size).insertContent('<p>Action item</p>').run();

  await waitFor(() => edA.getHTML() === edB.getHTML());
  assert.equal(edA.getHTML(), edB.getHTML());
  assert.ok(edA.getHTML().includes('URGENT'));
  assert.ok(edA.getHTML().includes('Action item'));

  // Awareness verified across peers
  await waitFor(() => clientA.awareness.getStates().size === 2 && clientB.awareness.getStates().size === 2);

  edA.destroy();
  edB.destroy();
  clientA.destroy();
  clientB.destroy();
  await srv.close();
});

test('2. Duplicate & out-of-order updates, offline edit merge, late join, and server restart persistence', async () => {
  const secret = 'test-secret';
  const sharedStore = new Map();
  let srv = createCrdtPocServer({ secret, store: sharedStore });
  let port = await srv.listen();

  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const edA = createTipTap(docA);
  const edB = createTipTap(docB);

  const ticketA = signTestTicket({ sub: 'u1', note_id: 'note-2', role: 'owner' }, secret);
  const ticketB = signTestTicket({ sub: 'u2', note_id: 'note-2', role: 'editor' }, secret);

  const clientA = createYjsWsClient(`ws://127.0.0.1:${port}/ws/notes/note-2?ticket=${ticketA}`, docA);
  let clientB = createYjsWsClient(`ws://127.0.0.1:${port}/ws/notes/note-2?ticket=${ticketB}`, docB);

  await Promise.all([clientA.connect(), clientB.connect()]);
  await Promise.all([clientA.synced, clientB.synced]);

  edA.commands.setContent('<p>Base</p>');
  await waitFor(() => edB.getText() === 'Base');

  // Disconnect B -> offline concurrent edits on both A and B
  clientB.destroy();
  edA.commands.insertContent(' + OnlineA');
  edB.commands.insertContent(' + OfflineB');

  // Reconnect B -> state-vector recovery merges both without loss
  clientB = createYjsWsClient(`ws://127.0.0.1:${port}/ws/notes/note-2?ticket=${ticketB}`, docB);
  await clientB.connect();
  await waitFor(() => edA.getHTML() === edB.getHTML());
  assert.ok(edA.getText().includes('OnlineA'));
  assert.ok(edA.getText().includes('OfflineB'));

  // Duplicate & out-of-order raw update resilience on a standalone Y.Doc
  const rawUpdates = [];
  const captureDoc = new Y.Doc();
  captureDoc.on('update', (u) => rawUpdates.push(u));
  captureDoc.getText('t').insert(0, 'First ');
  captureDoc.getText('t').insert(6, 'Second');
  const reorderedDoc = new Y.Doc();
  // Apply out-of-order and duplicated
  Y.applyUpdate(reorderedDoc, rawUpdates[1]);
  Y.applyUpdate(reorderedDoc, rawUpdates[0]);
  Y.applyUpdate(reorderedDoc, rawUpdates[1]);
  assert.equal(reorderedDoc.getText('t').toString(), 'First Second');

  // Late join before restart
  const docC = new Y.Doc();
  const edC = createTipTap(docC);
  const ticketC = signTestTicket({ sub: 'u3', note_id: 'note-2', role: 'viewer' }, secret);
  const clientC = createYjsWsClient(`ws://127.0.0.1:${port}/ws/notes/note-2?ticket=${ticketC}`, docC);
  await clientC.connect();
  await waitFor(() => edC.getHTML() === edA.getHTML());

  // Restart server cleanly (hydrates from sharedStore)
  const expectedHtml = edA.getHTML();
  clientA.destroy();
  clientB.destroy();
  clientC.destroy();
  await srv.close();

  srv = createCrdtPocServer({ secret, store: sharedStore });
  port = await srv.listen();

  const docAfterRestart = new Y.Doc();
  const edAfterRestart = createTipTap(docAfterRestart);
  const clientAfter = createYjsWsClient(
    `ws://127.0.0.1:${port}/ws/notes/note-2?ticket=${ticketA}`,
    docAfterRestart
  );
  await clientAfter.connect();
  await waitFor(() => edAfterRestart.getHTML() === expectedHtml);
  assert.equal(edAfterRestart.getHTML(), expectedHtml);

  edA.destroy();
  edB.destroy();
  edC.destroy();
  edAfterRestart.destroy();
  clientAfter.destroy();
  await srv.close();
});

test('3. Security gates: unauthenticated rejected, viewer writes blocked, oversized frames closed', async () => {
  const secret = 'test-secret';
  const srv = createCrdtPocServer({ secret, maxMessageBytes: 2048 });
  const port = await srv.listen();

  // 1) Missing/invalid ticket fails handshake
  await assert.rejects(
    () =>
      new Promise((resolve, reject) => {
        const badWs = new WebSocket(`ws://127.0.0.1:${port}/ws/notes/note-sec?ticket=bad`);
        badWs.on('open', resolve);
        badWs.on('error', reject);
      })
  );

  // 2) Owner seeds document, Viewer connects and tries to inject update
  const ownerDoc = new Y.Doc();
  const ownerEd = createTipTap(ownerDoc);
  const ownerTicket = signTestTicket({ sub: 'owner1', note_id: 'note-sec', role: 'owner' }, secret);
  const ownerClient = createYjsWsClient(
    `ws://127.0.0.1:${port}/ws/notes/note-sec?ticket=${ownerTicket}`,
    ownerDoc
  );
  await ownerClient.connect();
  await ownerClient.synced;
  ownerEd.commands.setContent('<p>Protected text</p>');

  const viewerDoc = new Y.Doc();
  const viewerEd = createTipTap(viewerDoc);
  const viewerTicket = signTestTicket({ sub: 'viewer1', note_id: 'note-sec', role: 'viewer' }, secret);
  const viewerClient = createYjsWsClient(
    `ws://127.0.0.1:${port}/ws/notes/note-sec?ticket=${viewerTicket}`,
    viewerDoc
  );
  await viewerClient.connect();
  await waitFor(() => viewerEd.getText() === 'Protected text');

  // Viewer attempts malicious mutation via local Y.Doc update
  viewerEd.commands.setContent('<p>HACKED BY VIEWER</p>');
  await waitFor(() => viewerClient.authErrors.includes('read_only_violation'));
  await new Promise((r) => setTimeout(r, 80));

  // Owner and server doc must remain completely untouched
  assert.equal(ownerEd.getText(), 'Protected text');
  const room = srv.rooms.get('note-sec');
  assert.ok(room);
  assert.equal(room.doc.getXmlFragment('default').toJSON().includes('HACKED'), false);

  // 3) Oversized frame is rejected
  const oversizedWs = new WebSocket(
    `ws://127.0.0.1:${port}/ws/notes/note-sec?ticket=${ownerTicket}`
  );
  await new Promise((res) => oversizedWs.on('open', res));
  const closeCode = await new Promise((res) => {
    oversizedWs.on('close', (code) => res(code));
    oversizedWs.on('error', () => {});
    oversizedWs.send(new Uint8Array(4096));
  });
  assert.ok([1009, 1006].includes(closeCode));

  ownerEd.destroy();
  viewerEd.destroy();
  ownerClient.destroy();
  viewerClient.destroy();
  await srv.close();
});
