import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

from .media import Problem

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
        self.overrides = cleaned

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

    def snapshot(self) -> dict:
        api_source = "webui" if "api_id" in self.overrides else ("env" if self.base.api_id and self.base.api_hash else "none")
        workers_source = "webui" if "workers" in self.overrides else "env"
        return {
            "api_id": self.api_id or None,
            "api_hash_configured": bool(self.api_hash),
            "api_hash_preview": mask_api_hash(self.api_hash),
            "workers": self.workers,
            "allow_protected": self.allow_protected,
            "sources": {"api": api_source, "workers": workers_source},
        }

    def update(
        self,
        *,
        api_id: int | str | None = None,
        api_hash: str | None = None,
        workers: int | None = None,
        allow_protected: bool | None = None,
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
