/**
 * Isi User Guide (dipakai halaman Portal & unduhan Developer Tools → Download).
 * Dipindah dari halaman supaya bisa diekspor ke Markdown / PDF.
 */
import {
  BookOpenCheck,
  ChevronRight,
  ChevronDown,
  Search,
  Building2,
  Church,
  Calendar,
  Layers,
  HandHeart,
  Ticket,
  Users,
  Shield,
  Heart,
  MapPin,
  Home as HomeIcon,
  Megaphone,
  Handshake,
  Store,
  Newspaper,
  BookOpen,
  FileText,
  Smartphone,
  Key,
  Activity,
  Wrench,
  Gauge,
  HelpCircle,
  Sparkles,
  Lightbulb,
  AlertCircle,
} from 'lucide-react';

export interface Section {
  id: string;
  title: string;
  icon: typeof BookOpenCheck;
  summary: string;
  /** Bagian-bagian dalam section. Bisa step-by-step, bullet, atau description. */
  content: ContentBlock[];
}

export type ContentBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'steps'; title?: string; items: string[] }
  | { kind: 'bullet'; title?: string; items: string[] }
  | { kind: 'tip'; text: string }
  | { kind: 'warning'; text: string }
  | { kind: 'menu-card'; href: string; label: string; description: string };

