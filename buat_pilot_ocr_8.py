"""Buat delapan PNG diagnostik dari teks pilot dengan Pillow."""

import csv
import hashlib
import json
import os
from collections import Counter
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

ROOT = Path(__file__).resolve().parent
PILOT_CSV = ROOT / "data/pilot_40_klaim.csv"
OUTPUT_DIR = ROOT / "data/sintetis/pilot_ocr_8"
TARGET_IDS = {
    ("formal", "0"): ("PLT_001", "PLT_002"),
    ("formal", "1"): ("PLT_027", "PLT_036"),
    ("medsos", "0"): ("PLT_013", "PLT_014"),
    ("medsos", "1"): ("PLT_005", "PLT_006"),
}
KATEGORI = "render_sintetis"
LEBAR_GAMBAR = 900
MARGIN = 40


def baca_klaim(data):
    reader = csv.DictReader(StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    kolom = reader.fieldnames or []
    wajib = {"id", "text", "gaya", "label", "group_id"}
    if len(kolom) != len(set(kolom)) or not wajib.issubset(kolom):
        raise ValueError("Kolom manifest pilot tidak lengkap atau berulang.")

    baris = list(reader)
    if any(None in row or any(not (row[field] or "").strip() for field in wajib) for row in baris):
        raise ValueError("Ada baris pilot dengan nilai kosong atau kolom berlebih.")
    menurut_id = {row["id"].strip(): row for row in baris}
    kelompok = {row["group_id"].strip().casefold() for row in baris}
    jumlah = Counter((row["gaya"].strip(), row["label"].strip()) for row in baris)
    if jumlah != {sel: 10 for sel in TARGET_IDS} or len(menurut_id) != 40 or len(kelompok) != 40:
        raise ValueError("Manifest pilot memerlukan 40 ID dan grup unik dengan 10 klaim per sel.")

    pilihan = []
    for sel, ids in TARGET_IDS.items():
        for identitas in ids:
            row = menurut_id.get(identitas)
            if row is None or (row["gaya"].strip(), row["label"].strip()) != sel:
                raise ValueError(f"ID {identitas} tidak ditemukan pada sel {sel}.")
            pilihan.append((identitas, " ".join(row["text"].split())))
    return pilihan


def render_teks(teks, font):
    batas = LEBAR_GAMBAR - 2 * MARGIN
    baris = []
    aktif = ""
    for kata in teks.split():
        if font.getlength(kata) > batas:
            raise ValueError("Satu kata melebihi lebar gambar render.")
        kandidat = f"{aktif} {kata}" if aktif else kata
        if font.getlength(kandidat) <= batas:
            aktif = kandidat
        else:
            baris.append(aktif)
            aktif = kata
    baris.append(aktif)

    blok = "\n".join(baris)
    ukur = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    kiri, atas, kanan, bawah = ukur.multiline_textbbox((0, 0), blok, font=font, spacing=10)
    if kanan - kiri > batas:
        raise ValueError("Blok teks melebihi lebar gambar render.")
    gambar = Image.new("RGB", (LEBAR_GAMBAR, bawah - atas + 2 * MARGIN), "white")
    ImageDraw.Draw(gambar).multiline_text(
        (MARGIN - kiri, MARGIN - atas), blok, font=font, spacing=10, fill="black",
    )
    return gambar


def buat_manifest(pilot_csv, output_dir):
    if os.path.lexists(output_dir):
        raise FileExistsError(f"Direktori keluaran sudah ada: {output_dir}")

    data = pilot_csv.read_bytes()
    klaim = baca_klaim(data)
    sha_pilot = hashlib.sha256(data).hexdigest()
    font = ImageFont.load_default(size=28)
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output_dir.parent, prefix=".render_ocr_") as temporary:
        staging = Path(temporary)
        manifest = []
        for identitas, teks in klaim:
            nama = f"{identitas}_sintetis.png"
            info = PngImagePlugin.PngInfo()
            info.add_text("kategori", KATEGORI)
            info.add_text("id_klaim", identitas)
            info.add_text("sha256_manifest_teks", sha_pilot)
            gambar = render_teks(teks, font)
            jalur_staging = staging / nama
            gambar.save(jalur_staging, format="PNG", pnginfo=info)
            manifest.append({
                "id": identitas,
                "gambar": (output_dir / nama).relative_to(ROOT).as_posix(),
                "transkripsi_manual": teks,
                "sha256_gambar": hashlib.sha256(jalur_staging.read_bytes()).hexdigest(),
                "kategori": KATEGORI,
                "deskripsi": f"Acuan berasal dari teks yang dirender. SHA-256 manifest teks {sha_pilot}.",
            })
        (staging / "manifest.json").write_bytes(
            (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        )
        staging.rename(output_dir)
    return output_dir / "manifest.json"


def main():
    try:
        manifest = buat_manifest(PILOT_CSV, OUTPUT_DIR)
    except (OSError, ValueError, csv.Error) as exc:
        print(f"Generator OCR gagal: {exc}")
        return 1
    print(f"Delapan gambar render sintetis dan manifest tersimpan di {manifest.relative_to(ROOT)}")
    print(f"SHA-256 manifest gambar: {hashlib.sha256(manifest.read_bytes()).hexdigest()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
