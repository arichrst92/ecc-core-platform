---
id: homecell-zona
title: Homecell & Zona — PIC, Asisten, Pastor Zona, Bergabung, Pertemuan, Absen, Potensial Member & Materi
tags: leaderboard, peringkat homecell, top 10 homecell, top 10 zona, homecell, cellgroup, zona, area, zone leader, pic homecell, pemimpin, asisten, pastor zona, bergabung homecell, permintaan bergabung, mode tamu, jadwal pertemuan, absen, kehadiran homecell, scan homecell, tamu homecell, keluarkan anggota, alasan keluar, potensial member, radius, laporan homecell, materi homecell, homecell material
summary: Struktur zona → homecell, peran PIC/asisten/pastor zona dan batas haknya, alur bergabung (termasuk dari mode tamu), jadwal & absen pertemuan, keluarkan anggota, potensial member, laporan, dan materi homecell.
---

# Homecell & Zona

## Tempat
- Portal: **Community → Zona** (`/dashboard/homecell-area`), **Homecell** (`/dashboard/homecell`), **Homecell Material** (`/dashboard/homecell-material`), **Map View** (`/dashboard/map`).
- App: Akses Cepat → **Homecell** dan **Zona**; kartu Homecell Anda di Beranda.

## Leaderboard homecell & zona (2026-12)
- Portal: tombol **Leaderboard Homecell** (menu Homecell) / **Leaderboard Zona** (menu Zona) → `/dashboard/leaderboard-homecell`. Saring cabang, **kategori homecell** (Single / Couple / Anak), dan periode (1 / **3** / 6 / 12 bulan).
- **Top 10** dengan nilai **0–100**: kehadiran homecell 25% (dari pertemuan yang absennya tercatat) · kehadiran ibadah 20% (1× per minggu per anggota = penuh) · kehadiran event 10% (% anggota yang hadir ≥ 1 event) · anggota aktif Els App 15% · **spiritual journey** 10% (separuh: % anggota yang sudah punya tahap; separuh: anggota yang naik tahap dalam periode) · jumlah & pertumbuhan anggota 10% · **tamu / jiwa baru** 10% (tamu unik yang dibawa anggota ke **homecell, ibadah, atau event**). Zona dibandingkan **per homecell** supaya zona besar tidak otomatis menang.
- Juara 1–3 tampil sebagai podium (emas / perak / perunggu); tiap baris menampilkan leader, pastor (foto), dan batang nilai per komponen. Nama homecell/zona, zona, leader, dan pastor bisa diklik.
- **Export PDF** (bagikan) & Excel. Akses: Role Access Homecell atau Zona (baca).

## Struktur & peran
- **Zona** (dulu "Area") per cabang. **PIC zona = Zone Leader** (dari Pelayanan Penggembalaan). **Pastor zona** boleh kosong atau lebih dari satu.
- **Homecell** di bawah zona; **PIC homecell = pemimpin**. Kategori Single / Couple / **Anak** / Umum + rentang usia (kategori Anak sejak 2026-11; diatur admin di Portal atau pemimpin homecell di app → Edit homecell; app ≤ 2.5.0 menampilkan homecell Anak sebagai "Umum" dan belum punya filter Anak — update ke 2.5.1), jadwal (hari & jam), lokasi (link Google Maps).
- **Nama homecell hanya bisa diubah admin di Portal** (Homecell → Edit). Pemimpin homecell di app (Edit homecell) bisa mengubah deskripsi, alamat, lokasi, kategori & usia, tetapi tidak nama; app 2.5.1 yang mencoba mengganti nama mendapat pesan untuk mengembalikan nama.
- **Approval homecell & zona di Portal (2026-12):** buat / ubah / hapus homecell dan zona di Portal oleh admin tanpa akses approval menjadi pengajuan dan baru diterapkan setelah disetujui di Community → **Approval Homecell & Zona**. Approver diatur di Role Access ("cabang sendiri" = cabang jemaat approver, "semua cabang"); perubahan approver langsung tersimpan, pengajuan sendiri disetujui approver lain. Perubahan dari Els App (pemimpin homecell / PIC zona) dan anggota / jadwal tidak lewat approval.
- PIC zona/homecell harus jemaat di Pelayanan Penggembalaan. Bila ia keluar dari pelayanan, PIC **tidak** otomatis kosong — admin menunjuk ulang.
- Pelayanan & role penggembalaan diatur di Portal → **Pelayanan → Pengaturan penggembalaan** (pelayanan, role PIC zona, role PIC homecell, role pastor). Sistem mengenalinya dari pilihan ini, jadi pelayanan "Penggembalaan" dan role-nya **boleh di-rename**. Dropdown PIC kosong / "PIC harus punya pelayanan …" padahal orangnya benar → cek pengaturan ini.
- **Pastor zona** punya hak yang sama dengan PIC zona di setiap homecell dalam zonanya (kelola jadwal, anggota, laporan, potensial member) — kecuali memproses permintaan bergabung, yang hanya oleh PIC homecell.
- **Asisten homecell** (sejak 2.4.8): ditunjuk PIC (atau PIC/pastor zona) lewat titik tiga di anggota → *Jadikan asisten*; jumlah tidak dibatasi.
  - Asisten **boleh**: buat & ubah jadwal, absen (scan/manual), catat tamu, pengumuman, voting, lampiran.
  - Asisten **tidak boleh**: tambah/keluarkan anggota, hapus jadwal, ubah info homecell, laporan, atau memproses permintaan bergabung.
  - Keluar dari homecell otomatis melepas status asisten.

