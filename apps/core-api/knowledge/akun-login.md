---
id: akun-login
title: Akun & Login — OTP WhatsApp, Email, Kode Masuk Sementara, Daftar, Ganti Nomor, Hapus Akun
tags: login, masuk, otp, whatsapp, kode, email, magic link, kode masuk sementara, tidak bisa login, otp tidak masuk, daftar akun, registrasi, usia, 13 tahun, 17 tahun, izin orang tua, nomor sudah dipakai, data tamu, data lama, klaim, ganti nomor hp, ganti email, verifikasi kontak, hapus akun, nonaktif, logout, sesi, portal login, mode tamu, pindah cabang
summary: Cara masuk app & Portal (OTP WA, email, kode sementara dari admin), pendaftaran akun & aturan usia, konflik nomor/email/data tamu, ganti nomor, pindah cabang, hapus akun, dan logout semua sesi.
---

# Akun & Login

## Masuk ke app
- **OTP WhatsApp**: pilih kode negara + nomor HP → Kirim OTP → masukkan 6 digit → masuk. Kirim ulang setelah hitungan mundur (jeda ±60 detik; terlalu cepat → "Mohon tunggu N detik sebelum meminta kode baru.").
- **Masuk dengan Email**: jemaat memilih **Link masuk** (ketuk tombol di email) atau **Kode OTP** (6 digit dari email, diketik di app) — app 2.5.1 & Els App web punya pilihan ini (bawaan: app = link, web = kode). App 2.5.0 hanya link. Kode masuk sementara dari admin cabang tetap bisa dipakai lewat "Kode OTP".
- **Link login di email tidak membuka app (2026-11)**: halaman link kini mencoba membuka Els App (Android lewat intent — Chrome, Samsung Internet, Gmail; iPhone pilih *Buka*), plus tombol **Buka di Els App** dan **Masuk lewat Els App web** (elsapp.eccchurch.global, berlaku juga di komputer). Bila link terbuka di browser dalam aplikasi (Instagram, Facebook, LINE, WhatsApp, TikTok) → ketuk ⋮ / ••• → *Buka di Chrome/Safari*, atau tombol **Salin link**. Link berlaku 15 menit & sekali pakai; bila sudah dipakai, minta link baru atau masuk dengan kode.
- **Mode Tamu**: menjelajah tanpa akun (renungan, berita, event, Alkitab, cari homecell). Tab bawah terbatas.
- Nomor HP disimpan format internasional (+62…, +65…); pengguna boleh mengetik 08…, 62…, +62….

## Masuk ke Portal & CKids web
- **Email kode / link tidak sampai (2026-12)**: sebelum mengirim, server memeriksa daftar SendGrid. Kotak masuk **penuh** → alamat dibuka lagi dan email tetap dikirim dengan catatan "pastikan ruang penyimpanan cukup"; alamat **tidak ada / tidak valid / ditandai spam** → langsung muncul pesan alasannya (mis. "Alamat email ini tidak ditemukan… Anda juga bisa masuk dengan WhatsApp"). Penolakan yang datang setelah terkirim (mis. Gmail "out of storage space") → app 2.5.2 mengganti kotak "cek folder Spam" menjadi kotak merah **Email tidak sampai** beserta alasan, ±3 menit setelah kirim (butuh Event Webhook SendGrid). App ≤ 2.5.1 hanya mendapat pesan saat mengirim. Solusi: kosongkan Gmail/Google Drive lalu kirim ulang, perbaiki alamat, atau masuk dengan WhatsApp / kode admin. Admin melihat daftarnya di Portal → Message Provider → Email → **Email yang tidak sampai**.
- Tab **WhatsApp | Email** → kode 6 digit. Kode email berlaku **10 menit** (cek Spam/Promosi).
- WhatsApp gangguan → server otomatis mengirim kode ke email (bila ada) dan halaman login memberi tahu; bila tetap gagal muncul tombol "Masuk dengan email".
- **Kode masuk sementara** (jalan terakhir): admin cabang membuka Portal → detail jemaat → tombol *Kode masuk sementara* → 6 digit, **berlaku 10 menit, sekali pakai**, tercatat di Audit Log. Jemaat mengetiknya di kolom kode yang sama.
- Akses Portal hanya untuk role dengan *Can Access Portal* (Fulltimer otomatis). Menu yang terlihat mengikuti **Role Access**.

## OTP tidak masuk — urutan cek
1. WhatsApp aktif & ada internet; nomor benar beserta kode negara.
2. Nomor di Portal (detail jemaat) benar. "Nomor HP belum terdaftar sebagai jemaat" → belum ada akun dengan nomor itu (mungkin daftar pakai email → *Masuk dengan email*).
3. Gateway WhatsApp: Portal → Developer Tools → **Server Health** / **Message Provider → Gateway & OTP** (statistik OTP).
4. Pakai email, atau beri **kode masuk sementara**.

