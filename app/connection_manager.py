"""Room-isolated WebSocket connection manager with structured logging."""

from collections import defaultdict

from fastapi import WebSocket

from .logging_config import get_logger

logger = get_logger("ws.manager")


class ConnectionManager:
    """Manage room-scoped WebSocket connections and presence."""

    def __init__(self) -> None:
        self.rooms: dict[str, list[tuple[WebSocket, str]]] = defaultdict(list)

    async def connect(
        self,
        websocket: WebSocket,
        room_id: str,
        username: str,
    ) -> None:
        """Accept a WebSocket connection and register it in the room."""
        await websocket.accept()
        self.rooms[room_id].append((websocket, username))
        logger.info(
            "ws_connected",
            extra={
                "structured": {
                    "room_id": room_id,
                    "participant_count": len(self.rooms[room_id]),
                }
            },
        )

    def disconnect(self, websocket: WebSocket, room_id: str) -> bool:
        """Remove a WebSocket from a room. Return True if it was present."""
        connections = self.rooms.get(room_id, [])
        remaining = [
            (ws, user) for ws, user in connections if ws is not websocket
        ]
        removed = len(remaining) != len(connections)
        if remaining:
            self.rooms[room_id] = remaining
        else:
            self.rooms.pop(room_id, None)

        if removed:
            logger.info(
                "ws_disconnected",
                extra={
                    "structured": {
                        "room_id": room_id,
                        "participant_count": len(remaining),
                    }
                },
            )
        return removed

    def users(self, room_id: str) -> list[str]:
        """Return display names currently connected in the room."""
        return [username for _, username in self.rooms.get(room_id, [])]

    async def broadcast(
        self,
        room_id: str,
        message: dict,
        exclude: WebSocket | None = None,
    ) -> None:
        """Broadcast a JSON payload to room participants and prune stale sockets."""
        connections = list(self.rooms.get(room_id, []))
        stale_connections: list[WebSocket] = []
        sent_count = 0

        for websocket, _username in connections:
            if websocket is exclude:
                continue
            try:
                await websocket.send_json(message)
                sent_count += 1
            except Exception:
                stale_connections.append(websocket)

        for stale in stale_connections:
            self.disconnect(stale, room_id)

        logger.debug(
            "ws_broadcast",
            extra={
                "structured": {
                    "room_id": room_id,
                    "message_type": message.get("type"),
                    "sent_count": sent_count,
                    "pruned_count": len(stale_connections),
                }
            },
        )


manager = ConnectionManager()
