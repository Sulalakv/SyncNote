# Known Issues & Limitations

## Environment Findings & Constraints
1. **Windows Application Control Blocks Unsigned Native `.pyd` Wheels**:
   - `pycrdt` (`_pycrdt.cp310-win_amd64.pyd`) and `psycopg-binary` (`pq` DLL) fail to load on this host due to Windows Application Control policy.
   - **Mitigation**: Use the pure-Python PostgreSQL driver `pg8000` (`postgresql+pg8000://`) with SQLAlchemy 2.0/Alembic, and use the official Node.js `yjs` + `y-protocols` collaboration service (`ADR-001`).
2. **TipTap Package Version Pinning**:
   - All `@tiptap/*` packages must be pinned to the exact same minor/patch version (`2.27.3`), otherwise sub-extensions fail ESM import resolution (`canInsertNode` export mismatch).
3. **Host CLI Availability**:
   - `docker` and `psql` are not on `PATH` (PostgreSQL 17 is installed under `C:\Program Files\PostgreSQL\17`).

## Active Legacy Limitations (To Be Replaced in Phases 2–5)
1. Legacy `/ws/{room_id}` and `static/app.js` remain active for backward compatibility until SyncNote 2.0 (`backend/` + `frontend/` + `collab-server/`) replaces the primary app entry point.
