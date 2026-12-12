"""Baseline REST API and schema integrity tests."""

from pathlib import Path
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from app.database import Base, create_engine_and_session, ensure_legacy_unique_room_index
from app.models import Note


def test_health(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "healthy"
    assert body["service"] == "realtime-collaboration"


def test_get_missing_note_returns_404_without_creating(client):
    resp = client.get("/api/v1/rooms/MISSING1/note")
    assert resp.status_code == 404
    # Second GET still returns 404 (strictly read-only)
    resp2 = client.get("/api/v1/rooms/MISSING1/note")
    assert resp2.status_code == 404


def test_explicit_create_get_and_duplicate_conflict(client):
    create_resp = client.post(
        "/api/v1/notes",
        json={"room_id": "TEST_ROOM", "title": "Team Notes", "content": "Hello"},
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    assert created["room_id"] == "TEST_ROOM"
    assert created["title"] == "Team Notes"
    assert created["updated_at"].endswith(("Z", "+00:00"))

    get_resp = client.get("/api/v1/rooms/TEST_ROOM/note")
    assert get_resp.status_code == 200
    assert get_resp.json()["title"] == "Team Notes"

    dup_resp = client.post(
        "/api/v1/notes",
        json={"room_id": "TEST_ROOM", "title": "Duplicate"},
    )
    assert dup_resp.status_code == 409


def test_put_update_existing_and_missing_404(client):
    missing_resp = client.put(
        "/api/v1/rooms/NO_SUCH_ROOM/note",
        json={"title": "Updated", "content": "New", "updated_by": "Tester"},
    )
    assert missing_resp.status_code == 404

    client.post(
        "/api/v1/notes",
        json={"room_id": "ROOM2", "title": "Initial", "content": "Old"},
    )
    update_resp = client.put(
        "/api/v1/rooms/ROOM2/note",
        json={"title": "Updated", "content": "New", "updated_by": "Tester"},
    )
    assert update_resp.status_code == 200
    data = update_resp.json()
    assert data["title"] == "Updated"
    assert data["content"] == "New"
    assert data["updated_by"] == "Tester"


def test_validation_rejects_oversized_or_invalid_room(client):
    bad_room = client.post(
        "/api/v1/notes",
        json={"room_id": "bad room!", "title": "Valid"},
    )
    assert bad_room.status_code == 422

    oversized = client.post(
        "/api/v1/notes",
        json={"room_id": "BIG1", "title": "Big", "content": "x" * 500_001},
    )
    assert oversized.status_code == 422


def test_db_unique_constraint_and_duplicate_check(tmp_path: Path):
    db_file = tmp_path / "dup_check.db"
    eng = create_engine(f"sqlite:///{db_file.as_posix()}")
    with eng.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE notes ("
                "id INTEGER PRIMARY KEY, room_id VARCHAR(80) NOT NULL, "
                "title VARCHAR(200) NOT NULL, content TEXT NOT NULL, "
                "updated_by VARCHAR(80) NOT NULL, updated_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO notes (id, room_id, title, content, updated_by, updated_at) "
                "VALUES (1, 'DUP', 'A', '', 'sys', '2026-01-01'), "
                "(2, 'DUP', 'B', '', 'sys', '2026-01-01')"
            )
        )

    with pytest.raises(RuntimeError, match="Duplicate room_id"):
        ensure_legacy_unique_room_index(eng)
    eng.dispose()

    # Fresh ORM schema enforces uniqueness at DB level
    orm_eng, session_factory = create_engine_and_session(
        f"sqlite:///{(tmp_path / 'orm_unique.db').as_posix()}"
    )
    Base.metadata.create_all(bind=orm_eng)
    with session_factory() as db:
        db.add(Note(room_id="U1", title="One", content=""))
        db.commit()
        db.add(Note(room_id="U1", title="Two", content=""))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()
    orm_eng.dispose()
