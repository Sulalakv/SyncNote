# ADR-001: CRDT Collaboration Engine & Wire Protocol

- **Date**: 2026-12-12
- **Status**: Accepted
- **Phase**: Phase 1 — Collaboration Feasibility

## Context
SyncNote 2.0 requires conflict-free rich-text collaborative editing (TipTap / ProseMirror), ephemeral awareness (live cursors and online participants), offline recovery, durable binary persistence, and server-side role enforcement (`owner`, `editor`, `viewer`).

The roadmap (`Section 09`) requires proving CRDT interoperability and role security in an isolated POC before committing to full product integration, and explicitly specifies:
> "If Python integration cannot meet protocol/security gates, retain FastAPI for REST/ACL and evaluate a small compatible collaboration service with explicitly tested auth integration."

## Candidates Evaluated

### Option A: `pycrdt` + `pycrdt-websocket` inside FastAPI
- **Result**: **Blocked in target Windows environment**.
- **Evidence**: Installing `pycrdt==0.14.8` and `pycrdt-websocket==0.16.5` succeeded, but importing `pycrdt` failed both inside and outside the terminal sandbox with:
  `ImportError: DLL load failed while importing _pycrdt: An Application Control policy has blocked this file.`
  (`_pycrdt.cp310-win_amd64.pyd` is an unsigned native Rust binary blocked by Windows Application Control).
- Similarly, `psycopg-binary` failed DLL load (`pq` blocked), whereas pure-Python `pg8000==1.31.5`, `alembic==1.20.1`, `argon2-cffi==25.1.0`, and `PyJWT==2.15.1` imported cleanly.

### Option B: FastAPI (REST/Auth/ACL/Persistence) + Node.js Yjs Collaboration Adapter (`yjs` + `y-protocols` + `ws`)
- **Result**: **Selected — All POC gates passed**.
- **Architecture**:
  1. **FastAPI** remains the sole owner of PostgreSQL/SQLite persistence, authentication, ACL, share invites, snapshot history, export, and short-lived HS256 note-scoped `socket-ticket` issuance (`sub`, `username`, `note_id`, `generation`, `role`, `jti`, `exp`).
  2. **Node.js Collab Server** (`yjs@13.6.24`, `y-protocols@1.0.6`, `lib0@0.2.104`, `ws@8.18.1`) runs pure-JS official Yjs CRDT sync and awareness over WebSocket (`/ws/notes/{note_id}?ticket=...`), validating tickets before WebSocket upgrade, hydrating/persisting updates and snapshots via FastAPI internal endpoints, and enforcing role gates on incoming Yjs binary frames.
  3. **TipTap Client** (`@tiptap/core@2.27.3`, `@tiptap/starter-kit@2.27.3`, `@tiptap/extension-collaboration@2.27.3`) binds directly to `Y.Doc` (`XmlFragment("default")`) and exchanges standard `y-protocols/sync` (`MSG_SYNC = 0`) and `y-protocols/awareness` (`MSG_AWARENESS = 1`) binary frames.

## Security & Protocol Gates Verified in POC (`poc/crdt/`)
- **Pinned versions**: `@tiptap/*@2.27.3` (must match across all `@tiptap/*` packages; mismatching `2.11.5` and `2.27.3` caused ESM export mismatch), `yjs@13.6.24`, `y-protocols@1.0.6`, `lib0@0.2.104`, `ws@8.18.1`.
- **Viewer write rejection**: When a `viewer` sends `messageYjsUpdate` or non-empty `messageYjsSyncStep2`, the collab server intercepts the frame before `syncProtocol.readSyncMessage` mutates `room.doc`, drops it, and replies with `MSG_AUTH_ERROR (3): "read_only_violation"`. `SyncStep1` (read-only state vector) and awareness remain permitted.
- **Unauthenticated / wrong-note rejection**: Upgrade fails with `401`/`403` when ticket signature, expiry, or `note_id` fails validation.
- **Frame size limit**: `ws` `maxPayload` enforces hard binary frame bounds cleanly without crashing the server.
- **Convergence & recovery**: Verified under simultaneous TipTap formatting + text edits, duplicate/out-of-order updates, offline edit + reconnect state-vector merge, late join, and full server restart hydration from persisted updates.

## Consequences
- Two lightweight processes in local/dev (`FastAPI` + `collab-server`), optionally fronted by a WebSocket proxy in FastAPI/reverse proxy for single-port deployments.
- Zero custom CRDT logic; 100% canonical Yjs wire compatibility with TipTap and `y-indexeddb`.
