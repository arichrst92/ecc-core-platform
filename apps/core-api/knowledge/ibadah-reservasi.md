---
id: ibadah-reservasi
title: Ibadah — Jadwal, Reservasi, Tiket, Tiadakan Tanggal & Ulasan
tags: ibadah, jadwal, reservasi, tiket, kursi, okupansi, kapasitas, batal reservasi, tiadakan, dibatalkan, occurrence, mingguan, dua mingguan, bulanan, zona waktu, timezone, urutan, rating, ulasan, review, online, kehadiran, laporan ibadah, no show
summary: Cara ibadah dijadwalkan (mingguan/dua mingguan/bulanan, zona waktu cabang), reservasi untuk diri/keluarga/tamu, aturan batal, batal otomatis no-show, meniadakan tanggal, urutan & rating, laporan.
---

# Ibadah — Jadwal, Reservasi, Tiket, Tiadakan Tanggal & Ulasan

## Tempat
- Portal: **Service → Ibadah** (`/dashboard/ibadah`, tampilan List/Kalender), **Kategori Ibadah**, **Kehadiran** (`/dashboard/kehadiran`), **Laporan Ibadah**.
- App: Akses Cepat → **Ibadah** (jadwal 30 hari ke depan), detail ibadah → Reservasi / Self Check-in; tiket di tab **Reservasi**.

## Jadwal
- Tipe jadwal: **Mingguan**, **Dua Mingguan** (mengikuti Tanggal Mulai), **Bulanan** (pilih minggu ke-1 s.d. ke-4 + hari), atau sekali.
- Jam ibadah = **jam di zona waktu cabang**; app menampilkan zona (WIB/WITA/…).
- Ibadah yang sudah lewat jam selesainya otomatis diburamkan & pindah ke bawah di app.
- **Urutan tampil** di app mengikuti urutan di daftar Ibadah Portal (geser urutan).
- **Online**: centang Online + link stream → label "Online" di app.
- Flag khusus: **Ibadah Anak** (CKids, kode jemput) dan **Wajib Checkout**.
- **Rating** (Ya/Tidak) per ibadah — bila Tidak, kartu ulasan di tiket hilang.

## Reservasi
1. Detail Ibadah → **Reservasi** → pilih tanggal → pilih siapa yang ikut (saya, keluarga, tamu saya). Ibadah anak: anak ≤ 13 tahun dari Keluarga, dan **tamu anak** dari Tamu Saya (tanpa tanggal lahir dianggap anak; pengundang jadi wali sementara: bisa self check-in & menerima kode jemput).
2. Setiap orang mendapat tiketnya sendiri (QR). Okupansi kursi tampil di kartu & detail ibadah (bila kapasitas kursi diisi di Portal):
   - **App 2.5.0 ke bawah**: selalu "N hadir dari X kursi" — N = yang SUDAH check-in saja (reservasi belum dihitung), jadi sebelum ibadah bisa tertulis 0.
   - **Website eccchurch.global** (Beranda & Ibadah): "N/X reservasi" lalu "N/X hadir" dengan aturan yang sama.
   - **Web & app 2.5.1**: sebelum self check-in dibuka (bawaan 15 menit sebelum mulai, atau sesuai pengaturan ibadah) → jumlah **reservasi** aktif (termasuk yang sudah hadir); sesudahnya → jumlah **hadir**. App 2.5.1 menulis ringkas **"N/X"** sejajar progress bar (ikon kursi; detail ibadah menambah persentase). Bisa > 100% (check-in tidak dibatasi kursi).
