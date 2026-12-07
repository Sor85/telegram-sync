import asyncio
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from .config import SyncSettings, sync_directory
from .media import KINDS, Problem
from .telegram import Media, translate

log = logging.getLogger(__name__)
PREVIEW_TTL = 15 * 60
PAGE_SIZE = 50


@dataclass
class Plan:
    account: str
    directory: Path
    settings: SyncSettings
    previous: int
    current: int
    records: list[Media]
    errors: list[dict]
    repeated: int

    @property
    def scope(self):
        return self.account, str(self.directory), ",".join(self.settings.kinds)


@dataclass
class Preview:
    plan: Plan
    token: str
    expires: float
    rows: list[dict]
    downloads: set[str]
    counts: dict[str, int]


class SavedSync:
    def __init__(self, config, telegram, jobs):
        self.config = config
        self.telegram = telegram
        self.jobs = jobs
        self.wakeup = asyncio.Event()
        self.scheduler = None
        self.operation = None
        self.phase = "idle"
        self.preview = None
        self.preview_error = None
        self.last_error = None
        self.last = jobs.last_sync()
        self.next_run = None
        self.generation = 0

    def start(self):
        self.reschedule()
        self.scheduler = asyncio.create_task(self.schedule())

    async def close(self):
        self.scheduler.cancel()
        await asyncio.gather(self.scheduler, return_exceptions=True)
        if self.operation is not None:
            self.operation.cancel()
            await asyncio.gather(self.operation, return_exceptions=True)

    def reschedule(self):
        settings = self.config.sync
        self.next_run = time.time() + 60 * settings.interval if settings.enabled else None
        self.wakeup.set()

    def invalidate(self):
        self.generation += 1
        self.preview = None
        self.preview_error = None
        if self.phase == "previewing":
            self.operation.cancel()
        self.wakeup.set()

    def current_preview(self):
        if self.preview is not None and self.preview.expires <= time.time():
            self.preview = None
        return self.preview

    def status(self, page: int):
        preview = self.current_preview()
        offset = (page - 1) * PAGE_SIZE
        return {
            "phase": self.phase, "next_run": self.next_run,
            "last": self.last, "last_error": self.last_error, "preview_error": self.preview_error,
            "preview": None if preview is None else {
                "token": preview.token, "expires": preview.expires, "directory": str(preview.plan.directory),
                "first": preview.plan.previous == 0, "counts": preview.counts,
                "start": preview.plan.settings.start if preview.plan.settings.start - 1 > preview.plan.previous else 0,
                "items": preview.rows[offset:offset + PAGE_SIZE], "total": len(preview.rows), "page_size": PAGE_SIZE,
            },
        }

    def begin(self, manual: bool):
        if self.phase != "idle":
            raise Problem("正在处理另一次同步或预览。", 409)
        self.preview = None
        self.preview_error = None
        self.phase = "previewing" if manual else "syncing"
        generation = self.generation
        self.operation = asyncio.create_task(self.run(manual, generation))
        self.operation.add_done_callback(lambda task: self.finished(task, manual, generation))
        self.wakeup.set()

    def finished(self, task, manual, generation):
        if self.operation is task:
            self.phase = "idle"
            self.operation = None
            if not manual and generation == self.generation:
                self.reschedule()
            self.wakeup.set()

    def discard(self):
        if self.phase == "previewing" or self.preview is not None or self.preview_error is not None:
            self.invalidate()

    async def schedule(self):
        while True:
            self.wakeup.clear()
            preview = self.current_preview()
            deadline = None
            if preview is not None:
                deadline = preview.expires
            elif self.phase == "idle" and self.next_run is not None:
                if self.next_run <= time.time():
                    self.begin(manual=False)
                    continue
                deadline = self.next_run
            try:
                async with asyncio.timeout(None if deadline is None else max(0, deadline - time.time())):
                    await self.wakeup.wait()
            except TimeoutError:
                pass

    def check_generation(self, generation):
        if generation != self.generation:
            raise Problem("同步设置或 Telegram 会话已变化，需要重新预览。", 409)

    async def scan(self, generation) -> Plan:
        settings = self.config.sync
        directory = sync_directory(self.config.base, settings.directory)
        client, account = await self.telegram.require()
        account = str(account)
        previous = self.jobs.sync_cursor((account, str(directory), ",".join(settings.kinds)))
        # The configured start message only skips older history; it never rewinds stored progress.
        cursor = max(previous, settings.start - 1)
        head = await self.telegram.sync_head(client)
        records, errors, seen, links_seen = [], [], set(), set()
        repeated = 0
        link_kinds = tuple(kind for kind in KINDS if kind in settings.kinds) or KINDS

        def add(record):
            nonlocal repeated
            if record.document_id not in seen:
                seen.add(record.document_id)
                records.append(record)
            else:
                repeated += 1

        while cursor < head:
            self.check_generation(generation)
            messages = await self.telegram.sync_page(client, cursor)
            for message in messages:
                if not cursor < message.id <= head:
                    continue
                self.check_generation(generation)
                cursor = message.id
                direct, links, skipped = await self.telegram.sync_entries(client, account, message, settings.kinds)
                errors.extend(skipped)
                for record in direct:
                    add(record)
                for link in links:
                    if link in links_seen:
                        repeated += 1
                        continue
                    links_seen.add(link)
                    try:
                        async with asyncio.timeout(25):
                            for record, _ in await self.telegram.link_media(client, account, link, link_kinds):
                                add(record)
                    except Exception as exc:
                        error = translate(exc)
                        if error.status not in {400, 403, 404, 422}:
                            raise error from None
                        errors.append({"entry": link.url, "error": str(error)})
            if len(messages) < 100 or messages[-1].id > head:
                break
        self.check_generation(generation)
        return Plan(account, directory, settings, previous, max(cursor, head), records, errors, repeated)

    def make_preview(self, plan: Plan) -> Preview:
        rows, downloads = [], set()
        counts = dict.fromkeys(("download", "existing", "complete", "queued", "skipped"), 0)
        for record, state, name in self.jobs.preview_sync(plan.records, plan.directory):
            counts[state] += 1
            rows.append({"name": record.filename, "size": record.size, "state": state, "detail": name})
            if state == "download":
                downloads.add(record.document_id)
        counts["skipped"] = len(plan.errors)
        counts["repeated"] = plan.repeated
        rows.extend({"name": item["entry"], "size": None, "state": "skipped", "detail": item["error"]} for item in plan.errors)
        return Preview(plan, uuid4().hex, time.time() + PREVIEW_TTL, rows, downloads, counts)

    async def apply(self, plan: Plan, generation, downloads=None):
        async with self.jobs.publish_lock:
            _, account = await self.telegram.require()
            self.check_generation(generation)
            if str(account) != plan.account or sync_directory(self.config.base, plan.settings.directory) != plan.directory:
                raise Problem("Telegram 账号或同步目录已变化，需要重新预览。", 409)
            self.last = self.jobs.apply_sync(
                plan.records, plan.directory, plan.scope, plan.previous, plan.current, len(plan.errors), downloads,
            )
            self.last_error = None
            return self.last

    async def run(self, manual: bool, generation):
        try:
            plan = await self.scan(generation)
            if manual:
                self.preview = self.make_preview(plan)
            else:
                await self.apply(plan, generation)
        except Exception as exc:
            if generation == self.generation:
                if not isinstance(exc, Problem):
                    log.warning("收藏同步未完成 (%s)", type(exc).__name__)
                error = str(translate(exc))
                if manual:
                    self.preview_error = error
                else:
                    self.last_error = error

    async def confirm(self, token: str):
        if self.phase != "idle":
            raise Problem("正在处理另一次同步或预览。", 409)
        preview = self.current_preview()
        if preview is None or preview.token != token:
            raise Problem("同步预览已失效，需要重新预览。", 409)
        self.phase = "syncing"
        self.preview = None
        try:
            result = await self.apply(preview.plan, self.generation, preview.downloads)
            self.reschedule()
            return result
        finally:
            self.phase = "idle"
            self.wakeup.set()
