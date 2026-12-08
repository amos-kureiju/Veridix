import hashlib
import hmac
import inspect
import logging
import math
import threading
from time import perf_counter
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, status, UploadFile, File
from fastapi.responses import JSONResponse
from jose import JWTError, jwt
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from src.api.schemas import (
    TextDetectionRequest,
    DetectionResponse,
    DetectionResultData,
    DetectionJobReceipt,
    DetectionJobResponse,
    DocumentAnalysisRequest,
    DocumentAnalysisResponse,
    DocumentExplanationRequest,
    DocumentSegmentResult,
    ExplanationResponse,
    OCRResponse,
    OCRResultData,
)
from src.database.session import SessionLocal, get_db
from src.database.models import PredictionLog, User
from src.core.auth_deps import get_current_user
from src.core.detection_jobs import DetectionJob, DetectionJobs, JobOwner
from src.core.security import SECRET_KEY
from src.ml.inference import predictor, validate_claim_result
from starlette.concurrency import run_in_threadpool

from src.utils.political_guardrail import check_political_domain
from src.utils.input_validation import MAX_CHARS, validate_input_text
from src.utils.ocr_extractor import MAX_BYTES
from src.utils.ocr_pipeline import (
    proses_gambar,
    KATEGORI_OK,
    KATEGORI_INPUT,
    KATEGORI_KUALITAS,
    KATEGORI_MESIN,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/detect", tags=["Detection"])

# Satu komputasi LIME pada satu waktu (per proses) agar CPU dan kunci inferensi tidak berebut
_lime_lock = threading.Lock()
_document_lock = threading.Lock()
_detection_jobs = DetectionJobs()
_DOCUMENT_EXPLANATION_AUDIENCE = "veridix:document-explanation:v1"
_DOCUMENT_EXPLANATION_TTL = timedelta(hours=1)
_DOCUMENT_EXPLANATION_KEY = hmac.digest(
    SECRET_KEY.encode("utf-8"), _DOCUMENT_EXPLANATION_AUDIENCE.encode("ascii"), "sha256",
)

# Kirim explain=False hanya jika predict_and_explain memang menerimanya
try:
    _SUPPORTS_EXPLAIN_FLAG = "explain" in inspect.signature(predictor.predict_and_explain).parameters
except (TypeError, ValueError):
    _SUPPORTS_EXPLAIN_FLAG = False


def _classify_without_lime(text: str) -> dict:
    if _SUPPORTS_EXPLAIN_FLAG:
        return predictor.predict_and_explain(text, explain=False)
    return predictor.predict_and_explain(text)


def _document_blocks(payload: DocumentAnalysisRequest):
    if payload.text is not None:
        return [{"text": payload.text, "start_char": 0, "pages": []}], []

    groups = [[]]
    missing_pages = []
    for page in payload.pages or []:
        if page.text is None:
            missing_pages.append(page.page_number)
            if groups[-1]:
                groups.append([])
        else:
            groups[-1].append((page.page_number, page.text))

    blocks = []
    cursor = 0
    for group in groups:
        if not group:
            continue
        if blocks:
            cursor += 2  # Separator dalam teks sumber gabungan, tanpa jendela yang melintasi celah.
        block_start = cursor
        texts = []
        pages = []
        for page_number, page_text in group:
            if texts:
                cursor += 2
            start = cursor
            cursor += len(page_text)
            texts.append(page_text)
            pages.append((page_number, start, cursor))
        blocks.append({"text": "\n\n".join(texts), "start_char": block_start, "pages": pages})
    return blocks, missing_pages


def _analyze_document_blocks(blocks):
    from src.ml.document_analysis import analyze_document
    from src.ml.inference import get_predictor

    penilai = get_predictor()
    return analyze_document(blocks, penilai), penilai.document_model_identity()


def _document_words_analyzed(text, blocks, segments):
    cursor = 0
    next_word = 1
    analyzed_words = 0
    for segment in segments:
        start, end = segment.start_char, segment.end_char
        expected = text[start:end]
        if (
            not cursor <= start < end <= len(text)
            or text[cursor:start].strip()
            or (start and not text[start - 1].isspace())
            or (end < len(text) and not text[end].isspace())
            or expected != segment.text
            or expected != expected.strip()
        ):
            raise ValueError("Rentang segmen tidak cocok dengan sumber.")
        count = len(expected.split())
        if segment.start_word != next_word or segment.end_word != next_word + count - 1:
            raise ValueError("Nomor kata segmen tidak cocok dengan sumber.")

        block = next((
            block for block in blocks
            if block["start_char"] <= start and end <= block["start_char"] + len(block["text"])
        ), None)
        if block is None:
            raise ValueError("Segmen melintasi bagian sumber yang hilang.")
        pages = [page for page, first, last in block["pages"] if start < last and first < end]
        if segment.page_numbers != pages:
            raise ValueError("Halaman segmen tidak cocok dengan sumber.")

        if segment.status in ("dinilai", "ambigu"):
            if not segment.label or not segment.votes_hoax or not segment.token_count:
                raise ValueError("Keluaran penilaian segmen tidak lengkap.")
            analyzed_words += count
        elif segment.label is not None or segment.votes_hoax is not None or not segment.reason:
            raise ValueError("Status segmen yang belum dinilai tidak sesuai.")
        cursor = end
        next_word += count
    if text[cursor:].strip():
        raise ValueError("Bagian akhir sumber tidak tercatat.")
    return analyzed_words


def _document_explanation_token(owner: JobOwner, segment: DocumentSegmentResult, model_identity: str) -> str:
    claims = {
        "aud": _DOCUMENT_EXPLANATION_AUDIENCE,
        "exp": datetime.now(timezone.utc) + _DOCUMENT_EXPLANATION_TTL,
        "sub": str(owner.user_id),
        "jti": uuid4().hex,
        "token_version": owner.token_version,
        "model": model_identity,
        "text_sha256": hashlib.sha256(segment.text.encode("utf-8")).hexdigest(),
        "token_count": segment.token_count,
    }
    return jwt.encode(claims, _DOCUMENT_EXPLANATION_KEY, algorithm="HS256")


def _document_explanation_claims(payload: DocumentExplanationRequest, user: User) -> dict:
    not_found = HTTPException(status_code=404, detail="Segmen analisis tidak ditemukan.")
    try:
        claims = jwt.decode(
            payload.explanation_token, _DOCUMENT_EXPLANATION_KEY,
            algorithms=["HS256"], audience=_DOCUMENT_EXPLANATION_AUDIENCE,
            options={"verify_exp": False, "require_aud": True, "require_sub": True},
        )
    except JWTError:
        raise not_found from None
    if claims.get("sub") != str(user.id) or claims.get("token_version") != user.token_version:
        raise not_found
    try:
        text_hash = hashlib.sha256(payload.text.encode("utf-8")).hexdigest()
    except UnicodeEncodeError:
        raise not_found from None
    if claims.get("text_sha256") != text_hash or type(claims.get("token_count")) is not int:
        raise not_found
    # Beberkan pesan kedaluwarsa hanya setelah pemilik dan teks cocok.
    expires = claims.get("exp")
    if type(expires) is not int:
        raise not_found
    if expires <= int(datetime.now(timezone.utc).timestamp()):
        raise HTTPException(status_code=409, detail="Akses penjelasan telah berakhir. Analisis ulang naskah.")
    return claims


def _job_receipt(job: DetectionJob) -> JSONResponse:
    return JSONResponse(
        status_code=202,
        content=DetectionJobReceipt(job_id=job.id).model_dump(mode="json"),
        headers={"Cache-Control": "no-store"},
    )


@router.post("/document", response_model=DocumentAnalysisResponse, responses={202: {"model": DetectionJobReceipt}})
def detect_document(
    payload: DocumentAnalysisRequest,
    response: Response,
    current_user: User = Depends(get_current_user),
    background: bool = False,
):
    """Analisis naskah eksperimental untuk sesi aktif."""
    response.headers["Cache-Control"] = "no-store"
    blocks, missing_pages = _document_blocks(payload)
    text = "\n\n".join(block["text"] for block in blocks)
    if len(text) > MAX_CHARS:
        raise HTTPException(status_code=413, detail=f"Naskah melebihi {MAX_CHARS} karakter. Bagi naskah menjadi beberapa pengiriman.")

    owner = JobOwner(current_user.id, current_user.token_version)
    if background:
        key = hashlib.sha256(payload.model_dump_json().encode("utf-8")).hexdigest()
        job = _detection_jobs.submit(owner, ("document", key), lambda: _score_document(blocks, missing_pages, text, owner))
        return _job_receipt(job)
    return _score_document(blocks, missing_pages, text, owner)


def _score_document(blocks, missing_pages, text, owner: JobOwner) -> DocumentAnalysisResponse:
    started = perf_counter()
    total_words = len(text.split())
    validation = validate_input_text(text)
    rejection = None
    sub_topik = None
    if not validation["ok"]:
        rejection = validation["reason"]
    else:
        in_domain, topic, _ = check_political_domain(validation["text"])
        if in_domain:
            sub_topik = topic
        else:
            rejection = "Naskah berada di luar cakupan politik Indonesia."
    if rejection:
        return DocumentAnalysisResponse(
            status="ditolak", total_words=total_words, analyzed_words=0,
            missing_pages=missing_pages, segments=[], reason=rejection,
            latency_seconds=round(perf_counter() - started, 3),
        )

    if not _document_lock.acquire(blocking=False):
        raise HTTPException(status_code=503, detail="Analisis naskah lain sedang diproses. Silakan coba lagi.")
    try:
        rows, model_identity = _analyze_document_blocks(blocks)
        segments = [DocumentSegmentResult.model_validate(row) for row in rows]
        analyzed_words = _document_words_analyzed(text, blocks, segments)
        for segment in segments:
            if model_identity and segment.status in ("dinilai", "ambigu"):
                segment.explanation_token = _document_explanation_token(owner, segment, model_identity)
    except Exception as exc:
        logger.error("Analisis naskah gagal (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Analisis naskah gagal. Silakan coba lagi.") from None
    finally:
        _document_lock.release()

    if not analyzed_words:
        outcome = "gagal"
        reason = "Tidak ada segmen yang berhasil dinilai. Periksa alasan pada segmen."
    elif missing_pages or analyzed_words < total_words:
        outcome = "parsial"
        reason = "Sebagian sumber belum dinilai. Periksa halaman dan segmen yang belum tersedia."
    else:
        outcome = "lengkap"
        reason = None
    return DocumentAnalysisResponse(
        status=outcome, total_words=total_words, analyzed_words=analyzed_words,
        missing_pages=missing_pages, segments=segments, reason=reason,
        sub_topik=sub_topik, latency_seconds=round(perf_counter() - started, 3),
    )


@router.post("/document/explain", response_model=ExplanationResponse, responses={202: {"model": DetectionJobReceipt}})
def explain_document(
    payload: DocumentExplanationRequest,
    response: Response,
    current_user: User = Depends(get_current_user),
    background: bool = False,
):
    """Jelaskan segmen utuh yang telah dinilai untuk akun ini."""
    response.headers["Cache-Control"] = "no-store"
    claims = _document_explanation_claims(payload, current_user)
    if background:
        owner = JobOwner(current_user.id, current_user.token_version)
        key = hashlib.sha256(payload.explanation_token.encode("utf-8")).hexdigest()
        text = payload.text
        job = _detection_jobs.submit(
            owner, ("document_lime", key),
            lambda: _explain_document_segment(text, claims, wait_for_lock=True),
            reuse_completed=True,
        )
        return _job_receipt(job)
    return _explain_document_segment(payload.text, claims)


def _explain_document_segment(text, claims, *, wait_for_lock: bool = False) -> ExplanationResponse:
    from src.ml.inference import get_predictor

    request_id = uuid4().hex
    if not _lime_lock.acquire(blocking=wait_for_lock):
        logger.info("LIME naskah sibuk id=%s status=503", request_id)
        raise HTTPException(status_code=503, detail="Penjelasan lain sedang diproses. Coba lagi sebentar.")
    started = perf_counter()
    status_route = 500
    try:
        logger.info("LIME naskah mulai id=%s", request_id)
        penilai = get_predictor()
        if penilai.document_model_identity() != claims.get("model"):
            raise HTTPException(status_code=409, detail="Model telah berubah. Analisis ulang naskah untuk meminta penjelasan.")
        explanation = penilai.explain_document_segment(text, claims["token_count"])
        if (
            not _is_lime_valid(explanation)
            or explanation.get("teks_dijelaskan") != text
        ):
            raise HTTPException(status_code=502, detail="Penjelasan segmen gagal dibuat. Hasil klasifikasi tetap berlaku.")
        result = ExplanationResponse(status="success", message="Penjelasan segmen tersedia.", explanation=explanation)
        status_route = 200
        return result
    except HTTPException as exc:
        status_route = exc.status_code
        raise
    except Exception as exc:
        logger.error("LIME segmen naskah gagal id=%s error=%s", request_id, type(exc).__name__)
        raise HTTPException(status_code=500, detail="Penjelasan segmen gagal dibuat. Silakan coba lagi.") from None
    finally:
        _lime_lock.release()
        logger.info(
            "LIME naskah selesai id=%s status_route=%d durasi_detik=%.3f",
            request_id, status_route, perf_counter() - started,
        )


# =====================================================================
# JALUR A: DETEKSI TEKS (KLASIFIKASI CEPAT, TANPA LIME)
# =====================================================================
@router.post("/text", response_model=DetectionResponse)
def detect_text(
    payload: TextDetectionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    raw_text = payload.text.strip()

    # 1. Validasi Batas Minimal Karakter
    if len(raw_text) < 30:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Naskah berita terlalu pendek (minimal 30 karakter)."
        )

    # 2. Guardrail Politik
    is_political, guardrail_topic, entities = check_political_domain(raw_text)
    if not is_political:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Naskah di luar jangkauan. Sistem dikhususkan untuk verifikasi isu sosial-politik Indonesia."
        )

    # 3. Inferensi AI (tanpa LIME; penjelasan diminta lewat endpoint /explain)
    try:
        result = _classify_without_lime(raw_text)
    except Exception as exc:
        db.rollback()
        logger.error("Inferensi gagal (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kesalahan pada mesin AI. Silakan coba lagi."
        ) from None

    try:
        validate_claim_result(result)
    except (ValueError, OverflowError):
        db.rollback()
        logger.error("Keluaran mesin AI tidak memenuhi kontrak deteksi teks")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kesalahan pada mesin AI. Silakan coba lagi."
        ) from None

    process_status = result["status"]
    model_ran = process_status in ("dinilai", "ambigu")
    resp_status = "success" if model_ran else "rejected"
    reason = result.get("reason")
    sub_topik = result.get("sub_topik")
    raw_terpotong = result.get("terpotong")
    terpotong = raw_terpotong if isinstance(raw_terpotong, bool) else None

    if not model_ran:
        resp_message = result["reason"]
    elif process_status == "ambigu":
        resp_message = "Analisis selesai. Keputusan antar-seed berbeda."
    else:
        resp_message = "Analisis selesai."

    log_entry = PredictionLog(
        user_id=current_user.id,
        input_text=raw_text,
        input_type=payload.input_type,
        image_url=payload.image_url,
        is_political=True,
        political_topic=sub_topik or guardrail_topic or "ALL",
        detected_entities=entities if entities else result.get("detected_entities", []),
        process_status=process_status,
        pattern_label=result.get("label") if model_ran else None,
        agreement_ratio=result.get("agreement_ratio"),
        latency_seconds=result["latency_seconds"],
        lime_explanation=result.get("lime_explanation") or result.get("explanation"),
        narrative_text=result.get("narrative_text"),
    )

    db.add(log_entry)
    db.flush()
    try:
        response = DetectionResponse(
            status=resp_status,
            message=resp_message,
            data=DetectionResultData(
                id=log_entry.id,
                input_text=log_entry.input_text,
                input_type=log_entry.input_type,
                image_url=log_entry.image_url,
                process_status=log_entry.process_status,
                pattern_label=log_entry.pattern_label,
                agreement_ratio=log_entry.agreement_ratio,
                latency_seconds=log_entry.latency_seconds,
                is_political=log_entry.is_political,
                political_topic=log_entry.political_topic,
                detected_entities=log_entry.detected_entities or [],
                votes_hoax=result.get("votes_hoax"),
                seed_decisions=result.get("seed_decisions"),
                sub_topik=sub_topik,
                reason=reason,
                terpotong=terpotong,
                teks_dinilai=result.get("teks_dinilai"),
                explanation=log_entry.lime_explanation,
                narrative_text=log_entry.narrative_text,
                created_at=log_entry.created_at,
            ),
        )
    except ValidationError:
        db.rollback()
        logger.error("Respons deteksi teks tidak memenuhi kontrak API")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kesalahan pada mesin AI. Silakan coba lagi."
        ) from None

    db.commit()
    return response


