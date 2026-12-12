# CODTECH Task 3 — SyncNote Real-Time Collaborative Notes Platform

A multi-user note-taking platform built for CODTECH Software Development Internship Task 3. It uses FastAPI REST endpoints for persistence and WebSocket rooms for real-time updates.

## Stack
Python 3.10+, FastAPI, WebSocket, SQLAlchemy, SQLite, HTML5, CSS3, JavaScript, Pytest, Docker.

## Features
- Multi-user collaboration rooms
- Real-time note synchronization
- Persistent SQLite notes
- Online-user presence
- Shareable room links
- REST API and WebSocket API
- Responsive UI
- Connection and save status
- Word counter
- Automated API tests
- Docker support
- Swagger/OpenAPI documentation

## Run on Windows
```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```
Open **http://127.0.0.1:8000**.

Swagger: **http://127.0.0.1:8000/docs**

## Multi-user demonstration
1. Open the application.
2. Enter a name and click Join room.
3. Copy the room link.
4. Open it in another browser/incognito window.
5. Enter a different name.
6. Edit the same note. The second client receives the update through WebSocket.

## Endpoints
- GET `/health`
- GET `/api/v1/rooms/{room_id}/note`
- POST `/api/v1/notes`
- PUT `/api/v1/rooms/{room_id}/note`
- WebSocket `/ws/{room_id}`

## Tests
```powershell
pytest -q
```

## Docker
```powershell
docker compose up --build
```

## Architecture
Browser clients → FastAPI WebSocket Connection Manager → room broadcasts; REST/SQLAlchemy → SQLite persistence.