- "Jemaat ini sudah reservasi untuk ibadah & tanggal yang sama" → sudah punya tiket.
- **Batas reservasi**: bawaan saat **jam mulai**; bisa diatur per ibadah di Portal → Ibadah → *Batas reservasi (menit sebelum mulai)* (mis. 120 = ditutup 2 jam sebelum; negatif = masih bisa sesudah mulai). Hitung mundur "Reservasi ditutup dalam…" di app (semua versi) mengikuti batas ini; pesan: "Reservasi sudah ditutup (batasnya …)".
- **Pembatalan reservasi** bisa sampai **jam mulai** ibadah ("Reservasi tidak bisa dibatalkan karena ibadah sudah dimulai."). Hanya reservasi berstatus Terdaftar yang bisa dibatalkan; yang sudah hadir tidak bisa dibatalkan.
- **Ditambahkan di Portal = langsung hadir (2026-11)**: Kehadiran → *Tambah Kehadiran / Reservasi* dengan tanggal hari ini / sudah lewat → jemaat langsung **HADIR** (metode Manual; ibadah anak: kode jemput otomatis & dikirim ke wali). Tanggal mendatang → tetap reservasi. Sudah reservasi/batal → ditandai hadir. Menu Tamu → Tambah tamu: bawaan *Hadir sekarang* untuk ibadah hari ini.
- Status reservasi: **RESERVE** (terdaftar) → **JOIN** (hadir) atau **CANCEL** (batal; cancelReason NO_SHOW bila otomatis).

## Batal otomatis (no-show)
- Reservasi yang tidak dipakai dibatalkan otomatis saat **self check-in ditutup** — bawaan **30 menit setelah ibadah selesai**, atau sesuai pengaturan ibadah (paling cepat saat ibadah selesai) (status CANCEL, alasan NO_SHOW). Sebelum itu jemaat masih bisa self check-in dalam jendela.
- Petugas/admin tetap bisa check-in tiket yang terlanjur batal bila jemaat ternyata hadir.

## Meniadakan satu tanggal (ibadah ditiadakan)
1. Portal → Ibadah → **Kalender** → klik tanggal → **Tiadakan** → alasan (opsional).
2. Semua reservasi tanggal itu otomatis dibatalkan. Scan di tanggal itu ditolak "Ibadah … hari ini dibatalkan."
3. Membuka kembali: detail ibadah → **Tanggal Ditiadakan** → **Buka Kembali**. Reservasi yang terlanjur batal **tidak** pulih otomatis.

## Petugas ibadah
- Detail ibadah → **Pelayanan yang Melayani** → tambah pelayanan → **Tambah Petugas**: mode **Default (tiap minggu)** atau **Khusus tanggal** (override hanya tanggal itu; susunan khusus menggantikan default untuk tanggal tsb, bukan menambah).
- Tanda **Bisa Scan** = boleh scan check-in ibadah itu.
- Petugas harus anggota aktif pelayanan tsb. Detail ada di panduan *pelayanan*.

## Rekap pendaftar & rincian batal (2026-12)
- Portal → **Kehadiran** (dan Export PDF / Excel satu pertemuan) memakai rumus yang sama dengan detail event:
  - **Total pendaftar** = reservasi belum datang + yang hadir (termasuk walk-in) + **Auto Ketidakhadiran** (sudah reservasi tapi tidak check-in sampai self check-in ditutup, dibatalkan otomatis). **Batal Mandiri** (dibatalkan sendiri / keluarga dari app, termasuk membatalkan self check-in) dan **Dibatalkan Admin** (dibatalkan di Portal atau ibadah ditiadakan) **tidak dihitung**.
  - **Kehadiran** = yang check-in (reservasi + walk-in) dibanding **kursi** bila satu ibadah & tanggal dipilih dan kursinya diisi; selain itu dibanding total pendaftar.
  - Di daftar, yang batal diberi label jenisnya; saat menyaring **Batal** ada pilihan jenis batal (ikut ke export).
- Label **Visitor / New Comer** tamu di daftar Kehadiran bisa diklik untuk diganti (dua arah, tercatat di audit).

## Ulasan
- Kartu "Bagaimana ibadah hari ini?" muncul di tiket yang hadir (bila rating aktif): bintang 1–5, komentar, opsi anonim. Bisa diubah sampai 14 hari setelah acara.
- Nama pengirim ulasan anonim tidak bisa dibaca Elsa.
- **Ulasan oleh keluarga (2026-12)**: selain pemilik tiket, **anggota keluarga** (pasangan, anak, orang tua, relasi keluarga lain) dan **pengajak tamu** boleh memberi / mengubah ulasan di tiket ibadah & event itu. Ulasan tetap menempel ke tiket (satu ulasan per tiket, atas nama pemilik tiket); siapa yang menulis tercatat di riwayat perubahan (audit). Kartu di tiket keluarga bertuliskan "Ulasan untuk <nama>". Butuh app versi berikutnya / Els App web — app yang terpasang hanya menampilkan kartu ulasan di tiket sendiri.

