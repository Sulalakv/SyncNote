"""Note CRUD, optimistic versioning, tags, pins, archive, ACL, invites, and tickets."""

from app.core.security import decode_socket_ticket


def _register_and_get_ctx(client, email: str, username: str):
    auth = client.post(
        "/api/v1/auth/register",
        json={"email": email, "username": username, "password": "Password123!"},
    ).json()
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    ws_id = client.get("/api/v1/workspaces", headers=headers).json()[0]["id"]
    return auth["user"], headers, ws_id


def test_multi_note_crud_stale_version_tags_pin_and_archive(client):
    _user, headers, ws_id = _register_and_get_ctx(client, "owner@ex.com", "Owner")

    # Create 3 notes
    created_ids = []
    for i in range(3):
        resp = client.post(
            f"/api/v1/workspaces/{ws_id}/notes",
            headers=headers,
            json={"title": f"Note {i}", "tags": ["Engineering", f"Sprint-{i}"]},
        )
        assert resp.status_code == 201
        created_ids.append(resp.json()["id"])

    # List includes welcome + 3 notes = 4
    listed = client.get(f"/api/v1/workspaces/{ws_id}/notes", headers=headers).json()
    assert listed["total"] == 4

    # Search by query and tag
    by_tag = client.get(
        f"/api/v1/workspaces/{ws_id}/notes?tag=sprint-1", headers=headers
    ).json()
    assert by_tag["total"] == 1
    assert by_tag["items"][0]["title"] == "Note 1"

    # Pin Note 2 -> sorted first
    pin_resp = client.put(
        f"/api/v1/notes/{created_ids[2]}/pin",
        headers=headers,
        json={"pinned": True},
    )
    assert pin_resp.status_code == 200
    assert pin_resp.json()["pinned"] is True

    # Optimistic metadata_version check: valid patch succeeds, stale base_version returns 409
    p1 = client.patch(
        f"/api/v1/notes/{created_ids[0]}",
        headers=headers,
        json={"base_version": 1, "title": "Note 0 Revised"},
    )
    assert p1.status_code == 200
    assert p1.json()["metadata_version"] == 2

    stale = client.patch(
        f"/api/v1/notes/{created_ids[0]}",
        headers=headers,
        json={"base_version": 1, "title": "Stale Overwrite"},
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["latest"]["metadata_version"] == 2

    # Archive excludes from default list, appears under archived=true
    arch = client.patch(
        f"/api/v1/notes/{created_ids[0]}",
        headers=headers,
        json={"base_version": 2, "archived": True},
    )
    assert arch.status_code == 200
    active_list = client.get(f"/api/v1/workspaces/{ws_id}/notes", headers=headers).json()
    assert active_list["total"] == 3
    arch_list = client.get(
        f"/api/v1/workspaces/{ws_id}/notes?archived=true", headers=headers
    ).json()
    assert arch_list["total"] == 1


def test_role_matrix_collaborators_invites_and_socket_ticket(client, app):
    owner, owner_hdr, ws_id = _register_and_get_ctx(client, "own@ex.com", "Owner")
    editor, editor_hdr, _ = _register_and_get_ctx(client, "ed@ex.com", "Editor")
    viewer, viewer_hdr, _ = _register_and_get_ctx(client, "view@ex.com", "Viewer")
    outsider, outsider_hdr, _ = _register_and_get_ctx(client, "out@ex.com", "Outsider")

    note = client.post(
        f"/api/v1/workspaces/{ws_id}/notes",
        headers=owner_hdr,
        json={"title": "Shared Spec", "tags": ["spec"]},
    ).json()
    note_id = note["id"]

    # Outsider gets 404 (no existence leakage)
    assert client.get(f"/api/v1/notes/{note_id}", headers=outsider_hdr).status_code == 404
    assert (
        client.post(f"/api/v1/notes/{note_id}/socket-ticket", headers=outsider_hdr).status_code
        == 404
    )

    # Owner grants viewer by email & creates editor invite link
    g_view = client.post(
        f"/api/v1/notes/{note_id}/collaborators",
        headers=owner_hdr,
        json={"email": "view@ex.com", "permission": "viewer"},
    )
    assert g_view.status_code == 201

    invite = client.post(
        f"/api/v1/notes/{note_id}/invites",
        headers=owner_hdr,
        json={"permission": "editor", "expires_in_hours": 24, "max_uses": 2},
    ).json()
    redeem = client.post(
        "/api/v1/invites/redeem",
        headers=editor_hdr,
        json={"token": invite["token"]},
    )
    assert redeem.status_code == 200
    assert redeem.json()["permission"] == "editor"

    # Both editor and viewer see note in /notes/shared
    assert (
        client.get("/api/v1/notes/shared", headers=editor_hdr).json()["total"] == 1
    )
    assert (
        client.get("/api/v1/notes/shared", headers=viewer_hdr).json()["total"] == 1
    )

    # Viewer permissions: can read, pin personally, get viewer ticket; CANNOT edit/tags/archive/share/delete
    assert client.get(f"/api/v1/notes/{note_id}", headers=viewer_hdr).status_code == 200
    assert (
        client.put(
            f"/api/v1/notes/{note_id}/pin", headers=viewer_hdr, json={"pinned": True}
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/v1/notes/{note_id}",
            headers=viewer_hdr,
            json={"base_version": 1, "title": "Viewer Hack"},
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/api/v1/notes/{note_id}/tags",
            headers=viewer_hdr,
            json={"tags": ["hacked"]},
        ).status_code
        == 403
    )
    assert client.delete(f"/api/v1/notes/{note_id}", headers=viewer_hdr).status_code == 403

    # Editor permissions: can edit title/tags; CANNOT archive, delete, or share
    assert (
        client.patch(
            f"/api/v1/notes/{note_id}",
            headers=editor_hdr,
            json={"base_version": 1, "title": "Shared Spec v2"},
        ).status_code
        == 200
    )
    assert (
        client.put(
            f"/api/v1/notes/{note_id}/tags",
            headers=editor_hdr,
            json={"tags": ["spec", "reviewed"]},
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/v1/notes/{note_id}",
            headers=editor_hdr,
            json={"base_version": 2, "archived": True},
        ).status_code
        == 403
    )
    assert client.delete(f"/api/v1/notes/{note_id}", headers=editor_hdr).status_code == 403
    assert (
        client.post(
            f"/api/v1/notes/{note_id}/invites",
            headers=editor_hdr,
            json={"permission": "viewer"},
        ).status_code
        == 403
    )

    # Socket ticket verification
    t_resp = client.post(
        f"/api/v1/notes/{note_id}/socket-ticket", headers=viewer_hdr
    ).json()
    claims = decode_socket_ticket(
        t_resp["ticket"], app.state.settings.collab_ticket_secret
    )
    assert claims["sub"] == viewer["id"]
    assert claims["note_id"] == note_id
    assert claims["role"] == "viewer"
    assert claims["generation"] == 1

    # Owner revokes viewer -> viewer immediately loses access
    rev = client.delete(
        f"/api/v1/notes/{note_id}/collaborators/{viewer['id']}",
        headers=owner_hdr,
    )
    assert rev.status_code == 204
    assert client.get(f"/api/v1/notes/{note_id}", headers=viewer_hdr).status_code == 404
