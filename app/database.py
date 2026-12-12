"""Database engine, session factory, and legacy schema integrity helpers."""

from pathlib import Path
from typing import Generator

from fastapi import Request
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    """Declarative base for ORM models."""


def create_engine_and_session(
    database_url: str,
) -> tuple[Engine, sessionmaker[Session]]:
    """Build a SQLAlchemy engine and session factory for the given URL."""
    if database_url.startswith("sqlite:///"):
        db_file = database_url.removeprefix("sqlite:///")
        if db_file and db_file != ":memory:":
            Path(db_file).parent.mkdir(parents=True, exist_ok=True)

    connect_args = (
        {"check_same_thread": False}
        if database_url.startswith("sqlite")
        else {}
    )
    engine = create_engine(
        database_url,
        connect_args=connect_args,
        pool_pre_ping=True,
    )
    session_factory = sessionmaker(
        bind=engine,
        autocommit=False,
        autoflush=False,
    )
    return engine, session_factory


_default_settings = get_settings()
engine, SessionLocal = create_engine_and_session(_default_settings.database_url)


def ensure_legacy_unique_room_index(target_engine: Engine) -> None:
    """Verify no duplicate room_ids exist and enforce a unique index on notes.room_id."""
    inspector = inspect(target_engine)
    if not inspector.has_table("notes"):
        return

    with target_engine.connect() as conn:
        duplicates = conn.execute(
            text(
                "SELECT room_id, COUNT(*) AS cnt "
                "FROM notes GROUP BY room_id HAVING COUNT(*) > 1"
            )
        ).fetchall()
        if duplicates:
            dup_rooms = [row[0] for row in duplicates]
            raise RuntimeError(
                f"Duplicate room_id rows found in legacy notes table: {dup_rooms}. "
                "Resolve duplicates before applying unique constraint."
            )

    existing_indexes = inspector.get_indexes("notes")
    existing_uniques = inspector.get_unique_constraints("notes")
    has_unique_room = any(
        idx.get("unique") and idx.get("column_names") == ["room_id"]
        for idx in existing_indexes
    ) or any(
        uc.get("column_names") == ["room_id"] for uc in existing_uniques
    )

    if not has_unique_room:
        with target_engine.begin() as conn:
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_notes_room_id ON notes (room_id)"
                )
            )


def get_db(request: Request) -> Generator[Session, None, None]:
    """Yield a database session from app state or default SessionLocal."""
    session_factory = getattr(request.app.state, "session_factory", SessionLocal)
    db = session_factory()
    try:
        yield db
    finally:
        db.close()
