# SyncNote 2.0 Architecture

## Current State (Phase 0 Complete — Stabilized Legacy MVP)
- **Backend**: FastAPI (`app/main.py`) with `create_app()` factory supporting isolated test databases via `app.state.session_factory` and per-app `ConnectionManager`.
- **Database**: SQLAlchemy 2.0 (`app/database.py`, `app/models.py`) driven by `DATABASE_URL` environment variable (`app/config.py`), timezone-aware UTC timestamps, unique index on `notes.room_id` (`uq_notes_room_id`).
- **Transport**:
  - REST (`GET /health`, `GET /api/v1/rooms/{room_id}/note` [read-only], `POST /api/v1/notes` [explicit create], `PUT /api/v1/rooms/{room_id}/note`)
  - WebSocket (`/ws/{room_id}`): validated `WSEditMessage` JSON payloads with byte limits (`MAX_WS_MESSAGE_BYTES`), non-blocking `anyio.to_thread.run_sync` DB writes, unified `finally` presence cleanup.
- **Observability**: Structured JSON logs (`app/logging_config.py`) capturing `room_id`, `note_id`, `duration_ms`, and byte/char counts with zero note content or PII.

## Target SyncNote 2.0 Architecture (Phases 1–7)
```
React + TypeScript + Vite + Tailwind + TipTap + Yjs + y-indexeddb
   ├── HTTPS REST (/api/v1/...) -> FastAPI Modular Monolith (Auth, ACL, Workspaces, Notes, History, Export)
   └── WSS (/ws/notes/{id})     -> Validated Yjs CRDT Binary Sync & Awareness Adapter
                                        │
                                        ▼
                               PostgreSQL (UUID PKs, Alembic)
                               ├── users, workspaces, workspace_members
                               ├── notes, note_collaborators, note_user_state, tags, note_tags
                               ├── crdt_updates (note_id, generation, sequence, update_bytes)
                               ├── note_snapshots (history & recovery snapshots)
                               └── share_invites, sessions
```

## Architecture Decision Records
- ADR-001 (CRDT Library & Wire Protocol): Pending Phase 1 POC in `docs/adr/ADR-001-crdt-protocol.md`.
