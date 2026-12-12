"""Authentication, session rotation, and isolated guest demo services."""

from datetime import timedelta
import uuid

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.config import Settings
from ..core.logging import get_logger
from ..core.security import (
    create_access_token,
    ensure_utc,
    generate_opaque_token,
    hash_password,
    hash_token,
    utc_now,
    verify_password,
)
from ..models.entities import (
    Note,
    NoteSnapshot,
    NoteTag,
    SessionToken,
    Tag,
    User,
    Workspace,
    WorkspaceMember,
)
from ..schemas.auth import AuthResponse, UserOut
from .demo_seeds import DEMO_SEED_ARCH_BYTES, DEMO_SEED_CHECKLIST_BYTES

logger = get_logger("auth")


def _issue_session_tokens(
    db: Session, user: User, settings: Settings
) -> AuthResponse:
    """Create a persistent refresh session and return access + refresh tokens."""
    raw_refresh = generate_opaque_token(32)
    now = utc_now()
    session_row = SessionToken(
        user_id=user.id,
        refresh_token_hash=hash_token(raw_refresh),
        expires_at=now + timedelta(seconds=settings.refresh_token_ttl_seconds),
    )
    db.add(session_row)
    db.commit()
    db.refresh(user)

    access_token = create_access_token(
        user_id=str(user.id),
        username=user.username,
        is_guest=user.is_guest,
        secret=settings.jwt_secret,
        ttl_seconds=settings.access_token_ttl_seconds,
    )
    return AuthResponse(
        access_token=access_token,
        refresh_token=raw_refresh,
        expires_in=settings.access_token_ttl_seconds,
        user=UserOut.model_validate(user),
    )


def _create_personal_workspace(
    db: Session, user: User, workspace_name: str
) -> Workspace:
    """Create a default workspace and owner membership for a new user."""
    workspace = Workspace(owner_id=user.id, name=workspace_name)
    db.add(workspace)
    db.flush()
    db.add(
        WorkspaceMember(
            workspace_id=workspace.id,
            user_id=user.id,
            role="owner",
        )
    )
    db.flush()
    return workspace


def cleanup_expired_guests(db: Session) -> int:
    """Delete expired guest accounts and cascade their isolated workspaces/notes."""
    now = utc_now()
    expired_ids = list(
        db.scalars(
            select(User.id).where(
                User.is_guest.is_(True),
                User.expires_at.is_not(None),
                User.expires_at < now,
            )
        ).all()
    )
    if not expired_ids:
        return 0
    result = db.execute(delete(User).where(User.id.in_(expired_ids)))
    db.commit()
    deleted_count = int(result.rowcount or 0)
    logger.info(
        "expired_guests_cleaned",
        extra={"structured": {"deleted_count": deleted_count}},
    )
    return deleted_count


def register_user(
    db: Session,
    *,
    email: str,
    username: str,
    password: str,
    settings: Settings,
) -> AuthResponse:
    """Register a new user with Argon2id password hash and personal workspace."""
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        email=email,
        username=username,
        password_hash=hash_password(password),
        is_guest=False,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    workspace = _create_personal_workspace(db, user, "My Workspace")
    welcome_note = Note(
        workspace_id=workspace.id,
        owner_id=user.id,
        title="Welcome to SyncNote 2.0",
        plain_text_preview="Start writing or share this note with a teammate to co-edit in real time.",
        last_edited_by=user.id,
    )
    db.add(welcome_note)
    logger.info(
        "user_registered",
        extra={"structured": {"user_id": str(user.id)}},
    )
    return _issue_session_tokens(db, user, settings)


