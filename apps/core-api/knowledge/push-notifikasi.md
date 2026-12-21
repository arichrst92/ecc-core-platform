---
id: push-notifikasi
title: Push notifikasi — notifikasi di HP walau Els App tertutup (Els App 2.5.2 & Portal)
tags: push notifikasi, notifikasi hp, notifikasi tidak muncul, izin notifikasi, nyalakan notifikasi, matikan notifikasi, kategori notifikasi, pengaturan notifikasi, lonceng, banner, broadcast push, push notifikasi portal, kirim push, announcement push, layar kunci, gambar notifikasi
summary: Mulai Els App 2.5.2 notifikasi lonceng juga dikirim sebagai push ke HP. Jemaat mengatur di Profil → Pengaturan → Notifikasi; admin mengatur per jenis di Saluran notifikasi dan mengirim push dari Portal → Broadcast → Push Notifikasi.
---

# Push notifikasi

- Hanya **Els App 2.5.2 ke atas** (Android & iPhone). App lama tetap memakai lonceng di app + WhatsApp seperti sebelumnya — minta jemaat memperbarui Els App.
- **Menyalakan:** setelah login muncul ajakan "Jangan lewatkan kabar penting" → *Nyalakan notifikasi* → izinkan di dialog HP. *Nanti saja* → ditawarkan lagi 14 hari kemudian. Bisa juga dari **Profil → Pengaturan → Notifikasi**.
- **Kategori** (Profil → Pengaturan → Notifikasi, berlaku di semua HP jemaat): Pengingat, Ibadah & event, Keluarga, Group & homecell, Pelayanan, Rohani, CKids, Pengumuman & lainnya. Di Android kategori juga muncul di pengaturan notifikasi HP.
- **Notifikasi tidak muncul?** Cek: (1) Els App versi 2.5.2+, (2) izin notifikasi HP untuk Els App menyala (Pengaturan → Notifikasi menampilkan kartu kuning bila mati, dengan tombol *Buka pengaturan HP*), (3) kategori terkait tidak dimatikan, (4) sudah login di HP itu (logout melepas HP dari akun), (5) mode hemat baterai / Jangan Ganggu di HP. Notifikasi tetap tercatat di lonceng app.
- **Ketuk push** → app membuka layar terkait (tiket, event, kabar, konseling, dll.) dan menandainya sudah dibaca. Belum login → setelah login. Data sudah tidak ada → daftar lonceng.
- **Saat app sedang dibuka**, push tampil sebagai banner kecil di atas layar (bukan notifikasi sistem).
- **Layar kunci:** kabar jemaat, konseling, catatan keuangan, prayer request, dan tamu follow-up dibuat umum ("Ada kabar jemaat untuk Anda…"); rinciannya hanya di dalam app. Tidak ada gambar untuk jenis itu maupun CKids.
- **Pengingat ibadah & event H-1** dikirim sebagai push secara bawaan (walau tidak tampil di lonceng). Kode jemput CKids tidak ditampilkan di layar kunci — lihat di app. Push yang tidak sampai dalam 12 jam (pengingat) / 3 hari (lainnya) karena HP mati tidak dikirim lagi.
- **Gambar:** event, announcement, news, group, dan foto profil peminta hubungan keluarga. Android langsung; iPhone mulai build 2.5.2 dengan ekstensi notifikasi.
- **Angka di ikon app:** jumlah notifikasi lonceng + pesan chat yang belum dibaca. iPhone: ikut berubah walau app tertutup, dan ikut turun bila dibaca di HP lain / Portal. Android: tergantung launcher HP (sebagian hanya titik); angkanya diperbarui saat app dibuka.
- **Pemberitahuan kejadian (audit 2.5.2, lonceng + push):** *Ibadah ditiadakan* (reservasi tanggal itu ikut batal — ke pemilik reservasi, pengajak tamu & orang tua/wali anak), *jadwal / lokasi event berubah* (peserta aktif, event belum lewat), *pemberian / pembayaran tambahan diterima atau dibatalkan panitia* (event sukarela & berbayar), *acara online segera dimulai* (saat link Gabung dibuka; bila kehadiran dicatat → "lakukan self check-in, lalu Gabung").
- **Pengingat baru (kategori Pengingat):** *Besok Anda melayani* (pelayan yang ditugaskan di ibadah / event besok, mulai 17.00 waktu cabang), *Besok pertemuan homecell* (anggota & pemimpin, mulai 17.00 waktu cabang), *Pengingat konseling* (jemaat & konselor ±24 jam sebelum jadwal; isi umum di layar kunci). Semua bisa dimatikan admin per jenis di Saluran notifikasi, dan oleh jemaat lewat kategori di HP.
- **Satu HP satu akun:** bila HP dipakai login akun lain, push pindah ke akun yang login sekarang.

## Portal
- **WhatsApp Config → Saluran notifikasi:** kolom **Push** per jenis (bawaan mengikuti In-app). Jenis bergembok = isi umum di layar kunci. Terlihat jumlah HP aktif.
- **Broadcast → Push Notifikasi** (Role Access menu *Push Notifikasi*): judul (≤60), isi (≤180, teks biasa — push tidak bisa berformat; untuk isi panjang berformat pakai Announcement + "Kirim juga sebagai push"), tujuan saat diketuk (Beranda / Announcement / Ibadah / Event / News / Tautan), gambar (otomatis / unggah / tanpa), **penerima sama persis dengan Announcement** (Semua pemakai Els App / Saring cabang · area · homecell · jemaat, gabung OR / AND; tamu tidak bisa menerima push), kirim sekarang atau jadwalkan, *Kirim tes ke HP saya*. Riwayat: HP terkirim & dibuka. Penerima juga mendapat notifikasi di lonceng (app lama ikut melihatnya). Push yang sudah terkirim tidak bisa ditarik.
- **Event baru dipublish:** di form event (Publish event sekarang) ada centang **Kirim push notifikasi ke jemaat** — push "Event baru: …" ke jemaat yang bisa melihat event (cabang event / semua cabang sinode / anggota pelayanan bila event khusus pelayanan); hanya saat event pertama kali dipublish. Riwayat di Push Notifikasi ("event dipublish").
- **Renungan / News:** di form (Status terbit = Terbitkan sekarang / otomatis) ada centang **Kirim push notifikasi saat terbit** → push "Renungan: …" / "News: …" ke cabang konten (global = semua cabang). Terbit otomatis tengah malam → push mulai 06.00 waktu cabang. Riwayat di Push Notifikasi (sumber "renungan / news terbit").
- **Announcement:** centang kanal **Kirim juga sebagai push**; riwayatnya ikut tampil di Push Notifikasi.
- Hanya admin pusat yang diberi Role Access menu Push Notifikasi (pengiriman bisa ke semua cabang).
- Push dikirim kapan pun (tanpa jam tenang). WhatsApp tetap dikirim seperti biasa.
- **Bahasa push (Els App 2.5.2)**: push & daftar notifikasi mengikuti bahasa app di HP (Profil → Bahasa). English → judul & isi bawaan diterjemahkan (nama, judul event, catatan admin tetap seperti aslinya); isi chat, announcement dan push dari Portal tampil persis seperti yang ditulis pengirim. Ganti bahasa → HP didaftarkan ulang otomatis. App versi lama selalu bahasa Indonesia.
