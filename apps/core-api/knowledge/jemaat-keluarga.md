---
id: jemaat-keluarga
title: Jemaat, Keluarga, Tamu, Privasi, Spiritual Journey & Role
tags: jemaat, data jemaat, profil, edit profil, validasi, kode jemaat, kartu qr, keluarga, relasi, tambah keluarga, dependen, anak, pasangan, tamu, tamu saya, new comer, visitor, follow-up, privasi, unduh data, duplikat, junk, shiftsoft, sync, foto, role, sub role, spiritual journey, tahap, sertifikat, onboarding, alamat, peta
summary: Data jemaat & validasi isian, kartu QR, keluarga & relasi otomatis, tamu & kategorinya, privasi data, duplikat/junk/Shiftsoft di Portal, role & Spiritual Journey (request dari app).
---

# Jemaat, Keluarga, Tamu & Privasi

## Data jemaat (Portal → People → Jemaat)
- Saring: cabang, homecell, zona, ministry, status, jenis kelamin, role, umur. Cari nama/email/no HP. Export CSV/PDF mengikuti saringan.
- Setiap jemaat punya **kode 8 karakter** + **kartu QR** (identitas untuk check-in, visit, CKids).
- Detail: QR, kontak WhatsApp/Email, riwayat homecell/event/ibadah/group/visit/local market, indikator keaktifan 3 bulan, Export PDF, foto (crop), **kode masuk sementara**.
- Ubah/buat/impor/ganti foto butuh akses menu **Jemaat tulis**; hapus butuh **hapus**.
- **Sumber data**: badge "Shiftsoft" (impor/sync) atau "Keluarga" (didaftarkan anggota keluarga).
- **Butuh followup** (2026-11): jemaat (bukan tamu, aktif) yang sebelumnya **rutin hadir ibadah** (≥ 3 tanggal dalam 12 minggu sebelum kehadiran terakhirnya) lalu tidak terlihat: **Mulai jarang** = 4–7 minggu tidak hadir (kuning), **Lama tidak hadir** = 8–26 minggu (merah); lebih dari 26 minggu tidak dimasukkan. Kolom *Butuh Followup* di daftar Jemaat: tingkat + lama tidak hadir, tanggal terakhir hadir (ibadahnya di keterangan), berapa kali hadir sebelumnya, dan tanda **homecell** (masih hadir homecell 4 minggu terakhir) / **app** (masih membuka Els App) — bila ada, kemungkinan pindah jam/cabang atau lupa check-in. Filter *Butuh followup*: semua tingkat / Mulai jarang / Lama tidak hadir / Tidak. Export Excel menambah kolom Butuh Followup, Minggu Tidak Hadir, Terakhir Hadir Ibadah, Hadir Sebelumnya, Masih Hadir Homecell, Masih Buka Els App; PDF menampilkan badge & keterangan di kolom status. Data diperbarui tiap ±10 menit.
- **Potensial junk** (badge kuning "Perlu dicek"): nama janggal/data uji, pola akun sistem, no HP/email tidak valid, tanggal tidak wajar, data kosong, tidak aktif >6 bulan, onboarding tidak selesai >30 hari, data Shiftsoft tanpa aktivitas. Tidak ada yang dihapus otomatis — pilih "Bukan junk" atau nonaktifkan.
- **Aksi massal di daftar Jemaat (Portal)**: admin bisa mencentang banyak jemaat (atau semua sesuai filter) lalu Aktifkan / Nonaktifkan / Hapus permanen, dengan konfirmasi daftar + master password. Jemaat nonaktif tidak bisa memakai Els App (dikeluarkan otomatis) dan bisa diaktifkan lagi oleh admin; hapus permanen tidak bisa dibatalkan.
- **Sync Shiftsoft** tidak menimpa jemaat yang sudah onboarding di app, pernah diubah admin, atau ditandai "Bukan junk" (hanya mengisi kolom kosong); jemaat nonaktif dilewati.
- **Cek Duplikat**: kandidat akun ganda (no HP/email/nama+tanggal lahir sama).
- Import CSV: template → Dry Run → Commit.

- **Filter daftar Jemaat (2026-11)**: Cabang / Zona / Homecell bisa pilih banyak; **Terlibat Pelayanan** ya/tidak (pelayanan & role aktif; "ya" + level minimal mis. 5 = role level 5 ke atas); **Homecell Leader** / **Zone Leader** ya/tidak (PIC homecell/zona aktif atau role PIC di pelayanan penggembalaan); **Pakai Els App** sudah/belum (sudah onboarding). Export Excel (CSV) & PDF mengikuti semua filter, dengan kolom Els App, Homecell Leader, Zone Leader, Level Pelayanan Tertinggi.

