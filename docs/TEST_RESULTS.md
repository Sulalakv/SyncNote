# Test Results Log

## Phase 0 — Baseline Stabilization (`2026-12-12`)
- **Command**: `.\.venv\Scripts\python.exe -m pytest tests -v`
- **Scope**: 9 legacy MVP tests (`tests/test_api.py`, `tests/test_ws.py`) against isolated `tmp_path` SQLite DBs.
- **Outcome**: **9 passed in 0.47s** (0 skipped, 0 failed).

## Phase 1 — CRDT Feasibility POC (`2026-12-12`)
- **Command**: `Set-Location "poc/crdt"; node --test poc.test.mjs`
- **Scope**: 3 TipTap `2.27.3` + Yjs `13.6.24` + `y-protocols@1.0.6` + Node.js WS POC tests.
- **Outcome**: **3 passed, 0 failed, 0 skipped in 1.81s**.

## Phase 2 — Production Foundations (`2026-12-12`)
- **Command**: `Set-Location "backend"; ..\.venv\Scripts\python.exe -m pytest tests -v`
- **Scope**: 8 tests (`test_migrations.py`: 2, `test_auth_demo.py`: 3, `test_notes_acl.py`: 2, `test_internal_collab_and_restore.py`: 1) running against Alembic-migrated isolated temporary SQLite databases.
- **Outcome**: **8 passed in 3.79s** (0 skipped, 0 failed).
- **Verified**:
  - Alembic `upgrade head` -> `downgrade base` -> `upgrade head` creates/tears down all 12 normalized tables cleanly
  - Legacy SQLite importer preserves duplicate `room_id` rows and Unicode content without silent drops
  - Argon2id registration/login, normalized email uniqueness (409), refresh token rotation + reuse revocation (401), logout revocation
  - Isolated guest demo workspaces, cross-guest 404 denial, expired guest rejection (401) & automatic cleanup
  - Multi-note CRUD, tags, per-user pins, archive filtering, optimistic `metadata_version` conflict (409 with latest payload)
  - Owner/editor/viewer role matrix, cross-user 404 denial, hashed share invites & redemption, short-lived HS256 `socket-ticket` claims, collaborator revocation
  - Internal CRDT state/update/snapshot APIs, stale generation 409 rejection, owner-only safe restore with pre-restore backup + generation bump, Markdown/text export
