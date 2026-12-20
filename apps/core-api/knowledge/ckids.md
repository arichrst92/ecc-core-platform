---
id: ckids
title: CKids — Ibadah Anak, Kode Jemput, Point & Hadiah
tags: ckids, anak, ibadah anak, sekolah minggu, kode jemput, pickup code, jemput anak, meja ckids, stall, gift stall, point, poin, hadiah, katalog hadiah, redeem, tukar hadiah, adjust point, usia 13, ckids web, akses ckids
summary: Alur check-in anak di meja CKids, kode jemput 6 digit, batas usia 13 tahun, point & tukar hadiah, CKids web dan akses petugas CKids.
---

# CKids

## Tempat
- **CKids web**: ckids.eccchurch.global — untuk petugas meja/stall: scanner QR, verifikasi kode jemput, katalog hadiah, adjust point, laporan hari ini. Login sama dengan Portal (WhatsApp/Email).
- Portal: **CKids → Katalog Hadiah, Gift Stall**, **Akses CKids** (`/dashboard/ckids-access`), **Data Anak**.
- App (orang tua): tab **CKids** (muncul bila punya anak ≤13 tahun di Keluarga Saya), kode jemput di tab **Reservasi** & notifikasi.

## Aturan
- Ibadah anak = ibadah dengan flag **Ibadah Anak**. Hanya untuk anak **usia 13 tahun ke bawah** (dari tanggal lahir). Lebih tua → ditolak saat check-in.
- Anak tidak membuat akun sendiri (di bawah 13 tahun) — orang tua menambahkannya lewat **Keluarga** (tanggal lahir wajib agar CKids muncul).
- **Tidak ada self check-in** untuk ibadah anak; check-in dilakukan di meja CKids.
  - App: setelah ibadah anak dimulai, detail ibadah menulis "Reservasi ditutup karena ibadah sudah dimulai — check-in anak langsung di meja CKids." Di **daftar ibadah** app ≤ 2.5.0 sempat menulis "…gunakan self check-in di app" (salah) — sejak 22 Nov 2026 server tidak lagi mengirim batas reservasi untuk ibadah anak yang sudah mulai, jadi pesan itu tidak muncul; 2.5.1 memakai pesan meja CKids.
- Ibadah anak **tidak menerima tamu walk-in** lewat form tamu biasa.
- **Tamu anak dari app (2026-11, semua versi app)**: jemaat bisa mereservasikan tamu yang ia undang (Tamu Saya) di ibadah anak — tamu tanpa tanggal lahir dianggap anak; bila tanggal lahir tercatat dan > 13 tahun → ditolak. Pengundang = **wali sementara**: bisa self check-in tamu anak itu (bila ibadah mengizinkan self check-in anak) dan menerima notifikasi kode jemput (CKIDS_CHECKIN) & penjemputan (CKIDS_PICKUP). Bila tamu tidak punya wali di data, notifikasi dikirim ke jemaat yang mereservasikan/mengundangnya.

## Tiket anak di Reservasi Saya
- Setelah check-in, tiket anak (dengan kode jemput) tetap di tab **Aktif** sampai dijemput — **hanya di hari yang sama**. Setelah berganti hari (zona waktu cabang), tiket pindah ke **Riwayat** walau belum dijemput / checkout, dan kode jemputnya tidak ditampilkan lagi di daftar (2026-11). Tiket yang **sudah checkout / dijemput** langsung pindah ke Riwayat, di hari yang sama pun.

## Alur hari H
1. Orang tua reservasi ibadah anak seperti biasa (anak dari Keluarga Saya) — opsional.
2. Di meja CKids petugas scan QR anak → check-in → sistem membuat **kode jemput 6 digit**; orang tua menerima notifikasi (CKIDS_CHECKIN) berisi kode, dan kode tampil di tiket anak.
3. Saat menjemput: tunjukkan kode → petugas input kode / scan QR anak → **Pickup** tercatat; orang tua menerima notifikasi CKIDS_PICKUP (termasuk peringatan bila bukan mereka yang menjemput).
- Ibadah dengan **Wajib Checkout** dapat memakai checkout.

