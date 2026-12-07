"""Validasi dan bandingkan catatan Network manual dari dua perangkat."""

import math
import re
from collections import defaultdict
from datetime import datetime
from statistics import median


TAHAP = ("ocr", "analisis", "lime")
PERANGKAT = ("laptop", "hp")
STATUS = {"selesai", "ditolak", "gagal", "belum_dijalankan"}
KONDISI = ("awal", "hangat", None)


def _teks(nilai):
    return isinstance(nilai, str) and bool(nilai.strip())


def _hash_sah(nilai):
    return isinstance(nilai, str) and re.fullmatch(r"[0-9a-f]{64}", nilai) is not None


def _validasi_tahap(ukuran, nama):
    if not isinstance(ukuran, dict):
        raise ValueError(f"{nama}: status, HTTP, dan durasi harus dicatat per tahap.")
    status = ukuran.get("status")
    durasi = ukuran.get("ms")
    http = ukuran.get("http")
    if not isinstance(status, str) or status not in STATUS:
        raise ValueError(f"{nama}: status tahap tidak dikenal.")
    if durasi is not None and (
        type(durasi) not in (int, float) or not math.isfinite(durasi) or durasi < 0
    ):
        raise ValueError(f"{nama}: isi durasi dalam milidetik, atau None jika belum terukur.")
    if http is not None and (type(http) is not int or not 100 <= http <= 599):
        raise ValueError(f"{nama}: kode HTTP tidak sah.")
    if status == "selesai" and http not in (200, None):
        raise ValueError(f"{nama}: tahap selesai memerlukan HTTP 200 jika tersedia.")
    if status == "belum_dijalankan" and (http is not None or durasi is not None):
        raise ValueError(f"{nama}: tahap yang belum dijalankan belum memiliki HTTP atau durasi.")


