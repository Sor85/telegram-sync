import time
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from telethon.tl import types

from app.config import Settings
from app.main import create_app
from app.media import Problem, parse_link
from app.queue import Jobs
from app.telegram import Media, Telegram
from test_media import document, photo

WEB_KEY = "test-key-for-app-not-for-production"
POST = {"X-Telegram-Sync": "1"}
GOOD = "https://t.me/example/2"


class FakeTelegram:
    fail = False

    async def close(self):
        pass

    async def require(self):
        return object(), 100

    async def status(self):
        return {"step": "ready"}

    async def avatar(self):
        return b"\xff\xd8\xffmock"

    kinds = None

    async def saved(self, before, kinds):
        self.kinds = kinds
        return {"items": [], "next_before": None}

    async def saved_media(self, _client, account, message_id):
        return Media(str(account), "saved", message_id, "42", "片段.mp4", 4, ""), None

    async def link_media(self, _client, account, link, kinds):
        self.kinds = kinds
        if link.message == 3:
            raise Problem("内容受保护，不允许下载。", 403)
        return [(Media(str(account), link.url, link.message, "42", "片段.mp4", 4, ""), None)]

    async def download(self, job, output, on_progress):
        output.write(b"test" if not self.fail else b"te")
        on_progress(output.tell(), job["size"])
        if self.fail:
            raise Problem("连接中断")


def setup(tmp_path, fake):
    settings = Settings(WEB_KEY, tmp_path / "data", tmp_path / "downloads", tmp_path / "frontend")
    return TestClient(create_app(settings, fake)), settings


def unlock(client):
    response = client.post("/api/session/unlock", json={"key": WEB_KEY}, headers=POST)
    assert response.status_code == 200
    assert "HttpOnly" in response.headers["set-cookie"]
    assert "SameSite=strict" in response.headers["set-cookie"]


def wait_for(client, status):
    deadline = time.monotonic() + 3
    while time.monotonic() < deadline:
        jobs = client.get("/api/jobs").json()["items"]
        if jobs and jobs[0]["status"] == status:
            return jobs[0]
        time.sleep(0.02)
    raise AssertionError(jobs)


def test_avatar_requires_web_unlock_and_is_not_cached(tmp_path):
    client, _ = setup(tmp_path, FakeTelegram())
    with client:
        assert client.get("/api/telegram/avatar").status_code == 401
        unlock(client)
        response = client.get("/api/telegram/avatar?v=123")
        assert response.status_code == 200
        assert response.content == b"\xff\xd8\xffmock"
        assert response.headers["content-type"] == "image/jpeg"
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["x-content-type-options"] == "nosniff"


def test_web_access_and_request_source(tmp_path):
    client, _ = setup(tmp_path, FakeTelegram())
    with client:
        assert client.get("/api/health").json() == {"status": "ok"}
        for route in ("/api/saved", "/api/telegram", "/api/jobs", "/api/jobs/" + "a" * 32 + "/file"):
            assert client.get(route).status_code == 401
        assert client.post("/api/session/unlock", json={"key": WEB_KEY}).status_code == 403
        assert client.post("/api/session/unlock", json={"key": WEB_KEY}, headers={**POST, "Sec-Fetch-Site": "cross-site"}).status_code == 403
        for _ in range(12):
            assert client.post("/api/session/unlock", json={"key": "wrong"}, headers=POST).status_code == 401
        assert client.post("/api/session/unlock", json={"key": WEB_KEY}, headers=POST).status_code == 429


@pytest.mark.parametrize("key", ["7", "  示例  ", "a" * 513])
def test_web_access_key_without_length_constraint(tmp_path, monkeypatch, key):
    monkeypatch.setenv("WEB_ACCESS_KEY", key)
    monkeypatch.setenv("TG_API_ID", "")
    monkeypatch.setenv("TG_API_HASH", "")
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("DOWNLOAD_DIR", str(tmp_path / "downloads"))
    monkeypatch.setenv("FRONTEND_DIR", str(tmp_path / "frontend"))
    with TestClient(create_app(Settings.from_env(), FakeTelegram())) as client:
        assert client.post("/api/session/unlock", json={"key": key}, headers=POST).status_code == 200
        assert client.get("/api/session").json() == {"authorized": True, "setup_required": False}


@pytest.mark.parametrize("key", [None, "", "   "])
def test_web_access_key_optional(monkeypatch, key):
    if key is None:
        monkeypatch.delenv("WEB_ACCESS_KEY", raising=False)
    else:
        monkeypatch.setenv("WEB_ACCESS_KEY", key)
    assert not Settings.from_env().web_key.strip()


