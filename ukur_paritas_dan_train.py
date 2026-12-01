"""
Skrip Pengukuran Paritas Validation (708 Keputusan) dan Evaluasi Train (1.660 Data).
Menggunakan jalur murni BackendIndoBERT.seed_probs_each() tanpa guardrail.
Menghasilkan reports/prediksi_train.csv dan audit paritas permanen.
"""
from pathlib import Path
from datetime import datetime
import csv
import hashlib
import json
import re
import subprocess
import time
import pandas as pd
from sklearn.metrics import f1_score

ROOT = Path(__file__).resolve().parent
LOG_TRAINING_JSON = ROOT / "log_training.json"
VAL_CSV = ROOT / "data/processed_v2/val.csv"
TRAIN_CSV = ROOT / "data/processed_v2/train.csv"
PREDIKSI_VAL_DEV_CSV = ROOT / "prediksi_val_dev.csv"
OUTPUT_TRAIN_PRED = ROOT / "reports/prediksi_train.csv"
REPORTS_DIR = ROOT / "reports"

def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def git_context():
    try:
        commit = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True,
            text=True, encoding="utf-8", timeout=10, check=True
        ).stdout.strip()
        dirty = subprocess.run(
            ["git", "status", "--porcelain"], cwd=ROOT, capture_output=True,
            text=True, encoding="utf-8", timeout=10, check=True
        ).stdout != ""
        return commit, dirty
    except Exception:
        return "unknown", True

def biner(series):
    return pd.to_numeric(series.astype(str).str.strip(), errors="raise").astype(int)

