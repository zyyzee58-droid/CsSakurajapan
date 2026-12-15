# SakuraJapan Help Center

Bot Telegram terpisah untuk menerima laporan pengguna SakuraJapanBot. Dibangun dengan Node.js, Vercel Functions, Telegram Bot API, dan Neon PostgreSQL.

## Fitur
- Kategori laporan: masalah aplikasi, pembayaran, kendala penggunaan fitur, pertanyaan umum, saran dan masukan.
- Nomor tiket otomatis (`SJ-XXXXXXXX`).
- Notifikasi laporan kepada admin.
- Admin membalas dengan fitur Reply/Balas pada notifikasi tiket.
- Tombol status Diproses dan Selesai.
- Pengguna mengecek tiket terbaru dengan `/status`.
- Mendukung teks dan lampiran Telegram.

## Setup
1. Buat bot baru melalui `@BotFather` dengan `/newbot`. Contoh nama: **SakuraJapan Help Center**.
2. Buat repository GitHub baru, lalu unggah seluruh isi folder ini.
3. Import repository ke Vercel dan deploy.
4. Tambahkan Environment Variables di Vercel:

| Variable | Isi |
|---|---|
| `SUPPORT_BOT_TOKEN` | Token dari BotFather |
| `SUPPORT_ADMIN_TELEGRAM_ID` | Telegram ID admin |
| `DATABASE_URL` | Connection string Neon PostgreSQL |
| `APP_URL` | URL deployment Vercel, misalnya `https://sakura-help-center.vercel.app` |
| `SUPPORT_WEBHOOK_SECRET` | String acak panjang |
| `SETUP_SECRET` | Kunci acak untuk memasang webhook |

5. Deploy ulang setelah menambahkan Environment Variables.
6. Buka sekali: `https://DOMAIN-VERCEL-ANDA/api/setup-webhook?secret=SETUP_SECRET_ANDA`
7. Jika respons Telegram menunjukkan `ok: true`, webhook sudah terpasang.

Aplikasi SakuraJapan tidak memerlukan akun atau login. Identitas pelapor diambil dari Telegram. Tidak ada fitur VIP atau registrasi akun aplikasi. Tabel database dibuat otomatis pada webhook pertama. Anda boleh memakai database Neon yang sama dengan SakuraJapanBot; tabel bantuan menggunakan nama terpisah.

## Penggunaan
**Pengguna:** buka bot, tekan Start, pilih kategori, lalu kirim laporan. Simpan nomor tiket. Gunakan `/status` untuk melihat status tiket.

**Admin:** buka chat admin untuk menerima notifikasi. Balas notifikasi dengan fitur Reply/Balas untuk mengirim jawaban ke pengguna. Gunakan tombol Diproses/Selesai untuk memperbarui status.

## Keamanan dan batasan
- Jangan membagikan token bot, URL database, atau secret.
- Simpan semua kredensial hanya di Vercel Environment Variables.
- Bot hanya dapat mengirim pesan kepada pengguna yang sudah memulai chat dengan bot.
- Uji dengan akun pengguna dan admin sebelum mengumumkan bot ke publik.

## Pembaruan database V1.4
Webhook menjalankan migrasi ringan `ADD COLUMN IF NOT EXISTS` untuk memastikan kolom kategori tersedia pada tabel sesi yang mungkin sudah pernah dibuat sebelumnya.

V1.5 menambahkan migrasi otomatis untuk kolom `created_at` pada `support_sessions` jika tabel lama belum memilikinya.


## Pembaruan V1.6 — isi laporan dan balasan admin
- Teks laporan pengguna dan caption lampiran sekarang dicantumkan pada notifikasi admin.
- Foto, video, dokumen, audio, voice note, video note, dan animasi disalin ke chat admin.
- Admin dapat membalas pesan ringkasan tiket atau pesan lampiran dengan fitur Reply/Balas.
- Balasan teks maupun media admin diteruskan ke pengguna.
- Setiap pesan lampiran admin dipetakan ke tiket yang benar.


## Pembaruan V1.7 — migrasi tabel pesan lama
V1.7 menambahkan kolom yang diperlukan pada `support_messages` satu per satu menggunakan `ADD COLUMN IF NOT EXISTS`: `id`, `ticket_id`, `sender`, `text_content`, `source_chat_id`, `source_message_id`, `admin_notice_message_id`, dan `created_at`. Migrasi tidak menghapus tabel atau baris yang sudah ada. Baris lama yang belum memiliki `ticket_id` tidak otomatis dipasangkan ke tiket; pesan baru akan tersimpan dengan struktur yang benar.

## V1.8 — kompatibilitas skema lama
Pada tabel `support_messages` versi lama, kolom `admin_message_id` memiliki constraint NOT NULL. V1.8 melepas constraint tersebut karena versi terbaru menggunakan `admin_notice_message_id` untuk memetakan balasan admin. Data lama tidak dihapus.


## V1.9 — webhook initialization fix
- Ensures legacy `admin_message_id` exists before changing its NOT NULL constraint.
- Prevents webhook initialization from failing on databases without that legacy column.
- Does not delete existing tables or rows.


## V2.0 — kompatibilitas skema Neon lama
- Mempertahankan primary key lama `admin_message_id` dan mengisinya pada semua insert pesan.
- Mengisi kolom wajib `user_telegram_id` pada pesan laporan, lampiran, dan balasan admin.
- Menghapus foreign key lama dari `support_messages.user_telegram_id` ke `users`, karena pusat bantuan harus menerima pengguna Telegram tanpa akun aplikasi.
- Tidak menghapus tabel atau baris data.
