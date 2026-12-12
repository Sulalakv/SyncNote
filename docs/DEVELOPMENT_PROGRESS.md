# SyncNote 2.0 Development Progress

Authoritative specification: `docs/SyncNote_2.0_Final_Master_Implementation_Roadmap.docx`

## Phase 0 — Stabilize Existing MVP [COMPLETED]
- [x] Git baseline preserved on `main`; Phase 0 merged via `feat/stabilize`
- [x] Legacy SQLite DB (`collaboration.db`) backed up to `data/backups/collaboration_baseline.db`
- [x] Isolated test fixtures, unique `room_id`, read-only GET / explicit POST, UTC timestamps, structured JSON logs, WS `finally` cleanup, CI workflow
- [x] 9/9 baseline REST & WebSocket tests passing

## Phase 1 — Collaboration Feasibility (CRDT POC) [COMPLETED]
- [x] Evaluated `pycrdt` (`0.14.8`) + `pycrdt-websocket` (`0.16.5`): blocked on Windows Application Control (`_pycrdt.pyd` DLL policy)
- [x] Evaluated Phase 2 Python drivers: `pg8000`, `alembic`, `argon2-cffi`, `PyJWT` verified working; `psycopg-binary` blocked by DLL policy
- [x] Built TipTap `2.27.3` + Yjs `13.6.24` + `y-protocols@1.0.6` + Node.js WS POC in `poc/crdt/`
- [x] Verified simultaneous formatting/text convergence, awareness, duplicate/out-of-order updates, offline merge, late join, server restart persistence, viewer write rejection (`read_only_violation`), unauthenticated rejection, and oversized frame limits (3/3 POC tests passing)
- [x] Documented findings in `docs/adr/ADR-001-crdt-protocol.md`

## Phase 2 — Production Foundations [IN PROGRESS]
- [ ] Modularize backend under `backend/app/` (`core`, `db`, `models`, `schemas`, `repositories`, `services`, `api/v1`, `collab`)
- [ ] Configure SQLAlchemy 2.0 + Alembic migrations for PostgreSQL (`pg8000`) & isolated SQLite tests
- [ ] Implement relational schema (`users`, `workspaces`, `workspace_members`, `notes`, `note_collaborators`, `note_user_state`, `tags`, `note_tags`, `crdt_updates`, `note_snapshots`, `share_invites`, `sessions`)
- [ ] Implement Argon2id auth, JWT + refresh token rotation/revocation, isolated expiring guest demo with seeded notes, scoped ACL, note CRUD with `metadata_version` (`409`), collaborators, invites, and short-lived `socket-ticket` issuance
- [ ] Add unit & REST integration tests for auth, demo isolation, ACL, 401/403/404/409, and Alembic migrations

## Phase 3 — First Polished Vertical Slice (R1 Candidate) [PENDING]
- [ ] React + TypeScript + Vite + Tailwind + Lucide + TipTap three-panel UI wired to backend + collab server

## Phase 4 — Reliable Collaboration (R1 Release) [PENDING]
- [ ] Persistent `crdt_updates`, recovery `note_snapshots`, `y-indexeddb` offline recovery, live cursors, revocation, status accuracy

## Phase 5 — Product Completion (R2) [PENDING]
- [ ] Search, tags, pins, archive, recent, Markdown/text export, history panel, owner-only version restore with generation gate

## Phase 6 — Security, Testing & Benchmark [PENDING]
- [ ] Full test pyramid, Playwright E2E, deterministic multi-client latency/convergence benchmarks

## Phase 7 — Deploy & Portfolio [PENDING]
- [ ] Deployment configuration, production README, diagrams, verified metrics summary
