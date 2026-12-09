"""Ukur paritas validation, lalu nilai split train dengan checkpoint CE beku."""

from datetime import datetime
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import json
import os
import subprocess
import time

import numpy as np
import pandas as pd
from sklearn.metrics import f1_score


ROOT = Path(__file__).resolve().parent
LOG_TRAINING_JSON = ROOT / "log_training.json"
VAL_CSV = ROOT / "data/processed_v2/val.csv"
TRAIN_CSV = ROOT / "data/processed_v2/train.csv"
PREDIKSI_VAL_DEV_CSV = ROOT / "prediksi_val_dev.csv"
OUTPUT_TRAIN_PRED = ROOT / "reports/prediksi_train.csv"
REPORTS_DIR = ROOT / "reports"
BATCH_CPU = 4
THREAD_CPU = 2
AMBANG = 0.5


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def git_context():
    try:
        commit = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True,
            text=True, encoding="utf-8", timeout=10, check=True,
        ).stdout.strip()
        dirty = subprocess.run(
            ["git", "status", "--porcelain"], cwd=ROOT, capture_output=True,
            text=True, encoding="utf-8", timeout=10, check=True,
        ).stdout != ""
        return commit, dirty
    except (OSError, subprocess.SubprocessError):
        return "unknown", True


def biner(series):
    nilai = pd.to_numeric(series, errors="raise")
    if not nilai.isin((0, 1)).all():
        raise ValueError(f"Kolom {series.name} harus berisi nilai biner.")
    return nilai.to_numpy(dtype=np.int8)


def baca_split(path, data_hash, jumlah, *, acuan="log pelatihan"):
    data = path.read_bytes()
    digest = sha256(data)
    if digest != data_hash.get(path.name):
        raise ValueError(f"Hash {path.name} berbeda dari {acuan}.")
    frame = pd.read_csv(BytesIO(data), dtype=str, keep_default_na=False, encoding="utf-8-sig")
    if not {"id", "label", "text"}.issubset(frame.columns):
        raise ValueError(f"Kolom {path.name} tidak lengkap.")
    if (
        len(frame) != jumlah
        or frame["id"].str.strip().eq("").any()
        or frame["id"].duplicated().any()
        or frame["text"].str.strip().eq("").any()
    ):
        raise ValueError(f"Jumlah, ID, atau teks pada {path.name} tidak sah.")
    biner(frame["label"])
    print(f"  {path.name}: {jumlah:,} baris, hash cocok dengan {acuan}.", flush=True)
    return frame, digest


def baca_referensi_val(val, arsip_bytes):
    arsip = pd.read_csv(BytesIO(arsip_bytes), dtype=str, keep_default_na=False, encoding="utf-8-sig")
    arsip_val = arsip.loc[arsip["split"].eq("val")].set_index("id", verify_integrity=True)
    if set(arsip_val.index) != set(val["id"]):
        raise ValueError("ID arsip validation berbeda dari split validation.")
    arsip_val = arsip_val.loc[val["id"]]
    if not np.array_equal(biner(val["label"]), biner(arsip_val["label"])):
        raise ValueError("Label arsip validation berbeda dari split validation.")
    return arsip_val


def nilai_split(backend, frame, batch_size, nama):
    """Setiap baris array adalah satu teks, setiap kolom adalah satu seed."""
    teks = frame["text"].tolist()
    jumlah_seed = len(backend.seeds)
    kelompok_skor = []
    mulai = time.perf_counter()
    interval = 20 if nama == "Validation" else 100
    for awal in range(0, len(teks), batch_size):
        batch = teks[awal:awal + batch_size]
        skor = backend.seed_probs_each(batch)
        if (
            not isinstance(skor, np.ndarray)
            or skor.shape != (len(batch), jumlah_seed)
            or skor.dtype.kind not in "fiu"
            or not np.all(np.isfinite(skor) & (skor >= 0) & (skor <= 1))
        ):
            raise ValueError(f"Skor backend tidak sah pada {nama}, baris {awal + 1}.")
        kelompok_skor.append(skor)
        selesai = awal + len(batch)
        if awal == 0 or selesai == len(teks) or awal // interval != selesai // interval:
            durasi = time.perf_counter() - mulai
            print(f"  {nama}: {selesai}/{len(teks)} teks ({durasi:.1f} detik)", flush=True)
    return np.concatenate(kelompok_skor, axis=0)


