from datetime import date, datetime, time, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session
from uuid import UUID
from sqlalchemy import and_, case, func, literal, or_, select
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from typing import Literal, Optional

from src.database.session import get_db
from src.database.models import AdminFeedbackRead, PredictionLog, UserFeedback, User
from src.core.auth_deps import require_admin
from src.api.routes.user_routes import ChangePasswordRequest, change_password
from src.api.schemas import (
    ADMIN_NOTIFICATION_LIMIT,
    AdminDashboardStatsResponse,
    AdminDetectionTrendPoint,
    AdminFeedbackNotification,
    AdminModelRules,
    AdminModelRulesResponse,
    AdminNotificationsData,
    AdminNotificationsReadRequest,
    AdminNotificationsResponse,
    AdminVoteOutcome,
    ThresholdUpdateRequest,
    ManagedUserItem,
    AdminUserListResponse,
    UserStatusUpdateRequest,
    UserStatusUpdateData,
    UserStatusUpdateResponse,
)
from src.ml import model_policy
from src.utils.admin_report_export import admin_report_csv, admin_report_pdf, build_admin_report_rows

router = APIRouter(prefix="/admin", tags=["Admin Portal"])

HOAX_LABELS = ("BERPOLA HOAKS", "HOAKS", "HOAX")
NON_HOAX_LABELS = ("TIDAK BERPOLA HOAKS", "FACT", "FAKTA")
WIB = timezone(timedelta(hours=7), "WIB")
ONE_DAY = timedelta(days=1)


class AdminChangePasswordRequest(ChangePasswordRequest):
    expected_admin_id: UUID


@router.post("/profile/change-password")
def change_admin_password(
    payload: AdminChangePasswordRequest,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
):
    # Gunakan akun dari sesi. ID form hanya memastikan profilnya masih cocok.
    if payload.expected_admin_id != admin_user.id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Sesi admin telah berganti. Muat ulang halaman dan coba lagi.",
        )
    return change_password(payload=payload, db=db, current_user=admin_user)


def _utc_midnight_wib(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=WIB).astimezone(timezone.utc)


def _detection_trends(db: Session, now: datetime) -> dict[str, list[AdminDetectionTrendPoint]]:
    today = now.astimezone(WIB).date()
    tomorrow = today + ONE_DAY
    month_start = today.replace(day=1)
    month_starts = [today.replace(month=month, day=1) for month in range(1, today.month + 1)]

    # Batas akhir dihitung eksklusif. Pekan kalender dimulai Senin.
    weeks_in_month = [month_start]
    next_monday = month_start + timedelta(days=7 - month_start.weekday())
    while next_monday <= today:
        weeks_in_month.append(next_monday)
        next_monday += timedelta(days=7)

    windows = {
        "minggu": [(day, day + ONE_DAY) for day in (today - timedelta(days=i) for i in range(6, -1, -1))],
        "bulan": list(zip(weeks_in_month, weeks_in_month[1:] + [tomorrow])),
        "tahun": list(zip(month_starts, month_starts[1:] + [tomorrow])),
    }
    periods = [(period, start, end) for period, buckets in windows.items() for start, end in buckets]
    created_at = PredictionLog.created_at
    pattern = func.upper(func.trim(PredictionLog.pattern_label))
    counters = [
        func.count(case((and_(created_at >= _utc_midnight_wib(start), created_at < _utc_midnight_wib(end)), 1)))
        for _, start, end in periods
    ]
    rows = (
        db.query(pattern, *counters)
        .filter(
            created_at >= _utc_midnight_wib(min(start for _, start, _ in periods)),
            created_at <= now,
            func.lower(func.trim(PredictionLog.process_status)) == "dinilai",
            pattern.in_(HOAX_LABELS + NON_HOAX_LABELS),
        )
        .group_by(pattern)
        .all()
    )
    series = {period: [] for period in windows}
    for i, (period, start, end) in enumerate(periods, start=1):
        series[period].append(AdminDetectionTrendPoint(
            start_date=start,
            end_date=end - ONE_DAY,
            non_hoax=sum(row[i] for row in rows if row[0] in NON_HOAX_LABELS),
            hoax=sum(row[i] for row in rows if row[0] in HOAX_LABELS),
        ))
    return series