def login_user(
    db: Session,
    *,
    email: str,
    password: str,
    settings: Settings,
) -> AuthResponse:
    """Authenticate an existing registered user."""
    user = db.scalar(select(User).where(User.email == email))
    if not user or user.is_guest or not user.password_hash:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    if not verify_password(password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    logger.info(
        "user_logged_in",
        extra={"structured": {"user_id": str(user.id)}},
    )
    return _issue_session_tokens(db, user, settings)


def create_guest_demo(
    db: Session,
    *,
    username: str | None,
    settings: Settings,
) -> AuthResponse:
    """Create an isolated expiring guest session with seeded starter notes."""
    cleanup_expired_guests(db)

    short_tag = uuid.uuid4().hex[:6].upper()
    display_name = username or f"Guest-{short_tag}"
    expires_at = utc_now() + timedelta(seconds=settings.guest_ttl_seconds)

    guest = User(
        email=None,
        username=display_name,
        password_hash=None,
        is_guest=True,
        expires_at=expires_at,
    )
    db.add(guest)
    db.flush()

    workspace = _create_personal_workspace(db, guest, "Demo Workspace")

    arch_tag = Tag(workspace_id=workspace.id, name="architecture")
    sprint_tag = Tag(workspace_id=workspace.id, name="planning")
    db.add_all([arch_tag, sprint_tag])
    db.flush()

    note1 = Note(
        workspace_id=workspace.id,
        owner_id=guest.id,
        title="Project SyncNote — Architecture Notes",
        plain_text_preview="CRDT binary sync over WebSocket with role-based access control.",
        last_edited_by=guest.id,
    )
    note2 = Note(
        workspace_id=workspace.id,
        owner_id=guest.id,
        title="Sprint Checklist & Action Items",
        plain_text_preview="Share this note via invite link to test two-browser live co-editing.",
        last_edited_by=guest.id,
    )
    db.add_all([note1, note2])
    db.flush()

    db.add_all(
        [
            NoteTag(note_id=note1.id, tag_id=arch_tag.id),
            NoteTag(note_id=note2.id, tag_id=sprint_tag.id),
            NoteSnapshot(
                note_id=note1.id,
                generation=1,
                covered_sequence=0,
                state_bytes=DEMO_SEED_ARCH_BYTES,
                plain_text_preview=note1.plain_text_preview,
                label="Initial demo seed",
                is_history_checkpoint=True,
                created_by=guest.id,
            ),
            NoteSnapshot(
                note_id=note2.id,
                generation=1,
                covered_sequence=0,
                state_bytes=DEMO_SEED_CHECKLIST_BYTES,
                plain_text_preview=note2.plain_text_preview,
                label="Initial demo seed",
                is_history_checkpoint=True,
                created_by=guest.id,
            ),
        ]
    )

    logger.info(
        "guest_demo_created",
        extra={"structured": {"user_id": str(guest.id)}},
    )
    return _issue_session_tokens(db, guest, settings)


def refresh_session(
    db: Session,
    *,
    raw_refresh_token: str,
    settings: Settings,
) -> AuthResponse:
    """Rotate refresh token; revoke all user sessions if token reuse is detected."""
    token_hash = hash_token(raw_refresh_token)
    session_row = db.scalar(
        select(SessionToken).where(SessionToken.refresh_token_hash == token_hash)
    )
    if not session_row:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token.",
        )

    now = utc_now()
    if session_row.revoked_at is not None:
        # Refresh token reuse detected -> revoke all active sessions for user
        active_sessions = db.scalars(
            select(SessionToken).where(
                SessionToken.user_id == session_row.user_id,
                SessionToken.revoked_at.is_(None),
            )
        ).all()
        for active in active_sessions:
            active.revoked_at = now
        db.commit()
        logger.warning(
            "refresh_token_reuse_detected",
            extra={"structured": {"user_id": str(session_row.user_id)}},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token was revoked; please log in again.",
        )

    if ensure_utc(session_row.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token expired.",
        )

    user = db.scalar(select(User).where(User.id == session_row.user_id))
    if not user or (user.is_guest and user.expires_at and ensure_utc(user.expires_at) <= now):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account session expired.",
        )

    # Revoke old token and issue rotated replacement
    session_row.revoked_at = now
    db.add(session_row)
    return _issue_session_tokens(db, user, settings)


def logout_session(db: Session, *, raw_refresh_token: str) -> None:
    """Revoke a refresh session on explicit logout."""
    token_hash = hash_token(raw_refresh_token)
    session_row = db.scalar(
        select(SessionToken).where(SessionToken.refresh_token_hash == token_hash)
    )
    if session_row and session_row.revoked_at is None:
        session_row.revoked_at = utc_now()
        db.add(session_row)
        db.commit()
