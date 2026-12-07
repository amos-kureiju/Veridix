import unittest
from pathlib import PurePosixPath

from scripts.bukti_ocr_multi import nama_laporan_ocr_multi, rekap_ocr_multi
from scripts.uji_latensi_ocr_aplikasi import MULTI_FIXTURES, initial_trials


def laporan_fixture():
    return {
        "schema_version": 1,
        "scope": "browser_ocr_multi",
        "recorded_at": "2026-01-01T09:00:00+07:00",
        "status": "failed",
        "browser_version": "Chromium/fixture",
        "environment": {"database": "sqlite_memory"},
        "diagnostics": {},
        "files": [
            {"id": identitas, "path": path, "sha256": "a" * 64, "bytes": 1}
            for identitas, path in MULTI_FIXTURES
        ],
        "trials": initial_trials(multi_only=True),
    }


def selesaikan_trial(trial, kode_gambar):
    fixture = dict(MULTI_FIXTURES)
    trial.update(
        status="completed", duration_seconds=1.0, ready_count=kode_gambar.count(200),
        requests=[
            {"http_status": http, "terminal": True, "network_failed": False, "duration_seconds": 0.2}
            for http in kode_gambar
        ],
        pages=[
            {"page": i, "title": f"Halaman {i} · {PurePosixPath(fixture[file_id]).name}",
             "preview": True, "status": "siap" if http == 200 else "gagal",
             "text_chars": 90 if http == 200 else None}
            for i, (file_id, http) in enumerate(zip(trial["files"], kode_gambar, strict=True), 1)
        ],
    )


class BuktiOcrMultiTests(unittest.TestCase):
    def test_run_gagal_tetap_mencatat_rencana_dan_nilai_yang_belum_terukur(self):
        laporan = laporan_fixture()
        laporan["files"] = []
        percobaan, halaman = rekap_ocr_multi(laporan)

        self.assertEqual([p["gambar_direncanakan"] for p in percobaan], [2, 3, 4])
        self.assertTrue(all(p["status"] == "not_run" for p in percobaan))
        self.assertTrue(all(p["halaman_siap"] is p["http_422_terminal"] is p["durasi_detik"] is None
                            for p in percobaan))
        self.assertEqual(halaman, [])

    def test_nol_gambar_siap_yang_terukur_dan_fixture_jelas_tidak_lolos(self):
        laporan = laporan_fixture()
        laporan["status"] = "completed"
        for trial in laporan["trials"]:
            selesaikan_trial(trial, [422] * trial["n"])
        percobaan, halaman = rekap_ocr_multi(laporan)

        self.assertEqual([p["halaman_siap"] for p in percobaan], [0, 0, 0])
        self.assertEqual([p["http_422_terminal"] for p in percobaan], [2, 3, 4])
        self.assertTrue(all(p["fixture_jelas_siap"] is False for p in percobaan))
        self.assertEqual(len(halaman), 9)

    def test_respons_422_belum_terminal_dan_galat_jaringan_belum_menjadi_penolakan(self):
        laporan = laporan_fixture()
        laporan["status"] = "partial"
        laporan["trials"][0].update(
            status="failed", duration_seconds=1.0,
            requests=[
                {"http_status": 422, "terminal": False, "network_failed": False, "duration_seconds": None},
                {"http_status": 422, "terminal": True, "network_failed": True, "duration_seconds": 0.3},
            ],
        )
        percobaan, halaman = rekap_ocr_multi(laporan)

        self.assertEqual(percobaan[0]["http_tercatat"], [422, 422])
        self.assertIsNone(percobaan[0]["http_422_terminal"])
        self.assertEqual(halaman, [])

    def test_halaman_yang_tertukar_ditolak(self):
        laporan = laporan_fixture()
        laporan["status"] = "partial"
        trial = laporan["trials"][0]
        selesaikan_trial(trial, [200, 422])
        trial["pages"][0]["title"] = trial["pages"][1]["title"]

        with self.assertRaisesRegex(ValueError, "UI halaman 1"):
            rekap_ocr_multi(laporan)

    def test_status_run_selesai_dengan_percobaan_belum_dimulai_ditolak(self):
        laporan = laporan_fixture()
        laporan["status"] = "completed"

        with self.assertRaisesRegex(ValueError, "Status laporan OCR"):
            rekap_ocr_multi(laporan)

    def test_nama_arsip_harus_nama_file_biasa(self):
        nama = "uji_ocr_multi_browser_20260101_090000_000000.json"
        self.assertEqual(nama_laporan_ocr_multi(nama), nama)
        with self.assertRaises(ValueError):
            nama_laporan_ocr_multi(f"../{nama}")


if __name__ == "__main__":
    unittest.main()
