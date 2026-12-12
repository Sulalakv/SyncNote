"""Isolated test fixtures using temporary SQLite databases."""

from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture()
def isolated_app(tmp_path: Path):
    """Create a FastAPI app instance backed by an isolated temporary SQLite file."""
    db_path = tmp_path / "test_syncnote.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    settings = Settings()
    settings.database_url = db_url
    settings.max_ws_message_bytes = 4096
    app = create_app(database_url=db_url, settings=settings)
    return app


@pytest.fixture()
def client(isolated_app):
    """Yield a TestClient with lifespan startup/shutdown executed."""
    with TestClient(isolated_app) as test_client:
        yield test_client
