"""Uji alur evaluasi per seed pada split validation beku."""

from datetime import datetime
import json
import os
from statistics import mean, stdev
from time import perf_counter

import numpy as np
from scipy.stats import binomtest
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score

from ukur_paritas_dan_train import (
    BATCH_CPU, LOG_TRAINING_JSON, PREDIKSI_VAL_DEV_CSV, REPORTS_DIR, ROOT,
    THREAD_CPU, TRAIN_CSV, VAL_CSV, baca_referensi_val, baca_split, biner,
    git_context, sha256,
)


def prediksi_baseline(train, val):
    # Parameter yang dicatat di Colab 02, Bagian 9.
    tfidf = TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True)
    model = LogisticRegression(max_iter=2000, random_state=0)
    model.fit(tfidf.fit_transform(train["text"]), biner(train["label"]))
    return model.predict(tfidf.transform(val["text"]))


def evaluasi_seed(label, pred, baseline):
    benar = pred == label
    baseline_benar = baseline == label
    hanya_indobert = int(np.count_nonzero(benar & ~baseline_benar))
    hanya_baseline = int(np.count_nonzero(~benar & baseline_benar))
    diskordan = hanya_indobert + hanya_baseline
    p = float(binomtest(hanya_indobert, diskordan, 0.5).pvalue) if diskordan else 1.0
    selisih = (hanya_indobert - hanya_baseline) * 100 / len(label)
    return {
        "correct": int(benar.sum()),
        "accuracy_percent": float(100 * benar.mean()),
        "macro_f1_percent": float(100 * f1_score(label, pred, average="macro")),
        "mcnemar_exact": {
            "indobert_only_correct": hanya_indobert,
            "baseline_only_correct": hanya_baseline,
            "p_value": p,
            "accuracy_gain_pp": selisih,
            "meets_protocol_criterion": p < 0.05 and selisih > 4,
        },
    }


def main():
    mulai = perf_counter()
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
    label = biner(val["label"])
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
    baseline_pred = prediksi_baseline(train, val)
    baseline_benar = int(np.count_nonzero(baseline_pred == label))
    print(f"Baseline TF-IDF + LR: {baseline_benar}/{len(val)} benar", flush=True)

    hasil = val[["id", "label"]].copy()
    hasil["label"] = label
    hasil["pred_baseline"] = baseline_pred
    metrik = []
    for seed in il.SEEDS:
        print(f"Menilai validation dengan seed {seed} ({perangkat}, batch {batch})", flush=True)
        model = il.load_ckpt(model_paths[seed], revision=EXPECTED_BASE_REVISION)
        pred, prob = il.predict_texts(
            model, val["text"], batch=batch, revision=EXPECTED_BASE_REVISION,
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
        cocok = int(np.count_nonzero(pred == referensi[seed]))
        metrik.append({
            "seed": seed, "matched_archive": cocok,
            **evaluasi_seed(label, pred, baseline_pred),
        })
        print(f"  Paritas {cocok}/{len(val)} | benar {metrik[-1]['correct']}/{len(val)}", flush=True)

    ringkasan = {}
    for nama in ("accuracy_percent", "macro_f1_percent"):
        nilai = [row[nama] for row in metrik]
        ringkasan[nama] = {"mean": mean(nilai), "sample_std": stdev(nilai)}
    total = len(val) * len(il.SEEDS)
    cocok = sum(row["matched_archive"] for row in metrik)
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
            "text_pipeline": pipeline_sha, "checkpoint_per_seed": checkpoint_sha,
            "evaluator": sha256_file(__file__), "inference_helper": sha256_file(il.__file__),
        },
        "configuration": {
            "model": il.MODEL_NAME, "base_and_tokenizer_revision": EXPECTED_BASE_REVISION,
            "seeds": il.SEEDS, "max_len": il.MAX_LEN, "decision": "logits_argmax_per_seed",
            "device": perangkat, "batch_size": batch, "torch_threads": il.torch.get_num_threads(),
            "torch": str(il.torch.__version__), "transformers": transformers.__version__,
            "scikit_learn": sklearn.__version__,
        },
        "n": len(val),
        "parity": {"matched": cocok, "total": total, "passed": cocok == total},
        "baseline_correct": baseline_benar,
        "metrics_per_seed": metrik,
        "summary": ringkasan,
        "predictions": hasil.to_dict(orient="records"),
        "duration_seconds": perf_counter() - mulai,
    }
    data = json.dumps(audit, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    path = REPORTS_DIR / f"uji_evaluator_validation_{sekarang:%Y%m%d_%H%M%S_%f}.json"
    with path.open("x", encoding="utf-8") as file:
        file.write(data)
    print(f"Paritas {cocok}/{total}. Laporan: {path.relative_to(ROOT)}", flush=True)
    for nama, hasil_metrik in ringkasan.items():
        print(f"  {nama}: {hasil_metrik['mean']:.4f} ± {hasil_metrik['sample_std']:.4f}", flush=True)
    if cocok != total:
        raise RuntimeError("Paritas validation gagal. Perbedaan tercatat di laporan.")


if __name__ == "__main__":
    main()
