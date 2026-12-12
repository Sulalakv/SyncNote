"""Alembic migration lifecycle and legacy SQLite importer tests."""

from pathlib import Path
import sqlite3

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.db.import_legacy import import_legacy_sqlite_notes
from app.models.entities import Note, User, Workspace


BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_alembic_upgrade_downgrade_roundtrip(tmp_path: Path):
    db_url = f"sqlite:///{(tmp_path / 'alembic_rt.db').as_posix()}"
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    tables = set(inspect(eng).get_table_names())
    expected = {
        "users",
        "workspaces",
        "workspace_members",
        "notes",
        "note_collaborators",
        "note_user_state",
        "tags",
        "note_tags",
        "crdt_updates",
        "note_snapshots",
        "share_invites",
        "sessions",
    }
    assert expected.issubset(tables)

    command.downgrade(cfg, "base")
    tables_after_down = set(inspect(eng).get_table_names())
    assert not (expected & tables_after_down)

    command.upgrade(cfg, "head")
    assert expected.issubset(set(inspect(eng).get_table_names()))
    eng.dispose()


def test_legacy_sqlite_import_preserves_duplicates_and_unicode(tmp_path: Path, app):
    legacy_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(legacy_path)
    conn.execute(
        "CREATE TABLE notes (id INTEGER PRIMARY KEY, room_id TEXT, title TEXT, content TEXT, updated_by TEXT)"
    )
    conn.execute(
        "INSERT INTO notes VALUES (1, 'ROOM1', 'Café Notes ☕', 'Unicode body 🚀', 'alice')"
    )
    conn.execute(
        "INSERT INTO notes VALUES (2, 'ROOM1', 'Café Notes ☕', 'Second duplicate', 'bob')"
    )
    conn.commit()
    conn.close()

    with app.state.session_factory() as db:
        owner = User(email="importer@example.com", username="Importer", password_hash="x")
        db.add(owner)
        db.flush()
        ws = Workspace(owner_id=owner.id, name="Imported")
        db.add(ws)
        db.commit()

        report = import_legacy_sqlite_notes(str(legacy_path), db, owner.id, ws.id)
        assert report == {"source_count": 2, "imported_count": 2}
        imported_notes = db.query(Note).filter(Note.workspace_id == ws.id).all()
        assert len(imported_notes) == 2
        titles = {n.title for n in imported_notes}
        assert "Café Notes ☕" in titles
        assert "Café Notes ☕ (Legacy #2)" in titles
        previews = {n.plain_text_preview for n in imported_notes}
        assert "Unicode body 🚀" in previews
