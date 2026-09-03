from collections import defaultdict

from fastapi import WebSocket


class ConnectionManager:

    def __init__(self):
        self.rooms: dict[str, list[tuple[WebSocket, str]]] = defaultdict(list)

    async def connect(
        self,
        websocket: WebSocket,
        room_id: str,
        username: str
    ):
        await websocket.accept()

        self.rooms[room_id].append(
            (websocket, username)
        )

        print(
            f"[CONNECTED] {username} joined room {room_id}"
        )

        print(
            f"[USERS] {self.users(room_id)}"
        )

    def disconnect(
        self,
        websocket: WebSocket,
        room_id: str
    ):

        connections = self.rooms.get(
            room_id,
            []
        )

        self.rooms[room_id] = [
            (ws, user)
            for ws, user in connections
            if ws is not websocket
        ]

        if not self.rooms[room_id]:
            self.rooms.pop(room_id, None)

        print(
            f"[DISCONNECTED] room={room_id}"
        )

    def users(
        self,
        room_id: str
    ) -> list[str]:

        return [
            username
            for _, username
            in self.rooms.get(room_id, [])
        ]

    async def broadcast(
        self,
        room_id: str,
        message: dict,
        exclude: WebSocket | None = None
    ):

        connections = list(
            self.rooms.get(room_id, [])
        )

        print(
            f"[BROADCAST] room={room_id}"
        )

        print(
            f"[MESSAGE] {message}"
        )

        print(
            f"[RECIPIENTS] {len(connections)}"
        )

        stale_connections = []

        for websocket, username in connections:

            if websocket is exclude:
                continue

            try:

                await websocket.send_json(
                    message
                )

                print(
                    f"[SENT] -> {username}"
                )

            except Exception as error:

                print(
                    f"[SEND ERROR] {username}: {error}"
                )

                stale_connections.append(
                    websocket
                )

        for websocket in stale_connections:

            self.disconnect(
                websocket,
                room_id
            )


manager = ConnectionManager()