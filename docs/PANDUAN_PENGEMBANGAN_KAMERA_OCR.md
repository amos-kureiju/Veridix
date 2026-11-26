# Panduan Pengembangan Kamera dan OCR VERIDIX

Dibuat pada **17 November 2026**. Implementasi aktif diperbarui pada **26 November 2026**.

**Alur aktif memakai pengambilan satu foto melalui kamera bawaan HP.** Pengujian pada perangkat fisik dan evaluasi kualitas OCR foto masih perlu dilakukan. Rancangan pratinjau video web sebelumnya mengacu pada commit `088c889` dan implementasi awal pada `53f73b3`. Pembaruan integrasi LIME dijelaskan dalam [Panduan Integrasi LIME](PANDUAN_INTEGRASI_LIME.md).

Panduan menetapkan alur, batas perubahan, dan bukti penerimaan fitur **Ambil foto**. Dokumen tidak menjamin sistem bebas kesalahan atau manipulasi; aturan harus ditegakkan oleh kode dan pengujian. VERIDIX menganalisis kemiripan pola bahasa dengan klaim politik Indonesia yang dilabeli hoaks pada korpus penelitian. Keluarannya bukan pembuktian kebenaran berita.

## 1. Acuan dan ruang lingkup

Baca [AGENTS.md](../AGENTS.md), [Panduan Pengembangan AI](PANDUAN_PENGEMBANGAN_AI.md), dan [Referensi Sistem](REFERENSI_SISTEM.md). Kebijakan serta metodologi OCR tetap merujuk [Panduan Pengujian OCR](PANDUAN_PENGUJIAN_OCR.md). Persistensi dan kepemilikan riwayat mengikuti [Panduan Riwayat](PANDUAN_RIWAYAT.md); pembagian data mengikuti [protokol penelitian](PROTOKOL_PRAREGISTRASI.md).

Target awal adalah mengambil **satu foto artikel atau paragraf**, mengonfirmasi foto, memeriksa pratinjau dan hasil OCR, lalu menyunting teks sebelum analisis.

- Pilihan gambar dari perangkat tetap tersedia, termasuk screenshot dan foto yang sudah ada.
- Tombol kamera tersedia pada perangkat yang dikenali sebagai HP. Laptop dan desktop memakai kontrol unggah gambar.
- Pemindaian video terus-menerus, banyak halaman, pembacaan otomatis seluruh koran multikolom, OCR offline, PWA, dan penyimpanan foto permanen berada di luar versi awal.
- Crop, koreksi perspektif, penghilangan bayangan, atau perubahan resolusi OCR menjadi kandidat terpisah jika ada masalah yang terukur.
- Checkpoint, praproses teks, aturan voting/domain, ambang kualitas OCR, dataset, dan eksperimen padding dinamis tidak diubah sebagai bagian penambahan kamera.

## 2. Keadaan kode yang telah dibaca

Tabel ini mencatat pembacaan kode, bukan hasil pengujian kamera atau klaim seluruh perilaku sudah aman.

