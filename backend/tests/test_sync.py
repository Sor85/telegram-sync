import asyncio
import sqlite3
import time
from dataclasses import replace
from datetime import datetime, timezone

from fastapi.testclient import TestClient
from telethon.tl import types

from app.config import Settings
from app.main import create_app
from app.media import Problem
from app.queue import Jobs
from app.telegram import Telegram
from test_app import GOOD, POST, WEB_KEY, unlock
from test_media import document, photo


def saved(document_id, name, message_id=None):
    doc = document(name)
    doc.id = document_id
    return types.Message(message_id or document_id, types.PeerUser(100), media=types.MessageMediaDocument(document=doc))


class History(Telegram):
    def __init__(self, settings, messages):
        super().__init__(settings)
        self.messages = messages
        self.account = 100
        self.pages = []
        self.downloaded = []
        self.bodies = {}
        self.link_error = Problem("当前账号无法访问此消息。", 403)
        self.link_kinds = None

    async def require(self):
        return self, self.account

    async def status(self):
        return {"step": "ready", "name": "模拟收藏"}

    async def get_messages(self, peer, limit):
        assert peer == "me"
        return self.messages[-limit:][::-1]

    async def iter_messages(self, peer, *, min_id, reverse, limit):
        assert peer == "me" and reverse
        self.pages.append(min_id)
        for msg in [m for m in self.messages if m.id > min_id][:limit]:
            yield msg

    async def link_media(self, client, account, link, kinds):
        self.link_kinds = kinds
        raise self.link_error

    async def download(self, job, output, on_progress):
        self.downloaded.append(job["document_id"])
        await asyncio.sleep(0.01)
        output.write(self.bodies.get(job["document_id"], b"test"))
        on_progress(output.tell(), job["size"])


def setup_sync(tmp_path, messages, kinds=None):
    directory = (tmp_path / "sync").resolve()
    directory.mkdir(exist_ok=True)
    settings = Settings(WEB_KEY, tmp_path / "data", tmp_path / "downloads", tmp_path / "frontend", sync_root=directory)
    tg = History(settings, messages)
    payload = {"enabled": False, "interval": 60, "directory": str(directory), "kinds": kinds or ["video"],
               "start": 0, "start_note": ""}
    return TestClient(create_app(settings, tg)), tg, directory, payload


def until(fetch, check):
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        result = fetch()
        if check(result):
            return result
        time.sleep(0.01)
    raise AssertionError(result)


def preview(client):
    response = client.post("/api/sync/preview", headers=POST, json={})
    assert response.status_code == 202, response.text
    return until(lambda: client.get("/api/sync").json(), lambda data: data["phase"] == "idle")


def run_preview(client, pending):
    return client.post("/api/sync/run", headers=POST, json={"token": pending["token"]})


def finished(client, count):
    return until(lambda: client.get("/api/jobs").json(), lambda data: data["counts"]["complete"] == count)["items"]


def test_preview_then_import_and_deduplicate(tmp_path):
    attached = types.Message(5, types.PeerUser(100), media=types.MessageMediaPhoto(photo=photo()))
    messages = [saved(1, "already.mp4"), saved(2, "same-bytes.mp4"), saved(3, "collision.mp4"),
                saved(3, "repeat.mp4", 4), attached, types.Message(6, types.PeerUser(100), message=GOOD)]
    client, tg, directory, payload = setup_sync(tmp_path, messages, ["video", "link"])
    (directory / "already.mp4").write_bytes(b"test")
    (directory / "collision.mp4").write_bytes(b"longer")
    tg.bodies["3"] = b"diff"
    with client:
        assert client.get("/api/sync").status_code == 401
        assert client.post("/api/sync/preview", headers=POST, json={}).status_code == 401
        unlock(client)
        assert client.post("/api/sync/settings", headers=POST, json=payload).json() == payload
        before = preview(client)["preview"]
        assert before["first"]
        assert before["counts"] == {"download": 2, "existing": 1, "complete": 0, "queued": 0, "skipped": 1, "repeated": 1}
        assert {item["name"] for item in before["items"]} == {"already.mp4", "same-bytes.mp4", "collision.mp4", GOOD}
        assert tg.link_kinds == ("video",)
        assert client.get("/api/jobs").json()["items"] == []
        assert not tg.downloaded
        result = run_preview(client, before)
        assert result.status_code == 200, result.text
        assert result.json()["existing"] == 1
        assert run_preview(client, before).status_code == 409
        rows = {row["filename"]: row for row in finished(client, 3)}
        assert set(tg.downloaded) == {"2", "3"}
        assert rows["already.mp4"]["result"] == "existing"
        assert rows["same-bytes.mp4"]["result"] == "duplicate"
        assert client.get(f"/api/jobs/{rows['same-bytes.mp4']['id']}/file").content == b"test"
        assert {path.name for path in directory.iterdir()} == {"already.mp4", "collision.mp4", "collision (2).mp4"}
        assert (directory / "collision.mp4").read_bytes() == b"longer"
        assert (directory / "collision (2).mp4").read_bytes() == b"diff"
        assert client.get("/api/sync").json()["last"]["skipped"] == 1

    tg.messages.extend([saved(7, "new.mp4"), saved(1, "repeat-again.mp4", 8)])
    with client:
        unlock(client)
        after = preview(client)["preview"]
        assert not after["first"]
        assert tg.pages[-1] == 6
        assert after["counts"]["complete"] == after["counts"]["download"] == 1
        assert [item["name"] for item in after["items"]] == ["new.mp4", "repeat-again.mp4"]


