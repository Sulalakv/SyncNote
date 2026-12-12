"""Note CRUD, metadata versioning, tags, pins, collaborators, and invites."""

from datetime import timedelta
import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..core.config import Settings
from ..core.logging import get_logger
from ..core.security import (
    create_socket_ticket,
    ensure_utc,
    generate_opaque_token,
    hash_token,
    utc_now,
)
from ..models.entities import (
    Note,
    NoteCollaborator,
    NoteTag,
    NoteUserState,
    ShareInvite,
    Tag,
    User,
    Workspace,
    WorkspaceMember,
)
from ..schemas.note import (
    CollaboratorOut,
    InviteCreateResponse,
    InviteRedeemResponse,
    NoteListResponse,
    NoteOut,
    RoleType,
    SocketTicketResponse,
    WorkspaceOut,
)
from .acl_service import require_note_role, resolve_note_role, verify_workspace_access

logger = get_logger("notes")


def _normalize_tags(raw_tags: list[str]) -> list[str]:
    """Normalize tag names to unique lowercase strings (max 50 chars)."""
    seen: set[str] = set()
    cleaned: list[str] = []
    for raw in raw_tags:
        norm = raw.strip().lower()[:50]
        if norm and norm not in seen:
            seen.add(norm)
            cleaned.append(norm)
    return cleaned


def _apply_note_tags(
    db: Session, note: Note, tag_names: list[str]
) -> None:
    """Assign normalized workspace-scoped tags to a note."""
    normalized = _normalize_tags(tag_names)
    existing_links = db.scalars(
        select(NoteTag).where(NoteTag.note_id == note.id)
    ).all()
    for link in existing_links:
        db.delete(link)
    db.flush()

    for name in normalized:
        tag = db.scalar(
            select(Tag).where(
                Tag.workspace_id == note.workspace_id,
                Tag.name == name,
            )
        )
        if not tag:
            tag = Tag(workspace_id=note.workspace_id, name=name)
            db.add(tag)
            db.flush()
        db.add(NoteTag(note_id=note.id, tag_id=tag.id))
    db.flush()


def serialize_note(
    db: Session, note: Note, user_id: uuid.UUID, role: RoleType
) -> NoteOut:
    """Serialize a Note ORM instance with user pin state, tags, and editor usernames."""
    user_state = db.scalar(
        select(NoteUserState).where(
            NoteUserState.note_id == note.id,
            NoteUserState.user_id == user_id,
        )
    )
    owner = db.scalar(select(User).where(User.id == note.owner_id))
    last_editor_name: str | None = None
    if note.last_edited_by:
        if note.last_edited_by == note.owner_id and owner:
            last_editor_name = owner.username
        else:
            editor = db.scalar(select(User).where(User.id == note.last_edited_by))
            last_editor_name = editor.username if editor else None

    tag_names = sorted(
        db.scalars(
            select(Tag.name)
            .join(NoteTag, NoteTag.tag_id == Tag.id)
            .where(NoteTag.note_id == note.id)
        ).all()
    )

    return NoteOut(
        id=note.id,
        workspace_id=note.workspace_id,
        owner_id=note.owner_id,
        owner_username=owner.username if owner else "Unknown",
        title=note.title,
        metadata_version=note.metadata_version,
        archived_at=ensure_utc(note.archived_at) if note.archived_at else None,
        current_generation=note.current_generation,
        plain_text_preview=note.plain_text_preview,
        last_edited_by=note.last_edited_by,
        last_edited_by_username=last_editor_name,
        created_at=ensure_utc(note.created_at),
        updated_at=ensure_utc(note.updated_at),
        role=role,
        pinned=bool(user_state and user_state.pinned_at is not None),
        tags=list(tag_names),
    )


def list_workspaces(db: Session, user_id: uuid.UUID) -> list[WorkspaceOut]:
    """Return all workspaces where user is a member."""
    rows = db.scalars(
        select(Workspace)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id)
        .order_by(Workspace.created_at.asc())
    ).all()
    return [WorkspaceOut.model_validate(ws) for ws in rows]


