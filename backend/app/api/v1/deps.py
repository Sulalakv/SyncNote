"""Shared FastAPI dependencies for auth, rate limiting, and internal collab."""

import hmac
import uuid

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import InvalidTokenError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.config import Settings
from ...core.security import decode_access_token, ensure_utc, utc_now
from ...db.session import get_db
from ...models.entities import User

_bearer = HTTPBearer(auto_error=False)


def get_app_settings(request: Request) -> Settings:
    """Return runtime Settings attached to app.state."""
    return request.app.state.settings


def rate_limit_guard(bucket: str, limit: int, window_seconds: int):
    """Build a dependency enforcing sliding-window rate limits."""

    def _guard(
        request: Request, settings: Settings = Depends(get_app_settings)
    ) -> None:
        if not settings.rate_limit_enabled:
            return
        client_ip = request.client.host if request.client else "unknown"
        limiter = request.app.state.rate_limiter
        if not limiter.allow(f"{bucket}:{client_ip}", limit, window_seconds):
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests; please try again shortly.",
            )

    return _guard


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> User:
    """Validate Bearer JWT and return active User or raise 401."""
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    try:
        payload = decode_access_token(credentials.credentials, settings.jwt_secret)
        user_id = uuid.UUID(str(payload["sub"]))
    except (InvalidTokenError, ValueError, KeyError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
        )

    user = db.scalar(select(User).where(User.id == user_id))
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User session no longer exists.",
        )
    if user.is_guest and user.expires_at and ensure_utc(user.expires_at) <= utc_now():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Guest demo session has expired.",
        )
    return user


def verify_internal_secret(
    x_internal_secret: str | None = Header(default=None),
    settings: Settings = Depends(get_app_settings),
) -> None:
    """Authorize internal collab-server persistence calls via shared secret."""
    if not x_internal_secret or not hmac.compare_digest(
        x_internal_secret, settings.internal_api_secret
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal service credential.",
        )
