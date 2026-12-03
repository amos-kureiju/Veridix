"""Alur feedback dan notifikasi admin dengan SQLite memori dan akun uji."""

import unittest
from datetime import datetime
from uuid import uuid4

from tests import test_auth_roles as auth_fixture
from src.api.routes import feedback_routes
from src.core.security import create_access_token
from src.database.models import AdminFeedbackRead, PredictionLog, User, UserFeedback


PATH = "/api/v1/admin/notifications"


class AdminNotificationsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        auth_fixture.TestLoginRoles.setUpClass()

    def setUp(self):
        self.memory = auth_fixture.TestLoginRoles("runTest")
        self.memory.setUp()
        self.addCleanup(self.memory.tearDown)
        with self.memory.engine.connect() as db:
            db.exec_driver_sql("PRAGMA foreign_keys=ON")
        self.client = self.memory.client
        self.client.app.include_router(feedback_routes.router, prefix="/api/v1")
        self.admin = self.memory.login("ADMIN")
        self.user = self.memory.login("USER")

    def send_feedback(self):
        with self.memory.session_factory() as db:
            detection = PredictionLog(
                user_id=self.memory.ids["USER"], input_text="Naskah uji notifikasi",
                process_status="dinilai", pattern_label="BERPOLA HOAKS", latency_seconds=0.2,
            )
            db.add(detection)
            db.commit()
            detection_id = str(detection.id)
        response = self.client.post("/api/v1/feedback", headers=self.user, json={
            "detection_id": detection_id, "is_agreed": True,
        })
        self.assertEqual(response.status_code, 200)
        return detection_id, response.json()["data"]["id"]

    def notifications(self, headers=None):
        response = self.client.get(PATH, headers=headers or self.admin)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        return response.json()["data"]

    def mark_read(self, *feedback_ids):
        response = self.client.patch(f"{PATH}/read", headers=self.admin, json={"feedback_ids": feedback_ids})
        self.assertEqual(response.status_code, 204)

    def test_feedback_submission_review_and_read_are_independent(self):
        self.assertEqual(self.notifications(), {"unread_count": 0, "items": []})
        _, feedback_id = self.send_feedback()
        data = self.notifications()
        self.assertEqual(data["unread_count"], 1)
        item, = data["items"]
        self.assertEqual(item["feedback_id"], feedback_id)
        self.assertEqual(item["author_name"], "USER")
        self.assertIsNotNone(datetime.fromisoformat(item["created_at"]).utcoffset())
        self.assertIsNone(item["read_at"])

        self.mark_read(feedback_id, feedback_id)
        self.assertEqual(self.notifications()["unread_count"], 0)
        pending = self.client.get("/api/v1/admin/feedbacks?status_filter=PENDING", headers=self.admin)
        self.assertEqual([item["id"] for item in pending.json()["data"]], [feedback_id])

        _, other_id = self.send_feedback()
        review = self.client.put(f"/api/v1/feedback/{other_id}/review", headers=self.admin,
                                 json={"review_status": "REVIEWED", "admin_notes": "Tes"})
        self.assertEqual(review.status_code, 200)
        self.assertEqual(self.notifications()["unread_count"], 1)
        self.assertEqual(self.notifications()["items"][0]["feedback_id"], other_id)

    def test_read_is_persistent_scoped_to_each_admin_and_idempotent(self):
        with self.memory.session_factory() as db:
            second_admin = User(email="other-admin@example.com", full_name="Admin kedua", role="ADMIN")
            db.add(second_admin)
            db.commit()
            other_token = create_access_token({"sub": str(second_admin.id), "token_version": 0})
        _, feedback_id = self.send_feedback()

        self.mark_read(feedback_id)
        first_read = self.notifications()["items"][0]["read_at"]
        self.assertIsNotNone(first_read)
        self.mark_read(feedback_id)
        self.assertEqual(self.notifications()["items"][0]["read_at"], first_read)
        other_data = self.notifications({"Authorization": f"Bearer {other_token}"})
        self.assertEqual(other_data["unread_count"], 1)
        self.assertIsNone(other_data["items"][0]["read_at"])
        with self.memory.session_factory() as db:
            self.assertEqual(db.query(AdminFeedbackRead).count(), 1)

    def test_preview_cap_counts_hidden_unread_and_loads_them_next(self):
        feedback_ids = [self.send_feedback()[1] for _ in range(21)]
        first = self.notifications()
        self.assertEqual(first["unread_count"], 21)
        self.assertEqual(len(first["items"]), 20)
        self.mark_read(*(item["feedback_id"] for item in first["items"]))
        remaining = self.notifications()
        self.assertEqual(remaining["unread_count"], 1)
        self.assertEqual(remaining["items"][0]["feedback_id"], feedback_ids[0])
        self.assertIsNone(remaining["items"][0]["read_at"])

    def test_history_deletion_cascades_and_stale_mark_does_not_create_rows(self):
        detection_id, feedback_id = self.send_feedback()
        self.mark_read(feedback_id)
        deleted = self.client.delete(f"/api/v1/users/history/{detection_id}", headers=self.user)
        self.assertEqual(deleted.status_code, 200)
        self.mark_read(feedback_id)
        self.assertEqual(self.notifications(), {"unread_count": 0, "items": []})
        with self.memory.session_factory() as db:
            self.assertEqual(db.query(UserFeedback).count(), 0)
            self.assertEqual(db.query(AdminFeedbackRead).count(), 0)

    def test_requires_admin_and_rejects_client_admin_id(self):
        payload = {"feedback_ids": [str(uuid4())]}
        for headers, expected in (({}, 401), (self.user, 403)):
            self.assertEqual(self.client.get(PATH, headers=headers).status_code, expected)
            self.assertEqual(self.client.patch(f"{PATH}/read", headers=headers, json=payload).status_code, expected)
        response = self.client.patch(f"{PATH}/read", headers=self.admin, json={
            **payload, "admin_id": str(uuid4()),
        })
        self.assertEqual(response.status_code, 422)
