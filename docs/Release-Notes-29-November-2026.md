# Release Notes — 29 November 2026

Portal ECC, server Els App, dan Els App web. **Tidak perlu update aplikasi di HP**, kecuali perbaikan crash Bisnis Saya (lihat bagian 8).

---

## 1. Tamu anak bisa ikut ibadah anak (CKids)

- Jemaat sekarang bisa mereservasikan **tamu anak** yang ia undang (dari *Tamu Saya*) di ibadah anak.
- Tamu yang tanggal lahirnya tidak tercatat dianggap anak. Kalau tanggal lahirnya tercatat dan usianya di atas 13 tahun, reservasi tetap ditolak.
- Jemaat yang mengundang menjadi **wali sementara**:
  - bisa self check-in tamu anak itu (kalau ibadahnya mengizinkan self check-in anak);
  - menerima notifikasi **kode jemput** saat check-in dan notifikasi saat anak dijemput.
- Berlaku di app 2.5.0 dan 2.5.1 tanpa update.

## 2. Laporan Ibadah

- **Tren mingguan** sekarang diberi label tanggal **hari Minggu**, bukan Senin. Ibadah Sabtu dan Minggu di akhir pekan yang sama tetap digabung.
- **Tim pelayanan:**
  - jumlah tim, pelayan, dan tugas;
  - persentase pelayan yang tercatat hadir;
  - tabel per pelayanan, termasuk tanda "pertemuan tanpa petugas";
  - kolom *Petugas* di Ringkasan per Ibadah.
- **Pelayan per ibadah per minggu:** tabel ibadah × minggu di Portal, PDF, dan Excel, ditambah kolom *Pelayan* di tabel per pertemuan.
- **Pembanding tahun lalu** untuk periode yang sama, di samping pembanding periode sebelumnya.
- **Perbandingan cabang** kalau laporan tidak difilter satu cabang: total hadir, perubahan, jangkauan, tamu, rata-rata, dan okupansi.
- **Retensi jemaat:**
  - jumlah jemaat yang dulu rutin lalu 4 minggu terakhir tidak hadir;
  - jemaat yang pertama kali hadir di periode itu.
- **Perjalanan tamu:** datang lagi → dihubungi/masuk homecell → jadi jemaat → aktif di Els App.
- **Perbaikan:** ibadah hari ini yang belum dimulai tidak lagi dihitung sebagai "pertemuan tanpa kehadiran".

## 3. Laporan Event

- **% hadir sekarang lebih akurat.** Event yang tidak mencatat kehadiran dan event yang belum dimulai tidak lagi ikut menurunkan persentase.
- **Pembanding periode sebelumnya:** jumlah event, terdaftar, hadir, tamu, dan pemasukan.
- **Keuangan:** pembayaran peserta, donasi tambahan, dan yang masih menunggu verifikasi.
- **Kehadiran & kuota:**
  - % kuota terisi;
  - **tidak datang**: masih terdaftar tapi tidak hadir, ditambah yang dibatalkan otomatis;
  - jumlah pelayan per event.
- **Perjalanan tamu event**, **sorotan** (event terbaik dan yang paling banyak tidak datang), dan kolom baru di tabel per event.
- **PDF baru** berformat ringkasan eksekutif, dengan isi lama tetap ada.

## 4. Halaman Jemaat — Butuh Followup

- Ada **filter dan kolom baru "Butuh Followup"** untuk jemaat yang sebelumnya rutin hadir ibadah lalu tidak terlihat lagi:
  - **Mulai jarang** (kuning): 4–7 minggu tidak hadir.
  - **Lama tidak hadir** (merah): 8–26 minggu tidak hadir.
- Isi kolom:
  - kapan terakhir hadir;
  - berapa kali hadir sebelumnya;
  - tanda **homecell** / **app** kalau orangnya masih aktif di sana (kemungkinan hanya pindah jam/cabang atau lupa check-in).
- Ikut di **export Excel** (6 kolom baru) dan **PDF**.

## 5. Detail Cabang — perbaikan

- **Tabel Partisipasi Event:**
  - kolom *Total* tidak lagi ikut menghitung yang batal;
  - kolom *Bayar* yang selalu 0 diganti *% hadir* dan *Batal*;
  - event sinode/umum hanya tampil kalau diikuti jemaat cabang itu.
- **"Aktif di App"** sekarang dihitung dari pemakaian Els App yang sebenarnya, bukan dari login terakhir. Angkanya jadi lebih akurat.
- **% hadir homecell** hanya dihitung dari pertemuan yang sudah diabsen, dengan keterangan "N belum diabsen".
- **Grafik tren** untuk periode panjang (lebih dari 2 bulan) otomatis diringkas per minggu supaya mudah dibaca.
- **Tanggal periode** tidak lagi bisa bergeser sehari.
- **Label lebih jelas:** "Hadir / Reservasi (belum hadir) / Batal", dan "zona" menggantikan "area".

## 6. Tampilan Portal

- **Laporan Ibadah, Laporan Event, dan Detail Cabang** sekarang dibagi ke dalam **tab** bergaya persona ECC. Tab terakhir yang dibuka diingat.
  - **Laporan Ibadah:** Ringkasan · Kehadiran · Per Ibadah · Retensi Jemaat · Tamu · Pelayanan · CKids · Ulasan.
  - **Laporan Event:** Ringkasan · Per Event · Kehadiran · Keuangan · Tamu · Ulasan.
  - **Detail Cabang:** Ringkasan · Jemaat · Ibadah · Event · Homecell · Visit · CKids · Rekening.
- Filter periode dan tombol Export tetap di atas. Isi PDF/Excel tetap lengkap.

## 7. Export PDF ukuran 16:9

- PDF **Laporan Ibadah, Laporan Event, Laporan Cabang, dan Daftar Jemaat** sekarang berukuran slide **16:9 (seperti PowerPoint)**, tidak lagi kertas berdiri.
- Daftar nama "Jemaat Mulai Jarang Hadir" **tidak lagi dicetak di PDF** supaya tidak terlalu panjang. Daftarnya ada di Portal → Jemaat → filter *Butuh followup*, dan di Excel.

## 8. Els App — perbaikan crash Bisnis Saya

- Sebelumnya app bisa crash dengan tulisan *"Something went wrong — Cannot read property 'text' of null"* saat selesai mengisi username sosial media di **Profil → Bisnis Saya**. Ini sudah diperbaiki.
- **Els App web:** langsung berlaku setelah web di-deploy ulang.
- **iOS & Android:** perbaikan ikut di versi app berikutnya. Sementara itu, pengguna app versi lama yang perlu mengisi sosial media bisnis bisa memakai Els App web.
- Pemeriksaan otomatis untuk jenis bug ini sudah ditambahkan ke proses audit sebelum rilis. Tidak ditemukan halaman lain dengan masalah yang sama.

---

Tidak ada perubahan database (migrasi). Panduan Elsa dan User Guide Portal sudah diperbarui.
