"""CRDT persistence, snapshot history, export, and generation-safe restore services."""

import base64
import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.security import ensure_utc, utc_now
from ..models.entities import CrdtUpdate, Note, NoteSnapshot, User
from ..schemas.note import (
    InternalAppendUpdateResponse,
    InternalNoteStateOut,
    NoteOut,
    RestoreVersionResponse,
    SnapshotVersionOut,
)
from .acl_service import require_note_role, resolve_note_role
from .note_service import serialize_note


def get_internal_note_state(
    db: Session, *, note_id: uuid.UUID, generation: int | None
) -> InternalNoteStateOut:
    """Load latest recovery snapshot and subsequent ordered CRDT updates."""
    note = db.scalar(select(Note).where(Note.id == note_id))
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")

    target_gen = generation if generation is not None else note.current_generation
    if target_gen != note.current_generation:
        raise HTTPException(
            status_code=409,
            detail=f"Stale generation {target_gen}; active generation is {note.current_generation}.",
        )

    latest_snapshot = db.scalar(
        select(NoteSnapshot)
        .where(
            NoteSnapshot.note_id == note_id,
            NoteSnapshot.generation == target_gen,
        )
        .order_by(NoteSnapshot.covered_sequence.desc(), NoteSnapshot.created_at.desc())
        .limit(1)
    )

    covered_seq = latest_snapshot.covered_sequence if latest_snapshot else 0
    updates = list(
        db.scalars(
            select(CrdtUpdate)
            .where(
                CrdtUpdate.note_id == note_id,
                CrdtUpdate.generation == target_gen,
                CrdtUpdate.sequence > covered_seq,
            )
            .order_by(CrdtUpdate.sequence.asc())
        ).all()
    )
    last_seq = updates[-1].sequence if updates else covered_seq

    return InternalNoteStateOut(
        note_id=note_id,
        generation=target_gen,
        snapshot_b64=(
            base64.b64encode(latest_snapshot.state_bytes).decode("ascii")
            if latest_snapshot
            else None
        ),
        covered_sequence=covered_seq,
        updates_b64=[
            base64.b64encode(u.update_bytes).decode("ascii") for u in updates
        ],
        last_sequence=last_seq,
    )


def append_internal_crdt_update(
    db: Session,
    *,
    note_id: uuid.UUID,
    generation: int,
    update_b64: str,
    actor_id: uuid.UUID | None,
    plain_text_preview: str | None,
    max_bytes: int,
) -> InternalAppendUpdateResponse:
    """Append an accepted binary Yjs CRDT update for the active generation."""
    note = db.scalar(select(Note).where(Note.id == note_id))
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")
    if generation != note.current_generation:
        raise HTTPException(
            status_code=409,
            detail="Update targets stale document generation.",
        )

    try:
        raw_bytes = base64.b64decode(update_b64, validate=True)
    except Exception:
        raise HTTPException(status_code=422, detail="Invalid base64 update payload.")

    if not raw_bytes or len(raw_bytes) > max_bytes:
        raise HTTPException(status_code=422, detail="CRDT update exceeds size limit.")

    # Retry loop handles concurrent sequence assignment cleanly across SQLite/Postgres
    for _attempt in range(5):
        max_seq = (
            db.scalar(
                select(func.max(CrdtUpdate.sequence)).where(
                    CrdtUpdate.note_id == note_id,
                    CrdtUpdate.generation == generation,
                )
            )
            or 0
        )
        next_seq = max_seq + 1
        row = CrdtUpdate(
            note_id=note_id,
            generation=generation,
            sequence=next_seq,
            update_bytes=raw_bytes,
            actor_id=actor_id,
        )
        db.add(row)
        now = utc_now()
        if plain_text_preview is not None:
            note.plain_text_preview = plain_text_preview[:2000]
        if actor_id is not None:
            note.last_edited_by = actor_id
        note.updated_at = now
        db.add(note)
        try:
            db.commit()
            return InternalAppendUpdateResponse(
                sequence=next_seq,
                generation=generation,
                saved_at=now,
            )
        except IntegrityError:
            db.rollback()
            note = db.scalar(select(Note).where(Note.id == note_id))
            if not note:
                raise HTTPException(status_code=404, detail="Note not found.")

    raise HTTPException(status_code=503, detail="Concurrent sequence contention.")