@router.get("/stats", response_model=AdminDashboardStatsResponse)
def get_admin_dashboard_stats(
    response: Response,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin)
):
    response.headers["Cache-Control"] = "private, no-store"
    now = datetime.now(timezone.utc)
    start_today = _utc_midnight_wib(now.astimezone(WIB).date())
    process = func.lower(func.trim(PredictionLog.process_status))
    pattern = func.upper(func.trim(PredictionLog.pattern_label))
    definitive = process == "dinilai"
    latency = PredictionLog.latency_seconds
    measured = and_(process.in_(("dinilai", "ambigu")), latency >= 0, latency < float("inf"))

    detections = (
        db.query(
            func.count().label("total"),
            func.count(case((PredictionLog.created_at >= start_today, 1))).label("today"),
            func.count(case((and_(definitive, pattern.in_(HOAX_LABELS)), 1))).label("hoax"),
            func.count(case((and_(definitive, pattern.in_(NON_HOAX_LABELS)), 1))).label("non_hoax"),
            func.count(case((process == "ambigu", 1))).label("ambiguous"),
            func.count(case((PredictionLog.input_type == "TEXT", 1))).label("text"),
            func.count(case((PredictionLog.input_type == "IMAGE", 1))).label("image"),
            func.avg(case((measured, latency))).label("average_latency"),
        )
        .select_from(PredictionLog)
        .filter(PredictionLog.created_at <= now)
        .one()
    )
    feedbacks = (
        db.query(
            func.count().label("total"),
            func.count(case((UserFeedback.review_status == "PENDING", 1))).label("pending"),
        )
        .select_from(UserFeedback)
        .one()
    )
    active_users = db.query(func.count(User.id)).filter(User.role == "USER", User.is_active.is_(True)).scalar()

    return {
        "status": "success",
        "data": {
            "total_detections": detections.total,
            "total_detections_today": detections.today,
            "total_hoaxes": detections.hoax,
            "total_facts": detections.non_hoax,
            "total_ambiguous": detections.ambiguous,
            "active_users_count": active_users,
            "detection_trends": _detection_trends(db, now),
            "active_threshold": model_policy.SEED_HOAX_THRESHOLD,
            "threshold_editable": False,
            "hoax_percentage": round(detections.hoax / detections.total * 100, 1) if detections.total else None,
            "input_distribution": {
                "text": detections.text,
                "image": detections.image,
            },
            "feedbacks": {
                "total": feedbacks.total,
                "pending_review": feedbacks.pending,
            },
            "average_latency_seconds": round(detections.average_latency, 3) if detections.average_latency is not None else None,
        }
    }


@router.get(
    "/reports/export",
    response_class=Response,
    responses={200: {"content": {
        "text/csv": {"schema": {"type": "string", "format": "binary"}},
        "application/pdf": {"schema": {"type": "string", "format": "binary"}},
    }}},
)
def export_admin_report(
    period: Literal["today", "7days", "30days", "all"],
    file_format: Literal["csv", "pdf"] = Query(alias="format"),
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
):
    cutoff = datetime.now(timezone.utc).astimezone(WIB)
    days_back = {"today": 0, "7days": 6, "30days": 29}.get(period)
    start = (
        _utc_midnight_wib(cutoff.date() - timedelta(days=days_back)).astimezone(WIB)
        if days_back is not None else None
    )
    rows = build_admin_report_rows(db, period, start, cutoff, HOAX_LABELS, NON_HOAX_LABELS)
    content, media_type = (
        (admin_report_csv(rows), "text/csv") if file_format == "csv"
        else (admin_report_pdf(rows), "application/pdf")
    )
    filename = f"veridix-laporan-{period}-{cutoff:%Y%m%d-%H%M%S}.{file_format}"
    return Response(content, media_type=media_type, headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "private, no-store",
    })


@router.get("/threshold", response_model=AdminModelRulesResponse)
def get_current_threshold(
    admin_user: User = Depends(require_admin)
):
    rule = model_policy.DECISION_RULE
    if rule not in ("unanimous", "majority"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Aturan voting pada konfigurasi server tidak didukung.",
        )

    seed_count = len(model_policy.SEEDS)
    outcomes = []
    for votes in range(seed_count + 1):
        process_status, label = model_policy.putuskan(votes, seed_count, rule)
        outcomes.append(AdminVoteOutcome(hoax_votes=votes, status=process_status, label=label))

    return AdminModelRulesResponse(data=AdminModelRules(
        threshold=model_policy.SEED_HOAX_THRESHOLD,
        model_name=model_policy.MODEL_NAME,
        model_label=model_policy.MODEL_LABEL,
        seeds=model_policy.SEEDS,
        decision_rule=rule,
        outcomes=outcomes,
    ))


