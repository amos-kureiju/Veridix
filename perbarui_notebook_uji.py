#!/usr/bin/env python
"""Tambalan notebook VERIDIX 03, 06, 07 (aman diulang, atomik, dengan cadangan).
"""
import copy
import json
import shutil
import sys
from pathlib import Path

ROOT = next((p for p in (Path.cwd().resolve(), *Path.cwd().resolve().parents)
             if (p / "evaluasi_set_luar.py").is_file()), None)
if ROOT is None:
    sys.exit("Jalankan dari akar proyek VERIDIX.")
NB = ROOT / "notebooks"
FILES = {
    "03": NB / "03_pengujian_inferensi_lokal.ipynb",
    "06": NB / "06_laporan_evaluasi_veridix.ipynb",
    "07": NB / "07_uji_sistem_manual.ipynb",
}


def text_of(cell):
    s = cell["source"]
    return s if isinstance(s, str) else "".join(s)


def set_src(cell, text):
    lines = text.split("\n")
    cell["source"] = [l + "\n" for l in lines[:-1]] + ([lines[-1]] if lines[-1] else [])
    if cell["cell_type"] == "code":
        cell["outputs"] = []
        cell["execution_count"] = None


def idx(nb, cid):
    for i, c in enumerate(nb["cells"]):
        if c.get("id") == cid:
            return i
    raise KeyError(f"sel {cid} tidak ditemukan")


def replace(nb, cid, old, new, marker, log):
    cell = nb["cells"][idx(nb, cid)]
    t = text_of(cell)
    if marker in t:
        log.append(f"  = {cid}: sudah ditambal ({marker})")
        return
    if t.count(old) != 1:
        raise ValueError(f"{cid}: jangkar ditemukan {t.count(old)}x (harus 1x): {old[:60]!r}")
    set_src(cell, t.replace(old, new))
    log.append(f"  ~ {cid}: diubah ({marker})")


def rewrite(nb, cid, new, marker, log):
    cell = nb["cells"][idx(nb, cid)]
    if marker in text_of(cell):
        log.append(f"  = {cid}: sudah ditambal ({marker})")
        return
    set_src(cell, new)
    log.append(f"  ~ {cid}: ditulis ulang ({marker})")


def new_cell(kind, cid, text):
    c = {"cell_type": kind, "id": cid, "metadata": {}, "source": []}
    if kind == "code":
        c["execution_count"] = None
        c["outputs"] = []
    set_src(c, text)
    return c


def insert_after(nb, after, cells, log):
    if any(c.get("id") == cells[0]["id"] for c in nb["cells"]):
        log.append(f"  = sisipan {cells[0]['id']}: sudah ada")
        return
    i = idx(nb, after)
    nb["cells"][i + 1:i + 1] = cells
    log.append(f"  + {len(cells)} sel disisipkan setelah {after}")


# ---------------------------------------------------------------- notebook 07
MD_BACKEND = r'''### Langkah 0 — pastikan backend uji merespons

Pemeriksaan ke `127.0.0.1:8000` sebelumnya ditolak, jadi cek ini dikerjakan lebih dulu. Sakelar `RUN_BACKEND_CHECK` hanya mengirim dua permintaan GET **tanpa token** (`/auth/me`, `/users/history`) ke alamat loopback. Status 401/403 sudah cukup: yang diuji adalah apakah server menjawab, bukan login. Notebook tidak menyalakan server; jalankan backend uji di terminal terpisah dengan database uji (bukan database akun pribadi), lalu jalankan sel ini. Galat koneksi dicatat **terblokir**; status HTTP 5xx dicatat **gagal**.'''

