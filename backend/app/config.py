import json
import os
import re
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from typing import get_args

from .media import KINDS, Problem, VideoQuality

API_HASH_RE = re.compile(r"[a-fA-F0-9]{32}")
API_ID_RE = re.compile(r"[1-9][0-9]{0,9}")


def parse_api_id(value: int | str) -> int:
    text = str(value).strip()
    if not API_ID_RE.fullmatch(text) or int(text) > 2**31 - 1:
        raise Problem("API ID 必须是有效的正整数。", 422)
    return int(text)


def parse_api_hash(value: str) -> str:
    text = value.strip()
    if not API_HASH_RE.fullmatch(text):
        raise Problem("API Hash 必须是 32 位十六进制字符串。", 422)
    return text.lower()


def mask_api_hash(value: str) -> str:
    if len(value) < 8:
        return ""
    return f"{value[:4]}••••{value[-4:]}"


@dataclass(frozen=True)
class Settings:
    web_key: str
    data_dir: Path
    download_dir: Path
    frontend_dir: Path
    api_id: int = 0
    api_hash: str = ""
    workers: int = 2
    allow_protected: bool = False
    secure_cookie: bool = False
    sync_root: Path | None = None

    @classmethod
    def from_env(cls):
        key = os.getenv("WEB_ACCESS_KEY", "")
        api_id = os.getenv("TG_API_ID", "")
        api_hash = os.getenv("TG_API_HASH", "")
        if (api_id or api_hash) and not (
            API_ID_RE.fullmatch(api_id)
            and int(api_id) <= 2**31 - 1
            and API_HASH_RE.fullmatch(api_hash)
        ):
            raise RuntimeError("TG_API_ID 和 TG_API_HASH 必须同时配置且格式正确")
        workers = int(os.getenv("DOWNLOAD_WORKERS", "2"))
        if not 1 <= workers <= 4:
            raise RuntimeError("DOWNLOAD_WORKERS 必须介于 1 和 4 之间")
        root = Path(__file__).resolve().parents[2]
        sync_root = os.getenv("SYNC_ROOT", "")
        if sync_root and not Path(sync_root).is_absolute():
            raise RuntimeError("SYNC_ROOT 必须是绝对路径")
        return cls(
            web_key=key,
            data_dir=Path(os.getenv("DATA_DIR", root / "data")),
            download_dir=Path(os.getenv("DOWNLOAD_DIR", root / "downloads")),
            frontend_dir=Path(os.getenv("FRONTEND_DIR", root / "frontend/dist")),
            api_id=int(api_id or 0),
            api_hash=api_hash,
            workers=workers,
            allow_protected=os.getenv("ALLOW_PROTECTED_CONTENT") == "1",
            secure_cookie=os.getenv("SECURE_COOKIE") == "1",
            sync_root=Path(sync_root) if sync_root else None,
        )


SYNC_KINDS = (*KINDS, "link")


@dataclass(frozen=True)
class SyncSettings:
    enabled: bool = False
    interval: int = 60
    directory: str = ""
    kinds: tuple[str, ...] = ("video", "photo", "file", "link")
    # Saved message id the sync starts from (inclusive); 0 means the whole history.
    start: int = 0
    start_note: str = ""


def sync_directory(settings: Settings, directory: str) -> Path:
    path = Path(directory) if directory else settings.download_dir
    if directory and not path.is_absolute():
        raise Problem("同步目录必须是服务端的绝对路径。", 422)
    try:
        resolved = path.resolve(strict=True)
        if directory and path != resolved:
            raise Problem("同步目录不能包含符号链接或上级目录跳转。", 422)
        path = resolved
        if directory and path != settings.download_dir.resolve():
            root = (settings.sync_root or settings.download_dir).resolve()
            if not path.is_relative_to(root):
                raise Problem("同步目录必须位于服务端允许的同步根目录内。", 422)
        private = (settings.data_dir.resolve(), settings.frontend_dir.resolve())
        if any(path == root or root in path.parents or path in root.parents for root in private):
            raise Problem("同步目录不能与应用数据目录或网页目录重叠。", 422)
        if not path.is_dir() or not os.access(path, os.R_OK | os.W_OK | os.X_OK):
            raise OSError
    except (OSError, ValueError, RuntimeError):
        raise Problem("同步目录不存在或不可读写；容器部署时需先挂载该目录。", 422) from None
    return path


def parse_sync(raw: dict) -> SyncSettings:
    enabled = raw.get("enabled")
    interval = raw.get("interval")
    directory = raw.get("directory")
    kinds = raw.get("kinds")
    start = raw.get("start", 0)
    note = raw.get("start_note", "")
    if (
        not isinstance(enabled, bool) or type(interval) is not int or not 1 <= interval <= 1440
        or not isinstance(directory, str) or len(directory) > 4096 or "\x00" in directory
        or not isinstance(kinds, (list, tuple)) or not 1 <= len(kinds) <= len(SYNC_KINDS)
        or any(kind not in SYNC_KINDS for kind in kinds)
        or type(start) is not int or not 0 <= start < 2**31 or not isinstance(note, str) or len(note) > 200
    ):
        raise Problem("同步设置无效。", 422)
    return SyncSettings(
        enabled, interval, directory.strip(), tuple(kind for kind in SYNC_KINDS if kind in kinds),
        start, note.strip() if start else "",
    )


