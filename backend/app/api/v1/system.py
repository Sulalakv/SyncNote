"""Liveness and database readiness endpoints."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from ...db.session import get_db

router = APIRouter(tags=["System"])


@router.get("/health")
def health():
    return {"status": "healthy", "service": "syncnote-api", "version": "2.0.0"}


@router.get("/ready")
def ready(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unavailable.",
        )
    return {"status": "ready"}
