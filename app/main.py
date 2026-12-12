from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import (
    Depends,
    FastAPI,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
)

from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import Base, engine, get_db
from .models import Note
from .schemas import (
    NoteCreate,
    NoteResponse,
    NoteUpdate,
)
from .connection_manager import manager


BASE = Path(__file__).resolve().parent.parent


# ==========================================
# DATABASE STARTUP
# ==========================================

@asynccontextmanager
async def lifespan(app: FastAPI):

    print("[STARTUP] Creating database tables...")

    Base.metadata.create_all(
        bind=engine
    )

    print("[STARTUP] Database ready.")

    yield


# ==========================================
# FASTAPI APP
# ==========================================

app = FastAPI(
    title="SyncNote Real-Time Collaboration API",
    description=(
        "Multi-user collaborative notes "
        "using REST API and WebSocket."
    ),
    version="1.0.0",
    lifespan=lifespan,
)


# ==========================================
# STATIC FILES
# ==========================================

app.mount(
    "/static",
    StaticFiles(
        directory=BASE / "static"
    ),
    name="static",
)


# ==========================================
# HOME
# ==========================================

@app.get(
    "/",
    include_in_schema=False
)
def home():

    return FileResponse(
        BASE / "static" / "index.html"
    )


# ==========================================
# HEALTH
# ==========================================

@app.get(
    "/health",
    tags=["System"]
)
def health():

    return {
        "status": "healthy",
        "service": "realtime-collaboration",
        "version": app.version,
    }


# ==========================================
# GET ROOM NOTE
# ==========================================

@app.get(
    "/api/v1/rooms/{room_id}/note",
    response_model=NoteResponse,
    tags=["Notes"],
)
def get_note(
    room_id: str,
    db: Session = Depends(get_db)
):

    note = db.scalar(
        select(Note).where(
            Note.room_id == room_id
        )
    )

    if not note:

        note = Note(
            room_id=room_id,
            title="Untitled Note",
            content="",
            updated_by="system",
        )

        db.add(note)

        db.commit()

        db.refresh(note)

    return note


# ==========================================
# CREATE NOTE
# ==========================================

@app.post(
    "/api/v1/notes",
    response_model=NoteResponse,
    status_code=201,
    tags=["Notes"],
)
def create_note(
    payload: NoteCreate,
    db: Session = Depends(get_db)
):

    existing = db.scalar(
        select(Note).where(
            Note.room_id == payload.room_id
        )
    )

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

    db.commit()

    db.refresh(note)

    return note


# ==========================================
# UPDATE NOTE USING REST
# ==========================================

@app.put(
    "/api/v1/rooms/{room_id}/note",
    response_model=NoteResponse,
    tags=["Notes"],
)
async def update_note(
    room_id: str,
    payload: NoteUpdate,
    db: Session = Depends(get_db),
):

    note = db.scalar(
        select(Note).where(
            Note.room_id == room_id
        )
    )

    if not note:

        note = Note(
            room_id=room_id
        )

    if payload.title is not None:

        note.title = payload.title

    if payload.content is not None:

        note.content = payload.content

    note.updated_by = payload.updated_by

    db.add(note)

    db.commit()

    db.refresh(note)


    message = {
        "type": "note_updated",

        "note": {
            "title": note.title,
            "content": note.content,
            "updated_by": note.updated_by,
            "updated_at": note.updated_at.isoformat(),
        }
    }


    print(
        "[REST UPDATE]",
        message
    )


    await manager.broadcast(
        room_id,
        message
    )

    return note


# ==========================================
# WEBSOCKET
# ==========================================