def list_workspace_notes(
    db: Session,
    *,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    q: str | None = None,
    tag: str | None = None,
    pinned: bool | None = None,
    archived: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> NoteListResponse:
    """List accessible notes in a workspace with search, tag, pin, and archive filters."""
    verify_workspace_access(db, workspace_id, user_id)

    stmt = select(Note).where(
        Note.workspace_id == workspace_id,
        Note.owner_id == user_id,
    )
    if archived:
        stmt = stmt.where(Note.archived_at.is_not(None))
    else:
        stmt = stmt.where(Note.archived_at.is_(None))

    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Note.title.ilike(pattern),
                Note.plain_text_preview.ilike(pattern),
            )
        )

    if tag and tag.strip():
        norm_tag = tag.strip().lower()
        stmt = (
            stmt.join(NoteTag, NoteTag.note_id == Note.id)
            .join(Tag, Tag.id == NoteTag.tag_id)
            .where(Tag.name == norm_tag)
        )

    if pinned is True:
        stmt = stmt.join(
            NoteUserState,
            (NoteUserState.note_id == Note.id)
            & (NoteUserState.user_id == user_id),
        ).where(NoteUserState.pinned_at.is_not(None))
    elif pinned is False:
        stmt = stmt.outerjoin(
            NoteUserState,
            (NoteUserState.note_id == Note.id)
            & (NoteUserState.user_id == user_id),
        ).where(or_(NoteUserState.id.is_(None), NoteUserState.pinned_at.is_(None)))

    notes = list(db.scalars(stmt.order_by(Note.updated_at.desc())).all())
    serialized = [serialize_note(db, note, user_id, "owner") for note in notes]
    # Sort pinned first, then updated_at desc
    serialized.sort(key=lambda n: (n.pinned, n.updated_at), reverse=True)
    total = len(serialized)
    page = serialized[offset : offset + limit]
    return NoteListResponse(items=page, total=total, limit=limit, offset=offset)


def list_shared_notes(
    db: Session,
    *,
    user_id: uuid.UUID,
    q: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> NoteListResponse:
    """List non-archived notes shared with the user via NoteCollaborator."""
    stmt = (
        select(Note, NoteCollaborator.permission)
        .join(NoteCollaborator, NoteCollaborator.note_id == Note.id)
        .where(
            NoteCollaborator.user_id == user_id,
            Note.owner_id != user_id,
            Note.archived_at.is_(None),
        )
    )
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Note.title.ilike(pattern),
                Note.plain_text_preview.ilike(pattern),
            )
        )
    rows = db.execute(stmt.order_by(Note.updated_at.desc())).all()
    items = [
        serialize_note(db, note, user_id, permission)  # type: ignore[arg-type]
        for note, permission in rows
    ]
    items.sort(key=lambda n: (n.pinned, n.updated_at), reverse=True)
    total = len(items)
    return NoteListResponse(
        items=items[offset : offset + limit],
        total=total,
        limit=limit,
        offset=offset,
    )


def create_note(
    db: Session,
    *,
    workspace_id: uuid.UUID,
    user: User,
    title: str,
    tags: list[str],
    settings: Settings,
) -> NoteOut:
    """Create a new note in an authorized workspace respecting quota."""
    verify_workspace_access(db, workspace_id, user.id)

    quota = settings.guest_note_quota if user.is_guest else settings.user_note_quota
    current_count = db.scalar(
        select(func.count(Note.id)).where(Note.owner_id == user.id)
    ) or 0
    if current_count >= quota:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Note quota reached ({quota}).",
        )

    note = Note(
        workspace_id=workspace_id,
        owner_id=user.id,
        title=title,
        last_edited_by=user.id,
    )
    db.add(note)
    db.flush()

    if tags:
        _apply_note_tags(db, note, tags)

    db.commit()
    db.refresh(note)
    logger.info(
        "note_created",
        extra={"structured": {"note_id": str(note.id), "user_id": str(user.id)}},
    )
    return serialize_note(db, note, user.id, "owner")


def get_note(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID
) -> NoteOut:
    """Retrieve authorized note metadata and record last_opened_at."""
    note, role = resolve_note_role(db, note_id, user_id)
    state = db.scalar(
        select(NoteUserState).where(
            NoteUserState.note_id == note_id,
            NoteUserState.user_id == user_id,
        )
    )
    if not state:
        state = NoteUserState(note_id=note_id, user_id=user_id, last_opened_at=utc_now())
    else:
        state.last_opened_at = utc_now()
    db.add(state)
    db.commit()
    return serialize_note(db, note, user_id, role)