CODE_BACKEND = r'''# [patch-backend]
import socket
import urllib.error
import urllib.parse
import urllib.request

BACKEND_URL = "http://127.0.0.1:8000"
BACKEND_PATHS = ("/auth/me", "/users/history")


def run_backend_check(base_url=BACKEND_URL, timeout=5):
    key = "preflight:backend"
    if urllib.parse.urlparse(base_url).hostname not in ("127.0.0.1", "localhost"):
        raise ValueError("Cek backend hanya untuk alamat loopback.")
    # ProxyHandler kosong: permintaan loopback tidak boleh lewat proxy sistem.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    hasil = {}
    for path in BACKEND_PATHS:
        request = urllib.request.Request(base_url + path, method="GET")
        try:
            with opener.open(request, timeout=timeout) as response:
                hasil[path] = response.status
        except urllib.error.HTTPError as exc:
            hasil[path] = exc.code
        except (urllib.error.URLError, socket.timeout, OSError) as exc:
            hasil[path] = type(getattr(exc, "reason", exc)).__name__
    kode = [v for v in hasil.values() if isinstance(v, int)]
    if len(kode) < len(hasil):
        status = "terblokir"
    elif any(v >= 500 for v in kode):
        status = "gagal"
    else:
        status = "lulus"
    observed = "; ".join(f"GET {p} -> {v}" for p, v in hasil.items())
    evidence = f"urllib GET tanpa token ke {base_url}; tanpa login, deteksi, atau penulisan data."
    return record_case(key, status, observed, evidence)


RUN_BACKEND_CHECK = False
if RUN_BACKEND_CHECK:
    run_backend_check()
else:
    print("Cek backend belum dijalankan. Setel RUN_BACKEND_CHECK = True setelah backend uji menyala.")'''

BUKTI_HELPER = r'''def bukti_browser(browser, catatan):
    # Mengisi evidence: tanggal, commit, dan peramban dicatat otomatis.
    sha, kotor = git_context()
    sufiks = "+dirty" if kotor else ""
    return f"{now_iso()}; commit={sha[:12]}{sufiks}; browser={browser}; {catatan}"


BROWSER_OBSERVATIONS = []
RECORD_BROWSER_OBSERVATIONS = False
'''

GUARD_NEW = r'''    batch_key = json.dumps(BROWSER_OBSERVATIONS, sort_keys=True, ensure_ascii=False)
    sudah = STATE.setdefault("browser_batches", set())
    if batch_key in sudah:
        print("Batch observasi ini sudah dicatat; ubah isinya atau setel sakelar ke False.")
    else:
        for entry in BROWSER_OBSERVATIONS:
            record_case("browser:" + entry["case_id"], entry["status"],
                        entry.get("observed", ""), entry.get("evidence", ""))
        sudah.add(batch_key)
'''


def patch07(nb, log):
    replace(nb, "s07-004",
            '    "guest": "Halaman utama terlihat; analisis/unggah tamu meminta login tanpa mengirim deteksi.",\n',
            '    "guest": "Halaman utama terlihat; analisis/unggah tamu meminta login tanpa mengirim deteksi.",\n'
            '    "session": "Login akun uji berhasil; /auth/me dan /users/history menerima respons dengan token akun uji; logout mengembalikan status tamu.",  # [patch-sesi]\n',
            "[patch-sesi]", log)
    old = '    "preflight:ocr": ("preflight", "Pemeriksaan tanpa inferensi menerima 8 gambar/hash/transkripsi, dua ID per sel dari manifest 40 klaim."),\n'
    replace(nb, "s07-004", old,
            old + '    "preflight:backend": ("preflight", "Backend uji di 127.0.0.1:8000 menjawab GET tanpa token pada /auth/me dan /users/history dengan status HTTP (bukan galat koneksi); tanpa login, deteksi, atau penulisan data."),  # [patch-backend]\n',
            "[patch-backend]", log)
    replace(nb, "s07-013",
            "analisis klaim → riwayat → feedback.",
            "analisis klaim → LIME → muat ulang riwayat → feedback. Pastikan teks yang tersimpan adalah versi setelah suntingan OCR, dan setelah login `/auth/me` serta `/users/history` mendapat respons (kasus `session`).",
            "(kasus `session`)", log)
    insert_after(nb, "s07-013", [new_cell("markdown", "s07-013a", MD_BACKEND),
                                 new_cell("code", "s07-013b", CODE_BACKEND)], log)
    replace(nb, "s07-014",
            "BROWSER_OBSERVATIONS = []\nRECORD_BROWSER_OBSERVATIONS = False\n",
            BUKTI_HELPER, "def bukti_browser", log)
    replace(nb, "s07-014",
            '    for entry in BROWSER_OBSERVATIONS:\n'
            '        record_case("browser:" + entry["case_id"], entry["status"],\n'
            '                    entry.get("observed", ""), entry.get("evidence", ""))\n',
            GUARD_NEW, "browser_batches", log)


