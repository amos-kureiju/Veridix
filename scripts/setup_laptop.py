"""Setup VERIDIX khusus database pengembangan lokal."""

import argparse
import ast
import getpass
import hashlib
import os
from pathlib import Path
import secrets
import sqlite3
import sys
import warnings


ROOT = Path(__file__).resolve().parents[1]
DB_NAME = "veridix_local.db"
DB_URL = f"sqlite:///./{DB_NAME}"


def write_if_missing(path: Path, content: str) -> None:
    try:
        with path.open("x", encoding="utf-8") as file:
            file.write(content)
    except FileExistsError:
        return
    print(f"Dibuat: {path.relative_to(ROOT)}")


def configure_local_database() -> None:
    from dotenv import dotenv_values

    env_path = ROOT / ".env"
    if not env_path.is_file():
        raise ValueError(".env belum tersedia. Jalankan setup.")
    config = dotenv_values(env_path, interpolate=False)
    inherited_url = os.environ.get("DATABASE_URL", DB_URL)
    if config.get("DATABASE_URL") != DB_URL or inherited_url != DB_URL:
        raise ValueError(
            f"Launcher ini hanya memakai {DB_URL}. Untuk .env lain, gunakan clone lokal terpisah. "
            "Periksa juga DATABASE_URL yang diwarisi dari terminal."
        )
    key = config.get("JWT_SECRET_KEY")
    if not key or len(key.encode("utf-8")) < 32:
        raise ValueError("Isi JWT_SECRET_KEY lokal dengan nilai acak minimal 32 byte.")
    if (ROOT / DB_NAME).resolve() != ROOT / DB_NAME:
        raise ValueError("Berkas database lokal mengarah ke lokasi lain.")
    if sqlite3.sqlite_version_info < (3, 45):
        raise ValueError("SQLite 3.45 atau lebih baru diperlukan untuk kolom JSONB.")

    os.environ.update(
        DATABASE_URL=DB_URL,
        JWT_SECRET_KEY=key,
        AUTO_CREATE_TABLES="false",
        AUTO_SEED_DEMO="false",
        VERIDIX_ALLOW_UNVERIFIED="0",
    )


def database():
    from sqlalchemy import event
    from src.database.models import Base
    from src.database.session import SessionLocal, engine

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys = ON").close()

    return Base, SessionLocal, engine


def initialize() -> None:
    write_if_missing(ROOT / ".env", (
        f"DATABASE_URL={DB_URL}\n"
        f"JWT_SECRET_KEY={secrets.token_urlsafe(48)}\n"
        "FRONTEND_URL=http://127.0.0.1:3000\n"
        "AUTO_CREATE_TABLES=false\n"
        "AUTO_SEED_DEMO=false\n"
    ))
    configure_local_database()
    base, _, engine = database()
    base.metadata.create_all(engine)
    write_if_missing(ROOT / "frontend" / ".env.local", "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000\n")
    print(f"Database lokal siap: {DB_NAME}")


def require_initialized_database() -> None:
    if not (ROOT / DB_NAME).is_file():
        raise ValueError("Database laptop belum tersedia. Jalankan setup.")


def create_admin() -> None:
    from email_validator import EmailNotValidError, validate_email
    from sqlalchemy import select
    from sqlalchemy.exc import IntegrityError

    require_initialized_database()
    _, session_factory, _ = database()
    from src.core.security import MAX_PASSWORD_BYTES, hash_password
    from src.database.models import User

    try:
        email = validate_email(input("Email admin uji: ").strip(), check_deliverability=False).normalized.lower()
    except EmailNotValidError as exc:
        raise ValueError("Alamat email tidak valid. Gunakan alamat uji, misalnya admin@example.com.") from exc
    with session_factory() as session:
        if session.scalar(select(User.id).where(User.email == email)) is not None:
            raise ValueError("Email ini sudah digunakan. Masuk dengan akun yang ada atau pilih email uji lain.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        password = getpass.getpass("Sandi admin uji (minimal 12 karakter): ")
        if len(password) < 12 or len(password.encode("utf-8")) > MAX_PASSWORD_BYTES:
            raise ValueError(f"Sandi wajib minimal 12 karakter dan maksimal {MAX_PASSWORD_BYTES} byte.")
        if getpass.getpass("Ulangi sandi: ") != password:
            raise ValueError("Konfirmasi sandi berbeda. Akun belum dibuat.")
    with session_factory() as session:
        session.add(User(email=email, password_hash=hash_password(password), full_name="Admin Lokal", role="ADMIN"))
        try:
            session.commit()
        except IntegrityError as exc:
            raise ValueError("Akun admin tidak dapat disimpan. Periksa apakah email sudah digunakan.") from exc
    print("Akun admin uji berhasil dibuat di database laptop.")


def check_models() -> int:
    # Baca konstanta tanpa mengimpor inferensi atau memuat bobot.
    constants = {}
    source = (ROOT / "src" / "ml" / "inference.py").read_text(encoding="utf-8")
    names = ("EXPECTED_PIPELINE_SHA256", "EXPECTED_SHA256")
    for node in ast.parse(source).body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1:
            target = node.targets[0]
            if isinstance(target, ast.Name) and target.id in names:
                constants[target.id] = ast.literal_eval(node.value)

    saved = ROOT / "saved_models"
    preferred = saved / "indobert_ce_final"
    files = [(ROOT / "text_pipeline.py", constants["EXPECTED_PIPELINE_SHA256"])]
    for seed, expected in constants["EXPECTED_SHA256"].items():
        name = f"ckpt_ce_{seed}.pt"
        path = next((folder / name for folder in (preferred, saved, ROOT) if (folder / name).exists()), preferred / name)
        files.append((path, expected))

    failures = 0
    for path, expected in files:
        display = path.relative_to(ROOT)
        if not path.is_file():
            print(f"Hilang: {display}")
            failures += 1
            continue
        with path.open("rb") as file:
            actual = hashlib.file_digest(file, "sha256").hexdigest()
        if actual != expected:
            print(f"Hash tidak cocok: {display}")
            failures += 1
        else:
            print(f"Hash cocok: {display}")
    return int(failures > 0)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("init", "check", "admin", "backend"))
    command = parser.parse_args().command
    os.chdir(ROOT)
    try:
        if command == "init":
            initialize()
            return 0

        configure_local_database()
        if command == "check":
            require_initialized_database()
            print(f"Konfigurasi lokal terverifikasi. SQLite {sqlite3.sqlite_version}.")
            return check_models()
        if command == "admin":
            create_admin()
        else:
            require_initialized_database()
            database()  # Aktifkan foreign keys sebelum API membuka koneksi.
            import uvicorn

            uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=False, workers=1)
    except ValueError as exc:
        print(f"Gagal: {exc}", file=sys.stderr)
        return 1
    except getpass.GetPassWarning:
        print("Terminal tidak mendukung input sandi tersembunyi. Jalankan admin dari PowerShell interaktif.", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("Dibatalkan.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
