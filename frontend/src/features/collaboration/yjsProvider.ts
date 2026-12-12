import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { IndexeddbPersistence } from 'y-indexeddb';

import type { RoleType, SocketTicketResponse } from '../../types/api';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_AUTH_ERROR = 3;
const MSG_SAVED_ACK = 4;
const MSG_GENERATION_INVALIDATED = 5;
const MSG_ROLE_UPDATED = 6;

export type SyncConnectionState =
  | 'connecting'
  | 'connected_syncing'
  | 'synced'
  | 'saved'
  | 'offline'
  | 'revoked'
  | 'generation_invalidated';

export interface OnlineParticipant {
  clientId: number;
  userId: string;
  name: string;
  color: string;
  role: RoleType;
}

export interface SyncStatusSnapshot {
  state: SyncConnectionState;
  lastSavedAt: string | null;
  errorMessage: string | null;
  participants: OnlineParticipant[];
}

const PALETTE = ['#203C59', '#16845B', '#B7791F', '#7C3AED', '#0369A1', '#BE123C'];

export function pickUserColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

export async function clearUserIndexedDbCaches(userId: string): Promise<void> {
  if (typeof indexedDB === 'undefined' || !('databases' in indexedDB)) return;
  try {
    const dbs = await indexedDB.databases();
    const prefix = `syncnote:${userId}:`;
    for (const db of dbs) {
      if (db.name && db.name.startsWith(prefix)) {
        indexedDB.deleteDatabase(db.name);
      }
    }
  } catch {
    // Ignore browsers where indexedDB.databases() is restricted
  }
}

export class SyncNoteYjsProvider {
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  readonly noteId: string;
  readonly generation: number;
  readonly userId: string;

  private fetchTicket: () => Promise<SocketTicketResponse>;
  private onStatus: (snapshot: SyncStatusSnapshot) => void;
  private onRoleChanged: (role: RoleType) => void;
  private onGenerationInvalidated: (newGeneration: number) => void;

  private ws: WebSocket | null = null;
  private idb: IndexeddbPersistence | null = null;
  private destroyed = false;
  private reconnectTimer: number | null = null;
  private backoffMs = 800;
  private state: SyncConnectionState = 'connecting';
  private lastSavedAt: string | null = null;
  private errorMessage: string | null = null;
  private hasSyncedOnce = false;

  constructor(opts: {
    noteId: string;
    generation: number;
    userId: string;
    username: string;
    role: RoleType;
    fetchTicket: () => Promise<SocketTicketResponse>;
    onStatus: (snapshot: SyncStatusSnapshot) => void;
    onRoleChanged: (role: RoleType) => void;
    onGenerationInvalidated: (newGeneration: number) => void;
  }) {
    this.noteId = opts.noteId;
    this.generation = opts.generation;
    this.userId = opts.userId;
    this.fetchTicket = opts.fetchTicket;
    this.onStatus = opts.onStatus;
    this.onRoleChanged = opts.onRoleChanged;
    this.onGenerationInvalidated = opts.onGenerationInvalidated;

    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalStateField('user', {
      userId: opts.userId,
      name: opts.username,
      color: pickUserColor(opts.userId),
      role: opts.role,
    });

    // Scoped local offline persistence by user, note, and generation
    const idbKey = `syncnote:${opts.userId}:${opts.noteId}:gen-${opts.generation}`;
    this.idb = new IndexeddbPersistence(idbKey, this.doc);

    this.doc.on('update', this.handleDocUpdate);
    this.awareness.on('update', this.handleAwarenessUpdate);
    window.addEventListener('online', this.handleBrowserOnline);
    window.addEventListener('offline', this.handleBrowserOffline);

    void this.connect();
  }

  private emitStatus() {
    const participants: OnlineParticipant[] = [];
    this.awareness.getStates().forEach((st, clientId) => {
      const usr = st?.user;
      if (usr?.name) {
        participants.push({
          clientId,
          userId: String(usr.userId || clientId),
          name: String(usr.name),
          color: String(usr.color || '#203C59'),
          role: (usr.role as RoleType) || 'editor',
        });
      }
    });
    this.onStatus({
      state: this.state,
      lastSavedAt: this.lastSavedAt,
      errorMessage: this.errorMessage,
      participants,
    });
  }

  private handleBrowserOnline = () => {
    if (!this.destroyed && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
      this.backoffMs = 800;
      void this.connect();
    }
  };

  private handleBrowserOffline = () => {
    this.state = 'offline';
    this.errorMessage = 'Browser offline — edits queued locally.';
    this.emitStatus();
  };

