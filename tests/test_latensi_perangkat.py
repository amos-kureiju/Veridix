import unittest

from scripts.latensi_perangkat import TAHAP, rekap_latensi_perangkat


def observasi(pasangan, perangkat, waktu_ms):
    tahap = {
        nama: {"status": "selesai", "http": 200, "ms": ms}
        for nama, ms in zip(TAHAP, waktu_ms, strict=True)
    }
    tahap["ocr"].update(dapat_dinilai=True, teks_ocr_ada=True)
    tahap["analisis"].update(input_type="IMAGE", process_status="dinilai")
    return {
        "pasangan": pasangan, "perangkat": perangkat, "waktu": "2026-01-01T09:00:00+07:00",
        "kondisi": "hangat", "sha256_gambar": "a" * 64, "sha256_teks": "b" * 64,
        "lime_baru": True, "bukti": "Fixture unit test", "tahap": tahap,
    }


def laporan_fixture(*baris):
    return {
        "schema_version": 1, "scope": "browser_network_laptop_hp", "backend_uji": "fixture",
        "sha256_gambar_acuan": "a" * 64,
        "perangkat": {nama: {"model": "fixture", "os": "fixture", "browser": "fixture"}
                      for nama in ("laptop", "hp")},
        "observasi": list(baris),
    }


class RekapLatensiPerangkatTests(unittest.TestCase):
    def test_http_200_tanpa_bukti_payload_tidak_dianggap_sebanding(self):
        laptop = observasi("P1", "laptop", (100, 200, 300))
        kasus = (
            ("ocr", {"dapat_dinilai": False}),
            ("ocr", {"teks_ocr_ada": None}),
            ("analisis", {"input_type": "TEXT"}),
            ("analisis", {"process_status": "di_luar_domain"}),
        )
        for tahap, metadata in kasus:
            with self.subTest(metadata=metadata):
                hp = observasi("P1", "hp", (120, 230, 340))
                hp["tahap"][tahap].update(metadata)
                pasangan, ringkasan = rekap_latensi_perangkat(laporan_fixture(laptop, hp))

                self.assertFalse(pasangan[0]["sebanding"])
                self.assertEqual(ringkasan, [])

    def test_data_network_yang_belum_terukur_tidak_diisi_nol(self):
        laptop = observasi("P1", "laptop", (100, 200, 300))
        hp = observasi("P1", "hp", (120, 230, None))

        pasangan, ringkasan = rekap_latensi_perangkat(laporan_fixture(laptop, hp))

        self.assertFalse(pasangan[0]["sebanding"])
        self.assertIn("tanpa bukti waktu", pasangan[0]["keterangan"])
        self.assertIsNone(hp["tahap"]["lime"]["ms"])
        self.assertEqual(ringkasan, [])

    def test_lime_dari_cache_dan_pasangan_belum_lengkap_tetap_tercatat(self):
        laptop = observasi("P1", "laptop", (100, 200, 300))
        hp = observasi("P1", "hp", (120, 230, 340))
        hp["lime_baru"] = False
        tanpa_hp = observasi("P2", "laptop", (100, 200, 300))

        pasangan, ringkasan = rekap_latensi_perangkat(laporan_fixture(laptop, hp, tanpa_hp))

        self.assertEqual([x["pasangan"] for x in pasangan], ["P1", "P2"])
        self.assertEqual([x["keterangan"] for x in pasangan],
                         ["LIME baru belum terkonfirmasi", "menunggu perangkat pasangan"])
        self.assertEqual(ringkasan, [])

    def test_median_total_dihitung_setelah_menjumlahkan_tiga_request(self):
        baris = []
        for i, ms in enumerate(((10, 1, 1), (1, 10, 1), (1, 1, 10)), 1):
            baris.append(observasi(f"P{i}", "laptop", ms))
            baris.append(observasi(f"P{i}", "hp", tuple(2 * nilai for nilai in ms)))

        pasangan, ringkasan = rekap_latensi_perangkat(laporan_fixture(*baris))

        self.assertTrue(all(x["sebanding"] for x in pasangan))
        self.assertEqual([x["median_laptop_ms"] for x in ringkasan], [1, 1, 1, 12])
        self.assertEqual([x["median_hp_ms"] for x in ringkasan], [2, 2, 2, 24])
        self.assertEqual(ringkasan[-1]["hp_vs_laptop_persen"], 100)
        self.assertEqual(ringkasan[-1]["n_pasangan"], 3)


if __name__ == "__main__":
    unittest.main()
