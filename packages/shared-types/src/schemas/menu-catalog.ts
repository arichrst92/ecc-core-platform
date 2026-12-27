/**
 * Menu catalog — daftar semua menu di portal yang bisa di-atur akses-nya
 * lewat RBAC. Dipakai oleh:
 *   - Backend: validasi `menuKey` di endpoint menu-access.
 *   - Frontend: sidebar filter + halaman manage Role Access.
 *
 * Setiap entry punya:
 *   - key: identifier stabil untuk RoleMenuAccess.menuKey
 *   - label: untuk display
 *   - href: route portal (untuk sidebar)
 *   - group: header grup di sidebar (null = top-level)
 *
 * Saat tambah menu baru, daftarkan di sini DAN tambahkan kode key-nya ke
 * INSERT backfill di migration `20260519200000_rbac_menu_access`.
 */
import { z } from 'zod';

export interface MenuItem {
  key: string;
  label: string;
  href: string;
  group: string | null;
  /**
   * Izin tambahan di dalam halaman menu lain (bukan halaman sendiri), mis.
   * "Verifikasi Pembayaran Event" di halaman Event. Tidak dipakai untuk
   * mencocokkan halaman (MenuGate) dan tidak tampil sebagai menu.
   */
  parent?: string;
  /**
   * Keterangan approval di halaman Role Access: apa yang bisa disetujui/diproses
   * dengan level Write di menu ini (Read = hanya melihat antrian).
   */
  approval?: string;
}

