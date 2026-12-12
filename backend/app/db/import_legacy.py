"""Explicit legacy SQLite room-note importer into SyncNote 2.0 schema."""

import sqlite3
import uuid

from sqlalchemy.orm import Session

from ..models.entities import Note, User, Workspace


def import_legacy_sqlite_notes(
    legacy_db_path: str,
    target_db: Session,
    owner_id: uuid.UUID,
    workspace_id: uuid.UUID,
) -> dict[str, int]:
    """Import legacy notes into SyncNote 2.0 under a chosen owner without dropping duplicates."""
    owner = target_db.get(User, owner_id)
    workspace = target_db.get(Workspace, workspace_id)
    if not owner or not workspace:
        raise ValueError("Target owner or workspace does not exist.")

    conn = sqlite3.connect(legacy_db_path)
    try:
        rows = conn.execute(
            "SELECT id, room_id, title, content, updated_by FROM notes ORDER BY id ASC"
        ).fetchall()
    finally:
        conn.close()

    seen_rooms: dict[str, int] = {}
    imported = 0
    for legacy_id, room_id, title, content, _updated_by in rows:
        seen_rooms[room_id] = seen_rooms.get(room_id, 0) + 1
        suffix = f" (Legacy #{legacy_id})" if seen_rooms[room_id] > 1 else ""
        note_title = f"{(title or 'Untitled Note')[:180]}{suffix}"
        preview = (content or "")[:2000]
        target_db.add(
            Note(
                workspace_id=workspace_id,
                owner_id=owner_id,
                title=note_title,
                plain_text_preview=preview,
                last_edited_by=owner_id,
            )
        )
        imported += 1

    target_db.commit()
    return {"source_count": len(rows), "imported_count": imported}
