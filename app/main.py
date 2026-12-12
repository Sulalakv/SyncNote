"""FastAPI entry point for the stabilized SyncNote MVP."""

from contextlib import asynccontextmanager
import json
from pathlib import Path
import time

import anyio
from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from .config import Settings, get_settings
from .connection_manager import ConnectionManager
from .database import (
    Base,
    SessionLocal,
    create_engine_and_session,
    engine as default_engine,
    ensure_legacy_unique_room_index,
    get_db,
)
from .logging_config import configure_logging, get_logger
from .models import Note, utc_now
from .schemas import NoteCreate, NoteResponse, NoteUpdate, WSEditMessage

BASE = Path(__file__).resolve().parent.parent
logger = get_logger("api")


def _serialize_note_payload(note: Note) -> dict:
    """Build WebSocket note payload with UTC-normalized timestamp."""
    updated_at = note.updated_at
    if updated_at.tzinfo is None:
        from datetime import timezone

        updated_at = updated_at.replace(tzinfo=timezone.utc)
    return {
        "title": note.title,
        "content": note.content,
        "updated_by": note.updated_by,
        "updated_at": updated_at.isoformat(),
    }


def _load_or_create_ws_note(
    session_factory: sessionmaker[Session], room_id: str
) -> dict:
    """Load a note for WebSocket initialization, creating one if absent."""
    db = session_factory()
    try:
        note = db.scalar(select(Note).where(Note.room_id == room_id))
        if not note:
            note = Note(
                room_id=room_id,
                title="Untitled Note",
                content="",
                updated_by="system",
            )
            db.add(note)
            try:
                db.commit()
                db.refresh(note)
            except IntegrityError:
                db.rollback()
                note = db.scalar(select(Note).where(Note.room_id == room_id))
                if not note:
                    raise
        return _serialize_note_payload(note)
    finally:
        db.close()


def _persist_ws_edit(
    session_factory: sessionmaker[Session],
    room_id: str,
    title: str,
    content: str,
    username: str,
) -> dict:
    """Persist a validated WebSocket edit synchronously in a worker thread."""
    db = session_factory()
    try:
        note = db.scalar(select(Note).where(Note.room_id == room_id))
        if not note:
            note = Note(room_id=room_id)
        note.title = title
        note.content = content
        note.updated_by = username
        note.updated_at = utc_now()
        db.add(note)
        db.commit()
        db.refresh(note)
        return _serialize_note_payload(note)
    finally:
        db.close()


