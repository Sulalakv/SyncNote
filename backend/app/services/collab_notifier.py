"""Best-effort HTTP notifications from FastAPI to the Yjs collab server."""

import uuid

import httpx

from ..core.config import Settings
from ..core.logging import get_logger

logger = get_logger("collab.notify")


def notify_room_revoke(
    settings: Settings,
    *,
    note_id: uuid.UUID,
    user_id: uuid.UUID,
    new_role: str | None,
) -> None:
    """Ask collab-server to close or downgrade active sockets for a user."""
    try:
        httpx.post(
            f"{settings.collab_http_url.rstrip('/')}/internal/rooms/{note_id}/revoke",
            headers={"X-Internal-Secret": settings.internal_api_secret},
            json={"user_id": str(user_id), "new_role": new_role},
            timeout=1.0,
        )
    except Exception:
        logger.debug("collab_revoke_notify_skipped", extra={"structured": {"note_id": str(note_id)}})


def notify_generation_invalidated(
    settings: Settings,
    *,
    note_id: uuid.UUID,
    new_generation: int,
) -> None:
    """Ask collab-server to disconnect stale-generation sockets after restore."""
    try:
        httpx.post(
            f"{settings.collab_http_url.rstrip('/')}/internal/rooms/{note_id}/invalidate-generation",
            headers={"X-Internal-Secret": settings.internal_api_secret},
            json={"new_generation": new_generation},
            timeout=1.0,
        )
    except Exception:
        logger.debug("collab_gen_notify_skipped", extra={"structured": {"note_id": str(note_id)}})


def request_room_checkpoint(
    settings: Settings,
    *,
    note_id: uuid.UUID,
    generation: int,
    label: str | None,
    created_by: uuid.UUID,
) -> dict | None:
    """Ask collab-server to flush a named history snapshot if room is currently live."""
    try:
        resp = httpx.post(
            f"{settings.collab_http_url.rstrip('/')}/internal/rooms/{note_id}/checkpoint",
            headers={"X-Internal-Secret": settings.internal_api_secret},
            json={
                "generation": generation,
                "label": label or "Manual checkpoint",
                "created_by": str(created_by),
            },
            timeout=1.5,
        )
        if resp.status_code == 200:
            return resp.json()
    except Exception:
        pass
    return None
