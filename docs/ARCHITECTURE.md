# SyncNote 2.0 Architecture

## Implemented Architecture (Phases 0–2 Complete)
SyncNote 2.0 separates HTTP/REST/Auth/ACL/Persistence in FastAPI (`backend/app`) from binary Yjs CRDT sync/awareness in the Node.js collaboration adapter (`ADR-001`), sharing a unified relational store (PostgreSQL via `pg8000` in production, Alembic-migrated isolated SQLite in unit/fast tests).

```
React + TypeScript + Vite + Tailwind + TipTap 2.27.3 + Yjs 13.6.24 + y-indexeddb
   │
   ├── HTTPS REST (/api/v1/...) ──▶ FastAPI Modular Monolith (backend/app)
   │                                  ├── Auth: Argon2id, HS256 JWT, rotating sessions, isolated guest demo
   │                                  ├── ACL: Note-scoped Owner/Editor/Viewer, hashed share invites, 404 isolation
   │                                  ├── Metadata: Notes CRUD, optimistic metadata_version (409), tags, pins, archive
   │                                  ├── History & Export: Generation-gated restore + Markdown/text export
   │                                  ├── Socket Tickets: 60s HS256 note/generation/role tickets
   │                                  └── Internal Persistence (/internal/collab/*): Snapshot + ordered CRDT updates
   │
   └── WSS (/ws/notes/{id}?ticket=...) ──▶ Yjs Collaboration Service (collab-server)
                                             ├── Verifies HS256 socket-ticket & origin
                                             ├── Hydrates Y.Doc from FastAPI snapshot + crdt_updates
                                             ├── Rejects viewer SyncStep2/Update mutations at protocol level
                                             └── Broadcasts Yjs sync & awareness; persists updates + recovery snapshots
```

## Database Schema (Alembic Revision `0001_initial_schema`)
12 tables with UUID primary keys, foreign keys, and timezone-aware UTC timestamps:
- `users`, `sessions`, `workspaces`, `workspace_members`
- `notes`, `note_collaborators`, `note_user_state`, `tags`, `note_tags`
- `crdt_updates`, `note_snapshots`, `share_invites`

## Architecture Decision Records
- [ADR-001: CRDT Collaboration Engine & Wire Protocol](adr/ADR-001-crdt-protocol.md) — Accepted (`2026-12-12`).
