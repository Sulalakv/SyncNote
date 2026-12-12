"""Pydantic schemas for workspaces, notes, collaborators, invites, and CRDT state."""

from datetime import datetime
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator


RoleType = Literal["owner", "editor", "viewer"]
CollaboratorRoleType = Literal["editor", "viewer"]


class WorkspaceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    owner_id: uuid.UUID
    name: str
    created_at: datetime


class NoteCreateRequest(BaseModel):
    title: str = Field(default="Untitled Note", min_length=1, max_length=200)
    tags: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title cannot be blank.")
        return cleaned


class NotePatchRequest(BaseModel):
    base_version: int = Field(..., ge=1)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    archived: bool | None = None

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Title cannot be blank.")
        return cleaned


class PinRequest(BaseModel):
    pinned: bool


class TagsUpdateRequest(BaseModel):
    tags: list[str] = Field(default_factory=list, max_length=25)


class CollaboratorOut(BaseModel):
    user_id: uuid.UUID
    username: str
    email: str | None
    permission: RoleType
    granted_at: datetime


class CollaboratorGrantRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    permission: CollaboratorRoleType

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class InviteCreateRequest(BaseModel):
    permission: CollaboratorRoleType = "editor"
    expires_in_hours: int = Field(default=24, ge=1, le=168)
    max_uses: int | None = Field(default=10, ge=1, le=100)


class InviteCreateResponse(BaseModel):
    invite_id: uuid.UUID
    note_id: uuid.UUID
    permission: CollaboratorRoleType
    token: str
    expires_at: datetime
    max_uses: int | None


class InviteRedeemRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=256)


class InviteRedeemResponse(BaseModel):
    note_id: uuid.UUID
    permission: RoleType


class SocketTicketResponse(BaseModel):
    ticket: str
    ws_url: str
    note_id: uuid.UUID
    generation: int
    role: RoleType
    expires_in: int


class NoteOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    owner_id: uuid.UUID
    owner_username: str
    title: str
    metadata_version: int
    archived_at: datetime | None
    current_generation: int
    plain_text_preview: str
    last_edited_by: uuid.UUID | None
    last_edited_by_username: str | None
    created_at: datetime
    updated_at: datetime
    role: RoleType
    pinned: bool
    tags: list[str]


class NoteListResponse(BaseModel):
    items: list[NoteOut]
    total: int
    limit: int
    offset: int


class SnapshotVersionOut(BaseModel):
    id: uuid.UUID
    note_id: uuid.UUID
    generation: int
    covered_sequence: int
    plain_text_preview: str
    label: str | None
    is_history_checkpoint: bool
    created_by: uuid.UUID | None
    created_by_username: str | None
    created_at: datetime


class RestoreVersionRequest(BaseModel):
    label: str | None = Field(default=None, max_length=120)


class RestoreVersionResponse(BaseModel):
    note: NoteOut
    pre_restore_snapshot_id: uuid.UUID
    restored_from_snapshot_id: uuid.UUID
    new_generation: int


class InternalNoteStateOut(BaseModel):
    note_id: uuid.UUID
    generation: int
    snapshot_b64: str | None
    covered_sequence: int
    updates_b64: list[str]
    last_sequence: int


class InternalAppendUpdateRequest(BaseModel):
    generation: int = Field(..., ge=1)
    update_b64: str = Field(..., min_length=1)
    actor_id: uuid.UUID | None = None
    plain_text_preview: str | None = Field(default=None, max_length=2000)


class InternalAppendUpdateResponse(BaseModel):
    sequence: int
    generation: int
    saved_at: datetime


class InternalSnapshotRequest(BaseModel):
    generation: int = Field(..., ge=1)
    covered_sequence: int = Field(..., ge=0)
    state_b64: str = Field(..., min_length=1)
    plain_text_preview: str = Field(default="", max_length=2000)
    label: str | None = Field(default=None, max_length=120)
    is_history_checkpoint: bool = False
    created_by: uuid.UUID | None = None