## Bergabung ke homecell
- Jemaat: Homecell → **Cari homecell terdekat** (izinkan lokasi) atau cari nama/area → detail → **Minta bergabung** (pesan opsional) → tunggu persetujuan.
- **Mode tamu** (tanpa akun): Lanjut sebagai Tamu → Cari homecell → Minta Bergabung → isi nama, WhatsApp, tujuan (belum tahu / ingin bergabung / sekadar berkunjung). Permintaan tampil di bagian *Dari mode tamu*; pemimpin menghubungi lewat WhatsApp.
- **PIC homecell** (di app): banner permintaan → lihat profil, pesan, tujuan → **Terima / Tolak**. Admin dengan Role Access menu **Homecell** (tulis) memproses lewat **Portal** — status Fulltimer saja tidak cukup (sejak 2026-11). PIC zona, pastor zona, dan asisten **tidak** memproses permintaan bergabung di app ("Hanya pemimpin homecell ini yang dapat memproses permintaan bergabung.").
- "Jemaat sudah jadi member homecell ini" → sudah anggota.

## Pertemuan & absen
- **Buat Jadwal** pertemuan; ubah lewat ikon pensil (tanggal, jam, lokasi, catatan) — **juga setelah absen tercatat**, tanpa notifikasi ke anggota; kehadiran yang sudah tercatat tetap.
- Saat bertemu: **Scan kehadiran** (QR kartu jemaat) atau manual. Anggota mendapat notifikasi "kehadiran tercatat".
- Catat **tamu** yang hadir (kategori New Comer / Visitor).
- **Absen hanya saat pertemuan dimulai atau setelahnya** (berlaku sejak 21 Nov 2026 untuk semua versi app): tanggal + jam mulai jadwal, zona waktu cabang; jadwal tanpa jam mulai → terbuka sejak 00.00 hari itu. Berlaku untuk scan QR, input kode manual, Absen Checklist, dan tandai tamu hadir. Tidak bisa lagi mengisi absen sebelum pertemuan / untuk jadwal besok. Menghapus absen yang salah tetap bisa kapan saja.
  - Server menolak dengan pesan *"Absensi dibuka saat pertemuan dimulai (…). Silakan absen saat atau setelah pertemuan dimulai."* (kode ABSEN_BELUM_DIBUKA).
  - **App ≤ 2.5.0**: pesan tampil di Absen Checklist & tandai tamu; di **layar scanner/input manual pesannya tidak terlihat** (scan seolah tidak bereaksi) → tutup scanner, cek jam mulai jadwal, atau coba Absen Checklist untuk melihat alasannya.
  - **App 2.5.1**: tombol Scan & Absen Checklist disembunyikan sampai jam mulai (muncul otomatis), diganti keterangan "Absensi dibuka saat pertemuan dimulai (…)"; pesan error juga tampil di dalam layar scanner.
  - Jam mulai salah di jadwal? PIC/asisten ubah jadwal (ikon pensil) — absen langsung mengikuti jam baru.

- **Ajakan ECC Worship (2.5.1)**: PIC & asisten melihat "Homecell tidak punya pemain musik? Coba ECC Worship karaoke" di detail homecell → membuka menu ECC Worship (versi karaoke).
- Tombol kelola di app 2.5.1 mengikuti izin dari server (`isHomecellAdmin`), bukan status Fulltimer.

