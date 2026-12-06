"""Integritas pelaporan API; hanya SQLite memori dan galat database tiruan."""

import unittest
from contextlib import contextmanager
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

import numpy as np
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.exc import OperationalError

from tests import test_auth_roles as auth_fixture
from src.api.routes import admin_routes, user_routes
from src.database.models import AdminSetting, PredictionLog, ThresholdHistory, User, UserFeedback
from src.ml import document_analysis, inference, model_policy


class TestReportingIntegrity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        auth_fixture.TestLoginRoles.setUpClass()

    def setUp(self):
        # Komposisi fixture menghindari menjalankan ulang seluruh kelas tes autentikasi.
        self.memory = auth_fixture.TestLoginRoles(methodName="runTest")
        self.memory.setUp()
        self.client = self.memory.client

    def tearDown(self):
        self.memory.tearDown()

    def add_prediction(self, label, status="dinilai", ratio=None, owner="USER", text=None, created_at=None, latency=0.125):
        with self.memory.session_factory() as db:
            row = PredictionLog(
                user_id=self.memory.ids[owner],
                input_text=text or str(uuid4()),
                input_type="TEXT",
                process_status=status,
                pattern_label=label,
                agreement_ratio=ratio,
                latency_seconds=latency,
                created_at=created_at,
            )
            db.add(row)
            db.commit()
            return row.id

    def add_legacy_threshold(self):
        with self.memory.session_factory() as db:
            db.add(AdminSetting(setting_key="classification_threshold", setting_value="0.83"))
            db.add(ThresholdHistory(
                old_threshold=0.5,
                new_threshold=0.83,
                reason="Pengaturan lama untuk tes",
                modified_by=self.memory.ids["ADMIN"],
            ))
            db.commit()

    def threshold_snapshot(self):
        with self.memory.session_factory() as db:
            setting = db.query(AdminSetting).filter_by(setting_key="classification_threshold").one()
            return setting.setting_value, db.query(ThresholdHistory).count()

    @contextmanager
    def record_sql(self):
        statements = []

        def collect(_conn, _cursor, statement, _parameters, _context, _executemany):
            statements.append(statement)

        event.listen(self.memory.engine, "before_cursor_execute", collect)
        try:
            yield statements
        finally:
            event.remove(self.memory.engine, "before_cursor_execute", collect)

    def assert_only_auth_reads(self, statements):
        self.assertTrue(statements)
        for statement in statements:
            self.assertTrue(statement.lstrip().upper().startswith("SELECT"))
            self.assertNotIn("admin_settings", statement.lower())
            self.assertNotIn("threshold_history", statement.lower())

    def test_stats_count_ambiguity_for_old_and_new_status_case(self):
        for status in ("ambigu", "AMBIGU", "AmBiGu"):
            self.add_prediction("PERLU VERIFIKASI (SEED TIDAK SEPAKAT)", status=status)
        self.add_prediction("BERPOLA HOAKS")
        self.add_prediction("HOAKS")
        self.add_prediction("TIDAK BERPOLA HOAKS")
        self.add_prediction(None, status="ditolak")

        response = self.client.get("/api/v1/admin/stats", headers=self.memory.login("ADMIN"))
        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["total_detections"], 7)
        self.assertEqual(data["total_ambiguous"], 3)
        self.assertEqual(data["total_hoaxes"], 2)
        self.assertEqual(data["total_facts"], 1)
        self.assertEqual(data["active_threshold"], 0.5)
        self.assertIs(data["threshold_editable"], False)

    def test_dashboard_metrics_match_logged_data_and_active_user_accounts(self):
        before_today = datetime.fromisoformat("2026-12-05T16:59:59+00:00")
        start_today = datetime.fromisoformat("2026-12-05T17:00:00+00:00")
        now = datetime.fromisoformat("2026-12-06T01:00:00+00:00")
        future = datetime.fromisoformat("2026-12-06T01:00:01+00:00")
        saved_id = self.add_prediction(" hoax ", status=" DINILAI ", created_at=before_today, latency=2)
        self.add_prediction("BERPOLA HOAKS", created_at=start_today, latency=0.4)
        reviewed_id = self.add_prediction("FAKTA", created_at=now, latency=0)
        self.add_prediction("HOAX", status="ditolak", created_at=now, latency=30)
        self.add_prediction("HOAX", status="ambigu", created_at=now, latency=0.8)
        self.add_prediction("HOAX", created_at=future, latency=40)
        with self.memory.session_factory() as db:
            owner = self.memory.ids["USER"]
            db.add_all([
                User(email="aktif@example.com", full_name="Aktif", role="USER", is_active=True),
                User(email="nonaktif@example.com", full_name="Nonaktif", role="USER", is_active=False),
                UserFeedback(detection_id=saved_id, user_id=owner, is_agreed=False, review_status="PENDING"),
                UserFeedback(detection_id=reviewed_id, user_id=owner, is_agreed=True, review_status="REVIEWED"),
            ])
            db.commit()

        with patch.object(admin_routes, "datetime", wraps=datetime) as clock:
            clock.now.return_value = now
            response = self.client.get("/api/v1/admin/stats", headers=self.memory.login("ADMIN"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        data = response.json()["data"]
        self.assertEqual(data["total_detections"], 5)
        self.assertEqual(data["total_detections_today"], 4)
        self.assertEqual(data["total_hoaxes"], 2)
        self.assertEqual(data["total_facts"], 1)
        self.assertEqual(data["hoax_percentage"], 40.0)
        self.assertEqual(data["average_latency_seconds"], 0.8)
        self.assertEqual(data["active_users_count"], 2)
        self.assertEqual(data["feedbacks"], {"total": 2, "pending_review": 1})
        self.assertEqual(data["detection_trends"]["minggu"][-1], {
            "start_date": "2026-12-06", "end_date": "2026-12-06", "non_hoax": 1, "hoax": 1,
        })
        self.assertEqual(data["detection_trends"]["minggu"][-2]["hoax"], 1)

    def test_dashboard_distinguishes_measured_zero_from_unavailable_ratio_and_latency(self):
        with self.memory.session_factory() as db:
            db.get(User, self.memory.ids["USER"]).is_active = False
            db.commit()
        headers = self.memory.login("ADMIN")
        response = self.client.get("/api/v1/admin/stats", headers=headers)
        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["total_detections"], 0)
        self.assertEqual(data["total_detections_today"], 0)
        self.assertEqual(data["active_users_count"], 0)
        self.assertEqual(data["feedbacks"], {"total": 0, "pending_review": 0})
        self.assertIsNone(data["hoax_percentage"])
        self.assertIsNone(data["average_latency_seconds"])
        self.assertTrue(all(point["hoax"] == 0 for point in data["detection_trends"]["minggu"]))

        self.add_prediction("FAKTA", latency=0.0)
        response = self.client.get("/api/v1/admin/stats", headers=headers)
        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["total_detections"], 1)
        self.assertEqual(data["hoax_percentage"], 0.0)
        self.assertEqual(data["average_latency_seconds"], 0.0)

    def test_detection_trends_group_definitive_logs_in_wib(self):
        for label, status, stamp in (
            ("FACT", "DINILAI", "2026-01-09T08:00:00+00:00"),
            ("HOAKS", "dinilai", "2026-02-28T16:59:59+00:00"),
            ("TIDAK BERPOLA HOAKS", "dinilai", "2026-02-28T17:00:00+00:00"),
            ("BERPOLA HOAKS", "dinilai", "2026-03-01T17:00:00+00:00"),
            ("FAKTA", "ambigu", "2026-03-01T17:00:00+00:00"),
            ("HOAX", "ditolak", "2026-03-01T17:00:00+00:00"),
            ("HOAKS", "di_luar_domain", "2026-03-01T17:00:00+00:00"),
            ("HOAKS", "dinilai", "2026-03-02T06:00:00+00:00"),
        ):
            self.add_prediction(label, status=status, created_at=datetime.fromisoformat(stamp))

        headers = self.memory.login("ADMIN")
        with patch.object(admin_routes, "datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime(2026, 3, 2, 5, tzinfo=timezone.utc)
            response = self.client.get("/api/v1/admin/stats", headers=headers)
        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]["detection_trends"]

        def point(start_date, end_date, non_hoax, hoax):
            return dict(start_date=start_date, end_date=end_date, non_hoax=non_hoax, hoax=hoax)

        self.assertEqual(data["minggu"], [
            *[point(f"2026-02-{day}", f"2026-02-{day}", 0, 0) for day in range(24, 28)],
            point("2026-02-28", "2026-02-28", 0, 1),
            point("2026-03-01", "2026-03-01", 1, 0),
            point("2026-03-02", "2026-03-02", 0, 1),
        ])
        self.assertEqual(data["bulan"], [
            point("2026-03-01", "2026-03-01", 1, 0),
            point("2026-03-02", "2026-03-02", 0, 1),
        ])
        self.assertEqual(data["tahun"], [
            point("2026-01-01", "2026-01-31", 1, 0),
            point("2026-02-01", "2026-02-28", 0, 1),
            point("2026-03-01", "2026-03-02", 1, 1),
        ])

    def test_threshold_get_reports_frozen_value_without_reading_legacy_setting(self):
        self.add_legacy_threshold()
        headers = self.memory.login("ADMIN")
        before = self.threshold_snapshot()
        with self.record_sql() as statements:
            response = self.client.get("/api/v1/admin/threshold", headers=headers)
        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]
        self.assertEqual(data["threshold"], 0.5)
        self.assertEqual(data["comparison"], ">=")
        self.assertEqual(data["seeds"], [42, 123, 999])
        self.assertEqual(data["model_name"], "indobenchmark/indobert-base-p1")
        self.assertEqual(data["model_label"], "IndoBERT Cross-Entropy")
        self.assertIs(data["editable"], False)
        self.assertIsNone(data["updated_at"])
        self.assert_only_auth_reads(statements)
        self.assertEqual(self.threshold_snapshot(), before)

    def test_threshold_and_voting_match_claims_and_document_segments(self):
        headers = self.memory.login("ADMIN")
        text = (
            "Presiden Joko Widodo bersama jajaran menteri dan anggota DPR menggelar rapat "
            "evaluasi anggaran bantuan sosial pangan nasional di Jakarta."
        )
        block = {"text": text, "start_char": 0, "pages": []}
        scores = np.array([[0.5, np.nextafter(0.5, 0.0), 0.8]])
        backend = Mock(seeds=[42, 123, 999])
        backend.seed_probs_each.return_value = scores
        backend.seed_probs_each_untruncated.return_value = scores
        backend.count_tokens.side_effect = lambda value: len(value.split()) + 2

        non_hoax = ("dinilai", "TIDAK BERPOLA HOAKS")
        hoax = ("dinilai", "BERPOLA HOAKS")
        ambiguous = ("ambigu", "PERLU VERIFIKASI (SEED TIDAK SEPAKAT)")
        unanimous = [non_hoax, ambiguous, ambiguous, hoax]
        majority = [non_hoax, non_hoax, hoax, hoax]
        for rule, threshold, votes, decisions, expected_outcomes in (
            ("unanimous", 0.5, 2, {42: 1, 123: 0, 999: 1}, unanimous),
            ("majority", 0.5, 2, {42: 1, 123: 0, 999: 1}, majority),
            ("majority", 0.6, 1, {42: 0, 123: 0, 999: 1}, majority),
        ):
            with (
                self.subTest(rule=rule, threshold=threshold),
                patch.object(model_policy, "DECISION_RULE", rule),
                patch.object(model_policy, "SEED_HOAX_THRESHOLD", threshold),
                patch.object(inference, "_PRED", None),
                patch.object(inference, "BackendIndoBERT", return_value=backend) as load_backend,
            ):
                response = self.client.get("/api/v1/admin/threshold", headers=headers)
                self.assertEqual(response.status_code, 200)
                data = response.json()["data"]
                load_backend.assert_not_called()
                self.assertEqual(data["threshold"], threshold)
                self.assertEqual(data["decision_rule"], rule)
                self.assertEqual(data["outcomes"], [
                    {"hoax_votes": count, "status": result[0], "label": result[1]}
                    for count, result in enumerate(expected_outcomes)
                ])

                stats = self.client.get("/api/v1/admin/stats", headers=headers)
                self.assertEqual(stats.status_code, 200)
                self.assertEqual(stats.json()["data"]["active_threshold"], threshold)

                predictor = inference.get_predictor()
                claim = predictor.nilai(text)
                segment, = document_analysis.analyze_document([block], predictor)
                self.assertTrue(claim["success"])
                self.assertEqual(claim["seed_decisions"], decisions)
                for result in (claim, segment):
                    self.assertEqual(result["votes_hoax"], f"{votes}/3")
                    self.assertEqual((result["status"], result["label"]), expected_outcomes[votes])

    def test_threshold_get_rejects_unsupported_voting_configuration(self):
        headers = self.memory.login("ADMIN")
        with patch.object(model_policy, "DECISION_RULE", "unknown"):
            response = self.client.get("/api/v1/admin/threshold", headers=headers)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("data", response.json())

    def test_threshold_put_rejects_change_without_writes_or_audit_rows(self):
        self.add_legacy_threshold()
        headers = self.memory.login("ADMIN")
        before = self.threshold_snapshot()
        with self.record_sql() as statements:
            response = self.client.put(
                "/api/v1/admin/threshold", headers=headers,
                json={"new_threshold": 0.7, "reason": "Tidak boleh disimpan"},
            )
        self.assertEqual(response.status_code, 501)
        self.assertIn("dinonaktifkan", response.json()["detail"])
        self.assert_only_auth_reads(statements)
        self.assertEqual(self.threshold_snapshot(), before)

    def test_threshold_endpoints_remain_admin_only(self):
        headers = self.memory.login("USER")
        for supplied_headers, expected in ((headers, 403), ({}, 401)):
            with self.subTest(expected=expected):
                self.assertEqual(self.client.get(
                    "/api/v1/admin/threshold", headers=supplied_headers
                ).status_code, expected)
                self.assertEqual(self.client.put(
                    "/api/v1/admin/threshold", headers=supplied_headers,
                    json={"new_threshold": 0.7},
                ).status_code, expected)

    def test_history_preserves_unknown_zero_and_known_ratios(self):
        self.add_prediction("BERPOLA HOAKS", ratio=None, text="unknown")
        self.add_prediction("TIDAK BERPOLA HOAKS", ratio=0.0, text="actual-zero")
        self.add_prediction("BERPOLA HOAKS", ratio=0.67, text="known")
        self.add_prediction("BERPOLA HOAKS", ratio=0.9, owner="ADMIN", text="another-user")

        response = self.client.get("/api/v1/users/history", headers=self.memory.login("USER"))
        self.assertEqual(response.status_code, 200)
        # 1. Tampung data list respons secara utuh
        data = response.json()["data"]
        # 2. Periksa anti-duplikasi: wajib tepat 3 item (sesuai data user) dan ID harus unik semua
        self.assertEqual(len(data), 3)
        self.assertEqual(len({item["id"] for item in data}), len(data))
        # 3. Baru bentuk dictionary untuk memverifikasi nilai per baris
        rows = {row["input_text"]: row for row in data}
        self.assertEqual(set(rows), {"unknown", "actual-zero", "known"})
        for field in ("agreement_ratio", "confidence_score"):
            self.assertIsNone(rows["unknown"][field])
            self.assertEqual(rows["actual-zero"][field], 0.0)
            self.assertEqual(rows["known"][field], 0.67)

    def test_history_empty_success_only_when_query_really_succeeds(self):
        response = self.client.get("/api/v1/users/history", headers=self.memory.login("USER"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "success", "data": []})