class RuntimeConfig:
    """Persists WebUI-managed settings in DATA_DIR/settings.json with env defaults."""

    def __init__(self, settings: Settings):
        self.base = settings
        self.path = settings.data_dir / "settings.json"
        self.overrides: dict[str, object] = {}
        self.load()

    def load(self):
        if not self.path.is_file():
            self.overrides = {}
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            self.overrides = {}
            return
        if not isinstance(raw, dict):
            self.overrides = {}
            return
        cleaned: dict[str, object] = {}
        if "api_id" in raw and "api_hash" in raw:
            try:
                cleaned["api_id"] = parse_api_id(raw["api_id"])
                cleaned["api_hash"] = parse_api_hash(str(raw["api_hash"]))
            except Problem:
                pass
        if isinstance(raw.get("workers"), int) and 1 <= raw["workers"] <= 4:
            cleaned["workers"] = raw["workers"]
        if isinstance(raw.get("allow_protected"), bool):
            cleaned["allow_protected"] = raw["allow_protected"]
        if raw.get("video_quality") in get_args(VideoQuality):
            cleaned["video_quality"] = raw["video_quality"]
        if isinstance(raw.get("sync"), dict):
            try:
                cleaned["sync"] = asdict(parse_sync(raw["sync"]))
            except Problem:
                pass
        self.overrides = cleaned

    @property
    def sync(self) -> SyncSettings:
        return SyncSettings(**self.overrides.get("sync", {}))

    def update_sync(self, sync: SyncSettings):
        # Keep a canonical path so a symlink in a configured alias cannot redirect queued writes.
        directory = str(sync_directory(self.base, sync.directory)) if sync.directory else ""
        next_overrides = {**self.overrides, "sync": asdict(replace(sync, directory=directory))}
        self._save(next_overrides)
        self.overrides = next_overrides

    @property
    def api_id(self) -> int:
        return int(self.overrides.get("api_id", self.base.api_id))

    @property
    def api_hash(self) -> str:
        return str(self.overrides.get("api_hash", self.base.api_hash))

    @property
    def workers(self) -> int:
        return int(self.overrides.get("workers", self.base.workers))

    @property
    def allow_protected(self) -> bool:
        return bool(self.overrides.get("allow_protected", self.base.allow_protected))

    @property
    def video_quality(self) -> VideoQuality:
        return self.overrides.get("video_quality", "original")

    def snapshot(self) -> dict:
        api_source = "webui" if "api_id" in self.overrides else ("env" if self.base.api_id and self.base.api_hash else "none")
        workers_source = "webui" if "workers" in self.overrides else "env"
        return {
            "api_id": self.api_id or None,
            "api_hash_configured": bool(self.api_hash),
            "api_hash_preview": mask_api_hash(self.api_hash),
            "workers": self.workers,
            "allow_protected": self.allow_protected,
            "video_quality": self.video_quality,
            "sources": {"api": api_source, "workers": workers_source},
        }

    def update(
        self,
        *,
        api_id: int | str | None = None,
        api_hash: str | None = None,
        workers: int | None = None,
        allow_protected: bool | None = None,
        video_quality: VideoQuality | None = None,
    ) -> tuple[bool, bool, bool]:
        old_api = (self.api_id, self.api_hash)
        old_workers = self.workers
        old_protected = self.allow_protected
        next_overrides = dict(self.overrides)

        provided_id = api_id is not None and str(api_id).strip() != ""
        provided_hash = api_hash is not None and api_hash.strip() != ""
        if provided_id or provided_hash:
            resolved_id = parse_api_id(api_id) if provided_id else self.api_id
            resolved_hash = parse_api_hash(api_hash) if provided_hash else self.api_hash
            if not resolved_id or not resolved_hash:
                raise Problem("首次配置需要同时填写 API ID 和 API Hash。", 422)
            next_overrides["api_id"] = resolved_id
            next_overrides["api_hash"] = resolved_hash

        if workers is not None:
            if not 1 <= workers <= 4:
                raise Problem("下载并发数必须介于 1 和 4 之间。", 422)
            next_overrides["workers"] = workers

        if allow_protected is not None:
            next_overrides["allow_protected"] = allow_protected
        if video_quality is not None:
            next_overrides["video_quality"] = video_quality

        self._save(next_overrides)
        self.overrides = next_overrides
        return (self.api_id, self.api_hash) != old_api, self.workers != old_workers, self.allow_protected != old_protected

    def _save(self, data: dict[str, object]):
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        temp = self.path.with_suffix(".json.tmp")
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False, indent=2)
        except Exception:
            temp.unlink(missing_ok=True)
            raise
        temp.replace(self.path)
