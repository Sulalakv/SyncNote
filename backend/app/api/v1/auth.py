"""Authentication endpoints: register, login, demo, refresh, logout, me."""

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from ...core.config import Settings
from ...db.session import get_db
from ...models.entities import User
from ...schemas.auth import (
    AuthResponse,
    DemoRequest,
    LoginRequest,
    LogoutRequest,
    RefreshRequest,
    RegisterRequest,
    UserOut,
)
from ...services.auth_service import (
    create_guest_demo,
    login_user,
    logout_session,
    refresh_session,
    register_user,
)
from .deps import get_app_settings, get_current_user, rate_limit_guard

router = APIRouter(tags=["Auth"])


@router.post(
    "/auth/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_guard("auth_register", 15, 60))],
)
def register(
    payload: RegisterRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return register_user(
        db,
        email=payload.email,
        username=payload.username,
        password=payload.password,
        settings=settings,
    )


@router.post(
    "/auth/login",
    response_model=AuthResponse,
    dependencies=[Depends(rate_limit_guard("auth_login", 30, 60))],
)
def login(
    payload: LoginRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return login_user(
        db, email=payload.email, password=payload.password, settings=settings
    )


@router.post(
    "/auth/demo",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_guard("auth_demo", 20, 60))],
)
def demo(
    payload: DemoRequest | None = None,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return create_guest_demo(
        db,
        username=payload.username if payload else None,
        settings=settings,
    )


@router.post(
    "/auth/refresh",
    response_model=AuthResponse,
    dependencies=[Depends(rate_limit_guard("auth_refresh", 40, 60))],
)
def refresh(
    payload: RefreshRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
):
    return refresh_session(
        db, raw_refresh_token=payload.refresh_token, settings=settings
    )


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(payload: LogoutRequest, db: Session = Depends(get_db)):
    logout_session(db, raw_refresh_token=payload.refresh_token)


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return UserOut.model_validate(current_user)