| Bagian | Keadaan pada pembacaan 26 November 2026 | Implikasi |
| --- | --- | --- |
| [NewsInputForm.tsx](../frontend/src/components/detector/NewsInputForm.tsx) | `handleImageSelect` menerima hasil kamera atau unggahan. Setelah persiapan foto kamera, keduanya memakai pratinjau, permintaan OCR, dan editor yang sama. | Foto diteruskan setelah pengguna mengonfirmasi melalui antarmuka bawaan dan browser mengembalikan `File`. |
| [CameraCapture.tsx](../frontend/src/components/detector/CameraCapture.tsx) | Tombol **Ambil Foto (Kamera HP)** memicu input terpisah dengan `capture="environment"` pada perangkat yang dikenali sebagai HP. | Browser mengatur pemilih dan dapat menawarkan kamera belakang atau pemilih berkas. |
| [cameraImageHelper.ts](../frontend/src/lib/cameraImageHelper.ts) | Memeriksa format, ukuran, dan dimensi foto dari kamera. Mempertahankan berkas asli yang memenuhi batas dan mencoba penyesuaian proporsional ke JPEG pada foto yang terlalu besar. | Jika format seperti HEIC tidak didukung, pesan mengarahkan pengguna untuk mengambil JPEG atau unggah format yang didukung. |
| [MultiImageOcrForm.tsx](../frontend/src/components/detector/MultiImageOcrForm.tsx) | Tab beberapa gambar memakai pemilih berkas dan antrean OCR tersendiri. | Foto yang sudah diambil dapat dipilih dari perangkat untuk pemeriksaan beberapa halaman. |
| [useDetection.ts](../frontend/src/hooks/useDetection.ts) | `extractTextFromImage` menerima `File` dan sinyal pembatalan, lalu mengirim multipart field `file` lewat `apiClient`. | Gunakan pemanggilan yang sama untuk foto kamera dan gambar pilihan. |
| [Halaman deteksi](../frontend/src/app/page.tsx) | Hook direset saat identitas pengguna berubah dan form diberi `key` berdasarkan akun. | Form membatalkan persiapan foto atau OCR dari konteks lama saat dilepas. |
| [Route deteksi](../src/api/routes/detection_routes.py) | `POST /api/v1/detect/image` memerlukan autentikasi dan menjalankan pipeline gambar; respons sukses saat ini berisi `image_url=None`. | Tidak memerlukan endpoint kamera baru; jangan menjanjikan foto dapat dibuka kembali dari riwayat. Autentikasi tetap dapat membaca akun dari database. |
| [Schema API](../src/api/schemas.py) dan [tipe frontend](../frontend/src/types/detector.ts) | Sumber analisis memakai `TEXT` atau `IMAGE`. | Foto kamera tetap dikirim sebagai `IMAGE`; jangan menambahkan enum `CAMERA` sepihak. |
| [ocr_extractor.py](../src/utils/ocr_extractor.py) | Menangani orientasi EXIF, konversi RGB/latar putih, resize lebar maksimal 1400 piksel, dan margin 15 piksel. `OCR_KWARGS` hanya menetapkan `lang="id"`. | EXIF bukan koreksi semua kemiringan/perspektif. Model serta opsi orientasi/pelurusan internal perlu diperiksa dari konfigurasi runtime. |
| [ocr_pipeline.py](../src/utils/ocr_pipeline.py) | Validasi isi/dimensi, pembersihan teks, kategori hasil, gerbang kualitas, dan identitas kebijakan tersedia. | Kamera mengikuti kebijakan yang sama; tidak menyalin pembersihan atau gerbang ke komponen kamera. |
| [requirements.txt](../requirements.txt) | PaddleOCR/PaddlePaddle, Pillow, NumPy, dan `opencv-python-headless` sudah dideklarasikan. | Deklarasi dependensi tidak membuktikan versi terpasang. Tidak ada kebutuhan menambah mesin OCR untuk versi awal. |

Batas pada snapshot: JPEG/PNG/WebP, maksimal **10 MiB** dan **20 juta piksel**; kebijakan OCR mencakup minimal 10 kata, 50 karakter bersih, dan rerata confidence 0,60. Periksa konstanta dan `kebijakan()` aktif sebelum implementasi/evaluasi; angka ini bukan konfigurasi kedua yang boleh berjalan terpisah. MPO dikenali pipeline sebagai varian JPEG, bukan alasan menerima format/MIME sembarang.

`IMAGE` berasal dari payload analisis. Nilai tersebut tidak membuktikan bahwa server menyaksikan kamera atau bahwa OCR dijalankan. Penelusuran asal kamera untuk penelitian menggunakan catatan uji yang jelas; jika perlu disimpan permanen dalam aplikasi, tetapkan perubahan kontrak tersendiri.

## 3. Alur dan batas tanggung jawab

```mermaid
flowchart TD
    A[Tab gambar] --> B[Pilih gambar dari perangkat]
    A --> C[Buka kamera bawaan dari tombol HP]
    C --> D[Ambil dan konfirmasi satu foto pada antarmuka bawaan]
    D -->|File diterima| E[Validasi dan siapkan foto]
    E --> F[File gambar siap]
    B --> F
    F --> G[Pratinjau dan OCR melalui endpoint aktif]
    G -->|Layak| H[Periksa dan sunting teks]
    G -->|Ditolak atau gagal| I[Pesan sesuai penyebab]
    H -->|Tombol analisis| J[Analisis teks]
    J --> K[Hasil analisis]
```

Komponen kamera menyerahkan `File` saat browser selesai memberikan hasil pilihan. Pembatalan tanpa berkas berhenti di pemilih. Setelah foto siap, form menampilkan pratinjau dan meminta OCR. Pengguna meninjau teks dan menekan tombol analisis untuk mengirim isi editor terakhir ke IndoBERT. Pengiriman, autentikasi, timeout, pembatalan, dan galat HTTP memakai jalur aplikasi yang ada.