@router.put("/threshold")
def update_threshold(
    payload: ThresholdUpdateRequest,
    admin_user: User = Depends(require_admin)
):
    # Tidak menyimpan apa pun dan tidak mengklaim sukses: mengubah ambang berarti mengubah model beku
    raise HTTPException(
        status_code=status.HTTP_501_NOT_IMPLEMENTED,
        detail=(
            "Perubahan ambang dinonaktifkan. "
            f"Model beku memakai ambang tetap {model_policy.SEED_HOAX_THRESHOLD:g} per seed."
        ),
    )


@router.get("/feedbacks")
def list_feedbacks(
    status_filter: Optional[str] = Query(None, pattern="^(PENDING|REVIEWED|DISMISSED|RETRAINED)$"),
    skip: int = 0,
    limit: int = 50,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin)
):
    # Kueri relasi riil ke PredictionLog dan User
    query = (
        db.query(UserFeedback, PredictionLog, User)
        .outerjoin(PredictionLog, UserFeedback.detection_id == PredictionLog.id)
        .outerjoin(User, UserFeedback.user_id == User.id)
    )

    if status_filter:
        query = query.filter(UserFeedback.review_status == status_filter)

    results = query.order_by(UserFeedback.created_at.desc()).offset(skip).limit(limit).all()

    data = []
    for f, log, u in results:
        data.append({
            "id": str(f.id),
            "detection_id": str(f.detection_id),
            "user_id": str(f.user_id) if f.user_id else None,
            "user_email": u.email if u and u.email else "Pengguna Terdaftar",
            # Ambil cuplikan teks dan vonis model asli dari PredictionLog
            "news_snippet": log.input_text if log and log.input_text else "",
            "model_verdict": log.pattern_label if log and log.pattern_label else "TIDAK TERSEDIA",
            "is_agreed": f.is_agreed,
            "user_claim": f.claimed_label,
            "claimed_label": f.claimed_label,
            "user_note": f.user_notes,
            "user_notes": f.user_notes,
            "clarification_url": f.clarification_url,
            "status": f.review_status,
            "review_status": f.review_status,
            "admin_notes": getattr(f, "admin_notes", None),
            "created_at": f.created_at.isoformat() if f.created_at else None
        })

    return {
        "status": "success",
        "count": len(data),
        "data": data
    }

def _notification_time(value: datetime) -> datetime:
    # Nilai lama dan SQLite dapat mengembalikan timestamp UTC tanpa zona.
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


@router.get("/notifications", response_model=AdminNotificationsResponse)
def list_admin_notifications(
    response: Response,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
):
    response.headers["Cache-Control"] = "private, no-store"
    unread = AdminFeedbackRead.feedback_id.is_(None)
    rows = (
        db.query(
            UserFeedback.id, User.full_name, UserFeedback.created_at, AdminFeedbackRead.read_at,
            func.count(case((unread, 1))).over().label("unread_count"),
        )
        .select_from(UserFeedback)
        .join(User, UserFeedback.user_id == User.id)
        .outerjoin(AdminFeedbackRead, and_(
            AdminFeedbackRead.feedback_id == UserFeedback.id,
            AdminFeedbackRead.admin_id == admin_user.id,
        ))
        .order_by(unread.desc(), UserFeedback.created_at.desc(), UserFeedback.id.desc())
        .limit(ADMIN_NOTIFICATION_LIMIT)
        .all()
    )
    return AdminNotificationsResponse(data=AdminNotificationsData(
        unread_count=rows[0].unread_count if rows else 0,
        items=[
            AdminFeedbackNotification(
                feedback_id=row.id,
                author_name=row.full_name,
                created_at=_notification_time(row.created_at),
                read_at=_notification_time(row.read_at) if row.read_at is not None else None,
            )
            for row in rows
        ],
    ))


@router.patch("/notifications/read", status_code=status.HTTP_204_NO_CONTENT)
def mark_admin_notifications_read(
    payload: AdminNotificationsReadRequest,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
):
    # Baris yang sudah dihapus dilewati. Konflik saat klik ulang menjaga waktu baca pertama.
    feedbacks = (
        select(literal(admin_user.id), UserFeedback.id, literal(datetime.now(timezone.utc)))
        .where(UserFeedback.id.in_(payload.feedback_ids))
        .with_for_update(read=True, key_share=True, of=UserFeedback)
    )
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else postgres_insert
    statement = (
        insert(AdminFeedbackRead)
        .from_select(["admin_id", "feedback_id", "read_at"], feedbacks)
        .on_conflict_do_nothing(index_elements=["admin_id", "feedback_id"])
    )
    db.execute(statement)
    db.commit()


