# AGENTS.md — SyncNote 2.0 Engineering Guide

## Project Overview
SyncNote is being upgraded from a single-room FastAPI + SQLite + vanilla JS MVP into **SyncNote 2.0**, a multi-note real-time collaborative workspace built on:
- **Frontend**: React, TypeScript, Vite, Tailwind CSS, TipTap (`2.27.3`), Yjs (`13.6.24`), `y-indexeddb`, Lucide
- **Backend**: FastAPI modular monolith (`backend/app`), Pydantic v2, SQLAlchemy 2.0, Alembic, PostgreSQL (`pg8000`) + isolated SQLite (unit/fast tests)
- **Collaboration**: Official Node.js Yjs CRDT WebSocket adapter (`collab-server` using `yjs` + `y-protocols` + `ws`, per `docs/adr/ADR-001-crdt-protocol.md`)

## Authoritative Specification
- `docs/SyncNote_2.0_Final_Master_Implementation_Roadmap.docx` is the single authoritative project specification.
- `docs/Gemini_Generated_Image_2c8g902c8g902c8g.png` defines the three-panel UI layout and visual direction.

## Non-Negotiable Rules
1. **Do not delete or overwrite existing user data** (`collaboration.db`, `data/backups/`, `.env`, `docs/`).
2. **Never run `drop_all()` against the development DB** (`collaboration.db`). All tests must use isolated temporary DB fixtures (`tmp_path` or dedicated test Postgres schema).
3. **One source of truth for collaborative content**: CRDT binary state/updates (`crdt_updates`, `note_snapshots`) are authoritative for document body; REST must never overwrite body text.
4. **Real states only**: No fabricated presence, fake metrics, hardcoded user data, or placeholder comments/history.
5. **Redact sensitive logs**: Never log note contents, JWTs, socket tickets, passwords, or PII.
6. **Follow phased gates**: Complete Phase N acceptance criteria and update progress tracking files before moving to Phase N+1.

## Progress Tracking Files (Keep Updated)
- `AGENTS.md` — Repository conventions, architecture rules, and workflow commands
- `docs/ARCHITECTURE.md` — System architecture, data model, sync lifecycle, and ADR links
- `docs/DEVELOPMENT_PROGRESS.md` — Phase-by-phase checklist and completion log
- `docs/CURRENT_TASK.md` — Active phase, current focus, changed files, and exact next step
- `docs/TEST_RESULTS.md` — Verified test/benchmark commands, scopes, and observed outputs
- `docs/KNOWN_ISSUES.md` — Open issues, limitations, and environment blockers

## Key Commands
```powershell
# Run SyncNote 2.0 backend tests (from backend/)
Set-Location backend; ..\.venv\Scripts\python.exe -m pytest tests -v

# Run legacy Phase 0 stabilized MVP tests (from repo root)
.\.venv\Scripts\python.exe -m pytest tests -v

# Run Phase 1 CRDT POC tests
Set-Location poc/crdt; node --test poc.test.mjs

# Run Alembic migrations (from backend/)
Set-Location backend; ..\.venv\Scripts\alembic.exe upgrade head
```
