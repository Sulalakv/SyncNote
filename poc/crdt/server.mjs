import crypto from 'node:crypto';
import http from 'node:http';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { WebSocketServer } from 'ws';

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_AUTH_ERROR = 3;

export function signTestTicket(payload, secret) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyTestTicket(token, secret) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid token format');
  }
  const [header, body, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid signature');
  }
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (payload.exp && Date.now() / 1000 > payload.exp) {
    throw new Error('Token expired');
  }
  return payload;
}

class Room {
  constructor(name, initialUpdates = [], onPersistUpdate = null) {
    this.name = name;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.conns = new Map(); // ws -> { userId, role, clientIds: Set<number> }
    this.onPersistUpdate = onPersistUpdate;

    for (const upd of initialUpdates) {
      Y.applyUpdate(this.doc, upd, 'hydration');
    }

    this.doc.on('update', (update, origin) => {
      if (origin === 'hydration') return;
      if (this.onPersistUpdate) {
        this.onPersistUpdate(this.name, update);
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const message = encoding.toUint8Array(encoder);

      for (const [conn] of this.conns) {
        if (conn !== origin && conn.readyState === 1) {
          conn.send(message);
        }
      }
    });

    this.awareness.on('update', ({ added, updated, removed }, origin) => {
      const changedClients = added.concat(updated, removed);
      if (origin && this.conns.has(origin)) {
        const meta = this.conns.get(origin);
        for (const id of added) meta.clientIds.add(id);
        for (const id of removed) meta.clientIds.delete(id);
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients)
      );
      const buf = encoding.toUint8Array(encoder);
      for (const [conn] of this.conns) {
        if (conn !== origin && conn.readyState === 1) {
          conn.send(buf);
        }
      }
    });
  }

  destroy() {
    this.awareness.destroy();
    this.doc.destroy();
  }
}

export function createCrdtPocServer({
  secret = 'poc-secret',
  maxMessageBytes = 512 * 1024,
  store = new Map(), // roomId -> Uint8Array[]
} = {}) {
  const rooms = new Map();

  function getOrCreateRoom(roomId) {
    let room = rooms.get(roomId);
    if (!room) {
      const saved = store.get(roomId) || [];
      room = new Room(roomId, saved, (id, update) => {
        if (!store.has(id)) store.set(id, []);
        store.get(id).push(new Uint8Array(update));
      });
      rooms.set(roomId, room);
    }
    return room;
  }

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: maxMessageBytes });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const match = url.pathname.match(/^\/ws\/notes\/([A-Za-z0-9_-]+)$/);
      if (!match) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      const noteId = match[1];
      const token = url.searchParams.get('ticket');
      const claims = verifyTestTicket(token, secret);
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

  wss.on('connection', (ws, _req, claims) => {
    const room = getOrCreateRoom(claims.note_id);
    const connMeta = {
      userId: claims.sub,
      role: claims.role,
      clientIds: new Set(),
      rejectedWrites: 0,
    };
    room.conns.set(ws, connMeta);

    // Send initial SyncStep1 to client
    const syncEnc = encoding.createEncoder();
    encoding.writeVarUint(syncEnc, MSG_SYNC);
    syncProtocol.writeSyncStep1(syncEnc, room.doc);
    ws.send(encoding.toUint8Array(syncEnc));

    // Send current awareness states
    const awarenessStates = room.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awEnc = encoding.createEncoder();
      encoding.writeVarUint(awEnc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEnc,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys()))
      );
      ws.send(encoding.toUint8Array(awEnc));
    }

    ws.on('message', (data, isBinary) => {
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
        const decoder = decoding.createDecoder(buf);
        const messageType = decoding.readVarUint(decoder);

        if (messageType === MSG_SYNC) {
          // Peek sub-type to enforce role gate before mutating Y.Doc
          const syncMessageType = decoding.readVarUint(decoder);
          const isWriteFrame =
            syncMessageType === syncProtocol.messageYjsSyncStep2 ||
            syncMessageType === syncProtocol.messageYjsUpdate;

          if (isWriteFrame && connMeta.role === 'viewer') {
            // Check if SyncStep2 actually carries non-empty update bytes
            const payload = decoding.readVarUint8Array(decoder);
            const hasMutations = payload.byteLength > 2;
            if (syncMessageType === syncProtocol.messageYjsUpdate || hasMutations) {
              connMeta.rejectedWrites += 1;
              const errEnc = encoding.createEncoder();
              encoding.writeVarUint(errEnc, MSG_AUTH_ERROR);
              encoding.writeVarString(errEnc, 'read_only_violation');
              ws.send(encoding.toUint8Array(errEnc));
              return;
            }
          }

          // Rewind decoder to after messageType so y-protocols reads sub-type cleanly
          const fullDecoder = decoding.createDecoder(buf);
          decoding.readVarUint(fullDecoder);
          const replyEnc = encoding.createEncoder();
          encoding.writeVarUint(replyEnc, MSG_SYNC);
          syncProtocol.readSyncMessage(fullDecoder, replyEnc, room.doc, ws);
          if (encoding.length(replyEnc) > 1) {
            ws.send(encoding.toUint8Array(replyEnc));
          }
        } else if (messageType === MSG_AWARENESS) {
          const update = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
        } else {
          ws.close(1003, 'Unknown message type');
        }
      } catch {
        ws.close(1007, 'Malformed Yjs frame');
      }
    });

    ws.on('error', () => {
      // Handled cleanly (e.g. WS_ERR_UNSUPPORTED_MESSAGE_LENGTH)
    });

    ws.on('close', () => {
      const meta = room.conns.get(ws);
      room.conns.delete(ws);
      if (meta && meta.clientIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(
          room.awareness,
          Array.from(meta.clientIds),
          null
        );
      }
      if (room.conns.size === 0) {
        room.destroy();
        rooms.delete(claims.note_id);
      }
    });
  });

  return {
    server,
    wss,
    rooms,
    store,
    async listen(port = 0) {
      await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
      return server.address().port;
    },
    async close() {
      for (const ws of wss.clients) {
        ws.terminate();
      }
      for (const room of rooms.values()) {
        room.destroy();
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
