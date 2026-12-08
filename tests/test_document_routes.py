"""Kontrak HTTP naskah dengan model tiruan dan autentikasi terisolasi."""

import os
import unittest
from datetime import timedelta
from threading import Event
from time import monotonic, sleep
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

with patch.dict(os.environ, {
    "DATABASE_URL": "sqlite://",
    "JWT_SECRET_KEY": "local-document-test-secret-at-least-32-characters",
}):
    from src.api.routes import detection_routes
    from src.core.auth_deps import get_current_user
    from src.database.session import get_db

from src.ml.inference import Penilai
from src.core.detection_jobs import DetectionJobs
from tests.test_document_analysis import StubBackend


DOCUMENT_PATH = "/api/v1/detect/document"
EXPLAIN_PATH = f"{DOCUMENT_PATH}/explain"
POLITICAL_TEXT = (
    "DPR dan pemerintah membahas anggaran bantuan sosial di rapat terbuka bersama warga "
    "untuk menjelaskan manfaat program dan jadwal penyaluran."
)


class DocumentRouteTests(unittest.TestCase):
    def setUp(self):
        self.backend = StubBackend()
        self.predictor = Penilai(self.backend, decision_rule="unanimous")
        model = patch("src.ml.inference.get_predictor", return_value=self.predictor)
        model.start()
        self.addCleanup(model.stop)
        model_identity = patch.object(self.predictor, "document_model_identity", return_value="fixture-model")
        self.model_identity = model_identity.start()
        self.addCleanup(model_identity.stop)

        self.user = SimpleNamespace(id=uuid4(), token_version=0)
        self.app = FastAPI()
        self.app.include_router(detection_routes.router, prefix="/api/v1")
        self.app.dependency_overrides[get_current_user] = lambda: self.user

        def unexpected_db():
            raise AssertionError("Analisis naskah sesi tidak boleh mengakses penyimpanan.")

        self.app.dependency_overrides[get_db] = unexpected_db
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)

    def wait_for_job(self, job_id):
        deadline = monotonic() + 5
        while monotonic() < deadline:
            response = self.client.get(f"/api/v1/detect/jobs/{job_id}")
            self.assertEqual(response.status_code, 200)
            result = response.json()
            if result["status"] in ("completed", "failed"):
                return result
            sleep(0.01)
        self.fail("Pekerjaan fixture belum selesai.")

    def test_background_document_returns_receipt_bounds_queue_and_checks_session(self):
        jobs = DetectionJobs()
        self.addCleanup(jobs._executor.shutdown)
        model_started = Event()
        release = Event()
        analyze = detection_routes._analyze_document_blocks

        def gated_analysis(blocks):
            model_started.set()
            if not release.wait(5):
                raise TimeoutError("Fixture umpan balik model belum dilepas.")
            return analyze(blocks)

        with patch.object(detection_routes, "_detection_jobs", jobs), \
                patch.object(detection_routes, "_analyze_document_blocks", side_effect=gated_analysis) as compute:
            try:
                payload = {"text": POLITICAL_TEXT}
                accepted = self.client.post(f"{DOCUMENT_PATH}?background=true", json=payload)
                self.assertEqual(accepted.status_code, 202)
                self.assertEqual(accepted.headers["cache-control"], "no-store")
                self.assertTrue(model_started.wait(2))
                job_id = accepted.json()["job_id"]
                repeated = self.client.post(f"{DOCUMENT_PATH}?background=true", json=payload)
                self.assertEqual(repeated.json(), accepted.json())
                poll = f"/api/v1/detect/jobs/{job_id}"
                self.assertEqual(self.client.get(poll).json()["status"], "processing")
                with patch.object(self.user, "token_version", 1):
                    self.assertEqual(self.client.get(poll).status_code, 404)
                other = self.client.post(f"{DOCUMENT_PATH}?background=true", json={"text": POLITICAL_TEXT + " DPR menyimak."})
                self.assertEqual(other.status_code, 202)
                other_id = other.json()["job_id"]
                self.assertEqual(self.client.get(f"/api/v1/detect/jobs/{other_id}").json()["status"], "queued")
                overloaded = self.client.post(f"{DOCUMENT_PATH}?background=true", json={"text": POLITICAL_TEXT + " DPR hadir."})
                self.assertEqual(overloaded.status_code, 503)
                compute.assert_called_once()
            finally:
                release.set()
            done = self.wait_for_job(job_id)
            self.assertEqual(done["status"], "completed")
            self.assertEqual(done["result"]["status"], "lengkap")
            self.assertEqual(self.wait_for_job(other_id)["status"], "completed")
            self.assertEqual(compute.call_count, 2)

    def test_background_lime_exposes_failure_then_reuses_success_for_same_segment(self):
        jobs = DetectionJobs()
        self.addCleanup(jobs._executor.shutdown)
        document = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT}).json()
        segment = document["segments"][0]
        payload = {"text": segment["text"], "explanation_token": segment["explanation_token"]}
        expected = {
            "explanation_available": True, "teks_dijelaskan": segment["text"],
            "tokens": [{"word": "DPR", "weight": -0.125}],
        }
        with patch.object(detection_routes, "_detection_jobs", jobs), \
                patch.object(self.predictor, "explain_document_segment", side_effect=[{}, expected]) as compute:
            first = self.client.post(f"{EXPLAIN_PATH}?background=true", json=payload)
            self.assertEqual(first.status_code, 202)
            failed = self.wait_for_job(first.json()["job_id"])
            self.assertEqual(failed["status"], "failed")
            self.assertEqual(failed["error_status"], 502)
            self.assertIsNone(failed["result"])

            retry = self.client.post(f"{EXPLAIN_PATH}?background=true", json=payload)
            self.assertEqual(retry.status_code, 202)
            self.assertNotEqual(retry.json(), first.json())
            done = self.wait_for_job(retry.json()["job_id"])
            self.assertEqual(done["status"], "completed")
            self.assertEqual(done["result"]["explanation"], expected)
            self.assertEqual(self.client.post(f"{EXPLAIN_PATH}?background=true", json=payload).json(), retry.json())
            self.assertEqual(compute.call_count, 2)

    def test_requires_access_token(self):
        del self.app.dependency_overrides[get_current_user]
        response = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT})
        self.assertEqual(response.status_code, 401)

    def test_500_words_and_final_clarification_are_scored(self):
        words = POLITICAL_TEXT.split()
        ending = "Klarifikasi: DPR tidak pernah mengumumkan keputusan itu kepada warga.".split()
        text = " ".join((words * 30)[:500 - len(ending)] + ending)
        response = self.client.post(DOCUMENT_PATH, json={"text": text})
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual((data["status"], data["total_words"], data["analyzed_words"]), ("lengkap", 500, 500))
        self.assertTrue(data["sub_topik"])
        self.assertGreaterEqual(data["latency_seconds"], 0.0)
        self.assertEqual([word for s in data["segments"] for word in s["text"].split()], text.split())
        self.assertTrue(all(len(s["text"].split()) <= 60 and s["token_count"] <= 128 for s in data["segments"]))
        self.assertTrue(self.backend.received[-1].endswith("tidak pernah mengumumkan keputusan itu kepada warga."))

    def test_result_keeps_gap_when_page_three_is_missing(self):
        texts = ["🙂 " + POLITICAL_TEXT, POLITICAL_TEXT, None, "  " + POLITICAL_TEXT]
        response = self.client.post(DOCUMENT_PATH, json={
            "pages": [{"page_number": number, "text": text} for number, text in enumerate(texts, 1)],
        })
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual((data["status"], data["missing_pages"]), ("parsial", [3]))
        self.assertEqual(data["total_words"], data["analyzed_words"])
        segments = data["segments"]
        self.assertEqual(sorted({p for s in segments for p in s["page_numbers"]}), [1, 2, 4])
        last = segments[-1]
        self.assertEqual(last["page_numbers"], [4])
        self.assertEqual(last["start_char"], len(texts[0]) + len(texts[1]) + 6)

    def test_photos_all_present(self):
        response = self.client.post(DOCUMENT_PATH, json={
            "pages": [{"page_number": number, "text": POLITICAL_TEXT} for number in range(1, 5)],
        })
        self.assertEqual(response.status_code, 200, response.text)
        data = response.json()
        self.assertEqual((data["status"], data["missing_pages"]), ("lengkap", []))
        self.assertEqual(data["analyzed_words"], 4 * len(POLITICAL_TEXT.split()))
        self.assertEqual(sorted({p for s in data["segments"] for p in s["page_numbers"]}), [1, 2, 3, 4])

    def test_rejection_and_request_limits(self):
        cases = [
            ({"text": POLITICAL_TEXT, "pages": [{"page_number": 1, "text": POLITICAL_TEXT}]}, 422),
            ({"pages": [{"page_number": 2, "text": POLITICAL_TEXT}]}, 422),
            ({"pages": [{"page_number": 1, "text": " "}]}, 422),
            ({"pages": [{"page_number": number, "text": POLITICAL_TEXT} for number in range(1, 6)]}, 422),
            ({"text": POLITICAL_TEXT * 1000}, 413),
        ]
        for payload, status in cases:
            with self.subTest(status=status, fields=list(payload)):
                self.assertEqual(self.client.post(DOCUMENT_PATH, json=payload).status_code, status)

        out_of_scope = self.client.post(DOCUMENT_PATH, json={
            "text": "Saya menanam pohon di kebun dan menyiram tanaman itu setiap pagi dengan air hujan.",
        })
        self.assertEqual(out_of_scope.status_code, 200)
        self.assertEqual(out_of_scope.json()["status"], "ditolak")
        self.assertEqual(out_of_scope.json()["segments"], [])
        self.assertEqual(self.backend.received, [])

    def test_broken_span_cannot_appear_as_complete(self):
        with patch.object(detection_routes, "_analyze_document_blocks", return_value=([], "fixture-model")):
            response = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT})
            self.assertEqual(response.status_code, 500)

        response = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT})
        self.assertEqual(response.json()["status"], "lengkap")

    def test_failed_model_has_no_label_and_busy_returns_503(self):
        with detection_routes._document_lock:
            busy = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT})
        self.assertEqual(busy.status_code, 503)

        with patch.object(self.backend, "seed_probs_each_untruncated", side_effect=RuntimeError):
            response = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual((data["status"], data["analyzed_words"]), ("gagal", 0))
        self.assertTrue(all(
            s["label"] is None and s["votes_hoax"] is None and s["explanation_token"] is None
            for s in data["segments"]
        ))

    def _explanation_payload(self, source=POLITICAL_TEXT):
        response = self.client.post(DOCUMENT_PATH, json={"text": source})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers.get("Cache-Control"), "no-store")
        return response.json()["segments"][-1]

    def test_explanation_receives_exact_segment_and_its_token_count(self):
        clarification = "Klarifikasi: DPR tidak pernah menetapkan ketentuan itu."
        segment = self._explanation_payload(POLITICAL_TEXT + "\n\n" + clarification)
        self.assertEqual(segment["text"], clarification)
        actual_explanation = {
            "explanation_available": True,
            "teks_dijelaskan": clarification,
            "tokens": [{"word": "Klarifikasi", "weight": 0.125, "influence": "KE_HOAKS"}],
            "num_samples": 200,
        }
        with (
            patch.object(self.predictor, "explain_document_segment", return_value=actual_explanation) as explain,
            patch.object(detection_routes, "perf_counter", side_effect=[10.0, 12.5]),
            self.assertLogs(detection_routes.logger, level="INFO") as logs,
        ):
            response = self.client.post(EXPLAIN_PATH, json={
                "explanation_token": segment["explanation_token"], "text": segment["text"],
            })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers.get("Cache-Control"), "no-store")
        self.assertEqual(response.json()["explanation"], actual_explanation)
        explain.assert_called_once_with(clarification, segment["token_count"])
        start, finish = [record.getMessage() for record in logs.records]
        self.assertRegex(start, r"^LIME naskah mulai id=[0-9a-f]{32}$")
        request_id = start.split("id=", 1)[1]
        self.assertEqual(finish, f"LIME naskah selesai id={request_id} status_route=200 durasi_detik=2.500")

    def test_explanation_rejects_text_changes_and_cross_account_or_session_use(self):
        segment = self._explanation_payload()
        payload = {"explanation_token": segment["explanation_token"], "text": segment["text"]}
        with patch.object(self.predictor, "explain_document_segment") as explain:
            changed_text = self.client.post(EXPLAIN_PATH, json={**payload, "text": segment["text"] + " "})
            self.assertEqual(changed_text.status_code, 404)
            invalid = self.client.post(EXPLAIN_PATH, json={**payload, "explanation_token": "invalid"})
            self.assertEqual(invalid.status_code, 404)
            with patch.object(self.user, "id", uuid4()):
                other_owner = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(other_owner.status_code, 404)
            with patch.object(self.user, "token_version", 1):
                other_session = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(other_session.status_code, 404)
            del self.app.dependency_overrides[get_current_user]
            anonymous = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(anonymous.status_code, 401)
            self.app.dependency_overrides[get_db] = lambda: object()
            anonymous_auth = self.client.post(DOCUMENT_PATH, json={"text": POLITICAL_TEXT}, headers={
                "Authorization": f"Bearer {segment['explanation_token']}",
            })
            self.assertEqual(anonymous_auth.status_code, 401)
        explain.assert_not_called()

    def test_expired_changed_or_unverified_model_cannot_be_explained(self):
        with patch.object(detection_routes, "_DOCUMENT_EXPLANATION_TTL", timedelta(seconds=-10)):
            segment = self._explanation_payload()
        with patch.object(self.predictor, "explain_document_segment") as explain:
            payload = {
                "explanation_token": segment["explanation_token"], "text": segment["text"],
            }
            with patch.object(self.user, "id", uuid4()):
                other_owner = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(other_owner.status_code, 404)
            expired = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(expired.status_code, 409)
            fresh = self._explanation_payload()
            self.model_identity.return_value = "fixture-model-new"
            changed_model = self.client.post(EXPLAIN_PATH, json={
                "explanation_token": fresh["explanation_token"], "text": fresh["text"],
            })
            self.assertEqual(changed_model.status_code, 409)
            self.model_identity.return_value = None
            unavailable = self._explanation_payload()
            self.assertIsNone(unavailable["explanation_token"])
        explain.assert_not_called()

    def test_busy_and_invalid_explanation_are_visible_without_replacing_verdict(self):
        segment = self._explanation_payload()
        payload = {"explanation_token": segment["explanation_token"], "text": segment["text"]}
        with patch.object(self.predictor, "explain_document_segment", return_value={
            "explanation_available": True, "teks_dijelaskan": "Segmen lain."
        }) as explain:
            with detection_routes._lime_lock, self.assertLogs(detection_routes.logger) as busy_logs:
                busy = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(busy.status_code, 503)
            explain.assert_not_called()
            self.assertEqual(len(busy_logs.records), 1)
            self.assertRegex(busy_logs.records[0].getMessage(), r"^LIME naskah sibuk id=[0-9a-f]{32} status=503$")
            with self.assertLogs(detection_routes.logger) as invalid_logs:
                invalid_response = self.client.post(EXPLAIN_PATH, json=payload)
            self.assertEqual(invalid_response.status_code, 502)
            self.assertIn("status_route=502", invalid_logs.records[-1].getMessage())
            self.assertFalse(detection_routes._lime_lock.locked())
        self.assertEqual(segment["status"], "dinilai")
