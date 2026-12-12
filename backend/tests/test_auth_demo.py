"""Authentication, Argon2id hashing, token rotation, and guest demo isolation tests."""

from datetime import timedelta

from app.core.security import utc_now
from app.models.entities import User


def test_register_login_me_and_duplicate_email(client):
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "  Alice@Example.com ",
            "username": "Alice",
            "password": "StrongPassword123!",
        },
    )
    assert reg.status_code == 201
    data = reg.json()
    assert data["user"]["email"] == "alice@example.com"
    assert data["user"]["is_guest"] is False

    # Duplicate normalized email -> 409
    dup = client.post(
        "/api/v1/auth/register",
        json={
            "email": "alice@example.com",
            "username": "Alice2",
            "password": "StrongPassword123!",
        },
    )
    assert dup.status_code == 409

    # Wrong password -> 401
    bad_login = client.post(
        "/api/v1/auth/login",
        json={"email": "alice@example.com", "password": "wrong"},
    )
    assert bad_login.status_code == 401

    # Valid login + /me
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "ALICE@example.com", "password": "StrongPassword123!"},
    )
    assert login.status_code == 200
    token = login.json()["access_token"]
    me = client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["username"] == "Alice"


def test_refresh_rotation_reuse_detection_and_logout(client):
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "rotator@example.com",
            "username": "Rotator",
            "password": "Password123!",
        },
    ).json()
    refresh_1 = reg["refresh_token"]

    # First refresh succeeds and issues refresh_2
    r1 = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_1})
    assert r1.status_code == 200
    refresh_2 = r1.json()["refresh_token"]
    assert refresh_2 != refresh_1

    # Reusing refresh_1 triggers reuse detection and revokes refresh_2 too
    reuse = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_1})
    assert reuse.status_code == 401

    revoked_2 = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_2})
    assert revoked_2.status_code == 401

    # Fresh login + logout revokes refresh token
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "rotator@example.com", "password": "Password123!"},
    ).json()
    out = client.post(
        "/api/v1/auth/logout",
        json={"refresh_token": login["refresh_token"]},
    )
    assert out.status_code == 204
    after_logout = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": login["refresh_token"]},
    )
    assert after_logout.status_code == 401


def test_guest_demo_isolation_and_expiry_cleanup(client, app):
    g1 = client.post("/api/v1/auth/demo", json={"username": "Recruiter1"}).json()
    g2 = client.post("/api/v1/auth/demo", json={"username": "Recruiter2"}).json()

    ws1 = client.get(
        "/api/v1/workspaces",
        headers={"Authorization": f"Bearer {g1['access_token']}"},
    ).json()
    assert len(ws1) == 1
    notes1 = client.get(
        f"/api/v1/workspaces/{ws1[0]['id']}/notes",
        headers={"Authorization": f"Bearer {g1['access_token']}"},
    ).json()
    assert notes1["total"] == 2
    g1_note_id = notes1["items"][0]["id"]

    # Guest 2 cannot access Guest 1's workspace or note
    cross_ws = client.get(
        f"/api/v1/workspaces/{ws1[0]['id']}/notes",
        headers={"Authorization": f"Bearer {g2['access_token']}"},
    )
    assert cross_ws.status_code == 404
    cross_note = client.get(
        f"/api/v1/notes/{g1_note_id}",
        headers={"Authorization": f"Bearer {g2['access_token']}"},
    )
    assert cross_note.status_code == 404

    # Expire Guest 1 in DB -> rejected with 401 and cleaned up on next demo creation
    with app.state.session_factory() as db:
        u1 = db.query(User).filter(User.username == "Recruiter1").one()
        u1.expires_at = utc_now() - timedelta(minutes=5)
        db.commit()

    expired_me = client.get(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {g1['access_token']}"},
    )
    assert expired_me.status_code == 401

    # Creating Guest 3 cleans up expired Guest 1 while keeping Guest 2 intact
    g3 = client.post("/api/v1/auth/demo", json={"username": "Recruiter3"})
    assert g3.status_code == 201
    with app.state.session_factory() as db:
        assert db.query(User).filter(User.username == "Recruiter1").first() is None
        assert db.query(User).filter(User.username == "Recruiter2").first() is not None
