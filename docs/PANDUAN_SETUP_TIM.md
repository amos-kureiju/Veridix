# Setup VERIDIX untuk tim di laptop masing-masing

Gunakan satu repositori privat untuk kolaborasi kode. Setiap anggota Windows menjalankan frontend, backend, dan database SQLite pengembangan di clone sendiri. Akun dan hasil pengujian tersimpan di laptop masing-masing. Gunakan Supabase staging jika tim perlu melihat data uji yang sama atau menguji perilaku PostgreSQL.

## 1. Yang dibagikan oleh pengelola proyek

| Berikan | Lewat mana |
| --- | --- |
| Akses ke repo privat yang sudah diperiksa | Undangan GitHub melalui akun masing-masing. Gunakan akses tulis bagi anggota yang push branch. |
| Kode, `requirements.txt`, `frontend/package-lock.json`, panduan ini, `setup_laptop.bat` dan `setup_laptop.py` | GitHub. Kedua skrip harus berada dalam folder `scripts/`. |
| `ckpt_ce_42.pt`, `ckpt_ce_123.pt`, dan `ckpt_ce_999.pt` | Penyimpanan privat tim jika distribusi artefak diizinkan. Sertakan commit kode yang cocok dan SHA-256. |
| Contoh teks dan gambar uji yang diizinkan | Fixture sintetis, misalnya `data/sintetis/`. |

File `.env` asli, `DATABASE_URL` cloud, JWT secret, sandi admin, kredensial SMTP, dump DB, dan cache lokal tetap disimpan terpisah. Skrip membuat `.env` dan `frontend/.env.local` untuk setiap anggota. Bagikan template atau nama variabelnya saja.

Periksa daftar file **dan riwayat Git** sebelum mengundang orang baru. Audit sebelumnya menemukan path CSV `LOCKBOX`, arsip dataset, cadangan notebook, dan path database lama. Gunakan salinan repo kode dengan riwayat yang sudah ditinjau jika akses data penelitian harus dipisahkan. Pengujian aplikasi memakai fixture yang diizinkan oleh [protokol penelitian](PROTOKOL_PRAREGISTRASI.md).

## 2. Instal dari laptop Windows baru

Pasang **Git, Python 3.13 x64, dan Node.js 22 LTS**. Gunakan SQLite minimal 3.45 yang tersedia di Python. Setup memasang SQLAlchemy 2.1.1 karena tipe `JSONB` pada model memerlukan dukungan SQLite yang tersedia di versi ini. Koneksi internet diperlukan untuk instalasi paket dan unduhan cache model pertama kali.

Dari PowerShell, ganti URL berikut dengan URL repo privat tim yang sudah diperiksa.

```powershell
git -c core.autocrlf=true clone "URL_REPO_PRIVAT_TIM" veridix-dev
cd veridix-dev
git config core.autocrlf true
```

Format CRLF diperlukan untuk hash byte `text_pipeline.py` yang dipakai loader saat ini. Untuk checkout lama dengan hash berbeda, simpan perubahan kerja lalu gunakan clone baru dengan konfigurasi di atas. Jangan mengganti hash pembanding atau mengaktifkan `VERIDIX_ALLOW_UNVERIFIED` untuk meloloskan pemeriksaan.

Jalankan setup satu kali dari akar repo.

```powershell
.\scripts\setup_laptop.bat setup
```

Skrip membuat `.venv`, memasang dependensi backend serta frontend, dan membuat skema `veridix_local.db` secara eksplisit. Jika file konfigurasi sudah ada, skrip mempertahankannya. Mode lokal hanya menerima `DATABASE_URL=sqlite:///./veridix_local.db`. Jika clone lama punya `.env` Supabase atau database lain, gunakan clone kerja terpisah. Variabel `DATABASE_URL` dari terminal juga harus kosong atau sesuai URL lokal tersebut.

Jika `py -3.13` tidak menemukan Python, isi `VERIDIX_PYTHON` dengan lokasi `python.exe` versi 3.13 di laptop, lalu ulangi `setup`.

```powershell
$env:VERIDIX_PYTHON = 'C:\lokasi\Python313\python.exe'
.\scripts\setup_laptop.bat setup
```

`setup` dapat dijalankan kembali ketika dependensi berubah. Pembuatan skema hanya menambah tabel yang belum ada. Jika perubahan kode memerlukan perubahan kolom tabel lama, gunakan migrasi yang disepakati tim atau clone uji baru.

## 3. Siapkan model dan akun uji

Simpan salinan checkpoint yang sudah diverifikasi dengan susunan ini.

```text
saved_models/indobert_ce_final/
├── ckpt_ce_42.pt
├── ckpt_ce_123.pt
└── ckpt_ce_999.pt
```

```powershell
.\scripts\setup_laptop.bat check
.\scripts\setup_laptop.bat admin
```

