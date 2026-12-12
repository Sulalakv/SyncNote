# SyncNote 2.0 Development Progress

Authoritative specification: `docs/SyncNote_2.0_Final_Master_Implementation_Roadmap.docx`

## Phase 0 — Stabilize Existing MVP [COMPLETED]
- [x] Git baseline preserved on `main`; Phase 0 merged via `feat/stabilize`
- [x] Legacy SQLite DB (`collaboration.db`) backed up to `data/backups/collaboration_baseline.db`
- [x] Isolated test fixtures, unique `room_id`, read-only GET / explicit POST, UTC timestamps, structured JSON logs, WS `finally` cleanup, CI workflow
- [x] 9/9 baseline REST & WebSocket tests passing

## Phase 1 — Collaboration Feasibility (CRDT POC) [COMPLETED]
- [x] Evaluated `pycrdt` (`0.14.8`) + `pycrdt-websocket`: blocked on Windows Application Control (`_pycrdt.pyd` DLL policy)
- [x] Verified `pg8000`, `alembic`, `argon2-cffi`, `PyJWT` in target `.venv`
- [x] Built TipTap `2.27.3` + Yjs `13.6.24` + `y-protocols@1.0.6` + Node.js WS POC in `poc/crdt/` (3/3 tests passing)
- [x] Documented architecture decision in `docs/adr/ADR-001-crdt-protocol.md`

## Phase 2 — Production Foundations [COMPLETED]
- [x] Modularized backend under `backend/app/` (`core`, `db`, `models`, `schemas`, `services`, `api/v1`)
- [x] Created Alembic environment & `0001_initial_schema.py` migration for all 12 normalized tables (`users`, `workspaces`, `workspace_members`, `notes`, `note_collaborators`, `note_user_state`, `tags`, `note_tags`, `crdt_updates`, `note_snapshots`, `share_invites`, `sessions`)
- [x] Implemented Argon2id auth, JWT access tokens, refresh token rotation + reuse detection, isolated expiring guest demo with seeded workspace/notes & expiry cleanup
- [x] Implemented scoped ACL (`owner`, `editor`, `viewer`), optimistic `metadata_version` (`409` on stale write), per-user pins, workspace-scoped tags, collaborator grant/revoke, expiring hashed share invites, short-lived HS256 `socket-ticket` issuance
- [x] Implemented internal CRDT state/update/snapshot APIs, owner-only safe version restore with pre-restore snapshot + generation bump, Markdown/text export, and tested legacy SQLite importer
- [x] 8/8 Phase 2 backend tests passing (Alembic roundtrip, legacy importer, auth/demo, ACL/invites/tickets, CRDT state/restore/export)

## Phase 3 — First Polished Vertical Slice (R1 Candidate) [IN PROGRESS]
- [ ] Build `collab-server/` production Node.js Yjs WebSocket service wired to FastAPI internal endpoints + live revocation/generation invalidation
- [ ] Build React + TypeScript + Vite + Tailwind + Lucide + TipTap frontend (`frontend/`) matching three-panel UI reference (`#203C59`, `#52647A`, `#F4F6F8`, `#FFFFFF`, `#DDE4EB`, `#16845B`, `#B7791F`)
- [ ] Wire login/register/guest demo, multi-note sidebar, rich formatting toolbar, share/invite modal, and live Yjs collaboration

## Phase 4 — Reliable Collaboration (R1 Release) [PENDING]
- [ ] Persistent CRDT updates + periodic snapshot compaction + restart hydration, `y-indexeddb` offline recovery, live cursors/awareness, live role revocation, truthful connection/sync/durable-save status

## Phase 5 — Product Completion (R2) [PENDING]
- [ ] Search, tag filtering, pins, archive, recent, Markdown/text export, right-rail Document History & owner-only restore with generation reload, responsive mobile/tablet drawers, accessibility checks

## Phase 6 — Security, Testing & Benchmark [PENDING]
- [ ] Full automated test suite, Playwright two-browser E2E tests, deterministic multi-client latency/convergence benchmarks

## Phase 7 — Deploy & Portfolio [PENDING]
- [ ] Docker/deployment manifests, CI Postgres service, production README, verified metrics summary
