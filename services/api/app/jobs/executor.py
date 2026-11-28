"""Bounded in-process job executor (no Redis needed for the demo).

Limitation (documented): jobs running when the process restarts are lost; on startup any
'running'/'queued' job is marked failed. Job state machine: queued -> running -> succeeded|failed|cancelled.
Progress events are monotonic with a unique terminal event.
"""
from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import func, select, update

from ..db import session_factory, utcnow
from ..models import Job, JobEvent

log = logging.getLogger("civicverse.jobs")
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="cv-job")
TERMINAL = {"succeeded", "failed", "cancelled"}


class Cancelled(Exception):
    pass


class JobCtx:
    def __init__(self, job_id: str):
        self.job_id = job_id
        self.progress = 0

    def event(self, stage: str, status: str, progress: int, message: str) -> None:
        db = session_factory()()
        try:
            self.progress = max(self.progress, min(100, progress))
            seq = (db.scalar(select(func.max(JobEvent.seq)).where(JobEvent.job_id == self.job_id)) or 0) + 1
            db.add(JobEvent(job_id=self.job_id, seq=seq, stage=stage, status=status, progress=self.progress,
                            message=message[:300]))
            db.execute(update(Job).where(Job.id == self.job_id).values(status=status, progress=self.progress,
                                                                        updated_at=utcnow()))
            db.commit()
        finally:
            db.close()

    def check_cancel(self) -> None:
        db = session_factory()()
        try:
            if db.scalar(select(Job.cancel_requested).where(Job.id == self.job_id)):
                raise Cancelled()
        finally:
            db.close()


def submit(job_id: str, fn) -> None:
    def run():
        ctx = JobCtx(job_id)
        try:
            ctx.event("start", "running", 1, "Job started")
            result = fn(ctx)
            db = session_factory()()
            try:
                db.execute(update(Job).where(Job.id == job_id).values(result_json=result))
                db.commit()
            finally:
                db.close()
            ctx.event("done", "succeeded", 100, "Job finished")
        except Cancelled:
            ctx.event("done", "cancelled", ctx.progress, "Job cancelled")
        except Exception as exc:  # noqa: BLE001
            log.exception("job_failed", extra={"job_id": job_id})
            ctx.event("done", "failed", ctx.progress, f"Job failed: {type(exc).__name__}")

    _pool.submit(run)


def fail_orphans() -> None:
    db = session_factory()()
    try:
        db.execute(update(Job).where(Job.status.in_(["queued", "running"]))
                   .values(status="failed", error="Process restarted; in-process job lost.", updated_at=utcnow()))
        db.commit()
    finally:
        db.close()
