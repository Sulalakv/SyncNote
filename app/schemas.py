"""Pydantic validation schemas for REST and WebSocket payloads."""

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


MAX_NOTE_CONTENT_CHARS = 500_000


def _ensure_utc(value: datetime) -> datetime:
    """Normalize naive legacy timestamps to UTC-aware datetimes."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class NoteCreate(BaseModel):
    """Explicit note creation request payload."""

    room_id: str = Field(..., min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    title: str = Field(default="Untitled Note", min_length=1, max_length=200)
    content: str = Field(default="", max_length=MAX_NOTE_CONTENT_CHARS)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title must not be blank.")
        return cleaned


class NoteResponse(BaseModel):
    """Serialized note returned by REST APIs."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    room_id: str
    title: str
    content: str
    updated_by: str
    updated_at: datetime

    @field_validator("updated_at")
    @classmethod
    def normalize_updated_at(cls, value: datetime) -> datetime:
        return _ensure_utc(value)


class NoteUpdate(BaseModel):
    """REST note update request payload."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    content: str | None = Field(default=None, max_length=MAX_NOTE_CONTENT_CHARS)
    updated_by: str = Field(default="anonymous", min_length=1, max_length=80)

    @field_validator("title")
    @classmethod
    def strip_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title must not be blank.")
        return cleaned


class WSEditMessage(BaseModel):
    """Validated WebSocket edit message."""

    type: Literal["edit"]
    title: str = Field(default="Untitled Note", min_length=1, max_length=200)
    content: str = Field(default="", max_length=MAX_NOTE_CONTENT_CHARS)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        return cleaned or "Untitled Note"