  private handleDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === 'remote' || origin === this.idb || this.destroyed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.state = 'connected_syncing';
      this.emitStatus();
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      this.ws.send(encoding.toUint8Array(enc));
    } else {
      this.state = 'offline';
      this.emitStatus();
    }
  };

  private handleAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) => {
    this.emitStatus();
    if (origin === 'remote' || this.destroyed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const changed = added.concat(updated, removed);
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        enc,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed)
      );
      this.ws.send(encoding.toUint8Array(enc));
    }
  };

  private resolveWsUrl(ticketResp: SocketTicketResponse): string {
    const customBase = import.meta.env.VITE_COLLAB_WS_URL as string | undefined;
    if (customBase) {
      return `${customBase.replace(/\/+$/, '')}/ws/notes/${this.noteId}?ticket=${encodeURIComponent(ticketResp.ticket)}`;
    }
    // In dev/proxy mode, route via current origin /ws/notes/{id}
    if (ticketResp.ws_url.startsWith('ws://127.0.0.1:8001') && window.location.port === '5173') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/ws/notes/${this.noteId}?ticket=${encodeURIComponent(ticketResp.ticket)}`;
    }
    return `${ticketResp.ws_url}?ticket=${encodeURIComponent(ticketResp.ticket)}`;
  }

  private scheduleReconnect() {
    if (this.destroyed || this.state === 'revoked' || this.state === 'generation_invalidated') {
      return;
    }
    if (this.reconnectTimer !== null) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 15_000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  async connect(): Promise<void> {
    if (this.destroyed) return;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.state = 'connecting';
    this.errorMessage = null;
    this.emitStatus();

    let ticketResp: SocketTicketResponse;
    try {
      ticketResp = await this.fetchTicket();
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      if (status === 403 || status === 404) {
        this.state = 'revoked';
        this.errorMessage = 'Your access to this note was revoked.';
        this.emitStatus();
        return;
      }
      this.state = 'offline';
      this.errorMessage = 'Unable to reach server — retrying.';
      this.emitStatus();
      this.scheduleReconnect();
      return;
    }

    if (ticketResp.generation !== this.generation) {
      this.state = 'generation_invalidated';
      this.emitStatus();
      this.onGenerationInvalidated(ticketResp.generation);
      return;
    }
    this.onRoleChanged(ticketResp.role);

    const wsUrl = this.resolveWsUrl(ticketResp);
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.destroyed) return;
      this.backoffMs = 800;
      this.state = 'connected_syncing';
      this.errorMessage = null;
      this.emitStatus();

      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeSyncStep1(enc, this.doc);
      ws.send(encoding.toUint8Array(enc));

      const awEnc = encoding.createEncoder();
      encoding.writeVarUint(awEnc, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEnc,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID])
      );
      ws.send(encoding.toUint8Array(awEnc));
    };

    ws.onmessage = (event) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      const dec = decoding.createDecoder(new Uint8Array(event.data));
      const msgType = decoding.readVarUint(dec);

      if (msgType === MSG_SYNC) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, MSG_SYNC);
        const syncType = syncProtocol.readSyncMessage(dec, enc, this.doc, 'remote');
        if (syncType === syncProtocol.messageYjsSyncStep2 && !this.hasSyncedOnce) {
          this.hasSyncedOnce = true;
          this.state = 'synced';
          this.emitStatus();
        }
        if (encoding.length(enc) > 1) {
          ws.send(encoding.toUint8Array(enc));
        }
      } else if (msgType === MSG_AWARENESS) {
        const upd = decoding.readVarUint8Array(dec);
        awarenessProtocol.applyAwarenessUpdate(this.awareness, upd, 'remote');
      } else if (msgType === MSG_SAVED_ACK) {
        const payload = JSON.parse(decoding.readVarString(dec)) as { saved_at: string };
        this.lastSavedAt = payload.saved_at;
        this.state = 'saved';
        this.emitStatus();
      } else if (msgType === MSG_AUTH_ERROR) {
        const code = decoding.readVarString(dec);
        if (code === 'access_revoked') {
          this.state = 'revoked';
          this.errorMessage = 'Access to this note has been revoked by the owner.';
          this.emitStatus();
        } else if (code === 'read_only_violation') {
          this.errorMessage = 'Read-only access: edits cannot be saved.';
          this.onRoleChanged('viewer');
          this.emitStatus();
        }
      } else if (msgType === MSG_GENERATION_INVALIDATED) {
        const newGen = decoding.readVarUint(dec);
        this.state = 'generation_invalidated';
        this.errorMessage = 'Document restored to a new revision. Reloading...';
        this.emitStatus();
        this.onGenerationInvalidated(newGen);
      } else if (msgType === MSG_ROLE_UPDATED) {
        const newRole = decoding.readVarString(dec) as RoleType;
        this.awareness.setLocalStateField('user', {
          ...(this.awareness.getLocalState()?.user || {}),
          role: newRole,
        });
        this.onRoleChanged(newRole);
      }
    };

    ws.onclose = (ev) => {
      if (this.destroyed) return;
      if (ev.code === 4403) {
        this.state = 'revoked';
        this.errorMessage = 'Access to this note has been revoked.';
        this.emitStatus();
        return;
      }
      if (ev.code === 4409) {
        this.state = 'generation_invalidated';
        this.emitStatus();
        this.onGenerationInvalidated(this.generation + 1);
        return;
      }
      this.state = 'offline';
      this.errorMessage = 'Disconnected — reconnecting with local edits preserved.';
      this.emitStatus();
      this.scheduleReconnect();
    };
  }

  destroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    window.removeEventListener('online', this.handleBrowserOnline);
    window.removeEventListener('offline', this.handleBrowserOffline);
    this.doc.off('update', this.handleDocUpdate);
    this.awareness.off('update', this.handleAwarenessUpdate);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], null);
    this.awareness.destroy();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    if (this.idb) {
      void this.idb.destroy();
      this.idb = null;
    }
    this.doc.destroy();
  }
}
