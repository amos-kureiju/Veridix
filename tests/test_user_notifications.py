"""Alur lonceng pengguna dengan akun uji dan SQLite memori."""

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from uuid import UUID

from tests import test_auth_roles as auth_fixture
from src.api.routes import feedback_routes
from src.core.security import create_access_token
from src.database.models import PredictionLog, User, UserFeedback, UserFeedbackRead


PATH = "/api/v1/users/notifications"
REVIEW_TIME = datetime(2026, 12, 3, 8, 0, 0, 321987)


class UserNotificationsTests(unittest.TestCase):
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
        self.owner_id = self.memory.ids["USER"]
        self.owner = self.memory.login("USER")
        self.admin = self.memory.login("ADMIN")

    def send_feedback(self):
        with self.memory.session_factory() as db:
            detection = PredictionLog(
                user_id=self.owner_id, input_text="Naskah uji notifikasi pengguna",
                process_status="dinilai", pattern_label="BERPOLA HOAKS", latency_seconds=0.1,
            )
            db.add(detection)
            db.commit()
            detection_id = str(detection.id)
        response = self.client.post("/api/v1/feedback", headers=self.owner, json={
            "detection_id": detection_id, "is_agreed": True,
        })
        self.assertEqual(response.status_code, 200)
        return detection_id, response.json()["data"]["id"]

    def review(self, feedback_id, review_status="REVIEWED", reviewed_at=REVIEW_TIME):
        with patch.object(feedback_routes, "datetime", wraps=datetime) as clock:
            clock.utcnow.return_value = reviewed_at
            response = self.client.put(f"/api/v1/feedback/{feedback_id}/review", headers=self.admin, json={
                "review_status": review_status,
            })
        self.assertEqual(response.status_code, 200)

    def notifications(self, headers=None):
        response = self.client.get(PATH, headers=self.owner if headers is None else headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")
        return response.json()["data"]

    def mark_read(self, *items, headers=None):
        payload = {"items": [
            {"feedback_id": item["feedback_id"], "reviewed_at": item["reviewed_at"]}
            for item in items
        ]}
        response = self.client.patch(f"{PATH}/read", headers=self.owner if headers is None else headers, json=payload)
        self.assertEqual(response.status_code, 204)

    def test_notification_appears_after_review_and_read_survives_refresh(self):
        _, feedback_id = self.send_feedback()
        self.assertEqual(self.notifications(), {"unread_count": 0, "items": []})
        self.review(feedback_id)

        before = self.notifications()
        self.assertEqual(before["unread_count"], 1)
        item, = before["items"]
        self.assertEqual(item["feedback_id"], feedback_id)
        self.assertEqual(item["review_status"], "REVIEWED")
        self.assertEqual(datetime.fromisoformat(item["reviewed_at"]), REVIEW_TIME.replace(tzinfo=timezone.utc))
        self.assertIsNone(item["read_at"])

        self.mark_read(item, item)
        after = self.notifications()
        self.assertEqual(after["unread_count"], 0)
        read_at = after["items"][0]["read_at"]
        self.assertIsNotNone(read_at)
        self.mark_read(item)
        self.assertEqual(self.notifications()["items"][0]["read_at"], read_at)
        with self.memory.session_factory() as db:
            self.assertEqual(db.query(UserFeedbackRead).count(), 1)
            self.assertEqual(db.get(UserFeedback, UUID(feedback_id)).review_status, "REVIEWED")

    def test_new_review_is_unread_and_an_old_request_cannot_clear_it(self):
        detection_id, feedback_id = self.send_feedback()
        self.review(feedback_id)
        old_review, = self.notifications()["items"]
        self.mark_read(old_review)

        edited = self.client.post("/api/v1/feedback", headers=self.owner, json={
            "detection_id": detection_id, "is_agreed": False, "claimed_label": "TIDAK BERPOLA HOAKS",
        })
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.json()["data"]["id"], feedback_id)
        self.assertEqual(self.notifications(), {"unread_count": 0, "items": []})
        self.review(feedback_id, "DISMISSED", REVIEW_TIME + timedelta(microseconds=1))
        self.mark_read(old_review)
        current = self.notifications()
        self.assertEqual(current["unread_count"], 1)
        item, = current["items"]
        self.assertEqual(item["review_status"], "DISMISSED")
        self.assertIsNone(item["read_at"])
        self.mark_read(item)
        self.mark_read(old_review)
        self.assertEqual(self.notifications()["unread_count"], 0)

    def test_other_account_cannot_list_or_mark_review_and_guest_needs_login(self):
        _, feedback_id = self.send_feedback()
        self.review(feedback_id, "RETRAINED")
        item, = self.notifications()["items"]
        with self.memory.session_factory() as db:
            other_user = User(email="other-user@example.com", full_name="Pengguna kedua", role="USER")
            db.add(other_user)
            db.commit()
            token = create_access_token({"sub": str(other_user.id), "token_version": 0})

        headers = {"Authorization": f"Bearer {token}"}
        self.assertEqual(self.notifications(headers), {"unread_count": 0, "items": []})
        self.mark_read(item, headers=headers)
        self.assertEqual(self.notifications()["unread_count"], 1)
        self.assertEqual(self.client.get(PATH).status_code, 401)
        patch_response = self.client.patch(f"{PATH}/read", json={"items": [{
            "feedback_id": feedback_id, "reviewed_at": item["reviewed_at"],
        }]})
        self.assertEqual(patch_response.status_code, 401)

    def test_history_deletion_removes_review_and_its_read_marker(self):
        detection_id, feedback_id = self.send_feedback()
        self.review(feedback_id)
        item, = self.notifications()["items"]
        self.mark_read(item)

        deleted = self.client.delete(f"/api/v1/users/history/{detection_id}", headers=self.owner)
        self.assertEqual(deleted.status_code, 200)
        self.mark_read(item)
        self.assertEqual(self.notifications(), {"unread_count": 0, "items": []})
        with self.memory.session_factory() as db:
            self.assertEqual(db.query(UserFeedbackRead).count(), 0)
