import hashlib
import hmac
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from .media import Problem


class WebAccess:
    """Environment credentials override the one-time, hashed local credential."""

    def __init__(self, directory: Path, environment_key: str):
        self.path = directory / "web-access.json"
        self.environment_key = environment_key if environment_key.strip() else ""
        self.salt = b""
        self.verifier = b""
        if self.environment_key:
            self.verifier = hashlib.sha256(self.environment_key.encode()).digest()
        elif self.path.exists():
            self._load()

    def _load(self):
        # Invalid or unreadable credentials must never reopen first-time setup.
        try:
            record = json.loads(self.path.read_text(encoding="utf-8"))
            if record["scheme"] != "scrypt-v1":
                raise ValueError("unsupported scheme")
            salt = bytes.fromhex(record["salt"])
            verifier = bytes.fromhex(record["verifier"])
            if len(salt) != 16 or len(verifier) != 32:
                raise ValueError("invalid credential")
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise RuntimeError("访问密钥配置无法读取，请检查 DATA_DIR/web-access.json 或配置 WEB_ACCESS_KEY。") from exc
        self.salt, self.verifier = salt, verifier

    @property
    def configured(self):
        return bool(self.verifier)

    @property
    def session_value(self):
        if not self.configured:
            return ""
        return hmac.digest(self.verifier, b"telegram-sync:web-session:v2", hashlib.sha256).hex()

    @staticmethod
    def derive(key: str, salt: bytes):
        return hashlib.scrypt(key.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)

    def verify(self, key: str):
        if not self.configured:
            return False
        if self.environment_key:
            return hmac.compare_digest(key.encode(), self.environment_key.encode())
        return hmac.compare_digest(self.derive(key, self.salt), self.verifier)

    def setup(self, key: str):
        if self.configured:
            raise Problem("访问密钥已设置，不能重复初始化。", 409)
        if not key.strip():
            raise Problem("访问密钥不能为空。", 422)
        salt = os.urandom(16)
        verifier = self.derive(key, salt)
        record = {"scheme": "scrypt-v1", "salt": salt.hex(), "verifier": verifier.hex()}
        # Publish a complete 0600 file atomically without replacing a credential
        # another setup request or process may already have created.
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.path.parent, prefix=".web-access-") as temp:
            json.dump(record, temp)
            temp.flush()
            os.fsync(temp.fileno())
            try:
                os.link(temp.name, self.path)
            except FileExistsError:
                self._load()
                raise Problem("访问密钥已设置，不能重复初始化。", 409) from None
        self.salt, self.verifier = salt, verifier
