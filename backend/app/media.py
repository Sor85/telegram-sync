import re
import unicodedata
from dataclasses import dataclass
from urllib.parse import parse_qs, urlsplit

from telethon.tl import types

HOSTS = {"t.me", "telegram.me"}
URL = re.compile(r"(?<![\w@./-])(?:https?://)?(?:t\.me|telegram\.me)/[^\s<>\[\]\"']+", re.I)
USERNAME = re.compile(r"[a-zA-Z][a-zA-Z0-9_]{0,31}")


class Problem(Exception):
    def __init__(self, message: str, status: int = 400, *, code: str | None = None):
        super().__init__(message)
        self.status = status
        self.code = code


@dataclass(frozen=True)
class Link:
    peer: str | int
    message: int
    topic: int | None = None
    single: bool = False

    @property
    def url(self) -> str:
        prefix = f"c/{self.peer}" if isinstance(self.peer, int) else self.peer
        topic = f"/{self.topic}" if self.topic is not None else ""
        return f"https://t.me/{prefix}{topic}/{self.message}" + ("?single" if self.single else "")


def positive_id(text: str, maximum: int) -> int:
    if not re.fullmatch(r"[1-9][0-9]{0,18}", text) or int(text) > maximum:
        raise ValueError
    return int(text)


def parse_link(value: str) -> Link:
    value = value.strip()
    try:
        if len(value) > 1000 or re.search(r"[\s\x00-\x1f\\]", value):
            raise ValueError
        url = urlsplit(value if "://" in value else f"https://{value}")
        if url.scheme not in {"http", "https"} or url.netloc.lower() not in HOSTS:
            raise ValueError
        query = parse_qs(url.query, keep_blank_values=True, max_num_fields=8)
        if "comment" in query:
            raise Problem("不支持评论链接；请复制含视频的原消息链接。")
        if query.keys() - {"single", "thread", "t", "task", "option"}:
            raise ValueError
        parts = url.path.removeprefix("/").removesuffix("/").split("/")
        private = parts[0] == "c"
        preview = parts[0] == "s"
        if private or preview:
            parts = parts[1:]
        if len(parts) not in ({2} if preview else {2, 3}):
            raise ValueError
        name, *topic, message = parts
        if "thread" in query:
            if topic or len(query["thread"]) != 1:
                raise ValueError
            topic = query["thread"]
        topic_id = positive_id(topic[0], 2**31 - 1) if topic else None
        if private:
            peer = positive_id(name, 2**63 - 1)
        elif USERNAME.fullmatch(name) and name.lower() not in {"c", "s"}:
            peer = name.lower()
        else:
            raise ValueError
        return Link(peer, positive_id(message, 2**31 - 1), topic_id, "single" in query)
    except ValueError:
        raise Problem("链接不是受支持的 Telegram 消息链接。") from None


def message_links(message) -> list[Link]:
    text = message.raw_text or ""
    candidates = [
        entity.url if isinstance(entity, types.MessageEntityTextUrl) else label
        for entity, label in message.get_entities_text()
        if isinstance(entity, (types.MessageEntityTextUrl, types.MessageEntityUrl))
    ]
    candidates.extend(match.group().rstrip(".,;:!?)]}，。；：！？）】》") for match in URL.finditer(text))
    links: dict[str, Link] = {}
    for candidate in candidates:
        try:
            link = parse_link(candidate)
        except Problem:
            continue
        links[link.url] = link
        if len(links) == 12:
            break
    return list(links.values())


def protected(message, chat=None, allow_forwarding_blocked: bool = False) -> bool:
    """Paid and self-destructing media never yield a complete file; the forwarding
    restriction (`noforwards`) is only a client-side policy and can be allowed explicitly."""
    media = getattr(message, "media", None)
    return bool(
        not allow_forwarding_blocked
        and (getattr(chat, "noforwards", False) or getattr(message, "noforwards", False))
        or getattr(message, "ttl_period", None) is not None
        or getattr(media, "ttl_seconds", None) is not None
        or isinstance(media, types.MessageMediaPaidMedia)
    )


KINDS = ("video", "photo", "file")


@dataclass(frozen=True)
class Attachment:
    kind: str
    media_id: str
    filename: str
    size: int
    # Photo size type passed to `download_media(thumb=...)`; documents download the original file.
    thumb: str | None = None


