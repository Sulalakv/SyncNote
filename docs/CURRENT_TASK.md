# Current Task

- **Active Phase**: Transitioning from Phase 2 (Completed) → **Phase 3 & 4: Production Collab Server + React Three-Panel Workspace**
- **Current Branch**: `feat/auth-notes` (merging to `main`, then creating `feat/frontend-collab`)
- **Changed Files (Phase 2)**:
  - `requirements.txt`, `backend/requirements.txt`, `backend/alembic.ini`
  - `backend/app/core/{config.py,logging.py,security.py}`, `backend/app/db/{session.py,import_legacy.py}`, `backend/app/models/entities.py`
  - `backend/app/schemas/{auth.py,note.py}`, `backend/app/services/{auth_service.py,acl_service.py,note_service.py,collab_service.py}`
  - `backend/app/api/v1/{deps.py,auth.py,workspaces.py,notes.py,invites.py,internal_collab.py,system.py}`, `backend/app/main.py`
  - `backend/migrations/{env.py,script.py.mako,versions/0001_initial_schema.py}`
  - `backend/tests/{conftest.py,test_migrations.py,test_auth_demo.py,test_notes_acl.py,test_internal_collab_and_restore.py}`
- **Exact Next Development Step**:
  1. Merge `feat/auth-notes` into `main` and branch `feat/frontend-collab`.
  2. Build production `collab-server/` (Yjs + `y-protocols` + `ws`) wired to FastAPI `/internal/collab/...` persistence, periodic snapshot compaction, live revocation/generation invalidation, and real collab server tests.
  3. Build `frontend/` (React + TypeScript + Vite + Tailwind + Lucide + TipTap + Yjs + `y-indexeddb`) matching the three-panel UI reference.