def save_internal_snapshot(
    db: Session,
    *,
    note_id: uuid.UUID,
    generation: int,
    covered_sequence: int,
    state_b64: str,
    plain_text_preview: str,
    label: str | None,
    is_history_checkpoint: bool,
    created_by: uuid.UUID | None,
    max_bytes: int,
) -> SnapshotVersionOut:
    """Persist a recovery snapshot or user-facing revision checkpoint."""
    note = db.scalar(select(Note).where(Note.id == note_id))
    if not note:
        raise HTTPException(status_code=404, detail="Note not found.")
    if generation != note.current_generation:
        raise HTTPException(status_code=409, detail="Stale generation.")

    try:
        state_bytes = base64.b64decode(state_b64, validate=True)
    except Exception:
        raise HTTPException(status_code=422, detail="Invalid base64 snapshot.")

    if len(state_bytes) > max_bytes:
        raise HTTPException(status_code=422, detail="Snapshot exceeds size limit.")

    snap = NoteSnapshot(
        note_id=note_id,
        generation=generation,
        covered_sequence=covered_sequence,
        state_bytes=state_bytes,
        plain_text_preview=plain_text_preview[:2000],
        label=label,
        is_history_checkpoint=is_history_checkpoint,
        created_by=created_by,
    )
    db.add(snap)
    if plain_text_preview:
        note.plain_text_preview = plain_text_preview[:2000]
        note.updated_at = utc_now()
        db.add(note)
    db.commit()
    db.refresh(snap)

    creator_name: str | None = None
    if snap.created_by:
        usr = db.scalar(select(User).where(User.id == snap.created_by))
        creator_name = usr.username if usr else None

    return SnapshotVersionOut(
        id=snap.id,
        note_id=snap.note_id,
        generation=snap.generation,
        covered_sequence=snap.covered_sequence,
        plain_text_preview=snap.plain_text_preview,
        label=snap.label,
        is_history_checkpoint=snap.is_history_checkpoint,
        created_by=snap.created_by,
        created_by_username=creator_name,
        created_at=ensure_utc(snap.created_at),
    )


def create_manual_checkpoint_from_latest(
    db: Session,
    *,
    note_id: uuid.UUID,
    user_id: uuid.UUID,
    label: str | None,
) -> SnapshotVersionOut:
    """Create a user-facing history checkpoint from the latest persisted snapshot when room is idle."""
    note, _ = require_note_role(db, note_id, user_id, {"owner", "editor"})
    latest = db.scalar(
        select(NoteSnapshot)
        .where(
            NoteSnapshot.note_id == note_id,
            NoteSnapshot.generation == note.current_generation,
        )
        .order_by(NoteSnapshot.covered_sequence.desc(), NoteSnapshot.created_at.desc())
        .limit(1)
    )
    snap = NoteSnapshot(
        note_id=note_id,
        generation=note.current_generation,
        covered_sequence=latest.covered_sequence if latest else 0,
        state_bytes=latest.state_bytes if latest else b"",
        plain_text_preview=note.plain_text_preview,
        label=label or "Manual checkpoint",
        is_history_checkpoint=True,
        created_by=user_id,
    )
    db.add(snap)
    db.commit()
    db.refresh(snap)
    usr = db.scalar(select(User).where(User.id == user_id))
    return SnapshotVersionOut(
        id=snap.id,
        note_id=snap.note_id,
        generation=snap.generation,
        covered_sequence=snap.covered_sequence,
        plain_text_preview=snap.plain_text_preview,
        label=snap.label,
        is_history_checkpoint=snap.is_history_checkpoint,
        created_by=snap.created_by,
        created_by_username=usr.username if usr else None,
        created_at=ensure_utc(snap.created_at),
    )