## Keluarkan anggota
- Titik tiga → **Keluarkan dari homecell** → pilih alasan (salah invite, sudah tidak aktif, pindah homecell, pindah kota, atau alasan lain). Anggota pindah ke daftar nonaktif (tanpa notifikasi); alasan tersimpan di riwayat (Portal). Bisa ditambahkan kembali kapan saja.
- Hanya PIC homecell, PIC/pastor zona, atau admin yang bisa mengeluarkan.

## Potensial member
- Detail homecell → **Potensial member**: jemaat aktif yang **belum ikut homecell mana pun** dan rumahnya (perkiraan dari alamat) dalam radius (0,5–50 km, default 3 km). Untuk PIC, PIC zona, pastor zona.
- No HP & usia mengikuti privasi tiap jemaat; alamat tidak ditampilkan.
- Di Portal: Map View → pin homecell → **Cari Potensial Member** / **Cek Lokasi Member** (butuh akses menu Jemaat; maks 300 orang terdekat).
- Alamat yang tidak dikenali tidak muncul di peta — perbaiki alamat jemaat (Map View → Lihat daftar).

## Zona di app
- Semua jemaat melihat zona homecell-nya (Zone leader, Pastor, daftar homecell). PIC & pastor melihat semua zona yang dilayani dengan badge rata-rata kehadiran; PIC zona bisa **Ubah info zona** ("Hanya PIC zona ini yang dapat mengubahnya."); PIC & pastor bisa membuka **Laporan zona**.
- 2.4.9: Beranda pemimpin menampilkan carousel homecell yang dipimpin + zona (ringkasan anggota, bertemu 7 hari, perlu perhatian).

## Materi homecell (2.5.0)
- Admin unggah file materi di Portal → **Homecell Material**: judul, keterangan, file, **berlaku mulai/sampai**, cabang tujuan, **Publish**, dan opsi **beri tahu pemimpin** (notifikasi HOMECELL_MATERIAL).
- Yang melihat di app: **Pastor zona, Zone Leader, PIC & Asisten homecell** di cabang tujuan, selama materi dipublish dan masih berlaku.
- Di app 2.5.0: kartu homecell di Beranda punya baris **"Materi minggu ini"** (jumlah file, judul, penanda baru); kartu zona punya baris **"Materi homecell"** menuju daftar semua materi (bagian *Minggu ini* & *Sebelumnya*, penanda Baru/sudah dibuka). File (PDF/PowerPoint/Word) dibuka di browser bawaan lalu bisa disimpan/dibagikan. Ketuk notifikasi materi baru → layar Materi homecell. Unduhan tercatat.
- App 2.4.9 tetap menerima notifikasi materi, tetapi belum punya layar materinya.
- Role Access menu **Homecell Material** perlu diatur untuk admin yang mengunggah.
- Materi tidak muncul → cek isPublished, tanggal berlaku, cabang tujuan, dan apakah orangnya memang pemimpin/asisten. Fitur ini butuh app 2.5.0.

## Lokasi homecell (titik peta)
- Titik diambil dari **Lokasi (link Google Maps)** saat disimpan (Portal → Homecell → Edit, atau PIC di app). Dipakai Map View & "Homecell terdekat".
- Portal → Homecell menampilkan kolom **Lokasi**, banner jumlah yang bermasalah, filter **Lokasi**, dan kotak penjelasan di detail homecell.
- Masalah yang dikenali: **Titik di laut (bawaan Google)** — link terbaca pusat peta bawaan; **Tanda minus hilang** — koordinat tanpa minus (mis. 6.89 untuk Bandung) sehingga pin di laut utara; **Jauh dari cabang** (>150 km) — link salah atau zona/cabang salah; **Link tidak terbaca**; **Belum ada lokasi**.
- Sejak 2026-11 saat menyimpan: titik bawaan Google ditolak dengan pesan jelas, dan tanda minus yang hilang dibetulkan otomatis.
- Perbaikan: ganti link dengan link *Bagikan* dari titik lokasi pertemuan, atau tempel koordinat (mis. -6.2088, 106.8456).

## Laporan & Portal
- Portal Zona: saring cabang/pastor/periode, Export PDF/CSV. Detail homecell: anggota (aktif/nonaktif + alasan), jadwal, kehadiran.
- Anggota keluar = toggle nonaktif (bukan hapus) agar riwayat tetap.