## Laporan
- **Reservasi Saya (app)**: tab **Aktif** hanya tiket yang masih berlaku (ibadah hari ini sampai selesai & mendatang, event yang belum selesai). Pindah ke **Riwayat**: reservasi/pendaftaran yang **dibatalkan** (2026-11, walau tanggalnya mendatang), yang sudah **checkout / dijemput**, dan yang sudah lewat. Riwayat menampilkan **100 tiket ibadah terbaru** dan **100 tiket event terbaru** (diri sendiri, keluarga, tamu); data lama tetap tersimpan, hanya tidak ditampilkan di app.
- **Label tamu di tiket**: tiket tamu menampilkan kategorinya, mis. **"Tamu · Visitor"** atau **"Tamu · New Comer"** (kategori belum ditentukan = Visitor). Di tiket event langsung tampil di semua versi app; di tiket ibadah mulai Els App 2.5.1 (versi lama hanya "Tamu"). Kategori diubah admin di Portal → Tamu.
- **Laporan Ibadah**: kehadiran, tamu per kategori (New Comer/Visitor), ulasan — unduh PDF/Excel.
  - **Tab (2026-11)**: Ringkasan · Kehadiran (tren mingguan, cara check-in, per pertemuan) · Per Ibadah (ringkasan & okupansi per ibadah) · Retensi Jemaat · Tamu (perjalanan tamu & daftar tamu) · Pelayanan · CKids (bila ada ibadah anak) · Ulasan. Tab terakhir yang dibuka diingat.
  - **Informasi eksekutif (2026-11)**: **pembanding tahun lalu** (periode yang sama tahun lalu: total, jemaat unik, tamu unik, rata-rata) di samping pembanding periode sebelumnya; **perbandingan cabang** (bila tidak difilter satu cabang: total hadir & perubahan, jemaat unik, jangkauan = jemaat hadir ÷ jemaat aktif cabang, tamu, rata-rata, okupansi); **retensi jemaat** — jemaat rutin (hadir ≥ 3 tanggal dalam 12 minggu sebelum 4 minggu terakhir) yang **mulai jarang hadir** (tidak hadir 4 minggu terakhir s/d akhir periode), jumlah & % plus **daftar nama untuk tindak lanjut** (Portal; PDF 40 teratas; Excel lengkap dengan no HP), serta jemaat yang **pertama kali hadir** di periode (daftar nama tidak dicetak di PDF — lihat Portal → Jemaat → filter **Butuh followup**); **perjalanan tamu** (status sekarang dari tamu periode ini: datang lagi ≥ 2 kali → dihubungi/masuk homecell → jadi jemaat → aktif di Els App, per kategori). Semua mengikuti filter cabang/kategori/ibadah. PDF Laporan Ibadah & Laporan Event berukuran slide 16:9 (seukuran PowerPoint, landscape). PDF juga menampilkan tabel pelayan per ibadah per minggu (12 minggu terakhir).
  - Pertemuan hari ini yang belum dimulai tidak dihitung sebagai "pertemuan tanpa kehadiran".
  - **Tren mingguan** (2026-11): pekan Senin–Minggu, diberi label tanggal **hari Minggu** (ibadah Sabtu & Minggu satu akhir pekan tergabung). Sebelumnya label = Senin awal pekan.
  - **Tim Pelayanan** (2026-11): tim pelayanan terlibat, petugas (orang berbeda), jumlah tugas (1 orang × 1 pertemuan) & rata-rata per pertemuan, **total di lokasi** (hadir check-in + pelayan yang tidak check-in), "1 petugas melayani ±N jemaat & tamu"; tabel per pelayanan (petugas, tugas, per pertemuan, pertemuan tanpa petugas). **Pelayan dihitung hadir semua (2026-12)**: penugasan sudah dikonfirmasi koordinator, jadi pelayan tidak perlu check-in. Aturan yang sama dipakai untuk kehadiran per orang: **Butuh Followup** (pelayan yang rutin melayani tidak dianggap jarang hadir), **streak & "hadir tahun ini"** di Profil Els App (semua versi app, angka dari server), **retensi** Laporan Ibadah (mulai jarang hadir / pertama kali hadir), **leaderboard homecell & zona** (kehadiran ibadah & event anggota), **Forecast** (hadir ibadah ≥ 2× sebulan) dan syarat jumlah hadir **New Comer → Jemaat Tetap**. Tanggal bertugas = tanggal ibadah itu benar-benar berlangsung (ada check-in; ibadah ditiadakan tidak dihitung); petugas khusus tanggal menggantikan petugas bawaan; petugas bawaan dihitung mulai tanggal ia ditugaskan; pelayanan nonaktif tidak dihitung. Event: pelayan event yang sudah berlangsung dihitung hadir event itu. Angka hadir, kuota & okupansi ibadah/event tetap dari check-in. Angka **Hadir** & okupansi laporan tetap dari check-in (dibanding kursi/kuota; sejak 2026-12 termasuk pelayan yang dicatat hadir otomatis, metode **Pelayanan**); pelayan yang juga check-in tidak dihitung dua kali di total di lokasi dan kolom **Petugas** (rata-rata per pertemuan) di Ringkasan per Ibadah. Sumber: penugasan tim ibadah (bawaan mingguan, atau petugas khusus tanggal bila ada); pelayanan nonaktif tidak dihitung; tanggal lampau memakai penugasan bawaan saat ini bila tidak ada petugas khusus tanggal. **Pelayan per ibadah per minggu**: tabel ibadah × pekan (kolom = tanggal hari Minggu) berisi jumlah orang berbeda yang melayani (semua dihitung hadir), dengan baris Total; kolom **Pelayan** di tabel Per pertemuan. Excel menambah tabel pelayan per ibadah per minggu, rinci per minggu × ibadah × pelayanan, kolom Pelayan di Per pertemuan, dan daftar petugas (nama, peran, jumlah tugas); ringkasan Excel juga memuat pelayan yang juga check-in, pelayan tanpa check-in & total di lokasi; PDF tanpa nama.