def patch_note_metadata(
    db: Session,
    *,
    note_id: uuid.UUID,
    user_id: uuid.UUID,
    base_version: int,
    title: str | None,
    archived: bool | None,
) -> NoteOut:
    """Conditionally update note metadata with optimistic metadata_version check."""
    note, role = require_note_role(db, note_id, user_id, {"owner", "editor"})

    if archived is not None and role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only note owners may archive or unarchive notes.",
        )

    if note.metadata_version != base_version:
        latest = serialize_note(db, note, user_id, role)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "stale_metadata_version",
                "message": "Note metadata was modified by another request.",
                "latest": latest.model_dump(mode="json"),
            },
        )

    if title is not None:
        note.title = title
    if archived is True:
        note.archived_at = utc_now()
    elif archived is False:
        note.archived_at = None

    note.metadata_version += 1
    note.last_edited_by = user_id
    note.updated_at = utc_now()
    db.add(note)
    db.commit()
    db.refresh(note)
    return serialize_note(db, note, user_id, role)


def delete_note(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    """Permanently delete a note (owner only)."""
    note, _ = require_note_role(db, note_id, user_id, {"owner"})
    db.delete(note)
    db.commit()
    logger.info(
        "note_deleted",
        extra={"structured": {"note_id": str(note_id), "user_id": str(user_id)}},
    )


def set_note_pin(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID, pinned: bool
) -> NoteOut:
    """Toggle per-user pin state for any authorized reader."""
    note, role = resolve_note_role(db, note_id, user_id)
    state = db.scalar(
        select(NoteUserState).where(
            NoteUserState.note_id == note_id,
            NoteUserState.user_id == user_id,
        )
    )
    if not state:
        state = NoteUserState(note_id=note_id, user_id=user_id)
    state.pinned_at = utc_now() if pinned else None
    db.add(state)
    db.commit()
    return serialize_note(db, note, user_id, role)


def set_note_tags(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID, tags: list[str]
) -> NoteOut:
    """Replace tags on a note (owner or editor only)."""
    note, role = require_note_role(db, note_id, user_id, {"owner", "editor"})
    _apply_note_tags(db, note, tags)
    note.updated_at = utc_now()
    db.add(note)
    db.commit()
    db.refresh(note)
    return serialize_note(db, note, user_id, role)


def list_collaborators(
    db: Session, *, note_id: uuid.UUID, user_id: uuid.UUID
) -> list[CollaboratorOut]:
    """List note owner and explicit collaborators for authorized participants."""
    note, _ = resolve_note_role(db, note_id, user_id)
    owner = db.scalar(select(User).where(User.id == note.owner_id))
    results: list[CollaboratorOut] = []
    if owner:
        results.append(
            CollaboratorOut(
                user_id=owner.id,
                username=owner.username,
                email=owner.email,
                permission="owner",
                granted_at=ensure_utc(note.created_at),
            )
        )

    rows = db.execute(
        select(NoteCollaborator, User)
        .join(User, User.id == NoteCollaborator.user_id)
        .where(NoteCollaborator.note_id == note_id)
        .order_by(NoteCollaborator.granted_at.asc())
    ).all()
    for collab, usr in rows:
        results.append(
            CollaboratorOut(
                user_id=usr.id,
                username=usr.username,
                email=usr.email,
                permission=collab.permission,  # type: ignore[arg-type]
                granted_at=ensure_utc(collab.granted_at),
            )
        )
    return results


def grant_collaborator(
    db: Session,
    *,
    note_id: uuid.UUID,
    owner_id: uuid.UUID,
    email: str,
    permission: str,
) -> CollaboratorOut:
    """Grant or update collaborator permission on a note (owner only)."""
    note, _ = require_note_role(db, note_id, owner_id, {"owner"})
    target = db.scalar(select(User).where(User.email == email))
    if not target:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No user found with that email address.",
        )
    if target.id == note.owner_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Note owner already has full permissions.",
        )

    existing = db.scalar(
        select(NoteCollaborator).where(
            NoteCollaborator.note_id == note_id,
            NoteCollaborator.user_id == target.id,
        )
    )
    if existing:
        existing.permission = permission
        existing.granted_by = owner_id
        existing.granted_at = utc_now()
        collab = existing
    else:
        collab = NoteCollaborator(
            note_id=note_id,
            user_id=target.id,
            permission=permission,
            granted_by=owner_id,
        )
    db.add(collab)
    db.commit()
    db.refresh(collab)
    return CollaboratorOut(
        user_id=target.id,
        username=target.username,
        email=target.email,
        permission=collab.permission,  # type: ignore[arg-type]
        granted_at=ensure_utc(collab.granted_at),
    )


