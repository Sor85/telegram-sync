import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import BinaryIO

from telethon import TelegramClient, errors, utils
from telethon.tl import functions, types

from .config import Settings
from .media import KINDS, Link, Problem, VideoQuality, message_links, message_media, parse_link, protected


log = logging.getLogger(__name__)
KIND_NAMES = {"video": "视频", "photo": "图片", "file": "文件"}


@dataclass(frozen=True)
class Media:
    account: str
    source: str
    message_id: int
    document_id: str
    filename: str
    size: int
    caption: str


def media_record(account, source, message, attachment):
    caption = " ".join((message.raw_text or "").split())[:160]
    return Media(str(account), source, message.id, attachment.media_id, attachment.filename, attachment.size, caption)


def kinds_label(kinds) -> str:
    return "、".join(KIND_NAMES[kind] for kind in KINDS if kind in kinds)


def check_topic(message, chat, topic: int | None):
    if topic is None:
        return
    reply = message.reply_to
    thread_id = None
    if isinstance(reply, types.MessageReplyHeader) and reply.reply_to_peer_id is None:
        thread_id = reply.reply_to_top_id or reply.reply_to_msg_id
        # A normal reply in General does not identify a separate forum topic.
        if not reply.forum_topic and getattr(chat, "forum", False):
            thread_id = None
    if thread_id is None and getattr(chat, "forum", False):
        thread_id = 1
    if thread_id != topic:
        raise Problem("消息不属于链接里的话题。")


def translate(exc: Exception) -> Problem:
    if isinstance(exc, Problem):
        return exc
    if isinstance(exc, errors.FloodWaitError):
        return Problem(f"Telegram 限流，请等待 {exc.seconds} 秒后再试。", 429)
    if isinstance(exc, errors.UnauthorizedError):
        return Problem("Telegram 登录已失效，需要重新登录。", 409)
    if isinstance(exc, (errors.ForbiddenError, errors.ChannelPrivateError)):
        return Problem("当前账号无法访问此频道、群组或消息。", 403)
    if isinstance(exc, (errors.UsernameInvalidError, errors.UsernameNotOccupiedError, ValueError)):
        return Problem("找不到对应的 Telegram 频道或群组。", 404)
    if isinstance(exc, (TimeoutError, ConnectionError, OSError)):
        return Problem("无法连接 Telegram，或连接已中断。", 503)
    return Problem("Telegram 未能完成请求。", 502)


def send_code_problem(exc: Exception, stage: str) -> Problem:
    if isinstance(exc, Problem):
        return exc
    if isinstance(exc, errors.ApiIdInvalidError):
        return Problem("Telegram 拒绝了 API 凭据，API ID 和 API Hash 不匹配或无效。", 422)
    if isinstance(exc, errors.ApiIdPublishedFloodError):
        return Problem("Telegram 已限制此 API ID，无法用这组凭据发送验证码。", 403)
    if isinstance(exc, errors.FloodWaitError):
        return translate(exc)
    if isinstance(exc, (errors.PhoneNumberFloodError, errors.PhonePasswordFloodError)):
        return Problem("Telegram 限制了验证码发送或登录尝试次数，稍后可重试。", 429)
    if stage == "send_code":
        if isinstance(exc, errors.PhoneNumberInvalidError):
            return Problem("Telegram 判定手机号无效。", code="invalid_phone_number")
        if isinstance(exc, errors.PhoneNumberBannedError):
            return Problem("该手机号已被 Telegram 封禁，无法发送验证码。", 403)
    if isinstance(exc, (TimeoutError, OSError)):
        return translate(exc)
    return Problem("Telegram 未能完成验证码请求，失败阶段和错误类型见服务端日志。", 502)


