# Panduan Arsitektur dan Integritas Integrasi LIME

Dibuat: **18 November 2026**. Acuan awal: commit `80e3a12` dan perubahan lokal yang diperiksa sesudahnya.

Dokumen ini menjelaskan jalur aktif teks/OCR ke klasifikasi, penjelasan LIME, dan tampilan. Status implementasi dibedakan dari bukti pengujian. VERIDIX mendeteksi kemiripan pola bahasa dengan klaim politik Indonesia yang dilabeli hoaks pada korpus penelitian; hasilnya bukan pembuktian kebenaran berita.

## 1. Acuan dan batas pekerjaan

Aturan kerja tetap pada [AGENTS.md](../AGENTS.md) dan [Panduan Pengembangan AI](PANDUAN_PENGEMBANGAN_AI.md). Kontrak lintas sistem ada di [Referensi Sistem](REFERENSI_SISTEM.md); evaluasi transkripsi di [Panduan Pengujian OCR](PANDUAN_PENGUJIAN_OCR.md); pengambilan foto di [Panduan Kamera dan OCR](PANDUAN_PENGEMBANGAN_KAMERA_OCR.md); kepemilikan/penghapusan data di [Panduan Riwayat](PANDUAN_RIWAYAT.md).

Perbaikan integrasi ini mencakup validasi penjelasan, konteks permintaan, cache/penyimpanan, metadata pemotongan, dan penyajian atribusi. Checkpoint, hash pembanding, tokenizer/config inferensi, praproses yang membentuk masukan model, voting, dataset, dan eksperimen padding tidak diganti.

## 2. Jalur aktif dan berkas yang menjadi sumber

```mermaid
flowchart TD
    A[Teks langsung] --> D[Teks akhir dari pengguna]
    B[Gambar pilihan atau foto terkonfirmasi] --> C[Validasi gambar dan OCR]
    C --> E[Periksa dan sunting hasil OCR]
    E --> D
    D --> F[POST /detect/text]
    F --> G[inference.py: validasi, domain, praproses, keputusan seed]
    G --> H[PredictionLog dan respons klasifikasi]
    H --> I[Verdict dan riwayat]
    I -->|Permintaan pengguna| J[POST /detect/id/explain]
    J --> K[Pemilik, status, cache, lock, pembacaan ulang]
    K --> L[Persiapan teks yang sama dan LIME]
    L --> M[Satu penyimpanan penjelasan pada hasil asal]
    M --> N[useDetection: konteks dan validasi respons]
    N --> O[LimeHighlighter: teks dan bobot yang tersedia]
```

Route diagram disingkat; prefix HTTP aktif adalah `/api/v1`. OCR dan LIME adalah dua permintaan terpisah. Memilih foto atau selesai OCR tidak otomatis membuat klasifikasi maupun LIME.