# =====================================================================
# JALUR A2: PENJELASAN LIME SESUAI PERMINTAAN
# =====================================================================
def _is_lime_valid(explanation: object) -> bool:
    if not isinstance(explanation, dict) or explanation.get("explanation_available") is not True:
        return False
    tokens = explanation.get("tokens")
    if not isinstance(tokens, list) or not tokens:
        return False
    if "teks_dijelaskan" in explanation:
        text = explanation["teks_dijelaskan"]
        if not isinstance(text, str) or not text.strip():
            return False
    try:
        return all(
            isinstance(token, dict)
            and isinstance(token.get("word"), str)
            and bool(token["word"].strip())
            and type(token.get("weight")) in (int, float)
            and math.isfinite(token["weight"])
            for token in tokens
        )
    except OverflowError:
        return False


def _explainable_claim(db: Session, detection_id: UUID, user_id: UUID) -> PredictionLog:
    # Hanya pemilik; 404 agar keberadaan data pengguna lain tidak terungkap
    log = db.query(PredictionLog).filter(
        PredictionLog.id == detection_id,
        PredictionLog.user_id == user_id,
    ).first()
    if log is None:
        raise HTTPException(status_code=404, detail="Hasil deteksi tidak ditemukan.")

    if str(log.process_status).lower() not in ("dinilai", "ambigu"):
        raise HTTPException(
            status_code=409,
            detail="Penjelasan hanya tersedia untuk hasil yang dinilai."
        )
    return log