@app.websocket(
    "/ws/{room_id}"
)
async def websocket_endpoint(
    websocket: WebSocket,
    room_id: str,
    username: str = "Guest",
):

    username = (
        username.strip()[:80]
        or "Guest"
    )


    print()
    print("=" * 60)
    print(
        f"[WEBSOCKET] Connection request"
    )
    print(
        f"[ROOM] {room_id}"
    )
    print(
        f"[USER] {username}"
    )
    print("=" * 60)


    # --------------------------------------
    # CONNECT
    # --------------------------------------

    await manager.connect(
        websocket,
        room_id,
        username
    )


    try:

        # ==================================
        # LOAD CURRENT NOTE
        # ==================================

        db = next(get_db())

        try:

            note = db.scalar(
                select(Note).where(
                    Note.room_id == room_id
                )
            )


            if not note:

                note = Note(
                    room_id=room_id,
                    title="Untitled Note",
                    content="",
                    updated_by="system",
                )

                db.add(note)

                db.commit()

                db.refresh(note)


            # ==============================
            # SEND INITIAL STATE
            # ==============================

            initial_message = {

                "type": "initial_state",

                "note": {

                    "title": note.title,

                    "content": note.content,

                    "updated_by": note.updated_by,

                    "updated_at":
                        note.updated_at.isoformat(),
                },

                "users":
                    manager.users(room_id),
            }


            print(
                "[INITIAL STATE]",
                initial_message
            )


            await websocket.send_json(
                initial_message
            )


        finally:

            db.close()


        # ==================================
        # TELL OTHER USERS
        # ==================================

        await manager.broadcast(

            room_id,

            {
                "type": "presence",

                "action": "joined",

                "username": username,

                "users":
                    manager.users(room_id),
            },

            exclude=websocket
        )


        # ==================================
        # RECEIVE MESSAGES
        # ==================================

        while True:

            message = (
                await websocket.receive_json()
            )


            print()
            print(
                "[RECEIVED FROM CLIENT]"
            )

            print(
                message
            )


            message_type = message.get(
                "type"
            )


            # ==================================
            # EDIT MESSAGE
            # ==================================

            if message_type == "edit":

                print(
                    f"[EDIT] {username} "
                    f"is editing room {room_id}"
                )


                db = next(get_db())

                try:

                    note = db.scalar(
                        select(Note).where(
                            Note.room_id == room_id
                        )
                    )


                    if not note:

                        note = Note(
                            room_id=room_id
                        )


                    note.title = str(
                        message.get(
                            "title",
                            "Untitled Note"
                        )
                    )[:200]


                    note.content = str(
                        message.get(
                            "content",
                            ""
                        )
                    )


                    note.updated_by = username


                    db.add(note)

                    db.commit()

                    db.refresh(note)


                    print(
                        "[DATABASE] Note saved."
                    )


                    update_message = {

                        "type":
                            "note_updated",

                        "note": {

                            "title":
                                note.title,

                            "content":
                                note.content,

                            "updated_by":
                                note.updated_by,

                            "updated_at":
                                note.updated_at.isoformat(),
                        }
                    }


                finally:

                    db.close()


                # ==================================
                # BROADCAST TO OTHER USERS
                # ==================================

                print(
                    "[BROADCAST] Sending update "
                    "to other users..."
                )


                await manager.broadcast(

                    room_id,

                    update_message,

                    exclude=websocket
                )


                # ==================================
                # CONFIRM TO SENDER
                # ==================================

                await websocket.send_json(

                    {
                        "type": "saved",

                        "updated_at":
                            note.updated_at.isoformat(),
                    }

                )


                print(
                    "[SAVED] Update completed."
                )


    # ======================================
    # DISCONNECT
    # ======================================

    except WebSocketDisconnect:

        print(
            f"[DISCONNECT] "
            f"{username} left {room_id}"
        )


        manager.disconnect(
            websocket,
            room_id
        )


        await manager.broadcast(

            room_id,

            {
                "type": "presence",

                "action": "left",

                "username": username,

                "users":
                    manager.users(room_id),
            }
        )


    except Exception as error:

        print(
            "[WEBSOCKET ERROR]",
            error
        )


        manager.disconnect(
            websocket,
            room_id
        )