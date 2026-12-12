"""Internal endpoints consumed exclusively by the Yjs collaboration service."""

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ...core.config import Settings
from ...db.session import get_db
from ...schemas.note import (
    InternalAppendUpdateRequest,
    InternalAppendUpdateResponse,
    InternalNoteStateOut,
    InternalSnapshotRequest,
    SnapshotVersionOut,
)
from ...services.collab_service import (
    append_internal_crdt_update,
    get_internal_note_state,
    save_internal_snapshot,
)
from .deps import get_app_settings, verify_internal_secret

router = APIRouter(
    prefix="/internal/collab",
    tags=["InternalCollab"],
    dependencies=[Depends(verify_internal_secret)],
)


@router.get("/notes/{note_id}/state", response_model=InternalNoteStateOut)
def get_collab_state(
    note_id: uuid.UUID,
    generation: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
):
    return get_internal_note_state(db, note_id=note_id, generation=generation)


@router.post("/notes/{note_id}/updates", response_model=InternalAppendUpdateResponse)
def append_collab_update(
    note_id: uuid.UUID,
    payload: InternalAppendUpdateRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return append_internal_crdt_update(
        db,
        note_id=note_id,
        generation=payload.generation,
        update_b64=payload.update_b64,
        actor_id=payload.actor_id,
        plain_text_preview=payload.plain_text_preview,
        max_bytes=settings.max_note_content_bytes,
    )


@router.post("/notes/{note_id}/snapshots", response_model=SnapshotVersionOut)
def post_collab_snapshot(
    note_id: uuid.UUID,
    payload: InternalSnapshotRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return save_internal_snapshot(
        db,
        note_id=note_id,
        generation=payload.generation,
        covered_sequence=payload.covered_sequence,
        state_b64=payload.state_b64,
        plain_text_preview=payload.plain_text_preview,
        label=payload.label,
        is_history_checkpoint=payload.is_history_checkpoint,
        created_by=payload.created_by,
        max_bytes=settings.max_note_content_bytes,
    )