def test_batch_dedup_retry_and_file(tmp_path):
    fake = FakeTelegram()
    fake.fail = True
    client, settings = setup(tmp_path, fake)
    with client:
        unlock(client)
        response = client.post("/api/jobs", headers=POST, json={"saved_ids": [1], "links": [GOOD, "t.me/example/3"]})
        assert response.status_code == 200
        assert fake.kinds == ("video",)
        assert response.json() == {"added": 1, "duplicates": 1, "errors": [{"entry": "t.me/example/3", "error": "内容受保护，不允许下载。"}]}
        job = wait_for(client, "failed")
        assert job["bytes"] == 2
        assert not list(settings.download_dir.iterdir())
        file_url = f"/api/jobs/{job['id']}/file"
        assert client.get(file_url).status_code == 404
        fake.fail = False
        assert client.post(f"/api/jobs/{job['id']}/retry", headers=POST, json={}).status_code == 200
        job = wait_for(client, "complete")
        assert job["bytes"] == 4
        assert client.get("/api/jobs").json()["counts"] == {"queued": 0, "downloading": 0, "complete": 1, "failed": 0}
        response = client.get(file_url)
        assert response.content == b"test"
        assert response.headers["content-disposition"].startswith("attachment;")
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["content-type"] == "application/octet-stream"
        assert client.get(file_url, headers={"Range": "bytes=1-2"}).content == b"es"
        client.cookies.clear()
        assert client.get(file_url).status_code == 401


def test_interrupted_job_is_restarted(tmp_path):
    fake = FakeTelegram()
    client, settings = setup(tmp_path, fake)
    settings.data_dir.mkdir()
    settings.download_dir.mkdir()
    jobs = Jobs(settings.data_dir / "jobs.sqlite3", settings.download_dir, fake, 1)
    jobs.add([Media("100", "saved", 1, "42", "clip.mp4", 4, "")])
    row = jobs.claim()
    jobs.path(row, partial=True).write_bytes(b"te")
    with client:
        unlock(client)
        wait_for(client, "complete")
    assert jobs.path(row).read_bytes() == b"test"
    assert not jobs.path(row, partial=True).exists()


def test_channel_protection_and_album(tmp_path):
    import asyncio

    chat = types.Channel(101, "Test", types.ChatPhotoEmpty(), datetime.now(timezone.utc), access_hash=22)

    def message(message_id, group):
        return types.Message(message_id, types.PeerChannel(101), grouped_id=group,
                             media=types.MessageMediaDocument(document=document()))

    class Client:
        async def get_entity(self, peer):
            return chat

        async def get_messages(self, _chat, ids):
            return [message(2, 10), message(3, 10), message(4, 11)] if isinstance(ids, list) else message(ids, 10)

    async def run():
        client = Client()
        tg = Telegram(setup(tmp_path, FakeTelegram())[1])
        videos = await tg.link_media(client, 100, parse_link(GOOD))
        assert [video.message_id for video, _ in videos] == [2, 3]
        assert all(video.source.endswith("?single") for video, _ in videos)
        assert len(await tg.link_media(client, 100, parse_link(GOOD + "?single"))) == 1
        with pytest.raises(Problem, match="没有可下载的图片"):
            await tg.link_media(client, 100, parse_link(GOOD), ("photo",))
        chat.noforwards = True
        try:
            await tg.link_media(client, 100, parse_link(GOOD))
        except Problem as exc:
            assert exc.status == 403
        else:
            raise AssertionError("protected content was accepted")

        # The same protected chat downloads once protected content is allowed.
        tg.allow_protected = True
        assert len(await tg.link_media(client, 100, parse_link(GOOD))) == 2

        # Paid and self-destructing media stay blocked even when protected content is allowed.
        paid = types.Message(2, types.PeerChannel(101), media=types.MessageMediaPaidMedia(5, []))
        for blocked in (paid, message(2, 10)):
            blocked.ttl_period = 60
            try:
                await tg.check_media(client, 100, "saved", 2, blocked, chat, quality="highest")
            except Problem as exc:
                assert exc.status == 403
            else:
                raise AssertionError("paid or self-destructing media was accepted")

    asyncio.run(run())


