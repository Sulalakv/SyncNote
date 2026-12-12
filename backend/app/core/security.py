"""Password hashing (Argon2id), JWT tokens, opaque tokens, and rate limiting."""

from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
import hashlib
import secrets
import threading
import time
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
import jwt
from jwt import InvalidTokenError


_password_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=65536,
    parallelism=2,
)


def utc_now() -> datetime:
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def ensure_utc(dt: datetime) -> datetime:
    """Normalize naive datetimes (e.g., from SQLite) to UTC-aware."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    try:
        return _password_hasher.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def generate_opaque_token(nbytes: int = 32) -> str:
    """Generate a URL-safe opaque secret token."""
    return secrets.token_urlsafe(nbytes)


def hash_token(raw_token: str) -> str:
    """Compute SHA-256 hex digest of an opaque token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(
    *,
    user_id: str,
    username: str,
    is_guest: bool,
    secret: str,
    ttl_seconds: int,
) -> str:
    """Create a short-lived HS256 JWT access token."""
    now = utc_now()
    payload: dict[str, Any] = {
        "sub": user_id,
        "username": username,
        "is_guest": is_guest,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()),
        "jti": secrets.token_hex(12),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_access_token(token: str, secret: str) -> dict[str, Any]:
    """Decode and validate an HS256 access token."""
    payload = jwt.decode(token, secret, algorithms=["HS256"])
    if payload.get("typ") != "access" or not payload.get("sub"):
        raise InvalidTokenError("Invalid access token type or subject.")
    return payload


def create_socket_ticket(
    *,
    user_id: str,
    username: str,
    note_id: str,
    generation: int,
    role: str,
    secret: str,
    ttl_seconds: int,
) -> str:
    """Create a short-lived HS256 note-scoped WebSocket ticket."""
    now = utc_now()
    payload: dict[str, Any] = {
        "sub": user_id,
        "username": username,
        "note_id": note_id,
        "generation": generation,
        "role": role,
        "typ": "socket_ticket",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()),
        "jti": secrets.token_hex(12),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_socket_ticket(token: str, secret: str) -> dict[str, Any]:
    """Decode and validate an HS256 socket ticket."""
    payload = jwt.decode(token, secret, algorithms=["HS256"])
    if payload.get("typ") != "socket_ticket" or not payload.get("note_id"):
        raise InvalidTokenError("Invalid socket ticket.")
    return payload


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter per key."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str, limit: int, window_seconds: int) -> bool:
        """Record an attempt and return True if within rate limit."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                return False
            bucket.append(now)
            return True
