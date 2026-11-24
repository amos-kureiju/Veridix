"""Pemeriksaan manifest pilot dan masukan tokenizer sebelum inferensi."""

from collections import defaultdict
import csv
from datetime import date
from hashlib import sha256
from io import StringIO
import json
import re

import pandas as pd

from src.ml.inference import (
    EXPECTED_BASE_REVISION, EXPECTED_PIPELINE_SHA256, MAX_LEN, MODEL_NAME,
    ROOT_DIR, _pemotongan_kata, sha256_file,
)
from src.utils.input_validation import MIN_WORDS, sanitize_characters, validate_input_text
from src.utils.political_guardrail import check_political_domain
from src.utils.praproses import praproses


GAYA_PILOT = ("formal", "medsos")
KOLOM_PILOT = (
    "group_id", "gaya", "topik", "sumber_klaim", "tanggal_klaim",
    "rujukan", "tanggal_rujukan", "bukti_label",
)
REFERENSI_PILOT = (
    "data/processed_v2/train.csv",
    "data/processed_v2/val.csv",
    "data/processed_v2/dev_test.csv",
    "data/pasangan_ab_terverifikasi.csv",
    "data/pasangan_ab_v2.csv",
    "data/pasangan_ab_v3.csv",
    "data/diagnostik_8_klaim.csv",
)


def validasi_pilot(df):
    for kolom in KOLOM_PILOT:
        if df[kolom].str.strip().eq("").any():
            raise ValueError(f"Kolom pilot {kolom} berisi nilai kosong.")
    if not df["gaya"].isin(GAYA_PILOT).all():
        raise ValueError("Gaya pilot harus formal atau medsos.")
    for kolom in ("tanggal_klaim", "tanggal_rujukan"):
        for nomor, nilai in enumerate(df[kolom], start=1):
            try:
                tanggal = date.fromisoformat(nilai.strip())
            except ValueError:
                raise ValueError(f"Kolom {kolom} pada data ke-{nomor} harus YYYY-MM-DD.") from None
            if tanggal.isoformat() != nilai.strip():
                raise ValueError(f"Kolom {kolom} pada data ke-{nomor} harus YYYY-MM-DD.")


def muat_tokenizer_pilot():
    from transformers import AutoTokenizer

    return AutoTokenizer.from_pretrained(
        MODEL_NAME, revision=EXPECTED_BASE_REVISION, local_files_only=True, trust_remote_code=False,
    )


def kata(teks):
    bersih, _ = sanitize_characters(teks)
    return tuple(re.findall(r"[^\W_]+", bersih.casefold()))


def trigram(words):
    return set(zip(words, words[1:], words[2:]))


