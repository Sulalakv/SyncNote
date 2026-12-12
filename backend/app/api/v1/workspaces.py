"""Workspace and workspace-scoped note endpoints."""

import uuid

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from ...core.config import Settings
from ...db.session import get_db
from ...models.entities import User
from ...schemas.note import NoteCreateRequest, NoteListResponse, NoteOut, WorkspaceOut
from ...services.note_service import (
    create_note,
    list_workspace_notes,
    list_workspaces,
)
from .deps import get_app_settings, get_current_user

router = APIRouter(tags=["Workspaces"])


@router.get("/workspaces", response_model=list[WorkspaceOut])
def get_workspaces(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_workspaces(db, current_user.id)


@router.get("/workspaces/{workspace_id}/notes", response_model=NoteListResponse)
def get_workspace_notes(
    workspace_id: uuid.UUID,
    q: str | None = Query(default=None, max_length=120),
    tag: str | None = Query(default=None, max_length=50),
    pinned: bool | None = Query(default=None),
    archived: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_workspace_notes(
        db,
        workspace_id=workspace_id,
        user_id=current_user.id,
        q=q,
        tag=tag,
        pinned=pinned,
        archived=archived,
        limit=limit,
        offset=offset,
    )


@router.post(
    "/workspaces/{workspace_id}/notes",
    response_model=NoteOut,
    status_code=status.HTTP_201_CREATED,
)
def post_workspace_note(
    workspace_id: uuid.UUID,
    payload: NoteCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return create_note(
        db,
        workspace_id=workspace_id,
        user=current_user,
        title=payload.title,
        tags=payload.tags,
        settings=settings,
    )
