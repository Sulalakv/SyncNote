"""Application configuration driven by environment variables."""

from functools import lru_cache
import os
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings:
    """Runtime settings for the legacy stabilized MVP."""

    def __init__(self) -> None:
        self.database_url: str = os.getenv(
            "DATABASE_URL",
            f"sqlite:///{(BASE_DIR / 'collaboration.db').as_posix()}",
        )
        self.log_level: str = os.getenv("LOG_LEVEL", "INFO").upper()
        self.max_note_content_chars: int = int(
            os.getenv("MAX_NOTE_CONTENT_CHARS", "500000")
        )
        self.max_ws_message_bytes: int = int(
            os.getenv("MAX_WS_MESSAGE_BYTES", "524288")
        )
        raw_origins = os.getenv(
            "ALLOWED_ORIGINS",
            "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173,http://127.0.0.1:5173",
        )
        self.allowed_origins: list[str] = [
            o.strip() for o in raw_origins.split(",") if o.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
