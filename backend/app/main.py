"""SyncNote 2.0 FastAPI application factory."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api.v1 import (
    auth as auth_router,
    internal_collab as internal_collab_router,
    invites as invites_router,
    notes as notes_router,
    system as system_router,
    workspaces as workspaces_router,
)
from .core.config import Settings, get_settings
from .core.logging import configure_logging, get_logger
from .core.security import SlidingWindowRateLimiter
from .db.session import Base, build_engine_and_session
from .models import entities as _models  # noqa: F401 - register ORM tables

logger = get_logger("main")


def create_app(
    settings: Settings | None = None,
    *,
    auto_create_schema: bool = False,
) -> FastAPI:
    """Create a configured SyncNote 2.0 FastAPI application."""
    cfg = settings or get_settings()
    configure_logging(cfg.log_level)

    engine, session_factory = build_engine_and_session(cfg.database_url)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        logger.info("api_startup")
        if auto_create_schema:
            Base.metadata.create_all(bind=engine)
        yield
        engine.dispose()
        logger.info("api_shutdown")

    app = FastAPI(
        title="SyncNote 2.0 API",
        description="Real-time collaborative workspace API",
        version="2.0.0",
        lifespan=lifespan,
    )
    app.state.settings = cfg
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.rate_limiter = SlidingWindowRateLimiter()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    app.include_router(system_router.router)
    app.include_router(system_router.router, prefix="/api/v1")
    app.include_router(auth_router.router, prefix="/api/v1")
    app.include_router(workspaces_router.router, prefix="/api/v1")
    app.include_router(notes_router.router, prefix="/api/v1")
    app.include_router(invites_router.router, prefix="/api/v1")
    app.include_router(internal_collab_router.router)

    return app


app = create_app(auto_create_schema=False)