export const MENU_CATALOG: MenuItem[] = [
  // Top-level (selalu visible kalau user login + canAccessPortal=true).
  // 'dashboard' tetap di-list di RBAC supaya konsisten, walau biasanya
  // semua role yg boleh masuk portal punya akses ke dashboard.
  { key: 'dashboard', label: 'Dashboard', href: '/dashboard', group: null },
  // Forecast — pertumbuhan jemaat & prediksi (dock: di sebelah Elsa).
  { key: 'forecast', label: 'Forecast', href: '/dashboard/forecast', group: null },
  // Peta pin cabang gereja & homecell (di samping Elsa).
  { key: 'map-view', label: 'Map View', href: '/dashboard/map', group: null },

  // Gereja
  { key: 'sinode', label: 'Gereja', href: '/dashboard/sinode', group: 'Gereja' },
  { key: 'cabang', label: 'Cabang Gereja', href: '/dashboard/cabang', group: 'Gereja' },

  // Service
  { key: 'ibadah', label: 'Ibadah', href: '/dashboard/ibadah', group: 'Service' },
  { key: 'kategori-ibadah', label: 'Kategori Ibadah', href: '/dashboard/kategori-ibadah', group: 'Service' },
  { key: 'pelayanan', label: 'Pelayanan', href: '/dashboard/pelayanan', group: 'Service', approval: 'Write juga = mengatur jadwal pelayanan semua cabang' },
  { key: 'ministry-join-requests', label: 'Permintaan Volunteer', href: '/dashboard/pelayanan/join-requests', group: 'Service', approval: 'Write = setujui / tolak permintaan bergabung pelayanan (semua pelayanan & cabang)' },
  { key: 'kehadiran', label: 'Kehadiran', href: '/dashboard/kehadiran', group: 'Service' },
  { key: 'laporan-ibadah', label: 'Laporan Ibadah', href: '/dashboard/laporan-ibadah', group: 'Service' },

  // People
  { key: 'jemaat', label: 'Jemaat', href: '/dashboard/jemaat', group: 'People', approval: 'Write juga = memproses Cek Duplikat jemaat' },
  { key: 'simulasi-app', label: 'Simulasi Els App', href: '/dashboard/jemaat#simulasi', group: 'People', parent: 'jemaat', approval: 'Read = tombol "Simulasi di Els App" di detail jemaat: membuka Els App web sebagai jemaat itu (hanya lihat, 30 menit, tercatat di Audit Log). Hanya untuk tim perbaikan terpercaya.' },
  { key: 'role-jemaat', label: 'Role Jemaat', href: '/dashboard/role', group: 'People' },
  { key: 'tipe-relasi', label: 'Relasi Jemaat', href: '/dashboard/tipe-relasi', group: 'People' },
  { key: 'feedback', label: 'Kritik & Saran', href: '/dashboard/feedback', group: 'People', approval: 'Write = membalas & mengubah status kritik / saran' },
  { key: 'tamu', label: 'Tamu', href: '/dashboard/tamu', group: 'People', approval: 'Write = mengatur status & petugas follow-up tamu' },
  { key: 'prayer-request', label: 'Prayer Request', href: '/dashboard/prayer-request', group: 'People', approval: 'Write = menugaskan petugas doa & menandai sudah didoakan' },
  { key: 'kabar-jemaat', label: 'Kabar Jemaat', href: '/dashboard/kabar-jemaat', group: 'People', approval: 'Read = lihat kabar jemaat (sakit / duka / melahirkan, data sensitif) · Write = teruskan ke pastor, tandai didoakan / dikunjungi, tutup kabar' },
  { key: 'konseling', label: 'Konseling', href: '/dashboard/konseling', group: 'People', approval: 'Read = lihat permintaan & isi konseling (data sensitif) · Write = tugaskan konselor, batalkan, atur pelayanan konselor' },
  { key: 'bible365', label: 'Bible 365', href: '/dashboard/bible365', group: 'People' },

  // Community
  { key: 'homecell-area', label: 'Zona', href: '/dashboard/homecell-area', group: 'Community' },
  { key: 'homecell', label: 'Homecell', href: '/dashboard/homecell', group: 'Community' },
  { key: 'homecell-approval', label: 'Approval Homecell & Zona (cabang sendiri)', href: '/dashboard/homecell-approval', group: 'Community', approval: 'Write = setujui / tolak pengajuan buat, ubah & hapus homecell dan zona dari Portal untuk cabang jemaat ini sendiri. Perubahan approver langsung tersimpan. Read = lihat daftar pengajuan cabang sendiri.' },
  { key: 'homecell-approval-all', label: 'Approval Homecell & Zona (semua cabang)', href: '/dashboard/homecell-approval', group: 'Community', parent: 'homecell-approval', approval: 'Write = setujui / tolak pengajuan homecell & zona dari semua cabang. Perubahan approver langsung tersimpan.' },
  { key: 'homecell-material', label: 'Homecell Material', href: '/dashboard/homecell-material', group: 'Community' },
  { key: 'group', label: 'Group', href: '/dashboard/group', group: 'Community', approval: 'Write juga = setujui / tolak permintaan bergabung group' },

  // Movement
  { key: 'event', label: 'Event', href: '/dashboard/event', group: 'Movement' },
  { key: 'event-payment', label: 'Verifikasi Pembayaran Event', href: '/dashboard/event#verifikasi', group: 'Movement', parent: 'event', approval: 'Write = approve / tolak bukti transfer & menandai lunas — event ber-nominal tetap (di halaman Event). Event sukarela punya akses sendiri.' },
  { key: 'event-payment-sukarela', label: 'Verifikasi Pemberian Sukarela', href: '/dashboard/event#verifikasi-sukarela', group: 'Movement', parent: 'event', approval: 'Write = approve / tolak bukti transfer & mengubah status pemberian — event sukarela (nominal bebas). Untuk mencocokkan nominal perlu juga "Lihat Nominal Pemberian Sukarela".' },
  { key: 'event-nominal', label: 'Lihat Nominal Pemberian Sukarela', href: '/dashboard/event#nominal', group: 'Movement', parent: 'event', approval: 'Read = melihat siapa memberi berapa di event sukarela (detail event, Pembayaran, export Excel/PDF, Laporan Event, profil jemaat, Elsa). Tanpa akses ini nominal per orang disembunyikan.' },
  { key: 'laporan-event', label: 'Laporan Event', href: '/dashboard/laporan-event', group: 'Movement' },
  { key: 'visit', label: 'Visit', href: '/dashboard/visit', group: 'Movement' },
  { key: 'spiritual-journey', label: 'Spiritual Journey', href: '/dashboard/spiritual-journey', group: 'Movement' },
  // Approval (2026-11): antrian persetujuan punya akses sendiri — read = lihat, write = setujui/tolak.
  { key: 'spiritual-journey-request', label: 'Request Spiritual Journey', href: '/dashboard/spiritual-journey/request', group: 'Movement', approval: 'Write = setujui / tolak request tahap dari app' },
  { key: 'local-business', label: 'Local Market', href: '/dashboard/local-business', group: 'Movement' },

  // Broadcast
  { key: 'news', label: 'News', href: '/dashboard/news', group: 'Broadcast' },
  { key: 'renungan', label: 'Renungan', href: '/dashboard/renungan', group: 'Broadcast' },
  { key: 'ecc-worship', label: 'ECC Worship', href: '/dashboard/worship', group: 'Broadcast' },
  { key: 'video-channel', label: 'Video Channel', href: '/dashboard/video-channel', group: 'Broadcast' },
  { key: 'announcement', label: 'Announcement', href: '/dashboard/announcement', group: 'Broadcast' },
  { key: 'chat', label: 'Chat', href: '/dashboard/chat', group: 'Broadcast', approval: 'Read = buka Chat di Portal (percakapan sendiri & percakapan petugas sesuai menu) · Write = buat ruang admin & pesan antar-admin' },
  { key: 'chat-moderasi', label: 'Chat — Laporan & Pengaturan', href: '/dashboard/chat?tab=laporan', group: 'Broadcast', approval: 'Read = lihat laporan pesan (isi pesan yang dilaporkan + 10 pesan sekitarnya) · Write = tindak laporan, saklar darurat chat & batas ukuran file' },
  { key: 'push-notifikasi', label: 'Push Notifikasi', href: '/dashboard/push-notifikasi', group: 'Broadcast', approval: 'Read = lihat riwayat push · Write = kirim / jadwalkan push ke HP jemaat (Els App 2.5.2+)' },
  { key: 'universal-form', label: 'Universal Form', href: '/dashboard/universal-form', group: 'Broadcast' },
  { key: 'menu-addon', label: 'Menu Add-on (cabang sendiri)', href: '/dashboard/menu-addon', group: 'Broadcast', approval: 'Read = lihat menu add-on Akses Cepat · Write = buat / ubah menu add-on untuk cabang jemaat ini sendiri · Delete = hapus (Els App 2.5.3+)' },
  { key: 'menu-addon-all', label: 'Menu Add-on (semua cabang)', href: '/dashboard/menu-addon', group: 'Broadcast', parent: 'menu-addon', approval: 'Write = buat / ubah menu add-on untuk cabang mana pun atau semua cabang · Delete = hapus' },

  // Developer Tools / Access Control
  { key: 'api-key', label: 'API Keys', href: '/dashboard/api-key', group: 'Developer Tools' },
  { key: 'audit-log', label: 'Audit Log', href: '/dashboard/audit-log', group: 'Developer Tools' },
  { key: 'role-access', label: 'Role Access', href: '/dashboard/role-access', group: 'Developer Tools' },
  { key: 'maintenance', label: 'Maintenance', href: '/dashboard/maintenance', group: 'Developer Tools' },
  { key: 'server-health', label: 'Server Health', href: '/dashboard/server-health', group: 'Developer Tools' },
  { key: 'analitik', label: 'Analitik App', href: '/dashboard/analitik', group: 'Developer Tools' },
  { key: 'credential', label: 'Credential', href: '/dashboard/credential', group: 'Developer Tools' },
  { key: 'diagnostics', label: 'Diagnostics', href: '/dashboard/diagnostics', group: 'Developer Tools' },
  { key: 'shiftsoft-sync', label: 'Shiftsoft Sync', href: '/dashboard/shiftsoft-sync', group: 'Developer Tools' },
  { key: 'tech-docs', label: 'Technical Documentation', href: '/dashboard/tech-docs', group: 'Developer Tools' },
  { key: 'dev-download', label: 'Download', href: '/dashboard/dev-download', group: 'Developer Tools' },
  { key: 'api-access', label: 'API Access', href: '/dashboard/api-access', group: 'Developer Tools' },
  { key: 'it-minister-team', label: 'Team IT Minister', href: '/dashboard/it-minister-team', group: 'Developer Tools' },
  { key: 'wa-config', label: 'Message Provider', href: '/dashboard/wa-config', group: 'Developer Tools' },
  // External subdomain apps — buka new tab; login SSO via cookie shared di .eccchurch.global
  // ops-tickets tetap di catalog (RBAC row tidak hilang) tapi menu disembunyikan
  // dari sidebar + bottom-dock sampai apps/operations dibangun (2026-10-11).
  { key: 'ops-tickets', label: 'Operations Tickets (segera)', href: '/operations', group: 'Developer Tools' },
  { key: 'planning-backlog', label: 'Ticketing Tools', href: '/planning', group: 'Developer Tools' },

  // CKids (Modul 28) — gift stall di subdomain ckids.eccchurch.global,
  // hadiah master data di portal.
  { key: 'hadiah', label: 'Katalog Hadiah', href: '/dashboard/hadiah', group: 'CKids' },
  { key: 'gift-stall', label: 'Gift Stall (CKids)', href: 'https://ckids.eccchurch.global', group: 'CKids' },
  { key: 'data-anak', label: 'Data Anak', href: '/dashboard/data-anak', group: 'CKids' },
  { key: 'ckids-access', label: 'Akses CKids', href: '/dashboard/ckids-access', group: 'CKids' },

  // Website — CMS untuk landing site eccchurch.global
  { key: 'website-content', label: 'Konten Website', href: '/dashboard/website/content', group: 'Website' },

  // App Settings — content untuk mobile app (legal, version)
  // Compliance — SOP kepatuhan per negara & kiriman backup off-site
  { key: 'compliance-sop', label: 'SOP Compliance', href: '/dashboard/compliance/sop', group: 'Compliance' },
  { key: 'compliance-ropa', label: 'Catatan Pemrosesan & Risiko', href: '/dashboard/compliance/pemrosesan', group: 'Compliance' },
  { key: 'compliance-backup', label: 'Kirim Backup Bulanan', href: '/dashboard/compliance/backup-email', group: 'Compliance' },

  { key: 'legal', label: 'Legal Docs', href: '/dashboard/legal', group: 'App Settings' },
  { key: 'app-version', label: 'App Versions', href: '/dashboard/app-version', group: 'App Settings' },
  { key: 'maintenance-mode', label: 'Maintenance Mode', href: '/dashboard/maintenance-mode', group: 'App Settings' },
  { key: 'onboarding-config', label: 'Onboarding Config', href: '/dashboard/onboarding-config', group: 'App Settings' },
];