# ---------------------------------------------------------------- notebook 03
BATAS = r'''# [patch-batas] Kasus uji batas kata/token, dibangun otomatis dari kalimat dasar.
_kata_dasar = contoh_kasus["politik_rekaan"]["teks"].rstrip(".").split()


def _teks_n_kata(n):
    kata = []
    while len(kata) < n:
        kata.extend(_kata_dasar)
    return " ".join(kata[:n]) + "."


contoh_kasus.update({
    "tepat_60_kata": {
        "teks": _teks_n_kata(60),
        "harapan": "Tepat 60 kata: catat apakah lolos validasi; jika dinilai, periksa kolom terpotong. Tanpa label kebenaran.",
    },
    "lewat_60_kata": {
        "teks": _teks_n_kata(61),
        "harapan": "61 kata: bandingkan dengan kasus 60 kata dan catat perbedaan perlakuan apa adanya. Tanpa label kebenaran.",
    },
    "angka_banyak_token": {
        "teks": " ".join(_kata_dasar + [str(1000003 * (i + 7)) for i in range(45)]) + ".",
        "harapan": "60 kata berisi banyak angka agar token mungkin melewati 128: dengan model, periksa terpotong dan diagnostik pemotongan. Jumlah token tidak dapat dipastikan tanpa tokenizer.",
    },
})
kasus_terpilih = "politik_rekaan"
'''

MD_SEMUA = r'''### 2b. Regresi struktural semua contoh tanpa model

Menjalankan validasi dan guardrail untuk seluruh `contoh_kasus` sekaligus, tanpa tokenizer atau checkpoint. Kolom `sesuai_harapan` hanya diisi untuk kasus yang harapannya sudah tertulis di notebook ini; `False` berarti periksa kode, belum tentu ada bug. Ini bukan prediksi label.'''

CODE_SEMUA = r'''# [patch-pratinjau-semua]
HARAPAN_STRUKTURAL = {  # (validasi_ok, dalam_domain)
    "politik_rekaan": (True, True),
    "terlalu_pendek": (False, None),
    "luar_domain": (True, False),
}
baris = []
for nama, isi in contoh_kasus.items():
    v = validate_input_text(isi["teks"])
    dom = topik = None
    if v["ok"]:
        dom, topik, _ = check_political_domain(v["text"])
    harapan = HARAPAN_STRUKTURAL.get(nama)
    baris.append({
        "kasus": nama,
        "jumlah_kata": len(isi["teks"].split()),
        "validasi_ok": v["ok"],
        "alasan": v.get("reason"),
        "dalam_domain": dom,
        "topik": topik,
        "sesuai_harapan": None if harapan is None else (v["ok"], dom) == harapan,
    })
tabel_struktural = pd.DataFrame(baris)
display(tabel_struktural)'''


def patch03(nb, log):
    replace(nb, "input-manual", 'kasus_terpilih = "politik_rekaan"\n', BATAS, "[patch-batas]", log)
    replace(nb, "pratinjau-input",
            '    "validasi_input_ok": validasi_input["ok"],\n',
            '    "jumlah_kata_input": len(teks_manual.split()),\n'
            '    "jumlah_kata_praproses": len(teks_pratinjau.split()) if teks_pratinjau else None,\n'
            '    "validasi_input_ok": validasi_input["ok"],\n',
            "jumlah_kata_input", log)
    insert_after(nb, "pratinjau-input", [new_cell("markdown", "pratinjau-semua-md", MD_SEMUA),
                                         new_cell("code", "pratinjau-semua", CODE_SEMUA)], log)
    replace(nb, "jalankan-lime",
            'display(pd.DataFrame([catatan_lime]))\nif catatan_lime["status_run"] == "selesai":\n',
            'display(pd.DataFrame([catatan_lime]))\n'
            'if catatan_lime["status_run"] in ("gagal", "tidak_tersedia") and hasil is not None:\n'
            '    display(Markdown(f"Penjelasan tidak tersedia, tetapi hasil klasifikasi awal tetap berlaku: "\n'
            '                     f"status **{hasil.get(\'status\')}**, label **{hasil.get(\'label\')}**."))\n'
            'if catatan_lime["status_run"] == "selesai":\n',
            "hasil klasifikasi awal tetap berlaku", log)


