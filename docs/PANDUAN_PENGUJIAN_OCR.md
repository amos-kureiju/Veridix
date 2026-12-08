# Panduan pengujian dan evaluasi OCR

Tanggal bukti awal: **6 November 2026**. Sinkronisasi kontrak dan jalur aplikasi: **23 November 2026**. Status: **pengujian awal terkontrol; evaluasi domain akhir belum selesai**. Angka 6 November di bawah tetap merupakan hasil historis, bukan pengukuran ulang saat sinkronisasi.

Dokumen ini menjadi acuan menjalankan pengujian, memilih masukan, membaca hasil, dan mencatat perubahan. Panduan perlu digunakan bersama tes otomatis; keberadaan dokumen tidak menjamin kode bebas kesalahan. Setelah perubahan kode atau data, perbarui bukti pengujian di dokumen ini.

## 1. Alur dan batas pengujian

Alur bersama: **unggah gambar → OCR → periksa/sunting teks → analisis**. Setelah itu jalur klaim dan naskah berbeda:

| Jalur | Permintaan dengan prefix bawaan `/api/v1` | Hasil dan penyimpanan |
| --- | --- | --- |
| Klaim singkat | `/detect/image` menghasilkan teks editor; analisis memakai `/detect/text` dengan `input_type: IMAGE`. | Hasil klaim mempunyai ID untuk riwayat dan feedback sesuai hak akses. |
| Naskah atau beberapa gambar | OCR setiap gambar memakai `/detect/image`; teks atau daftar `pages` yang dikonfirmasi dikirim ke `/detect/document`. | Keputusan dan cakupan per segmen berada pada sesi halaman. Jalur ini belum menyimpan riwayat/feedback per segmen. |

Pada UI sekarang, teks lebih dari 60 kata atau pilihan analisis naskah memakai jalur dokumen. Periksa route yang benar-benar dikirim, bukan menganggap setiap hasil OCR selalu menjadi riwayat klaim. Lihat [halaman utama](../frontend/src/app/page.tsx), [rute](../src/api/routes/detection_routes.py), dan [Panduan Teks Panjang](PANDUAN_TEKS_PANJANG_DAN_MULTI_GAMBAR.md).

| Bagian | Tanggung jawab |
|---|---|
| `src/utils/ocr_extractor.py` | Menyiapkan gambar, memuat mesin OCR, membaca baris/skor, dan menghitung fitur kualitas. |
| `src/utils/ocr_pipeline.py` | Validasi masukan, pembersihan teks OCR, gerbang kualitas, kategori hasil, dan identitas kebijakan. |
| `src/api/routes/detection_routes.py` | Menghubungkan pipeline dengan unggahan HTTP; memisahkan hasil klaim tersimpan dari analisis naskah selama sesi. |
| `frontend/src/components/detector/NewsInputForm.tsx` | Unggah, preview, loading, penolakan, editor, dan pengiriman teks terakhir. |
| `uji_ujung_ke_ujung.py` | Pemeriksaan fungsi OCR → model dan laporan setiap masukan. |
| `uji_ocr_berpasangan.py` | Perbandingan transkripsi manual/OCR dan keluaran model pada pasangan tersebut. |

Skrip evaluasi memanggil inti inferensi, tetapi belum menguji seluruh gerbang HTTP, editor, autentikasi, atau database. Keberhasilan skrip tidak menggantikan pengujian melalui aplikasi.

### Notifikasi unggahan dan gangguan layanan

Penyesuaian aplikasi **27 November 2026**:

- Penolakan format/berkas tetap memakai HTTP 400 atau 413; hasil OCR yang tidak memenuhi gerbang mutu tetap HTTP 422. Alasan pipeline ditampilkan pada notifikasi **Gambar belum dapat diproses**. Gambar buram tidak otomatis dinyatakan gagal; alasan mengikuti hasil pembacaan yang benar-benar tersedia.
- HTTP 500/502/503/504, koneksi terputus, dan timeout tetap kegagalan layanan. Hook mempertahankan pesan JSON backend yang tersedia dan memberi pesan layanan yang sesuai bila proxy hanya mengirim HTML atau respons kosong. Kegagalan ini tidak diubah menjadi penolakan mutu atau hasil analisis.
- [apiClient](../frontend/src/lib/apiClient.ts) mencatat penolakan OCR sebagai `[API Validation]` dan gangguan layanan OCR sebagai `[API Service]` melalui `console.warn`, lalu tetap menolak promise agar hook menampilkan notifikasi. Diagnostik tetap dibatasi pada metode, pathname, status, kode, dan timeout; log server tidak dihapus. Penanganan ini khusus kegagalan OCR yang sudah ditangani UI, tanpa mematikan pelaporan galat Next.js secara global.
- [Form unggahan](../frontend/src/components/detector/NewsInputForm.tsx) mempertahankan preview, mengosongkan teks yang gagal dibaca, dan menonaktifkan analisis. **Coba lagi** mengulang gambar yang sama hanya setelah tindakan pengguna; **Pilih gambar lain** membuang konteks gambar lama sebelum memilih penggantinya. Pesan lama dihapus ketika percobaan baru dimulai. Penggantian/batal tetap mengabaikan respons terlambat.
- OCR tetap memakai batas waktu request 180 detik. [Proxy Next.js](../frontend/next.config.mjs) diberi batas 330 detik agar tidak memutus OCR setelah bawaan 30 detik dan juga memberi ruang bagi request penjelasan naskah yang dibatasi 300 detik. Perubahan konfigurasi memerlukan restart Next.js. Backend yang berhenti tetap menyebabkan permintaan gagal.