def video_document(message):
    media = getattr(message, "media", None)
    if not isinstance(media, types.MessageMediaDocument) or not isinstance(media.document, types.Document):
        return None
    document = media.document
    if any(isinstance(attr, types.DocumentAttributeAnimated) for attr in document.attributes):
        return None
    if document.mime_type.startswith("video/") or any(
        isinstance(attr, types.DocumentAttributeVideo) for attr in document.attributes
    ):
        return document
    return None


def largest_photo_size(photo):
    """Largest still size of a photo; animated `VideoSize` entries and inline previews are skipped."""
    sizes = []
    for size in photo.sizes:
        if isinstance(size, types.PhotoSizeProgressive) and size.sizes:
            sizes.append((max(size.sizes), size.type))
        elif isinstance(size, types.PhotoSize):
            sizes.append((size.size, size.type))
    return max(sizes, default=None)


def message_media(message) -> Attachment | None:
    """The downloadable attachment of a message: a video, a photo or any other file.
    Stickers, GIF animations and voice messages are not treated as files."""
    media = getattr(message, "media", None)
    if isinstance(media, types.MessageMediaPhoto) and isinstance(media.photo, types.Photo):
        largest = largest_photo_size(media.photo)
        if largest is None or largest[0] <= 0:
            return None
        return Attachment("photo", f"photo-{media.photo.id}", f"photo-{message.id}.jpg", largest[0], largest[1])
    if not isinstance(media, types.MessageMediaDocument) or not isinstance(media.document, types.Document):
        return None
    document = media.document
    if document.size <= 0:
        return None
    if video_document(message):
        return Attachment("video", str(document.id), video_filename(document, message.id), document.size)
    if any(
        isinstance(attr, (types.DocumentAttributeAnimated, types.DocumentAttributeSticker))
        or isinstance(attr, types.DocumentAttributeAudio) and attr.voice
        for attr in document.attributes
    ):
        return None
    kind = "photo" if document.mime_type.startswith("image/") else "file"
    return Attachment(kind, str(document.id), document_filename(document, message.id, kind), document.size)


EXTENSIONS = {
    "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
    "video/x-matroska": ".mkv", "video/x-msvideo": ".avi", "video/mpeg": ".mpeg",
    "video/3gpp": ".3gp", "video/ogg": ".ogv", "video/x-flv": ".flv",
}

FILE_EXTENSIONS = {
    "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
    "image/heic": ".heic", "image/bmp": ".bmp", "image/tiff": ".tiff", "application/pdf": ".pdf",
    "application/zip": ".zip", "audio/mpeg": ".mp3", "audio/ogg": ".ogg", "text/plain": ".txt",
}


def original_name(document) -> tuple[str, str]:
    original = next((a.file_name for a in document.attributes if isinstance(a, types.DocumentAttributeFilename)), "")
    original = original.replace("\\", "/").rsplit("/", 1)[-1]
    stem, dot, suffix = original.rpartition(".")
    if not dot or not stem:
        return original, ""
    return stem, suffix.lower()


def safe_stem(stem: str, fallback: str) -> str:
    stem = "".join(c if c not in '<>:"/\\|?*' and not unicodedata.category(c).startswith("C") else "_" for c in stem)
    stem = stem.encode()[:150].decode(errors="ignore").strip(" .") or fallback
    if re.fullmatch(r"(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])", stem.split(".")[0], re.I):
        stem = f"_{stem}"
    return stem


def video_filename(document, message_id: int) -> str:
    stem, suffix = original_name(document)
    extension = f".{suffix}" if f".{suffix}" in EXTENSIONS.values() else EXTENSIONS.get(document.mime_type, ".mp4")
    return safe_stem(stem, f"video-{message_id}") + extension


def document_filename(document, message_id: int, kind: str) -> str:
    stem, suffix = original_name(document)
    # Keep the sender's extension when it is a plain short token; otherwise derive it from the MIME type.
    extension = f".{suffix}" if re.fullmatch(r"[a-z0-9]{1,10}", suffix) else FILE_EXTENSIONS.get(document.mime_type, ".bin")
    return safe_stem(stem, f"{kind}-{message_id}") + extension