class TestHistoryFailureReporting(unittest.TestCase):
    def test_runtime_failure_is_http_error_and_does_not_expose_private_details(self):
        private_marker = "private-query-parameter-marker"
        db = Mock()
        db.query.side_effect = RuntimeError(private_marker)
        app = FastAPI()
        app.include_router(user_routes.router, prefix="/api/v1")

        def broken_db():
            return db

        app.dependency_overrides[user_routes.get_db] = broken_db
        app.dependency_overrides[user_routes.get_current_user] = lambda: SimpleNamespace(id=uuid4())
        with TestClient(app) as client, self.assertLogs(user_routes.logger, level="ERROR") as logs:
            response = client.get("/api/v1/users/history")

        self.assertEqual(response.status_code, 500)
        self.assertNotIn(private_marker, response.text)
        self.assertNotIn(private_marker, "\n".join(logs.output))
        self.assertNotIn("data", response.json())
        db.rollback.assert_called_once_with()

    def test_sql_failure_reaches_global_handler_instead_of_false_empty_success(self):
        db = Mock()
        failure = OperationalError("SELECT private_marker", {}, RuntimeError("test DB unavailable"))
        db.query.side_effect = failure

        with self.assertRaises(OperationalError) as raised:
            user_routes.get_user_history(db=db, current_user=SimpleNamespace(id=uuid4()))
        self.assertIs(raised.exception, failure)


if __name__ == "__main__":
    unittest.main()
