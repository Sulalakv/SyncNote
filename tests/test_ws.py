"""Baseline WebSocket collaboration, validation, and cleanup tests."""


def test_two_client_sync_and_disconnect_presence(client):
    with client.websocket_connect("/ws/ROOM_WS?username=Alice") as ws_a:
        init_a = ws_a.receive_json()
        assert init_a["type"] == "initial_state"
        assert init_a["users"] == ["Alice"]

        with client.websocket_connect("/ws/ROOM_WS?username=Bob") as ws_b:
            init_b = ws_b.receive_json()
            assert init_b["type"] == "initial_state"
            assert set(init_b["users"]) == {"Alice", "Bob"}

            joined_msg = ws_a.receive_json()
            assert joined_msg["type"] == "presence"
            assert joined_msg["action"] == "joined"
            assert joined_msg["username"] == "Bob"

            ws_a.send_json(
                {
                    "type": "edit",
                    "title": "Shared Doc",
                    "content": "Hello from Alice",
                }
            )
            saved_ack = ws_a.receive_json()
            assert saved_ack["type"] == "saved"

            remote_update = ws_b.receive_json()
            assert remote_update["type"] == "note_updated"
            assert remote_update["note"]["title"] == "Shared Doc"
            assert remote_update["note"]["content"] == "Hello from Alice"
            assert remote_update["note"]["updated_by"] == "Alice"

        # Bob exited context -> Alice must receive presence 'left'
        left_msg = ws_a.receive_json()
        assert left_msg["type"] == "presence"
        assert left_msg["action"] == "left"
        assert left_msg["username"] == "Bob"
        assert left_msg["users"] == ["Alice"]

    # Persistence verified via read-only GET
    get_resp = client.get("/api/v1/rooms/ROOM_WS/note")
    assert get_resp.status_code == 200
    assert get_resp.json()["content"] == "Hello from Alice"


def test_ws_rejects_malformed_and_oversized_messages(client):
    with client.websocket_connect("/ws/SAFE_ROOM?username=Tester") as ws:
        _ = ws.receive_json()

        # Malformed JSON
        ws.send_text("{not-json")
        err1 = ws.receive_json()
        assert err1["type"] == "error"
        assert err1["code"] == "invalid_json"

        # Unsupported message type
        ws.send_json({"type": "unknown_op"})
        err2 = ws.receive_json()
        assert err2["type"] == "error"
        assert err2["code"] == "unsupported_message"

        # Oversized frame (> 4096 bytes in test fixture)
        ws.send_json(
            {"type": "edit", "title": "Big", "content": "a" * 5000}
        )
        err3 = ws.receive_json()
        assert err3["type"] == "error"
        assert err3["code"] == "payload_too_large"

        # Connection remains healthy after bad payloads
        ws.send_json({"type": "edit", "title": "OK", "content": "Recovered"})
        saved = ws.receive_json()
        assert saved["type"] == "saved"


def test_ws_cleanup_on_unexpected_exception(client, isolated_app):
    manager = isolated_app.state.manager
    with client.websocket_connect("/ws/ERR_ROOM?username=Observer") as ws_obs:
        _ = ws_obs.receive_json()

        with client.websocket_connect("/ws/ERR_ROOM?username=Faulty") as ws_bad:
            _ = ws_bad.receive_json()
            _ = ws_obs.receive_json()  # joined

            # Send binary frame while server expects text -> triggers exception & finally cleanup
            ws_bad.send_bytes(b"\x00\x01\x02")

        left = ws_obs.receive_json()
        assert left["type"] == "presence"
        assert left["action"] == "left"
        assert left["username"] == "Faulty"
        assert manager.users("ERR_ROOM") == ["Observer"]
