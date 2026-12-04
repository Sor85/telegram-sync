import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.access import WebAccess
from app.config import Settings
from app.main import create_app
from app.media import Problem
from test_app import FakeTelegram, POST


def settings(tmp_path, key=""):
    return Settings(key, tmp_path / "data", tmp_path / "downloads", tmp_path / "frontend")


@pytest.mark.parametrize("key", ["7", "  示例  ", "x" * 513])
def test_initial_setup_persists_and_unlocks_after_restart(tmp_path, key):
    config = settings(tmp_path)
    with TestClient(create_app(config, FakeTelegram())) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/session").json() == {"authorized": False, "setup_required": True}
        client.cookies.set("telegram_sync_session", "")
        assert client.get("/api/settings").status_code == 401
        assert client.get("/api/telegram").status_code == 401
        assert client.get("/api/jobs").status_code == 401
        assert client.post("/api/jobs", json={"saved_ids": [1]}, headers=POST).status_code == 401
        assert client.post("/api/session/unlock", json={"key": ""}, headers=POST).status_code == 409

        response = client.post("/api/session/setup", json={"key": key, "confirmation": key}, headers=POST)
        assert response.status_code == 200
        assert response.json() == {"authorized": True, "setup_required": False}
        assert "HttpOnly" in response.headers["set-cookie"]
        assert "SameSite=strict" in response.headers["set-cookie"]
        assert client.get("/api/settings").status_code == 200
        credential = config.data_dir / "web-access.json"
        assert credential.stat().st_mode & 0o777 == 0o600
        record = json.loads(credential.read_text())
        assert set(record) == {"scheme", "salt", "verifier"}
        assert record["verifier"] != key
        original_bytes = credential.read_bytes()
        response = client.post("/api/session/setup", json={"key": "different", "confirmation": "different"}, headers=POST)
        assert response.status_code == 409
        assert credential.read_bytes() == original_bytes
        assert client.post("/api/session/lock", json={}, headers=POST).status_code == 200
        assert client.get("/api/jobs").status_code == 401

    with TestClient(create_app(config, FakeTelegram())) as client:
        assert client.get("/api/session").json() == {"authorized": False, "setup_required": False}
        assert client.post("/api/session/unlock", json={"key": "wrong"}, headers=POST).status_code == 401
        assert client.post("/api/session/unlock", json={"key": key}, headers=POST).status_code == 200
        assert client.get("/api/jobs").status_code == 200


@pytest.mark.parametrize("payload", [
    {"key": "", "confirmation": ""},
    {"key": "   ", "confirmation": "   "},
    {"key": "abc", "confirmation": "def"},
    {"key": "abc"},
])
def test_setup_rejects_invalid_credentials(tmp_path, payload):
    config = settings(tmp_path)
    with TestClient(create_app(config, FakeTelegram())) as client:
        assert client.post("/api/session/setup", json=payload, headers=POST).status_code == 422
        assert client.get("/api/session").json()["setup_required"] is True
        assert not (config.data_dir / "web-access.json").exists()


def test_setup_source_checks_and_environment_override(tmp_path):
    config = settings(tmp_path)
    with TestClient(create_app(config, FakeTelegram())) as client:
        payload = {"key": "local-key", "confirmation": "local-key"}
        assert client.post("/api/session/setup", json=payload).status_code == 403
        assert client.post("/api/session/setup", json=payload, headers={**POST, "Sec-Fetch-Site": "cross-site"}).status_code == 403
        assert client.post("/api/session/setup", json=payload, headers=POST).status_code == 200

    with TestClient(create_app(replace(config, web_key="env-key"), FakeTelegram())) as client:
        assert client.get("/api/session").json()["setup_required"] is False
        assert client.post("/api/session/setup", json=payload, headers=POST).status_code == 409
        assert client.post("/api/session/unlock", json={"key": "local-key"}, headers=POST).status_code == 401
        assert client.post("/api/session/unlock", json={"key": "env-key"}, headers=POST).status_code == 200


@pytest.mark.parametrize("content", ["{", "[]", '{"scheme":"scrypt-v1","salt":"00","verifier":"00"}'])
def test_invalid_credential_never_reopens_setup(tmp_path, content):
    config = settings(tmp_path)
    config.data_dir.mkdir()
    (config.data_dir / "web-access.json").write_text(content)
    with pytest.raises(RuntimeError, match="访问密钥配置无法读取"):
        with TestClient(create_app(config, FakeTelegram())):
            pass


def test_atomic_setup_cannot_overwrite_another_setup(tmp_path):
    first = WebAccess(tmp_path, "")
    second = WebAccess(tmp_path, "")

    def setup_once(pair):
        access, key = pair
        try:
            access.setup(key)
            return key
        except Problem as exc:
            assert exc.status == 409
            return None

    with ThreadPoolExecutor(max_workers=2) as executor:
        winners = [key for key in executor.map(setup_once, [(first, "one"), (second, "two")]) if key]
    assert len(winners) == 1
    assert WebAccess(tmp_path, "").verify(winners[0])
    assert not list(tmp_path.glob(".web-access-*"))


def test_saved_key_unlock_rate_limit(tmp_path):
    access = WebAccess(tmp_path, "")
    access.setup("saved-key")
    config = Settings("", tmp_path, tmp_path / "downloads", tmp_path / "frontend")
    with TestClient(create_app(config, FakeTelegram())) as client:
        for _ in range(12):
            assert client.post("/api/session/unlock", json={"key": "wrong"}, headers=POST).status_code == 401
        assert client.post("/api/session/unlock", json={"key": "saved-key"}, headers=POST).status_code == 429