# ---------------------------------------------------------------- notebook 06
RUN_LIST = r'''RUN_SISTEM = ""  # Isi nama berkas dari tabel di bawah.  # [patch-run-sistem]

import subprocess
from collections import Counter


def _head_git():
    try:
        return subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True,
                              text=True, encoding="utf-8", errors="replace",
                              timeout=10, check=True).stdout.strip()
    except Exception:
        return None


HEAD_SAAT_INI = _head_git()
folder_run_sistem = ROOT / "reports"
daftar_run_sistem = sorted(
    p.name for p in folder_run_sistem.glob("uji_sistem_manual_*.json")
    if not p.is_symlink() and p.is_file()
)
if not daftar_run_sistem:
    print("Laporan uji sistem belum tersedia.")
else:
    ringkas_run = []
    for nama in daftar_run_sistem:
        try:
            lap = json.loads((folder_run_sistem / nama).read_text(encoding="utf-8-sig"))
            hitung = Counter(c["status"] for c in lap["cases"])
            commit = str(lap.get("git_commit", ""))
            ringkas_run.append({
                "berkas": nama, "mulai": lap.get("started_at"), "git_commit": commit[:12],
                "sama_dengan_HEAD": (commit == HEAD_SAAT_INI) if HEAD_SAAT_INI else pd.NA,
                "git_dirty": lap.get("git_dirty", pd.NA),
                **{s: hitung.get(s, 0) for s in ("lulus", "gagal", "terblokir", "belum_dijalankan")},
            })
        except (OSError, ValueError, KeyError, TypeError) as exc:
            ringkas_run.append({"berkas": nama, "mulai": f"GALAT: {type(exc).__name__}"})
    display(pd.DataFrame(ringkas_run))
    print("Pilih satu berkas dan catat alasannya. Run lama yang gagal tetap dipertahankan; jangan memilih hanya yang paling hijau.")'''

MD_OVERLAP = r'''#### Pemeriksaan tumpang tindih arsip diagnostik dan manifest pilot

Klaim yang sudah diamati pada arsip diagnostik delapan klaim tidak boleh dihitung sebagai sampel pilot baru. Sel berikut hanya membandingkan ID, ID kelompok, dan teks (bila kolomnya ada). ID yang sama dengan teks berbeda berarti penamaan dipakai ulang dan berisiko tertukar saat penggabungan; teks atau kelompok yang sama berarti klaim itu sudah teramati dan harus dikeluarkan dari pilot atau ditandai diagnostik.'''

