"""Structured JSON logging without leaking note content, tokens, or PII."""

from datetime import datetime, timezone
import json
import logging
from typing import Any


class StructuredJsonFormatter(logging.Formatter):
    """Render structured log lines with UTC timestamp."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "event": record.getMessage(),
        }
        extra = getattr(record, "structured", None)
        if isinstance(extra, dict):
            payload.update(extra)
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging(level: str = "INFO") -> None:
    """Configure namespaced syncnote logger."""
    root = logging.getLogger("syncnote")
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    if not root.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(StructuredJsonFormatter())
        root.addHandler(handler)


def get_logger(name: str) -> logging.Logger:
    """Return a child logger under syncnote."""
    return logging.getLogger(f"syncnote.{name}")