def _claim_explainer():
    explain_fn = getattr(predictor, "explain", None)
    if explain_fn is None:
        raise HTTPException(status_code=501, detail="Penjelasan LIME belum tersedia pada mesin AI.")
    return explain_fn


def _compute_claim_lime(explain_fn, text: str) -> dict:
    try:
        explanation = explain_fn(text)
    except Exception as exc:
        logger.error("LIME gagal (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Penjelasan gagal dibuat.") from None
    if not _is_lime_valid(explanation):
        raise HTTPException(
            status_code=502,
            detail="Penjelasan gagal dibuat. Hasil klasifikasi tetap berlaku; coba lagi nanti."
        )
    return explanation


def _require_job_owner(db: Session, owner: JobOwner):
    active_user = db.query(User.id).filter(
        User.id == owner.user_id,
        User.is_active.is_(True),
        User.token_version == owner.token_version,
    ).first()
    if active_user is None:
        raise HTTPException(status_code=401, detail="Sesi penjelasan berakhir. Silakan masuk kembali.")


def _explain_claim_in_background(detection_id: UUID, owner: JobOwner) -> str:
    with _lime_lock:
        with SessionLocal() as db:
            _require_job_owner(db, owner)
            log = _explainable_claim(db, detection_id, owner.user_id)
            if _is_lime_valid(log.lime_explanation):
                return "Penjelasan tersedia."
            text = log.input_text

        # Lepas sesi DB selama inferensi agar polling dan akses riwayat tetap memperoleh koneksi.
        explanation = _compute_claim_lime(_claim_explainer(), text)

        with SessionLocal() as db:
            _require_job_owner(db, owner)
            log = _explainable_claim(db, detection_id, owner.user_id)
            if log.input_text != text:
                raise HTTPException(status_code=409, detail="Teks deteksi telah berubah. Muat ulang hasil.")
            if _is_lime_valid(log.lime_explanation):
                return "Penjelasan tersedia."
            log.lime_explanation = explanation
            db.commit()
    return "Penjelasan berhasil dibuat."


