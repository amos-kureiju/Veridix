"""Periksa arsip OCR banyak gambar sebelum disajikan di Notebook 06 dan 07."""

import math
import re
from datetime import datetime
from pathlib import PurePosixPath

from scripts.uji_latensi_ocr_aplikasi import MULTI_FIXTURES, MULTI_SCOPE, initial_trials


def nama_laporan_ocr_multi(nama):
    if not isinstance(nama, str) or not re.fullmatch(
        r"uji_ocr_multi_browser_\d{8}_\d{6}_\d{6}\.json", nama
    ):
        raise ValueError("Pilih nama laporan OCR banyak gambar dari folder reports.")
    return nama


def _durasi_sah(durasi):
    return durasi is None or (type(durasi) in (int, float) and math.isfinite(durasi) and durasi >= 0)


def _http_terukur(permintaan):
    kode = []
    for req in permintaan:
        if not isinstance(req, dict):
            raise ValueError("Rekaman permintaan OCR tidak sah.")
        http = req.get("http_status")
        durasi = req.get("duration_seconds")
        terminal = req.get("terminal")
        gagal_jaringan = req.get("network_failed")
        if (
            (http is not None and (type(http) is not int or not 100 <= http <= 599))
            or not _durasi_sah(durasi)
            or type(terminal) is not bool
            or type(gagal_jaringan) is not bool
            or terminal != (durasi is not None)
            or (gagal_jaringan and not terminal)
        ):
            raise ValueError("Status HTTP atau durasi permintaan OCR tidak konsisten.")
        kode.append(http if terminal and not gagal_jaringan else None)
    return kode


def rekap_ocr_multi(laporan):
    """Kembalikan seluruh percobaan dan rincian halaman yang cocok dengan HTTP."""
    if (
        not isinstance(laporan, dict)
        or type(laporan.get("schema_version")) is not int
        or laporan["schema_version"] != 1
        or laporan.get("scope") != MULTI_SCOPE
    ):
        raise ValueError("Laporan harus berasal dari mode browser_ocr_multi versi 1.")

    status_run = laporan.get("status")
    lingkungan = laporan.get("environment")
    diagnostik = laporan.get("diagnostics")
    waktu = laporan.get("recorded_at")
    if (
        status_run not in ("running", "completed", "partial", "failed")
        or not isinstance(lingkungan, dict) or lingkungan.get("database") != "sqlite_memory"
        or not isinstance(diagnostik, dict)
        or not isinstance(waktu, str) or datetime.fromisoformat(waktu).utcoffset() is None
    ):
        raise ValueError("Status, waktu, atau lingkungan laporan OCR tidak sah.")

    fixture = dict(MULTI_FIXTURES)
    berkas = laporan.get("files")
    if not isinstance(berkas, list):
        raise ValueError("Identitas berkas OCR belum tercatat.")
    identitas_tercatat = set()
    for item in berkas:
        identitas = item.get("id") if isinstance(item, dict) else None
        if (
            not isinstance(identitas, str) or identitas not in fixture or identitas in identitas_tercatat
            or item.get("path") != fixture[identitas]
            or not isinstance(item.get("sha256"), str) or not re.fullmatch(r"[0-9a-f]{64}", item["sha256"])
            or type(item.get("bytes")) is not int or item["bytes"] <= 0
        ):
            raise ValueError("Identitas berkas OCR tidak sesuai dengan fixture.")
        identitas_tercatat.add(identitas)

    trials = laporan.get("trials")
    rencana = initial_trials(multi_only=True)
    if not isinstance(trials, list) or len(trials) != len(rencana):
        raise ValueError("Laporan harus mencatat ketiga percobaan OCR.")

    ringkasan, halaman = [], []
    for trial, plan in zip(trials, rencana, strict=True):
        if not isinstance(trial, dict) or any(trial.get(k) != plan[k] for k in ("id", "n", "phase", "files")):
            raise ValueError("Urutan atau masukan percobaan OCR berbeda dari rencana.")
        identitas, n = plan["id"], plan["n"]
        status = trial.get("status")
        siap, durasi = trial.get("ready_count"), trial.get("duration_seconds")
        requests, pages = trial.get("requests"), trial.get("pages")
        if (
            status not in ("not_run", "failed", "completed")
            or not _durasi_sah(durasi) or not isinstance(requests, list) or not isinstance(pages, list)
            or (siap is not None and (type(siap) is not int or not 0 <= siap <= n))
            or (status == "not_run" and (siap is not None or durasi is not None or requests or pages))
        ):
            raise ValueError(f"{identitas}: status dan hasil percobaan tidak konsisten.")
        kode = _http_terukur(requests)
        if status == "completed":
            if (
                not set(plan["files"]) <= identitas_tercatat or durasi is None
                or len(kode) != n or any(http not in (200, 422) for http in kode)
                or siap != kode.count(200) or len(pages) != n
            ):
                raise ValueError(f"{identitas}: bukti HTTP terminal atau jumlah halaman siap berbeda.")
            for i, (file_id, http, page) in enumerate(zip(plan["files"], kode, pages, strict=True), 1):
                nama = PurePosixPath(fixture[file_id]).name
                karakter = page.get("text_chars") if isinstance(page, dict) else None
                status_ui = "siap" if http == 200 else "gagal"
                if (
                    not isinstance(page, dict) or type(page.get("page")) is not int or page["page"] != i
                    or page.get("title") != f"Halaman {i} · {nama}" or page.get("preview") is not True
                    or page.get("status") != status_ui
                    or (not (type(karakter) is int and karakter > 0) if http == 200 else karakter is not None)
                ):
                    raise ValueError(f"{identitas}: bukti UI halaman {i} berbeda dari HTTP atau gambar uji.")
                halaman.append({
                    "percobaan": identitas, "halaman": i, "berkas": fixture[file_id], "http": http,
                    "status_ui": status_ui, "pratinjau": True, "karakter_ocr": karakter,
                })

        ringkasan.append({
            "percobaan": identitas, "gambar_direncanakan": n, "kondisi": plan["phase"], "status": status,
            "halaman_siap": siap, "http_422_terminal": kode.count(422) if any(h is not None for h in kode) else None,
            "http_tercatat": [req["http_status"] for req in requests], "durasi_detik": durasi,
            "fixture_jelas_siap": kode[0] == 200 if status == "completed" else None, "catatan": trial.get("reason"),
        })

    status_trial = [row["status"] for row in ringkasan]
    selesai = all(status == "completed" for status in status_trial)
    belum_mulai = all(status == "not_run" for status in status_trial)
    browser = laporan.get("browser_version")
    if (
        (status_run == "completed" and (not selesai or "failed_stage" in diagnostik
                                        or not isinstance(browser, str) or not browser.strip()))
        or (status_run == "failed" and not belum_mulai)
        or (status_run == "partial" and belum_mulai)
    ):
        raise ValueError("Status laporan OCR berbeda dari status percobaan.")
    return ringkasan, halaman
