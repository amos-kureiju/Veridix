# Panduan pengujian manual dan pelaporan VERIDIX di Jupyter

Mulai dari **satu klaim diagnostik di notebook 03**. Tujuannya agar Anda bisa mengetik teks sendiri, melihat apa yang dibaca model, lalu menelusuri hasilnya. Untuk pengujian sistem, Jupyter dapat memanggil tes Python dan Node yang sama dengan terminal. Untuk Bab 4, notebook 06 membaca artefak hasil. Dengan pembagian ini, angka di laporan bisa ditelusuri sampai ke run yang menghasilkannya.

Panduan ini disusun pada **24 November 2026** dan disesuaikan dengan notebook pada **25 November 2026**. Untuk mulai, pilih kernel proyek dan buka [03 untuk model](../notebooks/03_pengujian_inferensi_lokal.ipynb), [07 untuk sistem](../notebooks/07_uji_sistem_manual.ipynb), lalu [06 untuk laporan](../notebooks/06_laporan_evaluasi_veridix.ipynb). Acuan keputusan model, peran split, dan prosedur pilot tersedia di [referensi sistem](REFERENSI_SISTEM.md) dan [protokol penelitian §11](PROTOKOL_PRAREGISTRASI.md).

## 1. Titik awal pada 24 November 2026

| Bagian | Yang dapat diperiksa sekarang | Konsekuensi untuk pekerjaan berikutnya |
|---|---|---|
| Model | Log pelatihan memilih IndoBERT Cross-Entropy untuk seed 42, 123, dan 999. Adendum mencatat 1.660 baris train, 236 validation, dan 236 dev-test. | Gunakan checkpoint aktif untuk uji manual. Laporan dapat membaca kembali loss per epoch, hasil validation, dan hasil dev-test. Log tidak menyediakan akurasi atau F1 train. |
| Notebook 03 lokal | Ada akses ke `predictor.models`, `prediction`, `confidence_score`, `inference_time_seconds`, dan `preprocess_pipeline`. Ada juga panggilan yang secara bawaan menghitung LIME. | Perbarui notebook ini dahulu agar satu klaim memakai kontrak aktif. Pisahkan biaya klasifikasi dari biaya penjelasan. |
| Notebook 06 | Sudah membaca log training, prediksi validation/dev-test, laporan pasangan A/B, diagnostik delapan klaim, serta laporan pilot dan OCR bila tersedia. | Buka tabel yang sudah ada. Tambahkan ringkasan pengujian sistem setelah bukti dari pengujian tersebut tersedia. |
| Pilot teks | Hitung langsung dari manifest menghasilkan **12/40 baris**. Formal label 0 = 4, formal label 1 = 4, medsos label 0 = 0, medsos label 1 = 4. Hitungan ini belum memverifikasi kebenaran label. | Masih kurang 6, 6, 10, dan 6 klaim pada keempat sel tersebut. Boleh menjalankan pra-pemeriksaan saat menyusun data. Simpan prediksi pilot untuk sesudah manifest dan pilihan gambar dikunci. |
| Pilot OCR | Sudah ada laporan diagnostik awal dan laporan pemulihannya. Pada pemeriksaan ini, manifest `data/pilot_ocr_8.json`, laporan resmi pilot teks, dan laporan resmi pilot OCR belum tersedia di jalur yang dibaca notebook 06. | Gunakan fixture OCR untuk belajar alurnya sekarang. Catat pilot resmi sebagai belum tersedia. |

Sumber untuk memeriksa ulang keadaan itu adalah [log pelatihan](../log_training.json), [manifest pilot](../data/pilot_40_klaim.csv), [notebook inferensi lokal](../notebooks/03_pengujian_inferensi_lokal.ipynb), dan [notebook laporan](../notebooks/06_laporan_evaluasi_veridix.ipynb).

## 2. Memilih notebook

| Notebook di `notebooks/` | Kapan digunakan |
|---|---|
| `03_pengujian_inferensi_lokal.ipynb` | Ubah input, jalankan klaim dengan checkpoint aktif, lalu baca status dan suara per seed. Jalankan sel LIME secara terpisah bila diperlukan. Simpan kasus pribadi atau eksploratif di luar set pilot. |
| `07_uji_sistem_manual.ipynb` | Pilih tes, coba gambar atau periksa kesiapan pilot, lalu catat hasil. Untuk browser, isi observasi sesudah melakukan langkah pada akun uji. Pilih penyimpanan laporan untuk membawa hasil ke 06. |
| `06_laporan_evaluasi_veridix.ipynb` | Baca artefak pelatihan dan evaluasi. Untuk Bab 4 bagian fungsional, pilih nama JSON dari run 07 yang akan dikutip. |
| `01_scraping_eda.ipynb`, `01b_rebuild_dataset (5).ipynb`, `02_preprocessing.ipynb` | Riwayat perolehan dan pengolahan data. Notebook 01b mempunyai sel pembentukan split. Notebook 02 menunjuk jalur data lama. Membaca hasil training di 06 tidak memerlukan eksekusi ketiganya. |
| `colab_01_verifikasiData_baseline.ipynb`, `colab_02_indobert_RUN_PENUH.ipynb`, `diagnostik_v2.ipynb` | Rujukan verifikasi data, pelatihan tiga seed, dan diagnostik data. Gunakan artefak run yang teridentifikasi untuk laporan baseline dan training. |
| `03_training_bert.ipynb`, `04_evaluasi_metrik.ipynb`, `05_xai_lime_shap.ipynb` | Eksperimen terdahulu. Notebook 04/05 menunjuk checkpoint Focal lama. Untuk laporan model aktif, gunakan 06 dan jalur LIME di aplikasi. Nama berkas 05 saja tidak membuktikan adanya pengujian SHAP. |

## 3. Uji manual pertama di notebook 03

Di VS Code, buka folder proyek, buka notebook, lalu pilih **Select Kernel → Python Environments → `.venv\Scripts\python.exe`**. Contoh sel pertama bekerja saat direktori kernel adalah akar proyek maupun `notebooks/`.

Di sel `input-manual`, pilih `MODE_INPUT = "preset"` dan `KASUS_PRESET` untuk mencoba contoh bawaan. Untuk klaim publik di luar pilot, pilih `MODE_INPUT = "manual"` dan isi `TEKS_DIAGNOSTIK_SENDIRI`, `SUMBER_DIAGNOSTIK` dengan tautan dan tanggal rujukan, serta `HARAPAN_DIAGNOSTIK` dengan perilaku sistem yang ingin diperiksa.

Aktifkan `jalankan_model_nyata = True` saat ingin memakai checkpoint, lalu jalankan sel input, pratinjau, klasifikasi, dan hasil secara berurutan. Dengan pengaturan awal, *Run All* melewati model. Biarkan `jalankan_lime = False` untuk mengukur klasifikasi saja.