IndoBERT menerima teks. Perbedaan fokus, cahaya, kompresi, ukuran huruf, dan urutan baca dapat mengubah bacaan OCR serta masukan model. Kamera yang berhasil dibuka tidak membuktikan foto layak dibaca atau klasifikasi akurat.

## 4. Perilaku UI

Kontrol unggah tersedia di tab gambar pada semua perangkat. **Ambil Foto (Kamera HP)** muncul jika frontend mengenali perangkat sebagai HP.

| Keadaan | Perilaku yang diperlukan |
| --- | --- |
| Belum masuk / sesi belum terverifikasi | Ikuti penghalang autentikasi yang ada; kamera tidak diminta otomatis. |
| Pemilih kamera terbuka | Antarmuka bawaan browser atau perangkat menangani izin, konfirmasi, dan pembatalan. |
| Browser membuka pemilih berkas | Pengguna bisa memilih foto yang sudah tersedia. |
| Foto diterima | Form menyiapkan foto, lalu menampilkan pratinjau dan status OCR. |
| Foto kosong, format tidak didukung, atau konversi gagal | Tampilkan alasan yang tersedia dan pilihan mengambil ulang atau mengunggah gambar. |
| OCR memproses | Ikuti loading dan pembatas tindakan pada form; cegah tindakan kamera/unggah/analisis yang berkonflik. |
| OCR ditolak / gagal | Bedakan penolakan masukan, mutu, dan galat layanan. Tidak membuat verdict atau entri analisis dari kegagalan OCR. |
| Editor siap | Pengguna memeriksa nama, angka, negasi, serta urutan paragraf sebelum menekan analisis. |

Gunakan `role="status"` atau `role="alert"` sesuai pesan, `aria-busy` saat relevan, dan animasi yang mengikuti preferensi pengurangan gerakan.

## 5. Siklus kamera dan keutuhan foto

Input `type="file"` dengan `capture="environment"` mengutamakan kamera belakang. Browser dan perangkat menentukan antarmuka pemilih dan format hasil. Pada demo HP, alamat API perlu dapat dijangkau dari HP. Lihat [dokumentasi capture](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture).

Foto asli yang memenuhi batas **10 MiB** dan **20 juta piksel** dikirim setelah format dan dimensinya diperiksa. Jika format foto didukung tetapi ukurannya melebihi batas, helper mencoba menghasilkan JPEG dengan proporsi gambar terjaga dan sisi terpanjang maksimal 2.400 piksel. Jika hasilnya tetap melebihi batas atau browser gagal menghasilkan JPEG, form menampilkan alasan. Pratinjau memakai berkas yang dikirim ke OCR.

### Rancangan sebelumnya untuk pratinjau video web

Butir berikut adalah kriteria historis rancangan modal yang memakai `getUserMedia`. Kriteria izin dan siklus stream berlaku jika pratinjau video web digunakan kembali. API tersebut memerlukan izin dan konteks aman. Lihat [dokumentasi getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).

1. Minta video dengan `audio: false` setelah tindakan pengguna. Hindari pembukaan ulang kamera otomatis pada render atau perubahan state biasa.
2. Ambil foto setelah video siap dan `videoWidth`/`videoHeight` lebih besar dari nol. Gunakan ukuran frame sebenarnya, bukan ukuran elemen CSS yang meregangkan atau memotong tampilan.
3. Untuk teks, hindari pencerminan horizontal pada foto yang diproses. Bingkai panduan hanyalah petunjuk jika belum ada crop sebenarnya; jangan menampilkan kesan bahwa hanya area bingkai yang dikirim.
4. Ekspor format yang benar-benar didukung backend. Tangani kegagalan `toBlob` dan periksa tipe, ukuran, serta dimensi keluaran; mengganti ekstensi atau MIME saja bukan konversi. Lihat [Canvas toBlob](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob).
5. Hentikan seluruh track setelah foto berhasil diambil, ketika ditutup/dibatalkan, tab masukan berubah, halaman ditinggalkan, akun berubah, atau komponen unmount. Lepaskan `video.srcObject`. Ambil ulang membuka kamera lagi melalui tindakan pengguna.
6. Jika halaman masuk latar belakang saat kamera terbuka, hentikan stream; minta pengguna membuka lagi saat kembali. Pastikan event/listener dibersihkan.
7. Kaitkan izin kamera dan ekspor foto dengan generasi dialog/konteks. Jika `getUserMedia` baru selesai setelah dialog ditutup atau akun berubah, hentikan stream yang terlambat dan abaikan hasilnya. Menutup dialog tidak otomatis membatalkan janji izin browser.
8. Abaikan callback ekspor foto lama setelah batal/ambil ulang. Cegah klik ganda menghasilkan dua callback **Gunakan foto**.
9. Bebaskan object URL yang dimiliki komponen saat diganti/ditutup. Hindari membebaskan URL milik komponen lain atau URL yang masih dipakai.

