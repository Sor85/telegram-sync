import asyncio
import logging
import re
import sqlite3
import time
from contextlib import closing
from dataclasses import asdict
from pathlib import Path
from uuid import uuid4

from .media import Problem
from .telegram import Media, translate

log = logging.getLogger(__name__)


class Jobs:
    def __init__(self, database: Path, directory: Path, telegram, workers: int):
        self.database = database
        self.directory = directory
        self.telegram = telegram
        self.workers = workers
        self.tasks: dict[int, asyncio.Task] = {}
        self.wakeup = asyncio.Event()
        with closing(self.connect()) as db, db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    account TEXT NOT NULL,
                    source TEXT NOT NULL,
                    message_id INTEGER NOT NULL,
                    document_id TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    size INTEGER NOT NULL,
                    caption TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'queued',
                    bytes INTEGER NOT NULL DEFAULT 0,
                    error TEXT,
                    created REAL NOT NULL,
                    UNIQUE(account, document_id)
                )
            """)
            db.execute("CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created)")

    def connect(self):
        db = sqlite3.connect(self.database)
        db.row_factory = sqlite3.Row
        return db

    def path(self, job, partial=False):
        name = job["filename"]
        if not re.fullmatch(r"[a-f0-9]{32}", job["id"]) or Path(name).name != name or "\\" in name:
            raise RuntimeError("下载任务路径无效")
        return self.directory / (f".{job['id']}.part" if partial else f"{job['id'][:12]}-{name}")

    async def start(self):
        with closing(self.connect()) as db, db:
            interrupted = db.execute("SELECT * FROM jobs WHERE status IN ('queued', 'downloading')").fetchall()
            for job in interrupted:
                self.path(job, partial=True).unlink(missing_ok=True)
                if job["status"] == "downloading":
                    final = self.path(job)
                    complete = not final.is_symlink() and final.is_file() and final.stat().st_size == job["size"]
                    db.execute("UPDATE jobs SET status = ?, bytes = ? WHERE id = ?", (
                        "complete" if complete else "queued", job["size"] if complete else 0, job["id"],
                    ))
        self.tasks = {i: asyncio.create_task(self.worker(i)) for i in range(self.workers)}

    def set_workers(self, workers: int):
        self.workers = workers
        self.tasks = {i: task for i, task in self.tasks.items() if not task.done()}
        for i in range(self.workers):
            if i not in self.tasks:
                self.tasks[i] = asyncio.create_task(self.worker(i))
        self.wakeup.set()

    async def close(self):
        for task in self.tasks.values():
            task.cancel()
        await asyncio.gather(*self.tasks.values(), return_exceptions=True)

    def add(self, records: list[Media]):
        created = duplicates = 0
        with closing(self.connect()) as db, db:
            for record in records:
                cursor = db.execute("""
                    INSERT INTO jobs (id, account, source, message_id, document_id, filename, size, caption, created)
                    VALUES (:id, :account, :source, :message_id, :document_id, :filename, :size, :caption, :created)
                    ON CONFLICT(account, document_id) DO NOTHING
                """, dict(asdict(record), id=uuid4().hex, created=time.time()))
                if cursor.rowcount:
                    created += 1
                else:
                    duplicates += 1
        if created:
            self.wakeup.set()
        return created, duplicates

    def list(self, page: int):
        fields = "id, source, filename, size, caption, status, bytes, error, created"
        with closing(self.connect()) as db:
            rows = db.execute(f"SELECT {fields} FROM jobs ORDER BY created DESC, id DESC LIMIT 31 OFFSET ?", ((page - 1) * 30,)).fetchall()
            counts = dict(db.execute("SELECT status, COUNT(*) FROM jobs GROUP BY status").fetchall())
        counts = {status: counts.get(status, 0) for status in ("queued", "downloading", "complete", "failed")}
        return {"items": [dict(row) for row in rows[:30]], "has_more": len(rows) > 30, "counts": counts}

    def retry(self, job_id: str):
        with closing(self.connect()) as db, db:
            updated = db.execute("UPDATE jobs SET status = 'queued', bytes = 0, error = NULL WHERE id = ? AND status = 'failed'", (job_id,))
            if not updated.rowcount:
                raise Problem("只有失败的任务可以重试。", 409)
        self.wakeup.set()

    def file(self, job_id: str):
        with closing(self.connect()) as db:
            job = db.execute("SELECT * FROM jobs WHERE id = ? AND status = 'complete'", (job_id,)).fetchone()
        if job is None:
            raise Problem("下载文件不存在。", 404)
        path = self.path(job)
        if path.is_symlink() or not path.is_file() or path.stat().st_size != job["size"]:
            raise Problem("文件已被移动、删除或修改。", 404)
        return path, job["filename"]

    def claim(self):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM jobs WHERE status = 'queued' ORDER BY created, id LIMIT 1").fetchone()
            if row is not None:
                db.execute("UPDATE jobs SET status = 'downloading' WHERE id = ?", (row["id"],))
                return dict(row)

    def update(self, job_id, status, size, error=None):
        with closing(self.connect()) as db, db:
            db.execute("UPDATE jobs SET status = ?, bytes = ?, error = ? WHERE id = ?", (status, size, error, job_id))

    async def worker(self, index: int):
        while index < self.workers:
            row = self.claim()
            if row is None:
                self.wakeup.clear()
                await self.wakeup.wait()
            else:
                await self.run(row)

    async def run(self, row):
        partial, final = self.path(row, partial=True), self.path(row)
        last_update = 0.0
        current = 0

        def on_progress(done, _total):
            nonlocal last_update, current
            current = done
            now = time.monotonic()
            if now - last_update >= 0.75:
                self.update(row["id"], "downloading", done)
                last_update = now

        try:
            with partial.open("xb") as output:
                await self.telegram.download(row, output, on_progress)
            partial.replace(final)
            self.update(row["id"], "complete", row["size"])
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if not isinstance(exc, Problem):
                log.warning("任务 %s 未完成 (%s)", row["id"], type(exc).__name__)
            message = "无法写入下载目录，或磁盘空间不足。" if isinstance(exc, OSError) and exc.filename else str(translate(exc))
            self.update(row["id"], "failed", current, message)
        finally:
            try:
                partial.unlink(missing_ok=True)
            except OSError:
                log.warning("无法清理任务 %s 的临时文件", row["id"])