def test_start_message_skips_older_history(tmp_path):
    client, tg, _, payload = setup_sync(tmp_path, [saved(i, f"{i}.mp4") for i in range(1, 6)])
    with client:
        unlock(client)
        assert client.post("/api/sync/settings", headers=POST, json={**payload, "start_note": "x"}).json()["start_note"] == ""
        for start in (-1, 2**31):
            assert client.post("/api/sync/settings", headers=POST, json={**payload, "start": start}).status_code == 422
        start = {**payload, "start": 3, "start_note": "#3 起始"}
        assert client.post("/api/sync/settings", headers=POST, json=start).json() == start
        pending = preview(client)["preview"]
        assert tg.pages[-1] == 2 and pending["start"] == 3
        assert [item["name"] for item in pending["items"]] == ["3.mp4", "4.mp4", "5.mp4"]
        run_preview(client, pending).raise_for_status()
        finished(client, 3)

        # Moving the start before stored progress does not rescan history.
        client.post("/api/sync/settings", headers=POST, json={**start, "start": 1}).raise_for_status()
        tg.messages.append(saved(6, "6.mp4"))
        pending = preview(client)["preview"]
        assert tg.pages[-1] == 5 and pending["start"] == 0
        assert [item["name"] for item in pending["items"]] == ["6.mp4"]


def test_large_preview_is_paginated_and_uses_a_snapshot(tmp_path):
    client, tg, _, payload = setup_sync(tmp_path, [saved(i, f"{i}.mp4") for i in range(1, 106)])
    with client:
        unlock(client)
        client.post("/api/sync/settings", headers=POST, json=payload).raise_for_status()
        first = preview(client)["preview"]
        assert first["total"] == 105
        assert len(first["items"]) == 50
        assert tg.pages == [0, 100]
        third = client.get("/api/sync?page=3").json()["preview"]
        assert third["items"][-1]["name"] == "105.mp4"
        assert third["token"] == first["token"]
        tg.messages.append(saved(106, "not-previewed.mp4"))
        assert run_preview(client, first).json()["download"] == 105
        next_preview = preview(client)["preview"]
        assert tg.pages[-1] == 105
        assert next_preview["total"] == 1
        assert next_preview["items"][0]["name"] == "not-previewed.mp4"


def test_preview_stale_settings_account_and_local_file(tmp_path):
    client, tg, directory, payload = setup_sync(tmp_path, [saved(1, "already.mp4")])
    match = directory / "already.mp4"
    match.write_bytes(b"test")
    with client:
        unlock(client)
        client.post("/api/sync/settings", headers=POST, json=payload).raise_for_status()
        old = preview(client)["preview"]
        match.unlink()
        assert run_preview(client, old).status_code == 409
        old = preview(client)["preview"]
        tg.account = 101
        assert run_preview(client, old).status_code == 409
        old = preview(client)["preview"]
        client.post("/api/sync/settings", headers=POST, json={**payload, "interval": 15}).raise_for_status()
        assert run_preview(client, old).status_code == 409
        assert client.get("/api/jobs").json()["items"] == []
        assert not tg.downloaded


