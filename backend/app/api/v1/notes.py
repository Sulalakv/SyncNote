"""Note metadata, sharing, invites, socket-ticket, history, and export endpoints."""

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from ...core.config import Settings
from ...db.session import get_db
from ...models.entities import User
from ...schemas.note import (
    CollaboratorGrantRequest,
    CollaboratorOut,
    InviteCreateRequest,
    InviteCreateResponse,
    NoteListResponse,
    NoteOut,
    NotePatchRequest,
    PinRequest,
    RestoreVersionRequest,
    RestoreVersionResponse,
    SnapshotVersionOut,
    SocketTicketResponse,
    TagsUpdateRequest,
)
from ...services.collab_notifier import (
    notify_generation_invalidated,
    notify_room_revoke,
    request_room_checkpoint,
)
from ...services.collab_service import (
    create_manual_checkpoint_from_latest,
    export_note_content,
    list_note_versions,
    restore_note_version,
)
from ...services.acl_service import require_note_role
from ...services.note_service import (
    create_invite,
    delete_note,
    get_note,
    grant_collaborator,
    issue_socket_ticket,
    list_collaborators,
    list_shared_notes,
    patch_note_metadata,
    revoke_collaborator,
    set_note_pin,
    set_note_tags,
)
from .deps import get_app_settings, get_current_user, rate_limit_guard

router = APIRouter(tags=["Notes"])


@router.get("/notes/shared", response_model=NoteListResponse)
def get_shared_notes(
    q: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_shared_notes(
        db, user_id=current_user.id, q=q, limit=limit, offset=offset
    )


@router.get("/notes/{note_id}", response_model=NoteOut)
def read_note(
    note_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_note(db, note_id=note_id, user_id=current_user.id)


@router.patch("/notes/{note_id}", response_model=NoteOut)
def update_note_metadata(
    note_id: uuid.UUID,
    payload: NotePatchRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return patch_note_metadata(
        db,
        note_id=note_id,
        user_id=current_user.id,
        base_version=payload.base_version,
        title=payload.title,
        archived=payload.archived,
    )


@router.delete("/notes/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_note(
    note_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    delete_note(db, note_id=note_id, user_id=current_user.id)


@router.put("/notes/{note_id}/pin", response_model=NoteOut)
def pin_note(
    note_id: uuid.UUID,
    payload: PinRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return set_note_pin(
        db, note_id=note_id, user_id=current_user.id, pinned=payload.pinned
    )


@router.put("/notes/{note_id}/tags", response_model=NoteOut)
def update_note_tags(
    note_id: uuid.UUID,
    payload: TagsUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return set_note_tags(
        db, note_id=note_id, user_id=current_user.id, tags=payload.tags
    )


@router.get("/notes/{note_id}/collaborators", response_model=list[CollaboratorOut])
def get_collaborators(
    note_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_collaborators(db, note_id=note_id, user_id=current_user.id)


@router.post(
    "/notes/{note_id}/collaborators",
    response_model=CollaboratorOut,
    status_code=status.HTTP_201_CREATED,
)
def add_collaborator(
    note_id: uuid.UUID,
    payload: CollaboratorGrantRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    collab = grant_collaborator(
        db,
        note_id=note_id,
        owner_id=current_user.id,
        email=payload.email,
        permission=payload.permission,
    )
    notify_room_revoke(
        settings,
        note_id=note_id,
        user_id=collab.user_id,
        new_role=payload.permission,
    )
    return collab


@router.delete(
    "/notes/{note_id}/collaborators/{target_user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_collaborator(
    note_id: uuid.UUID,
    target_user_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    revoke_collaborator(
        db,
        note_id=note_id,
        owner_id=current_user.id,
        target_user_id=target_user_id,
    )
    notify_room_revoke(
        settings,
        note_id=note_id,
        user_id=target_user_id,
        new_role=None,
    )


@router.post(
    "/notes/{note_id}/invites",
    response_model=InviteCreateResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_guard("invite_create", 30, 60))],
)
def post_invite(
    note_id: uuid.UUID,
    payload: InviteCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return create_invite(
        db,
        note_id=note_id,
        owner_id=current_user.id,
        permission=payload.permission,
        expires_in_hours=payload.expires_in_hours,
        max_uses=payload.max_uses,
    )


@router.post("/notes/{note_id}/socket-ticket", response_model=SocketTicketResponse)
def post_socket_ticket(
    note_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return issue_socket_ticket(
        db, note_id=note_id, user=current_user, settings=settings
    )


@router.get("/notes/{note_id}/versions", response_model=list[SnapshotVersionOut])
def get_versions(
    note_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_note_versions(db, note_id=note_id, user_id=current_user.id)


@router.post(
    "/notes/{note_id}/versions",
    response_model=SnapshotVersionOut,
    status_code=status.HTTP_201_CREATED,
)
def create_version_checkpoint(
    note_id: uuid.UUID,
    payload: RestoreVersionRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    note, _ = require_note_role(db, note_id, current_user.id, {"owner", "editor"})
    label = payload.label if payload else None
    live = request_room_checkpoint(
        settings,
        note_id=note_id,
        generation=note.current_generation,
        label=label,
        created_by=current_user.id,
    )
    if live:
        return SnapshotVersionOut.model_validate(live)
    return create_manual_checkpoint_from_latest(
        db, note_id=note_id, user_id=current_user.id, label=label
    )


@router.post(
    "/notes/{note_id}/versions/{version_id}/restore",
    response_model=RestoreVersionResponse,
)
def post_restore_version(
    note_id: uuid.UUID,
    version_id: uuid.UUID,
    payload: RestoreVersionRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    res = restore_note_version(
        db,
        note_id=note_id,
        version_id=version_id,
        user_id=current_user.id,
        label=payload.label if payload else None,
    )
    notify_generation_invalidated(
        settings,
        note_id=note_id,
        new_generation=res.new_generation,
    )
    return res


@router.get("/notes/{note_id}/export")
def export_note(
    note_id: uuid.UUID,
    format: str = Query(default="md"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    content, media_type, filename = export_note_content(
        db, note_id=note_id, user_id=current_user.id, fmt=format
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
