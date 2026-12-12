"""Internal CRDT persistence, version snapshots, safe restore, and export tests."""

import base64


def test_internal_crdt_state_restore_generation_gate_and_export(client, app):
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "hist@example.com",
            "username": "HistOwner",
            "password": "Password123!",
        },
    ).json()
    hdr = {"Authorization": f"Bearer {reg['access_token']}"}
    ws_id = client.get("/api/v1/workspaces", headers=hdr).json()[0]["id"]
    note = client.post(
        f"/api/v1/workspaces/{ws_id}/notes",
        headers=hdr,
        json={"title": "Design Doc"},
    ).json()
    note_id = note["id"]

    # Unauthorized internal call rejected
    unauth = client.get(f"/internal/collab/notes/{note_id}/state")
    assert unauth.status_code == 401

    int_hdr = {"X-Internal-Secret": app.state.settings.internal_api_secret}

    # Append 2 updates in generation 1
    u1_b64 = base64.b64encode(b"update-1").decode("ascii")
    u2_b64 = base64.b64encode(b"update-2").decode("ascii")
    r1 = client.post(
        f"/internal/collab/notes/{note_id}/updates",
        headers=int_hdr,
        json={
            "generation": 1,
            "update_b64": u1_b64,
            "actor_id": reg["user"]["id"],
            "plain_text_preview": "Version one text",
        },
    )
    assert r1.status_code == 200
    assert r1.json()["sequence"] == 1

    # Save history checkpoint snapshot at seq 1
    snap1 = client.post(
        f"/internal/collab/notes/{note_id}/snapshots",
        headers=int_hdr,
        json={
            "generation": 1,
            "covered_sequence": 1,
            "state_b64": base64.b64encode(b"snap-1-bytes").decode("ascii"),
            "plain_text_preview": "Version one text",
            "label": "Checkpoint 1",
            "is_history_checkpoint": True,
            "created_by": reg["user"]["id"],
        },
    ).json()

    # Append update 2 after snapshot
    r2 = client.post(
        f"/internal/collab/notes/{note_id}/updates",
        headers=int_hdr,
        json={
            "generation": 1,
            "update_b64": u2_b64,
            "actor_id": reg["user"]["id"],
            "plain_text_preview": "Version two text",
        },
    )
    assert r2.status_code == 200
    assert r2.json()["sequence"] == 2

    # Internal state returns snapshot + only subsequent update 2
    state = client.get(
        f"/internal/collab/notes/{note_id}/state", headers=int_hdr
    ).json()
    assert state["generation"] == 1
    assert state["covered_sequence"] == 1
    assert state["updates_b64"] == [u2_b64]
    assert state["last_sequence"] == 2

    # Export Markdown & Text
    md = client.get(f"/api/v1/notes/{note_id}/export?format=md", headers=hdr)
    assert md.status_code == 200
    assert "# Design Doc" in md.text
    assert "Version two text" in md.text

    txt = client.get(f"/api/v1/notes/{note_id}/export?format=txt", headers=hdr)
    assert txt.status_code == 200
    assert "Design Doc" in txt.text

    # Owner restores Checkpoint 1 -> bumps generation to 2 and preserves pre-restore backup
    restore = client.post(
        f"/api/v1/notes/{note_id}/versions/{snap1['id']}/restore",
        headers=hdr,
        json={"label": "Restored to Checkpoint 1"},
    )
    assert restore.status_code == 200
    res_data = restore.json()
    assert res_data["new_generation"] == 2
    assert res_data["note"]["plain_text_preview"] == "Version one text"

    # Stale generation 1 updates are rejected with 409!
    stale_upd = client.post(
        f"/internal/collab/notes/{note_id}/updates",
        headers=int_hdr,
        json={"generation": 1, "update_b64": u1_b64},
    )
    assert stale_upd.status_code == 409

    # Versions list includes pre-restore backup + restored checkpoint
    versions = client.get(f"/api/v1/notes/{note_id}/versions", headers=hdr).json()
    labels = [v["label"] for v in versions]
    assert "Pre-restore backup" in labels
    assert "Restored to Checkpoint 1" in labels
