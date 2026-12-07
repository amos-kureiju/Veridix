"""Ukur OCR nyata pada aplikasi lokal terisolasi dengan gambar uji tetap."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.metadata
import json
import os
import platform
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
BROWSER_RUNNER = ROOT / "scripts/uji_latensi_ocr_browser.cjs"
FIXTURES = (
    ("panjang", "data/sample_panjang.png"),
    ("buram", "data/sample_buram.png"),
    ("pendek", "data/sample_probe.png"),
)
MULTI_FIXTURES = (*FIXTURES, ("tanpa_teks", "data/sample_tanpa_teks.png"))
MULTI_SCOPE = "browser_ocr_multi"
WARM_ROUNDS = ((1, 2, 3), (2, 3, 1), (3, 1, 2))
TEST_ZONE = timezone(timedelta(hours=7))
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
SOURCE_FILES = (
    "scripts/uji_latensi_ocr_aplikasi.py",
    "scripts/uji_latensi_ocr_browser.cjs",
    "src/api/routes/detection_routes.py",
    "src/utils/ocr_extractor.py",
    "src/utils/ocr_pipeline.py",
    "frontend/src/components/detector/NewsInputForm.tsx",
    "frontend/src/components/detector/MultiImageOcrForm.tsx",
    "frontend/src/hooks/useDetection.ts",
    "frontend/src/lib/apiClient.ts",
    "frontend/next.config.mjs",
    "frontend/package-lock.json",
)


class SetupError(RuntimeError):
    """Galat setup dengan pesan yang aman dimasukkan ke laporan."""


def now():
    return datetime.now(TEST_ZONE)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def initial_trials(multi_only=False):
    if multi_only:
        return [
            {"id": f"multi-{n}", "phase": "cold" if n == 2 else "warm", "n": n,
             "files": [key for key, _ in MULTI_FIXTURES[:n]], "status": "not_run",
             "duration_seconds": None, "ready_count": None, "reason": None, "requests": [], "pages": []}
            for n in (2, 3, 4)
        ]
    groups = [("cold-1", "cold", 1)]
    groups.extend((f"warm-{round_id}-{n}", "warm", n)
                  for round_id, order in enumerate(WARM_ROUNDS, 1) for n in order)
    return [
        {"id": trial_id, "phase": phase, "n": n, "files": [key for key, _ in FIXTURES[:n]],
         "status": "not_run", "duration_seconds": None, "ready_count": None, "reason": None,
         "requests": []}
        for trial_id, phase, n in groups
    ]


def package_versions():
    versions = {}
    for name in ("paddleocr", "paddlepaddle", "paddlepaddle-gpu", "paddlex", "fastapi", "uvicorn"):
        try:
            versions[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            versions[name] = None
    return versions


def sdk_version(node, env):
    args = [node, "--version"]
    result = subprocess.run(args, env=env, capture_output=True, text=True, check=True,
                            timeout=10, creationflags=NO_WINDOW)
    return result.stdout.strip()


def configurations():
    os.environ.update(
        DATABASE_URL="sqlite://",
        JWT_SECRET_KEY=secrets.token_urlsafe(48),
        JWT_ALGORITHM="HS256",
        PYTHON_DOTENV_DISABLED="1",
        AUTO_CREATE_TABLES="false",
        AUTO_SEED_DEMO="false",
        HF_HUB_OFFLINE="1",
        TRANSFORMERS_OFFLINE="1",
        PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK="1",
        OMP_NUM_THREADS="2",
        MKL_NUM_THREADS="2",
    )


def isolated_app(frontend_origin):
    from fastapi import APIRouter, FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from sqlalchemy import create_engine
    from sqlalchemy.dialects.postgresql import JSONB
    from sqlalchemy.ext.compiler import compiles
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool

    from src.api.routes import auth_routes, detection_routes, user_routes
    from src.core.security import create_access_token
    from src.database.models import Base, User
    from src.database.session import get_db

    @compiles(JSONB, "sqlite")
    def compile_jsonb(_type, _compiler, **_kwargs):
        return "JSON"

    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    try:
        Base.metadata.create_all(engine)
        session_factory = sessionmaker(bind=engine)
        user_id = uuid.uuid4()
        with session_factory() as session:
            session.add(User(id=user_id, email="ocr-benchmark@example.com", full_name="Akun benchmark",
                             role="USER", is_active=True, token_version=0))
            session.commit()

        def memory_db():
            with session_factory() as session:
                yield session

        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        selected = APIRouter()
        contracts = (
            (auth_routes.router, "/auth/me", "GET"),
            (user_routes.router, "/users/history", "GET"),
            (detection_routes.router, "/detect/image", "POST"),
        )
        for router, path, method in contracts:
            matching = [route for route in router.routes if route.path == path and method in route.methods]
            if len(matching) != 1:
                raise SetupError(f"Rute uji tidak ditemukan atau ganda: {method} {path}.")
            selected.routes.extend(matching)
        app.include_router(selected, prefix="/api/v1")
        app.dependency_overrides[get_db] = memory_db
        if frontend_origin:
            app.add_middleware(CORSMiddleware, allow_origins=[frontend_origin], allow_credentials=True,
                               allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])
        token = create_access_token({"sub": str(user_id), "role": "USER", "token_version": 0},
                                    expires_delta=timedelta(hours=1))
    except BaseException:
        engine.dispose()
        raise
    return app, token, engine


@contextlib.contextmanager
def serve_api(frontend_origin):
    import uvicorn

    app, token, engine = isolated_app(frontend_origin)
    with socket.create_server(("127.0.0.1", 0)) as listener:
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, lifespan="off",
                                               access_log=False, log_level="critical", timeout_graceful_shutdown=8))
        worker = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 12
            while not server.started:
                if not worker.is_alive() or time.monotonic() >= deadline:
                    raise SetupError("API uji gagal mulai.")
                time.sleep(.05)
            yield f"http://127.0.0.1:{port}", token
        finally:
            server.should_exit = True
            worker.join(timeout=12)
            engine.dispose()


def browser_executable(requested):
    if requested:
        candidates = [requested]
    else:
        candidates = [
            Path(value) / app
            for value in (os.getenv("ProgramFiles"), os.getenv("ProgramFiles(x86)")) if value
            for app in ("Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe")
        ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate.resolve()
    raise SetupError("Executable Edge atau Chrome belum tersedia.")


def next_environment(origin):
    env = {name: value for name, value in os.environ.items()
           if not name.upper().startswith(("NEXT_PUBLIC_", "VERIDIX_TEST_"))}
    env.update(NEXT_PUBLIC_API_URL=origin, NEXT_TELEMETRY_DISABLED="1", NODE_ENV="development")
    return env


def copy_frontend(dest, node, api_origin, env):
    dest.mkdir()
    for name in ("src", "public"):
        source = FRONTEND / name
        if source.is_dir():
            shutil.copytree(source, dest / name, symlinks=True,
                            ignore=shutil.ignore_patterns(".env", ".env.*"))
    for name in ("package.json", "tsconfig.json", "postcss.config.mjs", "tailwind.config.ts", "next-env.d.ts"):
        source = FRONTEND / name
        if source.is_file():
            shutil.copy2(source, dest / name)
    next_config = (FRONTEND / "next.config.mjs").read_text(encoding="utf-8-sig")
    (dest / "next.config.mjs").write_text(
        next_config.replace("http://127.0.0.1:8000", api_origin), encoding="utf-8"
    )
    modules = (FRONTEND / "node_modules").resolve()
    if not (modules / "next/dist/bin/next").is_file():
        raise SetupError("Dependensi frontend lokal belum tersedia.")
    subprocess.run([node, "-e", "require('node:fs').symlinkSync(process.argv[1],process.argv[2],'junction')",
                    str(modules), str(dest / "node_modules")], env=env, check=True, timeout=12,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)


@contextlib.contextmanager
def serve_frontend(workspace, node, port, api_origin, env, diagnostics):
    import httpx

    dest = workspace / "frontend"
    if dest.resolve().parent != workspace or workspace.parent != ROOT:
        raise SetupError("Lokasi frontend uji tidak aman.")
    process = None
    log = workspace / "next.log"
    try:
        copy_frontend(dest, node, api_origin, env)
        executable = dest / "node_modules/next/dist/bin/next"
        with log.open("wb") as stream:
            process = subprocess.Popen(
                [node, str(executable), "dev", "--webpack", "--hostname", "127.0.0.1", "--port", str(port)],
                cwd=dest, env=env, stdout=stream, stderr=subprocess.STDOUT, creationflags=NO_WINDOW,
            )
            deadline = time.monotonic() + 40
            while True:
                if process.poll() is not None or time.monotonic() >= deadline:
                    raise SetupError("Frontend uji gagal membuka port lokal.")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=.4):
                        break
                except OSError:
                    time.sleep(.15)
            frontend_url = f"http://127.0.0.1:{port}"
            with httpx.Client(timeout=100, trust_env=False) as client:
                status = client.get(frontend_url).status_code
            diagnostics["frontend_http_status"] = status
            if status != 200 or process.poll() is not None:
                raise SetupError("Halaman frontend uji belum siap.")
            yield frontend_url
    except Exception:
        if log.is_file():
            text = log.read_text(encoding="utf-8", errors="replace")
            diagnostics["frontend_setup_indicators"] = [
                code for code in ("EADDRINUSE", "EPERM", "EACCES", "MODULE_NOT_FOUND", "Module not found",
                                  "Cannot find", "ERR_MODULE_NOT_FOUND", "SyntaxError")
                if code in text
            ]
        raise
    finally:
        if process is not None and process.poll() is None:
            if os.name == "nt":
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], timeout=12,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)
            else:
                process.terminate()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
        junction = dest / "node_modules"
        if junction.is_junction():
            if junction.resolve() != (FRONTEND / "node_modules").resolve():
                raise SetupError("Junction dependensi uji menunjuk lokasi yang berbeda.")
            junction.rmdir()


def api_trials(report, files, origin, token):
    import httpx

    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(timeout=180, trust_env=False, headers=headers) as client:
        for trial in report["trials"]:
            batch_start = time.perf_counter()
            trial.update(status="failed", ready_count=0)
            for file_id in trial["files"]:
                path = files[file_id]
                started = time.perf_counter()
                status, error = None, None
                try:
                    with path.open("rb") as image:
                        result = client.post(origin + "/api/v1/detect/image",
                                             files={"file": (path.name, image, "image/png")})
                    status = result.status_code
                except (OSError, httpx.HTTPError) as exc:
                    error = type(exc).__name__
                duration = time.perf_counter() - started
                trial["requests"].append({"http_status": status, "duration_seconds": duration,
                                          "network_failed": error is not None, "terminal": True})
                if status == 200:
                    trial["ready_count"] += 1
                elif status != 422:
                    trial["reason"] = error or f"HTTP {status}"
                    break
            else:
                trial["status"] = "completed"
            trial["duration_seconds"] = time.perf_counter() - batch_start
            print(f"{trial['id']} {trial['status']} {trial['duration_seconds']:.3f} detik", flush=True)
            if trial["status"] != "completed":
                return


def merge_browser_results(report, result_path):
    if not result_path.is_file():
        return
    results = json.loads(result_path.read_text(encoding="utf-8-sig"))
    if results["scope"] != report["scope"]:
        raise SetupError("Cakupan laporan driver browser tidak sesuai.")
    report["browser_version"] = results.get("browser_version")
    report["protocol"]["browser_timing"] = results.get("timing")
    if results.get("setup_error"):
        report["diagnostics"]["browser_setup_error"] = results["setup_error"]
    planned = {entry["id"]: entry for entry in report["trials"]}
    seen = set()
    for record in results["trials"]:
        trial_id = record["id"]
        expected = planned.get(trial_id)
        if expected is None or trial_id in seen or any(record[k] != expected[k] for k in ("phase", "n", "files")):
            raise SetupError("Percobaan dari driver browser berbeda dari rencana.")
        seen.add(trial_id)
        for field in ("status", "duration_seconds", "ready_count", "reason", "requests"):
            expected[field] = record[field]
        if report["scope"] == MULTI_SCOPE:
            expected["pages"] = record["pages"]


def run_browser(report, files, workspace, node, frontend_url, origin, token, browser, env):
    plan_path = workspace / "plan.json"
    result_path = workspace / "browser.json"
    plan_path.write_text(json.dumps({
        "scope": report["scope"],
        "files": [{**entry, "path": str(files[entry["id"]])} for entry in report["files"]],
        "trials": report["trials"],
    }), encoding="utf-8")
    browser_env = {**env, "VERIDIX_TEST_TOKEN": token, "VERIDIX_TEST_BROWSER": str(browser),
                   "VERIDIX_TEST_PROFILE": str(workspace / "browser-profile")}
    try:
        result = subprocess.run(
            [node, str(BROWSER_RUNNER), frontend_url, origin, str(plan_path), str(result_path)],
            cwd=ROOT, env=browser_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=NO_WINDOW, timeout=1800, check=False,
        )
        report["diagnostics"]["browser_exit_code"] = result.returncode
    finally:
        merge_browser_results(report, result_path)
    if not result_path.is_file():
        raise SetupError("Driver browser belum menghasilkan laporan percobaan.")
    if result.returncode:
        raise SetupError("Driver browser berhenti sebelum seluruh pengujian selesai.")


def update_report(path, report):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", delete=False, dir=path.parent,
                                     suffix=".tmp", prefix=f".{path.stem}.") as file:
        temporary = Path(file.name)
        try:
            json.dump(report, file, ensure_ascii=False, indent=2, allow_nan=False)
            file.write("\n")
        except BaseException:
            file.close()
            temporary.unlink()
            raise
    try:
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--browser", type=Path, help="Lokasi executable Edge atau Chrome.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--api-only", action="store_true", help="Ukur API HTTP lokal secara terpisah.")
    mode.add_argument("--multi-only", action="store_true", help="Uji OCR 2, 3, dan 4 gambar pada form browser.")
    args = parser.parse_args()
    timestamp = now()
    prefix = "uji_ocr_multi_browser" if args.multi_only else "uji_latensi_ocr_aplikasi"
    output = (args.out or ROOT / "reports" / f"{prefix}_{timestamp:%Y%m%d_%H%M%S_%f}.json").resolve()
    if output.suffix.lower() != ".json" or not output.is_relative_to(ROOT) or any(
        "lockbox" in part.casefold() for part in output.relative_to(ROOT).parts
    ):
        parser.error("Laporan harus berupa JSON di dalam proyek dan di luar LOCKBOX.")
    if args.browser:
        args.browser = args.browser.resolve()
    report = {
        "schema_version": 1, "scope": MULTI_SCOPE if args.multi_only else "api_ocr" if args.api_only else "browser_ocr",
        "recorded_at": timestamp.isoformat(), "status": "running",
        "files": [], "trials": initial_trials(args.multi_only), "browser_version": None,
        "protocol": {"warm_rounds": None if args.multi_only else WARM_ROUNDS,
                     "first_trial": "multi-2" if args.multi_only else "cold-1",
                     "http_terminal": [200, 422], "ocr_path": "/api/v1/detect/image",
                     "measurement": ("Antrean POST HTTP lokal." if args.api_only
                                     else "Pemilihan berkas hingga UI OCR mencapai status terminal.")},
        "environment": {"os": platform.platform(), "processor": platform.processor(),
                        "logical_cpus": os.cpu_count(), "python": platform.python_version(),
                        "packages": package_versions(), "database": "sqlite_memory",
                        "omp_num_threads": 2, "mkl_num_threads": 2},
        "diagnostics": {}, "source_sha256": {},
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8") as file:
        json.dump(report, file, ensure_ascii=False, indent=2, allow_nan=False)
        file.write("\n")
    stage = "identitas_sumber"
    try:
        for relative in SOURCE_FILES:
            path = ROOT / relative
            if path.is_file():
                report["source_sha256"][relative] = digest(path)
        status = subprocess.run(["git", "status", "--porcelain"], cwd=ROOT, capture_output=True,
                                text=True, timeout=15, creationflags=NO_WINDOW)
        head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True,
                              text=True, timeout=15, creationflags=NO_WINDOW)
        report["environment"].update(git_commit=head.stdout.strip() if head.returncode == 0 else None,
                                     working_tree_changed=bool(status.stdout.strip()) if status.returncode == 0 else None)
        files = {}
        for key, relative in (MULTI_FIXTURES if args.multi_only else FIXTURES):
            path = (ROOT / relative).resolve(strict=True)
            if path.relative_to(ROOT).as_posix() != relative:
                raise SetupError(f"Gambar uji tidak berada pada lokasi yang ditetapkan: {relative}.")
            files[key] = path
            report["files"].append({"id": key, "path": relative, "sha256": digest(path),
                                    "bytes": path.stat().st_size})

        stage = "lingkungan_terisolasi"
        configurations()
        sys.path.insert(0, str(ROOT))
        with tempfile.TemporaryDirectory(prefix=".veridix_ocr_", dir=ROOT) as temporary:
            workspace = Path(temporary).resolve()
            if workspace.parent != ROOT:
                raise SetupError("Direktori kerja uji berada di luar lokasi yang ditentukan.")
            with contextlib.chdir(workspace):
                with socket.socket() as probe:
                    probe.bind(("127.0.0.1", 0))
                    frontend_port = probe.getsockname()[1]
                frontend_origin = f"http://127.0.0.1:{frontend_port}" if not args.api_only else None
                stage = "api_uji"
                with serve_api(frontend_origin) as (origin, token):
                    if args.api_only:
                        stage = "pengukuran_http"
                        api_trials(report, files, origin, token)
                    else:
                        stage = "frontend_uji"
                        if not BROWSER_RUNNER.is_file() or not (node := shutil.which("node")):
                            raise SetupError("Node dan driver browser uji perlu tersedia.")
                        browser = browser_executable(args.browser)
                        env = next_environment(origin)
                        report["environment"].update(node=sdk_version(node, env), frontend_mode="next_dev_webpack")
                        with serve_frontend(workspace, node, frontend_port, origin, env,
                                            report["diagnostics"]) as frontend_url:
                            stage = "pengukuran_browser"
                            run_browser(report, files, workspace, node, frontend_url, origin, token, browser, env)
        stage = "integritas_gambar"
        if any(digest(files[row["id"]]) != row["sha256"] for row in report["files"]):
            raise SetupError("Berkas masukan berubah selama pengujian.")
    except (Exception, KeyboardInterrupt) as exc:
        report["diagnostics"].update(failed_stage=stage, error_type=type(exc).__name__)
        if isinstance(exc, SetupError):
            report["diagnostics"]["reason"] = str(exc)
    finally:
        done = sum(row["status"] == "completed" for row in report["trials"])
        if done == len(report["trials"]) and "failed_stage" not in report["diagnostics"]:
            report["status"] = "completed"
        else:
            report["status"] = "partial" if any(row["status"] != "not_run" for row in report["trials"]) else "failed"
        report["completed_at"] = now().isoformat()
        update_report(output, report)
    print(f"Status {report['status']}. Percobaan selesai {done}/{len(report['trials'])}.", flush=True)
    print(output.relative_to(ROOT).as_posix(), flush=True)
    return int(report["status"] != "completed")


if __name__ == "__main__":
    raise SystemExit(main())