Verifikasi penyesuaian ini: **110 tes mock frontend lulus** melalui `test_frontend_guest_access.cjs`, `test_frontend_ocr.cjs`, `test_ocr_hook.cjs`, dan `test_multi_image_ocr.cjs`; TypeScript serta validasi konfigurasi terhadap versi Next.js terpasang lulus. Skenario mencakup penolakan kualitas, gangguan proxy/layanan, timeout, retry, dan pencegahan analisis sebelum OCR diterima. Ini bukan pengujian browser HP, OCR/checkpoint nyata, atau database pengguna.

## 2. Aturan yang dipertahankan selama baseline

- Gunakan pipeline aktif yang sama untuk aplikasi dan skrip; jangan menyalin logika pembersihan ke notebook.
- Pertahankan bobot, praproses model, aturan konsensus, dan ambang domain selama perbandingan OCR.
- Kebijakan awal saat diverifikasi: berkas maksimal 10 MiB, maksimal 20 juta piksel, format PNG/JPEG/WebP (MPO sebagai varian JPEG), minimal 10 kata dan 50 karakter setelah pembersihan, serta rerata confidence minimal 0,60.
- Resize lebar maksimal 1400 dan margin gambar 15 piksel adalah baseline, bukan jaminan semua huruf terbaca.
- Confidence OCR bukan akurasi transkripsi atau kebenaran klaim. Jangan memperbaiki nama, angka, atau negasi secara otomatis untuk mengecilkan CER/WER.
- Padding token dinamis tetap eksperimen terpisah selama investigasi paritas. Perubahan margin gambar juga harus menjadi kandidat eksperimen yang dicatat tersendiri.

Nilai aktual tetap diperiksa dari kode dan kebijakan yang dicatat pada setiap putaran; jangan mengandalkan angka dalam panduan jika kode telah berubah.

## 3. Menyiapkan pasangan gambar dan acuan

Transkripsi manual dibuat dengan membaca gambar secara langsung, lalu diperiksa kembali sebelum menjalankan evaluasi. Hasil OCR tidak digunakan untuk menentukan acuan. Pertahankan kapitalisasi, angka, tanda baca, dan spasi sesuai kebijakan penilaian.

Pasangan contoh yang telah diperiksa secara visual:

| ID | Gambar | Transkripsi manual |
|---|---|---|
| U01 | `data/sample_probe.png` | `KEMENTERIAN KEUANGAN MEMASTIKAN BANSOS TAHUN 2026` |
| U02 | `data/sample_panjang.png` | `[KUTIPAN RESMI PRESIDEN RI] Presiden Joko Widodo menegaskan bahwa penyaluran bantuan sosial tahun anggaran baru harus tepat sasaran.` |

U01 memiliki 49 karakter dan 6 kata. Acuan U02 sekarang mencakup judul yang terlihat pada gambar, dengan total 132 karakter dan 18 kata. Gunakan transkripsi seluruh gambar untuk metrik OCR. Jika yang ingin diuji hanya isi kutipan, tetapkan area pembacaan yang sama pada gambar dan transkripsi sebelum pengujian.

Jika memakai `--dataset`, format saat ini adalah JSON berupa daftar objek:

```json
[
  {
    "id": "U01",
    "kategori": "teks_pendek",
    "gambar": "data/sample_probe.png",
    "deskripsi": "Teks pendek untuk memeriksa gerbang kualitas",
    "transkripsi_manual": "KEMENTERIAN KEUANGAN MEMASTIKAN BANSOS TAHUN 2026"
  }
]
```

Runner memerlukan daftar JSON yang tidak kosong, berisi objek dengan `id` unik dan tidak kosong, `gambar` tidak kosong, serta `transkripsi_manual` bertipe string yang wajib disediakan. Acuan string kosong sah untuk kasus tanpa teks; acuan yang hilang berbeda dari acuan kosong. Manifest yang tidak ditemukan atau rusak ditolak sebelum model dimuat. Gambar yang hilang pada manifest yang sah tetap dicatat sebagai kegagalan kasus, bukan dibuang.

Periksa kesesuaian acuan dengan gambar sebelum menjalankan. Simpan identitas kelompok gambar sumber agar versi jelas/buram dari gambar yang sama tidak tersebar antara set kalibrasi dan evaluasi akhir. Label kebenaran klaim, jika digunakan untuk akurasi model, membutuhkan verifikasi terpisah dari transkripsi.

### Manifest pilot eksternal

Pilot teks v1 memiliki 40 klaim dengan 10 per sel. Hasil inferensinya tersimpan di [laporan pilot teks](../reports/pilot_40_klaim_v1.csv). Gunakan manifest versi itu sebagai acuan pilot OCR. Untuk mengonfirmasi dua calon per sel berdasarkan urutan ID tanpa inferensi, pakai:

```powershell
.\.venv\Scripts\python.exe uji_ocr_berpasangan.py --pilot-csv data/pilot_40_klaim.csv --cek-pilot
```