def list_note_versions(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID
) -> list[SnapshotVersionOut]:
    """List saved snapshots for an authorized note reader."""
    resolve_note_role(db, note_id, user_id)
    rows = db.scalars(
        select(NoteSnapshot)
        .where(NoteSnapshot.note_id == note_id)
        .order_by(NoteSnapshot.created_at.desc())
        .limit(50)
    ).all()
    results: list[SnapshotVersionOut] = []
    for snap in rows:
        creator_name: str | None = None
        if snap.created_by:
            usr = db.scalar(select(User).where(User.id == snap.created_by))
            creator_name = usr.username if usr else None
        results.append(
            SnapshotVersionOut(
                id=snap.id,
                note_id=snap.note_id,
                generation=snap.generation,
                covered_sequence=snap.covered_sequence,
                plain_text_preview=snap.plain_text_preview,
                label=snap.label,
                is_history_checkpoint=snap.is_history_checkpoint,
                created_by=snap.created_by,
                created_by_username=creator_name,
                created_at=ensure_utc(snap.created_at),
            )
        )
    return results


def restore_note_version(
    db: Session,
    *,
    note_id: uuid.UUID,
    version_id: uuid.UUID,
    user_id: uuid.UUID,
    label: str | None,
) -> RestoreVersionResponse:
    """Owner-only safe restore: pre-restore snapshot + generation bump."""
    note, role = require_note_role(db, note_id, user_id, {"owner"})
    target_snap = db.scalar(
        select(NoteSnapshot).where(
            NoteSnapshot.id == version_id,
            NoteSnapshot.note_id == note_id,
        )
    )
    if not target_snap:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Version snapshot not found.",
        )

    # Preserve latest current snapshot before switching generation
    current_latest = db.scalar(
        select(NoteSnapshot)
        .where(
            NoteSnapshot.note_id == note_id,
            NoteSnapshot.generation == note.current_generation,
        )
        .order_by(NoteSnapshot.covered_sequence.desc(), NoteSnapshot.created_at.desc())
        .limit(1)
    )
    pre_restore = NoteSnapshot(
        note_id=note_id,
        generation=note.current_generation,
        covered_sequence=current_latest.covered_sequence if current_latest else 0,
        state_bytes=current_latest.state_bytes if current_latest else b"",
        plain_text_preview=note.plain_text_preview,
        label="Pre-restore backup",
        is_history_checkpoint=True,
        created_by=user_id,
    )
    db.add(pre_restore)
    db.flush()

    new_gen = note.current_generation + 1
    note.current_generation = new_gen
    note.plain_text_preview = target_snap.plain_text_preview
    note.metadata_version += 1
    note.last_edited_by = user_id
    note.updated_at = utc_now()
    db.add(note)

    restored_seed = NoteSnapshot(
        note_id=note_id,
        generation=new_gen,
        covered_sequence=0,
        state_bytes=target_snap.state_bytes,
        plain_text_preview=target_snap.plain_text_preview,
        label=label or f"Restored from {ensure_utc(target_snap.created_at).strftime('%Y-%m-%d %H:%M UTC')}",
        is_history_checkpoint=True,
        created_by=user_id,
    )
    db.add(restored_seed)
    db.commit()
    db.refresh(note)

    out: NoteOut = serialize_note(db, note, user_id, role)
    return RestoreVersionResponse(
        note=out,
        pre_restore_snapshot_id=pre_restore.id,
        restored_from_snapshot_id=target_snap.id,
        new_generation=new_gen,
    )


def export_note_content(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID, fmt: str
) -> tuple[str, str, str]:
    """Export authorized note metadata + durable preview as Markdown or plain text."""
    note, _ = resolve_note_role(db, note_id, user_id)
    body = note.plain_text_preview or ""
    if fmt == "md":
        content = f"# {note.title}\n\n{body}\n"
        media_type = "text/markdown; charset=utf-8"
        ext = "md"
    elif fmt == "txt":
        content = f"{note.title}\n{'=' * len(note.title)}\n\n{body}\n"
        media_type = "text/plain; charset=utf-8"
        ext = "txt"
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Format must be 'md' or 'txt'.",
        )
    safe_slug = "".join(c if c.isalnum() or c in "-_" else "-" for c in note.title).strip("-") or "note"
    return content, media_type, f"{safe_slug[:60]}.{ext}"
