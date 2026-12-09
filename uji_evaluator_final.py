"""Latihan Validation dan evaluasi final LOCKBOX per seed secara lokal."""

import argparse
import csv
from datetime import datetime
from io import StringIO
import json
import os
from pathlib import Path
from statistics import mean, stdev
from time import perf_counter

import numpy as np
from scipy.stats import binomtest
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix, f1_score

from ukur_paritas_dan_train import (
    BATCH_CPU, LOG_TRAINING_JSON, PREDIKSI_VAL_DEV_CSV, REPORTS_DIR, ROOT,
    THREAD_CPU, TRAIN_CSV, VAL_CSV, baca_referensi_val, baca_split, biner,
    git_context, sha256,
)

LOCKBOX_CSV = TRAIN_CSV.parent / "LOCKBOX" / "lockbox.csv"
MANIFEST_CSV = TRAIN_CSV.parent / "MANIFEST_sha256.csv"
LOCKBOX_REPORT_NAME = "evaluasi_lockbox_final.json"


def prediksi_baseline(train, data):
    # Parameter yang dicatat di Colab 02, Bagian 9.
    tfidf = TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True)
    model = LogisticRegression(max_iter=2000, random_state=0)
    model.fit(tfidf.fit_transform(train["text"]), biner(train["label"]))
    return model.predict(tfidf.transform(data["text"]))


def evaluasi_seed(label, pred, baseline):
    benar = pred == label
    baseline_benar = baseline == label
    hanya_indobert = int(np.count_nonzero(benar & ~baseline_benar))
    hanya_baseline = int(np.count_nonzero(~benar & baseline_benar))
    diskordan = hanya_indobert + hanya_baseline
    p = float(binomtest(hanya_indobert, diskordan, 0.5).pvalue) if diskordan else 1.0
    selisih = (hanya_indobert - hanya_baseline) * 100 / len(label)
    tn, fp, fn, tp = map(int, confusion_matrix(label, pred, labels=[0, 1]).ravel())
    return {
        "correct": int(benar.sum()),
        "accuracy_percent": float(100 * benar.mean()),
        "macro_f1_percent": float(100 * f1_score(label, pred, average="macro")),
        "confusion": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
        "recall_hoax_percent": 100 * tp / (tp + fn) if tp + fn else None,
        "specificity_percent": 100 * tn / (tn + fp) if tn + fp else None,
        "mcnemar_exact": {
            "indobert_only_correct": hanya_indobert,
            "baseline_only_correct": hanya_baseline,
            "p_value": p,
            "accuracy_gain_pp": selisih,
            "meets_protocol_criterion": p < 0.05 and selisih > 4,
        },
    }


def verifikasi_latihan(path, audit, n):
    isi = path.read_bytes()
    latihan = json.loads(isi.decode("utf-8-sig"))
    total = n * len(audit["configuration"]["seeds"])
    paritas = {"matched": total, "total": total, "passed": True}
    if (
        latihan.get("scope") != "rehearsal_validation"
        or latihan.get("schema_version") != audit["schema_version"]
        or latihan.get("n") != n or latihan.get("parity") != paritas
        or latihan.get("sha256") != audit["sha256"]
        or latihan.get("configuration") != audit["configuration"]
    ):
        raise ValueError("Laporan latihan harus lulus paritas dengan artefak dan konfigurasi saat ini.")
    return {"file": path.name, "sha256": sha256(isi), "parity": paritas}