def test_saved_and_link_kinds(tmp_path):
    import asyncio

    fake = FakeTelegram()
    client, _ = setup(tmp_path, fake)
    with client:
        unlock(client)
        assert client.get("/api/saved").status_code == 200
        assert fake.kinds == {"video", "link"}
        assert client.get("/api/saved?kinds=photo,file").status_code == 200
        assert fake.kinds == {"photo", "file"}
        for bad in ("", "audio", "video,,link", "video,photo,file,link,video"):
            assert client.get(f"/api/saved?kinds={bad}").status_code == 422
        body = {"links": [GOOD], "kinds": ["file", "photo", "video"]}
        assert client.post("/api/jobs", headers=POST, json=body).status_code == 200
        assert fake.kinds == ("video", "photo", "file")
        assert client.post("/api/jobs", headers=POST, json={"links": [GOOD], "kinds": []}).status_code == 422

    chat = types.Channel(101, "Test", types.ChatPhotoEmpty(), datetime.now(timezone.utc), access_hash=22)
    album = [
        types.Message(2, types.PeerChannel(101), grouped_id=10, media=types.MessageMediaDocument(document=document())),
        types.Message(3, types.PeerChannel(101), grouped_id=10, media=types.MessageMediaPhoto(photo=photo())),
    ]

    class Client:
        async def get_entity(self, peer):
            return chat

        async def get_messages(self, _chat, ids):
            return album if isinstance(ids, list) else album[0]

    async def run():
        tg = Telegram(setup(tmp_path, FakeTelegram())[1])
        found = await tg.link_media(Client(), 100, parse_link(GOOD), ("photo",))
        assert [(record.message_id, record.filename, record.size) for record, _ in found] == [(3, "photo-3.jpg", 900)]
        assert len(await tg.link_media(Client(), 100, parse_link(GOOD))) == 2

    asyncio.run(run())


def test_runtime_settings_persist_and_reconfigure(tmp_path):
    settings = Settings(WEB_KEY, tmp_path / "data", tmp_path / "downloads", tmp_path / "frontend")
    tg = Telegram(settings)
    client = TestClient(create_app(settings, tg))
    with client:
        assert client.get("/api/settings").status_code == 401
        unlock(client)
        assert client.get("/api/telegram").json() == {"step": "unconfigured"}
        initial = client.get("/api/settings").json()
        assert initial["api_id"] is None
        assert initial["api_hash_configured"] is False
        assert initial["workers"] == 2
        assert initial["allow_protected"] is False
        assert initial["video_quality"] == "original"
        assert initial["sources"] == {"api": "none", "workers": "env"}

        # Missing api_hash on first setup is rejected.
        bad = client.post("/api/settings", headers=POST, json={"api_id": 12345})
        assert bad.status_code == 422

        saved = client.post(
            "/api/settings",
            headers=POST,
            json={"api_id": "123456", "api_hash": "a1b2c3d4e5f60718293a4b5c6d7e8f01", "workers": 4},
        )
        assert saved.status_code == 200
        data = saved.json()
        assert data["api_id"] == 123456
        assert data["api_hash_configured"] is True
        assert data["api_hash_preview"] == "a1b2••••8f01"
        assert data["workers"] == 4
        assert data["sources"] == {"api": "webui", "workers": "webui"}
        assert data["telegram"] == {"step": "phone"}
        assert tg.api_id == 123456

        # Updating only workers preserves saved API credentials.
        updated = client.post("/api/settings", headers=POST, json={"workers": 1})
        assert updated.status_code == 200
        assert updated.json()["api_id"] == 123456
        assert updated.json()["workers"] == 1
        assert tg.api_id == 123456

        # Allowing protected content is persisted and applied to the Telegram client.
        allowed = client.post("/api/settings", headers=POST, json={"allow_protected": True})
        assert allowed.status_code == 200
        assert allowed.json()["allow_protected"] is True
        assert tg.allow_protected is True

        for quality in ("4k", 720, ""):
            invalid = client.post("/api/settings", headers=POST, json={"video_quality": quality})
            assert invalid.status_code == 422
        preferred = client.post("/api/settings", headers=POST, json={"video_quality": "720p"})
        assert preferred.status_code == 200
        assert preferred.json()["video_quality"] == tg.video_quality == "720p"

    # Persisted settings survive restart.
    tg2 = Telegram(settings)
    client2 = TestClient(create_app(settings, tg2))
    with client2:
        unlock(client2)
        reloaded = client2.get("/api/settings").json()
        assert reloaded["api_id"] == 123456
        assert reloaded["workers"] == 1
        assert reloaded["allow_protected"] is True
        assert tg2.api_id == 123456
        assert tg2.allow_protected is True
        assert reloaded["video_quality"] == tg2.video_quality == "720p"
        assert client2.get("/api/telegram").json() == {"step": "phone"}