## Edit profil & validasi (app)
- Nama hanya huruf, spasi, titik, koma, apostrof, tanda hubung (tanpa angka/simbol). Alamat/catatan harus bermakna. Tanggal lahir tidak di masa depan.
- Pekerjaan & status pernikahan dipilih dari daftar ("Pilih pekerjaan dari daftar yang tersedia."). Belum Bekerja / IRT / Pensiunan → nama kantor disembunyikan. Single → tanggal pernikahan disembunyikan; status lain: tanggal wajar terhadap tanggal lahir.
- Isian lama yang tidak diubah tidak dicek ulang.

## Keluarga
- App: Akses Cepat → **Keluarga** → *Tambah anggota*: **Scan QR Kartu Jemaat**, **Cari jemaat** (nama ≥3 huruf, atau email/no HP lengkap), atau **Daftarkan Baru** (untuk anak/lansia tanpa HP — menjadi *dependen*).
- Pilih hubungan (pasangan, anak, orang tua, saudara, dll.). **Menambah anak otomatis menghubungkan pasangan** sebagai ayah/ibu; menambah pasangan otomatis menghubungkan anak-anaknya.
- Anggota keluarga bisa dipilih saat reservasi ibadah & daftar event. Target relasi mendapat notifikasi FAMILY_LINKED.
- Portal: detail jemaat → Relasi Keluarga (relasi satu arah; master tipe di **Relasi Jemaat**).
- "Hanya bisa mendaftarkan diri sendiri dan anggota keluarga." → orang itu belum terhubung sebagai keluarga.

## Tamu
- Tamu = orang yang belum menjadi jemaat (jemaat dengan isTamu). Dicatat dari: **Tamu Saya**, walk-in usher, homecell, visit dengan tamu, mode tamu → minta bergabung homecell.
- **Kategori**: **New Comer** (berpotensi berjemaat) atau **Visitor** (berkunjung; bawaan). Diubah admin di Portal → **Tamu**.
- Tamu Saya (app): status Diundang → Hadir → Bergabung + petugas follow-up. Tamu bisa dipilih saat reservasi/event seperti keluarga.
- **Hapus dari Tamu Saya (2026-12)**: jemaat hanya bisa menghapus tamu yang **belum pernah ikut event** (pendaftaran event yang dibatalkan tidak dihitung; riwayat ibadah / homecell tidak menghalangi). Tamu yang pernah ikut event → pesan "Tamu <nama> tidak bisa dihapus karena sedang di followup oleh tim penjangkauan ECC"; penghapusan dilakukan **admin di Portal → Tamu**. Menghapus dari Tamu Saya hanya melepas tamu dari daftar jemaat itu — data & riwayat tamu tetap tersimpan.
- Portal → Tamu: atur status & **petugas follow-up** (badge = tamu tanpa petugas). Laporan memecah tamu per kategori.
- **Petugas follow-up di app (Els App 2.5.1)**: saat ditugaskan di Portal, petugas menerima notifikasi "Tamu untuk di-follow-up". Di **Profil → Tamu Saya → tab "Untuk di-follow-up"** tampil semua tamu yang ditugaskan kepadanya: no HP + tombol **Chat WhatsApp** & telepon, **"Diajak oleh"** (siapa mengajak ke ibadah/event mana, dicatat di homecell mana, atau datang sendiri), jumlah kehadiran, serta tombol **Perbarui** untuk mengubah **status** dan **catatan follow-up** (catatan hanya terlihat tim ECC & petugas, tidak oleh pengundang). Tamu yang sudah terdaftar tetap tampil. Tab hanya muncul bila ada tugas. App versi lama tidak punya tab ini — notifikasinya tampil tanpa membuka halaman; update ke versi terbaru.

## Privasi
- App: Pengaturan → **Privasi**: tiap data (no HP, ulang tahun, alamat, daftar keluarga, pekerjaan, status pernikahan) dicentang siapa yang boleh melihat — Keluarga, Homecell, Group, Pelayanan, Satu cabang, Semua. Tanpa centang = **hanya saya**. Akun baru bawaan "hanya saya".
- **Unduh data saya** (PDF). **Pesan WhatsApp**: matikan pengingat/ucapan/info (OTP tetap dikirim).
- Privasi memengaruhi tampilan no HP/usia di potensial member, anggota group, kalender ulang tahun, dll.
- Data pribadi yang **tidak terlihat di Portal maupun Elsa**: Catatan saya (catatan khotbah), jurnal Bible 365, isi doa & kesaksian, nama pengirim ulasan anonim.