@router.get("/logs/recent")
def get_recent_admin_logs(
    limit: int = 10,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin)
):
    logs_query = (
        db.query(PredictionLog, User)
        .outerjoin(User, PredictionLog.user_id == User.id)
        .order_by(PredictionLog.created_at.desc())
        .limit(min(limit, 50))
        .all()
    )

    data = []
    for log, u in logs_query:
        user_identifier = u.email if u and u.email else (f"User-{str(log.user_id)[:8]}" if log.user_id else "Anonim/Tamu")
        conf_score = float(log.agreement_ratio) if log.agreement_ratio is not None else 1.0

        data.append({
            "id": str(log.id),
            "user_identifier": user_identifier,
            "text_snippet": (log.input_text[:140] + "...") if log.input_text and len(log.input_text) > 140 else (log.input_text or "-"),
            "political_topic": log.political_topic or "UMUM",
            "prediction": log.pattern_label or "TIDAK DAPAT DINILAI",
            "confidence_score": conf_score,
            "created_at": log.created_at.isoformat() if log.created_at else None
        })

    return {"status": "success", "data": data}

@router.get("/users", response_model=AdminUserListResponse)
def list_admin_users(
    search: Optional[str] = Query(None, description="Cari nama atau email"),
    role: Optional[str] = Query(None, pattern="^(USER|ADMIN)$"),
    is_active: Optional[bool] = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
):
    filters = []

    if search and search.strip():
        term = f"%{search.strip()}%"
        filters.append(
            or_(
                User.full_name.ilike(term),
                User.email.ilike(term),
            )
        )

    if role is not None:
        filters.append(func.upper(User.role) == role.upper())

    if is_active is not None:
        filters.append(User.is_active == is_active)

    # Total seluruh akun yang sesuai filter sebelum pagination
    total_query = db.query(func.count(User.id))
    if filters:
        total_query = total_query.filter(*filters)
    total = int(total_query.scalar() or 0)

    # Agregasi jumlah analisis tersimpan per user tanpa N+1 query dan tanpa duplikasi baris
    log_counts_sq = (
        db.query(
            PredictionLog.user_id.label("user_id"),
            func.count(PredictionLog.id).label("analysis_count"),
        )
        .filter(PredictionLog.user_id.isnot(None))
        .group_by(PredictionLog.user_id)
        .subquery()
    )

    users_query = (
        db.query(
            User.id,
            User.full_name,
            User.email,
            User.role,
            User.is_active,
            User.created_at,
            User.password_hash,
            User.google_sub,
            func.coalesce(log_counts_sq.c.analysis_count, 0).label("analysis_count"),
        )
        .outerjoin(log_counts_sq, User.id == log_counts_sq.c.user_id)
    )
    if filters:
        users_query = users_query.filter(*filters)

    rows = (
        users_query
        .order_by(User.created_at.desc(), User.id.asc())
        .offset(skip)
        .limit(limit)
        .all()
    )

    data = [
        ManagedUserItem(
            id=row.id,
            name=row.full_name or "",
            email=row.email,
            role=row.role,
            is_active=bool(row.is_active),
            created_at=row.created_at,
            analysis_count=int(row.analysis_count or 0),
            has_password=bool(row.password_hash),
            google_linked=bool(row.google_sub),
        )
        for row in rows
    ]

    return AdminUserListResponse(
        status="success",
        data=data,
        count=len(data),
        total=total,
        skip=skip,
        limit=limit,
    )

@router.patch("/users/{user_id}/status", response_model=UserStatusUpdateResponse)
def update_admin_user_status(
    user_id: UUID,
    payload: UserStatusUpdateRequest,
    db: Session = Depends(get_db),
    admin_user: User = Depends(require_admin),
):
    target_user = db.query(User).filter(User.id == user_id).first()
    if not target_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Pengguna tidak ditemukan.",
        )

    if (target_user.role or "").upper() == "ADMIN" or target_user.id == admin_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Status akun ADMIN tidak dapat diubah.",
        )

    try:
        target_user.is_active = payload.is_active
        if not payload.is_active:
            target_user.token_version = (target_user.token_version or 0) + 1
        db.commit()
        db.refresh(target_user)
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Gagal memperbarui status pengguna.",
        )

    status_label = "diaktifkan" if target_user.is_active else "dinonaktifkan"
    return UserStatusUpdateResponse(
        status="success",
        message=f"Akun pengguna berhasil {status_label}.",
        data=UserStatusUpdateData(
            id=target_user.id,
            is_active=bool(target_user.is_active),
        ),
    )