def test_scheduled_sync_retries_transient_errors_without_advancing(tmp_path):
    messages = [saved(1, "video.mp4"), types.Message(2, types.PeerUser(100), message=GOOD)]
    client, tg, _, payload = setup_sync(tmp_path, messages, ["link", "video"])

    async def due():
        service = client.app.state.sync
        service.next_run = time.time() - 1
        service.wakeup.set()

    with client:
        unlock(client)
        initial = client.get("/api/sync").json()
        assert initial["next_run"] is None
        client.post("/api/sync/settings", headers=POST, json={**payload, "enabled": True}).raise_for_status()
        assert client.get("/api/sync").json()["next_run"] > time.time()
        tg.link_error = Problem("Telegram 限流。", 429)
        client.portal.call(due)
        until(lambda: client.get("/api/sync").json(), lambda data: data["last_error"] == "Telegram 限流。")
        assert client.get("/api/jobs").json()["items"] == []
        tg.link_error = Problem("链接不可用。", 404)
        client.portal.call(due)
        finished(client, 1)
        assert tg.pages == [0, 0]
        last = client.get("/api/sync").json()
        assert last["last_error"] is None and last["last"]["download"] == 1


def test_sync_directory_guard_and_destinations(tmp_path):
    client, tg, directory, payload = setup_sync(tmp_path, [saved(1, "video.mp4")])
    outside = tmp_path / "outside"
    outside.mkdir()
    alias = directory / "alias"
    alias.symlink_to(outside, target_is_directory=True)
    with client:
        unlock(client)
        for path in ("relative", str(outside), str(alias), str(tg.settings.data_dir)):
            assert client.post("/api/sync/settings", headers=POST, json={**payload, "directory": path}).status_code == 422
        client.post("/api/sync/settings", headers=POST, json=payload).raise_for_status()
        assert run_preview(client, preview(client)["preview"]).status_code == 200
        finished(client, 1)
        assert (directory / "video.mp4").is_file()
        client.post("/api/sync/settings", headers=POST, json={**payload, "directory": ""}).raise_for_status()
        assert run_preview(client, preview(client)["preview"]).status_code == 200
        finished(client, 2)
        assert (tg.settings.download_dir / "video.mp4").is_file()


def test_queue_migration_preserves_legacy_file_and_retry(tmp_path):
    client, tg, _, _ = setup_sync(tmp_path, [])
    settings = tg.settings
    settings.data_dir.mkdir()
    settings.download_dir.mkdir()
    job_id = "a" * 32
    legacy_file = settings.download_dir / f"{job_id[:12]}-clip.mp4"
    legacy_file.write_bytes(b"test")
    db = sqlite3.connect(settings.data_dir / "jobs.sqlite3")
    with db:
        db.execute("""
            CREATE TABLE jobs (id TEXT PRIMARY KEY, account TEXT, source TEXT, message_id INTEGER,
                document_id TEXT, filename TEXT, size INTEGER, caption TEXT, status TEXT,
                bytes INTEGER, error TEXT, created REAL, UNIQUE(account, document_id))
        """)
        db.execute("CREATE INDEX jobs_status ON jobs(status, created)")
        db.execute("INSERT INTO jobs VALUES (?, '100', 'saved', 1, '1', 'clip.mp4', 4, '', 'complete', 4, NULL, 0)", (job_id,))
    db.close()
    with client:
        unlock(client)
        assert client.get(f"/api/jobs/{job_id}/file").content == b"test"
        assert client.get("/api/jobs").json()["items"][0]["id"] == job_id


def test_sync_hash_deduplicates_across_workers_without_overwriting(tmp_path):
    settings = Settings(WEB_KEY, tmp_path, tmp_path, tmp_path)
    tg = History(settings, [])
    jobs = Jobs(tmp_path / "jobs.sqlite3", tmp_path, tg, 2)
    from app.telegram import Media

    (tmp_path / "clip.mp4").symlink_to(tmp_path / "no-file")
    a = Media("100", "saved", 1, "1", "clip.mp4", 4, "")
    b = replace(a, message_id=2, document_id="2", filename="other.mp4")
    tg.bodies["2"] = b"test"

    async def run():
        jobs.apply_sync([a, b], tmp_path.resolve(), ("100", str(tmp_path), "video"), 0, 2, 0)
        await jobs.start()
        try:
            for _ in range(200):
                result = jobs.list(1)
                if result["counts"]["complete"] == 2:
                    break
                await asyncio.sleep(0.01)
            assert result["counts"]["complete"] == 2
            assert sorted(row["result"] or "" for row in result["items"]) == ["", "duplicate"]
            assert len({jobs.file(row["id"])[0] for row in result["items"]}) == 1
            assert (tmp_path / "clip.mp4").is_symlink()
            assert not list(tmp_path.glob(".*.part"))
        finally:
            await jobs.close()

    asyncio.run(run())
