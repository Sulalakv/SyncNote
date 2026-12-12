"""Note-scoped Access Control List (ACL) enforcement."""

import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.entities import Note, NoteCollaborator, WorkspaceMember
from ..schemas.note import RoleType


def verify_workspace_access(
    db: Session, workspace_id: uuid.UUID, user_id: uuid.UUID
) -> WorkspaceMember:
    """Verify user belongs to workspace; raise 404 to prevent existence leakage."""
    member = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if not member:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found.",
        )
    return member


def resolve_note_role(
    db: Session, note_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[Note, RoleType]:
    """Return (note, role) for authorized user, or raise 404 if unauthorized."""
    note = db.scalar(select(Note).where(Note.id == note_id))
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Note not found.",
        )

    if note.owner_id == user_id:
        return note, "owner"

    collab = db.scalar(
        select(NoteCollaborator).where(
            NoteCollaborator.note_id == note_id,
            NoteCollaborator.user_id == user_id,
        )
    )
    if collab and collab.permission in ("editor", "viewer"):
        role: RoleType = collab.permission  # type: ignore[assignment]
        return note, role

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Note not found.",
    )


def require_note_role(
    db: Session,
    note_id: uuid.UUID,
    user_id: uuid.UUID,
    allowed_roles: set[str],
) -> tuple[Note, RoleType]:
    """Enforce allowed roles on an accessible note; raise 403 on insufficient role."""
    note, role = resolve_note_role(db, note_id, user_id)
    if role not in allowed_roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions for this action.",
        )
    return note, role