def indeks_klaim(df):
    pakai_grup = defaultdict(list)
    pakai_teks = defaultdict(list)
    dokumen = []
    hash_referensi = {}

    def catat(row, kunci):
        group = row["group_id"].strip().casefold()
        words = kata(row["text"])
        if not group:
            raise ValueError(f"Referensi klaim tanpa group_id ({kunci}).")
        pakai_grup[group].append(kunci)
        if words:
            pakai_teks[words].append(kunci)
        judul = kata(row.get("title") or "")
        if judul and judul != words:
            pakai_teks[judul].append(kunci)
        dokumen.append((kunci, trigram(words)))

    for nama in REFERENSI_PILOT:
        data = (ROOT_DIR / nama).read_bytes()
        hash_referensi[nama] = sha256(data).hexdigest()
        reader = csv.DictReader(StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
        if not {"id", "text", "group_id"}.issubset(reader.fieldnames or ()):
            raise ValueError(f"Kolom referensi klaim tidak lengkap ({nama}).")
        for row in reader:
            if any(not row.get(field) for field in ("id", "text", "group_id")):
                raise ValueError(f"Baris referensi klaim tidak lengkap ({nama}:{reader.line_num}).")
            catat(row, f"{nama}#{row['id']}")

    for row in df.to_dict("records"):
        catat(row, f"pilot#{row['id']}")
    return pakai_grup, pakai_teks, dokumen, hash_referensi


def periksa_masukan(teks, tokenizer):
    validasi = validate_input_text(teks)
    if not validasi["ok"]:
        return {"status_input": "ditolak", "alasan_input": validasi["reason"]}
    teks = validasi["text"]
    masuk_domain, topik, _ = check_political_domain(teks)
    if not masuk_domain:
        return {"status_input": "di_luar_domain", "topik_guardrail": topik}
    siap = praproses(teks)
    jumlah_kata = len(siap.split())
    if jumlah_kata < MIN_WORDS:
        return {
            "status_input": "ditolak", "topik_guardrail": topik,
            "alasan_input": "Teks terlalu pendek setelah praproses.",
        }
    hasil = {
        "status_input": "lolos_pemeriksaan_input", "topik_guardrail": topik,
        "kata_praproses": jumlah_kata, "terpotong_kata": _pemotongan_kata(teks, False),
    }
    if tokenizer is not None:
        try:
            jumlah_token = len(tokenizer.encode(siap, add_special_tokens=True, truncation=False))
            if jumlah_token < 1:
                raise ValueError("Tokenisasi menghasilkan masukan kosong.")
            hasil.update(jumlah_token=jumlah_token, terpotong_token=jumlah_token > MAX_LEN)
        except Exception as exc:
            hasil["galat_tokenizer"] = type(exc).__name__
    return hasil


def audit_pilot(df, manifest_sha256):
    validasi_pilot(df)
    grup, teks, dokumen, hash_referensi = indeks_klaim(df)
    pipeline_sha = sha256_file(ROOT_DIR / "text_pipeline.py")
    if pipeline_sha != EXPECTED_PIPELINE_SHA256:
        raise ValueError("Hash text_pipeline.py berbeda dari pipeline aktif yang dibekukan.")
    guardrail_sha = sha256_file(ROOT_DIR / "src/utils/political_guardrail.py")
    praproses_sha = sha256_file(ROOT_DIR / "src/utils/praproses.py")
    hash_referensi_json = json.dumps(hash_referensi, sort_keys=True)
    galat_muat = None
    try:
        tokenizer = muat_tokenizer_pilot()
    except Exception as exc:
        tokenizer = None
        galat_muat = f"Cache tokenizer lokal tidak dapat dimuat ({type(exc).__name__})."

    rows = []
    for row in df.itertuples(index=False):
        key = f"pilot#{row.id}"
        words = kata(row.text)
        terms = trigram(words)
        skor, kandidat = 0.0, ""
        for ref, ref_terms in dokumen:
            if ref != key and (irisan := terms & ref_terms):
                nilai = len(irisan) / len(terms | ref_terms)
                if nilai > skor:
                    skor, kandidat = nilai, ref
        rows.append({
            "id": row.id, "group_id": row.group_id, "label": row.label, "gaya": row.gaya,
            "group_id_cocok": "|".join(ref for ref in grup[row.group_id.strip().casefold()] if ref != key),
            "teks_cocok": "|".join(ref for ref in teks.get(words, ()) if ref != key),
            "kemiripan_trigram_maks": round(skor, 6) if terms else None, "kandidat_kemiripan": kandidat,
            "kata_praproses": None, "terpotong_kata": None, "jumlah_token": None,
            "terpotong_token": None, "galat_tokenizer": galat_muat,
            "manifest_sha256": manifest_sha256, "pipeline_sha256": pipeline_sha,
            "guardrail_sha256": guardrail_sha, "praproses_sha256": praproses_sha,
            "tokenizer_revision": EXPECTED_BASE_REVISION,
            "referensi_sha256_json": hash_referensi_json,
            **periksa_masukan(row.text, tokenizer),
        })
    return pd.DataFrame(rows).astype({"kata_praproses": "Int64", "jumlah_token": "Int64"})