Gunakan delapan calon dari daftar yang sudah dicatat. Untuk klaim yang dikutip oleh pemeriksa fakta, pilih gambar unggahan atau dokumen yang memuat klaim yang diuji. Contohnya, ANTARA/JACX menampilkan reproduksi unggahan untuk `PLT_036`, Liputan6 menunjukkan poster sumber untuk `PLT_006`, dan CekFakta menautkan unggahan serta arsip untuk `PLT_027`. Periksa gambar, izin penggunaan, dan cakupan teks sebelum menyalin. Catat alasan serta aturan penggantian jika gambar calon tidak dapat digunakan dan lakukan pemilihan sebelum inferensi OCR. [ANTARA/JACX](https://www.antaranews.com/berita/5811787/hoaks-prabowo-tutup-mbg-karena-krisis-ekonomi) · [Liputan6](https://www.liputan6.com/cek-fakta/read/8307927/cek-fakta-hoaks-purbaya-yudhi-sadewa-dilantik-menjadi-ketua-kpk) · [CekFakta](https://cekfakta.com/focus/36936)

Isi `data/pilot_ocr_8.json` dengan delapan objek yang memiliki `id` dari pilot teks, `gambar` sebagai jalur dari root proyek, dan `transkripsi_manual` berdasarkan teks yang terlihat pada tiap gambar. Isi `sha256_gambar` dengan hasil `Get-FileHash -Algorithm SHA256`. Catat sumber, tanggal tangkapan, serta area gambar yang dipakai. Tetapkan transkripsi sebelum menjalankan OCR. Catat bahwa pengukuran gambar dilakukan setelah hasil pilot teks v1 tersedia.

```powershell
.\.venv\Scripts\python.exe uji_ocr_berpasangan.py --pilot-csv data/pilot_40_klaim.csv --dataset data/pilot_ocr_8.json --cek-pilot
Get-FileHash -Algorithm SHA256 -LiteralPath 'data\pilot_40_klaim.csv','data\pilot_ocr_8.json'
.\.venv\Scripts\python.exe uji_ocr_berpasangan.py --pilot-csv data/pilot_40_klaim.csv --dataset data/pilot_ocr_8.json --output reports/ocr/pilot_ocr_8_v1.json
```

Pemeriksaan OCR pilot meminta dua ID per sel, transkripsi terisi, dan hash delapan gambar yang cocok serta unik. Mode `--cek-pilot` menyelesaikan pemeriksaan tanpa memuat OCR atau model. Laporan OCR pilot mengikat CSV klaim dan JSON gambar melalui hash. [Notebook Bab 4](../notebooks/06_laporan_evaluasi_veridix.ipynb) membaca hasil teks dan OCR sebagai laporan terpisah. Simpan juga kasus ditolak atau gagal dalam laporan.

Saat ini jalur gambar relatif mengikuti direktori kerja. Jalankan perintah dari root proyek `E:\SEMESTER 5\TA\PROJECT`.

### Diagnostik delapan gambar render bersih

Generator memilih delapan ID yang sudah dicatat di panduan Jupyter dan membuat satu paket di `data/sintetis/pilot_ocr_8/`. Setiap gambar menampilkan seluruh teks klaim dengan font dan tata letak yang sama. Kategori `render_sintetis` tercatat pada metadata PNG, manifest, dan hasil evaluator. Kolom `transkripsi_manual` memakai teks yang dirender sebagai acuan, dengan spasi dirapikan. Generator menerbitkan gambar dan manifest bersama serta menolak direktori tujuan yang sudah ada.

```powershell
.\.venv\Scripts\python.exe buat_pilot_ocr_8.py
.\.venv\Scripts\python.exe uji_ocr_berpasangan.py --dataset data/sintetis/pilot_ocr_8/manifest.json --output reports/ocr/diagnostik_render_pilot_8_v1.json
```

Perintah pertama hanya membentuk gambar dan menghitung SHA-256. Perintah kedua memverifikasi hash gambar sebelum menjalankan OCR dan model. Laporkan hasilnya sebagai pengujian gambar render bersih. Jalur `--pilot-csv` menolak kategori `render_sintetis` dan memakai manifest tersendiri untuk gambar sumber pada Notebook 07.

## 4. Urutan menjalankan tes

### A. Tes otomatis sebelum OCR nyata

Jalankan dari PowerShell di root proyek:

```powershell
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_ocr_cli tests.test_ocr_evaluation -v
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_ocr_routes -q
node --test tests/test_frontend_guest_access.cjs tests/test_frontend_ocr.cjs tests/test_ocr_hook.cjs tests/test_verdict_feedback.cjs
.\frontend\node_modules\.bin\tsc.cmd --noEmit --incremental false -p frontend/tsconfig.json
```

Jalankan dua perintah Python sebagai proses terpisah seperti contoh; pengujian route menggunakan modul tiruan untuk mengisolasi dependensi.

Hasil historis pada 6 November 2026 (cakupan ini tidak menyatakan jumlah tes pada revisi sekarang):

| Pemeriksaan | Hasil | Batas bukti |
|---|---|---|
| CLI dan evaluasi berpasangan | 19/19 lulus: 12 CLI + 7 evaluasi | OCR dan evaluator diganti tiruan pada pengujian kasus. |
| Endpoint gambar | 13/13 lulus | Permintaan HTTP ke aplikasi uji dengan pipeline tiruan. |
| Frontend | 84/84 lulus | Harness komponen/hook dan permintaan tiruan; belum browser nyata. |
| TypeScript | Lulus | Pemeriksaan tipe; bukan pengujian perilaku browser. |

Tidak ada mesin OCR, bobot model, atau akun/database sebenarnya yang digunakan pada verifikasi otomatis ini. Impor modul tetap dapat memuat pustaka seperti Torch; itu berbeda dari inisialisasi mesin dan pemuatan bobot.

Pemeriksaan runner pada **23 November 2026**, dijalankan sebagai dua proses terpisah:

| Perintah modul unittest | Hasil | Cakupan |
| --- | ---: | --- |
| `tests.test_ocr_evaluation -v` | 17/17 lulus | Fixture manifest, hasil model, ringkasan `main()`, kelanjutan batch, pasangan ambigu, dan perlindungan laporan. |
| `tests.test_ocr_cli -q` | 12/12 lulus | Fixture CLI OCR ke model. |

Keduanya menggunakan OCR/evaluator tiruan. Hasil ini tidak mengukur ulang CER/WER atau prediksi checkpoint pada gambar nyata. Perintah Python pada bagian ini dapat dipakai untuk menjalankan ulang modul tersebut di lingkungan proyek.

### B. Ulangi dua pasangan dengan acuan yang benar

Perintah berikut memakai dua gambar default dan membuat nama laporan bertimestamp di `reports/ocr`:

```powershell
.\.venv\Scripts\python.exe -B -X utf8 uji_ocr_berpasangan.py
```

Perintah ini menjalankan OCR dan model sebenarnya; jangan menjalankannya sebagai tes mock. `--dataset` memilih manifest yang sudah disiapkan, sedangkan `--output` hanya menerima nama keluaran baru. Runner menolak tujuan yang sudah ada sebelum memuat model dan juga menolak benturan saat publikasi laporan. Laporan ditulis atomik; gambar, manifest, dan laporan lama tidak ditimpa.

Kesalahan argumen, manifest, atau tujuan yang ditolak sebelum eksekusi menghasilkan exit code 2. Kegagalan per kasus tetap menghasilkan laporan dan exit code 1; kegagalan publikasi laporan juga menghasilkan exit code 1 tanpa menimpa keluaran yang sudah ada. Penolakan input/mutu yang sah bukan otomatis galat eksekusi. Exit code 0 menyatakan runner selesai tanpa galat yang dicatat, bukan bahwa OCR atau klasifikasi seluruh kasus benar.

Laporan historis berikut memakai gambar yang tersedia pada **6 November 2026, 11:09:40 UTC+07:00**. Hash kedua gambar berbeda dari berkas dengan nama yang sama saat ini. [Laporan 6 November](../reports/ocr/evaluasi_berpasangan.json)

| Kasus | CER / WER | Hasil pada teks manual | Hasil pada teks OCR |
|---|---|---|---|
| U01 | 0% / 0% | Ditolak karena pendek | Ditolak kualitas; inferensi jalur OCR dilewati |
| U02 | 1,9231% / 21,4286% | `dinilai`, `TIDAK BERPOLA HOAKS`, suara 0/3 | `ambigu`, suara 2/3 |

Pada gambar U02 saat itu, laporan mencatat `label_sama=false` dan perbedaan bacaan pada `Presiden → residen` serta `tepat → te pat`. Kasus historis ini menunjukkan sensitivitas keluaran terhadap variasi transkripsi tersebut. [Laporan 6 November](../reports/ocr/evaluasi_berpasangan.json)

Percobaan sebelumnya dengan acuan berbeda menghasilkan CER/WER 104,4%/100% dan 43,4%/61,9%. Angka tersebut tidak digunakan untuk baseline ketepatan OCR. Mengubah acuan di kode tidak memperbarui laporan lama; simpan keluaran baru setiap putaran. Hasil metrik di atas bukan target yang harus dicapai dengan mengubah acuan; hasil eksekusi berikutnya tetap dicatat apa adanya.

**Pengujian ulang 23 November 2026.** Percobaan pertama mencatat dua galat mesin karena proses tidak dapat membaca cache lokal UVDoc. CER/WER tidak tersedia dan runner keluar dengan kode 1. Percobaan berikutnya membaca gambar U02, tetapi acuan awalnya belum mencakup judul pada gambar. CER 26,9231% dan WER 28,5714% pada percobaan itu mencakup selisih cakupan transkripsi. Pemeriksaan visual mengonfirmasi judul sebelum acuan dibetulkan. [Percobaan dengan galat akses cache](../reports/ocr/evaluasi_berpasangan_20261123_verifikasi_runner.json) · [Percobaan dengan acuan belum lengkap](../reports/ocr/evaluasi_berpasangan_20261123_verifikasi_ulang.json)

Putaran dengan acuan terverifikasi selesai dengan kode 0. PaddleOCR 3.7.0, PaddlePaddle 3.3.1, PaddleX 3.7.2, PyTorch 2.14.0, dan Transformers 5.17.0 dijalankan di CPU Windows dari cache lokal. IndoBERT memakai aturan `unanimous` dan verifikasi artefak aktif.

| Kasus | CER / WER | Hasil jalur manual dan OCR |
|---|---|---|
| U01 | 0% / 0% | OCR membaca seluruh teks dan gerbang mutu menolaknya karena pendek. Tidak ada pasangan keputusan model. |
| U02 | 0% / 0% | OCR membaca judul dan isi. Transkripsi manual dan OCR sama-sama `dinilai`, **TIDAK BERPOLA HOAKS**, dengan suara 0/3. |

Penyebutnya dua gambar terukur, satu gambar lolos gerbang OCR, dan satu pasangan keputusan model. Kedua berkas gambar berbeda hash dari laporan 6 November, sehingga angka ini tidak digunakan untuk mengukur peningkatan terhadap laporan historis. [Laporan dengan acuan terverifikasi](../reports/ocr/evaluasi_berpasangan_20261123_acuan_terverifikasi.json)

### C. Lengkapi lima kondisi fungsional

| Kondisi | Ekspektasi yang diperiksa |
|---|---|
| Teks jelas, cukup panjang, dan dalam domain | Ada contoh yang benar-benar lolos OCR dan diteruskan ke model. |
| Buram | Catat bacaan, confidence, dan hasil gerbang; ukur bacaan buruk yang lolos maupun bacaan layak yang tertolak. |
| Tanpa teks | Jika OCR selesai dengan teks kosong, hasil masuk penolakan kualitas. Acuan kosong memiliki CER/WER tidak tersedia dan jumlah sisipan dicatat. |
| Teks pendek | Ditolak kualitas sebelum inferensi pada jalur hasil OCR. |
| Format tidak didukung, misalnya BMP | Ditolak input sebelum pengenalan teks; CER/WER tidak tersedia. |

Gambar buram tidak otomatis ditolak. Penolakan harus dijelaskan oleh gerbang yang benar-benar berjalan. Seluruh masukan tetap masuk total, termasuk berkas hilang, penolakan, dan galat.

### D. Periksa aplikasi melalui browser

1. Masuk dengan akun uji yang ditetapkan dan unggah gambar jelas.
2. Periksa preview, loading, hasil OCR, serta pesan ketika unggahan ditolak.
3. Koreksi `residen` menjadi `Presiden` dan `te pat` menjadi `tepat` pada editor jika kesalahan itu muncul.
4. Untuk jalur klaim, periksa `/detect/text`, teks editor terakhir, dan `input_type: IMAGE`. Untuk naskah atau teks lebih dari 60 kata, periksa `/detect/document` dan teks/urutan `pages` yang dikonfirmasi; payload ini tidak memakai kontrak klaim.
5. Pada jalur klaim, cocokkan teks dan hasil dengan riwayat setelah refresh dan masuk ulang. Pada jalur naskah, cocokkan hasil per segmen serta cakupan selama sesi; jangan menganggapnya sudah tersimpan di riwayat.
6. Uji ganti/batalkan gambar saat loading: respons gambar sebelumnya tidak boleh menimpa gambar terbaru. Untuk beberapa gambar, uji urutan dan satu gambar gagal tanpa menyamarkan hasil halaman lain.
7. Periksa feedback hanya pada ID hasil klaim tersimpan yang memenuhi syarat, serta pemisahan data dua akun uji. LIME klaim memakai `/{detection_id}/explain`; LIME naskah memakai `/document/explain` untuk segmen asal yang sah.

Unggahan yang ditolak OCR tetap dicatat pada laporan evaluasi; tidak otomatis menjadi entri riwayat aplikasi. Sumber `IMAGE` tidak membuktikan gambar asli disimpan. Uji skrip OCR berpasangan juga tidak menguji route dokumen, editor, riwayat, atau feedback melalui browser.

## 5. Aturan membaca metrik dan latensi

- CER = jarak edit karakter / jumlah karakter acuan; WER = jarak edit token / jumlah token acuan. Skrip mempertahankan kapitalisasi dan tanda baca; WER memakai pemisahan `split()`.
- Rasio dapat melebihi 100% karena penyisipan. Acuan kosong tidak memiliki rasio yang sah; catat `null` beserta jumlah sisipan.
- Jika OCR selesai tetapi bacaannya kosong sementara acuan berisi teks, hitung penghapusan. Jika input ditolak sebelum OCR atau mesin gagal, gunakan metrik tidak tersedia; jangan menyamakan keduanya.
- Laporkan jumlah seluruh masukan, jumlah yang terukur, penolakan, galat, ambiguitas, serta jumlah pasangan yang dibandingkan. Nilai yang tidak tersedia tidak diganti nol.
- Ringkasan memisahkan rerata CER/WER per gambar pada OCR diterima dari rerata seluruh pasangan transkripsi yang terukur, termasuk penolakan mutu. Keduanya adalah rerata makro, bukan jumlah galat dibagi jumlah seluruh karakter/kata. Jumlah pasangan dan pembagi setiap gambar tetap dicatat; acuan kosong, penolakan sebelum OCR, serta galat mesin tidak diberi rasio buatan.
- Hanya dua hasil model yang sama-sama valid dan berstatus `dinilai` atau `ambigu`, lengkap dengan tiga keputusan seed serta aturan voting yang dapat dibandingkan, menjadi pasangan model pembanding. `label_sama` dan `votes_sama` dilaporkan terpisah. Penolakan input/domain yang sah tetap dicatat; kegagalan atau kontrak model rusak bukan pasangan valid. Dua hasil ambigu yang sama tidak membuktikan ketepatan atau ketahanan semantik.
- Pengukuran pertama/warm memakai gambar sama. Jalankan beberapa proses baru dan beberapa pengulangan warm; laporkan jumlah pengulangan, median, variasi, perangkat, dan versi runtime. Laporan historis 6 November mencatat 7,477 detik dan 2,740 detik (sekitar 2,7×); satu perbandingan hanya pengamatan awal.
- Skrip sekarang memuat IndoBERT sebelum pengukuran OCR. Angka tersebut bukan waktu awal seluruh aplikasi, serta belum memisahkan inisialisasi OCR, praproses, dan pengenalan.

## 6. Kontrak sinkronisasi 23 November dan batas yang tersisa

Kontrak runner yang diselaraskan pada revisi ini:

- `--dataset` yang tidak ditemukan tidak beralih ke default. Manifest daftar/objek, ID unik, jalur gambar, dan keberadaan string acuan diperiksa sebelum inferensi; acuan kosong tetap sah untuk kasus tanpa teks.
- Keluaran model diperiksa dengan kontrak yang dipakai API. Penolakan input/domain dibedakan dari kegagalan; hanya pasangan model valid masuk perbandingan konsistensi.
- Ringkasan memisahkan OCR diterima, penolakan, galat, seluruh metrik transkripsi terukur, dan pasangan model valid. Kasus gagal tidak menghilang dari total.
- Laporan atomik dan penolakan overwrite menjaga laporan lama. Gunakan nama baru walaupun putaran sebelumnya gagal.
- Laporan menyertakan kebijakan/konfigurasi OCR dan hash yang tersedia, metadata audit model yang tersedia, teks praproses, suara/keputusan seed, serta skor debug yang dibulatkan. Skor debug bukan representasi probabilitas dengan presisi penuh; keputusan biner asli tetap acuan voting.

Hasil tes revisi ini harus dilaporkan terpisah dari tabel historis 6 November, dengan command, cakupan fixture, dan revisi kode. Perubahan runner tidak memperbarui otomatis laporan `evaluasi_berpasangan.json` yang lama.

Hal yang tetap memerlukan bukti:

- Identitas model OCR yang benar-benar dipilih, versi runtime lengkap, dan perangkat harus diverifikasi pada lingkungan pengujian. `lang="id"` dan hash kebijakan saja tidak membuktikan lingkungan identik.
- Metrik runner memakai `teks_bersih` sebelum edit pengguna. Evaluasi OCR mentah dan edit pengguna merupakan perbandingan terpisah; jangan menyebut ketiganya sudah diukur hanya karena tersedia satu CER/WER.
- Transkripsi dan label klaim independen, gambar nyata, kondisi kamera/buram/miring, serta jumlah sampel pilot masih perlu disiapkan dan diperiksa sebelum inferensi. Dua gambar default dan fixture tidak membuktikan generalisasi.
- Browser, akun sebenarnya, penyimpanan riwayat/feedback klaim, dan perilaku naskah selama sesi memerlukan pengujian integrasi tersendiri. Tes mock tidak membuktikan PostgreSQL atau perangkat kamera nyata.
- Fixture terbaru mencakup ringkasan `main()`, kegagalan model per kasus, pasangan ambigu yang valid, kelanjutan batch, perlindungan keluaran, dan penyebut. Kelulusan fixture membuktikan perilaku yang dicakupnya; sebelum memperbesar dataset, bekukan konfigurasi dan manifest serta periksa kembali hasil pada gambar acuan yang benar.

## 7. Catatan setiap putaran

Gunakan catatan berikut bersama keluaran JSON baru:

```text
Tanggal / ID putaran:
Commit atau perubahan kode:
Manifest dan hash gambar:
Pemeriksa transkripsi manual:
Versi pipeline / hash kebijakan / konfigurasi OCR:
Model OCR / versi runtime / perangkat:
Aturan keputusan model:
Perintah dan jalur laporan:
Jumlah seluruh masukan / terukur / diterima / ditolak / galat / ambigu:
Jumlah pasangan transkripsi terukur / pasangan model valid:
CER/WER mentah dan bersih, berikut pembaginya:
Jumlah pengulangan dan hasil latensi:
Hasil uji editor / riwayat / feedback jika dilakukan:
Keterbatasan dan keputusan menerima atau menolak kandidat:
```

Notebook Jupyter membaca keluaran yang sudah diverifikasi untuk tabel dan grafik; notebook tidak menetapkan ulang acuan atau mengubah praproses aplikasi. Rencana perubahan awal disimpan sebagai arsip di [RENCANA_OPTIMASI_OCR.md](RENCANA_OPTIMASI_OCR.md).

## 7. Rancangan uji waktu OCR dan kamera HP

Rancangan uji pada **4 Desember 2026** memakai tiga gambar uji yang sudah tersedia. Tetapkan kombinasi sebelum mengukur. Kondisi satu gambar memakai `sample_panjang.png`. Kondisi dua gambar menambahkan `sample_buram.png`. Kondisi tiga gambar menambahkan `sample_probe.png`. Simpan SHA-256, ukuran berkas, serta daftar gambar setiap percobaan. Hasil berlaku untuk kombinasi tersebut, termasuk gambar yang dapat ditolak oleh gerbang mutu.

Untuk pengukuran di browser, buka aplikasi uji lokal dan tunggu sesi serta halaman siap. Mulai stopwatch saat pemilihan berkas dikirim ke form. Akhiri saat semua gambar memiliki status terminal di UI, termasuk penolakan. Form tunggal dipakai untuk satu gambar. Form banyak gambar dipakai untuk dua dan tiga gambar dan menjalankan satu permintaan OCR per gambar berurutan. Catat durasi total di browser, waktu tiap respons HTTP, jumlah gambar siap, penolakan, dan galat. Pengukuran ini berfokus pada tahap OCR sebelum analisis klaim atau naskah.

Lakukan satu percobaan awal satu gambar saat mesin OCR belum dipakai pada proses uji. Sesudahnya, urutan pengulangan adalah **1–2–3**, **2–3–1**, lalu **3–1–2** gambar. Pisahkan percobaan awal dari ringkasan kondisi hangat. Laporkan jumlah percobaan selesai dan durasi median tiap kondisi hangat jika terukur. Simpan percobaan gagal beserta alasan dan status yang sempat terukur. Pakai akun uji pada lingkungan terisolasi. Catat revisi, lingkungan browser, dan identitas runtime OCR.

Untuk kamera, lakukan percobaan pada **HP fisik** dengan kamera bawaan browser. Catat perangkat, OS, browser, serta konteks alamat aplikasi uji. Coba satu kali batal dari pemilih foto dan satu kali ambil serta konfirmasi foto. Amati apakah pratinjau dan status OCR sesuai setiap tindakan. Bila mengukur waktu, catat buka kamera, konfirmasi hingga pratinjau, dan OCR sebagai tahap berbeda. Catat kasus aktual pada `browser:camera` di Notebook 07 dan gunakan tangkapan yang sudah disamarkan. [Panduan observasi perangkat](PANDUAN_PENGEMBANGAN_KAMERA_OCR.md#10-evaluasi-kualitas-foto-dan-dampak-ke-model)

### Hasil benchmark browser 4 Desember 2026

Pengukuran dilakukan pada Windows dengan browser Chromium headless, frontend Next.js mode pengembangan, backend loopback, PaddleOCR 3.7.0, dan akun uji SQLite memori. Seluruh 10 percobaan mencapai status terminal di UI. Dari 19 permintaan OCR, 10 mendapat HTTP 200 dan 9 mendapat HTTP 422 karena mutu teks. Percobaan pertama satu gambar memerlukan **46,866 detik**. [Laporan pengukuran](../reports/uji_latensi_ocr_aplikasi_20261204_203752_568084.json)

| Jumlah gambar | Pengulangan hangat selesai | Median (detik) | Minimum–maksimum (detik) | HTTP 200 | HTTP 422 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 3/3 | 6,379 | 6,191–6,624 | 3 | 0 |
| 2 | 3/3 | 10,044 | 9,604–10,254 | 3 | 3 |
| 3 | 3/3 | 13,741 | 12,586–13,868 | 3 | 6 |

Durasi menunjukkan waktu dari pemilihan berkas hingga UI mencapai status terminal untuk kombinasi gambar uji tersebut. Median menghitung seluruh percobaan hangat yang mencapai status terminal, termasuk penolakan mutu. Pengujian ini mengukur tahap OCR di PC. [Bukti Jupyter](../reports/figures/bab4_uji_lintas_20261207_113505_903294/bukti_jupyter_06_lintas_uji.ipynb) · [Grafik PNG](../reports/figures/bab4_uji_lintas_20261207_113505_903294/uji_latensi_ocr_1_2_3_gambar.png) · [CSV per percobaan](../reports/figures/bab4_uji_lintas_20261207_113505_903294/latensi_ocr_aplikasi.csv)

Untuk pengukuran ulang dari akar proyek, jalankan `.\.venv\Scripts\python.exe -B -X utf8 -u scripts/uji_latensi_ocr_aplikasi.py`. Pilih laporan JSON yang dihasilkan melalui `RUN_LATENSI_OCR_LINTAS` di Notebook 06 Bagian 10. [Runner benchmark](../scripts/uji_latensi_ocr_aplikasi.py)

### Uji OCR 2–4 gambar dan kamera HP fisik

Notebook 07 sel **4.3** menjalankan form unggah banyak gambar dengan Chromium lokal, akun SQLite sementara, endpoint OCR aktif, dan PaddleOCR nyata. Setel `RUN_REAL_OCR_MULTI = True` untuk membuat laporan baru. Dengan sakelar `False`, sel membaca `ARSIP_OCR_MULTI` dan `LAPORAN_OCR_MULTI`. Di Notebook 06, pilih riwayat yang sama melalui `ARSIP_OCR_MULTI` dan `RUN_OCR_MULTI` untuk tabel serta grafik di **10.2.1**.

Rekap memeriksa urutan dan identitas fixture, status terminal HTTP, serta kecocokan jumlah halaman siap, judul, pratinjau, dan status UI. Untuk uji baru yang dicatat dari Notebook 07, status lulus juga mensyaratkan bahwa fixture yang jelas menghasilkan teks siap pada setiap unggahan. Grafik menampilkan status percobaan yang belum dimulai tanpa batang. CSV ekspor menyimpan seluruh percobaan, termasuk status yang terhenti dan nilai kosong yang belum terukur.

Pada 7 Desember 2026, koneksi browser run pertama terputus sebelum percobaan dimulai. Run berikutnya mencapai status terminal untuk ketiga unggahan. Pada 2, 3, dan 4 gambar, masing-masing satu halaman berisi teks siap, dengan **1, 2, dan 3 respons HTTP 422**. Ketiga unggahan memakai kembali fixture yang sama. Durasi berasal dari satu percobaan per ukuran, dengan percobaan dua gambar pada kondisi awal. Cakupan run berakhir di layar hasil OCR. [Run awal terhenti](../reports/uji_ocr_multi_browser_20261207_111111_488634.json) · [Run selesai](../reports/uji_ocr_multi_browser_20261207_111522_936640.json) · [Grafik dan sumber bukti](../reports/figures/bab4_uji_lintas_20261207_113505_903294/manifest_bukti.json)

Untuk kamera, buka aplikasi dengan akun uji pada **HP fisik** dan pilih **Unggah Gambar (OCR)** saat belum ada foto di form. Ketuk **Ambil Foto (Kamera HP)**, lalu batalkan. Amati apakah form kembali tanpa pratinjau dan hitung permintaan OCR baru di Network. Buka kamera kembali, ambil foto teks publik yang jelas, lalu konfirmasi. Catat apakah foto muncul, berapa kali `POST /api/v1/detect/image` dipanggil, status HTTP yang terlihat, dan apakah teks muncul di editor.

Isi `PENGAMATAN_KAMERA_HP` di Notebook 07 sel **4.4** dengan hasil aktual serta model HP, OS, browser, tanggal, dan nama bukti yang disamarkan. Pakai `None` untuk nilai yang belum terukur. Aktifkan `CATAT_KAMERA_HP` untuk mencatat hasil. Gunakan sel **5.2** untuk ekspor laporan kasus, lalu pilih JSON tersebut melalui `RUN_SISTEM` di Notebook 06 sel **8.1**. Ketepatan baca foto dapat dinilai terpisah dengan transkripsi acuan. [Notebook 07](../notebooks/07_uji_sistem_manual.ipynb) · [Notebook 06](../notebooks/06_laporan_evaluasi_veridix.ipynb)

## 8. Perbandingan latensi alur klaim di laptop dan HP

Pakai akun uji dan alamat aplikasi uji yang sama di laptop dan HP fisik. Catat model perangkat, OS, browser beserta versinya, jaringan, dan identitas revisi atau deployment backend. Tetapkan jumlah pasangan sebelum mulai. Catat percobaan pertama sebagai kondisi awal jika diukur, lalu jalankan percobaan hangat setelah pipeline siap. Tunggu percobaan sebelumnya selesai dan balik urutan perangkat pada pasangan berikutnya. Perbandingan mencakup waktu respons aplikasi pada jaringan uji yang dicatat.

1. Unggah salinan `data/sample_panjang.png` yang identik dari penyimpanan kedua perangkat. Cocokkan SHA-256 berkas yang dipakai dengan hash acuan yang dicetak Notebook 07. Di Network, catat waktu dan status HTTP `POST /api/v1/detect/image`. Salin status `data.dapat_dinilai` ke `dapat_dinilai` dan catat keberadaan teks hasil di `teks_ocr_ada`.
2. Pilih **analisis klaim** dari pratinjau gambar dan kirim teks yang sama dari kedua perangkat. Untuk `POST /api/v1/detect/text`, catat durasi dan HTTP, lalu salin `data.process_status` serta `data.input_type` ke tahap `analisis`. Pasangan yang sebanding memakai `dinilai` atau `ambigu` dari sumber `IMAGE`. Hitung SHA-256 UTF-8 `data.input_text` dengan `hashlib.sha256(teks.encode("utf-8")).hexdigest()` dan simpan hash dalam laporan.
3. Pada hasil deteksi baru itu, klik **Tampilkan penjelasan** satu kali. Jika POST mengembalikan `202`, ukur dari awal POST sampai GET status pekerjaan mengembalikan `completed`, termasuk waktu pemantauan. Catat HTTP respons terminal dan pesan hasil. **Penjelasan berhasil dibuat.** dengan bobot yang tampil mengonfirmasi LIME baru. Jika POST langsung mengembalikan `200` dengan pesan **Penjelasan tersedia.**, catat `lime_baru = False`. Simpan status pekerjaan, penolakan, timeout, dan galat sesuai yang terlihat.
4. Di Notebook 07, jalankan `s07-002`, `s07-004`, lalu `s07-019`. Isi identitas perangkat dan satu baris `OBSERVASI_LATENSI` per percobaan, dengan ID yang sama untuk dua percobaan dalam satu pasangan. Isi durasi dalam milidetik. Jika hanya melihat hasil UI dan Network belum tersedia, simpan pengamatannya dan isi `None` pada HTTP dan durasi yang belum diukur. Bila diulang, catat percobaan baru dengan ID baru. Setel `WRITE_LATENSI_PERANGKAT = True` sekali untuk menyimpan JSON, lalu kembalikan ke `False`. [Notebook 07](../notebooks/07_uji_sistem_manual.ipynb)
5. Isi nama JSON dari Bagian 6 pada `RUN_LATENSI_PERANGKAT` di Notebook 06 sel **10.0**, lalu jalankan **10.3** untuk melihat tabel dan grafik. Tabel menampilkan seluruh percobaan beserta alasan pasangan belum sebanding. Grafik memakai pasangan hangat dengan gambar dan teks yang sama, respons dan durasi Network tercatat di ketiga tahap, serta LIME baru. [Notebook 06](../notebooks/06_laporan_evaluasi_veridix.ipynb)

Selisih waktu relatif memakai rumus `100 × (median HP − median laptop) / median laptop`. Angka positif berarti HP memerlukan waktu lebih lama pada pasangan yang diukur. Untuk total, notebook menjumlahkan durasi tiga tahap per percobaan sebelum menghitung median. Pengukuran LIME mencakup waktu menunggu hasil pekerjaan. Aktivitas memilih foto, mengedit, dan jeda klik berada di luar penjumlahan tersebut. Pengujian kamera HP tetap dicatat sebagai observasi `browser:camera` pada Notebook 07.

Kontrak API, berkas terkait, dan langkah pengujian detail/penghapusan riwayat pengguna dicatat di [PANDUAN_RIWAYAT.md](PANDUAN_RIWAYAT.md).
