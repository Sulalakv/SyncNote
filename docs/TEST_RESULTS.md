# Test Results Log

## Phase 0 — Baseline Stabilization (`2026-12-12`)
- **Command**: `.\.venv\Scripts\python.exe -m pytest -v`
- **Scope**: 9 tests (`tests/test_api.py`: 6, `tests/test_ws.py`: 3) running against isolated `tmp_path` SQLite DBs.
- **Outcome**: **9 passed in 0.47s** (0 skipped, 0 failed).
- **Verified**:
  - `GET /health` returns 200 healthy
  - `GET /api/v1/rooms/{room_id}/note` is read-only (404 on missing)
  - `POST /api/v1/notes` creates explicitly and rejects duplicates with 409
  - `PUT /api/v1/rooms/{room_id}/note` updates existing (200) and returns 404 on missing
  - Validation rejects invalid `room_id` and oversized content (>500k chars) with 422
  - Duplicate `room_id` check blocks unsafe unique index creation; ORM schema enforces unique `room_id`
  - Two-client WebSocket sync broadcasts edits, persists to DB, and broadcasts `presence` `left` on disconnect
  - Malformed JSON, unsupported message type, and oversized (>4096 B) WS frames return structured error without crashing connection
  - Unexpected WS exception triggers `finally` disconnect and presence `left` cleanup
- **Dev DB Check**: `collaboration.db` verified untouched (`[(1, '----', 'Untitled Note'), (2, 'XN8CF1', 'Untitled Note')]`). Backup stored at `data/backups/collaboration_baseline.db`.