`check` memeriksa konfigurasi lokal serta SHA-256 pipeline dan ketiga checkpoint. Pemeriksaan ini tidak memuat bobot. Tim yang hanya mengerjakan UI atau akun bisa menjalankan aplikasi sebelum mendapat bobot. Analisis IndoBERT dan LIME memerlukan artefak model yang lengkap, sedangkan OCR memakai cache PaddleOCR tersendiri.

`admin` meminta email uji, misalnya `admin@example.com`, dan sandi yang diketik secara tersembunyi. Skrip menolak email yang sudah digunakan. Buat akun **USER** kedua melalui halaman daftar setelah aplikasi berjalan. Pakai sandi uji sendiri dan hindari akun layanan lain. Login sandi dapat digunakan tanpa Google dan SMTP.

## 4. Jalankan dan uji

Jalankan dari dua terminal PowerShell yang sama-sama berada di akar repo.

```powershell
# Terminal 1
.\scripts\setup_laptop.bat backend
```

```powershell
# Terminal 2
.\scripts\setup_laptop.bat frontend
```

1. Buka `http://127.0.0.1:8000/docs`, lalu `http://127.0.0.1:3000`. Gunakan alamat frontend tersebut secara konsisten selama pengujian.
2. Login sebagai USER. Coba analisis teks sintetis, periksa riwayat, unggah fixture gambar, periksa hasil OCR, lalu minta penjelasan LIME untuk hasil yang mendukungnya.
3. Login sebagai ADMIN dengan akun lokal. Periksa akses dashboard dan, bila diperlukan, alur feedback dengan data uji yang sama.
4. Hentikan proses dengan `Ctrl+C`. Backend memakai satu worker dan perlu direstart setelah perubahan kode Python.

Backend yang menyala menunjukkan API berhasil dimulai. Kesiapan IndoBERT dan OCR perlu diperiksa melalui permintaan pertama masing-masing. Waktu pemuatan pertama bisa lebih lama bila cache masih kosong.

## 5. PostgreSQL dan Supabase untuk uji bersama

Jika ingin menguji PostgreSQL per laptop, tim dapat memasang PostgreSQL lokal atau menjalankan **database saja** di Docker. Buat database kosong per anggota dan siapkan skema melalui migrasi atau bootstrap yang sudah diperiksa. Model ORM memakai enum PostgreSQL `user_role_enum` yang harus tersedia sebelum tabel `users` dibuat. Contoh DDL pada database pengembangan yang baru dan kosong adalah `CREATE TYPE user_role_enum AS ENUM ('USER', 'ADMIN');`. Gunakan `DATABASE_URL` PostgreSQL di konfigurasi backend terpisah. Mode `backend` pada BAT ditujukan untuk SQLite lokal.

Untuk Supabase, buat proyek **staging terpisah** dengan data sintetis.

1. Ambil URI PostgreSQL dari menu **Connect** pada proyek Supabase staging. Simpan sebagai `DATABASE_URL` di rahasia layanan backend staging, bersama `JWT_SECRET_KEY` yang dibuat khusus staging. Supabase meng-host database. Untuk akses bersama, jalankan FastAPI dan Next.js di layanan hosting yang dapat dijangkau tim.
2. Siapkan skema PostgreSQL yang sesuai dengan versi kode. Buat akun USER dan ADMIN uji lewat proses yang disetujui pengelola staging. Pertahankan `AUTO_SEED_DEMO=false` karena seeder lama memakai sandi tetap.
3. Isi `FRONTEND_URL` dan `CORS_ORIGINS` pada backend dengan origin frontend staging. Isi `NEXT_PUBLIC_API_URL` pada frontend dengan alamat backend HTTPS. Gunakan `COOKIE_SECURE=true` untuk cookie pada HTTPS jika memakai login Google.
4. Bagikan **URL aplikasi dan akun uji** kepada anggota. Laptop pemilik repo boleh mati selama layanan staging tetap berjalan.

[Panduan koneksi PostgreSQL Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres)

Jika perlu akses langsung ke staging untuk pemeliharaan database, berikan akses individual dengan hak yang diperlukan. Review perubahan skema sebelum diterapkan. SQLite lokal cukup untuk menguji fitur dasar. Gunakan PostgreSQL terisolasi untuk menguji migrasi, transaksi, dan perilaku saat beberapa akun mengakses database bersamaan.

## 6. Alur kontribusi sehari-hari

1. Tarik perubahan terbaru dari `main` dan buat branch fitur sendiri.
2. Uji fitur dengan database laptop dan fixture sintetis. Catat hasil lewat issue atau pull request.
3. Commit kode dan fixture yang diizinkan. Periksa `git status --short` sebelum push agar rahasia, bobot, database, dan data privat tetap di luar commit.
4. Push branch, buka pull request, dan minta tinjauan. Setelah merge, anggota lain menarik perubahan kode. Database dan akun lokal masing-masing tetap terpisah.
