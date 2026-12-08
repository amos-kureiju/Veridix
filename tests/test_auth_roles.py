"""Tes login dan pembatasan role; seluruh akun dan data berada di SQLite memori."""

import os
import unittest
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

with patch.dict(os.environ, {
    "DATABASE_URL": "sqlite://",
    "JWT_SECRET_KEY": "local-role-test-secret-at-least-32-characters",
}):
    from src.api.routes import admin_routes, auth_routes, user_routes
    from src.core.security import create_access_token, hash_password
    from src.database.models import Base, PredictionLog, User
    from src.database.session import get_db


@compiles(JSONB, "sqlite")
def sqlite_jsonb(_type, _compiler, **_kwargs):
    return "JSON"


class TestLoginRoles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.password = "LoginTest123!"
        cls.password_hash = hash_password(cls.password)

    def setUp(self):
        self.engine = create_engine(
            "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
        )
        Base.metadata.create_all(self.engine)
        self.session_factory = sessionmaker(bind=self.engine)
        self.ids = {role: uuid4() for role in ("ADMIN", "USER")}
        with self.session_factory() as db:
            for role, user_id in self.ids.items():
                db.add(User(
                    id=user_id, email=role.lower() + "@example.com", full_name=role,
                    password_hash=self.password_hash, role=role, is_active=True,
                ))
            db.commit()

        def memory_db():
            with self.session_factory() as db:
                yield db

        app = FastAPI()
        for router in (auth_routes.router, user_routes.router, admin_routes.router):
            app.include_router(router, prefix="/api/v1")
        app.dependency_overrides[get_db] = memory_db
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.engine.dispose()

    def token_version(self, role):
        with self.session_factory() as db:
            return db.get(User, self.ids[role]).token_version

    def login(self, role):
        response = self.client.post("/api/v1/auth/login", json={
            "email": role.lower() + "@example.com", "password": self.password,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["role"], role)
        return {"Authorization": "Bearer " + response.json()["access_token"]}

    def test_admin_login_and_own_profile(self):
        response = self.client.get("/api/v1/auth/me", headers=self.login("ADMIN"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], str(self.ids["ADMIN"]))
        self.assertEqual(response.json()["role"], "ADMIN")

    def test_user_login_and_own_profile(self):
        headers = self.login("USER")
        response = self.client.get("/api/v1/auth/me", headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], str(self.ids["USER"]))
        self.assertEqual(response.json()["role"], "USER")
        profile = self.client.get("/api/v1/users/profile", headers=headers)
        self.assertEqual(profile.status_code, 200)
        self.assertEqual(profile.json()["data"]["id"], str(self.ids["USER"]))

    def test_profile_counts_only_own_saved_definitive_hoax_results(self):
        other_id = uuid4()
        with self.session_factory() as db:
            db.add(User(
                id=other_id, email="other@example.com", full_name="Other User",
                password_hash=self.password_hash, role="USER", is_active=True,
            ))
            db.add_all([
                PredictionLog(user_id=self.ids["USER"], input_text="Fixture", input_type=input_type,
                              process_status=process, pattern_label=label, latency_seconds=0.1)
                for input_type, process, label in (
                    ("TEXT", "dinilai", "BERPOLA HOAKS"),
                    ("IMAGE", " DINILAI ", " hoax "),
                    ("TEXT", "dinilai", "TIDAK BERPOLA HOAKS"),
                    ("TEXT", "ambigu", "BERPOLA HOAKS"),
                    ("TEXT", "ditolak", "HOAKS"),
                    ("TEXT", "dinilai", None),
                )
            ])
            db.commit()

        other_login = self.client.post("/api/v1/auth/login", json={
            "email": "other@example.com", "password": self.password,
        })
        self.assertEqual(other_login.status_code, 200)
        self.assertEqual(other_login.json()["user"]["total_hoaxes"], 0)
        other_headers = {"Authorization": "Bearer " + other_login.json()["access_token"]}
        headers = self.login("USER")
        own = self.client.get("/api/v1/auth/me", headers=headers)
        self.assertEqual(own.status_code, 200)
        self.assertEqual(own.headers["cache-control"], "private, no-store")
        self.assertEqual(own.json()["total_detections"], 6)
        self.assertEqual(own.json()["total_hoaxes"], 2)
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=other_headers).json()["total_hoaxes"], 0)

        with self.session_factory() as db:
            db.add(PredictionLog(user_id=other_id, input_text="New fixture", process_status="dinilai",
                                 pattern_label="HOAKS", latency_seconds=0.1))
            db.commit()
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=other_headers).json()["total_hoaxes"], 1)
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).json()["total_hoaxes"], 2)

    def test_profile_reports_unavailable_hoax_count_when_aggregation_fails(self):
        headers = self.login("USER")
        with patch.object(auth_routes, "case", side_effect=SQLAlchemyError("Fixture unavailable")):
            response = self.client.get("/api/v1/auth/me", headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["total_hoaxes"])

    def test_admin_can_access_admin_dashboard(self):
        response = self.client.get("/api/v1/admin/stats", headers=self.login("ADMIN"))
        self.assertEqual(response.status_code, 200)

    def test_user_cannot_access_admin_dashboard(self):
        response = self.client.get("/api/v1/admin/stats", headers=self.login("USER"))
        self.assertEqual(response.status_code, 403)

    def test_guest_cannot_access_profile_or_admin(self):
        for path in ("/api/v1/auth/me", "/api/v1/users/profile", "/api/v1/admin/stats"):
            self.assertEqual(self.client.get(path).status_code, 401)

    def test_wrong_password_cannot_login(self):
        for role in ("ADMIN", "USER"):
            response = self.client.post("/api/v1/auth/login", json={
                "email": role.lower() + "@example.com", "password": "wrong-password",
            })
            self.assertEqual(response.status_code, 401)

    def test_inactive_account_cannot_login_or_reuse_token(self):
        headers = self.login("USER")
        with self.session_factory() as db:
            db.get(User, self.ids["USER"]).is_active = False
            db.commit()
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).status_code, 401)
        response = self.client.post("/api/v1/auth/login", json={
            "email": "user@example.com", "password": self.password,
        })
        self.assertEqual(response.status_code, 403)

    def test_admin_claim_does_not_override_user_role_in_database(self):
        token = create_access_token({
        "sub": str(self.ids["USER"]),
        "role": "ADMIN",
        "token_version": self.token_version("USER"),
        })
        response = self.client.get("/api/v1/admin/stats", headers={"Authorization": "Bearer " + token})
        self.assertEqual(response.status_code, 403)

    def test_expired_token_is_rejected(self):
        token = create_access_token({
            "sub": str(self.ids["USER"]),
            "token_version": self.token_version("USER"),
        }, timedelta(seconds=-1))
        response = self.client.get("/api/v1/auth/me", headers={"Authorization": "Bearer " + token})
        self.assertEqual(response.status_code, 401)

    def test_registered_account_can_login_with_user_role(self):
        response = self.client.post("/api/v1/auth/register", json={
            "name": "  Pengguna Baru  ", "email": "NEW@example.com",
            "password": self.password, "role": "ADMIN",
        })
        self.assertEqual(response.status_code, 201)
        self.assertNotIn("access_token", response.json())
        with self.session_factory() as db:
            user = db.query(User).filter(User.email == "new@example.com").one()
            self.assertEqual(user.full_name, "Pengguna Baru")
            self.assertEqual(user.role, "USER")
            self.assertNotEqual(user.password_hash, self.password)
        login = self.client.post("/api/v1/auth/login", json={
            "email": "new@example.com", "password": self.password,
        })
        self.assertEqual(login.status_code, 200)
        self.assertEqual(login.json()["user"]["role"], "USER")

    def test_registration_rejects_duplicate_email_and_short_password(self):
        cases = [("USER@example.com", self.password), ("new@example.com", "short")]
        for email, password in cases:
            response = self.client.post("/api/v1/auth/register", json={
                "name": "Pengguna Baru", "email": email, "password": password,
            })
            self.assertEqual(response.status_code, 400)
        with self.session_factory() as db:
            self.assertEqual(db.query(User).count(), 2)

    def test_token_without_version_is_rejected(self):
        token = create_access_token({"sub": str(self.ids["USER"])})
        response = self.client.get("/api/v1/auth/me", headers={"Authorization": "Bearer " + token})
        self.assertEqual(response.status_code, 401)

    def test_admin_change_password_validates_utf8_length_and_replaces_only_own_credentials(self):
        headers = self.login("ADMIN")
        endpoint = "/api/v1/admin/profile/change-password"
        admin_id = str(self.ids["ADMIN"])
        valid = "\U0001f600" * 18  # 72 UTF-8 bytes
        for rejected, detail in (
            (valid + "a", "maksimal 72 byte"),
            (" " * 8, "hanya berisi spasi"),
        ):
            response = self.client.post(endpoint, headers=headers, json={
                "expected_admin_id": admin_id,
                "old_password": self.password,
                "new_password": rejected,
                "confirm_password": rejected,
            })
            self.assertEqual(response.status_code, 400)
            self.assertIn(detail, response.json()["detail"])
            self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).status_code, 200)

        response = self.client.post(endpoint, headers=headers, json={
            "expected_admin_id": admin_id,
            "old_password": self.password,
            "new_password": valid,
            "confirm_password": valid,
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "success")
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).status_code, 401)
        self.assertEqual(self.client.post("/api/v1/auth/login", json={
            "email": "admin@example.com", "password": self.password,
        }).status_code, 401)
        self.assertEqual(self.client.post("/api/v1/auth/login", json={
            "email": "admin@example.com", "password": valid,
        }).status_code, 200)
        self.login("USER")

    def test_admin_password_form_rejects_another_account_or_a_non_admin_session(self):
        endpoint = "/api/v1/admin/profile/change-password"
        version = self.token_version("ADMIN")
        payload = {
            "expected_admin_id": str(self.ids["USER"]),
            "old_password": self.password,
            "new_password": "IsolatedAdminReplacement123!",
            "confirm_password": "IsolatedAdminReplacement123!",
        }

        self.assertEqual(self.client.post(endpoint, json=payload).status_code, 401)
        self.assertEqual(self.client.post(endpoint, headers=self.login("USER"), json=payload).status_code, 403)
        self.assertEqual(self.client.post(endpoint, headers=self.login("ADMIN"), json=payload).status_code, 409)
        self.assertEqual(self.token_version("ADMIN"), version)
        self.login("ADMIN")
        self.login("USER")

    def test_old_token_rejected_after_token_version_changes(self):
        headers = self.login("USER")
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).status_code, 200)
        with self.session_factory() as db:
            user = db.get(User, self.ids["USER"])
            user.token_version += 1
            db.commit()
        self.assertEqual(self.client.get("/api/v1/auth/me", headers=headers).status_code, 401)

if __name__ == "__main__":
    unittest.main()