```python
from pathlib import Path
import subprocess
import sys

cwd = Path.cwd().resolve()
root = next((p for p in (cwd, *cwd.parents)
             if (p / "evaluasi_set_luar.py").is_file()
             and (p / "src/ml/inference.py").is_file()), None)
if root is None:
    raise RuntimeError("Buka notebook dari folder proyek VERIDIX.")
if str(root) not in sys.path:
    sys.path.insert(0, str(root))
print("Proyek", root)
print("Kernel", sys.executable)
```

Contoh sel inferensi berikut memakai teks rekaan untuk demonstrasi. Anda bisa menggantinya dengan teks diagnostik publik. Untuk klaim pilot, tetapkan label dan buktinya serta kunci sampel sebelum melihat prediksi.

```python
from src.ml.inference import get_predictor

teks_manual = "Dalam simulasi ini anggota DPR membahas usulan anggaran pemerintah pada rapat terbuka bersama perwakilan masyarakat."
penilai = get_predictor()
hasil = penilai.nilai(teks_manual, explain=False, debug=True)
for kunci in ("status", "label", "reason", "decision_rule", "seed_decisions",
              "votes_hoax", "agreement_ratio", "teks_dinilai", "terpotong", "latency_seconds"):
    if kunci in hasil:
        print(kunci, hasil[kunci])
if "debug" in hasil:
    print("Skor per seed", hasil["debug"].get("prob_hoax_per_seed"))
```

Baca **status** lebih dahulu. Dengan aturan aplikasi bawaan `unanimous`, tiga suara searah menghasilkan keputusan biner. Suara terbelah menghasilkan `ambigu`. Untuk `ditolak`, `di_luar_domain`, atau `gagal`, catat alasannya. Jika model gagal dimuat sebelum memberikan hasil, catat tahap pemuatan dan jenis galat. Untuk teks panjang, bandingkan input dengan `teks_dinilai` dan rincian `debug.pemotongan`. Nilai `terpotong=None` berarti pengukuran belum diketahui. Skor dan kesepakatan seed mengukur keluaran model pola bahasa. Verifikasi kebenaran klaim memerlukan bukti eksternal. [Kontrak inferensi aktif](../src/ml/inference.py)

Uji manual awal meliputi satu klaim politik, satu teks terlalu pendek, dan satu teks jelas di luar topik politik. Tulis harapan sebelum eksekusi, misalnya “teks terlalu pendek ditolak tanpa suara seed”. Untuk klaim politik yang layak dinilai, catat keputusan yang benar-benar muncul. Satu contoh dengan keluaran tertentu hanya menunjukkan perilaku pada input tersebut.

Jika ingin melihat LIME, aktifkan `jalankan_lime = True` di sel input. Jalankan ulang klasifikasi sebelum sel LIME karena sel input mereset hasil sebelumnya. Sel LIME memeriksa kecocokan teks serta daftar kata dan bobot sebelum mencatat penjelasan selesai. Aktifkan `tampilkan_grafik_lime = True` di sel input bila memerlukan grafik. Catat status, fitur, arah bobot, dan durasi klasifikasi ulang bersama LIME. LIME menjelaskan **rerata skor kelas hoaks per seed** di sekitar satu teks. Uji stabilitas atau kesetiaan LIME mempunyai skrip dan ukuran tersendiri. [Panduan integrasi LIME](PANDUAN_INTEGRASI_LIME.md)

Untuk grafik skor klasifikasi, jalankan sel `grafik-skor-seed` setelah `tampilkan-hasil`. Grafik memakai skor debug per seed dengan ambang aktif 0,50 dan kelas biner asli dari respons. Kelengkapan skor diperiksa sebelum menggambar. Pada masukan tertolak, di luar domain, atau gagal, baca status dan alasan di tabel hasil. [Notebook 03](../notebooks/03_pengujian_inferensi_lokal.ipynb)

## 4. Membawa tes terminal ke notebook sistem

**Contoh satu sesi dari awal sampai laporan.**

1. Buka 07 dengan kernel proyek dan jalankan sel penyiapan serta katalog tes. Pada bagian *Tes Python pertama*, biarkan `SELECTED_PYTHON = ["tests.test_auth_roles"]`, ubah `RUN_PYTHON_FIXTURES = True`, lalu jalankan sel itu. Hasilnya mencantumkan jumlah tes dan kode keluar.
2. Untuk antarmuka tamu, aktifkan `RUN_NODE_FIXTURES` pada sel frontend. Untuk mencoba gambar contoh, aktifkan `RUN_REAL_OCR_FIXTURE` pada sel OCR. Pilih bagian sesuai keperluan. Di bagian browser, masukkan hasil sesudah mengamati sendiri halaman pada lingkungan uji.
3. Jalankan sel tinjauan. Jika sudah ingin menyimpan sesi, ubah `WRITE_SYSTEM_REPORT = True` lalu jalankan sel simpan sekali. Salin nama JSON yang tercetak. Setiap pengulangan kasus dalam sesi memperoleh ID percobaan tersendiri.
4. Buka 06, pilih nama itu melalui `RUN_SISTEM` di bagian 8, dan jalankan sel pembaca. Cocokkan hash yang tercetak saat menyimpan dan saat membaca. Setelah mengganti pilihan, jalankan kembali tabel sebelum membuat figur. Status **belum_dijalankan** menunjukkan pengujian yang masih menunggu. Tabel membedakan konteks ekspor dari waktu dan revisi pencatatan per baris. Jika waktu percobaan atau revisi layanan diketahui, cantumkan pada bukti observasi.