def rekap_latensi_perangkat(laporan):
    if (
        not isinstance(laporan, dict)
        or type(laporan.get("schema_version")) is not int
        or laporan["schema_version"] != 1
        or laporan.get("scope") != "browser_network_laptop_hp"
    ):
        raise ValueError("Pilih laporan pengukuran Network laptop dan HP.")
    if not _teks(laporan.get("backend_uji")) or not _hash_sah(laporan.get("sha256_gambar_acuan")):
        raise ValueError("Identitas backend uji dan hash gambar acuan harus tersedia.")
    perangkat = laporan.get("perangkat")
    observasi = laporan.get("observasi")
    if not isinstance(perangkat, dict):
        raise ValueError("Identitas perangkat harus tersedia.")
    if not isinstance(observasi, list) or not observasi:
        raise ValueError("Isi observasi yang benar-benar dilakukan.")

    per_pasangan = defaultdict(dict)
    for baris in observasi:
        if not isinstance(baris, dict):
            raise ValueError("Format baris observasi tidak sah.")
        id_pasangan, perangkat_uji = baris.get("pasangan"), baris.get("perangkat")
        if not _teks(id_pasangan) or perangkat_uji not in PERANGKAT:
            raise ValueError("Isi ID pasangan dan pilih perangkat laptop atau hp.")
        identitas = perangkat.get(perangkat_uji, {})
        if not isinstance(identitas, dict) or any(
            not _teks(identitas.get(kunci)) for kunci in ("model", "os", "browser")
        ):
            raise ValueError(f"Isi model perangkat, OS, dan browser untuk {perangkat_uji}.")
        if perangkat_uji in per_pasangan[id_pasangan]:
            raise ValueError(f"{id_pasangan}: percobaan ulang perlu ID pasangan baru.")
        if not _teks(baris.get("bukti")):
            raise ValueError(f"{id_pasangan}: isi catatan sumber pengamatan yang tersamarkan.")
        waktu = baris.get("waktu")
        if not _teks(waktu) or datetime.fromisoformat(waktu).utcoffset() is None:
            raise ValueError(f"{id_pasangan}: waktu harus memakai format ISO dan zona waktu.")
        for kunci in ("sha256_gambar", "sha256_teks"):
            if baris.get(kunci) is not None and not _hash_sah(baris[kunci]):
                raise ValueError(f"{id_pasangan}: {kunci} tidak sah.")
        if baris.get("lime_baru") is not None and type(baris["lime_baru"]) is not bool:
            raise ValueError(f"{id_pasangan}: lime_baru harus True, False, atau None.")
        if baris.get("kondisi") not in KONDISI:
            raise ValueError(f"{id_pasangan}: kondisi harus awal, hangat, atau None.")
        ukuran = baris.get("tahap")
        if not isinstance(ukuran, dict) or set(ukuran) != set(TAHAP):
            raise ValueError(f"{id_pasangan}: isi ketiga tahap OCR, analisis, dan LIME.")
        for nama in TAHAP:
            _validasi_tahap(ukuran[nama], f"{id_pasangan}/{perangkat_uji}/{nama}")
        per_pasangan[id_pasangan][perangkat_uji] = baris

    pasangan = []
    valid = []
    for nomor, hasil in per_pasangan.items():
        alasan = None
        if set(hasil) != set(PERANGKAT):
            alasan = "menunggu perangkat pasangan"
        elif any(x.get("sha256_gambar") != laporan["sha256_gambar_acuan"] for x in hasil.values()):
            alasan = "hash gambar berbeda dari acuan atau belum tercatat"
        elif any(x.get("kondisi") != "hangat" for x in hasil.values()):
            alasan = "ringkasan memakai pasangan dengan kondisi hangat terkonfirmasi"
        elif any(x["tahap"][t]["status"] != "selesai" for x in hasil.values() for t in TAHAP):
            alasan = "masih ada tahap yang belum selesai"
        elif any(
            x["tahap"][t].get("http") != 200 or x["tahap"][t].get("ms") is None
            for x in hasil.values() for t in TAHAP
        ):
            alasan = "masih ada tahap tanpa bukti waktu atau HTTP 200 dari Network"
        elif any(
            x["tahap"]["ocr"].get("dapat_dinilai") is not True
            or x["tahap"]["ocr"].get("teks_ocr_ada") is not True
            for x in hasil.values()
        ):
            alasan = "teks OCR atau status dapat dinilai belum terkonfirmasi"
        elif any(
            x["tahap"]["analisis"].get("input_type") != "IMAGE"
            or x["tahap"]["analisis"].get("process_status") not in ("dinilai", "ambigu")
            for x in hasil.values()
        ):
            alasan = "hasil analisis dari sumber IMAGE belum terkonfirmasi"
        elif not hasil["laptop"].get("sha256_teks") or (
            hasil["laptop"]["sha256_teks"] != hasil["hp"].get("sha256_teks")
        ):
            alasan = "hash teks analisis berbeda atau belum tercatat"
        elif any(x.get("lime_baru") is not True for x in hasil.values()):
            alasan = "LIME baru belum terkonfirmasi"
        else:
            valid.append(hasil)
        pasangan.append({"pasangan": nomor, "sebanding": alasan is None, "keterangan": alasan})

    if not valid:
        return pasangan, []

    ringkasan = []
    for tahap in (*TAHAP, "jumlah_tiga_request"):
        nilai = {
            device: median(
                sum(x[device]["tahap"][t]["ms"] for t in TAHAP)
                if tahap == "jumlah_tiga_request" else x[device]["tahap"][tahap]["ms"]
                for x in valid
            )
            for device in PERANGKAT
        }
        laptop, hp = nilai["laptop"], nilai["hp"]
        ringkasan.append({
            "tahap": tahap, "n_pasangan": len(valid),
            "median_laptop_ms": laptop, "median_hp_ms": hp,
            "hp_vs_laptop_persen": 100 * (hp - laptop) / laptop if laptop > 0 else None,
        })
    return pasangan, ringkasan