## Daftar akun baru (app)
- Daftar dengan **WhatsApp atau email** (2.4.9), centang persetujuan S&K/Privasi, pilih kelompok usia, isi **3 data wajib**: Nama Lengkap, Jenis Kelamin, Cabang; jawab *Jemaat tetap* atau *New Comer*. Akun langsung aktif.
- **Usia**: di bawah 13 tahun **tidak boleh** punya akun ("…usia Anda di bawah 13 tahun… didaftarkan orang tua/wali melalui menu Keluarga"). 13–17 tahun harus memilih "13–17 tahun dengan izin orang tua".
- Role otomatis saat onboarding diatur di Portal → **Onboarding Config** (Jemaat Tetap / New Comer). New Comer otomatis dipindah ke Jemaat Tetap setelah N kali hadir (bila diatur).
- **Dari tamu menjadi jemaat (2026-12)**: tamu tidak bisa login (belum punya akun) → pilih **Daftar**. Daftar lewat WhatsApp dengan nomor yang tercatat sebagai tamu dan **nama cocok** (sama / mirip, mis. "Budi" ↔ "Budi Santoso") → data tamu itu menjadi akunnya: kode jemaat lama tetap, riwayat reservasi / event / homecell / siapa yang mengajak / kategori tamu tetap; di Portal → Tamu statusnya "Sudah terdaftar di ECC". Tamu yang hanya menyimpan nomor itu sebagai kontak (nomor dipakai bersama) dan namanya cocok juga ikut disatukan. Nama **berbeda** (mis. anak yang dicatat dengan nomor orang tua) → tetap tamu terpisah, nomornya menjadi kontak tamu; bila namanya mirip dicatat di Portal → Jemaat → **Cek Duplikat** untuk disatukan admin (tombol **Satukan riwayat tamu**). Daftar lewat **email** lalu menambah / mengganti no HP di app (kode WhatsApp) → data tamu bernomor itu dengan nama cocok otomatis disatukan ke akun ("Riwayat Anda sebagai tamu sudah disatukan…").
- **Perbaikan alur (2.5.1)**: halaman awal bisa digulir (kartu Daftar/Tamu tidak terpotong di HP kecil); layar **Pendaftaran berhasil** + kode jemaat tampil (2.5.0 langsung ke Beranda); semua kesalahan isian & dari server terlihat; dari layar kode WhatsApp bisa **pindah ke email**; nomor sudah terdaftar → tombol **Masuk**, belum terdaftar saat login → tombol **Daftar**; tombol kembali Android meminta konfirmasi batal pendaftaran.
- **Onboarding jemaat lama (2.5.1)**: ada pilihan **Jemaat Tetap / New Comer**, tanggal lahir terformat, alamat yang salah diberi tanda. Server memeriksa email bentrok & cabang aktif sebelum menyimpan.
- **Pemilih tanggal Android (2.5.1)**: kolom Tanggal · Bulan · Tahun (di sebagian HP dialog kalender lama tidak bisa mengganti tahun — solusi di 2.5.0: ketuk angka tahun di kepala kalender bila ada, atau isi lewat Portal).
- Data lama (mis. hasil impor Shiftsoft) bisa **diklaim** saat daftar dengan WhatsApp, memakai kode verifikasi ("Klaim data lama hanya untuk pendaftaran dengan WhatsApp.", "Kode verifikasi data lama wajib diisi.", "Data lama sudah memakai nomor HP lain. Hubungi admin cabang.").

## Konflik nomor / email
| Pesan | Arti / tindakan |
|---|---|
| "Nomor HP sudah terdaftar — gunakan login OTP." | Akun sudah ada → masuk saja. |
| "Email sudah terdaftar — gunakan "Masuk dengan email"…" | Akun sudah ada dengan email itu. |
| "Nomor HP sudah dipakai jemaat lain. Hubungi admin gereja kalau ini nomor Anda." | Nomor milik akun lain → admin cek duplikat (Portal → Jemaat → Cek Duplikat). |
| "Nomor HP ini tercatat sebagai data tamu. Hubungi admin cabang…" (saat wali mengisi nomor anggota keluarga) | Nomor pernah dicatat sebagai tamu → admin menyatukan lewat Portal → Jemaat → Cek Duplikat → **Satukan riwayat tamu**. |
| "Nomor HP sudah terdaftar sebagai jemaat — hubungkan lewat Tambah Keluarga → cari…" | Saat mendaftarkan keluarga baru dengan nomor yang sudah punya akun → pakai Cari jemaat. |
| "Gunakan alamat email pribadi (bukan email sementara)." | Email disposable ditolak. |
| "Email adalah satu-satunya cara Anda masuk. Tambahkan nomor WhatsApp dulu sebelum menghapus email." | Jangan hapus satu-satunya kontak login. |

## Ganti nomor HP / email
- App: Profil → Edit Profil → **Ganti** nomor HP (verifikasi OTP ke nomor baru) / email (verifikasi). Label kontak: Terverifikasi / Belum terverifikasi / Diinput wali / Diinput admin.
- Tidak bisa masuk sama sekali → admin cabang ubah nomor di Portal (detail jemaat, butuh akses menu Jemaat tulis), lalu jemaat login dengan nomor baru.

## Pindah cabang
- Jemaat mengajukan pindah cabang dari app → admin meninjau (BRANCH_CHANGE_APPROVED/REJECTED). Hanya satu permohonan PENDING ("Sudah ada permohonan pindah cabang yang masih PENDING.").

## Hapus akun & logout
- App: Pengaturan → **Hapus akun** (verifikasi OTP) → akun nonaktif, tidak bisa login; data historis (kehadiran, event) tetap untuk catatan gereja. Reaktivasi: admin aktifkan di detail jemaat. Permintaan hapus permanen: privacy@eccchurch.global.
- "Akun Anda sudah dinonaktifkan." → akun nonaktif; admin bisa mengaktifkan.
- Portal: Profil & Keamanan → **Sign Out** (perangkat ini) atau **Logout dari Semua Sesi** (semua perangkat; pakai bila HP hilang).
- "Refresh token sudah diperbarui di tab lain." → sesi diperbarui di tab lain; muat ulang halaman.

## Diagnosis (untuk Elsa)
Cari `jemaat` dengan filter noHp (format apa pun) / email / nama → cek isActive, cabang, isTamu; `branch_change_request` untuk pindah cabang; `onboarding_role_rule` untuk role otomatis. Isi kode OTP & token tidak bisa dibaca.