def simpan_hasil(frame, audit):
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    audit_path = REPORTS_DIR / f"audit_paritas_train_{stamp}.json"
    with TemporaryDirectory(dir=REPORTS_DIR, prefix=".pengukuran_train_") as directory:
        cache_csv = Path(directory) / "prediksi.csv"
        cache_audit = Path(directory) / "audit.json"
        frame.to_csv(cache_csv, index=False, encoding="utf-8-sig")
        audit["prediksi_train_sha256"] = sha256(cache_csv.read_bytes())
        cache_audit.write_text(json.dumps(audit, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        os.link(cache_csv, OUTPUT_TRAIN_PRED)
        try:
            os.link(cache_audit, audit_path)
        except OSError:
            if OUTPUT_TRAIN_PRED.exists() and os.path.samefile(cache_csv, OUTPUT_TRAIN_PRED):
                OUTPUT_TRAIN_PRED.unlink()
            raise
    return audit_path


def main():
    if os.path.lexists(OUTPUT_TRAIN_PRED):
        raise FileExistsError(f"Laporan {OUTPUT_TRAIN_PRED} sudah ada. Arsipkan sebelum pengukuran ulang.")
    if os.environ.get("VERIDIX_ALLOW_UNVERIFIED") == "1":
        raise RuntimeError("Pengukuran memerlukan verifikasi integritas checkpoint.")

    print("=== 1. VERIFIKASI DATA DAN ARSIP ===", flush=True)
    log_bytes = LOG_TRAINING_JSON.read_bytes()
    log = json.loads(log_bytes.decode("utf-8-sig"))
    val, val_hash = baca_split(VAL_CSV, log["data_hash"], 236)
    train, train_hash = baca_split(TRAIN_CSV, log["data_hash"], 1660)
    arsip_bytes = PREDIKSI_VAL_DEV_CSV.read_bytes()
    arsip_val = baca_referensi_val(val, arsip_bytes)
    label_val = biner(val["label"])

    print("\n=== 2. MEMUAT BACKEND INDOBERT ===", flush=True)
    from src.ml.inference import BackendIndoBERT, MAX_LEN, SEEDS

    if log["terpilih"] != "ce" or log["config"]["SEEDS"] != SEEDS or log["config"]["MAX_LEN"] != MAX_LEN:
        raise ValueError("Konfigurasi CE, seed, atau MAX_LEN berbeda dari log pelatihan.")
    referensi = np.column_stack([biner(arsip_val[f"pred_ce_{seed}"]) for seed in SEEDS])
    backend = BackendIndoBERT()
    if backend.allow_unverified or backend.seeds != SEEDS:
        raise RuntimeError("Verifikasi checkpoint atau urutan seed tidak sesuai.")
    if backend.audit.get("text_pipeline_sha256") != log["data_hash"]["text_pipeline.py"]:
        raise ValueError("Hash pipeline backend berbeda dari log pelatihan.")
    device = str(backend.device)
    batch_size = BATCH_CPU if device == "cpu" else 32
    if device == "cpu":
        backend.torch.set_num_threads(THREAD_CPU)
    print(f"Backend siap: seed={SEEDS}, perangkat={device}, MAX_LEN={MAX_LEN}, batch={batch_size}", flush=True)

    print("\n=== 3. UJI PARITAS VALIDATION ===", flush=True)
    mulai = time.perf_counter()
    skor_val = nilai_split(backend, val, batch_size, "Validation")
    durasi_val = time.perf_counter() - mulai
    pred_val = (skor_val >= AMBANG).astype(np.int8)
    cocok = pred_val == referensi
    jumlah_cocok = int(cocok.sum())
    for j, seed in enumerate(SEEDS):
        print(f"  Seed {seed}: {int(cocok[:, j].sum())}/{len(val)} cocok", flush=True)
    if jumlah_cocok != cocok.size:
        for i, j in np.argwhere(~cocok)[:5]:
            print(f"  ID={val.iloc[i]['id']} seed={SEEDS[j]} baru={pred_val[i,j]} arsip={referensi[i,j]}")
        raise RuntimeError(f"Paritas gagal ({jumlah_cocok}/{cocok.size}); evaluasi train dihentikan.")
    print(f"Paritas lulus: {jumlah_cocok}/{cocok.size} keputusan validation cocok.", flush=True)

    print("\n=== 4. EVALUASI TRAIN ===", flush=True)
    mulai = time.perf_counter()
    skor_train = nilai_split(backend, train, batch_size, "Train")
    durasi_train = time.perf_counter() - mulai
    pred_train = (skor_train >= AMBANG).astype(np.int8)
    hasil = train[["id", "label"]].copy()
    label_train = biner(train["label"])
    metrik = []
    for j, seed in enumerate(SEEDS):
        hasil[f"prob_ce_{seed}"] = skor_train[:, j]
        hasil[f"pred_ce_{seed}"] = pred_train[:, j]
        metrik.append({
            "seed": seed,
            "train_correct": int((pred_train[:, j] == label_train).sum()),
            "train_acc_persen": 100 * float((pred_train[:, j] == label_train).mean()),
            "train_macro_f1_persen": 100 * float(f1_score(label_train, pred_train[:, j], average="macro")),
            "val_correct": int((pred_val[:, j] == label_val).sum()),
            "val_acc_persen": 100 * float((pred_val[:, j] == label_val).mean()),
            "val_macro_f1_persen": 100 * float(f1_score(label_val, pred_val[:, j], average="macro")),
        })

    commit, dirty = git_context()
    audit = {
        "schema_version": 1,
        "recorded_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "git_commit": commit,
        "git_dirty": dirty,
        "training_log_sha256": sha256(log_bytes),
        "prediksi_val_dev_sha256": sha256(arsip_bytes),
        "val_csv_sha256": val_hash,
        "train_csv_sha256": train_hash,
        "checkpoint_audit": backend.audit,
        "runtime": {
            "device": device, "seeds": SEEDS, "max_len": MAX_LEN, "threshold": AMBANG,
            "batch_size": batch_size, "cpu_threads": THREAD_CPU if device == "cpu" else None,
            "mode": "checkpoint_ce_teks_beku_per_seed",
        },
        "parity_validation": {
            "n": len(val), "total_decisions": cocok.size, "matched_decisions": jumlah_cocok,
            "status": "PASS_708_OF_708", "duration_seconds": durasi_val,
        },
        "train_n": len(train),
        "train_duration_seconds": durasi_train,
        "metrics": metrik,
    }
    audit_path = simpan_hasil(hasil, audit)
    print("\n=== 5. HASIL PENGUKURAN ===", flush=True)
    print(pd.DataFrame(metrik).to_string(index=False, float_format=lambda v: f"{v:.4f}"))
    print(f"Prediksi train: {OUTPUT_TRAIN_PRED.relative_to(ROOT)}")
    print(f"SHA-256 prediksi train: {audit['prediksi_train_sha256']}")
    print(f"Audit: {audit_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