Untuk meneruskan observasi browser dari arsip, isi `RUN_BROWSER_ARSIP` pada `s07-014` dengan nama laporan. Impor tersebut membawa catatan lama beserta metadata aslinya. `BROWSER_OBSERVATIONS` diisi dengan pengamatan baru. [Panduan LIME naskah](PANDUAN_INTEGRASI_LIME.md#104-catat-hasil-di-notebook-07)

Notebook 07 memanggil berkas uji proyek yang sama dengan terminal. Untuk mencoba prinsipnya secara langsung, gunakan contoh berikut sesudah sel penyiapan kernel di atas. Contoh pertama memakai akun uji dan SQLite di memori. Contoh kedua memakai lingkungan uji komponen frontend. Jalankan sebagai dua sel tersendiri agar kegagalan dapat ditelusuri per komponen. Gunakan pemilih di 07 bila ingin hasil tercatat di laporan notebook.

```python
subprocess.run(
    [sys.executable, "-B", "-X", "utf8", "-m", "unittest", "tests.test_auth_roles", "-v"],
    cwd=root, check=True,
)
```

```python
subprocess.run(
    ["node", "--test", "tests/test_frontend_guest_access.cjs"],
    cwd=root, check=True,
)
```

Gunakan Node dan dependensi frontend proyek untuk berkas `.cjs`. Pilih nama modul secara eksplisit. Proses terpisah mencegah fixture yang mengganti modul model atau OCR memengaruhi kernel inferensi. Hindari discovery seluruh `tests/` karena `tests/test_api.py` dapat memakai koneksi aplikasi nyata. Catat jumlah kasus, lulus, gagal, galat, dan dilewati dari keluaran runner. Jika dependensi hilang, catat **terblokir**. [Panduan pemeriksaan terisolasi](PANDUAN_PENGEMBANGAN_AI.md)

| Bagian | Tes atau alat yang tersedia | Yang diamati dan dicatat |
|---|---|---|
| Artefak dan kontrak model | `tests.test_model_loading`, `tests.test_consensus_metadata`, `tests.test_inference_text_contract`, `tests.test_text_detection_integrity` | Pemuatan dan penolakan payload rusak pada fixture. Tambahkan hasil 03 dengan jenis bukti “checkpoint nyata” jika memang dijalankan. |
| Evaluasi dan paritas | `tests.test_evaluasi_set_luar`, `evaluasi_set_luar.py`, laporan paritas CPU/Colab | Catat versi evaluator, mode stub/model, split dan penyebut. Untuk paritas historis, kutip tanggal dan konfigurasi laporan asal. |
| Teks panjang dan banyak gambar | `tests.test_document_analysis`, `tests.test_document_routes`, `tests/test_multi_image_ocr.cjs` | Urutan halaman, rentang teks per segmen, cakupan, dan kegagalan parsial. Alur naskah menampilkan hasil per segmen selama sesi. |
| OCR dan editor | `tests.test_ocr_routes`, `tests.test_ocr_cli`, `tests.test_ocr_evaluation`, `tests/test_frontend_ocr.cjs`, `tests/test_ocr_hook.cjs` | Gambar ditolak/diterima, alasan, teks editor, lalu teks final yang dikirim. Nilai mutu transkripsi membutuhkan pasangan gambar dan acuan manual. |
| LIME | `tests.test_lime_routes`, `tests.test_lime_stability`, `tests/test_lime_highlighter.cjs`, `uji_stabilitas_lime.py`, `uji_kesetiaan_lime.py` | Bedakan kontrak API, tampilan bobot, dan pengukuran model asli. Benchmark LIME berbiaya terpisah dari analisis klaim biasa. |
| Tamu, user, admin | `tests.test_auth_roles`, `tests/test_frontend_guest_access.cjs`, `tests/test_admin_users.cjs` | Tamu dapat melihat UI user. Aksi deteksi meminta login. Periksa akses pemilik data, penolakan akses admin untuk user, dan akses akun admin uji. |
| Riwayat, feedback, statistik dan kegagalan DB | `tests.test_history_routes`, `tests.test_history_detection_flow`, `tests.test_reporting_integrity`, `tests.test_database_errors`, `tests/test_verdict_feedback.cjs`, `tests/test_threshold_page.cjs` | Ikuti ID deteksi sampai riwayat dan feedback. Bedakan riwayat kosong dan gagal baca. Periksa ambang beku di dashboard serta konfirmasi server saat aksi berhasil. |
| Runtime dan UI di browser | `tests.test_backend_runtime`, tes komponen Node, observasi manual pada lingkungan uji terisolasi | Untuk satu alur nyata, catat urutan tamu → login akun uji → gambar → editor → analisis klaim → riwayat. Cek login admin terpisah. Dokumen panjang memakai jalur naskah. Bukti browser memerlukan observasi browser. |

Untuk pemeriksaan paritas, batas input, derau OCR, dan performa yang dahulu dijalankan melalui skrip mandiri, mulai dari laporan bertanggal dan periksa fungsi tiap skrip sebelum memanggilnya. Misalnya `uji_batas_fungsional.py` menulis ke nama CSV tetap saat dieksekusi. Hindari mengimpornya ke kernel laporan. [Audit model dan paritas](../reports/AUDIT_MODEL_2026-10-24.md) · [Audit performa](../reports/AUDIT_PERFORMA_AI_2026-10-31.md)

## 5. Mencoba satu gambar dan menyiapkan pilot

Notebook 07 menampilkan pratinjau `data/sample_panjang.png` dan SHA-256 pada sel `s07-010`. Aktifkan `RUN_REAL_OCR_FIXTURE` di sel itu untuk menjalankan uji satu gambar. Status percobaan tampil di bawah pratinjau.

Untuk menguji gambar berita publik sampai tahap LIME, jalankan sel `s07-002` dan `s07-004`, lalu isi `GAMBAR_BERITA_UJI` dan aktifkan `RUN_OCR_LIME_BERITA` di `s07-010b`. Dengan sakelar `False`, sel menampilkan laporan yang dipilih di `ARSIP_OCR_LIME_FIXTURE`. Sel mencocokkan SHA-256 gambar, memeriksa keputusan dari suara tiga seed, serta memeriksa bahwa bobot LIME menjelaskan teks yang dinilai. Bobot bertanda menjelaskan perubahan pada rerata skor kelas pola hoaks. Hasil ini mendokumentasikan uji fungsional per gambar. Evaluasi akurasi pilot mengikuti langkah manifest di bawah.

Pada 7 Desember 2026, percobaan pertama pada `data/sample_panjang.png` berhenti dengan galat mesin saat mengakses cache lokal. Pada pengulangan dengan akses cache, gambar ber-SHA-256 sama mencapai PaddleOCR, ketiga seed IndoBERT, dan LIME. Laporan mencatat status `dinilai`, suara pola hoaks **0/3**, dan delapan bobot LIME pada teks yang sama. Durasi OCR 18,331 detik, akses model 5,322 detik, dan inferensi beserta penjelasan 103,984 detik berasal dari satu proses fungsi lokal. Kedua percobaan tampil di **Notebook 07 sel 2.2**. [Percobaan awal](../reports/ocr/uji_ocr_lime_fixture_20261207_115258_558873.json) · [Percobaan ulang](../reports/ocr/uji_ocr_lime_fixture_20261207_115746_774763.json) · [Grafik LIME](../reports/figures/bab4_uji_lintas_20261207_113505_903294/bobot_lime_gambar_acuan.png)

**Untuk belajar OCR sekarang**, pilih gambar fixture di 07. Contoh langsung berikut memperlihatkan pemanggilan dari akar proyek. Tanpa `--output`, skrip menulis JSON bertanggal ke direktori kerja. Catat jalur yang benar-benar tercetak dan periksa status OCR serta status model secara terpisah. Untuk melihat editor dan pilihan user, lanjutkan lewat browser pada lingkungan uji. [Skrip gambar tunggal](../uji_ujung_ke_ujung.py) · [Panduan OCR](PANDUAN_PENGUJIAN_OCR.md)

```python
subprocess.run(
    [sys.executable, "-B", "-X", "utf8", "uji_ujung_ke_ujung.py", "data/sample_panjang.png"],
    cwd=root, check=True,
)
```

**Untuk pilot penelitian**, gunakan urutan di bawah. Setiap baris tabel menunjukkan argumen sesudah `sys.executable` untuk dijalankan dari `root`. Jalankan langkah inferensi resmi secara sengaja setelah pemilihan gambar. Jauhkan perintah tersebut dari rangkaian *Run All* yang dipakai untuk memperbarui laporan.

| Urutan | Argumen skrip dari akar proyek | Syarat untuk lanjut |
|---|---|---|
| 1. Audit manifest teks | `evaluasi_set_luar.py data/pilot_40_klaim.csv --preflight` | Periksa empat sel, kecocokan grup/teks, kemiripan, pemotongan, galat tokenizer, dan bukti setiap label. Notebook 07 mencocokkan hash manifest awal, hash yang direkam audit, dan hash manifest terkini. Kode keluar 0 dapat terjadi saat jumlah masih 12. Target pilot resmi adalah **10 per sel**. |
| 2. Tetapkan 8 ID gambar | `uji_ocr_berpasangan.py --pilot-csv data/pilot_40_klaim.csv --cek-pilot` | Saat manifest sudah lengkap, skrip mengusulkan dua ID pertama secara leksikografis per sel. Catat aturan dan ID pilihan sebelum melihat prediksi. |
| 3. Periksa delapan pasangan | `uji_ocr_berpasangan.py --pilot-csv data/pilot_40_klaim.csv --dataset data/pilot_ocr_8.json --cek-pilot` | Isi daftar objek JSON dengan `id`, `gambar`, `transkripsi_manual`, `sha256_gambar`. Baca gambar untuk membuat acuan sebelum OCR. Catat asal gambar dan kondisi tangkapan. Simpan revisi Git dan SHA-256 kedua manifest. |
| 4. Jalankan model pada teks | `evaluasi_set_luar.py data/pilot_40_klaim.csv --by gaya --out reports/pilot_40_klaim_v1.csv` | Pakai checkpoint dan aturan keputusan yang sudah ditetapkan. Simpan semua baris, termasuk penolakan dan kegagalan. |
| 5. Jalankan OCR berpasangan | `uji_ocr_berpasangan.py --pilot-csv data/pilot_40_klaim.csv --dataset data/pilot_ocr_8.json --output reports/ocr/pilot_ocr_8_v1.json` | Periksa CER/WER, jumlah kasus yang terukur, dan perubahan keputusan pada transkripsi manual dibanding hasil OCR. Delapan gambar mewakili delapan dari 40 klaim. |

Pertahankan arsip diagnostik delapan klaim yang telah dilihat. ID kandidat awal `PILOT_01`–`PILOT_12` diganti urut menjadi `PLT_001`–`PLT_012` pada 26 November 2026 untuk menghindari tabrakan dengan arsip. Isi klaim, label, dan kelompok tetap sama. Audit dengan hash manifest terdahulu tetap menjadi bukti untuk versi tersebut. Gunakan ID kandidat terbaru saat menyiapkan manifest gambar. Jika tersedia beberapa run, simpan masing-masing dengan nama baru dan nyatakan run mana yang dipakai beserta alasannya. Notebook 06 mengenali dua nama laporan pilot `v1` pada tabel. [Evaluator teks](../evaluasi_set_luar.py) · [Pemeriksaan manifest teks](../src/ml/pilot_preflight.py) · [Evaluator OCR berpasangan](../uji_ocr_berpasangan.py)

### Pra-pemeriksaan 30 November 2026

Manifest berisi **40 klaim dalam 40 kelompok**, masing-masing 10 per sel. Ditambahkan 12 klaim (`PLT_033`–`PLT_044`) dengan kutipan dari materi yang beredar, tanggal, serta rujukan dan cakupan label. Untuk judul yang mencampur kejadian nyata dengan atribusi atau alasan palsu, `bukti_label` menunjukkan bagian yang dinilai. Sel medsos–benar seluruhnya berasal dari kanal YouTube resmi beberapa instansi, dan tujuh klaim formal–keliru ditelusuri melalui satu penerbit cek fakta. Keragaman platform dan pemisahan pengaruh gaya dari sumber masih terbatas. [Manifest klaim](../data/pilot_40_klaim.csv)

Audit dengan tokenizer lokal menemukan **0 kecocokan persis teks atau ID kelompok**, **0 galat tokenizer**, dan **33 masukan yang lolos gerbang input**. Pemeriksaan mencakup train, validation, dev-test, pasangan A/B, dan arsip diagnostik delapan klaim. Kemiripan trigram tertinggi adalah 0,087 setelah pembulatan. Pasangan dengan nilai tertinggi berbagi nama lembaga dan membahas peristiwa berbeda. Tujuh klaim (`PLT_022`, `PLT_027`, `PLT_028`, `PLT_029`, `PLT_033`, `PLT_042`, `PLT_043`) berstatus `di_luar_domain` dan tetap disertakan dalam penyebut pilot. Pemotongan diperiksa pada 33 masukan yang lolos dan tidak ditemukan, sedangkan pada tujuh lainnya belum terukur. Audit ini berlangsung sebelum inferensi dan tidak mengukur akurasi. [Audit pra-pilot untuk hash manifest ini](../reports/audit_pra_pilot_20261130_40_klaim.csv)

Notebook 07 menampilkan jumlah dan kecocokan hash saat sel `s07-012` dijalankan sesudah `s07-002`. Untuk mencatat percobaan baru, jalankan juga `s07-004` sebelum mengaktifkan `RUN_TEXT_PREFLIGHT`. Audit terdahulu tetap menyimpan hasil untuk versi masing-masing. [Notebook 07](../notebooks/07_uji_sistem_manual.ipynb)

Pemilihan dua calon ID pertama per sel menghasilkan daftar berikut dari manifest yang diaudit. `data/pilot_ocr_8.json` masih menunggu gambar sumber yang dapat digunakan, pembacaan manual, dan SHA-256 gambar. Jika suatu gambar sumber tidak tersedia, dokumentasikan alasan dan aturan penggantian sebelum melihat prediksi.

| Sel | Calon gambar |
|---|---|
| Formal, benar | `PLT_001`, `PLT_002` |
| Formal, keliru | `PLT_027`, `PLT_036` |
| Medsos, benar | `PLT_013`, `PLT_014` |
| Medsos, keliru | `PLT_005`, `PLT_006` |

### Pemeriksaan sebelum evaluasi final

Pilot teks v1 sudah menghasilkan laporan untuk **40 klaim, 10 per sel**. Pra-pemeriksaan ulang menghasilkan byte yang sama dengan audit 4 Desember. Tujuh klaim di luar domain tetap tercatat. Gunakan laporan v1 untuk Bab 4. Berikut alur bukti yang masih perlu dilengkapi.

| Bukti | Dari Notebook 07 | Ke Notebook 06 |
|---|---|---|
| Kamera HP fisik | Catat batal dan konfirmasi foto di **4.4**. Ekspor laporan kasus di **5.2**. | Pilih JSON melalui `RUN_SISTEM` di **8.1** dan lihat **8.2**. |
| Latensi laptop–HP | Catat pasangan pengukuran Network dan simpan JSON lewat `WRITE_LATENSI_PERANGKAT` di **Bagian 6**. | Pilih JSON melalui `RUN_LATENSI_PERANGKAT` di **10.0**, lalu lihat **10.3**. |
| Pilot OCR gambar sumber | Sediakan delapan gambar, transkripsi, dan SHA-256. Aktifkan `RUN_OCR_PREFLIGHT` di **Bagian 3** sebelum menjalankan evaluator OCR berpasangan. | **6.4** membaca laporan pilot OCR yang cocok dengan manifest. **9.6** menampilkan grafik CER/WER yang tersedia. |

Persiapan ini memakai arsip Validation dan pilot. Mode bawaan `uji_evaluator_final.py` memakai Train dan Validation untuk latihan. Pelaksanaan LOCKBOX memakai langkah [evaluasi final](#evaluasi-final-lockbox). [Laporan pilot teks](../reports/pilot_40_klaim_v1.csv) · [Audit 4 Desember](../reports/audit_pra_pilot_sistem07_20261204_154024_662729.csv)

## 6. Menyusun laporan Bab 4

Untuk setiap **uji manual atau fungsional**, isi satu baris seperti di bawah. Cantumkan ID kasus dan perangkat uji. Gunakan input publik atau fixture. Saat membagikan notebook, keluarkan kredensial, token, identitas pribadi, atau isi naskah privat dari sel dan output.

| ID dan komponen | Mode dan input | Harapan sebelum uji | Hasil teramati | Status uji | Bukti |
|---|---|---|---|---|---|
| Contoh rencana: tamu membuka dashboard lalu menekan deteksi | Browser, sesi tamu, fixture publik | Dashboard terlihat. Tombol deteksi meminta login. | Isi setelah dicoba | Belum dijalankan | Isi tanggal, revisi, browser, dan tangkapan tersamarkan setelah uji |

Untuk **hasil penelitian**, pakai urutan tabel berikut di 06 dan di dokumen:

1. **Data dan pelatihan.** Cantumkan split, identitas checkpoint, loss yang tersedia, aturan pemilihan konfigurasi di validation, dan peran diagnostik dev-test. Pertahankan catatan bias sumber serta C4 pada adendum.
2. **Model aktif.** Tampilkan metrik per seed dengan validation dan dev-test terpisah. Untuk voting aplikasi, laporkan keputusan biner, ambigu, salah tuduh hoaks, hoaks terlewat, benar/yang diputuskan dan benar/seluruh. Beri pembilang dan penyebut.
3. **Di luar korpus.** Tampilkan A/B, diagnostik delapan klaim, lalu pilot resmi dalam tabel tersendiri. Sertakan jumlah per sel dan interval bila tersedia. Klaim penolakan/ambigu dan sel kosong tetap terlihat.
4. **OCR dan aplikasi.** Pisahkan CER/WER dan perubahan keputusan per pasangan dari status tes route, UI, dan browser. Catat jumlah sampel, pembagi karakter/kata, kasus gagal, dan kasus yang memiliki dua keputusan untuk dibandingkan.
5. **Masuk ke dokumen.** Di bagian 8 notebook 06, isi `RUN_SISTEM` dengan nama JSON persis yang disimpan 07, lalu jalankan notebook dari kernel bersih. Salin tabel/gambar beserta judul, satuan, penyebut, versi, dan sumber CSV/JSON. Pada tabel fungsional, sertakan mode bukti (fixture, checkpoint nyata, OCR nyata, atau browser). Jika artefak belum tersedia, beri keterangan itu di naskah.

Saat mengutip tabel fungsional, simpan nama JSON yang diterbitkan 07 beserta SHA-256 yang ditampilkan 06. Cantumkan revisi dan keadaan direktori kerja saat pengujian. Pertahankan run gagal dan percobaan ulang agar perubahan hasil dapat ditelusuri. Pelatihan ulang memerlukan rancangan eksperimen dan versi model tersendiri. Evaluasi final LOCKBOX mengikuti protokol di tahap terpisah.

### Indeks bukti pengujian untuk lampiran

Pemeriksaan artefak pada **4 Desember 2026**. Tanggal pada laporan sumber menunjukkan kapan pengukuran dilakukan. Untuk setiap bukti, sebutkan perangkat atau lingkungan yang tercatat, komponen yang benar-benar dijalankan, dan jenis masukannya. Tes dengan fixture merupakan hasil eksekusi perangkat lunak pada kondisi terkontrol. Hasil OCR pada gambar render sintetis merupakan pengukuran mesin PaddleOCR dengan masukan buatan.

| Cakupan | Hasil eksekusi yang tercatat | Sumber dan penyajian di Jupyter |
| --- | --- | --- |
| Model internal dan pilot teks | Prediksi CE pada train, validation, dan dev-test tersimpan. Pilot model nyata mencatat 21 benar, 7 salah, 5 ambigu, dan 7 di luar domain dari 40 klaim. | Notebook 06 bagian 2–6 dan 9 sudah memuat tabel serta grafik. Simpan [laporan pilot](../reports/pilot_40_klaim_v1.csv) dan [bukti Jupyter 06](../reports/figures/bab4_owchzsbz/bukti_jupyter_06.ipynb). |
| Uji evaluator final pada validation | Model lokal menghasilkan 708/708 keputusan yang cocok dengan arsip pada 236 teks × 3 seed. Pembanding TF-IDF + LR benar pada 222/236 teks. | [JSON uji evaluator](../reports/uji_evaluator_validation_20261204_102813_114731.json). Sajikan tabel paritas dan metrik per seed dari JSON ini setelah menentukan run yang dikutip. |
| OCR berpasangan dan gerbang mutu | Pada 23 November, PaddleOCR menghasilkan CER dan WER 0% pada dua gambar U01 dan U02. U01 ditolak karena teks pendek. U02 memberi satu pasangan keputusan manual–OCR yang sama. Percobaan awal mencatat dua galat mesin dengan CER/WER belum terukur. | [Laporan acuan terverifikasi](../reports/ocr/evaluasi_berpasangan_20261123_acuan_terverifikasi.json) · [Laporan galat](../reports/ocr/evaluasi_berpasangan_20261123_verifikasi_runner.json). Bagian 6 Notebook 06 sudah membaca [run pemulihan 24 November](../reports/ocr/diagnostik_ocr_20261124_pemulihan.json) pada dua kasus diagnostik tersebut. |
| OCR pada delapan gambar render | PaddleOCR menerima 8/8 gambar sintetis. Rerata makro CER 0,4202% dan WER 2,7083%. Tujuh pasangan manual–OCR dapat dibandingkan dan seluruhnya memberi keputusan serta suara yang sama. | Bagian 6 dan 9 Notebook 06 memuat tabel dan grafik diagnostik. Sertakan [laporan OCR render](../reports/ocr/diagnostik_render_pilot_8_v1.json) dan [PNG CER/WER](../reports/figures/bab4_owchzsbz/cer_wer_diagnostik_ocr_render.png). |
| Jalur skrip OCR → IndoBERT | Satu gambar fixture gagal pada mesin OCR pada percobaan pertama. Setelah dicoba ulang, jalur skrip mencapai checkpoint dan menghasilkan status `dinilai`. | [Percobaan OCR gagal](../reports/ocr/fixture_sistem07_20261125_070627_652821.json) · [Percobaan OCR lulus](../reports/ocr/fixture_sistem07_20261125_073226_633062.json). Cantumkan keduanya pada matriks Notebook 07/06 dengan mode fungsi lokal. |
| Kesetiaan dan stabilitas LIME | Eksperimen kesetiaan pada CPU mencatat empat skenario dengan model nyata dan 104 varian teks unik yang dinilai. Run stabilitas lanjutan memiliki 41 dari 48 fit yang direncanakan. Dari 41 itu, 24 fit padding tetap dan 16 fit padding dinamis berstatus `ok`, serta satu fit padding dinamis gagal paritas. | [Kesetiaan LIME](../hasil_kesetiaan_lime_v5_20261103_200108.json) · [Stabilitas LIME](../hasil_stabilitas_lime_20261104_144748_841546.json). Siapkan tabel per skenario dan grafik Jaccard top-5 dari kelompok yang terukur, dengan jumlah fit dan status parsial. Grafik satu klaim di Notebook 03 mendokumentasikan contoh manual terpisah. |
| Teks panjang dan cakupan klaim | Probe 500 kata menguji praproses asli pada tiga posisi klaim. Klaim awal bertahan, sedangkan klaim tengah dan akhir terpotong. Percobaan inferensi 200 kata berhenti pada pemuatan dependensi. | [Probe posisi](../reports/uji_posisi_klaim_500_kata_2026-11-18.json) · [Percobaan 200 kata](../reports/uji_teks_200_kata_2026-11-18_885d7338.json). Sajikan posisi dan status per kasus. Untuk rute naskah, pakai juga [bukti 11/11 tes rute dengan fixture pada 29 November](PANDUAN_INTEGRASI_LIME.md#101-dasar-pengujian-sebelum-perubahan). |
| Tes otomatis API dan frontend | Run 25 November mencatat 45 tes Python pada empat modul serta 27 tes Node untuk akses tamu. Seluruh 72 tes otomatis itu lulus pada fixture. Pada laporan yang sama, percobaan OCR nyata gagal dan dua pra-pemeriksaan terblokir. | [JSON Notebook 07](../reports/uji_sistem_manual_20261125_070730_248494.json). Pilih nama berkas melalui `RUN_SISTEM` di bagian 8 Notebook 06 dan tampilkan status seluruh kasus. Bukti [regresi frontend OCR](PANDUAN_PENGUJIAN_OCR.md) juga mencatat run mock tersendiri. |
| Browser dan integrasi LIME naskah | Laporan 29 November memuat observasi sesi akun, mode tamu, dan tampilan LIME yang lulus. Kasus LIME mencatat tiga respons HTTP 200 dengan median durasi **backend** 156,177 detik. Rekap lengkap laporan itu memuat 3 lulus dan 37 belum dijalankan. | [JSON observasi dari Notebook 07](../reports/uji_sistem_manual_20261129_155010_094791.json). Buka di bagian 8 Notebook 06 untuk matriks status. Lampirkan tangkapan layar tersamarkan bila tersedia. |
| Performa lokal | Audit 31 Oktober mencatat median inferensi hangat 0,5532 detik dari tujuh pengulangan satu teks di CPU. Waktu LIME per konfigurasi pada audit itu diukur satu kali. | [Data audit performa](../reports/audit_performa_ai_2026-10-31.json) · [Konteks pengukuran](../reports/AUDIT_PERFORMA_AI_2026-10-31.md). Sajikan waktu inferensi, inisialisasi, dan LIME dengan label konfigurasi serta jumlah pengulangan. |

Untuk menyusun paket lampiran, mulai dari [salinan Notebook 06 yang sudah dijalankan](../reports/figures/bab4_owchzsbz/bukti_jupyter_06.ipynb) dan JSON tiap percobaan Notebook 07. Bagian 8 Notebook 06 membaca satu nama `RUN_SISTEM` untuk menampilkan rincian kasus. Bagian 10 menampilkan status beberapa run berdampingan dan membaca JSON uji evaluator, LIME offline, probe teks panjang, serta audit performa. Hindari menjumlahkan percobaan ulang atas kasus yang sama sebagai kasus independen.

Matriks lampiran memakai satu baris per kasus atau kelompok pengukuran yang sebanding. Cantumkan **ID kebutuhan, masukan/metode, harapan, hasil aktual, status, revisi/tanggal, dan sumber artefak**. Simpan salinan `.ipynb` dengan keluaran, PNG yang dikutip, serta CSV/JSON sumber atau nama dan hash berkasnya. Beri status **belum dijalankan** atau **bukti belum tersedia** pada fitur yang belum punya observasi yang sesuai. Contohnya, manifest dan laporan pilot OCR delapan tangkapan layar sumber belum tersedia di jalur resmi. Pada laporan browser 29 November, observasi kamera, portal admin, dan alur riwayat/feedback masih berstatus `belum_dijalankan`.

### Membuat figur pengujian lintas fitur

Gunakan **Run All** di Notebook 06 untuk menjalankan laporan dari atas. Tiap tabel dan grafik tampil di bawah sel yang menghasilkannya. Biarkan `SIMPAN_FIGUR_BAB4` dan `SIMPAN_BUKTI_LINTAS` pada nilai `False` untuk melihat hasil di notebook. Simpan notebook untuk menyimpan output sel.

1. Di [Notebook 06](../notebooks/06_laporan_evaluasi_veridix.ipynb), jalankan **Bagian 0**, **Bagian 1**, dan **sel 6.1** sebelum menjalankan Bagian 10 secara terpisah. Bagian 10 menampilkan bukti OCR, LIME, status uji aplikasi, performa, dan paritas Validation.
2. Setelah grafik Bagian 10 tampil, setel `SIMPAN_BUKTI_LINTAS = True` di sel **10.8** dan jalankan sel itu sekali. Sel ekspor menulis PNG 300 dpi, tabel yang tersedia, termasuk rincian status percobaan OCR banyak gambar, serta `manifest_bukti.json` ke folder baru di `reports/figures/`. Kembalikan sakelar ke `False` untuk Run All berikutnya. Bagian 9 menggunakan `SIMPAN_FIGUR_BAB4` untuk grafik model dan pilot.
3. Pilih keluaran Notebook 07 di `RUN_SISTEM_LINTAS` pada sel sumber Bagian 10. Grafik per run memuat arsip yang ditetapkan dan laporan terpilih. Grafik per mode merinci laporan terpilih. Gunakan `RUN_SISTEM` di Bagian 8 bila perlu membaca pengamatan dan bukti setiap kasus.

Rekap 07 sel **5.1** menyebut waktu sesi dan jumlah rencana tanpa catatan pada sesi itu. Arsip yang dibaca pada **2.2** dan **4.3** tampil di sel masing-masing. Riwayat uji browser yang sengaja diimpor melalui **4.2** tetap tercatat dengan asalnya.

### Uji ulang aplikasi 4 Desember 2026

Laporan dari kernel Notebook 07 mencatat **27 lulus, 1 gagal, 1 terblokir, dan 12 belum dijalankan** dalam 41 kasus rencana. Sebanyak 18 suite Python berisi **204 tes** dan 8 suite Node berisi **181 tes**. Semua tes otomatis yang dijalankan lulus pada fixture. Satu kasus pra-pemeriksaan manifest teks juga lulus pada kriteria teknisnya dan mencatat tujuh masukan di luar domain. Percobaan OCR lokal gagal saat mesin dimuat. Diagnosis terpisah menemukan `PermissionError` saat membaca konfigurasi cache UVDoc di profil Windows. Pra-pemeriksaan OCR terblokir karena manifest delapan gambar belum tersedia. Dua belas kasus yang belum dijalankan mencakup observasi browser dan cek backend uji. [Bukti eksekusi Notebook 07](../reports/bukti_jupyter_07_20261204_154040_965361.ipynb) · [Laporan kasus](../reports/uji_sistem_manual_20261204_154040_965361.json)

Uji ulang OCR dengan akses cache Windows membaca gambar dengan SHA-256 yang sama dan mencapai IndoBERT. Hasilnya `dinilai` dengan 0/3 suara hoaks. Notebook 06 Bagian 10 menampilkan percobaan awal dan pemulihan pada tabel OCR. Perhitungan status run Notebook 07 tetap memakai catatan dari sesi tersebut. [Laporan pemulihan OCR](../reports/ocr/pemulihan_cache_uvdoc_20261204_155952_102922.json)

Untuk menjalankan ulang suite terisolasi di Notebook 07, jalankan `s07-002` dan `s07-004`. Pada `s07-006`, pilih `SELECTED_PYTHON = list(PYTHON_TESTS)` dan `RUN_PYTHON_FIXTURES = True`. Pada `s07-008`, pilih `SELECTED_NODE = list(NODE_TESTS)` dan `RUN_NODE_FIXTURES = True`. Jalankan `s07-016` untuk meninjau hasil. Setel `WRITE_SYSTEM_REPORT = True` di `s07-017` saat akan menyimpan run baru. Tambahkan observasi browser melalui `s07-014` setelah percobaan pada lingkungan uji. Gunakan nama JSON yang dicetak Notebook 07 sebagai pilihan laporan pada Notebook 06.

Lampiran run ini memuat [bukti Jupyter Notebook 06](../reports/figures/bab4_uji_lintas_20261207_113505_903294/bukti_jupyter_06_lintas_uji.ipynb), [CSV status aplikasi](../reports/figures/bab4_uji_lintas_20261207_113505_903294/status_uji_aplikasi.csv), dan [manifest paket terkini](../reports/figures/bab4_uji_lintas_20261207_113505_903294/manifest_bukti.json). Angka dalam figur aplikasi adalah jumlah kasus per catatan, termasuk satu kasus per suite otomatis. Jumlah tes kode tersedia pada rincian run Notebook 07.

### Bukti eksekusi Jupyter 1 Desember 2026

**Angka dan figur Bab 4.** [Notebook 06 yang sudah dijalankan](../reports/figures/bab4_owchzsbz/bukti_jupyter_06.ipynb) memuat tabel, grafik, serta SHA-256 artefak sumber dan PNG. Versi sumber Notebook 06 tetap dapat dijalankan dari atas. Untuk ekspor baru, aktifkan `SIMPAN_FIGUR_BAB4` di sel `figur-bab4`. Setiap ekspor memakai direktori baru.

| Bahasan | Figur 300 dpi | Cakupan yang disebutkan di naskah |
|---|---|---|
| Pelatihan | [Kurva CE per epoch](../reports/figures/bab4_owchzsbz/kurva_pelatihan_ce.png) | Train loss dan Macro-F1 validation untuk tiga seed. Diagnosis underfitting atau overfitting terbatas pada metrik dan empat epoch yang tercatat. |
| Pilot teks | [Hasil empat sel](../reports/figures/bab4_owchzsbz/hasil_pilot_teks_per_sel.png) · [Matriks keputusan dan status](../reports/figures/bab4_owchzsbz/matriks_keputusan_dan_status.png) | Dari 40 masukan, 21 benar, 7 salah, 5 ambigu, dan 7 di luar domain. Empat dari lima salah tuduh hoaks terjadi pada sel medsos–benar. |
| OCR | [CER/WER diagnostik sintetis](../reports/figures/bab4_owchzsbz/cer_wer_diagnostik_ocr_render.png) | Delapan gambar render bersih. Ketepatan transkripsi, kesesuaian keputusan berpasangan, dan kualitas gambar sumber dibahas dengan bukti masing-masing. |

**Uji satu berita publik.** Klaim peresmian Gedung Harapan Kita–Tokushukai dijalankan ulang untuk memeriksa grafik. Masukan lolos guardrail dan tidak terpotong. Seed 42 dan 999 memilih kelas 0, sedangkan seed 123 memilih kelas 1. Voting bulat menghasilkan status `ambigu` dengan 1/3 suara hoaks. Bukti ini memperlihatkan penanganan ketidaksepakatan pada satu klaim yang sudah diamati. [Notebook 03 dengan grafik](../reports/figures/klaim_diagnostik_20261201_152324_273738/bukti_jupyter_03_grafik.ipynb) · [PNG 300 dpi](../reports/figures/klaim_diagnostik_20261201_152324_273738/skor_seed_harapan_kita.png) · [Rujukan Presiden RI](https://presidenri.go.id/siaran-pers/presiden-prabowo-resmikan-gedung-harapan-kita-tokushukai-perkuat-layanan-kesehatan-jantung-nasional/)

Untuk mencoba klaim publik lain, buka Notebook 03 sumber dan jalankan `siapkan-kernel`. Di `input-manual`, gunakan `MODE_INPUT = "manual"`, isi teks klaim, URL dan tanggal sumber, serta tulis harapan sebelum melihat skor. Aktifkan `jalankan_model_nyata`, lalu jalankan `pratinjau-input`, `jalankan-model`, `tampilkan-hasil`, dan `grafik-skor-seed`. Simpan salinan berisi output jika diperlukan sebagai bukti. Model menerima teks klaim yang diproses dan memakai pola bahasa dari checkpoint IndoBERT. Tautan dan label acuan dicatat untuk pemeriksaan manusia. [Notebook 03 sumber](../notebooks/03_pengujian_inferensi_lokal.ipynb)

### Menguji kecocokan checkpoint dan berita baru

**Kecocokan internal.** Kurva pada Notebook 06 memakai train loss dan Macro-F1 validation yang tersedia untuk empat epoch. Untuk mengukur kesenjangan pada checkpoint akhir, gunakan teks train beku (1.660) dan validation beku (236), pastikan hash sesuai log, lalu hitung Macro-F1 pada kedua split per seed dalam mode evaluasi. Gunakan kolom `text` yang sudah dipraproses seperti pada uji paritas, dengan aturan kelas yang sama. Cocokkan keputusan validation dengan prediksi tersimpan sebelum membandingkan kedua split. F1 train tinggi disertai F1 validation yang jauh lebih rendah memberi indikasi overfitting. Keduanya rendah dengan definisi tugas dan baseline yang sama memberi indikasi underfitting. Diagnosis tren per epoch membutuhkan checkpoint tiap epoch atau eksperimen yang mencatat metrik sejenis pada kedua split. [Log training](../log_training.json) · [Uji paritas](../uji_paritas_inferensi.py)

Jalankan `.\.venv\Scripts\python.exe -u ukur_paritas_dan_train.py` dari akar proyek untuk pengukuran checkpoint akhir. Skrip mengirim daftar teks dalam batch kecil pada CPU, menampilkan progres, dan melanjutkan ke train setelah 708 keputusan validation cocok. CSV train dan JSON audit diterbitkan setelah pengukuran lengkap. Catat keduanya bersama untuk menelusuri hash, metrik per seed, dan bukti paritas. [Skrip pengukuran](../ukur_paritas_dan_train.py)

**Generalisasi pada berita baru.** Tetapkan rentang tanggal setelah data dan model dibekukan. Tentukan label acuan dari bukti publik sebelum melihat prediksi, simpan kutipan dan tanggal sumber, dan kelompokkan parafrasa dari peristiwa atau klaim yang sama. Periksa terhadap train, validation, dev-test, arsip diagnostik, dan pilot terdahulu. Pra-pemeriksaan memberi kecocokan persis serta kandidat kemiripan teks. Bandingkan konteks klaim secara manual untuk memeriksa kesamaan peristiwa atau parafrasa. Catat SHA-256 manifest sebelum menjalankan checkpoint beku. Saat melaporkan hasil, sertakan cakupan, benar per keputusan biner, dan benar per seluruh masukan. Grafik satu klaim menunjukkan perilaku lokal, sedangkan metrik generalisasi memakai seluruh set baru. [Protokol §11.4](PROTOKOL_PRAREGISTRASI.md#114-rencana-prospektif-pilot-klaim-dan-ocr)

### Uji evaluator sebelum evaluasi final

Dari akar proyek, jalankan `.\.venv\Scripts\python.exe -u uji_evaluator_final.py`. Skrip membaca teks beku dari `val.csv` dan memakai `train.csv` untuk memasang pembanding TF-IDF dan Logistic Regression. Model dasar dan tokenizer dimuat dari cache lokal pada revisi audit. Setiap checkpoint CE diverifikasi dengan SHA-256 dan menghasilkan kelas lewat `argmax` secara terpisah.

Uji paritas lulus jika **708 dari 708** keputusan kelas cocok dengan arsip setelah pencocokan ID dan label. JSON baru di `reports/uji_evaluator_validation_*.json` menyimpan prediksi menurut ID, hash, metrik tiap seed, rerata dan simpangan baku sampel, serta McNemar eksak. Catat ketidakcocokan bila terjadi. Angka ini adalah hasil validation. Pada evaluasi final, gunakan aturan per seed serta ketentuan riwayat LOCKBOX di protokol. [Uji evaluator](../uji_evaluator_final.py) · [Protokol](PROTOKOL_PRAREGISTRASI.md#113-model-paritas-historis-dan-status-lockbox)

Sel **10.7** Notebook 06 menghitung akurasi dan Macro-F1 TF-IDF + Logistic Regression serta tiga seed IndoBERT CE pada 236 klaim Validation yang sama setelah memeriksa hash sumber, ID, label, dan prediksi CE. Untuk lampiran, gunakan [PNG 300 dpi](../reports/figures/pembanding_validation_ce_tfidf.png) bersama [laporan sumber 4 Desember](../reports/uji_evaluator_validation_20261204_111929_609533.json).

### Evaluasi final LOCKBOX

Setelah konfigurasi dan pelaporan dikunci, mode `--lockbox` menerima path JSON latihan Validation yang lulus paritas pada lingkungan dan artefak yang sama. Evaluator memeriksa hash data terhadap manifest dan mencadangkan `reports/evaluasi_lockbox_final.json` saat mulai evaluasi. Catatan ini memuat status eksekusi, hasil tiap seed yang sudah selesai, dan identitas data serta model. Keberadaan catatan pelaksanaan menghalangi evaluasi ulang melalui skrip. Untuk Bab 4, jalankan Bagian 0 lalu sel **7.1** Notebook 06. Sel itu membaca laporan JSON yang sudah disimpan dan menampilkan tabel final dari status `selesai`. [Aturan pelaksanaan final](PROTOKOL_PRAREGISTRASI.md#12-pelaksanaan-evaluasi-final-lockbox-pada-9-desember-2026) · [Laporan latihan 9 Desember](../reports/uji_evaluator_validation_20261209_094110_289557.json)

Evaluasi 9 Desember 2026 tercatat selesai untuk tiga seed pada 236 klaim. Pakai laporan tersebut sebagai sumber tabel akurasi, Macro-F1, matriks kebingungan, dan perbandingan baseline. [Laporan final LOCKBOX](../reports/evaluasi_lockbox_final.json)

### Contoh laporan yang dapat dibuka di 06

Pada **25 November 2026**, empat modul Python menjalankan 45 tes dan satu berkas frontend menjalankan 27 tes. Semuanya lulus pada fixture. Pra-pemeriksaan menemukan 12 kelompok klaim unik dari target 40. Percobaan gambar pertama berhenti pada mesin OCR sebelum klasifikasi. Untuk menampilkan tabel lengkap, isi `RUN_SISTEM` dengan nama [laporan uji sistem pertama](../reports/uji_sistem_manual_20261125_070730_248494.json).

Pengulangan OCR memakai gambar contoh yang sama dan akses cache lokal pada profil Windows. Mesin mencapai tahap klasifikasi dengan status `dinilai`. Untuk membaca pengulangan, pilih [laporan uji OCR kedua](../reports/uji_sistem_manual_20261125_073308_498479.json). Satu gambar ini menguji alur perangkat lunak. CER/WER untuk delapan gambar pilot memerlukan transkripsi acuan dan pengujian berpasangan pada bagian 5.