## Role & akses
- Portal → **Role Jemaat**: role → sub role → status (mis. Fulltimer › Pastoral › Pemimpin Cabang). Assign di detail jemaat → Role.
- Role **Fulltimer** otomatis bisa masuk Portal; role lain diatur di **Role Access** (menu read/write/delete per role/sub role).

## Spiritual Journey
- Tahap (mis. Encounter → Empower → Engage → Expand). Terisi otomatis dari role/kelas/event terkait, atau lewat **request dari app**: jemaat *Ajukan update tahap* + catatan (satu request menunggu per jemaat, bisa dibatalkan).
- Portal → Spiritual Journey → **Request dari App** (badge): Setujui → tahap diminta + tahap sebelumnya yang belum tercatat diberikan (role/sub role/status), jemaat dinotifikasi; Tolak → alasan dikirim. Saring per cabang.
- **Bertahap**: mencapai tahap N = tahap 1..N-1 dianggap tercapai (tahap ECC memakai role/sub-role sama dengan status berbeda, jadi status tahap awal tertimpa). Jumlah & daftar jemaat per tahap di Portal = jemaat yang tahap **saat ini**-nya tahap itu (tahap tertinggi).
- Hapus jemaat dari tahap: klik jumlah jemaat di tahap → tempat sampah (butuh akses hapus menu Spiritual Journey).

## Alamat & peta
- Alamat dipetakan otomatis (±1.000 alamat/15 menit). Map View → *Lihat daftar* untuk alamat tidak dikenali / terlalu umum; alamat yang diperbaiki dipetakan ulang.

## Diagnosis (untuk Elsa)
`jemaat` (isActive, isTamu, tamuKategori, cabang, tanggalLahir) → `jemaat_relasi` (+ `tipe_relasi`) → `jemaat_tamu` → `jemaat_role` → `spiritual_journey_request` / `spiritual_journey_step` → `jemaat_geocode`.

## Tamu dengan no HP yang sama (2026-11)
- **Portal → Jemaat (2026-12)**: pilihan Jenis **"Jemaat (anggota + tamu ber-akun)"** juga menampilkan tamu yang sudah punya akun Els App, dan saat **mencari** (nama / no HP / kode) semua tamu ikut ditemukan — bertanda **Tamu · Visitor/New Comer**. Di profil tamu ada tombol **Jadikan Jemaat**: pilih Jemaat Tetap / New Comer → status tamu berubah menjadi jemaat, riwayat tetap, role diberikan sesuai Onboarding Config (tercatat di audit). Butuh Role Access Jemaat (tulis).
- Saat menambah tamu (Tamu saya, homecell, visit, scanner, walk-in Portal), **no HP boleh sama** dengan orang lain — mis. suami-istri atau orang tua-anak yang memakai satu HP, atau nomor milik jemaat terdaftar.
- Tamu dikenali sebagai orang yang sama hanya bila **no HP dan namanya cocok** ("Budi" ≈ "Budi Santoso"). Nama berbeda → dicatat sebagai tamu baru yang berbagi nomor.
- Nomor jemaat sendiri juga boleh dipakai untuk tamu lain (nama berbeda). Pesan "Nomor ini sudah terdaftar sebagai jemaat Els App" kini hanya muncul bila nama & nomornya sama dengan jemaat terdaftar.
- Berlaku untuk semua versi app tanpa update (aturan di server). Pencarian no HP di Portal & scanner juga menemukan tamu yang berbagi nomor.
- **Status tamu "Tidak tergabung di ECC" (2026-12)**: Portal → Tamu → status baru (selain Diundang, Sudah terlibat, Sedang di-follow-up, Sudah terdaftar) untuk tamu yang tidak akan bergabung (mis. jemaat gereja lain / tidak berminat). Diatur manual oleh admin (dan petugas follow-up di app build berikutnya); **tidak berubah otomatis** walau tamu hadir lagi — kecuali tamu itu mendaftar Els App / dijadikan jemaat (otomatis "Sudah terdaftar"). Tamu berstatus ini **tidak menerima Announcement** (saringan Tamu), tidak masuk antrean/badge follow-up, dan dihitung tersendiri di ringkasan & PDF Tamu. Di Els App yang sekarang, Tamu Saya / homecell tetap menampilkan status lama (Diundang / Sudah terlibat); label "Tidak tergabung di ECC" tampil di build berikutnya.
