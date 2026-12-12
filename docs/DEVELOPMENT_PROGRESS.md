# SyncNote 2.0 Development Progress

Authoritative specification: `docs/SyncNote_2.0_Final_Master_Implementation_Roadmap.docx`

## Phase 0 — Stabilize Existing MVP [COMPLETED]
- [x] Git baseline preserved on `main`; Phase 0 work implemented on `feat/stabilize`
- [x] Legacy SQLite DB (`collaboration.db`) backed up to `data/backups/collaboration_baseline.db`
- [x] Isolated test fixtures (`tests/conftest.py`) using `tmp_path` SQLite DBs (never drops dev DB)
- [x] Unique constraint on `notes.room_id` + pre-index duplicate detection (`ensure_legacy_unique_room_index`)
- [x] Read-only `GET /api/v1/rooms/{room_id}/note` (404 when missing) & explicit `POST /api/v1/notes`
- [x] Timezone-aware UTC timestamps (`utc_now`), Pydantic payload limits, typed WS `WSEditMessage` validation
- [x] Structured JSON logging (`app/logging_config.py`) without note content or PII; removed payload logs in `static/app.js`
- [x] Non-blocking DB writes via `anyio.to_thread.run_sync` and unified `finally` WS disconnect cleanup
- [x] Fixed `docker-compose.yml` volume mount (`/app/data`) and added `.env.example` + `.github/workflows/ci.yml`
- [x] 9/9 baseline REST & WebSocket tests passing

## Phase 1 — Collaboration Feasibility (CRDT POC) [IN PROGRESS]
- [ ] Evaluate `pycrdt` / `pycrdt-websocket` (Python) + `yjs` + `@tiptap/extension-collaboration` compatibility
- [ ] Build isolated POC proving TipTap/Yjs binary sync, awareness, state-vector recovery, and role gate (viewer write rejection)
- [ ] Run convergence tests (simultaneous edits, out-of-order/duplicate updates, offline merge, late join, restart persistence)
- [ ] Write `docs/adr/ADR-001-crdt-protocol.md`

## Phase 2 — Production Foundations [PENDING]
- [ ] Modularize backend (`backend/app/...`), PostgreSQL + Alembic migrations, auth, demo isolation, ACL, REST CRUD, socket tickets

## Phase 3 — First Polished Vertical Slice (R1 Candidate) [PENDING]
- [ ] React + TypeScript + Vite + Tailwind + TipTap three-panel UI matching design reference, wired to real APIs & CRDT provider

## Phase 4 — Reliable Collaboration (R1 Release) [PENDING]
- [ ] Persistent `crdt_updates`, recovery `note_snapshots`, `y-indexeddb` offline recovery, live cursors, revocation, status accuracy

## Phase 5 — Product Completion (R2) [PENDING]
- [ ] Search, tags, pins, archive, recent, Markdown/text export, history panel, owner-only version restore with generation gate

## Phase 6 — Security, Testing & Benchmark [PENDING]
- [ ] Full test pyramid, Playwright E2E, deterministic multi-client latency/convergence benchmarks

## Phase 7 — Deploy & Portfolio [PENDING]
- [ ] Deployment configuration, production README, diagrams, verified metrics summary