@router.get("/jobs/{job_id}", response_model=DetectionJobResponse)
def get_detection_job(job_id: UUID, response: Response, current_user: User = Depends(get_current_user)):
    response.headers["Cache-Control"] = "no-store"
    job = _detection_jobs.find(job_id, JobOwner(current_user.id, current_user.token_version))
    result = job.result
    if job.status == "completed" and job.detection_id is not None:
        # Riwayat tetap menjadi sumber penjelasan klaim, termasuk setelah dihapus.
        with SessionLocal() as db:
            log = _explainable_claim(db, job.detection_id, current_user.id)
            if not _is_lime_valid(log.lime_explanation):
                raise HTTPException(status_code=404, detail="Penjelasan tersimpan tidak tersedia. Silakan minta kembali.")
            result = ExplanationResponse(status="success", message=result, explanation=log.lime_explanation)
    return DetectionJobResponse(
        job_id=job.id, status=job.status, result=result, error_status=job.error_status, message=job.message,
    )


@router.post("/{detection_id}/explain", response_model=ExplanationResponse, responses={202: {"model": DetectionJobReceipt}})
def explain_detection(
    detection_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    background: bool = False,
):
    log = _explainable_claim(db, detection_id, current_user.id)

    # 1. CEK CACHE AWAL: kembalikan hanya jika ada token valid
    existing = log.lime_explanation
    if _is_lime_valid(existing):
        return ExplanationResponse(
            status="success", message="Penjelasan tersedia.", explanation=existing
        )

    explain_fn = _claim_explainer()
    if background:
        owner = JobOwner(current_user.id, current_user.token_version)
        job = _detection_jobs.submit(
            owner, ("claim_lime", str(detection_id)),
            lambda: _explain_claim_in_background(detection_id, owner),
            detection_id=detection_id,
        )
        return _job_receipt(job)

    if not _lime_lock.acquire(timeout=15.0):
        raise HTTPException(
            status_code=503,
            detail="Penjelasan lain sedang diproses. Coba lagi sebentar."
        )
    try:
        # 2. CEK ULANG SETELAH LOCK: periksa kembali jika request bersamaan sudah selesai
        db.refresh(log)
        existing = log.lime_explanation
        if _is_lime_valid(existing):
            return ExplanationResponse(
                status="success", message="Penjelasan tersedia.", explanation=existing
            )

        log.lime_explanation = explanation = _compute_claim_lime(explain_fn, log.input_text)
        db.commit()
    except HTTPException:
        raise
    except SQLAlchemyError:
        db.rollback()
        raise
    except Exception as exc:
        db.rollback()
        logger.error("Gagal menyimpan penjelasan LIME (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="Penjelasan gagal disimpan.")
    finally:
        _lime_lock.release()

    return ExplanationResponse(
        status="success", message="Penjelasan berhasil dibuat.", explanation=explanation
    )


# =====================================================================
# JALUR B: EKSTRAKSI GAMBAR MELALUI PIPELINE BERSAMA
# =====================================================================
@router.post("/image", response_model=OCRResponse)
async def extract_text_from_image_upload(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user)
):
    # 1. Filter awal tipe konten (MIME)
    if file.content_type not in ["image/jpeg", "image/png", "image/webp", "image/jpg"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Format file tidak didukung. Harap upload gambar PNG, JPEG, atau WebP."
        )

    # 2. Baca isi berkas dengan pembatasan ukuran ketat
    try:
        contents = await file.read(MAX_BYTES + 1)
    except Exception as exc:
        logger.error("Gagal membaca berkas unggahan (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Gagal membaca data berkas unggahan."
        )
    
    if len(contents) > MAX_BYTES:
        mb = MAX_BYTES // (1024 * 1024)
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Ukuran berkas melebihi batas maksimal ({mb} MB)."
        )

    # 3. Jalankan OCR via threadpool agar tidak memblokir async event-loop
    try:
        h = await run_in_threadpool(proses_gambar, contents)
    except Exception as exc:
        logger.error("Pipeline OCR mengalami galat (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Terjadi kesalahan internal pada pemrosesan gambar."
        )

    # Kontrak diperiksa sebelum membaca metadata atau membentuk respons.
    if not isinstance(h, dict):
        logger.error("Tipe keluaran pipeline OCR tidak valid: %s", type(h).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Mesin OCR mengembalikan keluaran internal yang tidak valid."
        )

    kategori = h.get("kategori")
    kode = h.get("kode")
    pesan = h.get("pesan")
    if not isinstance(pesan, str) or not pesan.strip():
        pesan = (
            "Teks berhasil diekstrak. Silakan periksa atau sunting sebelum dianalisis."
            if kategori == KATEGORI_OK else "Gambar tidak dapat diproses."
        )

    # 4. Pemetaan kategori & kode pipeline ke status HTTP (satu log per penolakan)

    if kategori == KATEGORI_INPUT:
        logger.warning(
            "Pipeline OCR: kategori=%s kode=%s",
            kategori if isinstance(kategori, str) else type(kategori).__name__,
            kode if isinstance(kode, str) else "-",
        )
        status_code = (
            status.HTTP_413_CONTENT_TOO_LARGE
            if kode == "INPUT_UKURAN_BERKAS"
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=status_code, detail=pesan)

    if kategori == KATEGORI_KUALITAS:
        raw_fitur = h.get("fitur")
        fitur = raw_fitur if isinstance(raw_fitur, dict) else {}

        raw_teks = h.get("teks_bersih")
        n_karakter = len(raw_teks) if isinstance(raw_teks, str) else None

        # n_kata: integer, bukan boolean, dan tidak boleh negatif
        raw_kata = fitur.get("n_kata")
        n_kata = (
            raw_kata
            if isinstance(raw_kata, int) and not isinstance(raw_kata, bool) and raw_kata >= 0
            else None
        )

        # conf: angka, bukan boolean, rentang [0.0, 1.0], dan finite (bukan NaN / Inf)
        raw_conf = fitur.get("conf_rata2")
        conf = (
            raw_conf
            if not isinstance(raw_conf, bool)
            and isinstance(raw_conf, (int, float))
            and 0.0 <= raw_conf <= 1.0
            and math.isfinite(raw_conf)
            else None
        )

        logger.warning(
            "OCR Ditolak Mutu [%s]: karakter=%s, kata=%s, conf=%s",
            kode if isinstance(kode, str) else "-",
            n_karakter,
            n_kata,
            conf,
        )

        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=pesan
        )

    if kategori == KATEGORI_MESIN:
        status_code = (
            status.HTTP_503_SERVICE_UNAVAILABLE
            if kode == "MESIN_GAGAL"
            else status.HTTP_500_INTERNAL_SERVER_ERROR
        )
        raise HTTPException(status_code=status_code, detail=pesan)

    if kategori != KATEGORI_OK:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Kategori keluaran OCR tidak dikenal."
        )

    # 5. OK harus konsisten; ambang kualitas tetap menjadi tanggung jawab pipeline.
    teks_bersih = h.get("teks_bersih")
    fitur = h.get("fitur")
    if (h.get("dapat_dinilai") is not True
            or not isinstance(teks_bersih, str) or not teks_bersih.strip()
            or not isinstance(fitur, dict)):
        logger.error("Kontrak hasil OCR kategori OK tidak konsisten")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Mesin OCR mengembalikan keluaran internal yang tidak valid."
        )
    confidence = fitur.get("conf_rata2")
    if confidence is not None and not (
        not isinstance(confidence, bool) and isinstance(confidence, (int, float))
        and 0.0 <= confidence <= 1.0 and math.isfinite(confidence)
    ):
        logger.error("Confidence hasil OCR tidak valid")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Mesin OCR mengembalikan keluaran internal yang tidak valid."
        )

    # Gunakan teks pipeline apa adanya, tanpa pembersihan/gerbang kedua.
    return OCRResponse(
        status="success",
        message=pesan,
        data=OCRResultData(
            extracted_text=teks_bersih,
            dapat_dinilai=True,
            confidence=confidence,
            character_count=len(teks_bersih),
            image_url=None,
            reason=None
        )
    )