## Kasus umum
- **Jam ibadah di app tidak sesuai** → cek zona waktu cabang di Portal → Cabang Gereja.
- **Ibadah tidak muncul di app** → cek isActive, tipe jadwal/hari/tanggal mulai, dan apakah tanggal itu ditiadakan.
- **Tiket hilang/terbatalkan sendiri** → kemungkinan NO_SHOW otomatis atau tanggal ditiadakan; cek `reservasi.cancelReason`.
- **Tidak bisa reservasi untuk keluarga** → anggota harus ada di Keluarga Saya; tamu harus ada di Tamu Saya.

## Diagnosis (untuk Elsa)
`ibadah` (jadwal, cabang.timezone, isActive) → `ibadah_occurrence_status` (tanggal ditiadakan) → `reservasi` (filter ibadahId + tanggalIbadah + jemaatId; status, cancelReason, checkinMethod) → `service_review`.

## Label jam "Waktu <kota>" (2026-11)
- Jam ibadah/event ditulis dengan label kota cabang, mis. ECC Bali → **Waktu Bali** (dulu "Waktu Makassar" dari zona Asia/Makassar).
- Kota diambil dari kolom **Kota (label jam)** di Portal → Cabang; bila kosong, dari nama cabang tanpa "ECC". Cabang yang namanya bukan kota (mis. "ECC Kelapa Gading") → isi kolom Kota.
- App ≤ 2.5.0 masih menulis nama kota zona waktu sampai jemaat update; Portal, pengingat & pesan server sudah memakai kota cabang.