## Kasus umum
- **"Menu Kelola tidak muncul"** → orangnya bukan PIC/asisten/pastor zona homecell itu.
- **"Asisten tidak bisa keluarkan anggota"** → memang tidak diizinkan; PIC yang melakukan.
- **"Permintaan bergabung tidak bisa diproses"** → hanya PIC homecell itu (app) atau pemegang Role Access Homecell tulis (Portal); cek bagian *Dari mode tamu* untuk permintaan dari tamu.

## Diagnosis (untuk Elsa)
`homecell_area` (+ `homecell_area_pastor`) → `homecell` (picJemaat, area) → `homecell_member` (isActive, peran asisten) → `homecell_schedule` → `homecell_attendance` → `homecell_join_request` / `homecell_guest_request` / `homecell_tamu` → `homecell_material`.

## Hak admin homecell (2026-11)
- Tidak ada lagi jalan pintas **Fulltimer**. Mengelola homecell mana pun (jadwal, absen, tamu, hapus jadwal, laporan zona, ubah zona) hanya untuk **PIC / PIC zona / pastor zona / asisten** homecell itu, atau pemegang **Role Access menu Homecell** (tulis; baca untuk materi & laporan).
- App lama (≤ 2.5.0) masih menampilkan tombol kelola untuk Fulltimer; server menolak dengan pesan "Hanya pemimpin homecell ini…". Solusi: beri Role Access Homecell atau jadikan PIC/asisten.
- **Homecell & zona keluarga (app 2.5.1, 2026-11)**: di halaman **Homecell** dan **Zona** ada tab per anggota keluarga ("Saya" lalu pasangan, anak, orang tua, tanggungan — **tamu tidak ikut**). Tab anggota menampilkan homecell yang ia ikuti/pimpin (beserta permintaan bergabung yang menunggu) atau zonanya — hanya lihat. Keluarga = daftar di menu Keluarga. Tab tidak muncul bila belum ada anggota keluarga. App 2.5.0 belum punya tab ini.
- **Carikan homecell untuk anggota keluarga (app 2.5.1)**: bila anggota keluarga di tab itu belum ikut homecell, tampil **"Carikan homecell untuk {nama}"** — tombol **Cari homecell terdekat untuk {nama}** (lokasi HP), pencarian + filter kategori (Semua/Single/Couple/Anak) dan daftar homecell di cabang yang dipilih. **Minta bergabung** dari sini (popup terdekat atau halaman detail) mengajukan **anggota keluarga itu**, bukan diri sendiri; pesannya diawali "[Diajukan oleh {nama pengaju} ({relasi})]" dan notifikasi ke pemimpin menyebut pengajunya. Aturan sama: satu homecell aktif & satu permintaan menunggu per orang. Permintaan yang menunggu bisa dibatalkan dari tab itu. Disetujui/ditolak seperti biasa oleh pemimpin homecell.
- **Peringatan lokasi (app 2.5.1, 2026-12)**: di Detail Homecell (PIC, asisten, PIC/pastor zona) tampil kotak kuning **Lokasi homecell perlu diperbaiki** bila link Google Maps kosong, tidak terbaca, titik di laut (bawaan Google), tanda minus hilang, atau jauh dari cabang — homecell tersebut tidak tampil benar di **Cari homecell terdekat** / peta. PIC/zona → tombol **Perbaiki lokasi** (layar Ubah homecell); asisten diminta menghubungi PIC.
- **Anggota belum pakai Els App (2026-12)**: daftar anggota di Detail Homecell (app 2.5.1 & Portal) memberi label **Belum pakai Els App** untuk anggota yang belum menyelesaikan pendaftaran di app, plus jumlahnya di kartu ringkasan app.
- **Lihat homecell di ECC (Els App 2.5.1)**: jemaat yang sudah tergabung (anggota atau pemimpin) melihat tombol **"Lihat homecell di ECC"** di halaman Homecell. Isinya daftar homecell di cabang aktif, diurutkan dari yang terdekat (bila izin lokasi diberikan), bisa dicari & difilter kategori. Hanya untuk melihat — tidak bisa bergabung ke homecell kedua; untuk pindah homecell, hubungi pemimpin homecell (ia mengeluarkan dengan alasan "pindah homecell"), lalu ajukan bergabung ke homecell baru.
