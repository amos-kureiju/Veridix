"""Google challenge regressions using SQLite memory and a mocked Google verifier.

No application startup, external Google requests, or user database connections.
"""

import os
import unittest
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from unittest.mock import patch
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.orm.attributes import set_committed_value
from sqlalchemy.pool import StaticPool

with patch.dict(os.environ, {
    "DATABASE_URL": "sqlite://",
    "JWT_SECRET_KEY": "google-challenge-isolated-test-secret-at-least-32-characters",
    "AUTO_CREATE_TABLES": "false",
    "AUTO_SEED_DEMO": "false",
}):
    from src.api.routes import auth_routes as routes
    from src.core.google_auth import GoogleIdentity
    from src.core.security import create_access_token, hash_password
    from src.database.models import Base, GoogleAuthChallenge, User
    from src.database.session import get_db


@compiles(JSONB, "sqlite")
def sqlite_jsonb(_type, _compiler, **_kwargs):
    return "JSON"


class TestGoogleChallenges(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.password = "IsolatedGoogleTest123!"
        cls.password_hash = hash_password(cls.password)

    def setUp(self):
        self.engine = create_engine("sqlite://", poolclass=StaticPool,
                                    connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine)

        # PostgreSQL returns aware timestamps; SQLite drops their tzinfo.
        @event.listens_for(self.sessions, "loaded_as_persistent")
        def restore_utc(_session, instance):
            if isinstance(instance, GoogleAuthChallenge) and instance.expires_at.tzinfo is None:
                set_committed_value(instance, "expires_at", instance.expires_at.replace(tzinfo=timezone.utc))

        def memory_db():
            with self.sessions() as db:
                yield db

        self.app = FastAPI()
        self.app.include_router(routes.router, prefix="/api/v1")
        self.app.dependency_overrides[get_db] = memory_db
        self.client = TestClient(self.app, base_url="https://veridix.test")
        self.addCleanup(self.engine.dispose)
        self.addCleanup(self.client.close)
        self.secure = patch.object(routes.settings, "COOKIE_SECURE", True)
        self.secure.start()
        self.addCleanup(self.secure.stop)
        self.identities = {}
        self.verifier = patch.object(routes, "verify_google_id_token", side_effect=self.identities.__getitem__)
        self.verify = self.verifier.start()
        self.addCleanup(self.verifier.stop)

    def challenge(self, purpose="login", headers=None, client=None):
        response = (client or self.client).post("/api/v1/auth/google/challenge",
                                              json={"purpose": purpose}, headers=headers or {})
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        cookies = SimpleCookie()
        for value in response.headers.get_list("set-cookie"):
            cookies.load(value)
        live = {key: morsel for key, morsel in cookies.items() if morsel.value}
        self.assertEqual(len(live), 1)
        key, cookie = next(iter(live.items()))
        return payload, key, cookie

    def credential(self, challenge, sub=None, nonce=None):
        key = str(uuid4())
        subject = sub or "test-" + key
        self.identities[key] = GoogleIdentity(
            sub=subject, email=subject + "@example.com", email_verified=True,
            is_google_hosted_email=False, full_name="Isolated Google User", avatar_url=None,
            nonce=challenge["nonce"] if nonce is None else nonce,
        )
        return {"challenge_id": challenge["challenge_id"], "credential": key}

    def local_user(self, role="USER"):
        user_id = uuid4()
        with self.sessions() as db:
            db.add(User(id=user_id, email=str(user_id) + "@example.com", full_name="Local test user",
                        password_hash=self.password_hash, role=role, is_active=True, token_version=0))
            db.commit()
        token = create_access_token(data={"sub": str(user_id), "role": role, "token_version": 0})
        return user_id, {"Authorization": "Bearer " + token}

    def test_new_challenge_does_not_overwrite_the_previous_browser_binding(self):
        first, first_name, _ = self.challenge()
        second, second_name, _ = self.challenge()
        self.assertNotEqual(first_name, second_name)
        result = self.client.post("/api/v1/auth/google", json=self.credential(first))
        self.assertEqual(result.status_code, 200)
        self.assertNotIn(first_name, self.client.cookies)
        self.assertIn(second_name, self.client.cookies)
        result = self.client.post("/api/v1/auth/google", json=self.credential(second))
        self.assertEqual(result.status_code, 200)

    def test_reverse_response_delivery_keeps_each_challenge_usable(self):
        with TestClient(self.app, base_url="https://veridix.test") as other:
            first, first_name, first_cookie = self.challenge(client=other)
            other.cookies.clear()
            second, second_name, second_cookie = self.challenge(client=other)
        for name, cookie in [(second_name, second_cookie), (first_name, first_cookie)]:
            self.client.cookies.set(name, cookie.value, domain="veridix.test", path="/api/v1/auth/google")
        for challenge in (first, second):
            result = self.client.post("/api/v1/auth/google", json=self.credential(challenge))
            self.assertEqual(result.status_code, 200)

    def test_wrong_nonce_or_binding_cannot_consume_a_challenge(self):
        challenge, name, cookie = self.challenge()
        _, _, other_cookie = self.challenge()
        cases = [(cookie.value, "wrong-nonce"), (other_cookie.value, challenge["nonce"])]
        for secret, nonce in cases:
            result = self.client.post("/api/v1/auth/google", json=self.credential(challenge, nonce=nonce),
                                      headers={"Cookie": name + "=" + secret})
            self.assertEqual(result.status_code, 400)
            self.assertEqual(result.json()["detail"], "Verifikasi keamanan tantangan Google gagal.")
        with self.sessions() as db:
            self.assertIsNone(db.get(GoogleAuthChallenge, UUID(challenge["challenge_id"])).consumed_at)
            self.assertEqual(db.query(User).count(), 0)

    def test_missing_cookie_and_legacy_shared_cookie_are_rejected(self):
        challenge, _, cookie = self.challenge()
        self.client.cookies.clear()
        for header in ({}, {"Cookie": routes.settings.GOOGLE_CHALLENGE_COOKIE_NAME + "=" + cookie.value}):
            response = self.client.post("/api/v1/auth/google", json=self.credential(challenge), headers=header)
            self.assertEqual(response.status_code, 400)

    def test_replay_is_rejected_even_if_the_old_cookie_is_restored(self):
        challenge, name, cookie = self.challenge()
        payload = self.credential(challenge)
        self.assertEqual(self.client.post("/api/v1/auth/google", json=payload).status_code, 200)
        replay = self.client.post("/api/v1/auth/google", json=payload, headers={"Cookie": name + "=" + cookie.value})
        self.assertEqual(replay.status_code, 400)

    def test_expired_challenge_is_rejected(self):
        challenge, _, _ = self.challenge()
        with self.sessions() as db:
            row = db.query(GoogleAuthChallenge).first()
            row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
            db.commit()
        result = self.client.post("/api/v1/auth/google", json=self.credential(challenge))
        self.assertEqual(result.status_code, 400)

    def test_link_keeps_the_user_id_and_does_not_delete_another_challenge(self):
        user_id, headers = self.local_user()
        challenge, name, _ = self.challenge("link", headers=headers)
        _, other_name, _ = self.challenge()
        payload = {**self.credential(challenge), "current_password": self.password}
        result = self.client.post("/api/v1/auth/google/link", json=payload, headers=headers)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["user"]["id"], str(user_id))
        self.assertTrue(result.json()["user"]["google_linked"])
        self.assertNotIn(name, self.client.cookies)
        self.assertIn(other_name, self.client.cookies)
        with self.sessions() as db:
            self.assertEqual(db.get(User, user_id).token_version, 1)

    def test_link_requires_the_challenge_owner_and_matching_purpose(self):
        _, owner = self.local_user()
        _, other = self.local_user()
        challenge, _, _ = self.challenge("link", headers=owner)
        payload = {**self.credential(challenge), "current_password": self.password}
        self.assertEqual(self.client.post("/api/v1/auth/google/link", json=payload, headers=other).status_code, 403)
        self.assertEqual(self.client.post("/api/v1/auth/google", json=payload).status_code, 400)
        login, _, _ = self.challenge()
        payload = {**self.credential(login), "current_password": self.password}
        self.assertEqual(self.client.post("/api/v1/auth/google/link", json=payload, headers=owner).status_code, 400)

    def test_link_requires_login_and_current_password(self):
        self.assertEqual(self.client.post("/api/v1/auth/google/challenge", json={"purpose": "link"}).status_code, 401)
        _, headers = self.local_user()
        challenge, _, _ = self.challenge("link", headers=headers)
        payload = {**self.credential(challenge), "current_password": "wrong-password"}
        self.assertEqual(self.client.post("/api/v1/auth/google/link", json=payload, headers=headers).status_code, 400)

    def test_invalid_challenge_ids_are_rejected_before_google_verification(self):
        _, headers = self.local_user()
        for route in ("/api/v1/auth/google", "/api/v1/auth/google/link"):
            response = self.client.post(route, headers=headers, json={
                "challenge_id": "invalid/challenge;name", "credential": "synthetic-credential",
                "current_password": self.password,
            })
            self.assertEqual(response.status_code, 422)
        self.verify.assert_not_called()

    def test_cookie_is_http_only_secure_scoped_and_short_lived(self):
        challenge, _, cookie = self.challenge()
        self.assertTrue(cookie["httponly"])
        self.assertTrue(cookie["secure"])
        self.assertEqual(cookie["samesite"].lower(), "lax")
        self.assertEqual(cookie["path"], "/api/v1/auth/google")
        self.assertEqual(int(cookie["max-age"]), routes.settings.GOOGLE_CHALLENGE_EXPIRE_MINUTES * 60)
        with self.sessions() as db:
            row = db.query(GoogleAuthChallenge).first()
            self.assertNotEqual(row.nonce_hash, challenge["nonce"])
            self.assertNotEqual(row.browser_binding_hash, cookie.value)


if __name__ == "__main__":
    unittest.main()
