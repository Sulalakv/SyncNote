# Known Issues & Limitations

## Active Limitations (Legacy MVP / Phase 0)
1. **Last-Write-Wins Body Sync (Legacy MVP)**: The legacy `/ws/{room_id}` endpoint and `static/app.js` still overwrite full `title`/`content` with a 150 ms debounce. Concurrent typing can cause cursor jumps or overwrites until the Phase 1/3/4 Yjs + TipTap CRDT architecture replaces it.
2. **No Auth / Room ACL on Legacy MVP**: Legacy `/api/v1/rooms/{room_id}/note` and `/ws/{room_id}` rely on room knowledge and query-string `username`. Full auth, JWT/session, and note-scoped ACL (`Owner`, `Editor`, `Viewer`) are scheduled in Phase 2.
3. **Host Environment Tools**:
   - `docker` and `psql` are not currently on `PATH` (PostgreSQL 17 is installed under `C:\Program Files\PostgreSQL\17`). Postgres integration verification will check local PostgreSQL 17 service connectivity or configure connection strings explicitly.

## Resolved Issues
- **[Phase 0]** `tests/test_api.py` previously called `Base.metadata.drop_all(bind=engine)` against `collaboration.db`. Resolved by migrating tests to `tmp_path` isolated SQLite fixtures in `tests/conftest.py`.
- **[Phase 0]** `GET /api/v1/rooms/{room_id}/note` previously auto-created missing notes. Replaced with read-only `404` and explicit `POST /api/v1/notes`.
- **[Phase 0]** `models.py` used `datetime.utcnow` and lacked DB-level `room_id` uniqueness. Replaced with UTC-aware `datetime.now(timezone.utc)` and unique index on `notes.room_id` with duplicate detection.
- **[Phase 0]** `main.py` and `connection_manager.py` printed raw note payloads to stdout and lacked `finally` presence cleanup on WS errors. Replaced with structured JSON logging (metadata only) and unified `finally` disconnect/presence broadcast.
- **[Phase 0]** `docker-compose.yml` previously mounted `collaboration_data:/app` over source files. Fixed to mount `collaboration_data:/app/data`.