// ===========================================================================
// CONTENT — comprehensive guide
// ===========================================================================
export const SECTIONS: Section[] = [
  {
    id: 'getting-started',
    title: 'Memulai',
    icon: Sparkles,
    summary: 'Login pertama kali, navigasi dasar, dan struktur portal.',
    content: [
      {
        kind: 'paragraph',
        text: 'ECC Portal adalah pusat administrasi data gereja untuk tim fulltimer. Semua data master jemaat, ibadah, pelayanan, event, dan konten broadcast dikelola dari sini. Mobile app ECC pakai data yang dikelola di portal ini.',
      },
      {
        kind: 'steps',
        title: 'Login pertama kali',
        items: [
          'Buka portal di browser (Chrome/Safari/Firefox terbaru direkomendasikan).',
          'Pilih tab WhatsApp atau Email.',
          'WhatsApp: masukkan nomor HP (0812… atau +65 9123…) → Kirim kode. Email: masukkan email yang tercatat di profil jemaat Anda → Kirim kode.',
          'Masukkan kode 6 digit dan klik Masuk. Kode email berlaku 10 menit — bila tidak ada di Inbox, cek folder Spam / Promosi.',
          'Selesai. Sesi tetap aktif saat browser dibuka lagi (token diperbarui otomatis).',
        ],
      },
      {
        kind: 'tip',
        text: 'WhatsApp sedang gangguan? Server otomatis mengirim kode ke email Anda (bila terdaftar) dan halaman login memberi tahu. Bila kode tidak bisa terkirim sama sekali, muncul tombol "Masuk dengan email". Jalan terakhir: minta "Kode masuk sementara" ke admin cabang (Portal → detail jemaat) — ketik di kolom kode yang sama. Login yang sama berlaku untuk CKids (ckids.eccchurch.global).',
      },
      {
        kind: 'bullet',
        title: 'Struktur navigasi (dock bawah)',
        items: [
          'Dashboard (Elsa) — AI chat untuk tanya data ECC (jemaat, ibadah, event, homecell, tamu, doa, ulasan, dll)',
          'Map View — peta cabang, Zona, homecell, dan sebaran jemaat',
          'User Guide — panduan ini',
          'Gereja — Gereja, Cabang Gereja',
          'Service — Ibadah, Kategori Ibadah, Pelayanan, Permintaan Volunteer, Kehadiran, Laporan Ibadah',
          'People — Jemaat, Role Jemaat, Relasi Jemaat, Kritik & Saran, Tamu, Prayer Request, Bible 365',
          'Community — Zona, Homecell, Group',
          'Movement — Event, Laporan Event, Visit, Spiritual Journey, Local Market',
          'Broadcast — News, Renungan, ECC Worship',
          'CKids — Katalog Hadiah, Gift Stall',
          'Website — Konten Website',
          'Compliance — SOP Compliance, Catatan Pemrosesan & Risiko, Kirim Backup Bulanan',
          'App Settings — Legal Docs, App Versions, Maintenance Mode, Onboarding Config',
          'Developer Tools — API Keys, Audit Log, Role Access, Maintenance, Server Health, Analitik App, Credential, Diagnostics, Shiftsoft Sync, Technical Documentation, Team IT Minister, Message Provider, Ticketing Tools',
          'Profil & Keamanan (bawah) — edit data sendiri',
        ],
      },
      {
        kind: 'tip',
        text: 'Navigasi ada di dock bawah: klik ikon grup untuk membuka menunya. Badge merah di ikon grup & menu = jumlah request yang menunggu tindakan (Spiritual Journey, Tamu tanpa petugas follow-up, Prayer Request baru, Permintaan Volunteer, Kritik & Saran baru, kandidat akun ganda, bukti transfer event). Arahkan kursor ke ikon grup untuk rinciannya; klik angka di menu untuk langsung ke halaman yang perlu diproses. Diperbarui tiap 60 detik & setelah setiap aksi.',
      },
    ],
  },
  {
    id: 'elsa',
    title: 'Elsa (Els Agentic) — AI Chat',
    icon: Sparkles,
    summary: 'AI assistant untuk tanya data ECC via chat natural language.',
    content: [
      {
        kind: 'paragraph',
        text: 'Elsa (Els Agentic) adalah AI assistant di halaman Dashboard yang bisa jawab pertanyaan tentang data ECC secara natural language. Powered by Anthropic Claude + tool calling ke database ECC — jadi jawaban selalu berdasarkan data actual, bukan tebakan.',
      },
      {
        kind: 'paragraph',
        text: 'Elsa punya akses ke 65 entity database ECC via 5 dynamic tools (list_entities / describe_entity / query_entity / count_entity / groupby_entity) — bisa cover hampir semua modul portal.',
      },
      {
        kind: 'paragraph',
        text: 'Narasumber lapangan (November 2026): Elsa juga membaca PANDUAN RESMI tiap fitur — alur kerja, aturan, letak menu app & Portal, arti pesan error, dan troubleshooting (check-in & scan, ibadah, event & pembayaran, pelayanan & jadwal petugas, homecell & zona, group, CKids, akun & login, jemaat & keluarga, doa & notifikasi, Local Market, versi app). Untuk kasus nyata, Elsa mencocokkan panduan lalu memeriksa data (hanya baca: jadwal & jam ibadah, hak scan petugas, status reservasi/pendaftaran/pembayaran, otoritas koordinator, dll.) dan menjawab dengan format Penyebab → Solusi → Siapa yang bisa.',
      },
      {
        kind: 'bullet',
        title: 'Contoh pertanyaan lapangan',
        items: [
          '"Usher di Ibadah Raya 2 tidak bisa scan, kenapa?"',
          '"Jemaat Budi ditolak check-in, pesannya check-in reservasi sudah ditutup"',
          '"Koordinator Multimedia Bandung tidak bisa atur jadwal"',
          '"Peserta mau pindah sesi Natal, sudah bayar — bagaimana?"',
          '"Anak 14 tahun ditolak di meja CKids"',
          '"Materi homecell tidak muncul di HP PIC"',
        ],
      },
      {
        kind: 'bullet',
        title: '65 entity yang bisa di-query',
        items: [
          'Gereja: sinode, cabang (termasuk zona waktu & link Google Maps)',
          'People: jemaat (termasuk tamu & kategori tamu), role, jemaat_role, tipe_relasi, jemaat_relasi, jemaat_sertifikat, feedback (Kritik & Saran)',
          'Tamu: jemaat_tamu (Tamu saya), homecell_tamu, homecell_tamu_attendance, homecell_guest_request',
          'Service: kategori_ibadah, ibadah (urutan, rating on/off), pelayanan, pelayanan_role, jemaat_pelayanan, pelayanan_approver, pelayanan_pendaftaran, reservasi, service_review (ulasan)',
          'Doa: prayer_request (tanpa isi doa), prayer_petugas_role, prayer_petugas_pelayanan',
          'Community: homecell_area (zona), homecell_area_pastor (pastor zona), homecell, homecell_member, homecell_schedule, homecell_attendance, homecell_join_request, homecell_announcement, homecell_poll',
          'Group: group, group_member, group_join_request, group_announcement, group_poll',
          'Movement: event, event_participation, visit, local_business, spiritual_journey_step, spiritual_journey_request',
          'Broadcast: konten (news + renungan), worship_album, worship_song',
          'Peta: jemaat_geocode (hasil pemetaan alamat jemaat)',
          'CKids: hadiah_katalog, jemaat_point_balance, point_transaction, hadiah_redeem',
          'Pengaturan & sistem: onboarding_role_rule, notification, branch_change_request',
          'Petugas & jadwal: ibadah_pelayanan, ibadah_pelayanan_petugas, event_pelayanan, event_pelayanan_petugas, ibadah_occurrence_status (tanggal ditiadakan), pelayanan_tugas_kategori, pelayanan_tugas',
          'Pembayaran event & materi: event_donation (status bukti transfer), homecell_material',
        ],
      },
      {
        kind: 'tip',
        text: 'Data pribadi jemaat tidak bisa dibaca Elsa: catatan khotbah (Catatan saya), jurnal Bible 365, isi doa & kesaksian prayer request, dan nama pengirim ulasan anonim.',
      },
      {
        kind: 'bullet',
        title: 'Contoh pertanyaan Elsa (kompleks OK)',
        items: [
          '"Berapa jemaat aktif per cabang?" → groupby_entity dgn by cabangId',
          '"Cari jemaat bernama Ari + keluarganya" → query_entity jemaat + jemaat_relasi dgn include',
          '"Event bulan ini + jumlah peserta yang sudah BAYAR" → query_entity event + count peserta filter status=BAYAR',
          '"Homecell paling aktif kehadirannya bulan ini" → groupby_entity homecell_attendance',
          '"History redeem hadiah 7 hari terakhir" → query_entity hadiah_redeem + include hadiah + jemaat',
          '"Ministry Worship Team ada siapa saja + posisi role" → query_entity jemaat_pelayanan filter pelayananId',
          '"Point balance semua anak ECC Bandung urutkan tertinggi" → query_entity jemaat_point_balance filter cabang + orderBy balance desc',
          '"Group yang PIC-nya Sarah + berapa membernya" → query_entity group + include members',
          '"Berapa tamu New Comer bulan ini per cabang?" → groupby_entity jemaat filter isTamu + tamuKategori',
          '"Prayer request yang belum ditugaskan" → count/query prayer_request status BARU',
          '"Rata-rata rating Ibadah Raya 1 bulan ini" → query_entity service_review filter ibadahId + tanggal',
          '"Jemaat yang alamatnya belum dikenali di Map View" → query_entity jemaat_geocode status NOT_FOUND / TERLALU_UMUM',
        ],
      },
      {
        kind: 'bullet',
        title: 'Guardrails Elsa',
        items: [
          'Read-only — tidak bisa create/update/delete data. Semua tool cuma findMany/count/groupBy',
          'Max 50 records per query — untuk data besar Elsa harus filter atau paginate',
          'Field mask — sensitive data (password hash, JWT, refresh token) NEVER di-return',
          'Relation whitelist — hanya relations yang di-approve tiap entity yg bisa di-include (prevent leak via nested)',
          'Rate limit longgar (2000 request per 30 menit per user + IP)',
          'Semua chat + tool call ter-log di audit trail (bisa cek di /dashboard/audit-log filter resource=elsa_chat)',
        ],
      },
      {
        kind: 'steps',
        title: 'Cara pakai Elsa',
        items: [
          'Buka Dashboard (menu paling atas sidebar) — first visit muncul language picker (EN/ID).',
          'Pilih bahasa → Elsa akan konsisten pakai bahasa itu (persisten via browser).',
          'Ketik pertanyaan di input bawah, tekan Enter (Shift+Enter untuk newline).',
          'Elsa akan panggil tool DB yang sesuai + tampilkan hasil dalam beberapa detik.',
          'Toggle voice icon di header untuk aktifkan text-to-speech (Elsa baca response pakai suara browser).',
          'Klik voice dropdown untuk pilih suara (populate dari OS/browser).',
          'Klik Reset untuk mulai percakapan baru.',
        ],
      },
      {
        kind: 'tip',
        text: 'Voice picker populate dari OS/browser Anda — biasanya Chrome dgn Google voice terbaik, Safari pakai Apple voice. Coba klik ▶ preview untuk test suara sebelum digunakan.',
      },
      {
        kind: 'warning',
        text: 'Data yang tidak ada di daftar entity (mis. audit log, analitik, compliance, keuangan) tidak bisa dijawab Elsa — pakai menu portal yang sesuai.',
      },
      {
        kind: 'warning',
        text: 'Elsa bisa membuat kesalahan (halusinasi angka/nama). Untuk keputusan penting, verifikasi manual dgn menu portal yang bersangkutan. Kalau ada jawaban janggal, klik Reset + coba rephrase.',
      },
      {
        kind: 'paragraph',
        text: 'Backend: POST /admin/elsa/chat (Fulltimer-only). Butuh ANTHROPIC_API_KEY di server .env. Model default: Claude Haiku (bisa diganti lewat ELSA_MODEL). Pesan maks 2000 karakter, riwayat maks 10 giliran.',
      },
      {
        kind: 'tip',
        text: 'Elsa bisa suggest action buttons di bawah response — klik untuk navigate langsung ke menu portal (mis. "Buka daftar jemaat" → /dashboard/jemaat). Response otomatis parse [ACTIONS] block dgn sanitize whitelist type (navigate/external/contact_admin) + validasi URL start dgn "/" atau "https://". Max 2 button per response.',
      },
    ],
  },
  {
    id: 'entity',
    title: 'Sinode — Gereja & Cabang',
    icon: Building2,
    summary: 'Kelola struktur organisasi level atas: sinode, cabang gereja, dan rekening bank cabang.',
    content: [
      { kind: 'menu-card', href: '/dashboard/sinode', label: 'Gereja', description: 'Top-level organisasi gereja/sinode (mis. ECC Indonesia) yang menaungi banyak cabang. Di sidebar ada di grup Sinode dengan nama menu "Gereja".' },
      { kind: 'menu-card', href: '/dashboard/cabang', label: 'Cabang Gereja', description: 'Cabang lokal di bawah sinode. Punya alamat, kontak, link Google Maps (titik peta otomatis), dan multi-rekening bank.' },
      {
        kind: 'steps',
        title: 'Tambah cabang baru',
        items: [
          'Buka menu Cabang Gereja → klik Tambah Cabang.',
          'Pilih Sinode, isi nama + kode unik per sinode (mis. JKT, BDG).',
          'Isi alamat + kontak opsional.',
          'Untuk titik di peta & Petunjuk arah, tempel link Google Maps (tautan Bagikan / link tempat) — koordinat diambil otomatis.',
          'Klik Simpan.',
        ],
      },
      {
        kind: 'steps',
        title: 'Setup rekening bank cabang',
        items: [
          'Buka detail cabang (klik nama cabang di list).',
          'Section "Rekening Bank" → klik Tambah.',
          'Isi purpose (mis. Persembahan Umum, Pembangunan, Diakonia), bank, nomor rekening, atas nama.',
          'Upload QRIS image kalau ada — akan auto-resize 1600px webp.',
          'Cabang bisa punya multiple rekening dengan purpose berbeda.',
        ],
      },
      {
        kind: 'tip',
        text: 'Cabang & sinode bisa di-non-aktifkan (toggle status) tanpa hapus — data historis tetap ada untuk audit.',
      },
    ],
  },
  {
    id: 'service',
    title: 'Service — Ibadah & Pelayanan',
    icon: Calendar,
    summary: 'Setup jadwal ibadah, kategori, tim pelayanan, dan tracking kehadiran.',
    content: [
      { kind: 'menu-card', href: '/dashboard/ibadah', label: 'Ibadah', description: 'Jadwal ibadah recurring (mingguan/bulanan) atau one-time event. Toggle List/Kalender view.' },
      { kind: 'menu-card', href: '/dashboard/kategori-ibadah', label: 'Kategori Ibadah', description: 'Master kategori (mis. Ibadah Umum, Pemuda, KKR, Doa).' },
      { kind: 'menu-card', href: '/dashboard/pelayanan', label: 'Pelayanan', description: 'Tim ministry (Worship, Multimedia, Usher, dll) + role per pelayanan. Di halaman anggota pelayanan ada panel Pendaftaran per cabang: Buka pendaftaran (catatan + tutup otomatis) / Tutup pendaftaran; tanpa baris = menerima (default); ditutup → tombol Gabung di app hilang & request baru ditolak untuk jemaat cabang tsb; koordinator juga bisa mengaturnya di app. Ikon pensil di kartu → ubah nama, deskripsi (baris pertama = tagline di app), ikon (38 pilihan) & warna aksen; tampil di app (daftar/detail pelayanan, jadwal, profil, petugas ibadah) dan Portal (detail ibadah/event, jemaat, permintaan volunteer). Klik nama pelayanan / "N anggota" → daftar anggota per cabang gereja: cari & saring (cabang, role), ubah role, keluarkan (riwayat tetap ada), dan Tambah Anggota dengan cari nama, kode jemaat, atau no HP. Satu jemaat hanya satu keanggotaan aktif per pelayanan. Ikon perisai di baris anggota → Otoritas approval: centang cabang; anggota itu boleh menyetujui/menolak request bergabung dari jemaat cabang tsb (app & Portal). Hanya pemegang otoritas yang bisa approve & mengatur jadwal di app (admin Fulltimer bebas hanya di Portal); notifikasi request dikirim ke pemegang otoritas cabang pemohon. Otoritas dicabut otomatis saat anggota dikeluarkan. Pemegang otoritas juga bisa mengatur jadwal petugas ibadah (yang memakai pelayanan itu) & event cabangnya dari app (Ministry → Atur jadwal pelayanan): per tanggal atau susunan tetap; hasilnya sama dengan petugas yang diatur di Portal.' },
      { kind: 'menu-card', href: '/dashboard/pelayanan/join-requests', label: 'Permintaan Volunteer', description: 'Jemaat yang mengajukan bergabung ke ministry dari Els App. Leader/Fulltimer menyetujui (sambil menentukan peran) atau menolak.' },
      { kind: 'menu-card', href: '/dashboard/forecast', label: 'Forecast', description: 'Total jemaat per bulan (kumulatif + pertumbuhan majemuk), jemaat aktif Els App per bulan Pertumbuhan jemaat aktif Els App per bulan & prediksi prediksi s/d 5 tahun: per cabang, iOS/Android/Web, tamu, homecell & event, kapasitas ibadah, simulasi, kesiapan data, dan export PDF slide (dock: di sebelah Elsa).' },
      { kind: 'menu-card', href: '/dashboard/kehadiran', label: 'Kehadiran', description: 'Pilih ibadah yang dituju (otomatis yang terdekat), lihat aturan ibadah & petugas scan, lalu check-in / tambah kehadiran. Ringkasan bisa diklik untuk menyaring (Reservasi, Hadir, Batal, Tamu: New Comers / Visitor).' },
      {
        kind: 'steps',
        title: 'Buat ibadah recurring (mingguan)',
        items: [
          'Buka Ibadah → Tambah Ibadah.',
          'Pilih cabang, kategori, beri nama (mis. "Ibadah Umum Pagi").',
          'Tipe Jadwal: Mingguan (WEEKLY) atau Dua Mingguan (BIWEEKLY).',
          'Pilih Hari (Minggu/Senin/...) — wajib untuk recurring.',
          'Set Tanggal Mulai (tanggal pertama jadwal dimulai), Jam Mulai + Jam Selesai (HH:mm).',
          'Lokasi opsional. Kalau online, centang Online + isi link stream.',
          'Klik Simpan. Calendar view otomatis generate occurrence sesuai pattern.',
        ],
      },
      {
        kind: 'steps',
        title: 'Tiadakan satu occurrence (cancel)',
        items: [
          'Buka Ibadah → Kalender view → klik tanggal occurrence yang mau ditiadakan.',
          'Panel detail bawah → klik Tiadakan.',
          'Isi alasan opsional. Konfirmasi.',
          'Otomatis: semua reservasi RESERVE/JOIN pada tanggal itu di-set CANCEL.',
          'Untuk restore: buka detail ibadah → section "Tanggal Ditiadakan" → klik Buka Kembali. Reservasi yang sudah ke-cancel TIDAK auto-restore.',
        ],
      },
      {
        kind: 'steps',
        title: 'Assign petugas pelayanan ke ibadah',
        items: [
          'Buka detail ibadah.',
          'Section "Pelayanan yang Melayani" → klik Tambah Pelayanan (link Worship, Multimedia, dll).',
          'Expand pelayanan yang sudah ditambahkan → Tambah Petugas.',
          'Pilih Mode "Default (tiap minggu)" untuk petugas reguler, atau "Khusus tanggal" untuk override hanya 1 tanggal.',
          'Centang jemaat yang akan bertugas (dari list member pelayanan tsb), pilih role + centang "Bisa Scan" kalau dia authorized scan QR check-in.',
        ],
      },
      {
        kind: 'warning',
        text: 'Petugas harus sudah jadi member Pelayanan tsb dulu (via halaman detail jemaat, atau menyetujui Permintaan Volunteer). Validasi backend: pelayananRole harus belong ke pelayanan yang dipilih.',
      },
      {
        kind: 'paragraph',
        text: 'Sejak Oktober 2026, jemaat yang bergabung ke ministry dari Els App tidak langsung jadi anggota — permintaannya berstatus menunggu sampai disetujui leader. Leader dan Fulltimer mendapat notifikasi saat ada permintaan baru.',
      },
      {
        kind: 'steps',
        title: 'Setujui / tolak permintaan volunteer',
        items: [
          'Buka Service → Permintaan Volunteer (atau tombol "Permintaan Volunteer" di halaman Pelayanan — angka di badge = jumlah yang menunggu).',
          'Chip di atas: "Semua" untuk gabungan semua ministry, atau klik nama ministry untuk melihat satu ministry saja.',
          'Periksa data pemohon: nama (klik untuk buka detail jemaat), cabang, no HP, peran yang diminta, dan motivasi.',
          'Untuk menyetujui: pilih peran di dropdown (default = peran yang diminta, boleh diganti) → klik Setujui. Jemaat langsung jadi anggota aktif dan mendapat notifikasi.',
          'Untuk menolak: klik Tolak → isi alasan (opsional) → Tolak. Pemohon mendapat notifikasi dan boleh mengajukan lagi.',
        ],
      },
      {
        kind: 'tip',
        text: 'Siapa yang bisa memproses: Fulltimer (semua ministry) dan leader ministry — anggota aktif dengan peran level 5 ke atas (mis. Leader, Co-Leader) — hanya untuk ministry yang dia pimpin. Leader juga bisa memproses langsung dari Els App.',
      },
      {
        kind: 'warning',
        text: 'Pendaftaran per cabang (detail Pelayanan → Pendaftaran per cabang): jemaat hanya bisa bergabung di cabang berstatus "Buka pendaftaran". Status "Belum dibuka" (bawaan) dan "Tutup" tidak menampilkan tombol Gabung di app. Buka pendaftaran untuk cabang yang sedang menerima anggota.',
      },
      {
        kind: 'steps',
        title: 'Check-in kehadiran via scan QR',
        items: [
          'Buka detail ibadah → set tanggal di date picker → klik tombol Check-in.',
          'Scanner modal terbuka. Scan QR card jemaat (kode 8-char alphanumeric).',
          'Sistem otomatis create/update reservasi ke status JOIN.',
          'Walk-in (jemaat tanpa reservasi) auto-create reservasi JOIN.',
          'Hanya petugas dengan flag "Bisa Scan" yang boleh scan via mobile — admin bisa selalu lewat portal.',
        ],
      },
      {
        kind: 'paragraph',
        text: 'Walk-in flow — scan QR profile jemaat + pilih ibadah + tanggal → sistem auto-upsert reservasi. Universal untuk SEMUA jenis ibadah (Umum, Pemuda, KKR, Doa, Anak, Retret). Backend endpoint yang sama (POST /admin/reservasi/walk-in) dipakai baik dari portal, ckids web, maupun mobile scanner.',
      },
      {
        kind: 'bullet',
        title: 'Perilaku walk-in per jenis ibadah',
        items: [
          'Ibadah reguler (Umum, Pemuda, Doa) — action "checkin" langsung create/flip reservasi ke JOIN. Response tidak ada pickupCode.',
          'Ibadah Anak (isKidsIbadah=true) — action "checkin" auto-generate 6-digit pickupCode untuk parent tunjukin saat jemput. Response include pickupCode.',
          'Ibadah dengan flag Wajib Checkout (requiresCheckout=true) — action "checkout" set checkedOutAt. Cocok untuk retret, gathering multi-sesi, atau ibadah anak.',
          'Action "pickup" hanya untuk Ibadah Anak — set pickedUpAt post scan QR anak oleh admin ckids stall.',
        ],
      },
      {
        kind: 'tip',
        text: 'Toggle "Ibadah Anak?" dan "Wajib Checkout?" ada di form edit ibadah. Kombinasi keduanya menentukan action apa saja yang enabled untuk ibadah tsb. Ibadah anak juga punya pengaturan "Point otomatis saat anak check-in" (jumlah point; kosong / 0 = mati) beserta cara check-in yang memberi point: meja CKids / scan petugas, self check-in orang tua di app (OFF → orang tua diminta ambil point di CKids stall), dan ditandai hadir di Portal.',
      },
      {
        kind: 'steps',
        title: 'Kids ibadah — flow lengkap (check-in → pickup)',
        items: [
          'Set ibadah anak: buka detail → toggle "Ibadah Anak?" ON + "Wajib Checkout?" ON kalau perlu tracking checkout.',
          'Saat hari H, orang tua antar anak → admin ckids scan QR profile anak di stall.',
          'Sistem generate 6-digit pickupCode → admin sampaikan ke orang tua (atau muncul di app parent via GET /admin/me/reservasi).',
          'Jam pulang: orang tua tunjukin kode di stall (atau scan QR anak dari admin) → admin input kode / scan → sistem set pickedUpAt.',
          'Alternate flow: admin scan QR profile anak langsung → pilih action Pickup → auto-detect reservasi kids yang belum di-pickup hari itu.',
          'Pelayan CKids (petugas pelayanan di ibadah anak) dicatat hadir otomatis dengan tanda "Pelayanan" — tanpa kode jemput & point, dan tidak muncul di Daftar Hadir CKids, daftar checkout/jemput, maupun angka kehadiran anak di laporan.',
        ],
      },
      {
        kind: 'menu-card',
        href: 'https://ckids.eccchurch.global',
        label: 'CKids Web (subdomain)',
        description: 'Aplikasi dedicated untuk admin stall ibadah anak — scanner QR jemaat, katalog hadiah point, adjust point manual, laporan kehadiran hari ini, dan pickup code verify. Login pakai akun Fulltimer yang sama.',
      },
    ],
  },
  {
    id: 'people',
    title: 'People — Jemaat & Role',
    icon: Users,
    summary: 'Master data jemaat, role/sub-role, dan relasi keluarga.',
    content: [
      { kind: 'menu-card', href: '/dashboard/jemaat', label: 'Jemaat', description: 'Database jemaat per cabang. Detail page punya section role, pelayanan, relasi keluarga.' },
      { kind: 'menu-card', href: '/dashboard/role', label: 'Role Jemaat', description: 'Klasifikasi keanggotaan: Jemaat (Tetap/Tamu), Fulltimer (Pastoral, Worship Leader, dll).' },
      { kind: 'menu-card', href: '/dashboard/tipe-relasi', label: 'Relasi Jemaat', description: 'Master tipe relasi keluarga: Suami, Istri, Ayah, Ibu, Anak, dll.' },
      {
        kind: 'steps',
        title: 'Tambah jemaat baru',
        items: [
          'Buka Jemaat → Tambah Jemaat.',
          'Pilih Cabang, isi nama lengkap, no HP (E.164 +62...).',
          'Tanggal lahir + jenis kelamin opsional.',
          'Klik Simpan. Sistem auto-generate kode QR 8-char unik.',
          'Lanjut ke detail jemaat untuk upload foto, assign role, dan join pelayanan.',
        ],
      },
      {
        kind: 'steps',
        title: 'Assign role + sub-role + status',
        items: [
          'Buka detail jemaat → section "Role" → Tambah Penugasan Role.',
          'Pilih Role (mis. Fulltimer), Sub-Role (Pastoral, Pengabdian, dll), Sub-Role Status opsional (Pemimpin Cabang, Magang, dll).',
          'Set tanggal mulai. Kosongkan tanggal selesai untuk role aktif.',
          'Klik Tambah. Jemaat sekarang punya role itu — auto-recompute access portal.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Fitur halaman Jemaat',
        items: [
          'Filter: cabang, homecell, zona, ministry, status, jenis kelamin, role, umur. Search berdasarkan nama, email, atau no HP.',
          'Export Excel (CSV) dan PDF mengikuti filter yang aktif. Kolom Email tampil di daftar, PDF, dan CSV; CSV juga berisi Sumber Data & Potensial Junk.',
          'Sumber data: badge "Shiftsoft" (hasil impor/sync) atau "Keluarga" (didaftarkan anggota keluarga) di bawah nama; filter "Sumber data".',
          'Butuh followup: jemaat yang sebelumnya rutin hadir ibadah lalu tidak terlihat — Mulai jarang (4–7 minggu, kuning) atau Lama tidak hadir (8–26 minggu, merah). Kolom menampilkan terakhir hadir, berapa kali hadir sebelumnya, dan tanda homecell / app bila masih aktif di sana. Ada filter Butuh followup, dan ikut di export Excel & PDF.',
          'Potensial junk: badge kuning "Perlu dicek" — klik untuk melihat alasan (nama janggal / data uji coba, pola akun sistem Shiftsoft, no HP / email tidak valid, tanggal tidak wajar, data kosong, tidak aktif > 6 bulan, onboarding tidak selesai > 30 hari, data Shiftsoft tanpa aktivitas sejak diimpor). Tidak ada yang dihapus otomatis: pilih "Bukan junk" bila datanya benar, atau nonaktifkan dari detail jemaat. Filter "Potensial junk" bisa per alasan. Yang didaftarkan keluarga tidak dinilai dari data kosong / tidak aktif.',
          'Sync Shiftsoft tidak lagi menimpa jemaat yang sudah onboarding di app, pernah diubah admin di Portal, atau ditandai "Bukan junk" (hanya mengisi kolom yang masih kosong); jemaat nonaktif dilewati.',
          'Cek Duplikat: temukan jemaat dengan no HP / email / nama + tanggal lahir yang sama.',
          'Detail jemaat: QR card, tombol kontak WhatsApp/Email, riwayat homecell, event, ibadah, group, visit, local market, indikator keaktifan 3 bulan, dan Export PDF profil.',
          'Foto profil: klik foto di header detail jemaat (atau bagian Foto profil di Edit Profil) → pilih gambar → geser / zoom / putar → Simpan foto. Foto langsung tersimpan dan tampil di Els App. Bisa juga dihapus.',
          'Status kontak: label Terverifikasi / Belum terverifikasi / Diinput wali / Diinput admin di samping no HP & email. Kontak yang diubah admin ditandai "Diinput admin".',
          'Kode masuk sementara: tombol di detail jemaat untuk jemaat yang tidak menerima OTP — 6 digit, berlaku 10 menit, sekali pakai, tercatat di Audit Log.',
          'Zona yang dipimpin: Zone Leader / Pastor zona tampil di kartu "Zona yang dipimpin" walau bukan anggota homecell.',
        ],
      },
      {
        kind: 'warning',
        text: 'Mengubah, membuat, mengimpor, dan mengganti foto jemaat wajib akses menu Jemaat level tulis; menghapus / hapus data permanen wajib level hapus (Role Access). Tanpa akses, Portal menampilkan "tidak punya akses".',
      },
      {
        kind: 'tip',
        text: 'Role "Fulltimer" otomatis dapat akses portal (canAccessPortal=true). Role lain default tidak — admin perlu set per role via menu Role Access kalau perlu kasih akses spesifik.',
      },
      {
        kind: 'steps',
        title: 'Bulk import jemaat via CSV',
        items: [
          'Buka Jemaat → klik Import CSV.',
          'Download template CSV → isi data sesuai format header.',
          'Upload file → klik Dry Run untuk preview.',
          'System validate semua row + tampilkan errors (jika ada). Row valid tetap di-preview untuk konfirmasi.',
          'Kalau OK, klik Commit. Row yang error di-skip + di-laporkan, row valid di-insert atomically.',
        ],
      },
      {
        kind: 'steps',
        title: 'Relasi keluarga',
        items: [
          'Buka detail jemaat → section "Relasi Keluarga" → klik untuk lihat modal.',
          'Add relasi: pilih jemaat lain + tipe relasi (mis. Suami, Anak, Ibu).',
          'Relasi satu-arah: A → B Suami berarti "B adalah suami dari A".',
          'Untuk dua-arah, add reverse pair-nya secara terpisah.',
        ],
      },
    ],
  },
  {
    id: 'community',
    title: 'Community — Homecell',
    icon: HomeIcon,
    summary: 'Struktur penggembalaan: area → homecell → anggota.',
    content: [
      { kind: 'menu-card', href: '/dashboard/homecell-area', label: 'Zona', description: 'Zona = level atas homecell per cabang (mis. Jakarta Pusat, Bandung Utara). PIC = Zone Leader dari Pelayanan Penggembalaan. Pastor zona boleh kosong / lebih dari satu (cari berdasarkan nama); pastor melihat semua zonanya di app. Daftar Zona bisa disaring per Cabang, Pastor, dan periode — Export PDF & Export CSV mengikuti saringan (termasuk kata kunci pencarian).' },
      { kind: 'menu-card', href: '/dashboard/homecell', label: 'Homecell', description: 'Cellgroup individual di bawah area. PIC = Homecell Leader. Punya anggota + jadwal pertemuan.' },
      {
        kind: 'steps',
        title: 'Setup struktur homecell baru',
        items: [
          'Pastikan jemaat yang akan jadi PIC sudah join Pelayanan Penggembalaan dengan role yang sesuai. Pelayanan & role-nya diatur di Pelayanan → Pengaturan penggembalaan (boleh di-rename).',
          'Buat Zona dulu (Zona → Tambah). Pilih cabang + PIC Zone Leader, dan (opsional) satu atau beberapa Pastor — ketik nama lalu pilih.',
          'Lalu buat Homecell di Homecell → Tambah → pilih zona + PIC Homecell Leader.',
          'Set jadwal pertemuan (hari + jam), alamat lokasi.',
        ],
      },
      {
        kind: 'steps',
        title: 'Manage anggota homecell',
        items: [
          'Buka detail homecell → section Anggota.',
          'Tambah Anggota → pilih jemaat dari cabang yang sama.',
          'Untuk anggota yang keluar: toggle off (set isActive=false + tanggalKeluar) — bukan hard delete, supaya riwayat keanggotaan tetap.',
          'Untuk re-join: toggle on kembali row yang sama (unique constraint cegah duplikat).',
        ],
      },
      {
        kind: 'warning',
        text: 'PIC area/homecell HARUS jemaat yang sudah masuk pelayanan Penggembalaan. Kalau dia keluar dari pelayanan, PIC field tidak otomatis null — admin perlu manual re-assign.',
      },
      {
        kind: 'tip',
        text: 'Group (Community → Group): group yang dibuat jemaat dari Els App masuk sebagai pengajuan. Buka Community → Pengajuan Group (badge) → buka group → Setujui, atau Tolak dengan alasan (dikirim ke pengaju, group dinonaktifkan). Sebelum disetujui group tidak tampil untuk jemaat lain dan belum bisa menerima anggota. Butuh Role Access Group (Write).',
      },
      {
        kind: 'tip',
        text: 'Absen pertemuan homecell (scan QR, Absen Checklist, tamu hadir) hanya bisa SAAT pertemuan dimulai atau setelahnya — sesuai tanggal & jam mulai jadwal (zona waktu cabang; tanpa jam → sejak 00.00). Tidak bisa diisi sebelum pertemuan atau untuk jadwal besok. Bila jam di jadwal salah, PIC/asisten ubah jadwalnya dulu. Di app 2.5.0 ke bawah, pesan penolakan tidak terlihat di layar scanner (scan seolah tidak bereaksi) — pakai Absen Checklist untuk melihat alasannya.',
      },
    ],
  },
  {
    id: 'movement',
    title: 'Movement — Event, Visit, Local Market',
    icon: Megaphone,
    summary: 'Event satu kali, peer-to-peer visit antar jemaat, dan direktori UMKM jemaat.',
    content: [
      { kind: 'menu-card', href: '/dashboard/event', label: 'Event', description: 'Event satu-kali (KKR, Retret, dll) dengan registrasi, pembayaran (opsional), dan check-in.' },
      { kind: 'menu-card', href: '/dashboard/visit', label: 'Visit', description: 'Pertemuan peer-to-peer antar jemaat via scan QR. Read-only di portal — aktivitas inti di mobile.' },
      { kind: 'menu-card', href: '/dashboard/local-business', label: 'Local Market', description: 'Direktori UMKM jemaat. Read-only di portal — owner CRUD via mobile.' },
      {
        kind: 'steps',
        title: 'Request update Spiritual Journey dari app',
        items: [
          'Jemaat (app 2.4.6) membuka Spiritual Journey → "Ajukan update tahap", memilih tahap terakhir yang sudah dicapai, dan menulis catatan (mis. tanggal & tempat baptis). Satu request menunggu per jemaat; bisa dibatalkan selama belum diproses.',
          'Admin: Spiritual Journey → tombol "Request dari App" (angka merah = menunggu). Filter status & cari nama; klik baris untuk detail.',
          'Detail menampilkan tahap yang tercatat saat ini, catatan jemaat, dan daftar tahap yang AKAN diberikan: tahap diminta + semua tahap sebelumnya yang belum tercatat. Tahap yang tidak menentukan sub role butuh pilihan sub role.',
          'Setujui → Role / Sub role / Status tiap tahap diberikan (role yang sudah ada dengan sub role sama hanya diperbarui status-nya), jemaat mendapat notifikasi. Tolak → isi alasan, dikirim ke jemaat.',
          'Akses: menu Spiritual Journey (baca untuk melihat, tulis untuk memproses).',
          'Hapus jemaat dari tahap: di Spiritual Journey klik jumlah jemaat di sebuah tahap → ikon tempat sampah di baris jemaat → konfirmasi. Tahap dengan syarat status: status-nya dikosongkan (role tetap aktif); tahap tanpa status: role yang cocok dinonaktifkan (riwayat tetap ada). Butuh akses hapus menu Spiritual Journey; tercatat di Audit Log.',
        ],
      },
      {
        kind: 'steps',
        title: 'Buat event baru',
        items: [
          'Buka Event → Tambah Event.',
          'Isi judul, slug (auto-generate dari judul), ringkasan, deskripsi (markdown).',
          'Set tanggal mulai + selesai (datetime), lokasi.',
          'Pilih audience: sinode-wide / cabang-specific (kombinasi nullable sinodeId+cabangId).',
          'Tipe Bayar: GRATIS / NOMINAL_TETAP / NOMINAL_BEBAS. Untuk berbayar, isi rekening + upload QRIS image opsional.',
          'Quota peserta opsional, tags opsional.',
          'Toggle "Butuh Kehadiran" kalau pakai scan QR check-in di hari H.',
          'Toggle "Publish" → event muncul di mobile app.',
        ],
      },
      {
        kind: 'steps',
        title: 'Verifikasi pembayaran event (berbayar & sukarela)',
        items: [
          'Buka detail event → bagian Pembayaran (badge merah di menu Event = bukti transfer yang menunggu).',
          'Setiap baris = satu pembayaran / pemberian sukarela. Status "Menunggu Verifikasi" berarti bukti sudah diunggah.',
          'Klik bukti transfer untuk melihat gambar, cocokkan dengan mutasi rekening.',
          'Klik Setujui → status Lunas, peserta bisa self check-in dan tiketnya tertulis "Lunas".',
          'Pemberian sukarela tambahan (dari website) tercatat per baris sendiri supaya audit jelas.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Aturan event (berlaku untuk app, website & Portal)',
        items: [
          'Tipe bayar: Gratis (hijau) · Sukarela (biru, dulu "donasi / nominal bebas") · Berbayar nominal tetap (kuning).',
          'Pendaftaran online (app & website) ditutup saat event dimulai (atau sesuai Batas Pendaftaran Online di form event) → walk-in di lokasi lewat petugas. Pengelola event di Portal tetap bisa mendaftarkan peserta.',
          'Tambah peserta di Portal pada hari pelaksanaan (event yang mencatat kehadiran) → peserta langsung tercatat HADIR (metode Manual); event berbayar: pilih pembayaran yang diterima. Kehadiran → Tambah Kehadiran untuk ibadah hari ini juga langsung HADIR; tanggal mendatang tetap reservasi. Tambah tamu: bawaan "Hadir sekarang".',
          'Hanya event aktif & sudah dipublikasikan yang bisa didaftari jemaat. Jemaat hanya bisa mendaftarkan diri, keluarga, dan tamunya.',
          'Berbayar wajib lunas sebelum check-in. Sukarela wajib lunas hanya bila ada nominal minimum; tanpa minimum, peserta boleh hadir walau belum memberi.',
          'Tab Peserta menampilkan usia peserta dan Zone pastor (dari homecell/zona peserta). Tanda merah "Belum ada pastor" = zona belum punya pastor atau peserta belum masuk homecell. Saring per pastor lewat pilihan "Semua zone pastor" di baris filter (termasuk "Belum ada pastor").',
          'Event sukarela: jemaat daftar & memberi online HANYA selama event berlangsung — tombol "Beri" di Els App dibuka saat event mulai dan ditutup saat event selesai. Admin di Portal tetap bisa menambahkan pemberian kapan saja.',
          'Tidak hadir: tiket yang belum dibayar dibatalkan otomatis 30 menit setelah event selesai. Peserta yang sudah membayar / menunggu verifikasi TIDAK dibatalkan.',
          'Syarat ikut event & info pembayaran (rekening, QRIS) tampil di detail event app.',
          'Deskripsi event mendukung markdown (tebal, poin, judul, tautan) — tampil rapi di app.',
        ],
      },
      {
        kind: 'warning',
        text: 'Membuat / mengubah / menghapus event, melihat & mengubah peserta, menyetujui pembayaran, dan mengatur petugas wajib akses menu Event (tulis; hapus untuk menghapus). Beri akses lewat Role Access ke staf pengelola peserta.',
      },
      {
        kind: 'warning',
        text: 'Event sukarela: siapa memberi berapa hanya terlihat dengan Role Access "Lihat Nominal Pemberian Sukarela" (Read) — berlaku di tab Peserta & Pembayaran, export Excel/PDF, profil jemaat, dan Elsa. Tanpa akses, nominal per orang, bukti transfer, dan total pembayaran event itu tampil "Tersembunyi". Verifikasi bukti transfer event sukarela memakai Role Access "Verifikasi Pemberian Sukarela" (event nominal tetap: "Verifikasi Pembayaran Event"); verifikator sukarela perlu juga "Lihat Nominal Pemberian Sukarela".',
      },
      {
        kind: 'tip',
        text: 'Event anak: hanya anak sampai usia 13 tahun yang bisa didaftarkan (orang tua mendaftarkan anaknya; dewasa ditolak, juga di Portal). Di form event centang "Event anak", isi Point reward, lalu pilih cara check-in yang memberi point (scan petugas, self check-in orang tua, ditandai hadir di Portal). Anak ≤ 13 tahun yang check-in mendapat point CKids otomatis sekali per event. Bila self check-in tidak dipilih, orang tua diberi tahu untuk mengambil point ke petugas.',
      },
      {
        kind: 'paragraph',
        text: 'Event berbayar di Els App: untuk Nominal Sukarela (NOMINAL_BEBAS), pendaftaran + nominal + upload bukti transfer dilakukan di halaman web (eccchurch.global/event/…/pembayaran) sesuai aturan App Store. App membuka halaman itu dalam keadaan sudah login (token sekali pakai, sesi 30 menit), jemaat memilih diri sendiri / anggota keluarga, mengisi nominal (min Rp 1.000/orang), lalu upload bukti. Tombol "Kembali ke Els App" menutup browser dan kembali ke app.',
      },
      {
        kind: 'tip',
        text: 'Peserta yang mendaftar dari web muncul di detail event portal sama seperti dari app (status Menunggu Verifikasi setelah upload bukti). Kalau halaman dibuka tanpa dari app (mis. link share), tampil hanya info rekening/QRIS. Pesan "Sesi kedaluwarsa" berarti jemaat perlu membuka ulang dari Els App.',
      },
      {
        kind: 'paragraph',
        text: 'Visit dan Local Market di portal hanya read-only + delete moderation. Aktivitas inti — jemaat scan QR untuk record visit, atau owner CRUD bisnis — dilakukan di mobile app. Portal admin berguna untuk lihat aktivitas + moderasi konten inappropriate.',
      },
    ],
  },
  {
    id: 'broadcast',
    title: 'Broadcast — News & Renungan',
    icon: Newspaper,
    summary: 'Konten broadcast ke mobile app: berita gereja + renungan harian.',
    content: [
      { kind: 'menu-card', href: '/dashboard/news', label: 'News', description: 'Berita / pengumuman gereja. Markdown content + hero image.' },
      { kind: 'menu-card', href: '/dashboard/renungan', label: 'Renungan', description: 'Renungan harian. Mirip News tapi punya field tanggal + ayat Alkitab.' },
      {
        kind: 'steps',
        title: 'Buat konten broadcast',
        items: [
          'Buka News (atau Renungan) → Tambah.',
          'Isi judul, ringkasan, dan isi dengan editor bertoolbar (Tebal, Miring, Judul, Daftar, Kutipan) — cek hasilnya di tab Pratinjau. Pisahkan paragraf dengan satu baris kosong.',
          'Set audience: global / sinode-wide / cabang-specific.',
          'Untuk Renungan: isi tanggal publikasi + ayat Alkitab. Els App 2.5.1 hanya menampilkan renungan bertanggal hari ini di Beranda.',
          'Klik Simpan dulu (butuh ID untuk hero image).',
          'Lalu upload hero image via section "Hero Image" — auto-resize 1600px webp.',
          'Pilih Status terbit: Draft, Terbitkan sekarang, atau Terbitkan otomatis sesuai tanggal (News: isi Tanggal terbit; Renungan: memakai Tanggal Renungan). Konten terjadwal berlabel "Terjadwal · tanggal" dan tampil sendiri pukul 00:00 waktu cabang tujuan (global = WIB).',
          'Tombol mata di daftar tetap bisa menerbitkan / menurunkan kapan saja; menurunkan konten yang sudah terbit otomatis tidak membuatnya terbit lagi.',
        ],
      },
      {
        kind: 'tip',
        text: 'Coret, daftar bernomor, dan link belum tersedia untuk Renungan/News karena Els App 2.5.0 belum bisa menampilkannya (tampil sebagai simbol mentah). Deskripsi Event sudah mendukung semua tombol.',
      },
    ],
  },
  {
    id: 'app-settings',
    title: 'App Settings — Legal & Versions',
    icon: FileText,
    summary: 'Konfigurasi mobile app: legal documents + version check.',
    content: [
      { kind: 'menu-card', href: '/dashboard/legal', label: 'Legal Docs', description: 'Terms & Privacy untuk mobile pre-login screen. Multi-language (id wajib, en opsional).' },
      { kind: 'menu-card', href: '/dashboard/app-version', label: 'App Versions', description: 'Set latest + min supported version per platform (iOS/Android). Mobile auto-check at launch.' },
      {
        kind: 'steps',
        title: 'Update Terms & Privacy',
        items: [
          'Buka Legal Docs → pilih tab TERMS atau PRIVACY → sub-tab Bahasa Indonesia.',
          'Edit title + content (markdown raw).',
          'Update field Version dengan tanggal hari ini (ISO YYYY-MM-DD).',
          'Centang Published → mobile akan refetch otomatis (cache invalidation by version).',
          'Klik Simpan.',
        ],
      },
      {
        kind: 'steps',
        title: 'Publish app version baru',
        items: [
          'Buka App Versions → tab platform (iOS / Android).',
          'Klik "Versi Baru" → pilih platform.',
          'Isi Latest Version (semver mis. 1.2.0), Min Supported (kalau breaking change, naikkan; kalau backward-compat, biarkan sama).',
          'Isi Release Notes (plain text atau markdown).',
          'Download URL: link ke App Store / Play Store.',
          'Centang "Langsung publish" → versi lama auto-unpublish.',
          'Klik Buat. Mobile user akan dapat update prompt di-app launch berikutnya.',
        ],
      },
      {
        kind: 'warning',
        text: 'Min Supported Version bikin user dengan versi lebih lama dapat FORCE UPDATE modal (tidak bisa dismiss). Naikkan hanya kalau ada breaking API change.',
      },
      {
        kind: 'tip',
        text: 'Oktober 2026: Min Supported Version dinaikkan ke 2.2.6 (iOS + Android) untuk mengakhiri face login sekaligus memastikan semua user dapat perbaikan hapus keluarga & pembayaran event sukarela. Download URL App Store jangan pakai /id/ (region-lock) — pakai apps.apple.com/app/els-global-app/id6743088520.',
      },
      {
        kind: 'paragraph',
        text: 'In-App Notifications (Modul 30): backend auto-kirim notifikasi ke bell icon mobile jemaat saat 19 jenis event across kids, family, group, event, homecell, visit, branch-change, dan ministry join flow. Mobile polling per 30 detik pakai endpoint /admin/me/notifications. Portal admin tidak punya UI notif — cuma emit dari 11 route handler.',
      },
      {
        kind: 'bullet',
        title: 'Event yang trigger notif in-app (19 total)',
        items: [
          'CKIDS_CHECKIN: admin check-in anak → parent dapat notif dgn 6-digit kode jemput di metadata',
          'CKIDS_PICKUP: anak dijemput → parent dapat konfirmasi + warning kalau bukan mereka yg jemput',
          'GIFT_REDEEMED: anak redeem hadiah di stall → parent notif transaksi + sisa balance',
          'POINT_EARNED / POINT_ADJUSTED: kehadiran kids auto award atau admin adjust manual → parent notif',
          'FAMILY_LINKED: jemaat di-add sebagai relasi → target notif consent info',
          'GROUP_MEMBER_ADDED / _REMOVED / _DISMISSED: PIC add/remove member atau dismiss group → member dapat notif',
          'EVENT_REGISTERED: user self-register jadi peserta → konfirmasi "registrasi diterima, tunggu bayar / sampai jumpa"',
          'EVENT_APPROVED: admin approve peserta event berbayar → peserta notif "sampai jumpa di hari H"',
          'EVENT_CHECKED_IN: scan QR di hari H → peserta notif "kehadiran tercatat"',
          'HOMECELL_ATTENDED: PIC scan QR member di pertemuan homecell → member dapat konfirmasi',
          'VISIT_RECORDED: jemaat lain scan QR Anda untuk record visit → target dapat notif dgn detail visit',
          'BRANCH_CHANGE_APPROVED / _REJECTED: admin review permohonan pindah cabang → jemaat notif hasil',
          'MINISTRY_JOIN_REQUESTED: jemaat ajukan gabung ministry → leader dapat notif',
          'MINISTRY_JOIN_APPROVED / _REJECTED: leader memproses permintaan → pemohon dapat notif hasil',
        ],
      },
      {
        kind: 'tip',
        text: 'WhatsApp per jenis notif bisa diaktifkan/dimatikan dan template-nya diedit sendiri di Developer Tools → Message Provider. Jenis baru default nonaktif. In-app tetap terkirim terlepas dari setting WA.',
      },
    ],
  },
  {
    id: 'map-view',
    title: 'Map View — Peta Cabang, Homecell & Jemaat',
    icon: MapPin,
    summary: 'Peta interaktif Google Maps: cabang, Zona, homecell, sebaran & pin jemaat, Cek Lokasi Member, Cari Potensial Member.',
    content: [
      {
        kind: 'paragraph',
        text: 'Map View (di samping Dashboard/Elsa) menampilkan semua lokasi di Google Maps. Klik pin atau zona untuk membuka balon informasi berisi detail dan tombol ke halaman terkait.',
      },
      {
        kind: 'bullet',
        title: 'Lapisan yang bisa dicentang',
        items: [
          'Cabang Gereja — pin oranye.',
          'Zona — poligon berwarna yang menghubungkan semua titik homecell di zona itu.',
          'Homecell — pin ungu (abu-abu bila nonaktif).',
          'Jemaat — pin foto profil, perkiraan lokasi rumah dari alamat (butuh akses menu Jemaat). Satu keluarga di titik yang sama disebar melingkar supaya semua terlihat.',
          'Sebaran jemaat — peta kepadatan tanpa nama.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Saringan',
        items: [
          'Cabang, kategori homecell (Single / Couple / Umum), Zona, dan Homecell — untuk melihat satu zona atau satu homecell saja.',
          'Jemaat: semua / sudah homecell / belum homecell (aktif bila lapisan Jemaat dicentang).',
          'Pastor zona — hanya menampilkan zona (dan homecell di dalamnya) yang dilayani pastor terpilih.',
          'Pencarian nama cabang / zona (termasuk nama pastor) / homecell / jemaat → klik hasil untuk memperbesar ke lokasinya.',
          'Mencentang/menghapus centang lapisan tidak mengubah posisi & zoom peta.',
          'Layar penuh: saringan & legenda tetap mengambang di atas peta.',
        ],
      },
      {
        kind: 'steps',
        title: 'Cek Lokasi Member homecell',
        items: [
          'Klik pin homecell → tombol "Cek Lokasi Member".',
          'Peta hanya menampilkan homecell itu, anggota & PIC-nya, dengan garis lurus tebal dari homecell ke tiap rumah dan balon jarak di tengah garis.',
          'Panel di kanan (di HP: lembar di bawah, ketuk untuk membuka) berisi daftar anggota urut terdekat, rata-rata & jarak terjauh, serta anggota yang belum punya lokasi beserta alasannya.',
          'Klik balon/garis/nama → detail anggota, WhatsApp, dan "Rute ke homecell". Tutup dengan ×.',
        ],
      },
      {
        kind: 'steps',
        title: 'Cari Potensial Member homecell',
        items: [
          'Klik pin homecell → tombol "Cari Potensial Member" (homecell harus punya titik lokasi).',
          'Atur radius dengan tombol − / + atau ketik angka (0,5–50 km). Lingkaran hijau menunjukkan radiusnya.',
          'Pin hijau = jemaat aktif yang belum ikut homecell mana pun (bukan anggota & bukan PIC homecell) dan rumahnya — perkiraan dari alamat — dalam radius. Panel berisi daftar urut terdekat (jenis kelamin, usia, cabang).',
          'Klik nama/pin → detail, WhatsApp, dan "Rute ke homecell". Maksimal 300 orang terdekat ditampilkan. Butuh akses menu Jemaat.',
          'Di app (2.4.6) pemimpin homecell, PIC & pastor zona punya tombol "Potensial member" di detail homecell (no HP mengikuti pengaturan privasi jemaat).',
        ],
      },
      {
        kind: 'bullet',
        title: 'Pemetaan alamat jemaat',
        items: [
          'Alamat jemaat dipetakan otomatis lewat Google (kota cabang ditambahkan supaya tidak tertukar), sekitar 1.000 alamat tiap 15 menit. Tombol "Proses sekarang" untuk mempercepat.',
          'Bilah progres: berhasil · tidak dikenali · terlalu umum (hanya nama kota) · menunggu.',
          '"Lihat daftar" → jemaat yang alamatnya perlu dilengkapi + Unduh CSV. Alamat yang diperbaiki otomatis dipetakan ulang; pin lama langsung disembunyikan.',
          'Balon jemaat menampilkan ketelitian titik: tingkat rumah/gedung, jalan, atau kelurahan.',
        ],
      },
      {
        kind: 'tip',
        text: 'Cabang, ibadah, dan homecell memakai link Google Maps (bukan latitude/longitude). Tempel link bagikan dari Google Maps di form — koordinat diambil otomatis (7 angka di belakang koma) dan tombol Petunjuk arah di app membuka titik tersebut.',
      },
      { kind: 'menu-card', href: '/dashboard/map', label: 'Buka Map View', description: 'Peta cabang, homecell & jemaat' },
    ],
  },
  {
    id: 'service-baru',
    title: 'Ibadah & Event — Pengaturan Terbaru',
    icon: Church,
    summary: 'Urutan ibadah, rating on/off, jendela reservasi & self check-in per ibadah/event, laporan ibadah & event.',
    content: [
      {
        kind: 'bullet',
        title: 'Ibadah',
        items: [
          'Urutan tampil: geser urutan di daftar Ibadah — tab Ibadah & Beranda di app mengikuti urutan ini.',
          'Deskripsi ibadah dibatasi 200 karakter / ±6 baris di HP (ada penghitung di bawah kolom) supaya tampil utuh di Els App tanpa dilipat "Selengkapnya". Ibadah lama yang deskripsinya lebih panjang perlu dipersingkat saat diedit berikutnya.',
          'Kolom Rating (Ya/Tidak) di daftar ibadah: matikan bila ibadah tersebut tidak perlu diulas. Kartu ulasan di tiket app ikut hilang.',
          'Jadwal Bulanan: pilih minggu ke-1 sampai ke-4 lalu harinya. Jam jadwal = jam di zona waktu cabang.',
          'Self check-in bawaan dibuka 15 menit sebelum mulai sampai 30 menit setelah ibadah/event selesai (petugas bisa scan sejak 30 menit sebelum mulai); jemaat juga bisa membatalkan self check-in yang salah dari tiket.',
          'Jendela per ibadah (form ibadah): Batas reservasi (menit sebelum mulai; negatif = sesudah mulai), Self check-in dibuka (menit sebelum mulai), Self check-in ditutup (menit setelah ibadah dimulai / selesai). Kosong = aturan bawaan. Hitung mundur & teks di Els App 2.5.1 mengikuti pengaturan; app 2.5.0 tetap menampilkan jam bawaan dan server menolak di luar jendela dengan pesan jelas.',
          'Kehadiran ibadah (Portal → Kehadiran): kotak rekap pendaftar — total pendaftar (termasuk yang batal otomatis karena tidak hadir), hadir (sudah reservasi + tanpa reservasi), kehadiran dibanding jumlah kursi, dan rincian batal: Auto Ketidakhadiran, Batal Mandiri, Dibatalkan Admin. Tiap baris batal diberi label jenis & waktu batal; kategori tamu (Visitor ↔ New Comer) bisa diubah langsung dari baris. Export Excel/PDF ikut memuat jenis & waktu batal.',
          'Laporan Ibadah: kehadiran, tamu per kategori, tim pelayanan (petugas, tugas, pelayan per minggu & total di lokasi — semua pelayan yang ditugaskan dihitung hadir), pembanding tahun lalu, perbandingan cabang, retensi (jemaat mulai jarang hadir + daftar tindak lanjut), perjalanan tamu jadi jemaat, ulasan jemaat — bisa diunduh PDF/Excel. Tren mingguan diberi label tanggal hari Minggu.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Event',
        items: [
          'Rating & ulasan bisa dinyalakan/dimatikan per event di form event.',
          'Form event → Batas Pendaftaran Online (menit sebelum mulai; 1440 = sehari sebelumnya) dan Jam self check-in (dibuka N menit sebelum mulai, ditutup N menit setelah event dimulai / selesai). Kosong = bawaan. Peserta yang belum hadir dibatalkan otomatis setelah self check-in ditutup (paling cepat saat event selesai).',
          'Lokasi atau jam yang dikosongkan tampil "-" di app.',
          'Laporan Event: peserta, total pendaftar (termasuk yang batal otomatis karena tidak hadir), % hadir dibanding kuota (event tanpa kuota: dibanding pendaftar; hanya event yang mencatat kehadiran), rincian batal & walk-in, pembanding periode lalu, keuangan (diterima & menunggu verifikasi), kuota terisi, tidak datang, pelayan per event, perjalanan tamu event jadi jemaat, ulasan — PDF ringkasan eksekutif & Excel.',
          'Detail event → tab Peserta → Aturan event ini (klik untuk membuka): ringkasan aturan event dalam bahasa sederhana — siapa yang bisa melihat & ikut (cabang, website, audiens pelayanan, syarat role), sampai kapan bisa daftar, kuota, biaya, jam self check-in dibuka & ditutup, jam scan petugas, tamu walk-in, batal otomatis, batal sendiri, grup sesi, acara online (jam link dibuka, siapa yang melihat, wajib self check-in), lampiran, pelayan otomatis hadir, role untuk peserta, rating & ulasan, dan event anak. Tombol Walk-in (orang yang datang langsung tanpa daftar: Jemaat / New Comer / Visitor), Check-in (tandai hadir: scan QR / ketik kode), dan Daftarkan Jemaat (jemaat yang sudah punya data) diberi keterangan singkat.',
          'Form event → Jenis event: Di lokasi / Online / Hybrid. Online & Hybrid wajib diisi link acara online (Zoom, Meet, YouTube Live, …), opsional info tambahan (Meeting ID, passcode), siapa yang bisa melihat link (semua yang bisa melihat event / hanya peserta terdaftar), dan berapa menit sebelum mulai link tampil (bawaan 30; disembunyikan lagi setelah selesai). Bila event mencatat kehadiran, peserta wajib self check-in dulu sebelum tombol Gabung online muncul (lokasi tidak dicek) — aktifkan Self check-in. Els App 2.5.2 menampilkan kartu Acara online; app lama melihat link di bawah deskripsi.',
          'Detail event → tab Lampiran: unggah rundown, brosur, peta, atau materi (PDF, gambar, Word, Excel, PowerPoint, teks; maks 20 MB per file, maks 20 file) — boleh memilih beberapa file sekaligus; setiap file wajib diberi judul (keterangan opsional), atur urutan, ubah, atau hapus. Tiap file pilih "Bisa dilihat oleh": Semua yang bisa melihat event (juga website publik bila event publik) atau Hanya peserta terdaftar (yang terdaftar untuk diri / keluarga & belum batal, serta pelayan event). Jemaat membukanya di detail event Els App 2.5.2 ke atas, Els App web, dan website. Lampiran tidak ikut tersalin saat event diduplikasi.',
          'Detail event → tab Visualisasi Daftar & Absen: grafik pendaftaran harian H-30 (daftar/batal per Jemaat, New Comer, Visitor + pendaftar aktif kumulatif), absensi per 5 menit mulai 30 menit sebelum self check-in dibuka sampai 1 jam setelah selesai (per cara absen atau jemaat/tamu; pelayan yang dicatat otomatis tidak ikut grafik jam datang & ketepatan waktu), proporsi Self check-in / Scan petugas / Absen Portal, ketepatan waktu, corong peserta, petugas scan teraktif, alasan batal, dan hadir per cabang. Arahkan kursor ke batang untuk rincian.',
          'Detail event → tab Peserta: kotak Tamu menampilkan jumlah New Comers & Visitor (tamu yang kategorinya belum ditentukan dihitung Visitor). Klik Tamu, New Comers, atau Visitor (atau pilih di filter di atas daftar) untuk menyaring; tiap tamu berlabel New Comer / Visitor. Kategori bisa diubah langsung dari baris peserta atau daftar Walk-In (juga di menu Tamu).',
          'Detail event → kotak Rekap pendaftar: total pendaftar (termasuk Auto Ketidakhadiran), hadir (daftar lebih dulu + walk-in), kehadiran dibanding kuota, dan rincian batal (Auto Ketidakhadiran · Batal Mandiri · Dibatalkan Admin) dengan penjelasan cara hitung untuk orang awam. Bagian Walk-In: siapa saja yang datang tanpa daftar, urut yang datang lebih dulu, dengan label Jemaat / New Comer / Visitor & pengundang.',
          'Detail event → tab Recap: gambar ringkasan untuk dibagikan ke jemaat (16:9 presentasi / 9:16 story, unduh PNG) — gambar event, judul, waktu, lokasi, Hadir, New Comer, Visitor, Pelayan bertugas, dan Top 3 pembawa jiwa baru (atau logo ECC Church & Els App bila belum ada). Warna latar mengikuti warna dominan gambar event; teks panjang otomatis dipotong rapi.',
          'Export per event: detail event → Export Excel / PDF (atau Laporan Event → pilih Event) — ringkasan + rekap pendaftar + daftar lengkap peserta (kontak WhatsApp/email bisa diklik, status, jenis & waktu batal, jam hadir, cara check-in & petugas, pembayaran, pengundang) + ulasan.',
        ],
      },
    ],
  },
  {
    id: 'people-baru',
    title: 'People — Tamu, Prayer Request, Kritik & Saran',
    icon: Heart,
    summary: 'Tamu & kategorinya, penugasan petugas doa, masukan jemaat, keluarga otomatis.',
    content: [
      {
        kind: 'bullet',
        title: 'Tamu',
        items: [
          'Tamu = orang yang belum menjadi jemaat (dicatat lewat app: Tamu saya, usher walk-in, homecell, visit dengan tamu, atau mode tamu → minta bergabung homecell).',
          'Kategori tamu: New Comer (berpotensi berjemaat) atau Visitor (hanya berkunjung; bawaan bila tidak dipilih) — bisa diubah admin di Portal → Tamu.',
          'Status follow-up & petugas follow-up diatur di halaman Tamu. Laporan ibadah/event/cabang/area memecah tamu per kategori.',
          'Petugas follow-up mendapat notifikasi dan melihat tamunya di Els App 2.5.1 (Tamu Saya → tab "Untuk di-follow-up"): kontak WhatsApp/telepon, diajak oleh siapa ke ibadah/event/homecell mana, serta bisa mengubah status & catatan follow-up dari app.',
        ],
      },
      {
        kind: 'steps',
        title: 'Prayer Request — atur petugas doa',
        items: [
          'Buka Prayer Request → Konfigurasi Petugas.',
          'Bagian Role: pilih role (+ sub role atau semua sub role).',
          'Bagian Ministry: pilih ministry (+ peran tertentu atau semua anggota aktif).',
          'Simpan → jemaat yang cocok bisa ditugaskan; tab tugas doa otomatis muncul di app mereka.',
          'Tugaskan doa dari daftar Prayer Request → petugas mendapat notifikasi in-app + WhatsApp.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Lainnya',
        items: [
          'Kritik & Saran: masukan dari app, balas langsung — jemaat menerima notifikasi balasan.',
          'Relasi keluarga: menambahkan anak otomatis menghubungkan pasangan sebagai ayah/ibu; menambahkan pasangan otomatis menghubungkan anak-anaknya.',
          'Catatan khotbah (Catatan saya) & jurnal Bible 365 jemaat bersifat pribadi — tidak terlihat di Portal.',
        ],
      },
    ],
  },
  {
    id: 'app-settings-baru',
    title: 'App Settings — Onboarding Config & Maintenance Mode',
    icon: Smartphone,
    summary: 'Role otomatis saat onboarding, jemaat tanpa role, mode perawatan app.',
    content: [
      {
        kind: 'steps',
        title: 'Onboarding Config',
        items: [
          'Buka App Settings → Onboarding Config.',
          'Atur role yang diberikan otomatis saat jemaat menyelesaikan onboarding di app (Jemaat Tetap / New Comer).',
          'Bagian "Jemaat sudah onboarding tapi belum punya role": atur role-nya lalu klik Terapkan untuk memberi role ke jemaat yang belum punya.',
          'Role tidak pernah dobel dan kegagalan pemberian role tidak memblokir pendaftaran.',
          'Kartu "New Comer → Jemaat Tetap": isi berapa kali hadir ibadah (check-in, status Hadir) lalu Simpan. Jemaat yang memegang role "Memilih New Comer" dan sudah hadir sebanyak itu otomatis dipindah ke role "Memilih Jemaat Tetap" tiap 30 menit, atau langsung lewat "Terapkan sekarang" (jumlah & contoh nama ditampilkan).',
          'Saat dipindah: role New Comer dinonaktifkan (riwayat tetap ada); bila sub role Jemaat Tetap sama dengan sub role yang sudah dimiliki, hanya status-nya yang diganti — tidak ada role dobel. Kosong / 0 = nonaktif. Butuh aturan "Memilih Jemaat Tetap" yang terisi.',
        ],
      },
      {
        kind: 'tip',
        text: 'Audit Log kini punya ringkasan bahasa sederhana di tiap detail, dan mencatat aksi baru dari app (doa, masukan, ulasan, ganti no HP, permintaan bergabung homecell, dll) maupun Portal.',
      },
      { kind: 'menu-card', href: '/dashboard/onboarding-config', label: 'Onboarding Config', description: 'Role otomatis saat onboarding' },
    ],
  },
  {
    id: 'developer-tools',
    title: 'Developer Tools',
    icon: Wrench,
    summary: 'Akses kontrol, API key, audit log, maintenance, dan server health.',
    content: [
      { kind: 'menu-card', href: '/dashboard/role-access', label: 'Role Access', description: 'Set akses portal + akses menu per role/sub-role (canRead/canWrite/canDelete per menu).' },
      { kind: 'menu-card', href: '/dashboard/api-key', label: 'API Keys', description: 'Manage API key untuk konsumer eksternal (mobile attendance system, dll).' },
      { kind: 'menu-card', href: '/dashboard/audit-log', label: 'Audit Log', description: 'Lihat semua aktivitas CUD + auth events. Filter by user/resource/range tanggal/search.' },
      { kind: 'menu-card', href: '/dashboard/maintenance', label: 'Maintenance', description: 'Manual trigger cleanup jobs + WA reminder dispatch + diagnostic counts.' },
      { kind: 'menu-card', href: '/dashboard/server-health', label: 'Server Health', description: 'Real-time CPU/memory/DB/storage stats + troubleshooting guide untuk tim ops.' },
      { kind: 'menu-card', href: '/dashboard/wa-config', label: 'Message Provider', description: 'Aktifkan/matikan notifikasi WhatsApp per jenis (reminder, event, homecell, keluarga, ministry, dll), edit template pesan, dan kirim test ke nomor sendiri.' },
      { kind: 'menu-card', href: '/dashboard/diagnostics', label: 'Diagnostics → Tulisan di App', description: 'Ubah tulisan yang tampil di Els App 2.5.1+ (Bahasa Indonesia & English berdampingan) tanpa build baru; daftar angka aturan app dari server.' },
      {
        kind: 'steps',
        title: 'Perbaiki tulisan di Els App (tanpa build baru)',
        items: [
          'Buka Developer Tools → Diagnostics → tab Tulisan di App.',
          'Cari tulisan seperti yang terlihat di app (mis. "Menunggu persetujuan") atau kodenya.',
          'Ubah kolom Bahasa Indonesia dan/atau English. Pertahankan {{placeholder}} (mis. {{nama}}) — editor memperingatkan bila hilang.',
          'Simpan. HP jemaat memakai tulisan baru saat app dibuka berikutnya (juga saat offline setelah sekali tersambung). Reset = kembali ke tulisan bawaan.',
          'Hanya berlaku untuk Els App 2.5.1 ke atas; app 2.5.0 tetap memakai tulisan bawaannya.',
        ],
      },
      {
        kind: 'tip',
        text: 'Role Access berlaku penuh, juga untuk Fulltimer (group, homecell, katalog hadiah, approval). Jemaat di daftar pengaman darurat (ROLE_ACCESS_ADMIN_JEMAAT_IDS di .env server) selalu bisa membuka Portal & Role Access bila akses terkunci karena salah atur.',
      },
      { kind: 'menu-card', href: '/dashboard/tech-docs', label: 'Technical Documentation', description: 'Dokumentasi teknis untuk tim dev/ops: arsitektur, database, deploy, nginx, PM2, testing.' },
      { kind: 'menu-card', href: '/dashboard/it-minister-team', label: 'Team IT Minister', description: 'Struktur tim IT Minister (divisi + peran). Anggota aktif otomatis dapat akses Ticketing Tools.' },
      { kind: 'menu-card', href: '/planning', label: 'Ticketing Tools', description: 'Aplikasi planning tim IT (Epic → Story → Task, Sprint, Kanban, komentar). Terbuka di tab baru tanpa login ulang; hanya untuk anggota IT Minister Team.' },
      {
        kind: 'steps',
        title: 'Beri akses portal ke role baru',
        items: [
          'Buka Role Access → pilih role yang mau di-set.',
          'Toggle "Can Access Portal" → role ini bisa login portal.',
          'Section Menu Access → centang menu yang boleh dia akses + level (Read / Write / Delete).',
          'Klik Simpan. Sub-role bisa override (kalau tidak override, inherit dari role parent).',
        ],
      },
      {
        kind: 'paragraph',
        text: 'Server Health auto-refresh 5 detik dengan alert otomatis (memory >90%, CPU overload, DB latency >500ms, dll). Termasuk troubleshooting section lengkap untuk 16 case umum di production.',
      },
      {
        kind: 'bullet',
        title: 'Server Health → Chat realtime & Push (Els App 2.5.2)',
        items: [
          'Chat: Aktif / Dimatikan (saklar darurat di Chat → Pengaturan), jumlah jemaat yang sedang tersambung realtime, ruang terbuka, pesan 7 hari, laporan pesan yang belum ditangani, dan ukuran file chat.',
          'Push: token Expo terpasang atau belum (wajib bila Enhanced push security dinyalakan), jumlah HP terdaftar Android / iOS, dan tiket push yang masih menunggu konfirmasi pengiriman.',
          'Bila chat tidak masuk langsung (harus tarik untuk muat ulang) padahal Chat Aktif: periksa blok Nginx /chat/ws — langkahnya di Technical Documentation → Nginx + SSL.',
        ],
      },
      {
        kind: 'steps',
        title: 'Atur notifikasi WhatsApp',
        items: [
          'Buka Developer Tools → Message Provider. Notif dikelompokkan per kategori (Ibadah, Event, Homecell, Pelayanan, dll).',
          'Klik satu jenis notif → aktifkan / matikan dengan toggle.',
          'Edit template — gunakan placeholder yang tercantum, mis. {nama}, {event_judul}. Klik Simpan (berlaku maks 60 detik kemudian).',
          'Klik Test untuk mengirim contoh pesan ke nomor Anda sebelum diaktifkan untuk semua jemaat.',
        ],
      },
      {
        kind: 'steps',
        title: 'Pakai Ticketing Tools',
        items: [
          'Pastikan Anda terdaftar aktif di Team IT Minister (kalau tidak, halaman menampilkan "Akses Ditolak").',
          'Klik Developer Tools → Ticketing Tools → terbuka di tab baru (portal.eccchurch.global/planning).',
          'Sprints: buat sprint, lalu Activate (hanya 1 sprint aktif sekaligus) dan Complete saat selesai.',
          'Backlog: buat Epic → tambah Story → tambah Task. Isi owner/assignee dari anggota IT Minister Team, priority P0–P3, sprint, estimasi jam.',
          'Kanban: pilih level Epic/Story/Task, geser kartu antar kolom status (atau pakai dropdown di kartu). Klik kartu untuk detail + komentar.',
          'My Items: daftar epic/story/task yang di-assign ke Anda.',
        ],
      },
      {
        kind: 'tip',
        text: 'Menu Operations Tickets sementara disembunyikan sampai aplikasinya dibangun.',
      },
      {
        kind: 'tip',
        text: 'Maintenance page bisa manual trigger WA reminder kalau cron schedule belum sampai (mis. mau test atau ada reservasi last-minute yang baru di-create).',
      },
    ],
  },
  {
    id: 'pembaruan-nov-2026',
    title: 'Pembaruan Portal — November 2026',
    icon: Sparkles,
    summary: 'Ringkasan perubahan terbaru: login, badge request, Group, Local Market, Announcement, Analitik.',
    content: [
      {
        kind: 'bullet',
        title: 'Yang baru di Portal',
        items: [
          'Login Portal & CKids: tab WhatsApp | Email (kode 6 digit), info otomatis saat WhatsApp gangguan; latar login bermotif kain; logo ECC Church.',
          'Badge request menunggu di dock (grup & menu tujuan) — lihat bagian Memulai.',
          'Group: tampilan kartu seperti Local Market (gambar 16:9 utuh, PIC, anggota, jadwal, Public/Private). Gambar group diunggah lewat crop 16:9.',
          'Renungan, News & deskripsi Event: isi ditulis dengan editor bertoolbar (Tebal, Miring, Judul, Daftar, Kutipan; Event juga Coret, Daftar bernomor, Link) dan tab Pratinjau — sama seperti Announcement.',
          'Event → Target Audience → Pelayanan (opsional): event bisa ditujukan ke anggota pelayanan tertentu (selain sinode/cabang), dan per baris bisa dibatasi level role (mis. Koordinator level 5 ke atas = hanya role level ≥ 5) serta cabang anggota (mis. Worship ECC Bali); ＋ menambah pelayanan yang sama untuk cabang/level lain. Event hanya tampil di app & bisa diikuti anggota aktif pelayanan itu, tidak tampil di website. Label audiens di daftar/detail event: "… · Pelayanan X".',
          'Jemaat → Filter: Cabang, Zona, Homecell bisa pilih banyak; filter baru Terlibat Pelayanan (ya/tidak + level minimal, mis. 5 = level 5 ke atas), Homecell Leader, Zone Leader, Pakai Els App (sudah/belum). Export Excel (CSV) & PDF mengikuti filter + kolom Els App, Homecell Leader, Zone Leader, Level Pelayanan Tertinggi.',
          'Pengajuan Group: group yang dibuat jemaat dari Els App menunggu persetujuan. Community → Pengajuan Group (badge) → buka group → Setujui / Tolak (alasan wajib, dikirim ke pengaju). Sebelum disetujui group tidak tampil di app dan belum bisa menerima anggota. Group yang dibuat admin Group di Portal langsung aktif.',
          'Local Market: gambar sampul tampil sesuai rasio 16:9 (tidak terpotong) di kartu & detail.',
          'Jemaat: ganti / hapus foto dengan crop; Cek Duplikat menampilkan kandidat akun ganda dari pendaftaran.',
          'Announcement: halaman detail lebar penuh — 2 kolom di layar lebar (konten | penerima & pengiriman), bertumpuk di HP.',
          'Spiritual Journey → Request: saringan cabang.',
          'Message Provider → Saluran notifikasi: atur per jenis notifikasi In-app / WhatsApp / Email / Email bila tanpa WA. Gateway & OTP: statistik OTP & versi app aktif.',
          'Message Provider kini dibagi 5 tab (bisa digeser di HP): WhatsApp (penyedia, kode OTP, HP pengirim + tes per penyedia), Email (pengirim + kirim tes email), Push HP (jumlah HP aktif, keamanan + kirim tes push ke HP Anda), Saluran (tiap notifikasi lewat mana), dan Template WA (tabel per kategori dengan cari & saring; klik baris untuk mengubah isi pesan atau kirim tes WhatsApp). Tautan langsung: /dashboard/wa-config?tab=saluran.',
          'Message Provider → Email → Email yang tidak sampai: daftar dari SendGrid — Pental, Diblokir, Lapor spam, Tidak valid — dengan pesan dari server penerima, nama jemaat pemilik alamat (klik untuk membuka datanya), dan waktu. Bisa dicari. Butuh izin kunci API SendGrid "Suppressions: Read Access".',
          'CKids → Buku Hadir (Els App 2.5.2): orang tua / wali melihat tab Hadir di CKids — satu cap "HADIR" berlogo CKids untuk setiap ibadah anak & event anak yang dihadiri (dari check-in), per tahun mulai tahun anak terdaftar, dan bisa mengunduhnya sebagai PDF. Pastikan ibadah ditandai Ibadah anak dan event ditandai Event anak supaya cap muncul.',
          'Email kode / link masuk yang tidak sampai kini diberitahukan ke jemaat dengan bahasa sehari-hari: alamat tidak ada / tidak valid / ditandai spam → pesan langsung saat meminta kode; kotak masuk penuh → alamat dibuka lagi otomatis lalu dikirim ulang dengan catatan; ditolak setelah terkirim (mis. "inbox out of storage space") → app 2.5.2 menampilkan kotak merah "Email tidak sampai" di layar menunggu. Kartu "Email yang tidak sampai" menunjukkan apakah pemberitahuan langsung (Event Webhook SendGrid) sudah aktif. Membuka alamat otomatis butuh izin kunci "Suppressions: Full Access".',
          'Analitik App: rute penghubung tidak dihitung dobel, kiriman ulang dari app tidak dobel, kiriman analitik tidak masuk "total request"; nama halaman lengkap.',
          'Analitik App → tab Halaman: tabel dikelompokkan per fitur (mis. Catatan = Catatan saya + tulis + detail) — klik grup untuk melihat halamannya, atau "Buka semua". Kartu "Proporsi halaman yang sering dibuka" (selain Beranda): donat per fitur + peringkat dengan persentase dan halaman yang paling sering dibuka di tiap fitur.',
          'Pelayanan → Pendaftaran per cabang: status bawaan kini "Belum dibuka" (lihat Service).',
          'Istilah "donasi" diganti "pemberian sukarela" di Portal, app, dan website.',
          'Role Access penuh: Fulltimer tidak lagi otomatis mengelola group, homecell, katalog hadiah, atau mencari jemaat untuk check-in; approval mengikuti level Write menu masing-masing.',
          'Cabang → kolom Kota (label jam): jam tertulis "Waktu <kota>" (mis. ECC Bali → Waktu Bali; ECC Kelapa Gading → isi Jakarta). Dipakai Portal, app 2.5.1, pengingat & pesan server.',
          'Laporan Ibadah / Kehadiran: kolom baru "Scan terlambat" (sudah reservasi tapi discan > 30 menit setelah mulai), terpisah dari tamu walk-in.',
          'Announcement: penerima hanya jemaat yang sudah aktif di Els App ("Semua pemakai Els App").',
          'Badge baru: permintaan bergabung group, pengajuan group baru, homecell dengan titik lokasi salah.',
          'Developer Tools → Diagnostics → Tulisan di App: ubah label Els App 2.5.1+ tanpa build (lihat Developer Tools).',
          'Developer Tools → Diagnostics → Laporan error: kartu ringkasan (kejadian, jenis error, pengguna terdampak, error baru, platform terbanyak), grafik kejadian per hari, sebaran platform & versi app, dan tabel error (kejadian serupa yang hanya beda angka / id / URL digabung jadi satu). Tombol Unduh: ringkasan .md (per jenis error dengan contoh pesan, stack & langkah terakhir — cocok dikirim ke developer) atau tabel .csv; maks 200 jenis teratas, tanpa nomor HP pengguna.',
          'Unduhan: Manual Els App (PDF) diperbarui untuk 2.5.1 — juga dibuka dari Profil → User Manual di app.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Els App 2.5.1 (rilis berikutnya; 2.5.0 = versi di toko)',
        items: [
          'Mode Scanner: tombol rapi; angka hadir/total → Daftar Hadir (Discan petugas · Semua hadir · Belum hadir); panel info terlipat (jendela scan, ringkasan, discan saya).',
          'Jam "Waktu <kota cabang>"; event sukarela: status pemberian saya, tanpa hitung mundur; event tanpa kehadiran: tanpa Tiket Saya/QR; nominal tiket = nominal diberikan.',
          'Beranda: renungan hari ini saja; kalender: ulang tahun sendiri; CKids: tab katalog/riwayat mengikuti cabang aktif.',
          'Doa terjawab & resolusi tercapai: bagikan gambar + ayat, ajakan Beri (di detail dan di daftar); ayat pegangan resolusi cukup diketik (mis. Yoh 3:16) dan tautannya membuka Alkitab di ayat itu.',
          'Group: membuat group = pengajuan (menunggu persetujuan admin).',
          'Ajakan ECC Worship di Alkitab, Catatan, dan homecell (PIC & asisten).',
          'Popup Els App menggantikan popup sistem; pemilih tanggal Android Tanggal · Bulan · Tahun; Profil → User Manual.',
          'Daftar & onboarding tanpa jalan buntu (halaman awal bisa digulir, layar Pendaftaran berhasil, pindah ke email, pilihan Jemaat Tetap / New Comer).',
          'Banyak aturan server sudah berlaku untuk 2.5.0 — lihat dokumen Perbandingan 2.5.0 → 2.5.1.',
        ],
      },
    ],
  },
  {
    id: 'pembaruan-des-2026',
    title: 'Pembaruan Portal — Desember 2026',
    icon: Sparkles,
    summary: 'Kehadiran pelayan otomatis, rekap pendaftar & jenis batal, Walk-in (Jemaat & pengundang), Recap event, tamu → jemaat.',
    content: [
      {
        kind: 'bullet',
        title: 'Kehadiran pelayan (ibadah & event)',
        items: [
          'Pelayan yang ditugaskan di ibadah / event otomatis tercatat hadir — tidak perlu reservasi atau self check-in. Tiketnya dibuatkan sistem menjelang self check-in dibuka (ibadah: ±10 menit sebelumnya; event: 30 menit sebelum mulai), tidak memakai kursi. Melayani 3 ibadah/event = tercatat hadir di ketiganya.',
          'Tanda di Portal, laporan & export: cara check-in "Pelayanan". Di event berbayar / sukarela, pelayan yang tidak membayar sendiri ditandai "Pelayanan" (bukan "Lunas"); yang benar-benar membayar tetap "Lunas" / "Menunggu verifikasi".',
          'Pelayan ikut angka Hadir & kuota terisi. Ibadah & event anak juga berlaku — pelayan CKids tidak dihitung sebagai anak (laporan CKids, Daftar Hadir CKids, checkout/jemput) dan tidak mendapat kode jemput / point.',
          'Pelayan dibatalkan / diganti koordinator (jadwal pelayanan di app, petugas ibadah/event di Portal, pelayanan dilepas / dinonaktifkan) → tiket pelayannya otomatis dihapus. Berlaku untuk ibadah hari ini & mendatang dan event yang belum selesai; riwayat yang sudah lewat tidak diubah. Pendaftaran / pembayaran yang dibuat pelayan sendiri dikembalikan, bukan dihapus.',
          'Admin bisa menandai pelayan tidak hadir dengan membatalkan tiketnya di Portal — sistem tidak mengubahnya lagi. Lebih baik: hapus orangnya dari jadwal pelayanan.',
          'Kehadiran per orang juga menghitung tugas pelayanan: Butuh Followup, streak & "hadir tahun ini" di Els App, retensi Laporan Ibadah, leaderboard homecell, Forecast, dan syarat New Comer → Jemaat Tetap.',
          'Laporan Ibadah → Tim pelayanan: petugas (orang berbeda), tugas (1 orang × 1 pertemuan × 1 pelayanan), dan Total di lokasi (hadir + pelayan tanpa check-in, tanpa dobel). Baris Total per minggu = orang berbeda di semua ibadah pekan itu. Laporan Event & Recap: "Pelayan bertugas" = orang berbeda.',
          'Data lama (November–Desember 2026) sudah dikonsolidasikan: pelayan di ibadah & event yang sudah lewat ikut tercatat hadir.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Els App — Catatan Keuangan (tidak ada di Portal)',
        items: [
          'Jemaat bisa mencatat pemasukan & pengeluaran di Els App versi terbaru (Profil → Catatan Keuangan, juga akses cepat di halaman Keluarga): dompet Pribadi atau Keluarga, kategori (bisa ditambah), cari & filter, laporan bulanan/tahunan, pilihan mata uang per dompet.',
          'Data ini PRIBADI: tidak ada menu Portal, dan admin, Fulltimer, maupun Elsa tidak bisa membukanya — termasuk lewat mode Simulasi Els App. Bila jemaat bertanya, jelaskan cara pakainya saja.',
          'Dompet Keluarga hanya terlihat oleh anggota keluarga yang diundang (punya akun Els App) dan menerima undangan. Anggota yang keluar tidak menghapus transaksi yang sudah dicatat.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Chat (Broadcast → Chat)',
        items: [
          'Ruang chat otomatis untuk homecell, pelayanan (per cabang + Semua cabang), dan group; chat dengan petugas untuk konseling, prayer request (termasuk pengirim anonim), Kabar Jemaat, Tanya PIC homecell (hanya jemaat yang bertanya & pemimpin homecell, tanpa asisten), dan Kritik & saran. Jemaat memakai Els App 2.5.2 (ikon Chat di sebelah lonceng). Tanpa pesan pribadi antar-jemaat; anak < 13 tahun & tamu tidak ikut.',
          'Di Portal: buka percakapan Anda, balas Kritik & saran / Kabar Jemaat tanpa homecell sebagai "Admin ECC", buat Ruang admin (+ Ruang) dan pesan ke admin lain (Admin). Kirim teks, gambar, voice note.',
          'Tab Laporan (Role Access "Chat — Laporan & Pengaturan"): pesan yang dilaporkan + 10 pesan sekitarnya → Hapus pesan / Peringatkan / Keluarkan dari ruang / Abaikan. Tab Pengaturan: saklar darurat (matikan chat tanpa update app) & batas ukuran gambar / voice note.',
          'Ubah pesan: pesan teks sendiri bisa diubah kapan saja (app: tekan lama → Ubah pesan; Portal: tombol Ubah, Enter simpan, Esc batal). Penerima melihat tanda "diedit" beserta jamnya; isi lama tidak disimpan. Gambar & voice note tidak bisa diubah — hapus lalu kirim ulang. Hapus: pesan sendiri, moderator semua pesan.',
          'Kritik & saran / Kabar Jemaat tanpa homecell: jemaat bisa memulai chat dengan admin; pesannya masuk ke menu Chat (tab Pribadi) bagi pemegang menu Kritik & Saran / Kabar Jemaat yang juga punya akses menu Chat.',
          'Chat keluarga: jemaat membuatnya sendiri dari Els App (Profil → Keluarga → Chat keluarga) dengan anggota keluarga yang sudah memakai Els App; anak < 13 tahun hanya bila ditambahkan orang tua / wali. Tidak ada pengaturan di Portal; admin hanya melihat pesan yang dilaporkan.',
          'Berikan Role Access menu Chat & Chat — Laporan & Pengaturan (menu baru).',
        ],
      },
      {
        kind: 'bullet',
        title: 'Push notifikasi (Broadcast → Push Notifikasi)',
        items: [
          'Mulai Els App 2.5.2, notifikasi lonceng juga dikirim sebagai push ke HP jemaat (walau app tertutup). Atur per jenis di WhatsApp Config → Saluran notifikasi, kolom Push (bawaan mengikuti In-app; jenis bergembok isinya dibuat umum di layar kunci).',
          'Renungan / News: di form, saat Status terbit = Terbitkan sekarang atau Terbitkan otomatis, centang "Kirim push notifikasi saat terbit" → push ke HP jemaat di cabang konten (global = semua cabang). Terbit otomatis tengah malam → push dikirim mulai pukul 06.00 waktu cabang.',
          'Pemberitahuan otomatis (Els App 2.5.2, bisa diatur per jenis di Saluran notifikasi): Ibadah ditiadakan (reservasi tanggal itu ikut batal), Jadwal / lokasi event berubah, Pemberian / pembayaran event diterima atau dibatalkan panitia, Acara online dibuka; pengingat Besok Anda melayani (pelayan), Besok pertemuan homecell, dan Pengingat konseling (±24 jam). Pengingat H-1 dikirim mulai pukul 17.00 waktu cabang.',
          'Kirim push langsung: Broadcast → Push Notifikasi → isi judul & isi (teks biasa, judul ≤ 60 & isi ≤ 180 karakter), pilih tujuan saat diketuk, gambar, penerima (sama dengan Announcement: semua pemakai Els App atau saring cabang / area / homecell / jemaat), lalu Kirim atau Jadwalkan. Coba dulu dengan "Kirim tes ke HP saya". Riwayat menampilkan jumlah HP terkirim & dibuka.',
          'Event: saat membuat / mengubah event dan mencentang "Publish event sekarang", centang "Kirim push notifikasi ke jemaat" untuk mengabarkan event baru ke HP jemaat yang bisa melihat event itu.',
          'Announcement: centang kanal "Kirim juga sebagai push". Menu Push Notifikasi perlu diberi Role Access (menu baru).',
          'Angka di ikon Els App (iPhone) = notifikasi lonceng + chat yang belum dibaca, dan ikut turun walau dibaca di HP lain atau Portal. Android: tergantung launcher HP, diperbarui saat app dibuka.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Penanda ungu "Els App 2.5.2"',
        items: [
          'Menu atau bagian Portal bertanda ungu "Els App 2.5.2" (ikon HP) = fitur yang bagian jemaatnya baru ada di Els App 2.5.2: Kabar Jemaat, profil konselor di app, voice note doa dari pendoa, push notifikasi, chat, lampiran event (tab Lampiran), dan jenis event Online / Hybrid (link acara online). Portal sudah bisa dipakai, tetapi jemaat dengan app lama belum bisa memakai / melihatnya sampai memperbarui.',
          'Penanda hilang sendiri setelah versi 2.5.2 dipublikasikan untuk Android dan iOS di menu App Versions.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Kabar Jemaat (People → Kabar Jemaat)',
        items: [
          'Jemaat mengabarkan sakit, duka, atau melahirkan dari Els App versi terbaru (Profil → Keluarga → Kabarkan ke gereja). Kabar otomatis sampai ke pastor zona, PIC zona, pemimpin & anggota homecell (anggota bisa dimatikan oleh jemaat untuk kabar sensitif).',
          'Jemaat yang belum punya homecell: kabar masuk ke halaman ini (tab Tanpa homecell, badge di menu). Buka kabar → Teruskan ke pastor / PIC zona (cari nama), lalu tandai Sudah didoakan / Sudah dikunjungi, kirim catatan untuk keluarga, atau Tutup kabar.',
          'Kabar Jemaat ditutup otomatis bila tanpa kegiatan: Sakit / Melahirkan / Lainnya 30 hari, Duka 14 hari sejak kegiatan terakhir (kirim, didoakan / dikunjungi / catatan, diteruskan, diperpanjang). Pelapor & pendamping diingatkan 3 hari sebelumnya; tombol Perpanjang di detail kabar (app & Portal) memulai hitungan lagi.',
          'Data sensitif: hanya admin dengan Role Access menu Kabar Jemaat (atur di Role Access — menu baru). Tidak tampil di laporan umum maupun Elsa.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Konseling — profil konselor',
        items: [
          'People → Konseling → Pengaturan konselor kini punya bagian Profil konselor dan Bidang keahlian.',
          'Profil konselor: klik kartu konselor → isi nama dengan gelar (mis. "Ps. Mario Yanuardo, S.Kom., M.A."), profesi (Konselor / Psikolog / …), dan centang bidang keahlian. Foto memakai foto profil jemaat. Kartu bertanda "Profil belum lengkap" bila ada yang kosong. Konseling → Pengaturan konselor kini dibagi tiga bagian (Profil konselor · Sumber konselor · Bidang keahlian). Di kartu konselor ada saklar Tampil ke jemaat (langsung tersimpan; cakupan cabang diatur di jendela profil). Daftar profil bisa dicari dan disaring per status tampil, cabang, profesi, dan bidang keahlian (termasuk "Belum diisi" untuk menemukan profil yang belum lengkap).',
          'Bidang keahlian: daftar baku (sudah terisi dari daftar konselor ECC) — tambah, klik nama untuk mengganti, nonaktifkan, atau hapus.',
          'Saat menugaskan konselor, pilihan menampilkan nama bergelar, profesi & bidang. Ada kotak cari (nama, gelar, profesi, cabang, keahlian) serta saringan profesi dan bidang keahlian — jumlah yang cocok tampil di bawahnya ("Hapus filter" untuk mengembalikan). Jemaat di Els App versi terbaru melihat profil konselornya di detail pengajuan.',
          'Tampilkan ke jemaat (Els App 2.5.2): di modal profil centang "Tampilkan ke jemaat", lalu pilih Semua cabang atau Cabang tertentu. Konselor itu muncul di tab "Konselor Kami" di halaman Konseling untuk jemaat di cabang tersebut (tab muncul bila ada konselor yang ditampilkan) — hanya informasi; jemaat tidak memilih, penugasan tetap dari Portal. Konselor juga melihat dirinya sendiri di daftar itu (bisa dipakai untuk mengecek). Kartu konselor menunjukkan status tampil. Bawaan: tidak ditampilkan — bila jemaat belum melihat konselor, pastikan saklarnya hijau dan cakupan cabangnya benar.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Prayer Request — voice note & WhatsApp',
        items: [
          'Voice note (rekaman suara) dikirim oleh PENDOA (petugas doa yang ditugaskan) untuk jemaat yang meminta doa — dari Els App 2.5.2: Doa → tugas doa → bagian "Voice note doa untuk jemaat" → rekam → Kirim. Bisa diganti atau dihapus. Tanpa batas durasi (ukuran file maks 20 MB ≈ 80 menit). Jemaat yang meminta doa tidak merekam voice note.',
          'Jemaat mendapat notifikasi "Pendoa mengirim voice note untuk Anda" dan mendengarkannya di detail doanya (Els App 2.5.2). Jemaat dengan Els App lama melihat keterangan di catatan pendoa untuk memperbarui app.',
          'Admin bisa memutar voice note pendoa di detail prayer request Portal (tanda "Voice note pendoa" di daftar). Voice note dari pengirim yang terlanjur direkam sebelum perubahan ini tetap bisa diputar admin (label "fitur lama"). Rekaman ikut terhapus bila doa dihapus.',
          'Tombol WhatsApp untuk chat langsung ke pengirim tampil di app petugas doa dan di Portal bila pengirim punya nomor HP — disembunyikan untuk doa anonim.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Jemaat — aksi massal (aktifkan / nonaktifkan / hapus permanen)',
        items: [
          'Di daftar Jemaat, centang baris satu per satu, atau centang kotak di judul kolom untuk memilih SEMUA jemaat sesuai filter & pencarian yang aktif (bisa dikurangi dengan menghapus centang baris tertentu). Pilihan hilang saat filter diubah.',
          'Bar aksi muncul di atas tabel: Aktifkan, Nonaktifkan, Hapus permanen. Popup menampilkan daftar jemaat terpilih + peringatan; centang "Saya sudah memeriksa", ketik HAPUS (khusus hapus), lalu masukkan master password (sama dengan menu Credential).',
          'Nonaktifkan: jemaat yang sedang login dikeluarkan dari Els App / Portal; data tetap ada dan bisa diaktifkan lagi. Hapus permanen tidak bisa dibatalkan — jemaat yang masih dipakai di data lain gagal dihapus dan dilaporkan (nonaktifkan saja).',
          'Maksimal 2.000 jemaat sekali proses. Akun Anda sendiri & admin pengaman Role Access selalu dilewati. Aktifkan/Nonaktifkan butuh akses ubah menu Jemaat, Hapus butuh akses hapus. Semua tercatat di Audit Log.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Rekap pendaftar & jenis batal',
        items: [
          'Total pendaftar = yang masih terdaftar + yang batal otomatis karena tidak hadir (Auto Ketidakhadiran). Batal Mandiri (dibatalkan sendiri sebelum acara) & Dibatalkan Admin tidak dihitung.',
          'Kehadiran = hadir ÷ kuota (event) / jumlah kursi (ibadah); tanpa kuota → ÷ total pendaftar. Hadir = daftar lebih dulu + walk-in.',
          'Tiap peserta yang batal berlabel Auto Ketidakhadiran / Batal Mandiri / Dibatalkan Admin + waktu batal — di detail event, Kehadiran ibadah, dan export Excel/PDF. Data lama sudah diklasifikasikan ulang.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Walk-in & tamu',
        items: [
          'Detail event → Walk-in: kategori Jemaat / New Comer / Visitor. Jemaat = data yang diisi langsung jadi jemaat (bukan tamu) di cabang event, pilih Jemaat Tetap atau New Comer (role mengikuti Onboarding Config). No HP + nama yang sudah terdaftar memakai data lama.',
          'Pengundang (opsional): cari jemaat berdasarkan nama (tamu masuk "Tamu Saya" pengundang & dihitung di Top pembawa jiwa baru) atau ketik nama bebas. Tampil "diajak …" di daftar peserta, Walk-In, export, dan daftar hadir scanner petugas.',
          'Kategori tamu (Visitor ↔ New Comer) bisa diubah langsung dari detail event & Kehadiran ibadah.',
          'Tamu → status baru "Tidak tergabung di ECC" (mis. jemaat gereja lain / tidak berminat): diatur manual, tidak berubah otomatis walau tamu hadir lagi (kecuali mendaftar Els App / dijadikan jemaat), tidak menerima Announcement, tidak masuk antrean follow-up.',
          'Broadcast → Announcement → Penerima → Saring: pilihan Tamu (New Comer / Visitor) — tamu menerima hanya lewat WhatsApp (kanal WhatsApp wajib dicentang), mengikuti saringan Cabang bila diisi; satu nomor hanya dikirimi sekali. Laporan penerima memberi label "Tamu · New Comer / Visitor".',
          'Jemaat: pencarian ikut menampilkan tamu yang sudah memakai Els App; di profil tamu ada tombol "Jadikan jemaat" (Jemaat Tetap / New Comer). Cek Duplikat: tombol "Satukan riwayat tamu" bila pendaftar baru ternyata pernah tercatat sebagai tamu.',
          'Tamu yang mendaftar Els App dengan nomor & nama yang sama otomatis menjadi jemaat dengan riwayatnya.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Lainnya',
        items: [
          'Detail jemaat → "Simulasi di Els App" (hanya untuk Role Access "Simulasi Els App", tim perbaikan): membuka Els App web di tab baru sebagai jemaat itu — melihat persis yang dilihat jemaat. Hanya lihat (semua perubahan ditolak, termasuk tanda "sudah dibaca"), tidak ada WhatsApp / email / notifikasi ke jemaat, berlaku 30 menit, terpisah dari login Els App web Anda, dan tercatat di Audit Log (mulai & selesai). Syarat: jemaat sudah punya akun Els App & selesai pendaftaran.',
          'Detail event → tab Recap: gambar ringkasan untuk jemaat (16:9 / 9:16) — lihat bagian Ibadah & Event.',
          'Detail event & daftar peserta rapi di HP (nama + status satu baris, tombol aksi rata kanan, judul & alamat tidak terpotong).',
          'Daftarkan jemaat ke event dari Portal tidak dibatasi kuota.',
          'Detail cabang → tab Event: angka sama dengan Laporan Event — total pendaftar termasuk Auto Ketidakhadiran, kehadiran dibanding kuota, hadir walk-in, rincian batal (Auto Ketidakhadiran / Batal Mandiri / Dibatalkan Admin), semua event di periode (bukan hanya 10 teratas). Event milik cabang dihitung semua pesertanya; event sinode/umum hanya peserta dari cabang itu. Tab Ibadah: kotak Rekap Pendaftar Ibadah (termasuk pelayan). Tampilan HP dirapikan (kartu event, tabel bisa digeser).',
          'CKids point: penukaran hadiah & beri point manual aman bila dilakukan bersamaan (saldo & stok tidak bisa minus, tidak tercatat dobel). Foto katalog & riwayat di app memakai thumbnail (scroll lebih ringan di Android).',
          'Ulasan tiket: keluarga / pengajak tamu boleh memberi ulasan di tiket anggotanya (satu ulasan per tiket) — tampil di Els App build berikutnya.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Els App — build berikutnya',
        items: [
          'Tiket pelayan: kotak "Anda melayani di ibadah/event ini · Kehadiran dicatat otomatis" tanpa tombol geser check-in (app yang sekarang: tiket langsung "Sudah hadir"; tiket event sudah berlabel "Anda melayani di event ini").',
          'Scanner petugas: label "Pelayanan" di daftar hadir.',
          'Kartu ulasan di tiket keluarga ("Ulasan untuk …").',
        ],
      },
    ],
  },
  {
    id: 'profile',
    title: 'Profil & Keamanan',
    icon: Shield,
    summary: 'Manage avatar, metode login, dan sign out semua sesi.',
    content: [
      {
        kind: 'menu-card',
        href: '/dashboard/profile',
        label: 'Profil & Keamanan',
        description: 'Foto avatar + info role + metode login (kode WhatsApp / email) + sign out session.',
      },
      {
        kind: 'steps',
        title: 'Ganti foto avatar',
        items: [
          'Buka Profil & Keamanan via bottom dock (icon user paling kanan).',
          'Klik "Ganti Avatar" di kanan atas header — pilih file (JPG/PNG/WebP).',
          'Foto auto-resize ke 1024px WebP + tampil langsung di header.',
        ],
      },
      {
        kind: 'bullet',
        title: 'Metode login',
        items: [
          'Kode WhatsApp — kode 6 digit ke no HP terdaftar (Resmi.ID → Fonnte).',
          'Kode email — kode 6 digit ke email profil (berlaku 10 menit); dipakai otomatis saat WhatsApp gangguan.',
          'Kode masuk sementara dari admin cabang — jalan terakhir saat WhatsApp & email sama-sama gangguan.',
        ],
      },
      {
        kind: 'steps',
        title: 'Sign out',
        items: [
          'Sign Out (session ini) — button brand-orange di header profile. Terminate cuma browser/device saat ini.',
          'Logout dari Semua Sesi — button merah di card Sesi Keamanan. Revoke SEMUA refresh token di semua device (mobile + browser lain). Perlu OTP ulang di tiap device.',
          'Kalau Sign Out di 1 device, refresh token device lain TETAP aktif. Untuk terminate all, pakai opsi kedua.',
        ],
      },
      {
        kind: 'tip',
        text: 'Kalau device Anda hilang / dicuri, langsung "Logout dari Semua Sesi" — refresh token di device tsb ter-revoke, aman.',
      },
    ],
  },
  {
    id: 'shortcuts',
    title: 'Tips & Shortcuts',
    icon: Lightbulb,
    summary: 'Tips singkat untuk pengguna power.',
    content: [
      {
        kind: 'bullet',
        items: [
          'Klik nama di tabel = navigasi ke halaman detail. Klik icon pencil = quick edit modal.',
          'Filter tabel: sebagian besar list page punya search bar + filter dropdown. Pencarian debounced 300ms.',
          'Audit log = single source of truth untuk "siapa ngubah apa kapan". Filter by action (CREATE/UPDATE/DELETE/LOGIN), resource, range tanggal.',
          'Server Health page auto-refresh setiap 5 detik. Bisa di-disable kalau preserve quota network.',
          'Setiap grup di sidebar bisa di-collapse. State persistent di localStorage browser.',
          'Tanya Elsa (dashboard Elsa) kalau perlu quick data — dia bisa akses 30 entity DB via dynamic query. Contoh: "berapa jemaat aktif di ECC Bandung?"',
          'Calendar view di Ibadah lebih cocok untuk planning visual. List view lebih cocok untuk bulk edit.',
          'Bulk import CSV punya dry-run mode — selalu preview dulu sebelum commit.',
          'Untuk troubleshooting masalah production, buka Server Health → expand kategori sesuai gejala.',
        ],
      },
    ],
  },
  {
    id: 'faq',
    title: 'FAQ — Pertanyaan Umum',
    icon: HelpCircle,
    summary: 'Jawaban untuk masalah umum.',
    content: [
      {
        kind: 'paragraph',
        text: 'Q: Saya lupa nomor HP / nomor saya ganti. Bagaimana login?',
      },
      {
        kind: 'paragraph',
        text: 'A: Hubungi admin sinode (Fulltimer dengan akses Jemaat menu) untuk update nomor HP Anda di portal. Setelah update, login dengan nomor baru via OTP.',
      },
      {
        kind: 'paragraph',
        text: 'Q: OTP tidak datang ke WhatsApp.',
      },
      {
        kind: 'paragraph',
        text: 'A: Cek (1) WhatsApp aktif & punya internet, (2) nomor Anda di portal sudah benar beserta kode negaranya (mis. +62…, +65…), (3) Fonnte gateway aktif (cek Server Health → Env config → Fonnte). Cooldown OTP 60 detik antar request — tunggu sebelum retry.',
      },
      {
        kind: 'paragraph',
        text: 'Q: Saya tidak bisa lihat menu tertentu di sidebar.',
      },
      {
        kind: 'paragraph',
        text: 'A: Sidebar filter berdasarkan RBAC role Anda. Hubungi admin untuk minta akses ke menu yang dibutuhkan. Admin set akses di Role Access page.',
      },
      {
        kind: 'paragraph',
        text: 'Q: WA OTP tidak sampai — bagaimana login?',
      },
      {
        kind: 'paragraph',
        text: 'A: Pakai backup magic link email di halaman login → klik "Login via Email" → isi email jemaat Anda → cek inbox untuk link 15-menit. Kalau email juga tidak terdaftar, hubungi admin/superadmin ECC.',
      },
      {
        kind: 'paragraph',
        text: 'Q: Jemaat saya keluar dari gereja dan minta data dihapus.',
      },
      {
        kind: 'paragraph',
        text: 'A: Jemaat bisa self-deactivate via mobile app (Menu → Hapus Akun). Akun di-set isActive=false (soft delete) — data historis kehadiran/event/donasi tetap untuk catatan gereja, tapi user tidak bisa login lagi + tidak muncul di lookup mobile. Untuk reaktivasi, admin toggle isActive=true di detail jemaat.',
      },
    ],
  },
];

