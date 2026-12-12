# SyncNote WebSocket & CRDT Architecture

## System Overview

**SyncNote** uses FastAPI WebSockets paired with room-level connection managers to broadcast incremental document deltas with sub-50ms latency.

### Core Architecture Decisions
- [x] Room-isolated WebSocket connection pooling (`ws://api/notes/{note_id}`)
- [x] Optimistic UI updates with automatic reconnect & state reconciliation
- [ ] PostgreSQL snapshot persistence every 30 seconds of active edits
- [ ] Role-based access guards (`Owner`, `Editor`, `Viewer`) on WS handshake

### FastAPI Room Broadcaster Snippet
```python
class ConnectionManager:
    def __init__(self):
        self.rooms: dict[str, list[WebSocket]] = {}

    async def broadcast(self, note_id: str, payload: dict, sender: WebSocket):
        for connection in self.rooms.get(note_id, []):
            if connection != sender:
                await connection.send_json(payload)
```

> **Note:** Always validate JWT claims before accepting the WebSocket upgrade to prevent unauthorized room eavesdropping.