CODE_OVERLAP = r'''# [patch-tumpang-tindih]
def _norm(x):
    return " ".join(str(x).casefold().split())


if not MANIFEST_TEKS.is_file():
    display(Markdown("Manifest kandidat pilot belum tersedia; pemeriksaan tumpang tindih dilewati."))
else:
    try:
        kandidat_pilot = baca_csv(MANIFEST_TEKS)
        perlu(kandidat_pilot, ["id", "group_id"], "manifest pilot")
        id_sama = sorted(set(kandidat_pilot["id"]) & set(diagnostik["id"]))
        grup_pilot = set(kandidat_pilot["group_id"].str.strip().str.casefold()) - {""}
        grup_diag = set(diagnostik["group_id"].str.strip().str.casefold()) - {""}
        grup_sama = sorted(grup_pilot & grup_diag)
        teks_diperiksa = "text" in kandidat_pilot.columns and "text" in diagnostik.columns
        teks_sama, id_teks_beda = [], []
        if teks_diperiksa:
            peta = dict(zip(kandidat_pilot["id"], kandidat_pilot["text"].map(_norm)))
            semua_teks = set(peta.values())
            teks_sama = [i for i, t in zip(diagnostik["id"], diagnostik["text"]) if _norm(t) in semua_teks]
            id_teks_beda = [i for i, t in zip(diagnostik["id"], diagnostik["text"])
                            if i in peta and peta[i] != _norm(t)]
        display(pd.DataFrame([{
            "n_id_sama": len(id_sama), "n_group_id_sama": len(grup_sama),
            "n_teks_sama": len(teks_sama) if teks_diperiksa else pd.NA,
            "n_id_sama_teks_beda": len(id_teks_beda) if teks_diperiksa else pd.NA,
            "kolom_teks_tersedia": teks_diperiksa,
        }]))
        for nama, nilai in (("ID sama", id_sama), ("group_id sama", grup_sama),
                            ("teks sama (ID diagnostik)", teks_sama),
                            ("ID sama, teks berbeda", id_teks_beda)):
            if nilai:
                print(f"{nama}: {nilai}")
        if teks_sama or grup_sama:
            display(Markdown("**Ada klaim yang sama dengan arsip diagnostik.** Keluarkan dari pilot atau tandai sebagai diagnostik."))
        elif id_teks_beda or id_sama:
            display(Markdown("**ID dipakai ulang untuk isi berbeda.** Ganti penamaan salah satu arsip agar tidak tertukar."))
        else:
            display(Markdown("Tidak ada tumpang tindih pada ID, kelompok, atau teks yang dapat diperiksa. Ini tidak membuktikan independensi semantik."))
    except (OSError, ValueError, KeyError) as exc:
        display(Markdown(f"**GALAT pemeriksaan tumpang tindih:** {exc}"))'''


def patch06(nb, log):
    rewrite(nb, "pilih-run-sistem", RUN_LIST, "[patch-run-sistem]", log)
    replace(nb, "tabel-run-sistem",
            '        "mulai": awal, "git_commit": commit, "git_dirty": laporan.get("git_dirty", pd.NA),\n',
            '        "mulai": awal, "git_commit": commit, "git_dirty": laporan.get("git_dirty", pd.NA),\n'
            '        "sama_dengan_HEAD_saat_ini": (commit == globals().get("HEAD_SAAT_INI")) if globals().get("HEAD_SAAT_INI") else pd.NA,\n'
            '        "notebook_sha256_tercatat": laporan.get("notebook_sha256"),\n',
            "sama_dengan_HEAD_saat_ini", log)
    replace(nb, "tabel-run-sistem",
            "    display(tabel)\n",
            "    display(tabel)\n"
            '    if globals().get("HEAD_SAAT_INI") and commit != HEAD_SAAT_INI:\n'
            '        display(Markdown("**Perhatian:** run ini dibuat pada commit berbeda dari HEAD saat ini; jalankan ulang tes terkait perbaikan terbaru bila dipakai sebagai bukti."))\n',
            "berbeda dari HEAD saat ini", log)
    insert_after(nb, "opsional-teks", [new_cell("markdown", "tumpang-tindih-md", MD_OVERLAP),
                                       new_cell("code", "tumpang-tindih", CODE_OVERLAP)], log)


PATCHERS = {"03": patch03, "06": patch06, "07": patch07}


def main():
    hasil, log_all = {}, []
    for kode, path in FILES.items():
        if not path.is_file():
            sys.exit(f"Tidak ada: {path}")
        nb = json.loads(path.read_text(encoding="utf-8"))
        nb2, log = copy.deepcopy(nb), [f"Notebook {kode}: {path.name}"]
        try:
            PATCHERS[kode](nb2, log)
        except (KeyError, ValueError) as exc:
            print("\n".join(log))
            sys.exit(f"BATAL, tidak ada berkas ditulis. Sebab: {exc}")
        hasil[kode] = (path, nb, nb2)
        log_all += log
    print("\n".join(log_all))
    for kode, (path, lama, baru) in hasil.items():
        if lama == baru:
            continue
        cadangan = path.with_suffix(".ipynb.bak_sebelum_tambalan")
        if not cadangan.exists():
            shutil.copy2(path, cadangan)
        path.write_text(json.dumps(baru, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print("Ditulis:", path.name)
    print("Selesai. Buka notebook, Restart Kernel, lalu Run All (semua sakelar tetap False).")


if __name__ == "__main__":
    main()