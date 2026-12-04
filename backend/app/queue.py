import asyncio
import hashlib
import json
import logging
import os
import re
import sqlite3
import stat
import time
from contextlib import closing
from dataclasses import asdict
from pathlib import Path
from uuid import uuid4

from .media import Problem
from .telegram import Media, translate

log = logging.getLogger(__name__)


class Jobs:
    def __init__(self, database: Path, directory: Path, telegram, workers: int, resolve_sync=None):
        self.database = database
        self.directory = directory.resolve()
        self.resolve_sync = resolve_sync or Path
        self.telegram = telegram
        self.workers = workers
        self.tasks: dict[int, asyncio.Task] = {}
        self.wakeup = asyncio.Event()
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            columns = db.execute("PRAGMA table_info(jobs)").fetchall()
            legacy = columns and not any(column["name"] == "directory" for column in columns)
            if legacy:
                db.execute("ALTER TABLE jobs RENAME TO jobs_legacy")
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
                    directory TEXT NOT NULL DEFAULT '',
                    stored_name TEXT,
                    result TEXT,
                    synced INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(account, document_id, directory)
                )
            """)
            if legacy:
                db.execute("""
                    INSERT INTO jobs (id, account, source, message_id, document_id, filename, size, caption, status, bytes, error, created)
                    SELECT id, account, source, message_id, document_id, filename, size, caption, status, bytes, error, created
                    FROM jobs_legacy
                """)
                db.execute("DROP TABLE jobs_legacy")
            db.execute("CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created)")
            db.execute("CREATE INDEX IF NOT EXISTS jobs_stored ON jobs(directory, stored_name) WHERE status = 'complete'")
            db.execute("""
                CREATE TABLE IF NOT EXISTS sync_progress (
                    account TEXT NOT NULL, directory TEXT NOT NULL, kinds TEXT NOT NULL, message_id INTEGER NOT NULL,
                    summary TEXT NOT NULL,
                    PRIMARY KEY(account, directory, kinds)
                )
            """)
        # Serialize local content comparison and publication across download workers.
        self.publish_lock = asyncio.Lock()

    def connect(self):
        db = sqlite3.connect(self.database)
        db.row_factory = sqlite3.Row
        return db

    def path(self, job, partial=False):
        name = job["stored_name"] or f"{job['id'][:12]}-{job['filename']}"
        if not re.fullmatch(r"[a-f0-9]{32}", job["id"]) or Path(name).name != name or name in {"", ".", ".."} or "\\" in name:
            raise RuntimeError("下载任务路径无效")
        directory = self.resolve_sync(job["directory"]) if job["directory"] else self.directory
        return directory / (f".{job['id']}.part" if partial else name)

    @staticmethod
    def matching_file(path: Path, size: int) -> bool:
        try:
            info = path.lstat()
            return stat.S_ISREG(info.st_mode) and info.st_size == size
        except OSError:
            return False

    @staticmethod
    def file_hash(path: Path, size: int) -> bytes | None:
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as handle:
                before = os.fstat(handle.fileno())
                if not stat.S_ISREG(before.st_mode) or before.st_size != size:
                    return None
                digest = hashlib.file_digest(handle, "sha256").digest()
                after = path.lstat()
                if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) == (
                    after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns,
                ):
                    return digest
        except OSError:
            return None

    def sync_cursor(self, scope):
        with closing(self.connect()) as db:
            row = db.execute("SELECT message_id FROM sync_progress WHERE account = ? AND directory = ? AND kinds = ?", scope).fetchone()
            return row[0] if row else 0

    def last_sync(self):
        with closing(self.connect()) as db:
            row = db.execute("SELECT summary FROM sync_progress ORDER BY rowid DESC LIMIT 1").fetchone()
            return json.loads(row[0]) if row else None

    def sync_disposition(self, db, record: Media, directory: Path):
        key = "" if directory == self.directory else str(directory)
        row = db.execute("SELECT * FROM jobs WHERE account = ? AND document_id = ? AND directory = ?", (
            record.account, record.document_id, key,
        )).fetchone()
        if row and row["status"] in {"queued", "downloading"}:
            return "queued", None, row
        if row and row["status"] == "complete":
            path = self.path(row)
            if self.matching_file(path, record.size):
                return "complete", path.name, row
        if self.untracked_match(db, key, directory, record.filename, record.size):
            return "existing", record.filename, row
        return "download", None, row

    def untracked_match(self, db, key, directory, name, size):
        if not self.matching_file(directory / name, size):
            return False
        # A file already associated with another job is known media, not a pre-existing import.
        return db.execute("""
            SELECT 1 FROM jobs WHERE directory = ? AND stored_name = ? AND status = 'complete' LIMIT 1
        """, (key, name)).fetchone() is None

    def preview_sync(self, records, directory: Path):
        with closing(self.connect()) as db:
            imported = set()
            items = []
            for record in records:
                state, name, _ = self.sync_disposition(db, record, directory)
                if state == "existing":
                    if name in imported:
                        state, name = "download", None
                    else:
                        imported.add(name)
                items.append((record, state, name))
            return items

    def apply_sync(self, records, directory: Path, scope, previous: int, current: int, skipped: int, expected_downloads=None):
        counts = dict.fromkeys(("queued", "complete", "existing", "download"), 0)
        key = "" if directory == self.directory else str(directory)
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            cursor = db.execute("SELECT message_id FROM sync_progress WHERE account = ? AND directory = ? AND kinds = ?", scope).fetchone()
            if (cursor[0] if cursor else 0) != previous:
                raise Problem("同步进度已变化，需要重新预览。", 409)
            for record in records:
                state, name, row = self.sync_disposition(db, record, directory)
                if state == "download" and expected_downloads is not None and record.document_id not in expected_downloads:
                    raise Problem("本地文件或队列状态已变化，需要重新预览。", 409)
                counts[state] += 1
                if state in {"complete", "queued"}:
                    continue
                status, size, result = ("complete", record.size, "existing") if name else ("queued", 0, None)
                db.execute("""
                    INSERT INTO jobs (id, account, source, message_id, document_id, filename, size, caption, created,
                                      directory, status, bytes, stored_name, result, synced)
                    VALUES (:id, :account, :source, :message_id, :document_id, :filename, :size, :caption, :created,
                            :directory, :status, :bytes, :stored_name, :result, 1)
                    ON CONFLICT(account, document_id, directory) DO UPDATE SET
                        source = excluded.source, message_id = excluded.message_id, filename = excluded.filename,
                        size = excluded.size, caption = excluded.caption, status = excluded.status, bytes = excluded.bytes,
                        stored_name = excluded.stored_name, result = excluded.result, error = NULL, synced = 1
                """, dict(asdict(record), id=row["id"] if row else uuid4().hex, created=time.time(),
                          directory=key, status=status, bytes=size, stored_name=name, result=result))
            summary = {**counts, "skipped": skipped, "time": time.time()}
            db.execute("""
                INSERT OR REPLACE INTO sync_progress (account, directory, kinds, message_id, summary) VALUES (?, ?, ?, ?, ?)
            """, (*scope, current, json.dumps(summary)))
        if counts["download"]:
            self.wakeup.set()
        return summary

    async def start(self):
        with closing(self.connect()) as db, db:
            interrupted = db.execute("SELECT * FROM jobs WHERE status IN ('queued', 'downloading')").fetchall()
            for job in interrupted:
                try:
                    self.path(job, partial=True).unlink(missing_ok=True)
                    if job["status"] == "downloading":
                        final = self.path(job)
                        # Synced files can have an arbitrary name. Only recover a known legacy output here.
                        complete = not job["synced"] and self.matching_file(final, job["size"])
                        db.execute("UPDATE jobs SET status = ?, bytes = ? WHERE id = ?", (
                            "complete" if complete else "queued", job["size"] if complete else 0, job["id"],
                        ))
                except (OSError, Problem):
                    db.execute("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?", (
                        "下载目录不可用，可在恢复目录后重试。", job["id"],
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
                    ON CONFLICT(account, document_id, directory) DO NOTHING
                """, dict(asdict(record), id=uuid4().hex, created=time.time()))
                if cursor.rowcount:
                    created += 1
                else:
                    duplicates += 1
        if created:
            self.wakeup.set()
        return created, duplicates

    def list(self, page: int):
        fields = "id, source, filename, size, caption, status, bytes, error, created, result"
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
        try:
            path = self.path(job)
        except Problem:
            raise Problem("下载目录不可用。", 404) from None
        if not self.matching_file(path, job["size"]):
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

    def publish_synced(self, partial: Path, name: str, size: int):
        directory = partial.parent
        digest = self.file_hash(partial, size)
        if digest is None:
            raise Problem("下载未取得完整的文件，可重试。", 502)
        with os.scandir(directory) as entries:
            for entry in entries:
                path = Path(entry.path)
                if entry.name.startswith(".") or "\\" in entry.name or not self.matching_file(path, size):
                    continue
                if self.file_hash(path, size) == digest:
                    return entry.name, "duplicate"

        stem, suffix = Path(name).stem, Path(name).suffix
        counter = 1
        while True:
            target = directory / (name if counter == 1 else f"{stem} ({counter}){suffix}")
            try:
                # Publish atomically without replacing anything, even if a file appeared while downloading.
                os.link(partial, target)
                return target.name, None
            except FileExistsError:
                counter += 1

    def complete(self, row, name=None, result=None):
        with closing(self.connect()) as db, db:
            db.execute("UPDATE jobs SET status = 'complete', bytes = size, error = NULL, stored_name = ?, result = ? WHERE id = ?", (
                name, result, row["id"],
            ))

    async def run(self, row):
        partial = None
        created = False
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
            partial = self.path(row, partial=True)
            if row["synced"]:
                with closing(self.connect()) as db:
                    exists = self.untracked_match(db, row["directory"], partial.parent, row["filename"], row["size"])
                if exists:
                    self.complete(row, row["filename"], "existing")
                    return
            with partial.open("xb") as output:
                created = True
                await self.telegram.download(row, output, on_progress)
            if row["synced"]:
                async with self.publish_lock:
                    # Keep the worker from cleaning the partial file while the thread is reading it.
                    publishing = asyncio.create_task(asyncio.to_thread(self.publish_synced, partial, row["filename"], row["size"]))
                    try:
                        name, result = await asyncio.shield(publishing)
                    except asyncio.CancelledError:
                        await asyncio.gather(publishing, return_exceptions=True)
                        raise
                    self.complete(row, name, result)
            else:
                partial.replace(self.path(row))
                self.complete(row)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if not isinstance(exc, Problem):
                log.warning("任务 %s 未完成 (%s)", row["id"], type(exc).__name__)
            message = "无法写入下载目录，或磁盘空间不足。" if isinstance(exc, OSError) and exc.filename else str(translate(exc))
            self.update(row["id"], "failed", current, message)
        finally:
            if created:
                try:
                    partial.unlink(missing_ok=True)
                except OSError:
                    log.warning("无法清理任务 %s 的临时文件", row["id"])
