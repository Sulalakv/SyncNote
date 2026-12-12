# Test Results Log

## Phase 0 — Baseline Stabilization (`2026-12-12`)
- **Command**: `.\.venv\Scripts\python.exe -m pytest -v`
- **Scope**: 9 tests (`tests/test_api.py`: 6, `tests/test_ws.py`: 3) running against isolated `tmp_path` SQLite DBs.
- **Outcome**: **9 passed in 0.47s** (0 skipped, 0 failed).
- **Dev DB Check**: `collaboration.db` untouched; backup stored at `data/backups/collaboration_baseline.db`.

## Phase 1 — CRDT Feasibility POC (`2026-12-12`)
- **Command**: `Set-Location "poc/crdt"; node --test poc.test.mjs`
- **Scope**: 3 end-to-end TipTap `2.27.3` + Yjs `13.6.24` + `y-protocols@1.0.6` + Node.js WS POC tests (`poc/crdt/poc.test.mjs`):
  1. Simultaneous TipTap formatting + text edits, awareness sync, and HTML convergence
  2. Duplicate & out-of-order updates, offline edit + reconnect state-vector merge, late join, and server restart persistence hydration
  3. Unauthenticated WS rejection, viewer write rejection (`read_only_violation` before `Y.Doc` mutation), and oversized binary frame enforcement
- **Outcome**: **3 passed, 0 failed, 0 skipped in 1.81s**.
- **Environment Driver Verification**:
  - `alembic==1.20.1`: OK
  - `argon2-cffi==25.1.0`: OK
  - `pg8000==1.31.5`: OK
  - `PyJWT==2.15.1`: OK
  - `pycrdt==0.14.8` & `psycopg-binary==3.3.10`: Blocked by Windows Application Control policy (`ImportError: DLL load failed ... An Application Control policy has blocked this file`).
