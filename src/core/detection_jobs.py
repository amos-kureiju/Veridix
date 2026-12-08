"""Antrean terbatas untuk analisis naskah dan penjelasan dalam satu proses API."""

import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from threading import Lock
from time import monotonic
from typing import Callable, Literal, NamedTuple
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.exc import DisconnectionError, OperationalError, TimeoutError as DatabaseTimeoutError


logger = logging.getLogger(__name__)
_ACTIVE = ("queued", "processing")
_MAX_ACTIVE = 2  # Satu proses berjalan dan satu permintaan menunggu.
_MAX_RECORDS = 16
_RESULT_TTL_SECONDS = 600
JobStatus = Literal["queued", "processing", "completed", "failed"]


class JobOwner(NamedTuple):
    user_id: UUID
    token_version: int


@dataclass(frozen=True)
class DetectionJob:
    id: UUID
    owner: JobOwner
    key: tuple[str, str]
    detection_id: UUID | None
    status: JobStatus = "queued"
    result: object = None
    error_status: int | None = None
    message: str | None = None
    expires_at: float | None = None


class DetectionJobs:
    def __init__(self):
        self._lock = Lock()
        self._jobs: dict[UUID, DetectionJob] = {}
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="veridix-detection")

    def _purge_expired(self):
        now = monotonic()
        for job in list(self._jobs.values()):
            if job.expires_at is not None and job.expires_at <= now:
                del self._jobs[job.id]

    def submit(
        self,
        owner: JobOwner,
        key: tuple[str, str],
        work: Callable[[], object],
        *,
        detection_id: UUID | None = None,
        reuse_completed: bool = False,
    ) -> DetectionJob:
        with self._lock:
            self._purge_expired()
            for job in reversed(self._jobs.values()):
                if job.owner == owner and job.key == key and (
                    job.status in _ACTIVE or reuse_completed and job.status == "completed"
                ):
                    return job
            if sum(job.status in _ACTIVE for job in self._jobs.values()) >= _MAX_ACTIVE:
                raise HTTPException(
                    status_code=503,
                    detail="Antrean analisis dan penjelasan penuh. Coba lagi setelah pekerjaan berjalan selesai.",
                    headers={"Retry-After": "3"},
                )
            if len(self._jobs) >= _MAX_RECORDS:
                oldest = next(job.id for job in self._jobs.values() if job.status not in _ACTIVE)
                del self._jobs[oldest]
            job = DetectionJob(uuid4(), owner, key, detection_id)
            self._jobs[job.id] = job
            try:
                self._executor.submit(self._run, job, work)
            except RuntimeError:
                del self._jobs[job.id]
                raise HTTPException(status_code=503, detail="Penjadwalan sedang tidak tersedia. Coba lagi nanti.") from None
            return job

    def find(self, job_id: UUID, owner: JobOwner) -> DetectionJob:
        with self._lock:
            self._purge_expired()
            job = self._jobs.get(job_id)
        if job is None or job.owner != owner:
            raise HTTPException(status_code=404, detail="Pekerjaan tidak tersedia. Jalankan kembali jika diperlukan.")
        return job

    def _run(self, job: DetectionJob, work: Callable[[], object]):
        with self._lock:
            job = replace(job, status="processing")
            self._jobs[job.id] = job
        started = monotonic()
        logger.info("Pekerjaan deteksi mulai id=%s jenis=%s", job.id, job.key[0])
        try:
            job = replace(job, status="completed", result=work())
        except HTTPException as exc:
            message = exc.detail if isinstance(exc.detail, str) else "Pekerjaan gagal diproses."
            job = replace(job, status="failed", error_status=exc.status_code, message=message)
        except (OperationalError, DatabaseTimeoutError, DisconnectionError) as exc:
            logger.error("Database pekerjaan deteksi gagal id=%s jenis=%s galat=%s", job.id, job.key[0], type(exc).__name__)
            job = replace(job, status="failed", error_status=503, message="Database sedang tidak tersedia. Coba lagi nanti.")
        except Exception as exc:
            logger.error("Pekerjaan deteksi gagal id=%s jenis=%s galat=%s", job.id, job.key[0], type(exc).__name__)
            job = replace(job, status="failed", error_status=500, message="Pekerjaan gagal diproses. Silakan coba lagi.")
        ended = monotonic()
        with self._lock:
            self._jobs[job.id] = replace(job, expires_at=ended + _RESULT_TTL_SECONDS)
        logger.info("Pekerjaan deteksi selesai id=%s jenis=%s status=%s durasi_detik=%.3f",
                    job.id, job.key[0], job.status, ended - started)
