import asyncio
import hmac
from collections import deque
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, Path, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .access import WebAccess
from .config import RuntimeConfig, Settings, parse_sync, sync_directory
from .media import KINDS, Problem, VideoQuality, parse_link
from .queue import Jobs
from .sync import SavedSync
from .telegram import Telegram, translate

COOKIE = "telegram_sync_session"
MAX_ID = 2**31 - 1
JobID = Annotated[str, Path(pattern=r"^[a-f0-9]{32}$")]
Kind = Literal["video", "photo", "file"]
SAVED_KINDS = r"^(?:video|photo|file|link)(?:,(?:video|photo|file|link)){0,3}$"


class Unlock(BaseModel):
    key: str


class SetupAccess(BaseModel):
    key: str
    confirmation: str


class Phone(BaseModel):
    phone: str = Field(max_length=16)


class Code(BaseModel):
    code: str = Field(pattern=r"^[0-9]{4,10}$")


class Password(BaseModel):
    password: str = Field(min_length=1, max_length=512)


class Selection(BaseModel):
    saved_ids: list[Annotated[int, Field(ge=1, le=MAX_ID)]] = Field(default_factory=list, max_length=20)
    links: list[Annotated[str, Field(min_length=1, max_length=1000)]] = Field(default_factory=list, max_length=20)
    # Attachment kinds taken from link targets; links without a choice keep resolving to videos only.
    kinds: list[Kind] = Field(default_factory=lambda: ["video"], min_length=1, max_length=3)


class SettingsUpdate(BaseModel):
    api_id: int | str | None = None
    api_hash: str | None = Field(default=None, max_length=64)
    workers: int | None = Field(default=None, ge=1, le=4)
    allow_protected: bool | None = None
    video_quality: VideoQuality | None = None


class SyncUpdate(BaseModel):
    enabled: bool
    interval: int = Field(ge=1, le=1440)
    directory: str = Field(max_length=4096)
    kinds: list[Literal["video", "photo", "file", "link"]] = Field(min_length=1, max_length=4)
    start: int = Field(default=0, ge=0, le=MAX_ID)
    start_note: str = Field(default="", max_length=200)


class SyncConfirm(BaseModel):
    token: str = Field(pattern=r"^[a-f0-9]{32}$")


