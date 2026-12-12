# SyncNote 2.0 Architecture

## Architecture Overview (Validated in Phase 0 & Phase 1)
SyncNote 2.0 uses a modular monolith FastAPI backend paired with an official Node.js Yjs CRDT collaboration adapter (`ADR-001`):

```
React + TypeScript + Vite + Tailwind + TipTap 2.27.3 + Yjs 13.6.24 + y-indexeddb
   │
   ├── HTTPS REST (/api/v1/...)
   │     └── FastAPI Modular Monolith (backend/app)
   │           ├── Auth (Argon2id + JWT + isolated expiring Guest Demo)
   │           ├── Scoped ACL (Owner / Editor / Viewer + Invites + Socket Tickets)
   │           ├── Notes, Search, Tags, Pins, Archive, Export
   │           ├── Internal Collab Persistence & Revocation API (/internal/collab/...)
   │           └── PostgreSQL (pg8000) / Isolated SQLite (tests) + Alembic
   │
   └── WSS (/ws/notes/{id}?ticket=...)
         └── Yjs Collaboration Server (collab-server: yjs + y-protocols + ws)
               ├── Validates HS256 socket-ticket (note_id, generation, role, exp)
               ├── Hydrates Y.Doc from FastAPI snapshot + crdt_updates
               ├── Enforces read-only gate (rejects viewer SyncStep2/Update mutations)
               ├── Broadcasts Yjs sync & awareness binary frames
               └── Appends crdt_updates & periodic recovery snapshots to FastAPI
```

## Architecture Decision Records
- [ADR-001: CRDT Collaboration Engine & Wire Protocol](adr/ADR-001-crdt-protocol.md) — Accepted (`2026-12-12`).