Mode naskah meminta LIME lewat `POST /api/v1/detect/document/explain` untuk segmen pilihan. Izin sementara dari respons klasifikasi mengikat akun, versi sesi, teks segmen, jumlah token, dan model terverifikasi. Backend menjelaskan teks yang sama dengan inferensi segmen. Keduanya memakai tokenizer tanpa pemotongan. Komponen `LimeHighlighter` menampilkan bobot positif dan negatif pada skala bersama sesuai preferensi grafik pengguna. [Panduan teks panjang dan banyak gambar](PANDUAN_TEKS_PANJANG_DAN_MULTI_GAMBAR.md#11-mode-analisis-naskah-eksperimental-di-aplikasi).

| Bagian | Sumber aktif / tanggung jawab |
| --- | --- |
| Form dan akun | [NewsInputForm](../frontend/src/components/detector/NewsInputForm.tsx) mengirim teks editor terakhir; [halaman utama](../frontend/src/app/page.tsx) menjaga konteks akun, reset, dan `key` form. |
| Permintaan dan pembatalan | [useDetection](../frontend/src/hooks/useDetection.ts) memakai `apiClient`, ID hasil aktif, generasi permintaan, dan `AbortController`. |
| Kontrak | [Schema backend](../src/api/schemas.py) dan [tipe/parser frontend](../frontend/src/types/detector.ts). |
| HTTP dan penyimpanan | [detection_routes.py](../src/api/routes/detection_routes.py) memeriksa pemilik/status dan menyimpan hasil melalui jalur yang sesuai. |
| Model dan LIME | [inference.py](../src/ml/inference.py), kelas `Penilai`, `BackendIndoBERT`, serta predictor lazy. |
| Praproses | [praproses.py](../src/utils/praproses.py), memakai [text_pipeline.py](../text_pipeline.py) yang identitasnya diperiksa backend. |
| Penyajian | [VerdictCard](../frontend/src/components/detector/VerdictCard.tsx) dan [LimeHighlighter](../frontend/src/components/detector/LimeHighlighter.tsx). |

[inference_service.py](../src/ml/inference_service.py) dan [lime_explainer.py](../src/ml/lime_explainer.py) bukan implementasi yang dipanggil route deteksi aktif pada penelusuran ini. Keberadaan helper tersebut tidak membuktikan aplikasi menerapkan temperature scaling, zona abstain, atau konfigurasi LIME yang tertulis di sana. Jangan memindahkan route ke layanan alternatif sebagai bagian perbaikan UI/integrasi ini.

## 3. Arti teks dan angka

| Field / nilai | Arti dan batas |
| --- | --- |
| `input_text` | Masukan akhir pengguna yang diterima analisis, termasuk hasil suntingan OCR. |
| `teks_dinilai` | Hasil praproses sebelum batas tokenizer. Bukan decoding persis token yang masuk model. Saat ini bukan kolom tersendiri di riwayat. |
| `teks_dijelaskan` | Teks yang diberikan ke LIME, disertakan pada penjelasan baru. Penjelasan cache lama dapat belum memilikinya. |
| `terpotong: true` | Pemotongan diketahui pada praproses kata atau tokenizer. |
| `terpotong: false` | Kedua pengukuran diketahui tidak menunjukkan pemotongan. |
| `terpotong: null` atau metadata lama hilang | Belum cukup informasi untuk menyatakan naskah utuh. UI menampilkan ketidakpastian, tanpa cuplikan 60 kata buatan. |
| `agreement_ratio` | Rasio kesepakatan seed, bukan akurasi atau probabilitas kebenaran. |
| Bobot token LIME | Pengaruh lokal terhadap rerata skor kelas hoaks yang dijelaskan. Bukan bobot kata yang berlaku universal. |
| Confidence OCR | Indikator kepercayaan pengenalan teks; berbeda dari CER/WER maupun kesepakatan model. |

Nilai nol sah dipertahankan. Nilai tidak tersedia, kosong yang sah, penolakan, dan kegagalan tidak disatukan menjadi nol atau sukses.

## 4. Kelayakan teks dan pemotongan

- `Penilai.explain_text` memakai `siapkan_teks`, jalur validasi/persiapan yang sama untuk teks layak. Tidak ada fallback tiga kata untuk mengabaikan kegagalan persiapan.
- Route penjelasan tetap memeriksa kepemilikan dan status hasil `dinilai`/`ambigu`. Data lama yang tidak lagi layak dijelaskan menghasilkan ketidaktersediaan/galat yang terlihat, bukan aturan minimum kedua.
- Diagnostik kata menghitung teks setelah pembersihan yang sama dan opsi penyambungan yang sama, tanpa mengganti hasil praproses untuk inferensi. Kegagalan diagnostik menghasilkan tidak diketahui.
- Penghitungan token dan inferensi menggunakan lock backend yang sama. Hitungan token harus integer nonnegatif, bukan boolean; hitungan hilang/rusak/gagal menghasilkan tidak diketahui.
- Jika salah satu tahap pasti memotong, `terpotong=true`. Jika keduanya pasti tidak memotong, `false`. Keadaan lainnya `null`; kegagalan diagnostik tidak menggagalkan klasifikasi sah.
- Route tidak memakai `bool(...)` untuk metadata pemotongan. Schema, tipe, dan UI menerima nullability yang sama.

Metadata tersebut tidak mengubah checkpoint, masukan inferensi, skor, atau keputusan seed. Teks sesudah batas tokenizer belum disediakan sebagai representasi tersendiri; UI harus menjelaskan batas ini.

## 5. Konteks dan pembatalan frontend

1. Hasil klasifikasi yang diterima mengisi ID aktif. Permintaan LIME hanya memakai ID aktif itu; callback lama tidak mengambil ID cadangan dari closure hasil setelah reset.
2. Setiap permintaan LIME membawa generasi klasifikasi dan controller miliknya. Respons, error, serta finalizer diterima hanya untuk konteks yang masih sesuai.
3. Reset, analisis baru, atau unmount membatalkan permintaan LIME dan menginvalidasi konteks. Perlindungan generasi tetap diperlukan bila transport mengembalikan respons setelah pembatalan, termasuk jika ID hasil terulang pada fixture.
4. Finalizer permintaan lama tidak mematikan loading atau membuka penghalang permintaan baru. Pembaruan state yang dieksekusi React kemudian tetap memeriksa konteks, tanpa bergantung pada controller yang sudah dibersihkan finalizer.
5. Hook memeriksa bahwa respons deteksi klaim membawa objek data, ID string, dan kombinasi status serta label yang sah sebelum menyimpan hasil di UI. Hanya hasil `dinilai` dan `ambigu` yang menjadi target permintaan LIME.
6. Parser respons penjelasan memeriksa envelope sukses, pesan, penjelasan tersedia dengan boolean `true`, array token dengan setidaknya satu kata bernama nonkosong, dan teks penjelasan bila disertakan. Array kosong atau seluruh elemen rusak tidak dianggap penjelasan yang dapat ditampilkan. Payload yang tidak memenuhi kontrak tidak mengganti hasil klasifikasi atau dianggap berhasil.
7. Bobot token tetap disanitasi pada penyajian; token yang sebagian rusak tidak menjadi angka nol. Pemeriksaan envelope bukan jaminan semua bobot/diagnostik valid.
8. Kegagalan penjelasan mempertahankan hasil klasifikasi dan menampilkan sebab yang sesuai. Tidak membuat entri riwayat kedua atau mengirim ulang analisis otomatis.

Pembatalan klien tidak menjamin pekerjaan server yang sudah dimulai ikut berhenti. Pergantian akun tetap memerlukan pemeriksaan identitas backend; guard frontend bukan izin akses database.

## 6. Cache, konkurensi, dan penyimpanan backend

Alur `/explain` pada satu proses:

1. Temukan hasil milik pengguna, periksa status, lalu periksa cache penjelasan.
2. Bila belum tersedia, peroleh lock LIME dengan batas tunggu aktif.
3. Sesudah lock diperoleh, baca ulang record dan periksa cache kembali. Permintaan yang menunggu dapat memakai penjelasan yang sudah disimpan permintaan sebelumnya.
4. Gunakan pemeriksaan yang sama pada cache awal, cache setelah lock, dan hasil baru. Penjelasan yang tersedia memiliki `explanation_available: true`, daftar token terisi, kata nonkosong, dan bobot numerik hingga. Bobot nol sah. Teks penjelasan yang disertakan harus terisi. Hitung ulang jika cache gagal diperiksa.
5. Simpan pada record asal melalui **satu commit**, lalu lepaskan lock dalam `finally`. Tidak ada blok simpan kedua sesudah pelepasan lock.
6. Galat database di-rollback dan diteruskan ke handler database aplikasi. Kegagalan menghitung/menyimpan tidak mengembalikan respons sukses. Log tambahan tidak menyalin naskah atau pesan exception privat.

Lock ini **per proses**. Tes interleaving tiruan tidak membuktikan deduplikasi lintas worker atau konkurensi PostgreSQL. Jika deployment beberapa worker memerlukan satu komputasi lintas proses, rancang koordinasi database/pekerjaan terpisah dan uji secara nyata.

Endpoint `POST /api/v1/detect/document/explain` memakai lock LIME yang sama. Permintaan naskah yang mendapat lock dicatat sebagai `LIME naskah mulai` dan `LIME naskah selesai` dengan ID acak yang sama. `durasi_detik` mencakup pemeriksaan identitas model, pembuatan, dan validasi penjelasan sejak lock diperoleh. `status_route` mencatat hasil pada backend. Cocokkan waktu log backend dengan waktu respons gateway karena klien bisa menerima 504 sebelum backend selesai. Bila lock sedang terpakai, log `LIME naskah sibuk` menandai respons 503 pada jalur tersebut tanpa pengukuran komputasi. Log ini hanya memuat ID acak, status, durasi, dan jenis galat bila relevan.

Pencocokan versi checkpoint/tokenizer/pipeline dengan hasil historis belum tersedia secara lengkap. Cache lama tidak boleh diklaim telah diverifikasi terhadap versi yang sama hanya karena memiliki field penjelasan. Lengkapi identitas versi sebelum menjanjikan reproduksi penjelasan historis; batas ini tetap tercatat pada Referensi Sistem.

### 6.1 Pekerjaan browser

Browser menambahkan `?background=true` pada POST analisis naskah serta penjelasan klaim dan naskah. Server menerbitkan HTTP `202` dengan `job_id` setelah pekerjaan diterima. Jika penjelasan klaim sudah ada di riwayat, POST dapat langsung mengembalikan hasil itu dengan `200`. Pemanggil tanpa parameter tersebut mendapat kontrak sinkron sebelumnya.

UI membaca `GET /api/v1/detect/jobs/{job_id}` sekitar setiap 3 detik dengan batas 15 detik per permintaan dan 8 menit untuk pemantauan. Status pekerjaan adalah `queued`, `processing`, `completed`, atau `failed`. Hanya `completed` dengan data yang lolos validasi fitur mengisi tampilan hasil. Saat koneksi pemantauan putus sementara, UI meminta status pekerjaan yang sama. Jika tiga permintaan status berturut-turut gagal dengan gangguan koneksi atau gateway, UI menampilkan kegagalan dan memungkinkan pengguna mencoba lagi.

Satu proses API menjalankan satu pekerjaan dan menampung satu pekerjaan menunggu. Permintaan aktif yang sama dari akun dan versi sesi yang sama memakai ID yang sama. Penjelasan segmen yang selesai dapat diminta lagi dengan izin segmen yang sama selama hasil masih di memori. Kapasitas penuh memberi HTTP `503` dengan pesan untuk mencoba kembali. Proses menyimpan maksimal 16 catatan pekerjaan dan masa berlaku catatan hasil adalah 10 menit setelah selesai. Restart backend menghapus pekerjaan sesi. Gunakan satu worker Uvicorn untuk alur ini. LIME klaim yang berhasil tersimpan tetap dapat dibaca dari riwayat.

Masuk ulang atau berpindah hasil membatalkan pemantauan di browser. Backend dapat menyelesaikan pekerjaan yang sudah diterima. Penyimpanan LIME klaim memeriksa akun aktif, versi sesi, kepemilikan, dan teks deteksi sebelum menyimpan. Pembacaan hasil tersimpan memakai riwayat yang masih dimiliki akun. Log pekerjaan memakai ID acak, jenis, status, dan durasi.

Pada 8 Desember 2026, pengujian ASGI lokal terisolasi dengan autentikasi tiruan dan checkpoint asli mengirim satu naskah uji. POST analisis mengembalikan `202` dalam 0,009 detik dan satu segmen lengkap terbaca setelah sekitar 14 detik. POST LIME mengembalikan `202` dalam 0,003 detik dan hasil terbaca setelah sekitar 94 detik. Hasil memuat delapan bobot valid dengan 200 sampel. Permintaan ulang segmen memperoleh ID yang sama. Durasi terminal mencakup interval pemantauan uji. Pengujian dilakukan tanpa perangkat HP atau Dev Tunnel.

## 7. Penyorotan dan konsensus yang jujur

- Pencocokan mempertahankan kapitalisasi serta kata Unicode. `Presiden` dan `presiden` dapat menjadi fitur berbeda dan tidak digabung lewat lowercase.
- Warna mengikuti tanda bobot numerik. Label pengaruh yang bertentangan tidak membalik arah; nol netral, bobot tidak valid tidak diberi angka pengganti.
- Prioritas teks inline adalah teks yang dijelaskan, lalu teks praproses yang tersedia. Jika keduanya hilang pada hasil lama, tampilkan kata atribusi yang tersedia; jangan menempelkan atribusi ke seluruh masukan mentah seolah semuanya dijelaskan.
- Teks praproses tetap diberi batas makna sebelum tokenizer. Kata yang tidak disorot tidak otomatis berarti tidak berpengaruh atau pasti sudah dibaca model.
- `agreement_ratio` tidak diteruskan sebagai `confidenceScore`. Denominator seed tidak diberi angka bawaan. Keputusan seed yang valid dapat membentuk rasio aktual; bila jumlah tidak tersedia, tampilkan persentase kesepakatan yang memang tersedia dengan label yang jelas. Metadata bertentangan dinyatakan tidak konsisten.
- Sorotan dan daftar angka membaca bobot bertanda yang sama dari `explanation.tokens`. Setiap kata dengan bobot positif atau negatif memiliki satu baris angka, termasuk saat kata itu muncul berulang. Preferensi Top 3/5/7 membatasi jumlah batang grafik per arah.

## 8. Pengujian dan batas bukti

Periksa fixture sebelum menjalankan. Gunakan proses Python terpisah untuk fixture route yang men-stub modul inferensi dan tes `Penilai` yang menggunakan modul inferensi sebenarnya dengan backend tiruan. Hindari `unittest discover`, startup/seeding, database pengguna, dan LOCKBOX.

```powershell
node frontend/node_modules/typescript/bin/tsc -p frontend/tsconfig.json --noEmit --incremental false
node --test tests/test_frontend_ocr.cjs tests/test_ocr_hook.cjs tests/test_frontend_guest_access.cjs tests/test_verdict_feedback.cjs tests/test_lime_highlighter.cjs
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_inference_text_contract tests.test_consensus_metadata tests.test_model_loading -q
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_lime_routes -q
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_document_routes -q
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_ocr_routes -q
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_history_detection_flow -q
```

Skenario regresi yang dicakup meliputi kelayakan teks penjelasan, paritas persiapan input, metadata tidak diketahui, callback/reset, respons terlambat, pembatalan, pembaruan state tertunda, payload penjelasan rusak, kapitalisasi/Unicode, tanda bobot, denominator konsensus, cache setelah menunggu, satu commit, dan rollback.

Hasil eksekusi dicatat pada bagian 9 setelah pemeriksaan selesai. Perintah di atas sendiri bukan bukti lulus. Tes mock/SQLite tidak mengukur kualitas OCR, stabilitas/fidelity LIME, akurasi model, konkurensi database nyata, atau perilaku browser/kamera.

## 9. Status verifikasi dan tindak lanjut

**Verifikasi otomatis pada 18 November 2026 lulus pada perubahan lokal setelah `80e3a12`.** Hasil ini tidak menyatakan browser/kamera, OCR nyata, checkpoint, atau seluruh penelitian sudah final.

| Pemeriksaan yang dijalankan | Hasil | Lingkup bukti |
| --- | --- | --- |
| TypeScript `--noEmit --incremental false` | Lulus | Tipe dan konsistensi nama/path, termasuk footer. |
| Lima suite frontend pada bagian 8 | 112/112 lulus | Renderer/hook/HTTP tiruan, termasuk 18 regresi baru pada hook serta 10 pada highlighter/verdict. |
| `test_inference_text_contract`, `test_consensus_metadata`, `test_model_loading` | 26/26 lulus | Praproses nyata, backend/LIME/loader tiruan; 11 regresi kontrak termasuk batas kata dengan tanda baca akhir. |
| `test_lime_routes` | 11/11 lulus | Handler dengan sesi, lock, dan predictor tiruan; interleaving cache, commit tunggal, rollback, dan nullability. |
| `test_ocr_routes` | 13/13 lulus | HTTP ke aplikasi uji dengan pipeline/model tiruan; tidak membuka mesin OCR. |
| `test_history_detection_flow` | 2/2 lulus | SQLite memori dan klasifikasi tiruan; tidak membuktikan foto atau checkpoint nyata. |

Jumlah tes otomatis di atas **164 lulus**. Pemeriksaan tautan lokal/format dokumen serta whitespace diff juga dilakukan. Peringatan deprecasi Starlette/httpx dan `datetime.utcnow()` masih muncul pada tes Python; ini tidak diubah sebagai bagian integrasi LIME. Tidak ada startup/seeding, database pengguna, atau LOCKBOX yang dijalankan.

Pekerjaan berikutnya yang tetap terpisah:

- Browser dengan akun uji: teks dan foto OCR disunting, analisis sekali, penjelasan pada ID yang sama, pindah akun, lalu cocokkan riwayat setelah reload.
- Pengukuran kualitas foto dengan CER/WER serta pengaruh kesalahan transkripsi pada model, memakai acuan manual dan menghitung penolakan/galat.
- Evaluasi stabilitas/fidelity LIME dan reproduksibilitas terhadap versi artefak yang sesuai protokol.
- Penyimpanan metadata historis dan koordinasi lintas worker bila menjadi kebutuhan deployment.

Dokumen tidak menyatakan semua fitur, penelitian, atau jaminan bebas manipulasi sudah final. Bukti harus menyebut input, revisi kode, lingkungan, pemeriksaan yang dijalankan, hasil buruk/parsial, dan keterbatasannya.

## 10. Rencana pemeriksaan 503 dan 504 pada LIME naskah

Fokus tahap ini adalah satu permintaan `POST /api/v1/detect/document/explain`. Tujuannya menemukan titik gagal pada jalur yang dipakai browser dan memastikan hasil analisis segmen tetap tampil saat penjelasan gagal.

### 10.1 Dasar pengujian sebelum perubahan

Pada **29 November 2026**, `tests.test_document_routes` pada revisi `e558abc` lulus **11/11**. Tes memakai autentikasi dan model tiruan. Kasus lock sibuk menghasilkan 503 tanpa memanggil penjelasan baru. Hasil penjelasan yang merujuk segmen lain menghasilkan 502 dan lock dilepas. Latensi checkpoint asli dan perilaku gateway pada percobaan browser ini masih perlu diukur. [Tes rute naskah](../tests/test_document_routes.py)

Pada jalur sinkron saat pengujian awal, batas tunggu klien untuk LIME naskah adalah 300 detik dan proxy Next.js 330 detik. Microsoft mendokumentasikan batas 60 detik pada Dev Tunnels. Pada alur browser sekarang, catat POST penerimaan dan GET hasil secara terpisah. [Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/2148622/do-dev-tunnels-have-an-http-timeout-issue) · [Hook deteksi](../frontend/src/hooks/useDetection.ts) · [Rewrite Next.js](../frontend/next.config.mjs)

### 10.2 Jalankan satu percobaan browser

1. Pada lingkungan uji dengan akun uji, buka **Network** dan log backend. Utamakan jalur akses yang sebelumnya gagal jika tersedia untuk pengujian. Pakai satu naskah politik publik di luar sampel pilot. Catat tanggal dan zona waktu, revisi aplikasi, jalur akses, serta browser dan versinya.
2. Analisis naskah dan pilih satu segmen berstatus `dinilai` atau `ambigu` yang menyediakan tombol penjelasan. Catat nomor segmen dan jumlah kata atau token yang ditampilkan. Permintaan klasifikasi naskah menggunakan `/api/v1/detect/document`, kemudian penjelasan diminta terpisah.
3. Klik **Tampilkan penjelasan** sekali. Catat POST `202`, status dari GET pekerjaan sampai terminal, durasi dari POST awal hingga hasil diterima, serta pesan pada UI. Periksa indikator menunggu, penjelasan pada segmen yang dipilih bila berhasil, dan hasil klasifikasi yang masih tampil.
4. Cocokkan `job_id` dari browser dengan log `Pekerjaan deteksi mulai` dan `Pekerjaan deteksi selesai`. Untuk jalur sinkron, gunakan log `LIME naskah mulai`, `LIME naskah sibuk`, dan `LIME naskah selesai`. Jika log tak bisa dicocokkan, catat durasi backend sebagai belum diketahui.

Simpan hanya waktu, status, durasi, ID log, dan ringkasan UI yang diperlukan. Keluarkan token, header autentikasi, identitas akun, dan isi request dari kutipan log atau tangkapan layar.

### 10.3 Tentukan pemeriksaan lanjutan dari bukti

| Pengamatan | Penafsiran dan langkah berikutnya |
| --- | --- |
| Browser menerima `200`, dan penjelasan tampil pada segmen yang dipilih. | Catat kasus lulus pada percobaan ini. Jika hendak menelusuri laporan timeout lama, ulangi pada jalur akses yang mengalami masalah dengan segmen yang sama. |
| Browser menerima `503` dengan log `LIME naskah sibuk` yang cocok. | Lock LIME sedang terpakai di worker tersebut. Telusuri penjelasan yang beririsan pada worker dan rentang waktu yang sama. Jika hasil `503` tak memiliki log yang cocok, periksa sumber respons dan galat autentikasi, database, atau gateway sebelum menentukannya sebagai lock sibuk. |
| Browser menerima HTTP `504` atau berhenti menunggu tanpa status HTTP, lalu backend mencatat `status_route=200` untuk percobaan yang sama. | Backend selesai setelah jalur klien berhenti menunggu. Bedakan `504` dari timeout klien tanpa respons, lalu cocokkan durasi backend dengan batas aktual jalur. Jika menguji langsung dan melalui proxy, gunakan backend yang sama, analisis baru untuk segmen yang sama, dan kondisi pemuatan model yang sebanding. |
| Browser menerima `200` tetapi penjelasan tidak tampil, atau endpoint mengembalikan `502`. | Periksa kecocokan segmen, validasi respons, dan pesan UI. Penyelesaian komputasi backend saja belum memenuhi kriteria lulus di browser. |

Ubah satu hal setelah penyebab terlokalisasi, lalu ulangi kasus yang sama. Jika lambatnya komputasi terukur, ukur waktu pemuatan dan pembuatan penjelasan sebelum mempertimbangkan optimasi. Jika batas pada jalur yang memutus respons terukur, cocokkan konfigurasi pada lapisan tersebut dengan durasi nyata sebelum mengubah timeout. Saat bukti belum cukup, pertahankan status penyebab sebagai belum diketahui. Satu percobaan hanya mendukung kesimpulan pada kondisi yang diuji.

### 10.4 Catat hasil di Notebook 07

1. Untuk meneruskan catatan browser dari laporan sebelumnya, isi `RUN_BROWSER_ARSIP` di `s07-014` dengan nama JSON yang dipilih. Notebook membawa waktu dan revisi pencatatan asli serta mencatat SHA-256 arsip pada ekspor berikutnya. Gunakan `BROWSER_OBSERVATIONS` untuk pengamatan baru.
2. Catat `case_id = "lime"` untuk uji tampilan penjelasan naskah. Untuk uji ketika permintaan gagal, gunakan `lime_failure` dan nilai apakah hasil klasifikasi tetap tampil serta UI menunjukkan penjelasan tidak tersedia. Gunakan `terblokir` jika prasyarat menghalangi percobaan. Pada `observed`, catat status dan perilaku UI. Pada `evidence`, catat lingkungan, waktu percobaan, serta log yang bisa dicocokkan. Aktifkan `RECORD_BROWSER_OBSERVATIONS` untuk mencatatnya.
3. Tinjau attempt di `s07-016`. Di `s07-017`, aktifkan `WRITE_SYSTEM_REPORT` untuk menyimpan JSON setelah hasilnya sesuai observasi. Kembalikan kedua sakelar ke `False`. Gunakan nama JSON yang dicetak sebagai `RUN_SISTEM` di bagian 8 Notebook 06 jika laporan ini yang dipakai untuk rekap. Tabel 06 menampilkan waktu dan revisi pencatatan per kasus. [Notebook 07](../notebooks/07_uji_sistem_manual.ipynb) · [Notebook 06](../notebooks/06_laporan_evaluasi_veridix.ipynb)