## Point & hadiah
- Kehadiran ibadah anak memberi **point** otomatis (POINT_EARNED); admin bisa **adjust** manual (POINT_ADJUSTED). Point hanya untuk ibadah anak.
- Tab CKids di app: pilih anak & cabang → **Point Balance** + tab **Katalog Hadiah | Riwayat Tukar** (2.5.1; dulu memanjang ke bawah). Cabang bawaan = **cabang aktif** di app (2.5.1), lalu cabang dengan point terbanyak; riwayat mengikuti cabang terpilih. Tukar di stall dengan **Tunjukkan QR ke Stall** → GIFT_REDEEMED (notifikasi berisi sisa point).
- **Riwayat point** (Els App versi terbaru): tab **Katalog | Point | Penukaran**. Tab Point menampilkan kapan point didapat (kehadiran ibadah / event anak), ditukar (hadiah), dikembalikan (penukaran dibatalkan), dan penyesuaian admin — lengkap dengan tanggal-jam, cabang, dan saldo sesudahnya. Saldo & riwayat diperbarui otomatis saat notifikasi point masuk, saat tab dibuka, dan tiap 30 detik selama tab terbuka.
- **Buku Hadir CKids** (Els App 2.5.2): tab **Hadir** di CKids, bergaya buku anak (sampul dengan foto & usia anak, halaman per bulan berwarna) — satu **cap "HADIR" berlogo CKids** untuk setiap pertemuan ibadah anak dan event anak yang dihadiri (dari check-in; kehadiran sebagai pelayan tidak dihitung), dikelompokkan per bulan (4 cap per baris; bulan terbaru terbuka penuh, bulan lain menampilkan 4 cap pertama + tombol **Lihat semua**). Satu buku = satu tahun (Jan–Des); buku pertama mulai tahun anak terdaftar di Els App, tahun sebelumnya bisa dipilih. Tombol **Unduh buku (PDF)** membuka halaman cetak (Simpan sebagai PDF, link 10 menit). Hanya orang tua / wali anak itu. Cap tidak muncul → anak belum check-in (reservasi belum JOIN / partisipasi event belum HADIR) atau ibadah/event tidak ditandai ibadah anak / event anak di Portal.
- "Point sudah pernah di-award" → point kehadiran itu sudah diberikan.
- **Point otomatis saat anak check-in — diatur per ibadah anak** (2026-12, Portal → Ibadah → edit): **Point otomatis** (jumlah; kosong / 0 = mati) + cara check-in yang memberi point: **meja CKids / scan petugas** (bawaan ON), **self check-in orang tua di app** (bawaan OFF), **ditandai hadir di Portal** (bawaan OFF). Ibadah anak lama otomatis diatur **2 point** + meja CKids ON. Sekali per ibadah per anak; scan ulang tidak menambah lagi. Orang tua menerima notifikasi "+N point". Point mati → meja CKids menampilkan dialog beri point manual seperti dulu.
- **Self check-in anak lewat app**: bila "self check-in" ON → point langsung masuk. Bila OFF (dan meja CKids ON) → orang tua / wali menerima notifikasi "Untuk mendapatkan point setelah self check-in <nama anak> di <ibadah>, silakan mendatangi CKids stall."; di stall petugas scan QR anak → "Sudah check-in sebelumnya" + point otomatis (bila belum). Kotak "Sudah check-in hari ini" juga punya tombol **Beri poin** (manual, bila belum ada point) dan tanda "✓ poin".
- **Event anak** (2026-12): event bertanda "Event anak" memberi point otomatis saat anak check-in (jumlah & cara check-in diatur per event di Portal). Point masuk riwayat sebagai kehadiran ("Kehadiran event …").
- **Scan QR dari cabang lain / tamu anak** ditemukan (kode QR unik di semua cabang; dulu hanya cabang terpilih → "Kode tidak ditemukan").
- **QR anak kosong / "belum punya kode"** → sejak 2026-12 kode jemaat dibuat otomatis untuk semua jemaat (termasuk hasil sinkron Shiftsoft); minta buka ulang halaman QR.

## Akses petugas
- Portal → **Akses CKids**: beri jemaat akses "Scanner Ibadah" dan/atau "Gift Stall". Tanpa akses → "Fitur ini hanya untuk petugas CKids."
- Tanpa jalan pintas Fulltimer (2026-11): katalog hadiah di Portal mengikuti Role Access menu **Hadiah**; petugas mengikuti Akses CKids.

## Kasus umum
- **"Tab CKids tidak muncul"** → anak belum ada di Keluarga Saya atau tanggal lahir kosong / usia >13.
- **"Point / hadiah cabang lain yang tampil"** → 2.5.1 mengikuti cabang aktif (pilih cabang di atas); 2.5.0 memakai cabang dengan point terbanyak.
- **"Kode jemput tidak ada"** → anak belum di-check-in; setelah check-in kode muncul di tiket anak (tab Reservasi) dan notifikasi.
- **"Anak 14 tahun ditolak"** → sesuai aturan; arahkan ke ibadah umum/pemuda.
- **"Jemaat belum check-in — tidak bisa pickup"** → check-in dulu.

## Diagnosis (untuk Elsa)
`reservasi` ibadah anak (pickupCode, pickedUpAt, joinedAt) → `jemaat` (tanggalLahir) → `jemaat_point_balance` / `point_transaction` → `hadiah_katalog` / `hadiah_redeem`.