export const MENU_KEYS = MENU_CATALOG.map((m) => m.key) as readonly string[];

/** Zod schema untuk validate `menuKey` di endpoint backend. */
export const menuKeySchema = z.enum(MENU_KEYS as [string, ...string[]]);

/** Bentuk akses per menu (3 level boolean). */
export interface MenuAccessLevels {
  canRead: boolean;
  canWrite: boolean;
  canDelete: boolean;
}

export const menuAccessLevelsSchema = z.object({
  canRead: z.boolean(),
  canWrite: z.boolean(),
  canDelete: z.boolean(),
});

/** Map menuKey → access levels (untuk resolved access user). */
export type ResolvedMenuAccess = Record<string, MenuAccessLevels>;

/** Helper di FE/BE: cek apakah user punya akses tertentu ke menu. */
export function hasMenuAccess(
  resolved: ResolvedMenuAccess,
  menuKey: string,
  level: 'read' | 'write' | 'delete' = 'read',
): boolean {
  const entry = resolved[menuKey];
  if (!entry) return false;
  return level === 'read' ? entry.canRead : level === 'write' ? entry.canWrite : entry.canDelete;
}

// ============================================================
//  Schemas untuk PATCH menu-access endpoints
// ============================================================

export const setMenuAccessSchema = z.object({
  menuKey: menuKeySchema,
  canRead: z.boolean().optional(),
  canWrite: z.boolean().optional(),
  canDelete: z.boolean().optional(),
});
export type SetMenuAccessInput = z.infer<typeof setMenuAccessSchema>;

