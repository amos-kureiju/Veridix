import csv
import io
from collections import Counter, defaultdict
from datetime import datetime, timezone
from html import escape

from sqlalchemy import String, and_, case, func, literal, select
from sqlalchemy.orm import Session

from src.database.models import PredictionLog, UserFeedback


PROCESS_STATUSES = ("dinilai", "ambigu", "ditolak", "di_luar_domain", "gagal")
FEEDBACK_STATUSES = ("PENDING", "REVIEWED", "DISMISSED", "RETRAINED")
PATTERN_LABELS = ("BERPOLA HOAKS", "TIDAK BERPOLA HOAKS")
COLUMNS = ("bagian", "kategori", "topik", "jumlah")
ReportRow = tuple[str, str, str, int | None]


def build_admin_report_rows(
    db: Session,
    period: str,
    start_wib: datetime | None,
    cutoff_wib: datetime,
    hoax_labels: tuple[str, ...],
    non_hoax_labels: tuple[str, ...],
) -> list[ReportRow]:
    process = func.lower(func.trim(PredictionLog.process_status))
    stored_label = func.upper(func.trim(PredictionLog.pattern_label))
    cohort = select(
        PredictionLog.id,
        case((process.in_(PROCESS_STATUSES), process), else_="lainnya").label("status"),
        case(
            (and_(process == "dinilai", stored_label.in_(hoax_labels)), PATTERN_LABELS[0]),
            (and_(process == "dinilai", stored_label.in_(non_hoax_labels)), PATTERN_LABELS[1]),
        ).label("pattern"),
        func.nullif(func.trim(PredictionLog.political_topic), "").label("topic"),
    ).where(PredictionLog.created_at <= cutoff_wib.astimezone(timezone.utc))
    if start_wib is not None:
        cohort = cohort.where(PredictionLog.created_at >= start_wib.astimezone(timezone.utc))
    cohort = cohort.cte("report_detections")

    detection_groups = select(
        literal("deteksi").label("section"), cohort.c.status, cohort.c.pattern, cohort.c.topic,
        func.count().label("amount"),
    ).group_by(cohort.c.status, cohort.c.pattern, cohort.c.topic)
    review = func.upper(func.trim(UserFeedback.review_status))
    review_status = case((review.in_(FEEDBACK_STATUSES), review), else_="LAINNYA")
    feedback_groups = (
        select(literal("feedback"), review_status, literal(None, String), literal(None, String), func.count())
        .select_from(UserFeedback)
        .join(cohort, UserFeedback.detection_id == cohort.c.id)
        .group_by(review_status)
    )

    statuses = Counter()
    patterns = Counter()
    topics = defaultdict(Counter)
    feedback = Counter()
    for group in db.execute(detection_groups.union_all(feedback_groups)):
        if group.section == "feedback":
            feedback[group.status] += group.amount
            continue
        statuses[group.status] += group.amount
        topic = topics[group.topic or "Tidak tersedia"]
        topic["total"] += group.amount
        if group.pattern is not None:
            patterns[group.pattern] += group.amount
            topic[group.pattern] += group.amount

    rows: list[ReportRow] = [
        ("metadata", "periode", period, None),
        ("metadata", "mulai_wib", start_wib.isoformat() if start_wib is not None else "Tanpa batas awal", None),
        ("metadata", "hingga_wib", cutoff_wib.isoformat(), None),
        ("metadata", "cakupan", "Deteksi tersimpan dalam periode. Label definitif memakai hasil berstatus dinilai.", None),
        ("metadata", "cakupan_feedback", "Status saat ekspor dari feedback untuk deteksi dalam periode.", None),
        ("deteksi", "total", "", sum(statuses.values())),
    ]
    rows.extend(("status_proses", status, "", statuses[status]) for status in (*PROCESS_STATUSES, "lainnya"))
    rows.extend(("pola", label, "", patterns[label]) for label in PATTERN_LABELS)
    rows.extend(
        ("topik", category, topic, topics[topic][category])
        for topic in sorted(topics, key=str.casefold)
        for category in ("total", *PATTERN_LABELS)
    )
    rows.append(("feedback", "total", "", sum(feedback.values())))
    rows.extend(("feedback", status, "", feedback[status]) for status in (*FEEDBACK_STATUSES, "LAINNYA"))
    return rows