def simpan_laporan(path, audit, *, baru=True):
    # Reservasi eksklusif mencegah dua run memakai LOCKBOX bersamaan.
    # Pembaruan atomik mempertahankan hasil seed yang selesai jika proses terhenti.
    tujuan = path if baru else path.with_suffix(".json.tmp")
    isi = json.dumps(audit, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with tujuan.open("x" if baru else "w", encoding="utf-8") as file:
        file.write(isi)
        file.flush()
        os.fsync(file.fileno())
    if not baru:
        tujuan.replace(path)


def main(laporan_validation=None):
    mulai = perf_counter()
    hasil_final = REPORTS_DIR / LOCKBOX_REPORT_NAME if laporan_validation is not None else None
    if hasil_final is not None and hasil_final.exists():
        raise FileExistsError(f"LOCKBOX sudah memiliki catatan pelaksanaan di {hasil_final.name}.")
    if os.environ.get("VERIDIX_ALLOW_UNVERIFIED") == "1":
        raise RuntimeError("Verifikasi integritas checkpoint harus aktif.")
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["DISABLE_SAFETENSORS_CONVERSION"] = "1"

    from src.ml.inference import EXPECTED_BASE_REVISION, EXPECTED_SHA256, sha256_file
    import inferensi_lokal as il
    import sklearn
    import transformers

    log_bytes = LOG_TRAINING_JSON.read_bytes()
    log = json.loads(log_bytes.decode("utf-8-sig"))
    config = log["config"]
    if (
        log["terpilih"] != "ce" or config["SEEDS"] != il.SEEDS
        or config["MAX_LEN"] != il.MAX_LEN or config["MODEL_NAME"] != il.MODEL_NAME
    ):
        raise ValueError("Konfigurasi model berbeda dari log pelatihan.")
    pipeline_sha = sha256_file(ROOT / "text_pipeline.py")
    if pipeline_sha != log["data_hash"]["text_pipeline.py"]:
        raise ValueError("Hash pipeline teks berbeda dari log pelatihan.")

    val, val_sha = baca_split(VAL_CSV, log["data_hash"], 236)
    train, train_sha = baca_split(TRAIN_CSV, log["data_hash"], 1660)
    arsip_bytes = PREDIKSI_VAL_DEV_CSV.read_bytes()
    arsip_val = baca_referensi_val(val, arsip_bytes)
    referensi = {seed: biner(arsip_val[f"pred_ce_{seed}"]) for seed in il.SEEDS}
    model_paths = il.resolve_ckpt_paths()
    if set(model_paths) != set(il.SEEDS):
        raise FileNotFoundError("Ketiga checkpoint CE harus tersedia.")
    checkpoint_sha = {seed: sha256_file(model_paths[seed]) for seed in il.SEEDS}
    if checkpoint_sha != EXPECTED_SHA256:
        raise ValueError("Hash checkpoint berbeda dari referensi model beku.")

    perangkat = str(il.DEVICE)
    batch = BATCH_CPU if perangkat == "cpu" else il.BATCH
    if perangkat == "cpu":
        il.torch.set_num_threads(THREAD_CPU)
    commit, dirty = git_context()
    sekarang = datetime.now().astimezone()
    audit = {
        "schema_version": 1,
        "scope": "rehearsal_validation",
        "recorded_at": sekarang.isoformat(timespec="seconds"),
        "git_commit": commit,
        "git_dirty": dirty,
        "sha256": {
            "train_csv": train_sha, "val_csv": val_sha,
            "training_log": sha256(log_bytes), "archive_predictions": sha256(arsip_bytes),
            "text_pipeline": pipeline_sha,
            "checkpoint_per_seed": {str(seed): digest for seed, digest in checkpoint_sha.items()},
            "evaluator": sha256_file(__file__), "inference_helper": sha256_file(il.__file__),
            "split_reader": sha256_file(ROOT / "ukur_paritas_dan_train.py"),
        },
        "configuration": {
            "model": il.MODEL_NAME, "base_and_tokenizer_revision": EXPECTED_BASE_REVISION,
            "seeds": il.SEEDS, "max_len": il.MAX_LEN, "decision": "logits_argmax_per_seed",
            "device": perangkat, "batch_size": batch, "torch_threads": il.torch.get_num_threads(),
            "torch": str(il.torch.__version__), "transformers": transformers.__version__,
            "scikit_learn": sklearn.__version__,
        },
    }

    data = val
    nama_split = "validation"
    if hasil_final is not None:
        bukti_latihan = verifikasi_latihan(laporan_validation, audit, len(val))
        manifest = MANIFEST_CSV.read_bytes()
        baris_manifest = csv.DictReader(StringIO(manifest.decode("utf-8-sig"), newline=""))
        hash_lockbox, = (
            row["sha256"].lower() for row in baris_manifest
            if row["berkas"].replace("\\", "/") == "LOCKBOX/lockbox.csv"
        )
        data, digest = baca_split(
            LOCKBOX_CSV, {LOCKBOX_CSV.name: hash_lockbox}, 236, acuan="manifest beku",
        )
        nama_split = "LOCKBOX"
        audit.update(
            scope="lockbox_final", status="berjalan", attempted_seeds=[],
            n=len(data), metrics_per_seed=[], validation_rehearsal=bukti_latihan,
            data_file=LOCKBOX_CSV.relative_to(ROOT).as_posix(),
        )
        audit["sha256"].update(
            lockbox_csv=digest, manifest_sha256=sha256(manifest),
            protocol=sha256_file(ROOT / "docs/PROTOKOL_PRAREGISTRASI.md"),
        )
        simpan_laporan(hasil_final, audit)

    try:
        label = biner(data["label"])
        baseline_pred = prediksi_baseline(train, data)
        audit.update(n=len(data), baseline_correct=int(np.count_nonzero(baseline_pred == label)))
        hasil = data[["id", "label"]].copy()
        hasil["label"] = label
        hasil["pred_baseline"] = baseline_pred
        metrik = []
        for seed in il.SEEDS:
            if hasil_final is not None:
                audit["attempted_seeds"].append(seed)
                simpan_laporan(hasil_final, audit, baru=False)
            print(f"Menilai {nama_split} dengan seed {seed} ({perangkat}, batch {batch})", flush=True)
            model = il.load_ckpt(model_paths[seed], revision=EXPECTED_BASE_REVISION)
            pred, prob = il.predict_texts(
                model, data["text"], batch=batch, revision=EXPECTED_BASE_REVISION,
            )
            del model
            if (
                pred.shape != label.shape or prob.shape != label.shape
                or not np.isin(pred, (0, 1)).all()
                or not np.all(np.isfinite(prob) & (prob >= 0) & (prob <= 1))
            ):
                raise ValueError(f"Prediksi seed {seed} tidak sah.")
            hasil[f"pred_ce_{seed}"] = pred
            hasil[f"prob_ce_{seed}"] = prob
            nilai_seed = {"seed": seed, **evaluasi_seed(label, pred, baseline_pred)}
            metrik.append(nilai_seed)
            if hasil_final is None:
                cocok = int(np.count_nonzero(pred == referensi[seed]))
                nilai_seed["matched_archive"] = cocok
                print(f"  Paritas {cocok}/{len(data)} | benar {nilai_seed['correct']}/{len(data)}", flush=True)
            else:
                audit.update(metrics_per_seed=metrik, predictions=hasil.to_dict(orient="records"))
                simpan_laporan(hasil_final, audit, baru=False)

        audit.update(metrics_per_seed=metrik, predictions=hasil.to_dict(orient="records"))
        audit["summary"] = {}
        for nama in ("accuracy_percent", "macro_f1_percent"):
            nilai = [row[nama] for row in metrik]
            audit["summary"][nama] = {"mean": mean(nilai), "sample_std": stdev(nilai)}
        audit["duration_seconds"] = perf_counter() - mulai
        if hasil_final is None:
            total = len(data) * len(il.SEEDS)
            cocok = sum(row["matched_archive"] for row in metrik)
            audit["parity"] = {"matched": cocok, "total": total, "passed": cocok == total}
            path = REPORTS_DIR / f"uji_evaluator_validation_{sekarang:%Y%m%d_%H%M%S_%f}.json"
            simpan_laporan(path, audit)
        else:
            audit["status"] = "selesai"
            audit["completed_at"] = datetime.now().astimezone().isoformat(timespec="seconds")
            path = hasil_final
            simpan_laporan(path, audit, baru=False)
    except (Exception, KeyboardInterrupt) as exc:
        if hasil_final is None:
            raise
        audit.update(status="gagal", error_type=type(exc).__name__, duration_seconds=perf_counter() - mulai)
        simpan_laporan(hasil_final, audit, baru=False)
        raise RuntimeError(f"Evaluasi LOCKBOX terhenti. Lihat {hasil_final.name}.") from None

    print(f"Laporan {nama_split}: {path.relative_to(ROOT)}", flush=True)
    if hasil_final is None and not audit["parity"]["passed"]:
        raise RuntimeError("Paritas validation gagal. Perbedaan tercatat di laporan.")
    for nama, hasil_metrik in audit["summary"].items():
        print(f"  {nama}: {hasil_metrik['mean']:.4f} ± {hasil_metrik['sample_std']:.4f}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--lockbox", type=Path, metavar="LAPORAN_VALIDATION",
        help="Jalankan evaluasi final dengan bukti latihan Validation yang cocok.",
    )
    main(parser.parse_args().lockbox)