export const updateCanAccessPortalSchema = z.object({
  canAccessPortal: z.boolean().nullable(),
});
export type UpdateCanAccessPortalInput = z.infer<typeof updateCanAccessPortalSchema>;

// ---------------------------------------------------------------- CKids
/**
 * Menu di aplikasi CKids (ckids.eccchurch.global). Akses per menu diatur di
 * Portal → CKids → Akses CKids (per pelayanan / role). Hasilnya muncul di
 * menuAccess user sebagai key `ckids:<key>`.
 * `manage` = menu yang mengubah data (dulu butuh Gift Stall "Ubah").
 */
export const CKIDS_MENUS = [
  { key: 'gift', label: 'Gift Stall', desc: 'Lihat katalog & redeem hadiah', manage: false },
  { key: 'katalog', label: 'Kelola Hadiah', desc: 'Tambah, edit, foto & stok hadiah', manage: true },
  { key: 'scanner', label: 'Scanner Ibadah', desc: 'Check-in, checkout & pickup anak', manage: false },
  { key: 'hadir', label: 'Daftar Hadir', desc: 'Pantau anak yang sudah check-in', manage: false },
  { key: 'adjust-point', label: 'Adjust Point', desc: 'Koreksi point anak manual', manage: true },
  { key: 'history', label: 'History', desc: 'Riwayat redeem', manage: false },
  { key: 'cancel-redeem', label: 'Batalkan Redeem', desc: 'Batalkan / ganti hadiah di History', manage: true },
  { key: 'report', label: 'Report', desc: 'Ringkasan hari ini', manage: false },
] as const;
export type CkidsMenuKey = (typeof CKIDS_MENUS)[number]['key'];
export const CKIDS_MENU_KEYS = CKIDS_MENUS.map((m) => m.key) as CkidsMenuKey[];

/** Menu CKids yang boleh dibuka user (Role Access Gift Stall, atau config pelayanan/role). Berlaku juga untuk Fulltimer. */
export function ckidsAllowedMenus(user: {
  isFulltimer?: boolean;
  menuAccess?: Record<string, Partial<MenuAccessLevels> | undefined>;
} | null | undefined): Set<CkidsMenuKey> {
  const out = new Set<CkidsMenuKey>();
  if (!user) return out;
  const gs = user.menuAccess?.['gift-stall'];
  for (const m of CKIDS_MENUS) {
    if (
      user.menuAccess?.[`ckids:${m.key}`]?.canRead ||
      (m.manage ? gs?.canWrite : gs?.canRead)
    ) out.add(m.key);
  }
  return out;
}