def _spreadsheet_cell(value: str | int | None) -> str | int | None:
    if isinstance(value, str) and (
        value.startswith(("\t", "\r", "\n"))
        or value.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠"))
    ):
        return "'" + value
    return value


def admin_report_csv(rows: list[ReportRow]) -> bytes:
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(COLUMNS)
    writer.writerows([_spreadsheet_cell(value) for value in row] for row in rows)
    return buffer.getvalue().encode("utf-8-sig")


def admin_report_pdf(rows: list[ReportRow]) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle

    buffer = io.BytesIO()
    styles = getSampleStyleSheet()
    cell_style = ParagraphStyle("ReportCell", parent=styles["Normal"], fontSize=9, leading=12)
    header_style = ParagraphStyle(
        "ReportHeader", parent=cell_style, fontName="Helvetica-Bold", textColor=colors.white,
    )
    metadata = {category: value for section, category, value, _ in rows if section == "metadata"}
    period_names = {
        "today": "Hari ini", "7days": "7 hari kalender terakhir", "30days": "30 hari kalender terakhir",
        "all": "Seluruh riwayat tersimpan",
    }
    section_names = {
        "deteksi": "Deteksi", "status_proses": "Status proses", "pola": "Label definitif",
        "topik": "Distribusi topik", "feedback": "Feedback terkait",
    }
    category_names = {
        "total": "Total", "dinilai": "Dinilai", "ambigu": "Ambigu", "ditolak": "Ditolak",
        "di_luar_domain": "Di luar domain", "gagal": "Gagal diproses", "lainnya": "Lainnya",
        "BERPOLA HOAKS": "Berpola hoaks", "TIDAK BERPOLA HOAKS": "Tidak berpola hoaks",
        "PENDING": "Menunggu tinjauan", "REVIEWED": "Sudah ditinjau", "DISMISSED": "Ditolak",
        "RETRAINED": "Kandidat korpus", "LAINNYA": "Lainnya",
    }

    def local_date(value: str) -> str:
        return datetime.fromisoformat(value).strftime("%d/%m/%Y %H:%M:%S WIB")

    def page_number(canvas, document):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor("#52615E"))
        canvas.drawRightString(A4[0] - 36, 20, f"Halaman {document.page}")
        canvas.restoreState()

    start = metadata["mulai_wib"]
    report_metadata = (
        ("Periode", period_names[metadata["periode"]]),
        ("Mulai", local_date(start) if metadata["periode"] != "all" else start),
        ("Hingga", local_date(metadata["hingga_wib"])),
        ("Cakupan deteksi", metadata["cakupan"]),
        ("Cakupan feedback", metadata["cakupan_feedback"]),
    )
    story = [Paragraph("VERIDIX - Rekap Operasional", styles["Title"])]
    story.extend(Paragraph(f"<b>{label}</b> {escape(value)}", cell_style) for label, value in report_metadata)
    story.append(Spacer(1, 12))

    table_rows = [[Paragraph(column.capitalize(), header_style) for column in COLUMNS]]
    for section, category, topic, amount in rows:
        if section != "metadata":
            table_rows.append([
                Paragraph(section_names[section], cell_style),
                Paragraph(category_names[category], cell_style),
                Paragraph(escape(topic), cell_style),
                Paragraph(str(amount), cell_style),
            ])

    table = LongTable(table_rows, colWidths=(91, 115, 242, 51), repeatRows=1, splitInRow=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0B2520")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F1F5F4")]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    doc = SimpleDocTemplate(
        buffer, pagesize=A4, title="VERIDIX - Rekap Operasional",
        rightMargin=36, leftMargin=36, topMargin=36, bottomMargin=36,
    )
    story.append(table)
    doc.build(story, onFirstPage=page_number, onLaterPages=page_number)
    return buffer.getvalue()
