"""Ekspor agregat melalui API admin dan SQLite memori."""

import csv
import io
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from tests import test_auth_roles as auth_fixture
from src.api.routes import admin_routes
from src.database.models import PredictionLog, UserFeedback


PATH = "/api/v1/admin/reports/export"
NOW = datetime(2026, 12, 4, 3, tzinfo=timezone.utc)
START_TODAY = datetime(2026, 12, 3, 17, tzinfo=timezone.utc)
PRIVATE_SAMPLE = "Naskah privat untuk fixture ekspor"


class AdminReportExportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        auth_fixture.TestLoginRoles.setUpClass()

    def setUp(self):
        self.memory = auth_fixture.TestLoginRoles("runTest")
        self.memory.setUp()
        self.addCleanup(self.memory.tearDown)
        self.client = self.memory.client
        self.admin = self.memory.login("ADMIN")

    def log(self, created_at, process_status="dinilai", label="BERPOLA HOAKS", topic="Pemilu", review=None):
        with self.memory.session_factory() as db:
            owner = self.memory.ids["USER"]
            prediction = PredictionLog(
                user_id=owner, input_text=PRIVATE_SAMPLE, political_topic=topic,
                process_status=process_status, pattern_label=label, latency_seconds=0.2,
                created_at=created_at,
            )
            db.add(prediction)
            db.flush()
            if review is not None:
                db.add(UserFeedback(
                    detection_id=prediction.id, user_id=owner, is_agreed=False,
                    review_status=review, created_at=NOW,
                ))
            db.commit()

    def export(self, period="today", output_format="csv", headers=None):
        with patch.object(admin_routes, "datetime", wraps=datetime) as clock:
            clock.now.return_value = NOW
            return self.client.get(PATH, headers=self.admin if headers is None else headers,
                                   params={"period": period, "format": output_format})

    def csv_rows(self, period="today"):
        response = self.export(period)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["Content-Type"].startswith("text/csv"))
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        self.assertRegex(response.headers["Content-Disposition"], r'^attachment; filename="veridix-laporan-[a-z0-9-]+\.csv"$')
        self.assertTrue(response.content.startswith(b"\xef\xbb\xbf"))
        text = response.content.decode("utf-8-sig")
        self.assertNotIn(PRIVATE_SAMPLE, text)
        self.assertNotIn("user@example.com", text)
        reader = csv.DictReader(io.StringIO(text))
        self.assertEqual(reader.fieldnames, ["bagian", "kategori", "topik", "jumlah"])
        return {(row["bagian"], row["kategori"], row["topik"]): row["jumlah"] for row in reader}

    def test_wib_period_filter_joins_feedback_to_in_scope_detection(self):
        self.log(START_TODAY - timedelta(seconds=1), review="PENDING")
        self.log(START_TODAY, "DINILAI", "HOAX", review="REVIEWED")
        self.log(NOW, label="FAKTA", review="RETRAINED")
        self.log(NOW, "ambigu", "HOAKS")
        self.log(NOW, "ditolak", "BERPOLA HOAKS")
        self.log(NOW + timedelta(seconds=1), review="DISMISSED")

        rows = self.csv_rows()
        self.assertEqual(rows["deteksi", "total", ""], "4")
        self.assertEqual(rows["status_proses", "dinilai", ""], "2")
        self.assertEqual(rows["status_proses", "ambigu", ""], "1")
        self.assertEqual(rows["status_proses", "ditolak", ""], "1")
        self.assertEqual(rows["pola", "BERPOLA HOAKS", ""], "1")
        self.assertEqual(rows["pola", "TIDAK BERPOLA HOAKS", ""], "1")
        self.assertEqual(rows["topik", "total", "Pemilu"], "4")
        self.assertEqual(rows["topik", "BERPOLA HOAKS", "Pemilu"], "1")
        self.assertEqual(rows["feedback", "total", ""], "2")
        self.assertEqual(rows["feedback", "PENDING", ""], "0")
        self.assertEqual(rows["feedback", "REVIEWED", ""], "1")
        self.assertEqual(rows["feedback", "RETRAINED", ""], "1")
        self.assertEqual(self.csv_rows("7days")["deteksi", "total", ""], "5")

    def test_periods_count_wib_calendar_days_and_all_excludes_future(self):
        self.log(START_TODAY - timedelta(days=30))
        self.log(START_TODAY - timedelta(days=29))
        self.log(START_TODAY - timedelta(days=6))
        self.log(NOW + timedelta(seconds=1))
        for period, total in (("today", "0"), ("7days", "1"), ("30days", "2"), ("all", "3")):
            with self.subTest(period=period):
                self.assertEqual(self.csv_rows(period)["deteksi", "total", ""], total)

    def test_empty_period_has_real_zeros_and_downloadable_pdf(self):
        rows = self.csv_rows()
        self.assertEqual(rows["deteksi", "total", ""], "0")
        self.assertEqual(rows["feedback", "total", ""], "0")
        self.assertFalse(any(section == "topik" for section, _, _ in rows))
        self.assert_pdf(self.export(output_format="pdf"))

    def assert_pdf(self, response):
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Content-Type"], "application/pdf")
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        self.assertRegex(response.headers["Content-Disposition"], r'^attachment; filename="veridix-laporan-[a-z0-9-]+\.pdf"$')
        self.assertTrue(response.content.startswith(b"%PDF-"))
        self.assertTrue(response.content.rstrip().endswith(b"%%EOF"))

    def test_report_handles_spreadsheet_formula_prefixes_and_pdf_markup_in_topic(self):
        topic = "=Topik <b>uji</b> & lanjutan"
        self.log(NOW, topic=topic)
        self.assertEqual(self.csv_rows()["topik", "total", "'" + topic], "1")
        self.assert_pdf(self.export(output_format="pdf"))

    def test_only_admin_can_download_and_unknown_parameters_are_rejected(self):
        self.assertEqual(self.export(headers={}).status_code, 401)
        self.assertEqual(self.export(headers=self.memory.login("USER")).status_code, 403)
        self.assertEqual(self.export(period="month").status_code, 422)
        self.assertEqual(self.export(output_format="xlsx").status_code, 422)