## Halaman Kehadiran Portal (2026-11)
- Judul **Kehadiran Ibadah**. Bagian atas **Ibadah yang dituju**: pilih ibadah & tanggal, atau klik kartu **Terdekat** (hari ini s/d 6 hari ke depan, berstatus Akan datang / Berlangsung / Selesai / Dibatalkan). Saat pertama dibuka, ibadah terdekat dipilih otomatis; **Lihat semua** menampilkan semua ibadah.
- **Pastor zona & export (2026-12)**: daftar menampilkan **Zone pastor** (dan zona) di bawah nama jemaat, atau tanda merah "Belum ada pastor". Setelah memilih ibadah & tanggal muncul saringan **Pastor zona** (dengan jumlah per pastor) dan tombol **Export PDF / Excel** di kanan atas — sama dengan export detail event: mengikuti filter (status, jemaat/tamu, pastor, cari), **Rekap per pastor** (Total, Jemaat, New Comer, Visitor, Hadir, Batal), daftar dikelompokkan per pastor, cara check-in, dan **Pelayanan yang bertugas** di tanggal itu (susunan khusus tanggal bila ada) lengkap dengan peran, tugas, dan hak scan. Tanpa memilih ibadah & tanggal, export tidak tersedia. Sejak 2026-12-10 daftar di export **dikelompokkan per kategori (Jemaat → New Comer → Visitor)** — rekap per pastor tetap ada (dengan foto pastor) — dan tamu yang diajak jemaat menampilkan **pengajak + homecell, leader, zona pengajak** (Excel: kolom Diajak oleh, Homecell pengajak, Leader pengajak, Zona pengajak). PDF: kolom tiap tabel kelompok sama lebar, judul kelompok menampilkan **foto pastor**, kolom **Homecell** (nama homecell + leader); Excel menambah kolom Homecell & Homecell leader.
- Pertemuan terpilih menampilkan jam, cabang, lokasi, jam self check-in, kapasitas, dan tombol buka-tutup **Aturan ibadah ini** (reservasi sampai kapan, self check-in, scan petugas, tamu, penjemputan anak, batal otomatis, membatalkan, wewenang admin — jam dari server).
- Kotak **Berwenang scan check-in**: petugas pelayanan aktif dengan izin scan (tetap / khusus tanggal ini); kosong → peringatan kuning + tombol ke detail ibadah.
- Tombol berketerangan: **Check-in** (scan QR / kode / cari nama; tamu baru juga di sini), **Tambah Kehadiran** (jemaat yang sudah punya data; hari ini = langsung hadir), **Pickup Anak** & **Checkout via Kode** (hanya tampil untuk ibadah anak / wajib checkout, atau saat melihat semua ibadah).
- Ringkasan bisa diklik untuk menyaring: Semua, Reservasi (belum datang), Hadir, Batal, Tamu hadir (+ New Comers / Visitor). Filter tambahan: status & jemaat/tamu. Status kini berbahasa Indonesia (Reservasi / Hadir / Batal) dan baris hadir menampilkan caranya (Self check-in, Scan petugas, Scan terlambat, Tanpa reservasi, Absen Portal).
- **Export PDF Laporan Ibadah** kini memuat **Visualisasi Daftar & Absen** (gabungan semua pertemuan di periode & filter): kapan jemaat reservasi (H-30 s/d hari H, reservasi vs batal per Jemaat / New Comer / Visitor; jumlah datang tanpa reservasi & batal otomatis), absensi per 15 menit relatif terhadap jam mulai (720 menit sebelum s/d 60 menit setelah selesai), proporsi cara absen, komposisi yang hadir, dan ketepatan waktu.
- **Pembatalan oleh orang lain (2026-12)**: reservasi yang dibatalkan anggota keluarga / pengajak → pemilik tiket mendapat notifikasi "Reservasi dibatalkan: … dibatalkan oleh <nama>". Admin membatalkan atau menekan Hapus pada reservasi aktif di Portal → reservasi menjadi **Dibatalkan Admin** (tetap tercatat di Riwayat & laporan, tidak hilang) dan pemilik diberi tahu. Reservasi yang sudah batal bila dihapus → hilang permanen. Batal sendiri & batal otomatis karena tidak hadir tidak dikirimi notifikasi.
