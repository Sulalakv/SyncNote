# CODTECH Internship Task 3 Report

## Project Title
**SyncNote — Real-Time Collaborative Notes Platform**

## Objective
Develop a collaborative note-taking platform similar to Google Docs, using WebSocket for real-time updates and supporting multiple users in shared rooms.

## Technology Stack
Python, FastAPI, WebSocket, SQLAlchemy, SQLite, HTML5, CSS3, JavaScript, Pytest and Docker.

## Implementation
The system combines REST APIs with WebSocket communication. REST endpoints provide persistent note operations, while the WebSocket layer maintains room-specific connections and broadcasts edits to other connected users.

## Multi-User Support
Each room has its own connection group. When a user joins, the server sends the current document state and active-user list. Join/leave events are broadcast to other clients. Editing a title or note body sends an `edit` message to the server; the server persists the change and broadcasts a `note_updated` message to the room.

## Persistence
SQLAlchemy stores room ID, title, content, last editor and update timestamp in SQLite. This allows a document to be restored when a user reconnects.

## REST Endpoints
| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/api/v1/rooms/{room_id}/note` | Load room note |
| POST | `/api/v1/notes` | Create note |
| PUT | `/api/v1/rooms/{room_id}/note` | Update note |
| WebSocket | `/ws/{room_id}` | Real-time collaboration |

## Frontend
The responsive interface includes room sharing, username entry, online users, live document editing, connection status, save state and word count.

## Testing
Automated tests cover the health endpoint, note creation/retrieval, duplicate-room protection and note updates. Manual multi-user testing is performed by opening the same room link in two browser windows.

## Conclusion
The project fulfills CODTECH Task 3 by providing a functional multi-user collaborative platform with WebSocket-based real-time updates, persistent storage, REST endpoints, testing and a responsive interface.
