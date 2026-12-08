# Referensi Sistem VERIDIX

Pembacaan sumber dan pemisahan dokumen: **13 November 2026**.

Dokumen ini memusatkan arsitektur, kontrak, relasi data, dan batas teknis. Mulai dari [AGENTS.md](../AGENTS.md) untuk aturan wajib, atau [Panduan Pengembangan AI](PANDUAN_PENGEMBANGAN_AI.md) untuk langkah kerja. Pembacaan sumber tidak membuktikan keadaan database produksi, konfigurasi deployment, atau hasil eksekusi.

**Kedudukan isi:** route/schema/model yang disebut sudah dicocokkan dengan berkas sumber saat pembagian. Diagram target, metadata tambahan, riwayat review, identitas cache lengkap, pembatasan beban, dan kebijakan retensi tetap kebutuhan/rencana sampai ada implementasi serta bukti. Catatan audit lama terpisah di [reports](../reports/CATATAN_AUDIT_DOKUMENTASI_2026-11-13.md).

**Navigasi:** [API](#2-inventaris-fitur-dan-kontrak-api), [relasi](#3-relasi-data-dan-kepemilikan), [feedback](#4-siklus-feedback-dan-status-legacy), [masukan](#5-masukan-ocr-dan-pemotongan-teks), [metadata](#6-kegagalan-model-dan-jejak-reproduksi), [LIME](#7-lime-dan-preferensi-tampilan).

Pemeriksaan terarah 16 November 2026 untuk `/admin/users` dan rencana pengembangannya dicatat pada [Panduan Kelola Pengguna](PANDUAN_KELOLA_PENGGUNA.md). Tambahan ini tidak menyatakan seluruh referensi atau database produksi telah diaudit ulang.

## 1. Arsitektur dan batas makna hasil

### 1.1 Komponen sistem

| Komponen | Tanggung jawab |
| --- | --- |
| Frontend | Masukan pengguna, editor OCR, hasil analisis, riwayat, feedback, dan preferensi tampilan. |
| Backend/API | Autentikasi, otorisasi, validasi, koordinasi pemrosesan, dan penyimpanan sesuai kontrak. |
| PaddleOCR | Mengambil teks dari gambar untuk diperiksa pengguna. |
| IndoBERT | Encoder pralatih yang digunakan untuk klasifikasi. Ukuran dan konfigurasi mengikuti artefak yang diverifikasi. |
| Aturan keputusan | Menggabungkan keputusan tiga seed sesuai protokol aktif. |
| LIME | Algoritma penjelasan lokal yang memanggil fungsi prediksi. |
| Database | Menyimpan data akun, hasil, feedback, dan metadata yang didukung schema. |

Jalur yang diperiksa memakai IndoBERT untuk klasifikasi dan LIME untuk penjelasan lokal. Narasi pada komponen hasil merupakan templat; integrasi layanan generatif tidak ditetapkan oleh referensi ini.

Jangan memasukkan LLaMA, Ollama, OpenAI, atau layanan generatif lain ke diagram hanya karena muncul dalam contoh skripsi atau daftar dependensi. Keberadaan paket belum membuktikan penggunaannya pada jalur aktif.

### 1.2 Alur pemrosesan

Diagram berikut adalah alur target. Pemeriksaan identitas versi hasil merupakan kebutuhan integritas, bukan klaim bahwa seluruh metadata dan pemeriksaannya sudah diterapkan. Periksa kode sebelum menyebut suatu bagian aktif.

```mermaid
flowchart LR
    A["Teks langsung"] --> E["Teks terakhir yang diperiksa pengguna"]
    B["Gambar"] --> C["Validasi unggahan dan OCR"]
    C --> D["Editor hasil OCR"] --> E
    E --> F["Pemeriksaan kelayakan"]
    F --> G["Praproses dan tokenisasi"]
    G --> H["IndoBERT: tiga seed"]
    H --> I["Aturan keputusan aktif"]
    I --> J["Hasil dan pencatatan"]
    J --> K["Permintaan penjelasan"]
    K --> L["Pemeriksaan pemilik dan versi hasil"]
    L --> M["LIME dengan fungsi prediksi yang sesuai"]
    M --> N["Sorotan kata dan grafik opsional"]
```

### 1.3 Batas interpretasi

- `TIDAK BERPOLA HOAKS` tidak menjamin kebenaran peristiwa atau klaim berita.
- Kesepakatan seluruh seed bukan probabilitas kebenaran berita.
- Warna merah menunjukkan pengaruh lokal yang menaikkan skor kelas hoaks.
- Warna hijau menunjukkan pengaruh lokal yang menurunkan skor kelas hoaks.
- Bobot LIME bukan persentase kebenaran atau bukti bahwa suatu kata selalu menandai hoaks.
- Penolakan kelayakan masukan harus dibedakan dari kegagalan komputasi model.

Penjelasan ambiguitas harus mengikuti aturan voting aktif. Jangan memakai rentang probabilitas 30%–70% tanpa bukti bahwa aturan tersebut digunakan.

Jika ada ambang pada tahap tertentu, dokumentasikan fungsi dan konfigurasinya. Jangan menyediakan pengubah ambang produksi berdasarkan asumsi UI.

### 1.4 Baseline model dan arti angka

Aturan model didefinisikan di [model_policy.py](../src/ml/model_policy.py). Penilai klaim dan segmen naskah memakai fungsi pembanding skor dan keputusan voting yang sama. Praproses dan tokenisasi mengikuti jalur masing-masing. [Inferensi klaim](../src/ml/inference.py) · [Analisis naskah](../src/ml/document_analysis.py)

| Unsur | Nilai/perilaku bawaan |
| --- | --- |
| Model dasar | `indobenchmark/indobert-base-p1` dengan revisi yang dipatok pada kode. |
| Checkpoint | CE, seed 42/123/999, dengan pemeriksaan hash. |
| Praproses | tp.clean -> tp.ensure_end -> tp.cap_sentences(60), pipeline tp-1.6. |
| Tokenisasi | max_length 128, padding tetap; batch 32. |
| Keputusan per seed | Satu suara berpola hoaks jika skor kelas hoaks `>= 0.5`. Perbandingan memakai skor sebelum pembulatan. |
| Aturan voting | `VERIDIX_DECISION_RULE` dibaca saat proses dimulai. Pilihannya `unanimous` (bawaan) dan `majority`. |
| LIME | Rerata probabilitas kelas hoaks; VERIDIX_LIME_SAMPLES bawaan 200. |

Pada `unanimous`, 3/3 menghasilkan `BERPOLA HOAKS`, 0/3 menghasilkan `TIDAK BERPOLA HOAKS`, dan 1/3 atau 2/3 berstatus `ambigu`. Pada `majority`, sedikitnya 2 dari 3 suara menghasilkan `BERPOLA HOAKS`. LIME menjelaskan rerata skor kelas hoaks.

agreement_ratio = max(suara_hoaks, jumlah_seed - suara_hoaks) / jumlah_seed. Nilai 1.0 berarti seluruh seed sepakat; nilainya tidak menyatakan probabilitas atau akurasi. Cross-Entropy adalah loss saat pelatihan.

Ini acuan kode, bukan penetapan konfigurasi deployment atau evaluasi model baru. Perubahan artefak, pipeline, voting, tokenisasi, atau sampel LIME memerlukan identitas serta bukti yang sesuai.

### 1.5 Koneksi lokal dan pengujian Google melalui Android

Penyesuaian lokal **27 November 2026**: `frontend/.env` memakai satu `NEXT_PUBLIC_API_URL=/`. [Konfigurasi Next.js](../frontend/next.config.mjs) meneruskan `/api/:path*` ke `http://127.0.0.1:8000/api/:path*`; Next.js dan FastAPI dijalankan pada komputer yang sama. Browser mengakses API melalui origin halaman. [apiClient](../frontend/src/lib/apiClient.ts) mempertahankan pencatatan pathname tanpa query ketika base URL relatif. Berkas `.env` tidak dilacak Git.

Batas waktu proxy menjadi 330 detik agar request OCR/analisis 180 detik dan penjelasan naskah 300 detik tidak terputus lebih awal oleh bawaan proxy 30 detik. Batas request frontend tetap berlaku. Penolakan OCR dan gangguan layanan ditampilkan sebagai notifikasi terpisah dari hasil model, dengan diagnostik yang dijelaskan pada [Panduan Pengujian OCR](PANDUAN_PENGUJIAN_OCR.md#notifikasi-unggahan-dan-gangguan-layanan).

Untuk HTTP lokal, backend mempertahankan `COOKIE_SECURE=false`, `COOKIE_SAMESITE=lax`, dan `FRONTEND_URL=http://localhost:3000`. Client ID frontend/backend harus cocok. Google Cloud harus mengizinkan JavaScript origins `http://localhost` dan `http://localhost:3000`, tanpa path halaman. Origin IP LAN HTTP tetap tidak memenuhi [aturan Google](https://support.google.com/cloud/answer/15549257); allowlist CORS aplikasi mempunyai fungsi berbeda.

Android 11 ke atas dapat memakai [Wireless debugging](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi) pada Wi-Fi yang sama: pasangkan dengan `adb pair IP_HP:PORT_PAIRING`, hubungkan dengan `adb connect IP_HP:PORT_DEBUGGING` bila belum terhubung otomatis, lalu jalankan `adb reverse tcp:3000 tcp:3000`. Port pairing dan port debugging dapat berbeda; salin masing-masing dari layar pengaturan HP. Buka `http://localhost:3000/auth/login` pada Chrome HP. [Reverse port forwarding](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server#reverse-port-forwarding) membawa koneksi localhost HP ke Next.js di komputer; API diteruskan oleh Next.js. Kode pairing hanya dimasukkan pada terminal lokal.

Verifikasi penyesuaian ini mencakup pemeriksaan konfigurasi, TypeScript, serta tujuh tes mock terarah untuk diagnostik API dan penanganan sesi dengan base relatif. Login Google melalui HP, koneksi ADB, dan database nyata belum diuji. Restart Next.js setelah mengubah konfigurasi atau `NEXT_PUBLIC_*`; restart backend setelah perubahan `.env` backend.

## 2. Inventaris fitur dan kontrak API

Prefix bawaan `/api/v1` dibaca dari `src/core/config.py`, dan router didaftarkan melalui `main.py`. Verifikasi konfigurasi deployment serta `baseURL` klien agar prefix tidak terlewat atau ditambahkan dua kali.

Rujukan implementasi yang dibaca:

- `src/api/routes/detection_routes.py`
- `src/api/routes/user_routes.py`
- `src/api/routes/feedback_routes.py`
- `src/api/routes/admin_routes.py`
- `src/api/schemas.py`
- `frontend/src/lib/apiClient.ts`

### 2.1 Route yang ditemukan pada kode

| Kebutuhan | Rujukan kontrak | Pemeriksaan |
| --- | --- | --- |
| Ekstraksi gambar | `POST /api/v1/detect/image` | Autentikasi, unggahan, dan respons OCR; mekanisme penyimpanan gambar perlu diperiksa. |
| Analisis teks/editor OCR | `POST /api/v1/detect/text` | Format body, sumber `TEXT`/`IMAGE`, dan hasil validasi. |
| Analisis naskah eksperimental | `POST /api/v1/detect/document` | Satu naskah teks atau teks dari maksimal empat halaman. Hasil sesi berisi cakupan dan keputusan per segmen. Lihat [panduan teks panjang](PANDUAN_TEKS_PANJANG_DAN_MULTI_GAMBAR.md). |
| Penjelasan segmen naskah | `POST /api/v1/detect/document/explain` | Menerima teks segmen dan izin sementara yang diterbitkan saat segmen berhasil dinilai. Akun, versi sesi, teks, dan model diverifikasi sebelum LIME dihitung. |
| Penjelasan LIME | `POST /api/v1/detect/{id}/explain` | Pemilik dan kelayakan hasil; pencocokan versi lengkap masih merupakan target integritas. |
| Status analisis naskah dan LIME | `GET /api/v1/detect/jobs/{job_id}` | Ketiga POST naskah dan LIME menerima `background=true` dan mengembalikan `202` dengan ID pekerjaan. Cek cache LIME klaim dapat langsung mengembalikan `200`. GET terbatas pada akun dan versi sesi yang memulai pekerjaan. |
| Daftar riwayat | `GET /api/v1/users/history` | Kepemilikan, pagination, dan field respons. |
| Detail/hapus riwayat | `GET`/`DELETE /api/v1/users/history/{id}` | Hak akses dan konsistensi penghapusan. |
| Kirim/perbarui feedback | `POST /api/v1/feedback` | Kepemilikan hasil dan aturan pembaruan. |
| Feedback milik pengguna | `GET /api/v1/feedback/my` | Sesi terverifikasi; query dibatasi `UserFeedback.user_id`, dengan konteks `PredictionLog`. |
| Daftar feedback admin | `GET /api/v1/admin/feedbacks` | Role serta parameter `status_filter`, `skip`, dan `limit`. |
| Review admin | `PUT /api/v1/feedback/{feedback_id}/review` | Status, catatan, reviewer, dan waktu tinjauan. |
| Notifikasi masukan admin | `GET /api/v1/admin/notifications` | Khusus admin. Hingga 20 entri feedback, mendahulukan yang belum dibaca. `unread_count` menghitung seluruh masukan yang belum dibaca akun tersebut. |
| Tandai notifikasi admin dibaca | `PATCH /api/v1/admin/notifications/read` | Khusus admin. Terima satu sampai 20 `feedback_ids` dan kembalikan HTTP 204 setelah penanda baca tersimpan. |
| Notifikasi tinjauan pengguna | `GET /api/v1/users/notifications` | Ambil hasil tinjauan terbaru dari feedback milik akun aktif. Maksimal 20 entri dengan yang belum dibaca tampil lebih dulu. `unread_count` mencakup seluruh hasil tinjauan milik akun tersebut yang belum dibaca. |
| Tandai notifikasi pengguna dibaca | `PATCH /api/v1/users/notifications/read` | Terima satu sampai 20 pasangan `feedback_id` dan `reviewed_at`. Simpan penanda untuk versi tinjauan aktif yang cocok dan dimiliki akun, lalu kembalikan HTTP 204. |
| Metrik dan tren dashboard admin | `GET /api/v1/admin/stats` | Khusus admin. Memuat total deteksi, jumlah hari ini, jumlah akun pengguna aktif, feedback, latensi analisis, dan seri deteksi. `active_threshold` memakai sumber aturan yang sama dengan inferensi. |
| Ekspor laporan admin | `GET /api/v1/admin/reports/export` | Khusus admin. Parameter `period` menerima `today`, `7days`, `30days`, atau `all`. Parameter `format` menerima `csv` atau `pdf`. Respons berupa lampiran rekap agregat. |
| Aturan keputusan model | `GET /api/v1/admin/threshold` | Khusus admin. Menyajikan identitas model, ambang dan pembanding, daftar seed, aturan voting, dan hasil setiap jumlah suara. |
| Rute lama perubahan ambang | `PUT /api/v1/admin/threshold` | Khusus admin. Permintaan valid menerima HTTP 501. Catatan pengaturan dan histori lama tidak dibaca atau ditulis oleh rute ambang. |

Tabel mencatat deklarasi route pada sumber, bukan keberhasilan server/database produksi. Kontrak lengkap riwayat, pagination, detail, dan penghapusan dikelola di [Panduan Riwayat](PANDUAN_RIWAYAT.md); tabel ini hanya inventaris lintas fitur.

Seri tren mengelompokkan `PredictionLog.created_at` dalam WIB. `minggu` berisi tujuh hari termasuk hari ini, `bulan` berisi pekan kalender Senin–Minggu yang dibatasi oleh bulan berjalan, dan `tahun` berisi bulan sejak Januari. Semua seri berhenti pada hari ini. Setiap kelompok mengirim `start_date` dan `end_date` inklusif, serta jumlah `non_hoax` dan `hoax` dari hasil definitif berstatus `dinilai` (termasuk `DINILAI` lama). Jumlah nol berarti tidak ada hasil definitif dalam kelompok yang berhasil dihitung. Dashboard menampilkan keadaan tersendiri untuk seri yang belum tersedia dan respons yang gagal.

Banner dashboard memakai `total_detections` untuk seluruh log yang tersimpan hingga waktu permintaan. `total_detections_today` dihitung sejak pukul 00.00 WIB. Kartu pola hoaks membagi jumlah hasil definitif berpola hoaks dengan seluruh deteksi tercatat, termasuk hasil ambigu dan penolakan yang tersimpan. `hoax_percentage` bernilai `null` saat tidak ada deteksi. Grafik kecil memakai hitungan `detection_trends.minggu[].hoax` per hari.

Kartu masukan memakai `feedbacks.pending_review` dan `feedbacks.total` dari `user_feedbacks`. `active_users_count` menghitung akun dengan `role=USER` dan `is_active=true`. `average_latency_seconds` adalah rata-rata latensi tersimpan yang valid dari hasil `dinilai` dan `ambigu`. Nilai `null` berarti belum ada pengukuran yang memenuhi cakupan tersebut. Tombol **Segarkan** memuat ulang metrik, dan API mengirim `Cache-Control: private, no-store`.

**Ekspor Laporan** merangkum deteksi yang sudah tersimpan di `prediction_logs`, berdasarkan `created_at` dalam WIB. Pilihan 7 dan 30 hari memakai hari kalender termasuk hari ini. Batas akhir adalah waktu laporan dibuat. Laporan mengelompokkan status proses dan topik. Hitungan pola definitif berasal dari label tersimpan dengan status `dinilai`. Jumlah feedback dikelompokkan menurut status tinjauan terkini di `user_feedbacks` untuk baris yang `detection_id`-nya menunjuk pada deteksi dalam periode tersebut. Waktu pengiriman feedback dapat berada di luar periode deteksinya.

CSV memakai kolom `bagian`, `kategori`, `topik`, dan `jumlah` dengan UTF-8 BOM. PDF menyajikan rekap yang sama untuk dicetak. Periode kosong tetap menghasilkan laporan dengan jumlah nol. Ekspor membaca agregat tabel yang sudah ada serta menyajikan kategori pola model dan status proses. [Sumber rute](../src/api/routes/admin_routes.py)

Panel **Aturan Model** memakai `data.model_name`, `model_label`, `threshold`, `comparison`, `editable`, `seeds`, `decision_rule`, dan `outcomes` dari `GET /api/v1/admin/threshold`. Setiap baris `outcomes` berisi `hoax_votes`, `status`, dan `label` yang dihasilkan fungsi voting inferensi. API konfigurasi ini berjalan tanpa memuat checkpoint. Nilai `VERIDIX_DECISION_RULE` yang tidak didukung menghasilkan HTTP 503.

Lonceng admin memuat data saat area admin dibuka dan saat lonceng dibuka kembali. Setiap entri mengambil nama pengirim dan waktu `created_at` dari pengiriman awal feedback. Feedback yang sudah tersimpan dapat muncul dengan waktu aslinya. Tindakan baca menyimpan `read_at` per pasangan admin dan feedback. Klik entri membuka Kelola Masukan. **Tandai yang tampil dibaca** mengirim ID masukan yang sedang ditampilkan. Status tinjauan tetap dikelola dari Kelola Masukan.

Untuk PostgreSQL yang sudah berjalan, terapkan [migrasi `admin_feedback_reads`](../scripts/sql/001_admin_feedback_reads.sql) sebelum memakai lonceng baru. Migrasi menambah tabel penanda baca dan mengaktifkan RLS. Backend mengaksesnya lewat koneksi database yang berwenang. Pada SQLite pengembangan, pembuatan skema yang dikelola tim dapat menambah tabel dari model ORM. [Panduan setup tim](PANDUAN_SETUP_TIM.md)

Lonceng pengguna mengambil status dan waktu tinjauan dari `user_feedbacks` berdasarkan akun yang terautentikasi. Setiap feedback menampilkan hasil tinjauan aktif saat `reviewed_at` tersedia. Pengiriman ulang mengembalikan feedback ke `PENDING`, sehingga hasil tinjauan muncul lagi setelah admin meninjau ulang. Versi tinjauan terbaru memiliki status baca sendiri. Klik notifikasi membuka **Feedback Saya**.

Untuk PostgreSQL yang sudah berjalan, terapkan [migrasi `user_feedback_reads`](../scripts/sql/002_user_feedback_reads.sql) sebelum memakai lonceng pengguna. Tabel menyimpan versi tinjauan yang sudah dibaca, ikut terhapus bersama feedback, dan memakai RLS. Pada SQLite pengembangan, tabel tersedia melalui pembuatan skema dari model ORM. [Panduan setup tim](PANDUAN_SETUP_TIM.md)

### 2.2 Fitur yang perlu dinyatakan ketersediaannya

| Fitur | Ketentuan |
| --- | --- |
| Log global/dashboard admin | Log terkini dan statistik memakai route admin masing-masing. |
| Ekspor Laporan admin | CSV dan PDF di `/admin/export` memuat rekap deteksi tersimpan dan status feedback terkait sesuai periode pilihan. |
| PDF hasil deteksi | Tombol pada kode yang pernah diperiksa dinonaktifkan; pisahkan dari PDF admin. |
| CSV riwayat | Terdapat fungsi ekspor frontend; cakupan data yang dimuat dijelaskan di [Panduan Riwayat](PANDUAN_RIWAYAT.md). |
| Aturan Model | Konfigurasi hanya baca di `/admin/threshold`. Muat ulang mengambil konfigurasi terbaru dari server. |
| Notifikasi feedback | Lonceng admin membaca masukan tersimpan. Lonceng pengguna membaca hasil tinjauan feedback miliknya. Status baca disimpan melalui rute masing-masing. |
| Sinkronisasi preferensi cloud | Penyimpanan browser tidak berarti sinkronisasi lintas perangkat. |
| Bahasa Inggris | Pilihan bahasa memerlukan penerjemahan yang benar-benar tersedia. |
| Kelola pengguna admin | Pada pembacaan 16 November 2026, schema/endpoint daftar/status dan hook sudah ada, tetapi tabel masih memakai tiga akun contoh, status lokal, dan alert reset. Integrasi tabel/database belum dibuktikan; lihat [Panduan Kelola Pengguna](PANDUAN_KELOLA_PENGGUNA.md). |

Contoh payload review sesuai schema yang dibaca:

```json
{
  "review_status": "REVIEWED",
  "admin_notes": "Rujukan koreksi telah ditinjau."
}
```

Cocokkan contoh dengan schema aktual. Nama `status`, `review_notes`, atau nilai `MARKED_FOR_RETRAIN` tidak menjadi kontrak sah hanya karena dipakai frontend.

### 2.3 Kelola pengguna: implementasi saat diperiksa dan target

Jalur sumber yang diperiksa pada 16 November 2026: [halaman admin pengguna](../frontend/src/app/admin/users/page.tsx) memasang [UserManageTable](../frontend/src/components/admin/UserManageTable.tsx). Tabel masih memakai array contoh, total dari panjang array, status tanpa request, dan alert reset tanpa pengiriman. [Router admin](../src/api/routes/admin_routes.py) serta [schema](../src/api/schemas.py) kini mendeklarasikan endpoint berikut; keberadaan deklarasi belum membuktikan database nyata telah diuji.

| Kontrak yang sudah dideklarasikan | Tujuan |
| --- | --- |
| `GET /api/v1/admin/users` | Daftar akun melalui `require_admin`, agregasi analisis tersimpan, pencarian/filter, dan pagination. |
| `PATCH /api/v1/admin/users/{user_id}/status` | Status tujuan eksplisit untuk akun USER, transaksi, dan pembatalan JWT melalui versi sesi. |

Sumber target adalah tabel aplikasi `users` dan relasi `PredictionLog.user_id`, termasuk akun Google yang dipetakan ke UUID aplikasi. Ini tidak membutuhkan perpindahan ke Supabase Auth atau tabel jumlah analisis baru berdasarkan model yang dibaca. Database nyata belum diintrospeksi.

Kontrak daftar memakai `analysis_count`, `has_password`, `google_linked`, dan metadata `count`/`total`/`skip`/`limit`. Respons status saat ini memuat `message` dan `data.id`/`data.is_active`, belum `updated_at`. [useAdminUsers](../frontend/src/hooks/useAdminUsers.ts) memvalidasi respons, melindungi konteks sesi/filter, dan membedakan konfirmasi penyimpanan dari kegagalan refresh. Hook belum dipasang pada tabel.

[Panduan Kelola Pengguna](PANDUAN_KELOLA_PENGGUNA.md) memuat status berkas dan hasil tes mock hook. Transaksi/idempotensi endpoint status masih perlu diselaraskan dengan target; tes frontend tidak membuktikan penyimpanan atau konkurensi PostgreSQL. Perbarui kedua dokumen ketika integrasi tabel dan pemeriksaan backend selesai.

### 2.4 Login dan penautan Google: challenge yang terisolasi

Penyesuaian **3 Desember 2026**, berdasarkan [rute autentikasi](../src/api/routes/auth_routes.py), [tombol Google](../frontend/src/components/auth/GoogleSignInButton.tsx), dan tiga pemakainya: halaman login, daftar, serta profil.

| Endpoint POST | Permintaan dan batas akses |
| --- | --- |
| `/api/v1/auth/google/challenge` | `purpose: login` atau `link`. Penautan memerlukan sesi USER; respons memuat `challenge_id` UUID, nonce, dan waktu kedaluwarsa. |
| `/api/v1/auth/google` | `challenge_id` UUID dan `credential` Google. Ini alur login; email lokal yang belum ditautkan tidak digabung otomatis. |
| `/api/v1/auth/google/link` | Sesi USER, `challenge_id` UUID, `credential`, dan `current_password`. Challenge harus berjenis `link` dan milik akun yang sedang login. UUID akun aplikasi tetap sama. |

Sebelumnya semua challenge memakai satu nama cookie browser. Challenge baru dapat menimpa cookie percobaan yang masih berjalan; kombinasi nonce lama dengan cookie baru ditolak sebagai **Verifikasi keamanan tantangan Google gagal**. Regresi ini direproduksi pada fixture terisolasi.

Nama cookie sekarang berupa `GOOGLE_CHALLENGE_COOKIE_NAME` ditambah `_` dan UUID challenge tanpa tanda hubung. Backend membaca serta menghapus hanya cookie challenge yang bersangkutan. Cookie tetap HttpOnly, dengan Secure/SameSite sesuai konfigurasi, path `/api/v1/auth/google`, dan Max-Age sesuai masa berlaku challenge. Database tetap menyimpan hash nonce dan hash browser binding. Pembandingan hash, kedaluwarsa, purpose, pemilik, row lock, serta konsumsi dalam transaksi dipertahankan. Cookie challenge yang belum selesai berakhir sesuai TTL; cookie bernama tunggal versi lama tidak dipakai sebagai fallback. Tidak diperlukan perubahan skema database.

Tombol memakai satu promise challenge selama permintaan untuk tujuan yang sama masih berjalan, termasuk ketika effect diulang oleh React StrictMode. Respons/callback yang sudah digantikan tetap diabaikan. `onCredential` sekarang mengembalikan boolean: `true` hanya setelah server mengonfirmasi keberhasilan. Tombol menyiapkan challenge baru setelah kegagalan dan tidak meminta challenge tambahan setelah sukses. Memuat skrip Google dan meminta challenge tetap berjalan paralel. Ini mengurangi permintaan berulang; belum merupakan pengukuran latensi Google atau database nyata.

Verifikasi: **24 tes backend lulus** (`tests.test_google_auth_challenges` dan `tests.test_auth_roles`), **38 tes frontend lulus** (`test_google_signin_button.cjs` dan `test_frontend_guest_access.cjs`), serta TypeScript lulus. Backend menggunakan SQLite memori dan verifikasi Google tiruan; frontend menggunakan harness SDK/effect tiruan. Skenario mencakup respons terbalik, dua challenge aktif, nonce/cookie salah, replay, kedaluwarsa, UUID tidak valid, pemilik/purpose penautan, dan callback ganda. SQLite tidak membuktikan konkurensi row lock PostgreSQL. Peringatan deprecation TestClient/httpx dan `datetime.utcnow()` muncul tanpa menggagalkan tes.

Sesudah pembaruan, restart backend dan frontend, lalu muat ulang halaman untuk memperoleh challenge baru. Challenge yang dibuat oleh versi cookie lama perlu diulang dari halaman yang sudah dimuat ulang. Login/penautan Google melalui HP, tunnel, dan database pengguna belum diuji pada perubahan ini.

### 2.5 Ganti kata sandi dari profil

Form pada `/admin/profile#password` memanggil `POST /api/v1/admin/profile/change-password`. Rute memerlukan sesi ADMIN dan mencocokkan `expected_admin_id` dari form dengan akun aktif. Sesi dengan role lain ditolak dengan 403. Form yang mengacu pada akun berbeda ditolak dengan 409. Backend memakai akun dari sesi sebagai pemilik sandi dan menjalankan logika yang sama dengan `POST /api/v1/users/change-password` yang dipakai profil pengguna. Kedua permintaan membawa sandi lama, sandi baru, dan konfirmasi. [Form Profil Admin](../frontend/src/components/layout/AdminProfile.tsx) · [Rute admin](../src/api/routes/admin_routes.py) · [Rute pengguna](../src/api/routes/user_routes.py)

Email admin dari sesi ditampilkan pada form sebagai kolom baca saja dengan penanda `autocomplete="username"`. Kolom sandi memakai `current-password` dan `new-password`. Pengelola kata sandi menentukan saran yang ditampilkan dan dapat menawarkan kredensial lain yang tersimpan untuk situs yang sama.

Kata sandi baru minimal 8 karakter, maksimum 72 byte UTF-8, berbeda dari sandi lama, serta mengandung setidaknya satu karakter selain spasi. Form admin mengikuti batas ini dan menampilkan alasan penolakan. Setelah perubahan tersimpan, backend mencabut sesi lama melalui `token_version` dan membatalkan token pemulihan lama. Hook mengarahkan sesi browser ke login setelah menerima `status: "success"`.

Tautan **Lupa kata sandi saat ini?** membuka alur pemulihan yang sudah ada. Pengguna menetapkan sandi setelah membuka tautan pemulihan sekali pakai dari email. Akun Google tanpa sandi lokal memulihkan akses melalui Google. Bantuan pemulihan dari Kelola Pengguna memerlukan aksi pengiriman tersendiri.

### 2.6 Status sesi pada navigasi dan reload

[AuthProvider](../frontend/src/hooks/useAuth.ts) membagikan satu sesi ke halaman pengguna dan layout admin. Identitas berasal dari respons login yang berhasil atau `GET /api/v1/auth/me` untuk token tersimpan. Navigasi memuat profil terbaru sambil mempertahankan identitas yang sudah terverifikasi untuk token yang sama. Saat token berubah, respons lama diabaikan dan state halaman milik akun sebelumnya dibersihkan.

Kartu **Deteksi Berpola Hoaks** membaca `total_hoaxes` dari profil sesi. API menghitung baris `prediction_logs` milik akun terautentikasi yang berstatus `dinilai` dan berlabel `BERPOLA HOAKS`, termasuk label lama `HOAKS` dan `HOAX`. Hitungan `0` berarti kueri berhasil dan tidak menemukan hasil yang memenuhi kriteria. Nilai `null` berarti agregat belum tersedia. Dashboard memuat ulang profil setelah deteksi klaim tersimpan.

Header menampilkan **Memeriksa sesi…** saat identitas belum diketahui. Browser menampilkan **Mode Tamu** ketika token tidak ada atau ditolak dengan HTTP 401. Kegagalan verifikasi awal menampilkan pesan dan aksi **Coba lagi** dengan token tetap tersimpan. Logout menghapus token dan cookie sesi, lalu membuka beranda. Perubahan token di tab lain dan pemulihan halaman dari cache navigasi browser memicu sinkronisasi sesi.

## 3. Relasi data dan kepemilikan

Rujukan struktur adalah [model ORM](../src/database/models.py); aturan pemilik dibaca pada [route feedback](../src/api/routes/feedback_routes.py) dan [route pengguna](../src/api/routes/user_routes.py).

Diagram berikut menggambarkan model ORM yang dibaca, bukan hasil introspeksi database produksi. Kolom disederhanakan; kesesuaian migrasi dan constraint database tetap perlu diperiksa.

```mermaid
erDiagram
    users ||..o{ prediction_logs : memiliki
    users ||..o{ user_feedbacks : mengirim
    prediction_logs ||..o{ user_feedbacks : terkait
    users |o..o{ user_feedbacks : "meninjau (opsional)"

    users {
        uuid id PK
        string role
    }
    prediction_logs {
        uuid id PK
        uuid user_id FK
        text input_text
        string process_status
        string pattern_label
    }
    user_feedbacks {
        uuid id PK
        uuid detection_id FK
        uuid user_id FK
        string claimed_label
        text user_notes
        string review_status
        text admin_notes
        uuid reviewed_by FK
        datetime reviewed_at
    }
```

Aturan yang perlu diperiksa dan dijaga:

- Feedback terkait dengan deteksi melalui `detection_id`, bukan kecocokan cuplikan teks.
- Identitas pemilik dan reviewer berasal dari sesi backend.
- Role admin diperiksa backend; foreign key tidak memeriksa role.
- Kepemilikan berlaku pada daftar, detail, perubahan, penghapusan, ekspor, dan penjelasan.
- Route feedback menerima pengiriman pemilik untuk hasil `dinilai` atau `ambigu`.
- Pengiriman ulang memperbarui pasangan logis yang sama. Penanganan pengiriman bersamaan perlu diuji terpisah; query-lalu-insert/update belum membuktikan upsert atomik.

Constraint unik pada model adalah `(detection_id, user_id)`.

**Unik pada pasangan tidak sama dengan `detection_id` unik.** Secara fisik, satu deteksi masih dapat dirujuk feedback dari user berbeda bila jalur lain mengizinkannya. Pembatasan kepemilikan API membuat alur normal memiliki paling banyak satu feedback pemilik per deteksi.

Jangan menggambar relasi fisik satu-ke-satu tanpa constraint yang mendukungnya.

| Informasi tampilan | Sumber yang ditelusuri |
| --- | --- |
| Pengirim feedback | `user_feedbacks.user_id -> users.id`. |
| Naskah dan keputusan awal | `detection_id -> prediction_logs`. |
| Klaim koreksi | `claimed_label`. |
| Catatan pengguna | `user_notes`. |
| Status tinjauan | `review_status`. |
| Catatan/reviewer/waktu | `admin_notes`, `reviewed_by`, `reviewed_at`. |
| Total seluruh feedback | Query agregat dalam cakupan yang benar. |

Panjang satu halaman bukan total database. Hindari request tambahan per baris untuk konteks yang dapat disediakan melalui query relasi.

Pada implementasi 13 November 2026, daftar admin memakai satu query outer join `UserFeedback -> PredictionLog` dan `UserFeedback -> User` (pengirim, bukan reviewer). Field tambahan `input_text`, `pattern_label`, dan `user_email` bersifat nullable. `count` berarti jumlah baris yang dimuat setelah filter/pagination. Frontend memvalidasi envelope, ID, status dan tanggal; konteks yang tidak tersedia tidak diganti dengan data contoh. Persetujuan kandidat korpus dinonaktifkan jika konteks deteksi/klaim tidak memadai.

Halaman feedback pengguna membatasi data yang terlihat dengan ID pemilik saat render dan menunggu sesi terverifikasi. Pembatalan serta identitas request melindungi hasil, galat, dan indikator loading dari respons lama. Daftar kosong yang sah dibedakan dari respons rusak atau kegagalan layanan.

Waktu pada kartu pengguna dan tabel feedback admin diformat eksplisit ke `Asia/Jakarta` (WIB). Timestamp lama tanpa offset mengikuti default UTC database, konsisten dengan halaman riwayat; tanggal yang hilang/rusak tidak diganti dengan waktu saat ini.

## 4. Siklus feedback dan status legacy

### 4.1 Status tinjauan

| Status | Makna | Batas |
| --- | --- | --- |
| `PENDING` | Menunggu tinjauan. | Dibentuk/reset oleh alur pengiriman sesuai kontrak. |
| `REVIEWED` | Sudah ditinjau. | Tidak otomatis berarti klaim benar atau layak menjadi data latih. |
| `DISMISSED` | Tidak diteruskan dalam proses tinjauan. | Alasan mengikuti catatan admin. |
| `RETRAINED` | Status legacy dengan pelatihan yang belum dibuktikan. | Nilainya sendiri tidak membuktikan training atau penggantian checkpoint. |

Schema review yang dibaca menerima `REVIEWED`, `DISMISSED`, dan `RETRAINED`; daftar admin juga dapat difilter dengan `PENDING`. Kolom `review_status` berupa String, bukan native enum database. Referensi ini tidak mengubah kontrak tersebut.

Perlakukan status itu sebagai legacy: telusuri asalnya, hentikan klaim pelatihan otomatis, dan rencanakan transisi schema/data bila diperlukan. Jika bukti pelatihan tidak tersedia, UI dapat menjelaskan:

> Status lama: RETRAINED; pelatihan belum diverifikasi.

Penandaan kandidat data untuk siklus penelitian berikutnya memerlukan definisi tersendiri. Jangan mengganti status hanya di frontend.

### 4.2 Pengiriman ulang dan riwayat review

Route pengiriman ulang mengembalikan status ke `PENDING` serta mengosongkan metadata review aktif. Ini perilaku pada kode yang dibaca; riwayat semua versi review belum ditetapkan tersedia.

Jika jejak tinjauan perlu dipertahankan, rancang riwayat review sebelum metadata aktif direset. Catat versi feedback, reviewer, waktu, keputusan, dan alasan sesuai kebijakan retensi.

Riwayat review tidak boleh disebut tersedia sebelum schema dan implementasinya ada.

### 4.3 URL bukti

`clarification_url` sudah ada pada request/respons feedback dan kolom `user_feedbacks`. Gunakan field tersebut untuk kontrak yang ada; jangan otomatis menambah kolom `evidence_url`.

- Tipe saat ini adalah string opsional/Text, bukan validator `HttpUrl`; keberadaan field tidak membuktikan validasi URL lengkap.
- Jika perlu nama/aturan baru, selaraskan schema, database bila diperlukan, respons, dan UI sebagai satu perubahan. Nama `evidence_url` tetap usulan sampai kontraknya ditetapkan.
- Validasi format, skema HTTP(S), hostname, dan daftar domain yang diizinkan bila menjadi persyaratan.
- Pencocokan domain harus berdasarkan hostname yang benar.
- Pencatatan URL tidak memerlukan pengambilan isi halaman oleh server.
- Tautan pengguna tidak berarti sistem telah memverifikasi kebenaran isinya.

Handler review hanya menyimpan status, catatan, reviewer, dan waktu. Ia tidak mengganti keputusan asli model atau menjalankan training. Data feedback tidak otomatis menjadi bagian dev-test maupun lockbox beku.

UI kurasi saat ini memakai `RETRAINED` untuk tindakan persetujuan kandidat korpus berikutnya, dengan catatan admin; ini tetap nilai legacy, bukan bukti pelatihan selesai. Keberhasilan UI memerlukan konfirmasi server yang cocok untuk ID feedback/deteksi, status, catatan, dan waktu review. Jika review sudah dikonfirmasi tetapi refresh gagal, UI menyatakan keduanya secara terpisah. Riwayat review lengkap tetap belum diimplementasikan.

## 5. Masukan, OCR, dan pemotongan teks

Detail unggahan, editor, kebijakan kualitas, dan uji OCR dikelola di [Panduan Pengujian OCR](PANDUAN_PENGUJIAN_OCR.md). Ringkasan alur lintas tahap:

1. Pilih teks atau gambar.
2. Untuk gambar, lakukan OCR dan tampilkan editor.
3. Pengguna memeriksa serta menyunting hasil OCR.
4. Analisis mengirim teks terakhir yang dimaksud pengguna.
5. Backend memeriksa kelayakan dan menjalankan pipeline.
6. Hasil menjelaskan keputusan, keterbatasan, dan pemotongan.
7. Penjelasan LIME diminta melalui tindakan terpisah.

Ketentuan frontend:

- OCR selesai tidak otomatis menjalankan klasifikasi.
- Penghitung karakter konsisten dengan validasi, termasuk penggunaan `trim()`.
- Batas 30 karakter pada contoh UI tidak menggantikan pemeriksaan kelayakan backend.
- Pilihan “Fokus Verifikasi Isu” tidak aktif selama nilainya belum didukung permintaan dan pemrosesan backend.
- Indikator kata kunci lokal hanya petunjuk.
- Respons OCR lama diabaikan setelah penggantian gambar atau konteks.
- Pengiriman ganda dicegah; kegagalan tidak menghapus draf yang masih diperlukan.
- Hasil lama tetap jelas berasal dari masukan sebelumnya ketika draf berubah.

Kode praproses menetapkan `MAX_WORDS = 60`, sedangkan konfigurasi inferensi menetapkan `MAX_LEN = 128`. Pemotongan mengikuti batas kalimat dan token, bukan sekadar pemangkasan karakter. Periksa implementasi aktif; jangan menulis angka konfigurasi terpisah di UI.

| Informasi | Ketentuan |
| --- | --- |
| Masukan asli | Bedakan dari hasil normalisasi/praproses. |
| Pemotongan praproses | Catat pengurangan isi pada tahap ini. |
| Pemotongan tokenizer | Periksa token sebelum/sesudah batas dengan konfigurasi yang sama. |
| Penanda keseluruhan | `terpotong` atau field setara mencakup pemotongan pada salah satu tahap. |
| Bagian yang dianalisis | Sediakan representasi yang sesuai masukan model; jelaskan bila berasal dari decoding token. |
| Peringatan | Terlihat ketika hanya sebagian masukan dianalisis. |

Seluruh teks praproses belum tentu masuk model jika tokenizer masih memotongnya. Jangan menyimpulkan pemotongan hanya dari jumlah karakter atau menyamarkan keterbatasan dengan memotong teks di frontend.

Kontrak respons deteksi aktif: `terpotong` bernilai `true` jika pemotongan diketahui pada salah satu tahap, `false` hanya ketika kedua tahap diketahui tidak memotong, dan `null` jika belum dapat dipastikan. Batas kata diperiksa setelah pembersihan, pada jalur yang sama dengan `praproses`; urutan transformasi dan keluaran teks tetap. `BackendIndoBERT.count_tokens` dan tokenisasi inferensi memakai lock yang sama. Kegagalan hitung token tidak menggagalkan klasifikasi yang sah, tetapi tetap terlihat sebagai ketidakpastian pemotongan.

`teks_dinilai` pada respons langsung adalah hasil praproses **sebelum batas tokenizer**, bukan decoding token yang persis masuk model. UI menyebut batas ini dan menampilkan peringatan saat metadata pemotongan belum tersedia. Kedua field belum disimpan sebagai kolom tersendiri di database; hasil riwayat lama tidak boleh dianggap memiliki metadata tersebut. Ini tidak mengubah checkpoint, voting, padding, atau konfigurasi LIME.

## 6. Kegagalan model dan jejak reproduksi

### 6.1 Keadaan hasil

| Keadaan | Perilaku |
| --- | --- |
| Masukan tidak layak | Alasan penolakan dan petunjuk perbaikan. |
| Di luar cakupan | Status domain yang sebenarnya. |
| Keluaran valid | Label dan metadata sesuai aturan aktif. |
| Ambigu | Penjelasan sesuai voting, tanpa rentang probabilitas buatan. |
| NaN/tak hingga atau seed wajib tidak lengkap | Kegagalan pemrosesan, tanpa label, suara, atau skor pengganti. |
| Gangguan layanan/database | Kegagalan terkait, tanpa pesan verifikasi berhasil. |

Pada `POST /api/v1/detect/text`, backend memeriksa status, latensi, ketiga keputusan seed, jumlah suara, rasio kesepakatan, serta kecocokan status dan label dengan aturan voting keluaran model. `dinilai` dan `ambigu` dikirim sebagai `status: "success"`. Penolakan yang dikembalikan pipeline memakai `status: "rejected"` dengan alasan, tanpa label pola atau metadata konsensus. Pemeriksaan permintaan awal yang menolak teks terlalu pendek atau di luar cakupan tetap memakai HTTP 400.

Frontend memberi analisis klaim batas tunggu 180 detik per request agar pemuatan awal model punya waktu untuk selesai. Jika batas ini habis, UI menampilkan pesan timeout tanpa mengirim ulang request otomatis. [Hook deteksi](../frontend/src/hooks/useDetection.ts)

Keluaran model rusak atau gagal mendapat HTTP 500 tanpa menyimpan deteksi. Backend memvalidasi respons sebelum `commit`. Kegagalan penyimpanan membatalkan transaksi dan mengembalikan galat HTTP 500 atau 503 sesuai jenis kegagalan database, sehingga respons sukses selalu mendapat ID penyimpanan yang bisa dipakai di riwayat, feedback, dan LIME. [Rute deteksi teks](../src/api/routes/detection_routes.py) · [Penanganan kegagalan database](../main.py)

### 6.2 Metadata hasil

Kebutuhan berikut merupakan usulan penelusuran, bukan klaim kolom sudah tersedia:

| Metadata | Tujuan |
| --- | --- |
| ID hasil dan waktu | Mengaitkan respons, riwayat, feedback, dan penjelasan. |
| Pemilik dan sumber | Hak akses serta asal `TEXT`/`IMAGE`. |
| Versi pipeline/revisi kode | Mengetahui jalur pemrosesan. |
| ID seed dan hash checkpoint | Mengidentifikasi artefak yang dipakai. |
| Tokenizer/config/aturan keputusan | Menghindari reproduksi dengan pengaturan berbeda. |
| Keputusan/skor per seed | Memeriksa voting berdasarkan data yang benar-benar tersedia. |
| Status, label, alasan | Membedakan keputusan, penolakan, dan kegagalan. |
| Representasi masukan model | Menelusuri praproses, tokenisasi, dan pemotongan. |
| Metadata OCR | Versi/config dan indikator kualitas yang benar-benar dihasilkan. |
| Metadata LIME | Seed acak, konfigurasi, jumlah sampel, fungsi skor, serta waktu. |

Tidak semua metadata harus menjadi kolom terpisah. Pilih schema yang sesuai.

Teks, token, dan OCR dapat mengandung data pribadi. Kebutuhan reproduksi tidak otomatis membenarkan penyimpanan semua isi selamanya.

### 6.3 Integritas dan versi penjelasan

- Verifikasi hash terhadap acuan yang dipercaya sebelum menghasilkan prediksi.
- Predictor pada kode dimuat secara lazy. Pemeriksaan pipeline, revisi dasar, dan checkpoint berlangsung ketika backend model diinisialisasi; API menyala atau root check berhasil belum membuktikan model siap.
- Kegagalan integritas harus menggagalkan pemuatan/prediksi. Jangan menyatakan kesiapan model jika artefaknya belum diperiksa.
- Catat artefak yang benar-benar dimuat.
- Log startup hanya menyatakan konfigurasi yang benar-benar diterapkan.
- Jangan mencatat perubahan ambang berhasil jika predictor mengabaikannya.
- Target integritas sebelum `/explain`: cocokkan pemilik, input, checkpoint, tokenizer, pipeline, dan konfigurasi dengan hasil asal. Pemeriksaan identitas versi lengkap belum dinyatakan tersedia pada implementasi saat ini.
- Jika versi lama tidak tersedia, jelaskan keterbatasannya.
- Jangan menempelkan penjelasan model baru pada keputusan lama.
- Analisis ulang dengan versi baru merupakan hasil baru yang diberi identitas jelas.

## 7. LIME dan preferensi tampilan

Pembaruan integrasi **18 November 2026** dijelaskan pada [Panduan Arsitektur dan Integritas Integrasi LIME](PANDUAN_INTEGRASI_LIME.md). Dokumen tersebut menelusuri kode aktif, perbedaan teks masukan/praproses/penjelasan, nullability pemotongan, konteks permintaan frontend, serta cache dan penyimpanan penjelasan. Hasil mock, browser, dan model nyata dibedakan secara eksplisit.

### 7.1 Integritas bobot

- Gunakan fungsi prediksi yang sesuai kontrak penjelasan.
- Jelaskan skor yang diterangkan LIME dan hubungannya dengan voting.
- Warna dan tanda harus konsisten dengan bobot numerik.
- Metadata teks yang bertentangan tidak boleh membalik makna pengaruh.
- Boolean, objek, array, string kosong/non-numerik, NaN, dan tak hingga bukan bobot yang tersedia.
- Nol sah tetap nol.
- Bobot hilang/rusak tidak diubah menjadi `0` atau `0.0000`.
- Saring nilai tidak valid sebelum pengurutan, `Math.abs()`, skala, dan `toFixed()`.
- Jelaskan jika sebagian kata diabaikan.
- Tangani payload kosong dan elemen seperti `tokens: [null]` tanpa crash.
- Jangan membuat kata, bobot, persentase, atau jumlah variasi teks.

### 7.2 Pengaturan penyajian

| Preferensi | Perilaku |
| --- | --- |
| `show_lime_chart` | Mengatur grafik batang; penjelasan dan peringatan penting tetap tersedia. |
| `lime_top_words` | Maksimum `3`, `5`, atau `7` batang per kelompok penaik/penurun skor. Daftar angka memuat semua bobot kata positif dan negatif yang tersedia. |
| Kata tersedia lebih sedikit | Tampilkan yang tersedia tanpa mengisi kekurangan. |
| Batas tampilan berubah | Bobot, voting, prediksi, dan parameter eksperimen tetap sama. |

`lime_num_features`, jumlah sampel, dan parameter eksperimen tidak diubah diam-diam oleh pilihan jumlah kata tampilan.

### 7.3 Penyimpanan preferensi

- Gunakan pembaca/normalisasi bersama.
- Validasi JSON, `null`, array, boolean, dan pilihan jumlah kata.
- Gunakan pola Simpan manual: perubahan menjadi draf.
- Reset mengembalikan formulir ke bawaan dan perlu disimpan.
- Event perubahan dikirim setelah penulisan penyimpanan berhasil.
- Lepaskan listener ketika komponen tidak digunakan.
- Kegagalan penyimpanan tidak menampilkan “Tersimpan”.
- Penyimpanan browser tidak disebut sinkronisasi cloud.
- Pisahkan preferensi per akun setelah sesi terverifikasi; tamu mempunyai konteks sendiri.
- Jangan membagikan preferensi legacy yang pemiliknya tidak jelas kepada semua akun.
- Pergantian akun/logout membersihkan konteks yang relevan.
- Kontrol yang belum mempunyai fungsi nyata tidak ditampilkan sebagai pengaturan aktif.

Contoh urutan:

```tsx
const next = normalizeUserSettings(settings);
localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
window.dispatchEvent(new Event("veridix:settings-changed"));
```

## 8. Beban dan latensi

Kode menetapkan lock untuk keadaan backend model dan LIME bawaan 200 sampel. Kecukupan sinkronisasi seluruh pemanggil tetap perlu diuji; adanya lock tidak otomatis membuktikan bebas race. Batas konkurensi, antrean, dan rate limit di bawah adalah kebutuhan desain sesuai pengukuran, bukan klaim semuanya sudah tersedia.

Browser memakai satu worker proses dan maksimal satu pekerjaan menunggu untuk analisis naskah serta LIME. UI memantau status lewat GET dengan permintaan pendek. Kapasitas penuh memberi `503` dengan pesan antrean. Hasil naskah sesi berada di memori proses. LIME klaim yang sudah berhasil disimpan dibaca dari riwayat berdasarkan kepemilikan. Pengujian lewat tunnel dan deployment beberapa worker perlu dibedakan dari cakupan satu proses. [Integrasi LIME](PANDUAN_INTEGRASI_LIME.md#61-pekerjaan-browser)

| Area | Ketentuan |
| --- | --- |
| Gambar | Batas frontend 10 MB pada contoh harus selaras dengan backend; periksa format/isi dan dimensi sesuai kemampuan OCR. |
| Teks | Batas ukuran permintaan dan konkurensi berdasarkan pengukuran. |
| OCR/LIME | Timeout, pekerjaan bersamaan, dan antrean terbatas sesuai kebutuhan. |
| Endpoint publik/akun | Batas laju dan pengulangan permintaan mahal yang terkendali. |
| Pembatalan | Pembatalan browser tidak selalu menghentikan server; resource tetap harus dilepas. |
| Cache | Hanya jika diperlukan, dengan identitas akun, input, artefak, konfigurasi, dan masa berlaku yang jelas. |

Jangan mengubah jumlah seed atau parameter penelitian untuk mempercepat UI sebagai bagian perubahan tampilan.

Ukur analisis, OCR, dan LIME secara terpisah. Catat perangkat, konfigurasi, kondisi pemuatan model, panjang input, jumlah permintaan, dan konkurensi.

Laporkan p50/p95, kegagalan, dan timeout dengan aturan perhitungan yang jelas. Jangan membuat angka sebelum pengukuran.

## 9. Privasi dan penghapusan

Jelaskan kepada pengguna:

- Data yang dikirim dan disimpan.
- Tujuan penggunaan.
- Pihak yang dapat mengakses.
- Retensi dan penghapusan yang benar-benar berlaku.

`input_text`, OCR, teks praproses, URL bukti, serta riwayat dapat memuat informasi pribadi.

Ketentuan:

- Simpan data minimum sesuai kebutuhan.
- Tentukan retensi untuk input, gambar sementara, hasil, feedback, review, log, dan cadangan.
- Jangan mengarang durasi yang belum diputuskan.
- Hindari token autentikasi dan naskah lengkap pada log diagnostik.
- Pratinjau `blob:` tidak membuktikan server tidak menyimpan gambar.
- Periksa route OCR, storage, URL, dan mekanisme pembersihan.
- Gambar sementara dibersihkan pada jalur berhasil, gagal, batal, dan timeout sesuai desain.
- Penyimpanan permanen harus sesuai kebijakan yang dijelaskan.
- Input/feedback tidak menjadi data training otomatis.

Penghapusan perlu memeriksa ORM, migrasi, constraint database, dan transaksi.

Jika riwayat dan feedback memang harus terhapus bersama, kegagalan tidak boleh menghasilkan keadaan parsial yang dianggap sukses.

Jika jejak review perlu dipertahankan, definisikan tujuan, data minimum, akses, retensi, dan pemisahannya dari data yang dihapus. Jangan menyebut anonim hanya karena user ID dihapus; teks atau tautan masih dapat mengidentifikasi pengguna.

Jangan membuat arsip tersembunyi untuk menghindari penghapusan pengguna.

## 10. Batas metodologi penelitian

- Pertahankan model beku dan pembagian data sesuai protokol.
- Perbaikan UI/API/dokumentasi tidak membuka lockbox.
- Feedback tidak dimasukkan ke dev-test atau lockbox yang sudah ditetapkan.
- Kandidat data siklus berikutnya memerlukan protokol dan pemeriksaan kebocoran tersendiri.
- Review tidak menjalankan training produksi.
- Jangan mengubah kriteria setelah melihat hasil lalu menyajikannya sebagai kriteria awal.
- Perbedaan angka protokol dan hasil aktual ditangani dengan adendum yang dapat ditelusuri.

Bedakan bukti:

| Bukti | Yang didukung | Batas |
| --- | --- | --- |
| Hash cocok | Konsistensi artefak terhadap manifest. | Tidak membuktikan akurasi atau bebas kebocoran. |
| Metrik dapat dihitung ulang | Konsistensi perhitungan pada data yang diperiksa. | Tidak otomatis membuktikan generalisasi. |
| LIME berstatus `ok` | Pengukuran selesai. | Tidak membuktikan stabilitas penjelasan. |
| Pengulangan dengan seed sama konsisten | Reproduksibilitas pada kondisi yang diperiksa. | Berbeda dari stabilitas lintas seed/input/lingkungan. |
| Tes aplikasi lulus | Perilaku yang dicakup tes bekerja. | Tidak menggantikan pengujian lain yang belum dijalankan. |

Asosiasi sumber dataset dengan label harus dibahas sebagai keterbatasan. Generalisasi lintas sumber tidak diklaim tanpa evaluasi yang sesuai.

## 11. Memperbarui referensi

Setiap perubahan kontrak memperbarui bagian terkait di sini dan dokumen khusus yang menjadi sumber utamanya. Tandai apa yang dibaca dari kode, apa yang diuji, dan apa yang masih rencana. Jangan menyalin angka hasil tes historis ke referensi aktif.

Detail riwayat tetap pada [Panduan Riwayat](PANDUAN_RIWAYAT.md); OCR pada [Panduan Pengujian OCR](PANDUAN_PENGUJIAN_OCR.md). [Rencana Optimasi OCR](RENCANA_OPTIMASI_OCR.md) menyimpan konteks/rencana bertanggal, bukan otomatis perilaku runtime terbaru.