## 6. Kontrak data, penyimpanan, dan integritas

- Kirim foto terkonfirmasi sebagai multipart field `file` ke `POST /api/v1/detect/image`. Backend tetap memeriksa autentikasi, format/isi, ukuran, dimensi, dan mutu; validasi frontend bukan penggantinya.
- Terima hasil OCR melalui parser/kontrak yang sudah ada. Respons rusak, teks kosong, dan kegagalan layanan tidak diubah menjadi sukses. Confidence `null` dipertahankan sebagai tidak tersedia sesuai kontrak, tanpa diganti nol atau angka buatan. Gerbang mutu mengikuti backend; komponen kamera tidak menambahkan penolakan baru atas respons yang sah.
- Gunakan pembatalan dan pemeriksaan generasi pada form/hook. Respons lama tidak boleh mengisi foto, teks, hasil, atau akun yang baru. Pembatalan HTTP di klien tidak menjamin pekerjaan yang sudah berjalan di server ikut berhenti.
- Pertahankan reset hook dan `key` form berdasarkan akun. Abaikan hasil persiapan foto yang selesai setelah konteks berubah.
- Pada jalur analisis singkat, `POST /api/v1/detect/text` menerima teks editor terakhir dan `input_type: "IMAGE"`. Naskah yang dikirim ke mode per segmen mengikuti [Panduan Teks Panjang](PANDUAN_TEKS_PANJANG_DAN_MULTI_GAMBAR.md).
- Endpoint OCR tidak membuat riwayat deteksi. Riwayat analisis dibuat melalui jalur teks; sukses penyimpanan mengikuti konfirmasi server. Nilai model asli tidak ditimpa koreksi/review pengguna atau admin.
- Jangan mengirim URL pratinjau `blob:`/`data:` sebagai alamat gambar permanen. `image_url=None` pada respons aktif tidak boleh diganti alamat buatan atau klaim foto tersimpan. Kebutuhan membuka foto kembali memerlukan desain storage, akses, retensi, dan penghapusan tersendiri.
- Cegah pengiriman ganda pada UI. Jika permintaan analisis timeout atau respons hilang setelah server mungkin menyimpan, jelaskan hasil penyimpanan belum diketahui; jangan mengirim ulang otomatis atau mengklaim tidak ada baris. Idempotensi server lintas retry belum dibuktikan oleh penghalang klik ganda.
- Jangan log stream, frame, base64 foto, naskah privat, token, atau kata sandi. Tidak membuat rekaman video, arsip tersembunyi, atau unggahan latar belakang. Ini persyaratan fitur, bukan pernyataan bahwa seluruh logging aplikasi telah diaudit.
- Simpan minimum data yang diperlukan. Catatan penelitian memakai bahan yang diizinkan dan retensi yang jelas; data kamera/feedback tidak otomatis menjadi data latih.

## 7. Alat yang dipakai dan perubahan yang belum diperlukan

Versi awal memakai API browser dan stack OCR aktif. Library pembungkus kamera dapat dievaluasi jika ada kebutuhan konkret, tetapi bukan syarat. Tidak menambah OCR kedua, layanan OCR berbayar, atau model generatif untuk memperbaiki isi teks.

PaddleOCR menyediakan opsi orientasi dan pelurusan dokumen, tetapi `OCR_KWARGS` saat ini tidak menetapkannya secara eksplisit. Sebelum menambah praproses serupa, catat konfigurasi efektif, model yang terpilih, versi terpasang, dan perilaku runtime. Jangan menyimpulkan fitur internal mati hanya karena tidak terlihat pada wrapper. Lihat [dokumentasi pipeline PaddleOCR](https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/OCR.html).