def create_app(
    database_url: str | None = None,
    settings: Settings | None = None,
) -> FastAPI:
    """Create a configured FastAPI application with isolated DB and WS state."""
    cfg = settings or get_settings()
    configure_logging(cfg.log_level)

    if database_url:
        app_engine, app_session_factory = create_engine_and_session(database_url)
    else:
        app_engine, app_session_factory = default_engine, SessionLocal

    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI):
        logger.info("startup_begin")
        Base.metadata.create_all(bind=app_engine)
        ensure_legacy_unique_room_index(app_engine)
        logger.info("startup_ready")
        yield
        if database_url:
            app_engine.dispose()

    fastapi_app = FastAPI(
        title="SyncNote Real-Time Collaboration API",
        description="Multi-user collaborative notes using REST API and WebSocket.",
        version="1.1.0-stabilized",
        lifespan=lifespan,
    )
    fastapi_app.state.engine = app_engine
    fastapi_app.state.session_factory = app_session_factory
    fastapi_app.state.manager = ConnectionManager()
    fastapi_app.state.settings = cfg

    static_dir = BASE / "static"
    if static_dir.exists():
        fastapi_app.mount(
            "/static",
            StaticFiles(directory=static_dir),
            name="static",
        )

    @fastapi_app.get("/", include_in_schema=False)
    def home():
        return FileResponse(BASE / "static" / "index.html")

    @fastapi_app.get("/health", tags=["System"])
    def health():
        return {
            "status": "healthy",
            "service": "realtime-collaboration",
            "version": fastapi_app.version,
        }

    @fastapi_app.get(
        "/api/v1/rooms/{room_id}/note",
        response_model=NoteResponse,
        tags=["Notes"],
    )
    def get_note(room_id: str, db: Session = Depends(get_db)):
        note = db.scalar(select(Note).where(Note.room_id == room_id))
        if not note:
            raise HTTPException(status_code=404, detail="Note not found for room.")
        return note

    @fastapi_app.post(
        "/api/v1/notes",
        response_model=NoteResponse,
        status_code=201,
        tags=["Notes"],
    )
    def create_note(payload: NoteCreate, db: Session = Depends(get_db)):
        existing = db.scalar(select(Note).where(Note.room_id == payload.room_id))
        if existing:
            raise HTTPException(
                status_code=409,
                detail="A note already exists for this room.",
            )

        note = Note(
            room_id=payload.room_id,
            title=payload.title,
            content=payload.content,
            updated_by="system",
        )
        db.add(note)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=409,
                detail="A note already exists for this room.",
            )
        db.refresh(note)
        logger.info(
            "rest_note_created",
            extra={
                "structured": {
                    "room_id": note.room_id,
                    "note_id": note.id,
                    "content_chars": len(note.content),
                }
            },
        )
        return note

    @fastapi_app.put(
        "/api/v1/rooms/{room_id}/note",
        response_model=NoteResponse,
        tags=["Notes"],
    )
    async def update_note(
        room_id: str,
        payload: NoteUpdate,
        db: Session = Depends(get_db),
    ):
        started = time.perf_counter()
        note = db.scalar(select(Note).where(Note.room_id == room_id))
        if not note:
            raise HTTPException(status_code=404, detail="Note not found for room.")

        if payload.title is not None:
            note.title = payload.title
        if payload.content is not None:
            note.content = payload.content
        note.updated_by = payload.updated_by
        note.updated_at = utc_now()

        db.add(note)
        db.commit()
        db.refresh(note)

        note_payload = _serialize_note_payload(note)
        message = {"type": "note_updated", "note": note_payload}
        ws_manager: ConnectionManager = fastapi_app.state.manager
        await ws_manager.broadcast(room_id, message)

        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        logger.info(
            "rest_note_updated",
            extra={
                "structured": {
                    "room_id": room_id,
                    "note_id": note.id,
                    "content_chars": len(note.content),
                    "duration_ms": duration_ms,
                }
            },
        )
        return note

    @fastapi_app.websocket("/ws/{room_id}")
    async def websocket_endpoint(
        websocket: WebSocket,
        room_id: str,
        username: str = "Guest",
    ):
        clean_room = room_id.strip()[:80]
        clean_user = username.strip()[:80] or "Guest"
        ws_manager: ConnectionManager = fastapi_app.state.manager
        session_factory: sessionmaker[Session] = fastapi_app.state.session_factory
        app_cfg: Settings = fastapi_app.state.settings

        if not clean_room:
            await websocket.close(code=1008, reason="Invalid room_id")
            return

        await ws_manager.connect(websocket, clean_room, clean_user)
        connected = True

        try:
            note_payload = await anyio.to_thread.run_sync(
                _load_or_create_ws_note, session_factory, clean_room
            )
            initial_message = {
                "type": "initial_state",
                "note": note_payload,
                "users": ws_manager.users(clean_room),
            }
            await websocket.send_json(initial_message)

            await ws_manager.broadcast(
                clean_room,
                {
                    "type": "presence",
                    "action": "joined",
                    "username": clean_user,
                    "users": ws_manager.users(clean_room),
                },
                exclude=websocket,
            )

            while True:
                raw_text = await websocket.receive_text()
                payload_bytes = len(raw_text.encode("utf-8"))
                if payload_bytes > app_cfg.max_ws_message_bytes:
                    logger.warning(
                        "ws_frame_oversized",
                        extra={
                            "structured": {
                                "room_id": clean_room,
                                "size_bytes": payload_bytes,
                            }
                        },
                    )
                    await websocket.send_json(
                        {
                            "type": "error",
                            "code": "payload_too_large",
                            "detail": "Message exceeds maximum allowed size.",
                        }
                    )
                    continue

                try:
                    raw_obj = json.loads(raw_text)
                except json.JSONDecodeError:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "code": "invalid_json",
                            "detail": "Malformed JSON payload.",
                        }
                    )
                    continue

                if not isinstance(raw_obj, dict) or raw_obj.get("type") != "edit":
                    await websocket.send_json(
                        {
                            "type": "error",
                            "code": "unsupported_message",
                            "detail": "Unsupported or invalid message type.",
                        }
                    )
                    continue

                try:
                    parsed = WSEditMessage.model_validate(raw_obj)
                except ValidationError:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "code": "validation_error",
                            "detail": "Invalid edit payload.",
                        }
                    )
                    continue

                started = time.perf_counter()
                saved_payload = await anyio.to_thread.run_sync(
                    _persist_ws_edit,
                    session_factory,
                    clean_room,
                    parsed.title,
                    parsed.content,
                    clean_user,
                )
                duration_ms = round((time.perf_counter() - started) * 1000, 2)
                logger.info(
                    "ws_edit_saved",
                    extra={
                        "structured": {
                            "room_id": clean_room,
                            "size_bytes": payload_bytes,
                            "duration_ms": duration_ms,
                        }
                    },
                )

                await ws_manager.broadcast(
                    clean_room,
                    {"type": "note_updated", "note": saved_payload},
                    exclude=websocket,
                )
                await websocket.send_json(
                    {
                        "type": "saved",
                        "updated_at": saved_payload["updated_at"],
                    }
                )

        except WebSocketDisconnect:
            logger.info(
                "ws_client_disconnect",
                extra={"structured": {"room_id": clean_room}},
            )
        except Exception:
            logger.exception(
                "ws_unexpected_error",
                extra={"structured": {"room_id": clean_room}},
            )
        finally:
            if connected:
                removed = ws_manager.disconnect(websocket, clean_room)
                if removed:
                    await ws_manager.broadcast(
                        clean_room,
                        {
                            "type": "presence",
                            "action": "left",
                            "username": clean_user,
                            "users": ws_manager.users(clean_room),
                        },
                    )

    return fastapi_app


app = create_app()
