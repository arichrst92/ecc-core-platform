# BACKLOG — Hapus WhatsApp API dari login / OTP

Status: **backlog, belum dieksekusi** (keputusan pemilik, 21 Des 2026). Jangan dikerjakan sebelum diminta.

## Latar
Gateway WhatsApp (Resmi.ID / Fonnte) untuk OTP sedang tidak dipakai (menunggu verifikasi Meta). Login nomor HP
saat ini sudah memakai cadangan: kode dikirim ke **email** jemaat (`otp_verification.provider = 'email'`, purpose `LOGIN`).

## Data (30 hari s.d. 21 Des 2026)
- Akun aktif (onboarded, bukan tamu): 2.179 — tanpa email 28, email belum terverifikasi 719.
- Login nomor HP: 1.037 permintaan kode, 478 dipakai; 614 orang meminta, 401 berhasil.
- 213 orang tidak berhasil lewat nomor HP: 148 akhirnya masuk dengan cara lain, **65 terkunci** (email `LEGACY`
  dari data impor, belum pernah terverifikasi; mayoritas ECC Bandung, beberapa salah ketik `@gmai.com` / email sekolah).
- Daftar follow-up admin dibuat sebagai PDF terpisah (berisi data pribadi — tidak disimpan di repo).

## Rencana yang dibahas (belum disetujui untuk dikerjakan)
1. Login nomor HP **tetap ada**, kode resmi dikirim ke email; layar menampilkan email tersamar ("Kode dikirim ke b•••@gmail.com — cek Spam").
2. Tombol "Bukan email saya / tidak bisa dibuka" → chat WhatsApp biasa (wa.me, tanpa API) ke admin cabang.
3. Pasang `guardEmailSend` (cek "Email tidak sampai") di jalur kode email login nomor HP (`/auth/otp/request` cadangan email).
4. Saklar Portal mematikan pengiriman OTP WhatsApp; app lama tetap menerima kode di email.
5. Daftar baru: nomor HP tetap diisi, verifikasi lewat kode email; onboarding lewati OTP nomor (`onboardingSkipNoHpOtp`).
6. Deteksi salah ketik domain email (gmai.com, gmial.com, yahooo.com, …) + daftar "jemaat kesulitan masuk" di Portal.
7. Akun review Apple diganti ke email + kode tetap.
8. Penyatuan riwayat tamu (dulu lewat nomor terverifikasi) → Portal Cek Duplikat.
9. **Notifikasi WhatsApp** (pengingat, ulang tahun, dll.) — diputuskan terpisah, sebaiknya setelah push 2.5.2 luas dipakai.

## Dampak yang perlu dicek saat dikerjakan
`routes/auth.ts` (`/otp/request`, `/otp/verify`, `/register`, `ONBOARDING_ADD_NOHP`), `routes/admin/me.ts` `/phone/*`,
`lib/tamu-merge.ts` (`absorbTamu` saat nomor terverifikasi), `lib/wa-runtime.ts`, Portal Message Provider (tab WhatsApp,
statistik OTP), app `app/(auth)/login/*`, `signup/*`, onboarding; CLAUDE.md tabel kontrak server ↔ app.
