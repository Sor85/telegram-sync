import asyncio
import io
from datetime import datetime, timezone

import pytest
from telethon import errors
from telethon.tl import functions, types

from app.config import Settings
from app.media import Problem, parse_link
from app.telegram import Telegram
from test_app import GOOD, POST, unlock
from test_media import video_variant
from test_sync import preview, run_preview, setup_sync


class VideoClient:
    def __init__(self):
        self.chat = types.Channel(101, "Test", types.ChatPhotoEmpty(), datetime.now(timezone.utc), access_hash=22)
        self.primary = video_variant(90, 1920, 1080)
        self.alternate = video_variant(91, 1280, 720, 6)
        self.media = types.MessageMediaDocument(document=self.primary, alt_documents=[self.alternate])
        self.settings_reads = 0
        self.ignore_alternates = False
        self.downloads = []
        self.expire_reference = False

    async def __call__(self, request):
        assert isinstance(request, functions.help.GetAppConfigRequest)
        self.settings_reads += 1
        return types.help.AppConfig(1, types.JsonObject([
            types.JsonObjectValue("video_ignore_alt_documents", types.JsonBool(self.ignore_alternates)),
        ]))

    def message(self, peer):
        return types.Message(2, peer, date=self.primary.date, media=self.media)

    async def iter_messages(self, peer, *, offset_id, limit):
        assert (peer, offset_id, limit) == ("me", 0, 100)
        yield self.message(types.PeerUser(100))

    async def get_input_entity(self, peer):
        assert peer.channel_id == self.chat.id
        return types.InputPeerChannel(self.chat.id, self.chat.access_hash)

    async def get_entity(self, peer):
        return self.chat

    async def get_messages(self, chat, ids):
        assert ids == 2
        peer = types.PeerUser(100) if chat == "me" else types.PeerChannel(self.chat.id)
        return self.message(peer)

    async def download_media(self, target, *, file, thumb, progress_callback):
        self.downloads.append(target)
        assert thumb is None
        if self.expire_reference:
            self.expire_reference = False
            file.write(b"XX")
            raise errors.FileReferenceExpiredError(None)
        body = b"720p!!" if target is self.alternate else b"main"
        file.write(body)
        progress_callback(len(body), len(body))
        return file


@pytest.mark.parametrize("source", ["saved", "link"])
@pytest.mark.parametrize("quality", ["original", "720p"])
def test_download_uses_queued_document_after_setting_changes(tmp_path, source, quality):
    tg = Telegram(Settings("", tmp_path, tmp_path, tmp_path))
    client = VideoClient()

    async def require():
        return client, 100

    tg.require = require

    async def run():
        tg.video_quality = quality
        if source == "saved":
            saved = (await tg.saved(0))["items"][0]
            record, _ = await tg.saved_media(client, 100, 2)
            assert (saved["filename"], saved["size"]) == (record.filename, record.size)
        else:
            [(record, _)] = await tg.link_media(client, 100, parse_link(GOOD), ("video",))
        use_alternate = quality == "720p"
        assert record.document_id == ("91" if use_alternate else "90")
        tg.video_quality = "original" if use_alternate else "720p"
        client.expire_reference = use_alternate
        job = vars(record)
        output = io.BytesIO()
        await tg.download(job, output, lambda *_: None)
        assert output.getvalue() == (b"720p!!" if use_alternate else b"main")
        if use_alternate:
            assert len(client.downloads) == 2
            assert all(target is client.alternate for target in client.downloads)
            assert client.settings_reads == 1
            client.media.alt_documents = []
            with pytest.raises(Problem, match="文件已不可用"):
                await tg.download(job, io.BytesIO(), lambda *_: None)
            assert len(client.downloads) == 2
        else:
            assert len(client.downloads) == 1
            assert client.downloads[0].media.document is client.primary
            assert client.settings_reads == 0

    asyncio.run(run())


def test_telegram_config_can_disable_alternate_quality(tmp_path):
    tg = Telegram(Settings("", tmp_path, tmp_path, tmp_path))
    client = VideoClient()
    client.ignore_alternates = True
    tg.video_quality = "720p"

    async def run():
        record, _ = await tg.saved_media(client, 100, 2)
        assert record.document_id == "90"
        with pytest.raises(Problem, match="不提供备用画质"):
            await tg.saved_media(client, 100, 2, media_id="91")
        assert client.settings_reads == 1

    asyncio.run(run())


def test_sync_quality_change_invalidates_preview_without_rewinding(tmp_path):
    primary = VideoClient().message(types.PeerUser(100))
    client, tg, _, payload = setup_sync(tmp_path, [primary])

    async def allow_alternates(*_):
        return True

    tg.allows_video_alternates = allow_alternates

    with client:
        unlock(client)
        client.post("/api/sync/settings", headers=POST, json=payload).raise_for_status()
        first = preview(client)["preview"]
        assert first["items"][0]["name"] == "clip.mp4"
        run_preview(client, first).raise_for_status()
        old = preview(client)["preview"]
        assert old["total"] == 0
        client.post("/api/settings", headers=POST, json={"video_quality": "720p"}).raise_for_status()
        assert run_preview(client, old).status_code == 409
        next_message = VideoClient().message(types.PeerUser(100))
        next_message.id = 3
        tg.messages.append(next_message)
        current = preview(client)["preview"]
        assert not current["first"]
        assert tg.pages[-1] == 2
        assert [item["name"] for item in current["items"]] == ["clip-720p.mp4"]
