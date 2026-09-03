# SyncNote — Real-Time Collaborative Notes Platform

SyncNote is a multi-user collaborative notes application built with FastAPI and WebSockets. Multiple users can join the same room, edit a shared note, and receive updates in real time while the note is persisted with SQLAlchemy and SQLite.

## Key Features
- Real-time collaborative editing with WebSockets
- Room-based multi-user sessions
- Online-user presence
- Persistent note storage with SQLAlchemy + SQLite
- REST API for note creation, retrieval, and updates
- Shareable room links
- Live connection and save status
- Word counter
- Swagger/OpenAPI documentation
- Automated API tests with Pytest
- Docker support

## Tech Stack
**Backend:** Python, FastAPI, WebSockets, SQLAlchemy, SQLite

**Frontend:** HTML5, CSS3, JavaScript

**Testing & DevOps:** Pytest, Docker, Docker Compose

## Architecture
```text
Browser Clients
      │
      ├── REST API ──> FastAPI ──> SQLAlchemy ──> SQLite
      │
      └── WebSocket ──> Connection Manager ──> Room Broadcasts
```

## Project Structure
```text
SyncNote/
├── app/
│   ├── connection_manager.py
│   ├── database.py
│   ├── main.py
│   ├── models.py
│   └── schemas.py
├── static/
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── tests/
│   └── test_api.py
├── Dockerfile
├── docker-compose.yml
├── requirements.txt
└── .gitignore
```

## Run Locally

### 1. Create and activate a virtual environment
```powershell
python -m venv .venv
.venv\Scripts\activate
```

### 2. Install dependencies
```powershell
pip install -r requirements.txt
```

### 3. Start the server
```powershell
uvicorn app.main:app --reload
```

Open `http://127.0.0.1:8000` and Swagger at `http://127.0.0.1:8000/docs`.

## Multi-User Demo
1. Open the application and enter a username.
2. Join or create a room.
3. Open the room link in a second browser/incognito window.
4. Join with another username.
5. Edit the note and observe the update in the other client.

## API Endpoints
- `GET /health`
- `GET /api/v1/rooms/{room_id}/note`
- `POST /api/v1/notes`
- `PUT /api/v1/rooms/{room_id}/note`
- `WebSocket /ws/{room_id}`

## Tests
```powershell
pytest -v
```

The project includes tests for health checks, note creation/retrieval, duplicate-note validation, and note updates.

## Docker
```powershell
docker compose up --build
```

## Internship Project
Developed as **CODTECH Software Development Internship — Task 3**.

## Author
**Khadeeja Sulala K V**

Python Backend Developer | FastAPI | Django | Flask | Machine Learning
