"""Isolated test fixtures for SyncNote 2.0 backend."""

from pathlib import Path
import sys

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture()
def migrated_db_url(tmp_path: Path) -> str:
    """Create and migrate an isolated temporary SQLite database via Alembic."""
    db_path = tmp_path / "syncnote2_test.db"
    db_url = f"sqlite:///{db_path.as_posix()}"
    alembic_cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    alembic_cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(alembic_cfg, "head")
    return db_url


@pytest.fixture()
def app(migrated_db_url: str):
    """Create an isolated FastAPI app backed by the migrated test database."""
    settings = Settings(
        database_url=migrated_db_url,
        jwt_secret="test-jwt-secret-32-chars-minimum!",
        collab_ticket_secret="test-ticket-secret-32-chars-min!",
        internal_api_secret="test-internal-secret-32-chars!!",
    )
    settings.rate_limit_enabled = False
    return create_app(settings=settings, auto_create_schema=False)


@pytest.fixture()
def client(app):
    """Yield a TestClient with lifespan executed."""
    with TestClient(app) as test_client:
        yield test_client