class Telegram:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.api_id = settings.api_id
        self.api_hash = settings.api_hash
        self.client = None
        self.lock = asyncio.Lock()
        self.pending = None
        self.avatar_cache: tuple[tuple[int, int], bytes] | None = None
        # Mirrors the runtime setting: download from chats that enable content protection.
        self.allow_protected = False
        self.video_quality: VideoQuality = "original"
        self.video_config_lock = asyncio.Lock()
        self.video_config = None

    @property
    def configured(self):
        return bool(self.api_id and self.api_hash)

    async def reconfigure(self, api_id: int, api_hash: str):
        async with self.lock:
            if self.api_id == api_id and self.api_hash == api_hash:
                return
            if self.client is not None:
                try:
                    await self.client.disconnect()
                except Exception:
                    pass
                self.client = None
            self.pending = None
            self.avatar_cache = None
            self.video_config = None
            self.api_id = api_id
            self.api_hash = api_hash

    async def logout(self):
        async with self.lock:
            if self.client is not None:
                try:
                    async with asyncio.timeout(10):
                        if not self.client.is_connected():
                            await self.client.connect()
                        if await self.client.get_me():
                            await self.client.log_out()
                except Exception:
                    pass
                try:
                    await self.client.disconnect()
                except Exception:
                    pass
                self.client = None
            self.pending = None
            self.avatar_cache = None
            self.video_config = None
            for suffix in ("", "-journal", "-wal", "-shm"):
                (self.settings.data_dir / f"telegram.session{suffix}").unlink(missing_ok=True)
            return {"step": "phone" if self.configured else "unconfigured"}

    async def _connect(self):
        if not self.configured:
            raise Problem("请先在设置中配置 Telegram API ID 和 API Hash。", 409)
        if self.client is None:
            self.client = TelegramClient(
                str(self.settings.data_dir / "telegram"), self.api_id, self.api_hash,
                timeout=10, connection_retries=2, request_retries=2, flood_sleep_threshold=0,
                receive_updates=False, device_model="Telegram Sync",
            )
        if not self.client.is_connected():
            await self.client.connect()
        return self.client

    async def status(self):
        if not self.configured:
            return {"step": "unconfigured"}
        async with self.lock:
            if self.client is None and not (self.settings.data_dir / "telegram.session").is_file():
                return {"step": "phone"}
            async with asyncio.timeout(25):
                client = await self._connect()
                user = await client.get_me()
            if user:
                self.pending = None
                result = {"step": "ready", "name": " ".join(filter(None, (user.first_name, user.last_name))) or "Telegram"}
                if isinstance(user.photo, types.UserProfilePhoto):
                    result["avatar_version"] = str(user.photo.photo_id)
                return result
            if self.pending and self.pending[3] > time.monotonic():
                return {"step": self.pending[2]}
            self.pending = None
            return {"step": "phone"}

    async def _require_user(self):
        if self.configured and self.client is None and not (self.settings.data_dir / "telegram.session").is_file():
            raise Problem("需要先登录 Telegram。", 409)
        client = await self._connect()
        user = await client.get_me()
        if not user:
            raise Problem("需要先登录 Telegram。", 409)
        return client, user

    async def require(self):
        async with self.lock, asyncio.timeout(25):
            client, user = await self._require_user()
            return client, user.id

    async def avatar(self):
        async with self.lock, asyncio.timeout(10):
            client, user = await self._require_user()
            if not isinstance(user.photo, types.UserProfilePhoto):
                self.avatar_cache = None
                raise Problem("当前 Telegram 账号没有头像。", 404)
            key = (user.id, user.photo.photo_id)
            if self.avatar_cache is not None and self.avatar_cache[0] == key:
                return self.avatar_cache[1]
            self.avatar_cache = None
            photo = await client.download_profile_photo(user, file=bytes, download_big=False)
            if not isinstance(photo, bytes) or not photo.startswith(b"\xff\xd8\xff") or len(photo) > 512 * 1024:
                raise Problem("无法获取 Telegram 头像。", 404)
            self.avatar_cache = (key, photo)
            return photo

    async def send_code(self, phone):
        if not re.fullmatch(r"\+[1-9][0-9]{6,14}", phone):
            raise Problem("手机号必须包含国际区号，例如 +8613800000000。", code="invalid_phone_number")
        async with self.lock:
            stage = "connect"
            try:
                async with asyncio.timeout(25):
                    client = await self._connect()
                    stage = "check_session"
                    if await client.get_me():
                        raise Problem("Telegram 已登录。", 409)
                    stage = "send_code"
                    sent = await client.send_code_request(phone)
                    stage = "read_response"
                    if not getattr(sent, "phone_code_hash", None):
                        raise Problem("Telegram 未返回验证码发送凭据。", 502)
            except Exception as exc:
                if isinstance(exc, Problem) and exc.status < 500:
                    raise
                rpc_code = exc.code if isinstance(exc, errors.RPCError) else None
                # Exception messages and request objects may contain login data.
                log.warning("Telegram code request failed: stage=%s error=%s rpc_code=%s",
                            stage, type(exc).__name__, rpc_code if type(rpc_code) is int else "-")
                raise send_code_problem(exc, stage) from None
            self.pending = (phone, sent.phone_code_hash, "code", time.monotonic() + 600)
            return {"step": "code"}

    async def sign_in(self, step, value):
        async with self.lock, asyncio.timeout(25):
            if not self.pending or self.pending[2] != step or self.pending[3] <= time.monotonic():
                self.pending = None
                raise Problem("登录流程已过期，请重新发送验证码。", 409)
            client = await self._connect()
            phone, code_hash, _, deadline = self.pending
            try:
                if step == "code":
                    await client.sign_in(phone=phone, code=value, phone_code_hash=code_hash)
                else:
                    await client.sign_in(password=value)
            except errors.SessionPasswordNeededError:
                self.pending = (phone, code_hash, "password", deadline)
                return {"step": "password"}
            except (errors.PhoneCodeInvalidError, errors.PhoneCodeEmptyError):
                raise Problem("验证码不正确。") from None
            except errors.PhoneCodeExpiredError:
                self.pending = None
                raise Problem("验证码已过期，请重新发送。", 409) from None
            except errors.PasswordHashInvalidError:
                raise Problem("两步验证密码不正确。") from None
            self.pending = None
            return {"step": "ready"}

    async def close(self):
        if self.client is not None:
            await self.client.disconnect()

    async def sync_head(self, client):
        async with asyncio.timeout(45):
            latest = await client.get_messages("me", limit=1)
        return latest[0].id if latest else 0

    async def sync_page(self, client, after: int):
        async with asyncio.timeout(45):
            return [message async for message in client.iter_messages("me", min_id=after, reverse=True, limit=100)]

    async def allows_video_alternates(self, client, account):
        async with self.video_config_lock:
            cached = self.video_config
            if cached and cached[0] is client and cached[1] == account and time.monotonic() < cached[2]:
                return cached[3]
            async with asyncio.timeout(10):
                response = await client(functions.help.GetAppConfigRequest(hash=0))
            config = getattr(response, "config", None)
            if not isinstance(config, types.JsonObject):
                raise Problem("Telegram 未返回有效的视频画质配置。", 502)
            allowed = not any(
                item.key == "video_ignore_alt_documents" and isinstance(item.value, types.JsonBool) and item.value.value
                for item in config.value
            )
            self.video_config = client, account, time.monotonic() + 300, allowed
            return allowed

    async def resolve_attachment(self, client, account, message, quality, *, media_id=None):
        attachment = message_media(message, quality, media_id=media_id)
        if attachment is not None and attachment.alternate is not None:
            if not await self.allows_video_alternates(client, account):
                if media_id is not None:
                    raise Problem("Telegram 当前不提供备用画质，或该画质已不可用。", 409)
                return message_media(message)
        return attachment

    async def sync_entries(self, client, account, message, kinds):
        if not isinstance(message, types.Message):
            return [], [], []
        attachment = message_media(message)
        include_attachment = attachment is not None and attachment.kind in kinds
        links = message_links(message) if "link" in kinds else []
        if not include_attachment and not links:
            return [], [], []
        if protected(message, allow_forwarding_blocked=self.allow_protected):
            return [], [], [{"entry": f"#{message.id}", "error": "收藏消息受保护，无法同步。"}]
        if not include_attachment:
            return [], links, []
        attachment = await self.resolve_attachment(client, account, message, self.video_quality)
        return [media_record(account, "saved", message, attachment)], links, []

    async def saved(self, before: int, kinds: set[str] = frozenset({"video", "link"})):
        client, account = await self.require()
        items, last_id, seen = [], None, 0
        quality = self.video_quality
        async with asyncio.timeout(45):
            async for message in client.iter_messages("me", offset_id=before, limit=100):
                last_id = message.id
                seen += 1
                if not isinstance(message, types.Message) or protected(message, allow_forwarding_blocked=self.allow_protected):
                    continue
                attachment = message_media(message)
                if attachment is not None:
                    attachment = (await self.resolve_attachment(client, account, message, quality)
                                  if attachment.kind in kinds else None)
                links = [link.url for link in message_links(message)] if "link" in kinds else []
                if attachment or links:
                    items.append({
                        "id": message.id, "date": message.date.isoformat(),
                        "caption": " ".join((message.raw_text or "").split())[:160],
                        "kind": attachment.kind if attachment else None,
                        "filename": attachment.filename if attachment else None,
                        "size": attachment.size if attachment else None, "links": links,
                    })
                    if len(items) == 20:
                        break
        return {"items": items, "next_before": last_id if seen == 100 or len(items) == 20 else None}

    async def saved_media(self, client, account, message_id, *, media_id=None):
        quality = self.video_quality
        message = await client.get_messages("me", ids=message_id)
        return await self.check_media(client, account, "saved", message_id, message, quality=quality, media_id=media_id)

    async def check_media(self, client, account, source, message_id, message, chat=None, kinds=KINDS, *,
                          quality: VideoQuality, media_id=None):
        if not isinstance(message, types.Message) or message.id != message_id:
            raise Problem("消息不存在，或当前账号无法读取。", 404)
        if chat is not None and message.chat_id != utils.get_peer_id(chat):
            raise Problem("返回的消息不在指定频道或群组。", 404)
        if protected(message, chat, allow_forwarding_blocked=self.allow_protected):
            raise Problem("内容受保护，不允许下载；可在设置中允许下载受保护内容。", 403)
        attachment = await self.resolve_attachment(client, account, message, quality, media_id=media_id)
        if media_id is not None and attachment is None:
            raise Problem("原消息中选定的文件已不可用，请重新添加任务。", 409)
        if attachment is None or attachment.kind not in kinds:
            raise Problem(f"这条消息没有可下载的{kinds_label(kinds)}。", 422)
        return media_record(account, source, message, attachment), message

    async def resolve_chat(self, client, link):
        if isinstance(link.peer, int):
            try:
                peer = await client.get_input_entity(types.PeerChannel(link.peer))
            except ValueError:
                # A new session has no cached access hashes for private chats yet.
                peer = None
                async for dialog in client.iter_dialogs():
                    if isinstance(dialog.entity, types.Channel) and dialog.entity.id == link.peer:
                        peer = dialog.input_entity
                        break
                if peer is None:
                    raise Problem("当前账号未加入此私有频道或群组。", 403) from None
        else:
            peer = link.peer
        chat = await client.get_entity(peer)
        if not isinstance(chat, types.Channel):
            raise Problem("链接没有指向频道或超级群。", 422)
        if chat.noforwards and not self.allow_protected:
            raise Problem("此频道或群组已启用内容保护，不允许下载；可在设置中允许下载受保护内容。", 403)
        if isinstance(link.peer, int) and chat.left and not chat.username and not any(
            username.active for username in (chat.usernames or [])
        ):
            raise Problem("当前账号未加入此私有频道或群组。", 403)
        return chat

    async def link_media(self, client, account, link: Link, kinds=KINDS, *, media_id=None):
        quality = self.video_quality
        chat = await self.resolve_chat(client, link)
        message = await client.get_messages(chat, ids=link.message)
        if not isinstance(message, types.Message) or message.id != link.message or message.chat_id != utils.get_peer_id(chat):
            raise Problem("消息不存在，或当前账号无法读取。", 404)
        if protected(message, chat, allow_forwarding_blocked=self.allow_protected):
            raise Problem("内容受保护，不允许下载；可在设置中允许下载受保护内容。", 403)
        check_topic(message, chat, link.topic)
        if link.single or not message.grouped_id:
            messages = [message]
        else:
            # Albums contain at most ten messages. Only include siblings of this album.
            ids = list(range(max(1, message.id - 9), min(message.id + 9, 2**31 - 1) + 1))
            siblings = await client.get_messages(chat, ids=ids)
            messages = [item for item in siblings if isinstance(item, types.Message) and item.grouped_id == message.grouped_id]
        found = []
        for item in messages:
            attachment = message_media(item)
            if (attachment is None or attachment.kind not in kinds) and len(messages) > 1:
                continue
            try:
                check_topic(item, chat, link.topic)
                record, msg = await self.check_media(
                    client, account, Link(chat.id, item.id, link.topic, True).url, item.id, item, chat, kinds,
                    quality=quality, media_id=media_id,
                )
            except Problem as exc:
                if len(messages) > 1 and exc.status in {403, 422}:
                    continue
                raise
            found.append((record, msg))
        if not found:
            raise Problem(f"消息或相册里没有可下载的{kinds_label(kinds)}。", 422)
        return found

    async def download(self, job: dict, output: BinaryIO, on_progress):
        client, account = await self.require()
        if str(account) != job["account"]:
            raise Problem("此任务属于另一个 Telegram 账号。", 403)
        media_id = job["document_id"]

        async def resolve():
            async with asyncio.timeout(60):
                if job["source"] == "saved":
                    record, message = await self.saved_media(client, account, job["message_id"], media_id=media_id)
                else:
                    [(record, message)] = await self.link_media(client, account, parse_link(job["source"]), media_id=media_id)
            attachment = message_media(message, media_id=media_id)
            if attachment is None or attachment.size != job["size"] or record.document_id != media_id:
                raise Problem("原消息中的文件已更换，请重新添加任务。", 409)
            return attachment.alternate or message, attachment

        async def transfer(media, thumb):
            # A server that stops sending chunks must not occupy a worker indefinitely.
            async with asyncio.timeout(90) as idle:
                def progress(done, total):
                    idle.reschedule(asyncio.get_running_loop().time() + 90)
                    on_progress(done, total)

                return await client.download_media(media, file=output, thumb=thumb, progress_callback=progress)

        media, attachment = await resolve()
        try:
            result = await transfer(media, attachment.thumb)
        except (errors.FileReferenceExpiredError, errors.FilerefUpgradeNeededError):
            if attachment.alternate is None:
                raise
            # Telethon refreshes the primary document only. Re-read the exact alternate and retry once.
            media, attachment = await resolve()
            output.seek(0)
            output.truncate()
            on_progress(0, job["size"])
            result = await transfer(media, attachment.thumb)
        if result is None or output.tell() != job["size"]:
            raise Problem("下载未取得完整的文件，可重试。", 502)