OpenCV sudah tercantum pada requirements server. Jika koreksi perspektif diperlukan, gunakan kandidat terpisah dengan perbandingan sebelum/sesudah; OpenCV server berbeda dari OpenCV.js di browser. Kemampuan transformasi tersedia dalam [dokumentasi OpenCV](https://docs.opencv.org/4.x/da/d6e/tutorial_py_geometric_transformations.html), tetapi keberadaan alat tidak menjamin peningkatan OCR.

PWA merupakan rencana lain jika aplikasi perlu dipasang pada layar utama. Kamera tidak memerlukan PWA; pemasangan tidak otomatis membuat OCR, analisis, atau riwayat tersedia offline. Lihat [panduan pemasangan PWA](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).

## 8. Urutan pengerjaan berkas

Tahap berikut membedakan berkas yang sudah tersedia dan pengujian yang masih direncanakan. Periksa status Git dan kode aktif lagi sebelum setiap tahap.

| Tahap | Berkas | Pekerjaan / batas selesai tahap |
| --- | --- | --- |
| 1 | [CameraCapture.tsx](../frontend/src/components/detector/CameraCapture.tsx) | Tampilkan kontrol kamera bawaan pada HP dan teruskan `File` yang dipilih. |
| 2 | [NewsInputForm.tsx](../frontend/src/components/detector/NewsInputForm.tsx) dan [cameraImageHelper.ts](../frontend/src/lib/cameraImageHelper.ts) | Siapkan foto terkonfirmasi dan gunakan pratinjau, OCR, serta editor bersama. |
| 3 | [Halaman deteksi](../frontend/src/app/page.tsx) dan [useDetection.ts](../frontend/src/hooks/useDetection.ts) | Periksa integrasi konteks akun, reset, dan pemakaian API. Ubah hanya jika ada kebutuhan integrasi yang belum didukung. |
| 4 | `tests/test_camera_capture.cjs` dan tes frontend OCR | Periksa kontrol kamera HP, persiapan foto, pembatalan, dan regresi OCR dengan fixture frontend. |
| 5 | Browser laptop/HP dan akun uji terisolasi | Uji perangkat nyata, koneksi aman, izin, kualitas foto, OCR, editor, analisis, dan riwayat. |
| 6 | Skrip evaluasi OCR yang ada dan laporan baru | Evaluasi foto berpasangan sesuai bagian 10. Periksa validasi manifest/keluaran runner sebelum batch; jangan menganggap semua kekurangan historis masih sama atau sudah selesai. |
| 7 | Dokumen ini dan sumber utama terkait | Catat revisi, bukti, kegagalan, serta batas perangkat. Perbarui Panduan Pengujian OCR/Referensi Sistem ketika perilaku benar-benar berubah. |

Route/schema/backend OCR tetap menjadi tempat verifikasi kontrak. Jangan mengubahnya untuk sekadar membedakan tombol kamera dan galeri. Perubahan preprocessing atau penyimpanan memerlukan lingkup dan pemeriksaan tersendiri.

## 9. Matriks penerimaan perangkat lunak

Kolom bukti menyatakan kriteria penerimaan. Uji kamera fisik dan evaluasi mutu OCR foto dicatat terpisah dari tes frontend.

| Skenario | Bukti yang diperlukan |
| --- | --- |
| Buka halaman tanpa tindakan | Tidak ada permintaan izin kamera atau OCR otomatis. |
| Tamu/sesi belum terverifikasi | Guard login dipatuhi; backend tetap menolak ekstraksi tanpa autentikasi. |
| HP, laptop biasa, dan laptop layar sentuh | Kontrol kamera hanya muncul untuk perangkat yang dikenali sebagai HP. Pemilih gambar tersedia di semua perangkat. |
| Izin ditolak atau pengguna membatalkan pemilih | Jika browser tidak memberikan berkas, form tetap tersedia untuk unggah dan OCR tidak dipanggil. |
| Foto terkonfirmasi | Satu foto siap memicu satu permintaan OCR. |
| Pindah tab masukan saat menyiapkan foto atau ganti akun | Persiapan dibatalkan dan hasil lama diabaikan. |
| Potret dan lanskap pada perangkat berbeda | Periksa orientasi, proporsi, keterbacaan, dan perilaku pemilih. |
| Berkas di luar batas, kosong, rusak, atau format tidak didukung | Penolakan benar; batas frontend dan backend selaras. |
| OCR ditolak, gagal, timeout, atau payload rusak | Tidak muncul teks/verdict/angka pengganti atau data lama sebagai hasil baru. |
| OCR lama selesai setelah gambar/akun berubah | Tidak menimpa konteks baru. |
| OCR lolos dan teks disunting | Payload analisis memakai teks terakhir dan sumber `IMAGE`; hasil/riwayat cocok dengan respons server. |
| Membaca riwayat berulang | Tidak membuat analisis baru atau memanggil ulang model. |
| Klik ganda analisis / hasil penyimpanan tidak diketahui | Pengiriman UI terkendali; timeout tidak menyebabkan klaim penyimpanan atau retry otomatis tanpa kejelasan. |
| Reload dan pemeriksaan akun A/B | Hasil yang dikonfirmasi persisten sesuai pemilik; data akun tidak tertukar. |
| Galeri setelah penambahan kamera | Jalur unggah, preview, editor, dan penolakan yang sebelumnya ada tetap bekerja. |

Untuk tes regresi, gunakan fixture terisolasi dan periksa ulang fixture sebelum menjalankan.

```powershell
node frontend/node_modules/typescript/bin/tsc -p frontend/tsconfig.json --noEmit --incremental false
node --test tests/test_camera_capture.cjs tests/test_frontend_ocr.cjs tests/test_multi_image_ocr.cjs tests/test_ocr_hook.cjs tests/test_frontend_guest_access.cjs
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_ocr_routes -q
.\.venv\Scripts\python.exe -B -X utf8 -m unittest tests.test_history_detection_flow -v
```

Jalankan dua perintah Python sebagai proses terpisah. Fixture route menggunakan model dan OCR tiruan serta menghindari startup aplikasi. Integrasi riwayat menggunakan SQLite memori dan klasifikasi tiruan. Tes frontend menggunakan fixture. Verifikasi kamera fisik diperlukan secara terpisah. Jangan memakai seluruh `unittest discover`, database pengguna, seeding, atau LOCKBOX.

## 10. Evaluasi kualitas foto dan dampak ke model

Gunakan kelompok konten yang sama: **gambar digital acuan, foto cetakan, dan transkripsi manual yang diperiksa**. Bila kamera browser dan foto still ponsel dibandingkan, simpan sebagai variasi berbeda. Transkripsi dibuat dengan membaca gambar; jangan menyalin hasil OCR sebagai ground truth.

1. Tetapkan terlebih dahulu cakupan perangkat, jumlah sampel, kondisi, konfigurasi, serta kriteria penerimaan. **Ambang numerik penerimaan CER/WER kamera belum ditetapkan dalam panduan ini.** Putuskan dengan alasan dan data development yang diizinkan sebelum evaluasi penerimaan, bukan setelah memilih hasil yang bagus.
2. Cakup teks jelas, buram, miring, bayangan/pantulan, huruf kecil, tanpa teks, terlalu pendek, dan beberapa kolom. Ambil satu bagian artikel sebagai cakupan awal; jangan mengklaim seluruh koran didukung dari foto satu paragraf.
3. Catat identitas kelompok sumber, perangkat/browser, metode capture, dimensi frame asli, dimensi/format/kompresi file yang dikirim, serta crop/transformasi jika ada. Variasi sumber yang sama tetap dikelompokkan agar tidak bocor antar pembagian data.
4. Jalankan pipeline aktif yang sama. Catat versi/config efektif dan hash kebijakan; jangan mengubah model, ambang, atau praproses di tengah perbandingan tanpa eksperimen terpisah.
5. Ukur CER/WER terhadap acuan sesuai kebijakan pada Panduan Pengujian OCR. Pisahkan bacaan mentah, teks bersih, dan teks suntingan; CER/WER suntingan bukan akurasi OCR otomatis. Periksa khusus nama, angka, negasi, dan urutan paragraf.
6. Bandingkan hasil model pada teks manual, teks OCR bersih, dan teks setelah suntingan melalui jalur inferensi yang sama. Simpan status, input aktual, keluaran/voting yang tersedia, dan pemotongan; catat bila suatu jalur ditolak sehingga model tidak dipanggil. Samanya verdict bukan akurasi terhadap kebenaran klaim.
7. Semua masukan, penolakan, pembatalan yang relevan, dan galat tetap dicatat. Pisahkan jumlah percobaan kamera, foto terkonfirmasi, gambar yang mencapai OCR, dan pasangan yang dapat dibandingkan; tidak menjadikan pembatalan sebelum ada foto sebagai CER/WER nol.
8. Bedakan OCR selesai dengan teks kosong dari input ditolak atau komputasi gagal. Metrik tidak tersedia memakai nilai tidak tersedia beserta alasan. Laporkan hasil seluruh sampel terukur termasuk yang ditolak mutu; rerata hanya pada hasil diterima diberi label bersyarat dan denominator jelas.
9. Ukur latensi kamera/ekspor, OCR, dan inferensi secara terpisah. Ukur beberapa pengulangan dan bedakan cold/warm; jangan mengarang waktu atau progres UI.
10. Kandidat crop/perspektif/resize/kompresi dievaluasi sebelum/sesudah pada sampel yang sama; catat versi kandidat dan kegagalan. Jangan menghapus hasil buruk, mengubah transkripsi mengikuti OCR, memperbaiki isi dengan model generatif, atau menyetel ambang agar semua foto lolos.

Confidence OCR bukan akurasi transkripsi; konsensus seed bukan probabilitas atau akurasi klasifikasi. Label tidak berpola hoaks bukan bukti fakta. Penilaian akurasi klaim memerlukan label referensi yang sah dan rancangan evaluasi sesuai protokol. Evaluasi kamera rutin memakai bahan terisolasi yang diizinkan; tidak membuka LOCKBOX atau mengevaluasi ulang set final.

## 11. Catatan bukti dan kriteria selesai

Gunakan catatan baru untuk tiap putaran. Tentukan jalur laporan yang belum dipakai; jangan menimpa laporan lama atau bahan uji. Catatan tidak memuat kredensial atau naskah privat tanpa dasar dan retensi yang sesuai.

```text
Tanggal dan ID putaran:
Commit / perubahan lokal:
Tahap: statis / mock / browser / OCR nyata / model nyata / database uji:
Perangkat, OS, browser, kamera, dan konteks HTTPS/localhost:
Sumber bahan, izin, manifest, kelompok konten, dan hash gambar:
Pemeriksa transkripsi manual:
Capture: dimensi asli dan dimensi/format/kompresi/transformasi yang dikirim:
Versi terpasang, model/config efektif, dan hash kebijakan OCR:
Identitas artefak serta konfigurasi inferensi:
Kriteria penerimaan dan waktu penetapannya:
Perintah / skenario yang benar-benar dijalankan:
Jumlah percobaan, foto terkonfirmasi, mencapai OCR, ditolak, gagal, terukur:
CER/WER dan denominator; perbedaan raw/bersih/suntingan:
Hasil model manual/OCR/suntingan, penolakan, dan metadata pemotongan:
Latensi per tahap, jumlah pengulangan, dan cold/warm:
Bukti editor, riwayat, konteks akun, serta cleanup kamera:
Kegagalan, keterbatasan, keputusan, dan pekerjaan berikutnya:
Lokasi laporan serta kebijakan retensi:
```

Fitur dapat dinyatakan selesai **pada cakupan perangkat dan penggunaan yang diuji** setelah:

- [ ] Capture, pratinjau, ambil ulang, dan konfirmasi berfungsi; galeri tetap tersedia.
- [ ] Pelepasan URL pratinjau, pengabaian callback terlambat, pembatalan, dan pergantian akun terbukti.
- [ ] Foto terkonfirmasi memakai jalur OCR aktif; penolakan dan kegagalan terlihat dengan benar.
- [ ] Teks editor terakhir, hasil, sumber `IMAGE`, dan riwayat pemilik cocok; tidak ada klaim penyimpanan foto yang belum didukung.
- [ ] Tes yang relevan lulus dengan fixture yang sesuai, lalu browser/kamera nyata diuji secara terpisah.
- [ ] Kriteria kualitas ditetapkan sebelum evaluasi penerimaan dan hasil aktual dilaporkan termasuk kegagalan/penolakan.
- [ ] Tidak ada perubahan algoritma/artefak/data penelitian yang terselip atau hasil buatan sebagai data nyata.
- [ ] Status dan bukti pada dokumen utama diperbarui sesuai implementasi yang benar-benar diperiksa.

Pada pembaruan **26 November 2026**, checklist ini masih memerlukan verifikasi pada HP fisik dan pengukuran kualitas OCR foto.