def create_app(settings: Settings, telegram=None):
    telegram = telegram if telegram is not None else Telegram(settings)

    @asynccontextmanager
    async def lifespan(app):
        settings.data_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        settings.download_dir.mkdir(parents=True, exist_ok=True)
        settings.data_dir.chmod(0o700)
        app.state.access = WebAccess(settings.data_dir, settings.web_key)
        app.state.access_lock = asyncio.Lock()
        config = RuntimeConfig(settings)
        app.state.config = config
        if hasattr(telegram, "reconfigure"):
            await telegram.reconfigure(config.api_id, config.api_hash)
        telegram.allow_protected = config.allow_protected
        telegram.video_quality = config.video_quality
        app.state.jobs = Jobs(
            settings.data_dir / "jobs.sqlite3", settings.download_dir, telegram, config.workers,
            resolve_sync=lambda path: sync_directory(settings, path),
        )
        app.state.sync = SavedSync(config, telegram, app.state.jobs)
        app.state.unlock_failures = deque()
        await app.state.jobs.start()
        app.state.sync.start()
        try:
            yield
        finally:
            await app.state.sync.close()
            await app.state.jobs.close()
            await telegram.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def headers(request, call_next):
        if request.url.path.startswith("/api/") and request.method == "POST":
            if request.headers.get("x-telegram-sync") != "1" or request.headers.get("sec-fetch-site") == "cross-site":
                return JSONResponse({"detail": "请求来源无效。"}, status_code=403)
            length = request.headers.get("content-length", "")
            if not length.isascii() or not length.isdecimal() or len(length) > 6 or int(length) > 100_000:
                return JSONResponse({"detail": "请求正文缺少长度或超过限制。"}, status_code=413)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        if request.url.path.startswith("/api/") or request.url.path == "/":
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(Problem)
    async def problems(_request, exc):
        body = {"detail": str(exc)}
        if exc.code is not None:
            body["code"] = exc.code
        return JSONResponse(body, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation(_request, _exc):
        return JSONResponse({"detail": "请求参数格式不正确。"}, status_code=422)

    def authorized(request: Request):
        access = request.app.state.access
        token = request.cookies.get(COOKIE, "").encode()
        return access.configured and hmac.compare_digest(token, access.session_value.encode())

    async def require_web(request: Request):
        if not authorized(request):
            raise Problem("需要先解锁 WebUI。", 401)

    async def tg(coroutine):
        try:
            return await coroutine
        except Exception as exc:
            raise translate(exc) from None

    @app.get("/api/health")
    async def health():
        return {"status": "ok"}

    @app.get("/api/session")
    async def session(request: Request):
        return {"authorized": authorized(request), "setup_required": not request.app.state.access.configured}

    def set_session(response: Response, access: WebAccess):
        response.set_cookie(COOKIE, access.session_value, httponly=True, secure=settings.secure_cookie, samesite="strict")

    @app.post("/api/session/setup")
    async def setup_access(body: SetupAccess, request: Request, response: Response):
        async with request.app.state.access_lock:
            access = request.app.state.access
            if access.configured:
                raise Problem("访问密钥已设置，不能重复初始化。", 409)
            if not hmac.compare_digest(body.key.encode(), body.confirmation.encode()):
                raise Problem("两次输入的访问密钥不一致。", 422)
            await asyncio.to_thread(access.setup, body.key)
            set_session(response, access)
        return {"authorized": True, "setup_required": False}

    @app.post("/api/session/unlock")
    async def unlock(body: Unlock, request: Request, response: Response):
        async with request.app.state.access_lock:
            access = request.app.state.access
            if not access.configured:
                raise Problem("需要先设置访问密钥。", 409)
            now = asyncio.get_running_loop().time()
            failures = request.app.state.unlock_failures
            while failures and failures[0] <= now - 60:
                failures.popleft()
            if len(failures) >= 12:
                raise Problem("尝试次数过多，一分钟后可重试。", 429)
            if not await asyncio.to_thread(access.verify, body.key):
                failures.append(now)
                raise Problem("访问密钥不正确。", 401)
            failures.clear()
            set_session(response, access)
            return {"authorized": True}

    private = APIRouter(prefix="/api", dependencies=[Depends(require_web)])

    @private.get("/settings")
    async def get_settings(request: Request):
        return request.app.state.config.snapshot()

    @private.post("/settings")
    async def update_settings(body: SettingsUpdate, request: Request):
        config = request.app.state.config
        previous_quality = config.video_quality
        api_changed, workers_changed, protected_changed = config.update(
            api_id=body.api_id,
            api_hash=body.api_hash,
            workers=body.workers,
            allow_protected=body.allow_protected,
            video_quality=body.video_quality,
        )
        quality_changed = config.video_quality != previous_quality
        if api_changed or protected_changed or quality_changed:
            request.app.state.sync.invalidate()
        if quality_changed:
            telegram.video_quality = config.video_quality
            request.app.state.sync.reschedule()
        if api_changed and hasattr(telegram, "reconfigure"):
            await telegram.reconfigure(config.api_id, config.api_hash)
        if workers_changed:
            request.app.state.jobs.set_workers(config.workers)
        if protected_changed:
            telegram.allow_protected = config.allow_protected
        return {**config.snapshot(), "telegram": await tg(telegram.status())}

    @private.get("/telegram")
    async def telegram_status():
        return await tg(telegram.status())

    @private.get("/telegram/avatar")
    async def telegram_avatar():
        return Response(await tg(telegram.avatar()), media_type="image/jpeg")

    @private.post("/telegram/logout")
    async def telegram_logout(request: Request):
        if not hasattr(telegram, "logout"):
            raise Problem("当前会话不支持退出。", 501)
        request.app.state.sync.invalidate()
        return await tg(telegram.logout())

    @private.post("/telegram/code")
    async def send_code(body: Phone):
        return await tg(telegram.send_code(body.phone.strip()))

    @private.post("/telegram/sign-in")
    async def sign_in(body: Code):
        return await tg(telegram.sign_in("code", body.code))

    @private.post("/telegram/password")
    async def password(body: Password):
        return await tg(telegram.sign_in("password", body.password))

    @private.get("/saved")
    async def saved(before: int = Query(0, ge=0, le=MAX_ID), kinds: str = Query("video,link", pattern=SAVED_KINDS)):
        return await tg(telegram.saved(before, set(kinds.split(","))))

    @private.get("/sync")
    async def sync_status(request: Request, page: int = Query(1, ge=1)):
        config = request.app.state.config
        return {"settings": config.sync, "default_directory": str(settings.download_dir.resolve()),
                **request.app.state.sync.status(page)}

    @private.post("/sync/settings")
    async def sync_settings(body: SyncUpdate, request: Request):
        config = request.app.state.config
        previous = config.sync
        config.update_sync(parse_sync(body.model_dump()))
        if previous != config.sync:
            request.app.state.sync.invalidate()
            request.app.state.sync.reschedule()
        return config.sync

    @private.post("/sync/preview", status_code=202)
    async def sync_preview(request: Request):
        request.app.state.sync.begin(manual=True)
        return {"phase": "previewing"}

    @private.post("/sync/discard")
    async def discard_sync_preview(request: Request):
        request.app.state.sync.discard()
        return {"status": "discarded"}

    @private.post("/sync/run")
    async def sync_run(body: SyncConfirm, request: Request):
        return await tg(request.app.state.sync.confirm(body.token))

    @private.get("/jobs")
    async def jobs(request: Request, page: int = Query(1, ge=1, le=10000)):
        return request.app.state.jobs.list(page)

    @private.post("/jobs")
    async def enqueue(body: Selection, request: Request):
        if not body.saved_ids and not body.links:
            raise Problem("没有选定文件或输入链接。")
        client, account = await tg(telegram.require())
        items = []
        found = []
        kinds = tuple(kind for kind in KINDS if kind in body.kinds)
        entries = [("saved", entry) for entry in dict.fromkeys(body.saved_ids)]
        entries.extend(("link", entry.strip()) for entry in dict.fromkeys(body.links))
        for kind, entry in entries:
            try:
                async with asyncio.timeout(25):
                    if kind == "saved":
                        record, _ = await telegram.saved_media(client, account, entry)
                        found.append(record)
                    else:
                        found.extend(record for record, _ in await telegram.link_media(client, account, parse_link(entry), kinds))
            except Exception as exc:
                error = translate(exc)
                items.append({"entry": str(entry), "error": str(error)})
                if error.status in {429, 503}:
                    items.append({"entry": None, "error": "其余未处理的项目可稍后重试。"})
                    break
        added, duplicates = request.app.state.jobs.add(found)
        return {"added": added, "duplicates": duplicates, "errors": items}

    @private.post("/jobs/{job_id}/retry")
    async def retry(request: Request, job_id: JobID):
        await tg(telegram.require())
        request.app.state.jobs.retry(job_id)
        return {"status": "queued"}

    @private.get("/jobs/{job_id}/file")
    async def file(request: Request, job_id: JobID):
        path, filename = request.app.state.jobs.file(job_id)
        return FileResponse(path, filename=filename, media_type="application/octet-stream")

    app.include_router(private)

    @app.api_route("/api/{rest:path}", methods=["GET", "POST"], include_in_schema=False)
    async def missing_api(rest: str):
        raise Problem("接口不存在。", 404)

    if (settings.frontend_dir / "index.html").is_file():
        app.mount("/", StaticFiles(directory=settings.frontend_dir, html=True), name="web")
    return app


def from_env():
    return create_app(Settings.from_env())