def main():
    print("=== 1. VERIFIKASI INTEGRITAS DATA SUMBER DENGAN LOG ===")
    if not LOG_TRAINING_JSON.is_file():
        raise FileNotFoundError(f"log_training.json tidak ditemukan: {LOG_TRAINING_JSON}")
    
    log = json.loads(LOG_TRAINING_JSON.read_text(encoding="utf-8-sig"))
    data_hash = log.get("data_hash", {})
    
    val_hash = sha256_file(VAL_CSV)
    train_hash = sha256_file(TRAIN_CSV)
    
    if val_hash != data_hash.get("val.csv"):
        raise ValueError(f"Hash val.csv ({val_hash[:12]}) TIDAK COCOK dengan log pelatihan!")
    if train_hash != data_hash.get("train.csv"):
        raise ValueError(f"Hash train.csv ({train_hash[:12]}) TIDAK COCOK dengan log pelatihan!")
    print("✓ Hash data/processed_v2/val.csv cocok dengan log.")
    print("✓ Hash data/processed_v2/train.csv cocok dengan log.\n")

    print("=== 2. MEMUAT BACKEND INDOBERT (3 SEED) ===")
    from src.ml.inference import get_predictor
    penilai = get_predictor()
    backend = getattr(penilai, "backend", None)
    if backend is None or not hasattr(backend, "seed_probs_each"):
        raise RuntimeError("BackendIndoBERT tidak memiliki metode seed_probs_each().")

    seeds = [int(s) for s in getattr(backend, "seeds", [42, 123, 999])]
    audit_backend = getattr(backend, "audit", {}) or {}
    device = str(getattr(backend, "device", "cpu"))
    print(f"Backend siap: seeds={seeds}, device={device}, MAX_LEN={getattr(backend, 'max_len', 128)}")
    print(f"Revisi dasar: {audit_backend.get('base_revision')}\n")

    # --- 3. UJI PARITAS VALIDASI (708 KEPUTUSAN) ---
    print("=== 3. UJI PARITAS VALIDATION (236 Data x 3 Seed = 708 Keputusan) ===")
    df_val_teks = pd.read_csv(VAL_CSV, dtype=str)
    df_val_dev = pd.read_csv(PREDIKSI_VAL_DEV_CSV, dtype=str)
    df_val_arsip = df_val_dev[df_val_dev["split"] == "val"].copy().reset_index(drop=True)

    if len(df_val_teks) != 236 or len(df_val_arsip) != 236:
        raise ValueError(f"Jumlah validation tidak konsisten: teks={len(df_val_teks)}, arsip={len(df_val_arsip)}")

    # Gabungkan berdasarkan ID untuk memastikan teks dan prediksi arsip sinkron
    df_val_merged = df_val_teks.merge(df_val_arsip, on="id", suffixes=("_teks", "_arsip"))
    if len(df_val_merged) != 236:
        raise ValueError(f"Gagal mencocokkan ID validation: hasil merge {len(df_val_merged)} baris.")

    # Verifikasi label cocok
    if not df_val_merged["label_teks"].equals(df_val_merged["label_arsip"]):
        raise ValueError("Label pada val.csv berbeda dengan label pada prediksi_val_dev.csv!")

    mismatches = []
    cocok_per_seed = {s: 0 for s in seeds}
    mulai_val = time.perf_counter()

    for idx, row in df_val_merged.iterrows():
        teks = row["text"]
        probs = backend.seed_probs_each(teks)
        
        for s in seeds:
            prob = float(probs.get(s) if s in probs else probs.get(str(s)))
            pred_sekarang = 1 if prob >= 0.5 else 0
            pred_arsip = int(float(row[f"pred_ce_{s}"]))
            
            if pred_sekarang == pred_arsip:
                cocok_per_seed[s] += 1
            else:
                mismatches.append({
                    "id": row["id"], "seed": s, "pred_sekarang": pred_sekarang,
                    "pred_arsip": pred_arsip, "prob": prob
                })

    total_cocok = sum(cocok_per_seed.values())
    total_keputusan = 236 * len(seeds)

    for s in seeds:
        print(f"  Seed {s:3d}: {cocok_per_seed[s]}/236 cocok")
    print(f"Total kecocokan: {total_cocok}/{total_keputusan} ({total_cocok/total_keputusan*100:.2f}%)")

    if total_cocok != total_keputusan:
        print(f"\n[GALAT PARITAS] Ditemukan {len(mismatches)} perbedaan keputusan!")
        print("Sampel ketidakcocokan:", mismatches[:5])
        raise RuntimeError("Uji paritas validation GAGAL! Checkpoint di memori tidak identik dengan arsip. Pengujian dihentikan.")

    durasi_val = time.perf_counter() - mulai_val
    print(f">>> [LULUS] 708/708 keputusan validation identik 100%! ({durasi_val:.2f} detik) <<<\n")

    # --- 4. EVALUASI DATA TRAIN (1.660 DATA) ---
    print("=== 4. EVALUASI TRAIN DATASET (1.660 Data x 3 Seed = 4.980 Keputusan) ===")
    df_train = pd.read_csv(TRAIN_CSV, dtype=str)
    if len(df_train) != 1660:
        raise ValueError(f"Jumlah baris train.csv bukan 1.660, melainkan {len(df_train)}")

    mulai_train = time.perf_counter()
    train_results = []

    print("Mengevaluasi 1.660 teks train melalui backend...")
    for idx, row in df_train.iterrows():
        teks = row["text"]
        probs = backend.seed_probs_each(teks)
        
        entry = {
            "id": row["id"],
            "label": row["label"].strip(),
        }
        for s in seeds:
            prob = float(probs.get(s) if s in probs else probs.get(str(s)))
            entry[f"prob_ce_{s}"] = round(prob, 6)
            entry[f"pred_ce_{s}"] = 1 if prob >= 0.5 else 0
            
        train_results.append(entry)

        if (idx + 1) % 400 == 0 or (idx + 1) == 1660:
            elapsed = time.perf_counter() - mulai_train
            print(f"  Diproses: {idx + 1}/1.660 data ({elapsed:.1f}s | {(idx+1)/elapsed:.1f} teks/s)")

    # Simpan hasil prediksi train ke reports/prediksi_train.csv
    df_pred_train = pd.DataFrame(train_results)
    OUTPUT_TRAIN_PRED.parent.mkdir(parents=True, exist_ok=True)
    df_pred_train.to_csv(OUTPUT_TRAIN_PRED, index=False, encoding="utf-8-sig")
    train_pred_hash = sha256_file(OUTPUT_TRAIN_PRED)
    print(f"\n✓ Hasil tersimpan di: {OUTPUT_TRAIN_PRED.relative_to(ROOT)}")
    print(f"✓ SHA-256 prediksi train: {train_pred_hash}\n")

    # --- 5. REKAPITULASI METRIK & AUDIT LOG ---
    print("=== 5. REKAP METRIK MACRO-F1 PER SEED ===")
    y_true_train = biner(df_pred_train["label"])
    y_true_val = biner(df_val_merged["label_teks"])
    
    ringkasan_metrik = []
    for s in seeds:
        # Train
        y_pred_tr = biner(df_pred_train[f"pred_ce_{s}"])
        f1_tr = f1_score(y_true_train, y_pred_tr, average="macro")
        acc_tr = (y_true_train == y_pred_tr).mean()
        
        # Validation
        y_pred_vl = biner(df_val_merged[f"pred_ce_{s}"])
        f1_vl = f1_score(y_true_val, y_pred_vl, average="macro")
        acc_vl = (y_true_val == y_pred_vl).mean()

        ringkasan_metrik.append({
            "seed": s,
            "train_acc_persen": round(acc_tr * 100, 4),
            "train_macro_f1_persen": round(f1_tr * 100, 4),
            "val_acc_persen": round(acc_vl * 100, 4),
            "val_macro_f1_persen": round(f1_vl * 100, 4),
        })

    df_ringkasan = pd.DataFrame(ringkasan_metrik)
    print(df_ringkasan.to_string(index=False))

    # Simpan berkas audit paritas JSON permanen
    commit, dirty = git_context()
    audit_payload = {
        "schema_version": 1,
        "recorded_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "git_commit": commit,
        "git_dirty": dirty,
        "val_csv_sha256": val_hash,
        "train_csv_sha256": train_hash,
        "prediksi_train_sha256": train_pred_hash,
        "parity_validation": {
            "total_decisions": total_keputusan,
            "matched_decisions": total_cocok,
            "status": "PASS_708_OF_708"
        },
        "checkpoint_audit": audit_backend,
        "metrics": ringkasan_metrik
    }

    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    audit_path = REPORTS_DIR / f"audit_paritas_train_{stamp}.json"
    audit_path.write_text(json.dumps(audit_payload, indent=2), encoding="utf-8")
    print(f"\n✓ Bukti audit paritas tersimpan di: {audit_path.relative_to(ROOT)}")
    print("=== SELESAI DENGAN SUKSES ===")

if __name__ == "__main__":
    main()