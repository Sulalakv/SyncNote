"""Configuration settings for SyncNote 2.0 backend."""

from functools import lru_cache
import os
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[3]


class Settings:
    """Environment-driven application settings."""

    def __init__(
        self,
        database_url: str | None = None,
        jwt_secret: str | None = None,
        collab_ticket_secret: str | None = None,
        internal_api_secret: str | None = None,
    ) -> None:
        default_db = f"sqlite:///{(ROOT_DIR / 'data' / 'syncnote2.db').as_posix()}"
        self.database_url: str = database_url or os.getenv("SYNCNOTE_DATABASE_URL") or os.getenv("DATABASE_URL") or default_db
        self.log_level: str = os.getenv("LOG_LEVEL", "INFO").upper()

        # Secrets (must be overridden in production via env vars)
        self.jwt_secret: str = jwt_secret or os.getenv("JWT_SECRET", "dev-jwt-secret-change-in-prod-32bytes")
        self.collab_ticket_secret: str = (
            collab_ticket_secret
            or os.getenv("COLLAB_TICKET_SECRET", "dev-collab-ticket-secret-change-in-prod")
        )
        self.internal_api_secret: str = (
            internal_api_secret
            or os.getenv("INTERNAL_API_SECRET", "dev-internal-collab-secret-change-in-prod")
        )
        self.collab_ws_url: str = os.getenv("COLLAB_WS_URL", "ws://127.0.0.1:8001")
        self.collab_http_url: str = os.getenv("COLLAB_HTTP_URL", "http://127.0.0.1:8001")

        self.access_token_ttl_seconds: int = int(os.getenv("ACCESS_TOKEN_TTL_SECONDS", "900"))
        self.refresh_token_ttl_seconds: int = int(os.getenv("REFRESH_TOKEN_TTL_SECONDS", str(7 * 86400)))
        self.socket_ticket_ttl_seconds: int = int(os.getenv("SOCKET_TICKET_TTL_SECONDS", "60"))
        self.guest_ttl_seconds: int = int(os.getenv("GUEST_TTL_SECONDS", str(24 * 3600)))
        self.guest_note_quota: int = int(os.getenv("GUEST_NOTE_QUOTA", "25"))
        self.user_note_quota: int = int(os.getenv("USER_NOTE_QUOTA", "200"))

        self.max_note_content_bytes: int = int(os.getenv("MAX_NOTE_CONTENT_BYTES", str(2 * 1024 * 1024)))
        self.max_ws_frame_bytes: int = int(os.getenv("MAX_WS_FRAME_BYTES", str(512 * 1024)))

        raw_origins = os.getenv(
            "ALLOWED_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000",
        )
        self.allowed_origins: list[str] = [o.strip() for o in raw_origins.split(",") if o.strip()]
        self.rate_limit_enabled: bool = os.getenv("RATE_LIMIT_ENABLED", "true").lower() == "true"


@lru_cache
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