def revoke_collaborator(
    db: Session,
    *,
    note_id: uuid.UUID,
    owner_id: uuid.UUID,
    target_user_id: uuid.UUID,
) -> None:
    """Revoke collaborator access on a note (owner only)."""
    note, _ = require_note_role(db, note_id, owner_id, {"owner"})
    if target_user_id == note.owner_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot revoke the note owner.",
        )
    collab = db.scalar(
        select(NoteCollaborator).where(
            NoteCollaborator.note_id == note_id,
            NoteCollaborator.user_id == target_user_id,
        )
    )
    if not collab:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Collaborator not found on note.",
        )
    db.delete(collab)
    db.commit()


def create_invite(
    db: Session,
    *,
    note_id: uuid.UUID,
    owner_id: uuid.UUID,
    permission: str,
    expires_in_hours: int,
    max_uses: int | None,
) -> InviteCreateResponse:
    """Create a scoped, expiring share invite link (owner only)."""
    require_note_role(db, note_id, owner_id, {"owner"})
    raw_token = generate_opaque_token(24)
    expires_at = utc_now() + timedelta(hours=expires_in_hours)
    invite = ShareInvite(
        note_id=note_id,
        token_hash=hash_token(raw_token),
        permission=permission,
        created_by=owner_id,
        expires_at=expires_at,
        max_uses=max_uses,
    )
    db.add(invite)
    db.commit()
    db.refresh(invite)
    return InviteCreateResponse(
        invite_id=invite.id,
        note_id=note_id,
        permission=permission,  # type: ignore[arg-type]
        token=raw_token,
        expires_at=ensure_utc(invite.expires_at),
        max_uses=invite.max_uses,
    )


def redeem_invite(
    db: Session, *, raw_token: str, user: User
) -> InviteRedeemResponse:
    """Redeem an invite token, binding explicit collaborator access to user identity."""
    token_hash = hash_token(raw_token)
    invite = db.scalar(
        select(ShareInvite).where(ShareInvite.token_hash == token_hash)
    )
    now = utc_now()
    if (
        not invite
        or invite.revoked_at is not None
        or ensure_utc(invite.expires_at) <= now
        or (invite.max_uses is not None and invite.use_count >= invite.max_uses)
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invite link is invalid or expired.",
        )

    note = db.scalar(select(Note).where(Note.id == invite.note_id))
    if not note:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invite link is invalid or expired.",
        )

    if note.owner_id == user.id:
        return InviteRedeemResponse(note_id=note.id, permission="owner")

    existing = db.scalar(
        select(NoteCollaborator).where(
            NoteCollaborator.note_id == note.id,
            NoteCollaborator.user_id == user.id,
        )
    )
    if existing:
        # Upgrade viewer to editor if invite grants editor
        if invite.permission == "editor" and existing.permission == "viewer":
            existing.permission = "editor"
            db.add(existing)
        effective_perm: RoleType = existing.permission  # type: ignore[assignment]
    else:
        collab = NoteCollaborator(
            note_id=note.id,
            user_id=user.id,
            permission=invite.permission,
            granted_by=invite.created_by,
        )
        db.add(collab)
        effective_perm = invite.permission  # type: ignore[assignment]

    invite.use_count += 1
    db.add(invite)
    db.commit()
    return InviteRedeemResponse(note_id=note.id, permission=effective_perm)


def issue_socket_ticket(
    db: Session,
    *,
    note_id: uuid.UUID,
    user: User,
    settings: Settings,
) -> SocketTicketResponse:
    """Issue a short-lived HS256 socket ticket bound to note, generation, and role."""
    note, role = resolve_note_role(db, note_id, user.id)
    ticket = create_socket_ticket(
        user_id=str(user.id),
        username=user.username,
        note_id=str(note.id),
        generation=note.current_generation,
        role=role,
        secret=settings.collab_ticket_secret,
        ttl_seconds=settings.socket_ticket_ttl_seconds,
    )
    ws_base = settings.collab_ws_url.rstrip("/")
    return SocketTicketResponse(
        ticket=ticket,
        ws_url=f"{ws_base}/ws/notes/{note.id}",
        note_id=note.id,
        generation=note.current_generation,
        role=role,
        expires_in=settings.socket_ticket_ttl_seconds,
    )
