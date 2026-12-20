/**
 * Isi Technical Documentation (dipakai halaman Portal & unduhan Developer Tools → Download).
 * Dipindah dari halaman supaya bisa diekspor ke Markdown / PDF.
 */
import {
  FileText,
  ChevronDown,
  ChevronRight,
  Server,
  Database,
  Smartphone,
  Bell,
  Shield,
  Sparkles,
  Rocket,
  Cloud,
  GitBranch,
  Package,
  Code2,
  Terminal,
  Globe,
  Layers,
  FlaskConical,
} from 'lucide-react';

export interface Section {
  id: string;
  title: string;
  icon: typeof FileText;
  summary: string;
  blocks: Block[];
}

export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'code'; lang?: string; content: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'callout'; variant: 'info' | 'warning' | 'success'; text: string }
  | { kind: 'mermaid'; caption?: string; content: string };

export const SECTIONS: Section[] = [
  {
    id: 'overview',
    title: 'Architecture Overview',
    icon: Layers,
    summary: 'High-level struktur monorepo, stack teknologi, dan deployment topology.',
    blocks: [
      {
        kind: 'p',
        text:
          'ECC Master Data Platform adalah monorepo pnpm workspaces + Turborepo. Terdiri dari 5 apps (core-api, portal, planning, ckids, landing) + shared packages (database, shared-types, auth). Semua service running di 1 VPS Hostinger dgn Nginx reverse proxy + PM2 process manager.',
      },
      {
        kind: 'table',
        headers: ['Layer', 'Technology', 'Port', 'Domain'],
        rows: [
          ['Backend API', 'Node.js 20 + Express 4 + TypeScript', '4100', 'api.eccchurch.global'],
          ['Portal (admin)', 'Next.js 14 App Router + Tailwind', '3100', 'portal.eccchurch.global'],
          ['CKids Web', 'Next.js 14 (subdomain)', '3300', 'ckids.eccchurch.global'],
          ['Ticketing Tools', 'Next.js 14 (basePath /planning)', '3400', 'portal.eccchurch.global/planning'],
          ['Landing Site', 'Next.js 14 (public)', '3200', 'eccchurch.global'],
          ['Database', 'PostgreSQL 16 + Prisma 5.22', '5432', 'localhost (VPS internal)'],
          ['Reverse Proxy', 'Nginx 1.24 + Certbot SSL', '443', 'all subdomains'],
          ['Process Manager', 'PM2 (fork mode)', '—', '—'],
        ],
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'VPS production: Hostinger 187.77.118.85 (Ubuntu 22 LTS). Deploy root: /var/www/ecc-core-platform. Mobile app (React Native Expo) di repo terpisah GitHub arichrst92/ecc-global-app — folder lokal ~/Projects/ecc-mobile-app (nama folder beda dari nama repo).',
      },
    ],
  },
  {
    id: 'monorepo',
    title: 'Monorepo Structure',
    icon: Package,
    summary: 'Package layout, dependency graph, dan turbo pipeline.',
    blocks: [
      {
        kind: 'code',
        lang: 'text',
        content: `ecc-core-platform/
├── apps/
│   ├── core-api/       Express backend, main API server
│   ├── portal/         Admin portal (Fulltimer)
│   ├── planning/       Ticketing Tools IT Minister Team (path /planning)
│   ├── ckids/          Kids gift stall admin (subdomain)
│   └── landing/        Public landing site
├── packages/
│   ├── database/       Prisma schema, migrations, client
│   ├── shared-types/   Zod schemas + TS types shared cross-app
│   ├── auth/           JWT + OTP + WhatsApp gateway (Fonnte)
│   └── (implicit deps: sinode, cabang RBAC helpers)
├── docs/               Internal team docs (deploy runbooks)
└── ecosystem.config.cjs  PM2 config`,
      },
      {
        kind: 'p',
        text: 'Package resolution: pnpm workspace (`"@ecc/database": "workspace:*"` di package.json). Turbo pipeline handle build order — packages built first (database, shared-types, auth), lalu apps (core-api, portal, ckids, landing).',
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Install semua deps
pnpm install --frozen-lockfile

# Build sequential (turbo detect deps)
pnpm build

# Or per app
pnpm --filter @ecc/core-api build
pnpm --filter @ecc/portal build

# Dev semua concurrent
pnpm dev`,
      },
    ],
  },
  {
    id: 'database',
    title: 'Database (Prisma + PostgreSQL)',
    icon: Database,
    summary: 'Schema, migrations, key models, dan multi-tenant scope.',
    blocks: [
      {
        kind: 'p',
        text:
          'Prisma 5.22 dgn PostgreSQL 16. Schema di packages/database/prisma/schema.prisma — 100+ model. Multi-tenant via Sinode → CabangGereja hierarchy. Semua data (jemaat, ibadah, event, etc) scoped per cabang.',
      },
      {
        kind: 'list',
        items: [
          'Sinode: top-level org (mis. "ECC Indonesia"). 1 sinode : N cabang.',
          'CabangGereja: cabang lokal per kota. Punya jemaat, ibadah, event, homecell, etc.',
          'Jemaat: church member — root entity untuk semua interaction (kehadiran, family relations, ministry, point, dll).',
          'JemaatRelasi: family network 2-arah dgn auto-reciprocal (add "Suami" A→B otomatis create "Istri" B→A).',
          'Ibadah + Reservasi: jadwal service + kehadiran per jemaat per tanggal (RESERVE/JOIN/CANCEL status).',
          'Event + EventParticipation: event satu-kali dgn quota, bayar, checkin QR.',
          'Homecell + HomecellSchedule + HomecellAttendance: cell group + jadwal pertemuan + absensi.',
          'HadiahKatalog + JemaatPointBalance + PointTransaction + HadiahRedeem: CKids gamification (kids earn point via kehadiran, redeem hadiah).',
          'Notification (Modul 30): in-app notification feed dgn 33 InAppNotifType (kids, family, group/homecell, ministry, doa, feedback, ulang tahun, dll). Routing di app divalidasi (notifRouting.ts) — actionUrl harus rute yang ada di app.',
          'WaNotificationConfig: on/off + template per tipe notif WhatsApp, dikelola di Developer Tools → Message Provider.',
          'PelayananJoinRequest: permintaan bergabung ke ministry (PENDING/APPROVED/REJECTED/CANCELLED). Terpisah dari JemaatPelayanan supaya membership selalu aktif. Unique partial index: 1 PENDING per (jemaat, ministry).',
          'WebActionToken: token sekali pakai (10 menit) → session web (30 menit) untuk daftar + upload bukti event NOMINAL_BEBAS di web. Disimpan sebagai SHA-256 hash.',
          'ITMinisterTeam + BacklogSprint/Epic/Story/Task/Comment: IT Minister Team (RBAC planning) + Ticketing Tools app.',
          'Integration (Modul 29 rollback): third-party API keys runtime editable.',
          'Tamu: Jemaat dgn isTamu=true + tamuKategori (NEW_COMER / VISITOR; null data lama = VISITOR) + tamuStatus/follow-up. JemaatTamu ("Tamu saya"), HomecellTamu + HomecellTamuAttendance, HomecellGuestRequest (mode tamu, tanpa akun). Visit bisa ke tamu (POST /admin/me/visits/guest).',
          'PrayerRequest + PrayerPetugasRole + PrayerPetugasPelayanan: permohonan doa; petugas = jemaat dgn role ATAU anggota ministry yang dikonfigurasi (lib/prayer.ts petugasJemaatWhere).',
          'ServiceReview: rating 1–5 + komentar per reservasi/partisipasi. Ibadah.allowReview / Event.allowReview = false → window review reason DISABLED.',
          'Ibadah.urutan: urutan tampil di app (/admin/ibadah/reorder). Ibadah.mingguKe untuk jadwal bulanan minggu ke-N. Jam jadwal = jam dinding zona CabangGereja.timezone.',
          'Lokasi: CabangGereja / Ibadah / Homecell punya mapsUrl (link Google Maps) → latitude/longitude di-resolve server (lib/geo.ts resolveMapsLocation), dibulatkan 7 desimal (roundCoord).',
          'JemaatGeocode: hasil pemetaan alamat jemaat untuk Map View (status OK/NOT_FOUND/TERLALU_UMUM, presisi RUMAH/JALAN/KAWASAN, placeId Google, alamatHash = md5 alamat).',
          'OnboardingRoleRule: role otomatis saat onboarding (jenis JEMAAT_TETAP / NEW_COMER / SEMUA / TANPA_ROLE). Grant via advisory lock per jemaat (lib/onboarding-roles.ts) — anti dobel.',
          'CatatanSaya (catatan khotbah) & Bible365Note: PRIBADI — hanya endpoint /admin/me/*, tidak diekspos ke Portal maupun Elsa.',
          'Lainnya: Feedback + FeedbackReply, SpiritualJourneyStep, JemaatSertifikat, Group/Homecell Announcement + Poll + JoinRequest, Worship* (ECC Worship), Bible365*, ApiMetric + PageViewDaily (analitik anonim), UserConsent, ComplianceDocument, ProcessingActivity, BackupEmailConfig.',
        ],
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# JANGAN pakai migrate dev (lihat callout di bawah).
# Buat folder migration manual: packages/database/prisma/migrations/<YYYYMMDDHHMMSS>_<nama>/migration.sql
# berisi HANYA CREATE TABLE/INDEX/ALTER terkait fitur.

# Apply migration (dev lokal & production sama)
pnpm --filter @ecc/database db:migrate:deploy

# Regen Prisma client (setelah edit schema)
pnpm --filter @ecc/database db:generate

# Seed test data
pnpm --filter @ecc/database db:seed
pnpm --filter @ecc/database db:seed-test-onboarding  # 3 jemaat test`,
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'CRITICAL: setelah edit schema.prisma, WAJIB rebuild @ecc/shared-types + restart core-api. Prisma client di apps/core-api/node_modules pakai types dari packages/database dist. Kalau tidak rebuild, type stale = runtime error.',
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Grup error di Portal Diagnostics (2026-12) memakai kunci md5(error_name:pesan dinormalkan — UUID/URL/hex/angka diganti) yang dihitung di query (routes/admin/diagnostics.ts NORM_MSG / GROUP_KEY), bukan kolom fingerprint; detail menerima kunci baru maupun fingerprint lama; unduhan /error-events/export?format=md|csv (maks 200 grup, tanpa no HP). ' + 'prisma migrate dev DILARANG di repo ini. Kolom diagnostics_error_event.fingerprint adalah generated column di DB tapi di schema dideklarasikan String? biasa → migrate dev mendeteksi drift, gagal ("column fingerprint is a generated column"), dan menghasilkan SQL normalisasi berbahaya (DROP DEFAULT uuid, RenameIndex). Workflow: edit schema → tulis migration.sql manual → db:migrate:deploy → db:generate. Kalau migrate dev sempat gagal: hapus folder migration-nya + DELETE FROM _prisma_migrations WHERE migration_name = ... sebelum retry.',
      },
      {
        kind: 'mermaid',
        caption: 'ERD — Core Domain (multi-tenant scope + jemaat root)',
        content: `erDiagram
  Sinode ||--o{ CabangGereja : has
  CabangGereja ||--o{ Jemaat : owns
  CabangGereja ||--o{ Ibadah : hosts
  CabangGereja ||--o{ Event : hosts
  CabangGereja ||--o{ HomecellArea : has
  CabangGereja ||--o{ Group : has
  CabangGereja ||--o{ LocalBusiness : has

  Jemaat ||--o{ JemaatRelasi : "family (2-arah)"
  Jemaat ||--o{ Reservasi : "attend ibadah"
  Jemaat ||--o{ EventParticipation : "join event"
  Jemaat ||--o{ HomecellAttendance : "hadir homecell"
  Jemaat ||--o{ GroupMember : "join group"
  Jemaat ||--o{ Visit : "visited by"
  Jemaat ||--o{ JemaatRole : has
  Jemaat ||--o{ Pelayanan : "melayani"
  Jemaat ||--o{ JemaatPointBalance : owns
  Jemaat ||--o{ PointTransaction : earns
  Jemaat ||--o{ HadiahRedeem : redeems
  Jemaat ||--o{ Notification : receives

  Role ||--o{ JemaatRole : "assigned to"
  Role ||--o{ RoleMenuAccess : "portal access"
  Role ||--o{ SubRole : has
  SubRole ||--o{ JemaatRole : "assigned to"

  Ibadah }o--|| KategoriIbadah : "typed as"
  Ibadah ||--o{ Reservasi : "has attendance"
  Event ||--o{ EventParticipation : "has attendees"

  HomecellArea ||--o{ Homecell : contains
  HomecellArea ||--o{ HomecellAreaPastor : "pastor zona"
  Homecell ||--o{ HomecellSchedule : schedules
  HomecellSchedule ||--o{ HomecellAttendance : records

  Group ||--o{ GroupMember : has

  HadiahKatalog ||--o{ HadiahRedeem : "redeemed as"`,
      },
      {
        kind: 'mermaid',
        caption: 'ERD — Tamu, Doa, Ulasan, Peta (Okt–Nov 2026)',
        content: `erDiagram
  Jemaat ||--o{ JemaatTamu : "mengundang (inviter)"
  Jemaat ||--o{ HomecellTamu : "tamu homecell"
  Homecell ||--o{ HomecellGuestRequest : "permintaan tamu"
  Jemaat ||--o{ PrayerRequest : "mengirim"
  Jemaat ||--o{ PrayerRequest : "petugas"
  Role ||--o{ PrayerPetugasRole : "petugas doa"
  Pelayanan ||--o{ PrayerPetugasPelayanan : "petugas doa"
  Reservasi ||--o| ServiceReview : "ulasan ibadah"
  EventParticipation ||--o| ServiceReview : "ulasan event"
  Jemaat ||--o| JemaatGeocode : "titik peta"
  Role ||--o{ OnboardingRoleRule : "role onboarding"
  Jemaat ||--o{ CatatanSaya : "catatan pribadi"`,
      },
      {
        kind: 'mermaid',
        caption: 'ERD — Auth & RBAC',
        content: `erDiagram
  Jemaat ||--o{ AuthSession : "logs in"
  Jemaat ||--o{ OtpRequest : "requests OTP"
  Jemaat ||--o{ MagicLinkToken : "email backup"
  Jemaat ||--o{ JemaatRole : has
  Role ||--o{ JemaatRole : "grants"
  SubRole }o--|| Role : "child of"
  SubRole ||--o{ JemaatRole : "grants override"
  Role ||--o{ RoleMenuAccess : "menu access"
  SubRole ||--o{ SubRoleMenuAccess : "override access"
  AuthSession ||--o{ RefreshToken : rotates`,
      },
      {
        kind: 'mermaid',
        caption: 'ERD — Notification, Audit, Integration',
        content: `erDiagram
  Jemaat ||--o{ Notification : receives
  Jemaat ||--o{ AuditLog : "action by"
  Jemaat ||--o{ ApiKey : "created by"
  CabangGereja ||--o{ AuditLog : "scoped to"
  Notification }o--|| NotifType : "typed as"
  Integration ||--o{ IntegrationCredential : "has key"
  ShiftsoftSyncJob }o--|| CabangGereja : "syncs for"`,
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'ERD di atas versi high-level (menonjolkan cardinality + tenant scope). Untuk source of truth field-level, selalu cek packages/database/prisma/schema.prisma.',
      },
    ],
  },
  {
    id: 'auth',
    title: 'Authentication & Authorization',
    icon: Shield,
    summary: 'Kode WhatsApp / email, kode admin cabang, Magic Link (app), JWT, dan RBAC menu access.',
    blocks: [
      {
        kind: 'p',
        text:
          'Login flow: request OTP (WhatsApp: Resmi.ID → Fonnte) → verify → JWT access token (7d) + refresh token (365d sliding). WhatsApp gagal / dilewati (lib/wa-otp-health.ts: device Fonnte dicek tiap 2 menit; N kode tak terpakai → provider dilewati 15 menit) → kode yang sama dikirim ke email jemaat (response data.channel = email | whatsapp+email). Email: /auth/email-otp/* (kode 6 digit, 10 menit) — dipakai Portal, CKids, Els App web, dan daftar dengan email. Kode masuk sementara admin cabang (OtpPurpose ADMIN_CODE, 10 menit, sekali pakai) diterima di verify WA & email. Magic link (SendGrid, 15 menit) tetap untuk app native. Email tidak sampai (2026-12, lib/email-delivery.ts): sebelum kirim kode / link dicek daftar tekan SendGrid (cache 5 menit, gagal = tetap kirim) → 422 EMAIL_UNDELIVERABLE berpesan ramah (kotak masuk penuh / blocks → entri dihapus & tetap dikirim + catatan); Event Webhook POST /webhooks/sendgrid?token=SENDGRID_WEBHOOK_TOKEN menyimpan event deferred/bounce/dropped/blocked di memori 6 jam; GET /auth/email-delivery?email= (hanya alamat yang diminta ≤ 1 jam, juga email tak terdaftar → tidak membocorkan data) dipantau app 2.5.2 (SpamHint) ±3 menit.',
      },
      {
        kind: 'table',
        headers: ['Endpoint', 'Method', 'Purpose'],
        rows: [
          ['/auth/otp/request', 'POST', 'Request OTP kirim ke noHp'],
          ['/auth/otp/verify', 'POST', 'Verify OTP → issue JWT'],
          ['/auth/refresh', 'POST', 'Rotate refresh token → new access'],
          ['/auth/logout', 'POST', 'Revoke refresh token (single session)'],
          ['/auth/logout-all', 'POST', 'Revoke all refresh tokens (all devices)'],
          ['/auth/email-otp/request', 'POST', 'Kode 6 digit ke email (purpose LOGIN_EMAIL | ENROLLMENT_EMAIL); email tak terdaftar dijawab umum'],
          ['/auth/email-otp/verify', 'POST', 'Verify kode email → JWT (LOGIN_EMAIL) / penanda daftar (ENROLLMENT_EMAIL)'],
          ['/auth/register/match', 'POST', 'Cari data jemaat lama mirip pendaftar (nama + tgl lahir + cabang)'],
          ['/auth/register/claim-otp', 'POST', 'Kode ke email data lama untuk menyambungkan akun'],
          ['/admin/jemaat/:id/login-code', 'POST', 'Kode masuk sementara dari admin (menu jemaat write)'],
          ['/auth/email/request-magic-link', 'POST', 'Email magic link (app native)'],
          ['/auth/email/verify', 'POST', 'Verify magic link token'],
          ['/auth/me', 'GET', 'Current user + roles + menuAccess'],
          ['/auth/web-action-token', 'POST', 'Mint token sekali pakai (event-payment) untuk web'],
          ['/web-action/exchange', 'POST', 'Tukar token → session web 30 menit (dipanggil landing SSR)'],
        ],
      },
      {
        kind: 'p',
        text:
          'RBAC: Role → SubRole → Menu Access (canRead/canWrite/canDelete per menuKey). Portal admin filter menu berdasarkan menuAccess. Backend endpoint gate via requireAuth + requireFulltimer + menuKey check middleware.',
      },
      {
        kind: 'code',
        lang: 'typescript',
        content: `// Backend contoh menu access check
import { requireFulltimer } from '../../middleware/require-auth.js';
router.use(requireFulltimer); // semua endpoint di sini fulltimer-only

// Frontend menu filter
import { hasMenuAccess } from '@ecc/shared-types';
const canWrite = hasMenuAccess(user.menuAccess, 'jemaat', 'write');`,
      },
      {
        kind: 'table',
        headers: ['Gate khusus', 'Aturan', 'Lokasi'],
        rows: [
          ['Ticketing Tools', 'Anggota aktif ITMinisterTeam (cache 60s) — bukan anggota → 403, app tampil /planning/no-access', 'lib/rbac-planning.ts'],
          ['Ministry join approval', 'Membership aktif role level ≥ 5 di ministry tsb, atau Fulltimer', 'lib/ministry-access.ts'],
          ['Daftar event (single & batch)', 'Non-pengelola: hanya diri + keluarga + tamu sendiri (getFamilyJemaatIds); event aktif & terbit; ditutup saat event mulai (app & web). Kunci per event (lib/event-lock.ts) cegah kuota terlampaui', 'routes/admin/event.ts'],
          ['Pengelolaan event', "Guard W(level) = requireMenuP(req, 'event', level): buat/ubah/hapus event, hero/QRIS, peserta (list/ubah/hapus/approve), pembayaran (list/ubah/approve), pelayanan & petugas. Endpoint jemaat (peserta/me, mine-and-family, self-cancel, bukti miliknya, checkin, walk-in) cek kepemilikan sendiri", 'routes/admin/event.ts'],
          ['Jemaat', 'POST/PATCH/import/bukan-junk/foto → jemaat write; DELETE & purge → jemaat delete; /upload/jemaat/:id/foto → jemaat write', 'routes/admin/jemaat.ts, routes/upload.ts'],
          ['Pending counts', 'GET /admin/pending-counts — hanya menu yang boleh dibaca; Permintaan Volunteer mengikuti approvalScope', 'routes/admin/pending-counts.ts'],
          ['Web action session', 'Header X-Web-Session, scope 1 jemaat + 1 event, hanya 5 endpoint /web-action/*', 'routes/web-action.ts'],
        ],
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'Web action session sengaja BUKAN JWT penuh. Request di-forward ke router existing (event / me) dengan req.user scoped (isFulltimer=false, roles=[]) supaya validasi, notif, dan audit identik dengan app. Landing menyimpan session di cookie httpOnly ecc_wa dan memanggil BE lewat proxy /api/web-action/*.',
      },
    ],
  },
  {
    id: 'notification',
    title: 'Notification System',
    icon: Bell,
    summary: 'WhatsApp (Fonnte), Email (SendGrid), In-App Feed (Modul 30), Push HP (Expo, 2.5.2) & Chat realtime (2.5.2).',
    blocks: [
      {
        kind: 'p',
        text: 'ECC punya 3 notification channels — dipakai bergantian atau bersama tergantung event:',
      },
      {
        kind: 'list',
        items: [
          'WhatsApp via Fonnte gateway: OTP login, reminder ibadah/event H-1, ulang tahun, dan notif transaksi. Semua notif non-OTP lewat sendWaIfEnabled(type, noHp, vars) — kirim hanya kalau row WaNotificationConfig untuk type tsb ada + aktif; template di-edit dari portal (cache 60s).',
          'Email via SendGrid: magic link login backup, welcome email, notif transaksi (opsional).',
          'In-App Notification (Modul 30): 19 InAppNotifType — kids checkin/pickup, gift redeem, point earn/adjust, family link, group add/remove/dismiss, event register/approve/checkin, homecell attend, visit, branch change, ministry join requested/approved/rejected.',
          'Push HP (Els App 2.5.2): createNotification / createNotificationBatch / notifyScheduled ikut mengirim push lewat Expo Push Service (exp.host → FCM / APNs) bila kolom Push di Saluran notifikasi aktif (notification_channel_config.push; NULL = ikut In-app). lib/push.ts sendPush: 9 grup = saluran Android (reminder, ibadah_event, family, group_homecell, ministry, rohani, kids, other, chat) yang bisa dimatikan jemaat (push_preference); jenis sensitif → judul/isi umum (GENERIC) & tanpa gambar; TTL pengingat 12 jam, lainnya 3 hari; gambar JPEG 1024 px /uploads/_thumb/push1024/…; receipt dicek tiap 15 menit (token mati dihapus).',
          'Push broadcast (menu push-notifikasi): lib/push-broadcast.ts — penerima = saringan Announcement (audienceWhere), job tiap menit untuk jadwal, sumber PORTAL / ANNOUNCEMENT (kanal PUSH) / EVENT (centang kirimPush saat event pertama dipublish, pushEventPublished) / KONTEN (konten.kirim_push, pushKontenPublished — terbit otomatis → jadwalAt 06.00 zona cabang; tujuan RENUNGAN / NEWS).',
          'Audit push (2.5.2, migrasi 20261228250000_notif_push_audit): tipe baru IBADAH_CANCELLED (ibadah.ts cancel occurrence), EVENT_UPDATED (event.ts PATCH notifyEventUpdated — tanggal/jam/lokasi), EVENT_ONLINE_OPEN, MINISTRY_DUTY_REMINDER, HOMECELL_MEETING_REMINDER, KONSELING_REMINDER (lib/push-reminders.ts runPushReminders tiap 15 menit; H-1 mulai 17.00 zona cabang; dedup notifyScheduled). Donasi event diterima / dibatalkan → notifyDonationStatus (tipe lama EVENT_APPROVED / EVENT_PAYMENT_REJECTED). HOMECELL_MATERIAL, EVENT_PAYMENT_REJECTED, EVENT_CANCELLED_BY_ADMIN kini terdaftar di katalog Saluran notifikasi (dulu push selalu & kategori lainnya). Penerima tanpa akun (anak / tamu) → resolveGuardianJemaatIds.',
          'Angka ikon iPhone = lonceng + chat belum dibaca (badgeCounts) di setiap push; saat dibaca di Portal / HP lain → push senyap berisi angka saja (scheduleBadgeSync, digabung 3 detik, dilewati bila tidak berubah). Android: launcher HP (angka diset saat app dibuka).',
          'Chat (2.5.2): tidak masuk lonceng; push 1 per ruang (tag / collapseId), tanpa push bila ruang sedang dibuka (WebSocket open), 1 push per 30 detik per ruang kecuali @nama.',
        ],
      },
      {
        kind: 'code',
        lang: 'typescript',
        content: `// Backend emit in-app notif
import { createNotification, resolveGuardianJemaatIds } from '../lib/notification.js';

// Single recipient
void createNotification({
  jemaatId: parentId,
  type: 'CKIDS_CHECKIN',
  title: 'Budi sudah check-in',
  body: 'Kode jemput: 483920',
  actionUrl: '/ckids/reservasi/<uuid>',
  metadata: { anakId, reservasiId, pickupCode: '483920' },
});

// Batch (mis. semua guardian anak)
const guardians = await resolveGuardianJemaatIds(anakId);
await createNotificationBatch(guardians, {...});`,
      },
      {
        kind: 'p',
        text:
          'Mobile app polling GET /admin/me/notifications/unread-count setiap 30s untuk badge (2.5.2: juga langsung dimuat ulang saat push masuk). GET /admin/me/notifications untuk list (cursor pagination). POST :id/read + mark-all-read (memicu sinkron angka ikon iPhone).',
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Tambah tipe WA baru = WAJIB seed row wa_notification_config di migration (default is_enabled=false). Tanpa row, getConfig() return null → notif diam-diam tidak terkirim. Guard test src/wa-notif-seed.test.ts akan gagal kalau ada type di code yang belum di-seed.',
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Push: jangan mengganti id saluran Android (reminder, ibadah_event, …) — push ke saluran yang tidak ada di HP tidak tampil. EXPO_ACCESS_TOKEN wajib bila "Enhanced push security" dinyalakan di expo.dev; tanpa token semua push ditolak UNAUTHORIZED (status terlihat di Message Provider → Saluran notifikasi & Server Health).',
      },
    ],
  },
  {
    id: 'elsa',
    title: 'Elsa (Els Agentic) — AI Agent',
    icon: Sparkles,
    summary: 'AI chat agent Anthropic Claude dgn dynamic entity query 56 entities.',
    blocks: [
      {
        kind: 'p',
        text:
          'Modul 31. Powered by Anthropic Claude (model default: claude-haiku-4-5-20251001). Fetch-based client (no SDK dep). Fulltimer-only endpoint /admin/elsa/chat.',
      },
      {
        kind: 'p',
        text:
          '5 dynamic tools: list_entities, describe_entity, query_entity, count_entity, groupby_entity. Elsa bisa akses 56 entity di DB Prisma via ENTITY_MAP di lib/elsa-query.ts (whitelist + field exclude + relation whitelist per entity). Fitur baru WAJIB didaftarkan di ENTITY_MAP (+ keyFields field barunya) dan, bila perlu, catatan di system prompt routes/admin/elsa.ts. Guardrails: read-only, max 50 records, timeout 30s, rate limit 2000/30min per user+IP.',
      },
      {
        kind: 'table',
        headers: ['Feature', 'Detail'],
        rows: [
          ['Provider', 'Anthropic Claude'],
          ['Default model', 'claude-haiku-4-5-20251001 ($1/$5 per M tokens)'],
          ['Alternative', 'claude-sonnet-4-5-20250929 (better quality)'],
          ['Language lock', 'Double reinforcement (system prompt + per-iter reminder)'],
          ['Action buttons', '[ACTIONS] block sanitizer (navigate/external/contact_admin)'],
          ['Rate limit local', '2000 req / 30 menit per user+IP'],
          ['Upstream rate', 'Anthropic tier 1: 50 RPM Haiku'],
          ['Max iterations', '8 (prevent infinite tool loop)'],
        ],
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Privasi: catatan_saya, bible365_note, resolusi, user_consent TIDAK didaftarkan. prayer_request tanpa isi/kesaksian/catatanPetugas & tanpa include pengirim; service_review tanpa jemaatId & include; homecell_guest_request tanpa tokenHash. excludeFields hanya menghapus dari output — relation include tetap mengembalikan semua field relasi, jadi jangan whitelist relasi yang membuka data pribadi.',
      },
      {
        kind: 'p',
        text:
          'Frontend: ElsaAgent component dgn particle canvas animation (audio-reactive TTS). Voice picker Web Speech API (populate browser voices per lang). Language picker EN/ID persist localStorage.',
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# .env config Elsa
ANTHROPIC_API_KEY="sk-ant-api03-xxx..."
ELSA_MODEL="claude-haiku-4-5-20251001"
ELSA_MAX_TOKENS="2048"

# Health check
curl -H "Authorization: Bearer <JWT>" \\
  https://api.eccchurch.global/admin/elsa/health

# List available Anthropic models untuk akun
curl -H "x-api-key: $ANTHROPIC_KEY" \\
     -H "anthropic-version: 2023-06-01" \\
     https://api.anthropic.com/v1/models`,
      },
    ],
  },
  {
    id: 'deploy',
    title: 'Deploy Workflow',
    icon: Rocket,
    summary: 'Standard git → build → migrate → pm2 restart flow.',
    blocks: [
      {
        kind: 'p',
        text:
          'Deploy standard flow: git commit di Mac → git push → SSH VPS → git pull → build packages → migrate DB (kalau ada) → pm2 restart. Detail runbook di docs/future-changes-deploy-workflow.md dgn 7 skenario template command.',
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Mac
cd ~/Projects/ecc-core-platform
pnpm --filter @ecc/database db:generate  # kalau schema berubah
pnpm --filter @ecc/core-api test          # unit test (vitest)
git add -A && git commit -m "..." && git push origin main

# VPS — langsung sebagai user deploy (JANGAN ssh root)
ssh deploy@187.77.118.85

cd /var/www/ecc-core-platform
git pull
# backup DB dulu bila ada migrasi (subshell supaya .env tidak bocor ke shell)
( set -a; . ./.env; set +a; pg_dump "\${DATABASE_URL%%\\?*}" -Fc -f ~/backup-\$(date +%Y%m%d-%H%M).dump )
pnpm install
pnpm --filter @ecc/database db:migrate:deploy   # kalau ada migration baru
pnpm --filter @ecc/database db:generate
cd packages/shared-types && rm -rf dist tsconfig.tsbuildinfo && cd ../..
pnpm --filter @ecc/shared-types build
pnpm --filter @ecc/core-api build
pnpm --filter @ecc/portal build                 # sesuai app yang berubah
pnpm --filter @ecc/landing build
pnpm --filter @ecc/planning build
pm2 restart ecc-portal
pm2 reload ecosystem.config.cjs --only ecc-core-api --update-env   # API terakhir
pm2 save && pm2 status`,
      },
      {
        kind: 'callout',
        variant: 'success',
        text: 'Cara cepat: push ke main → GitHub Actions menjalankan scripts/deploy.sh di VPS (install, migrate deploy, generate, build, pm2 reload). Manual: ssh deploy@187.77.118.85 → cd /var/www/ecc-core-platform → git pull origin main → ./scripts/deploy.sh. Setelah ubah .env: pm2 restart all --update-env.',
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'API berhenti dengan rapi (Desember 2026): src/index.ts menangani SIGINT/SIGTERM — tidak menerima koneksi baru, menyelesaikan permintaan berjalan maks. 10 detik, menutup chat WebSocket (app tersambung ulang sendiri), melepas DB. PM2 kill_timeout 12000, wait_ready + listen_timeout 20000. Jeda beberapa detik saat reload tetap ada (1 proses fork); app mencoba ulang permintaan baca otomatis. Deploy Portal saja tidak perlu reload API. Cek setelan: pm2 jlist (pm2_env.kill_timeout / wait_ready / listen_timeout).',
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Deploy gotcha: (1) workspace dist harus di-rebuild kalau shared-types berubah, (2) tsconfig.tsbuildinfo kadang corrupt → shared-types cuma compile 1 file → error "Cannot find module @ecc/shared-types"; selalu hapus dist + tsbuildinfo sebelum build, (3) jangan pakai tsc global di VPS — pakai pnpm --filter, (4) env loading pakai dotenv-cli via -e ../../.env, (5) NEXT_PUBLIC_* baked di build time, (6) absolute paths upload harus /var/www/..., (7) pnpm-lock.yaml lokal di VPS bisa bentrok saat git pull → git checkout -- pnpm-lock.yaml.',
      },
    ],
  },
  {
    id: 'env',
    title: 'Environment Variables',
    icon: Terminal,
    summary: 'Critical env vars per service — kategorized.',
    blocks: [
      {
        kind: 'table',
        headers: ['Category', 'Variable', 'Purpose'],
        rows: [
          ['DB', 'DATABASE_URL', 'PostgreSQL connection string'],
          ['Auth', 'JWT_SECRET', 'Signing key JWT (min 32 chars)'],
          ['Auth', 'JWT_EXPIRES_IN', 'Access token TTL (default 7d)'],
          ['Auth', 'JWT_REFRESH_EXPIRES_IN', 'Refresh token TTL (default 365d)'],
          ['WA', 'FONNTE_TOKEN', 'Fonnte device token untuk kirim WhatsApp'],
          ['Email', 'SENDGRID_API_KEY', 'SendGrid API key untuk magic link'],
          ['Email', 'EMAIL_FROM', 'Sender email (must verified di SendGrid)'],
          ['Email', 'SENDGRID_WEBHOOK_TOKEN', 'Token Event Webhook SendGrid (/webhooks/sendgrid?token=…) — pemberitahuan email ditolak di app 2.5.2; kosong = mati'],
          ['Email', 'MAGIC_LINK_TTL_MINUTES', 'Magic link expiry (default 15)'],
          ['OTP', 'OTP_EXPIRES_SECONDS', 'OTP TTL (default 300)'],
          ['OTP', 'OTP_MAX_ATTEMPTS', 'Max wrong attempts before lock (3)'],
          ['Elsa', 'ANTHROPIC_API_KEY', 'Anthropic Claude API key'],
          ['Elsa', 'ELSA_MODEL', 'Model name (default claude-haiku-4-5)'],
          ['Peta', 'GOOGLE_MAPS_BROWSER_KEY', 'Kunci Maps JavaScript API untuk Portal Map View (batasi HTTP referrer domain Portal). Dibaca Portal via GET /admin/map-view/config'],
          ['Peta', 'GOOGLE_MAPS_MAP_ID', 'Map ID Google (wajib untuk Advanced Marker; fallback DEMO_MAP_ID)'],
          ['Peta', 'GOOGLE_GEOCODING_API_KEY', 'Kunci Geocoding API (server; batasi IP VPS IPv4 + IPv6 /64). Kosong → fallback OpenStreetMap Nominatim'],
          ['Peta', 'GEOCODE_JEMAAT_ENABLED', '0 = matikan pemetaan alamat jemaat (default aktif)'],
          ['Peta', 'NOMINATIM_URL / NOMINATIM_EMAIL', 'Endpoint & email kontak Nominatim (fallback)'],
          ['Keamanan', 'DATA_ENCRYPTION_KEY', 'Kunci AES-256 enkripsi Credential & backup — JANGAN diganti/hilang (data tidak bisa dibuka)'],
          ['Keamanan', 'BACKUP_LINK_SECRET / REPORT_LINK_SECRET', 'Signing link unduh backup bulanan & laporan'],
          ['Retensi', 'DATA_RETENTION_ENABLED + *_RETENTION_DAYS', 'Penghapusan otomatis (akun nonaktif, tamu, bukti transfer, audit, metrik, dll)'],
          ['Monitor', 'MONITOR_ACCESS_CODE / MONITOR_TOKEN_SECRET', 'Kode akses layar /monitor tanpa login'],
          ['Ulasan', 'REVIEW_WINDOW_DAYS', 'Lama jendela ulasan setelah acara (default 14)'],
          ['WA', 'REMINDER_SEND_HOUR_START/END, WA_DISPATCH_MAX_ATTEMPTS', 'Jam kirim pengingat & retry dispatch WA'],
          ['Worship', 'WORSHIP_DIR / WORSHIP_MEDIA_SECRET / WHISPER_BIN / FFMPEG_BIN', 'Media & sinkron lirik ECC Worship'],
          ['Akses', 'ROLE_ACCESS_ADMIN_JEMAAT_IDS', 'ID jemaat (dipisah koma) yang selalu bisa membuka Portal & Role Access (pengaman darurat) — WAJIB diisi di production'],
          ['App', 'APP_MANUAL_URL_ID / APP_MANUAL_URL_EN', 'URL User Manual Els App per bahasa (dikirim lewat /public/app-config links; kosong = /download/manual.pdf)'],
          ['Push', 'EXPO_ACCESS_TOKEN', 'Access token Expo (expo.dev → Access tokens) — wajib bila Enhanced push security aktif; diteruskan lewat ecosystem.config.cjs sharedEnv (pm2 reload --update-env setelah diubah)'],
          ['Push', 'PUBLIC_API_URL', 'Basis URL gambar push (default https://api.eccchurch.global)'],
          ['Chat', 'CHAT_DIR', 'Folder file chat PRIVAT (default ./private/chat → apps/core-api/private/chat) — ikut backup, bukan /uploads'],
          ['Chat', 'CHAT_FILE_SECRET', 'Signing link file chat /chat-file/:id (default JWT_SECRET)'],
          ['Doa', 'PRAYER_VOICE_DIR', 'Folder voice note prayer request (privat)'],
          ['Ports', 'PORT', 'core-api port (4100)'],
          ['URLs', 'PORTAL_URL', 'Portal base URL (untuk email link)'],
          ['CORS', 'CORS_ALLOWED_ORIGINS', 'Comma-separated allowed origins'],
        ],
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'Full daftar env vars di .env.example (root repo). VPS production .env sync manual — jangan commit .env asli. Setelah edit .env, WAJIB pm2 restart <app> --update-env supaya env reload.',
      },
    ],
  },
  {
    id: 'api',
    title: 'API Conventions',
    icon: Globe,
    summary: 'Response shape, error handling, pagination, dan versioning.',
    blocks: [
      {
        kind: 'p',
        text:
          'Semua endpoint /admin/* wajib JWT. Response shape konsisten: { success: boolean, data?: any, error?: { code, message, details? }, meta?: pagination }.',
      },
      {
        kind: 'code',
        lang: 'typescript',
        content: `// Success response
{
  "success": true,
  "data": { ...entity or array },
  "meta": { "page": 1, "limit": 20, "total": 342, "totalPages": 18 }
}

// Error response — status HTTP + code + message
// 400 VALIDATION_ERROR (zod fail)
// 401 UNAUTHORIZED (no JWT / expired)
// 403 FORBIDDEN (RBAC menu access denied)
// 404 NOT_FOUND
// 409 CONSTRAINT_UNIQUE / CONSTRAINT_RELATION
// 500 INTERNAL_ERROR
{
  "success": false,
  "error": {
    "code": "CONSTRAINT_UNIQUE",
    "message": "Data Jemaat sudah ada (duplikat pada: noHp).",
    "details": { "target": "noHp", "prismaCode": "P2002" }
  }
}`,
      },
      {
        kind: 'p',
        text:
          'Pagination via query params: ?page=1&limit=20&sortBy=nama&sortOrder=asc&search=<keyword>. Zod parse di paginationQuerySchema. Response include meta pagination info.',
      },
    ],
  },
  {
    id: 'mobile',
    title: 'Mobile App Integration',
    icon: Smartphone,
    summary: 'React Native Expo — consumes core-api endpoints.',
    blocks: [
      {
        kind: 'p',
        text:
          'Mobile app di repo terpisah /Users/idea/Projects/ecc-mobile-app. React Native Expo + TypeScript. Consumes semua /admin/me/* endpoints (self-service) + subset /admin/* untuk admin scanner (Fulltimer role). Docs internal di ecc-mobile-app/docs/backend-request-*.md dan backend-notice-*.md untuk koordinasi BE↔Mobile.',
      },
      {
        kind: 'list',
        items: [
          'Auth: kode WhatsApp /auth/otp/* atau email /auth/email-otp/* (daftar WhatsApp | Email). Refresh token disimpan di SecureStore (iOS Keychain / Android EncryptedSharedPref).',
          'Family: /admin/me/family/* untuk link jemaat sebagai relasi (2-arah auto-reciprocal).',
          'Kids: /admin/me/reservasi (pickup code display), /children-points (balance), /children-redeem-history (transaksi).',
          'Ibadah: /admin/reservasi/checkin, /checkout, /pickup (admin scanner) + walk-in flow (kode alternate).',
          'Notification: /admin/me/notifications polling 30s (badge + list + mark-read).',
          'Ministry Phase 2: POST /admin/ministry/:id/join simple direct-ACTIVE flow.',
          'Header X-Client: mobile → isMobileClient(req). Dipakai untuk perilaku khusus app, mis. detail event mengirim "-" untuk lokasi/jam kosong; Portal tetap menerima null.',
          'Versi 2.4.5 (Nov 2026): kategori tamu, batalkan self check-in (/admin/me/reservasi/:id/cancel-checkin), self check-in +30 menit (CLOSE_AFTER_MIN di lib/self-checkin.ts), Catatan saya (/admin/me/catatan), visit dengan tamu, petunjuk arah ke mapsUrl, ulasan mengikuti allowReview.',
          'Versi 2.4.6: Zona & pastor zona (homecell_area_pastor, /admin/me/homecell-area-managed + myRole, /admin/me/zona-saya untuk semua jemaat), potensial member (/admin/me/homecell/:id/potensial-member), cari keluarga (/admin/me/family/search — nama sebagian, email/HP persis, limiter family-search 60/10 menit — + /family/link-by-id), request Spiritual Journey (POST/DELETE /admin/me/spiritual-journey/request; admin /admin/spiritual-journey-request, lib/spiritual-journey-request.ts: tahap diminta + semua tahap sebelumnya diberikan), bookmark multi ayat (lokal di HP).',
          'Promosi New Comer → Jemaat Tetap: app_config.new_comer_min_hadir (Portal → Onboarding Config, PUT /admin/onboarding-config/promosi). Job new-comer-promotion tiap 30 menit + POST /promosi/apply; lib/onboarding-roles.ts applyNewComerPromotion — hitung reservasi status JOIN, pg_advisory_xact_lock per jemaat, update status bila sub role sama, nonaktifkan role New Comer, tanpa role dobel.',
          'Jadwal petugas dari app: GET /admin/ministry/:id/jadwal?cabangId= (occurrence 8 minggu + event cabang + anggota), PUT /:id/jadwal/ibadah/:ibadahId {tanggal, scope TANGGAL|DEFAULT|RESET, petugas[]} → IbadahPelayananPetugas (override per tanggal / default), PUT /:id/jadwal/event/:eventId → EventPelayananPetugas (+ EventPelayanan otomatis). Hak = otoritas approval per cabang; canScanAttendance dipertahankan; notifikasi MINISTRY_DUTY_ASSIGNED/REMOVED.',
          'Pendaftaran pelayanan: tabel pelayanan_pendaftaran (pelayanan, cabang, isOpen, catatan, tutupOtomatis); lib/pelayanan-pendaftaran.ts resolveStatus MENERIMA|BUKA|TUTUP; GET/PUT /admin/ministry/:id/pendaftaran[/:cabangId] (otoritas cabang; Fulltimer di Portal); POST /:id/join → 403 PENDAFTARAN_TUTUP (bukan 409 supaya app 2.4.5 tidak menganggapnya "sudah anggota") berdasar cabang pemohon; list/detail kirim pendaftaran + isOpen per cabang saya.',
          'Ikon & warna pelayanan: pelayanan.ikon/warna (PELAYANAN_IKON & PELAYANAN_WARNA di shared-types; daftar sama di app src/components/ministry/MinistryIcon.tsx & Portal components/pelayanan/pelayanan-icon.tsx). Ikut di /admin/ministry (list: avatars, myPosisi; detail: coordinators per cabang + noHp sesuai privasi), /admin/me (ministries), /admin/me/ministry-schedule (ministryIkon/Warna), /admin/ibadah/:id (petugas.pelayananIkon/Warna), /admin/jemaat-public/:id.',
          'Otoritas approval ministry: tabel pelayanan_approver (pelayanan, jemaat, cabang); PUT /admin/pelayanan/:id/approver/:jemaatId {cabangIds}. routes/admin/ministry.ts approvalScope(): Fulltimer = semua hanya di Portal (X-Client ≠ mobile); di app semua orang termasuk Fulltimer hanya cabang pemberian otoritas (harus anggota aktif) — dipakai di list/detail/approve/reject + notifikasi MINISTRY_JOIN_REQUESTED. Level role tidak lagi menentukan hak approve.',
          'Pelayanan: GET /admin/pelayanan/:id/members, GET /:id/candidates?search= (nama/kode/HP), POST /assign menolak keanggotaan aktif ganda, keluar = PATCH /assign/:id {isActive:false}.',
          'Potensial junk: lib/junk-data.ts (raw SQL + aturan JS, cache 10 menit), GET /admin/jemaat?junk=1&junkAlasan=&sumber=, GET /admin/jemaat/junk-summary, POST /admin/jemaat/:id/bukan-junk (jemaat.junk_dismissed_at). Sync Shiftsoft: packages/database/src/shiftsoft/protect.ts — nonaktif dilewati; onboarded / portal_edited_at / junk_dismissed_at → hanya isi kolom kosong.',
          'Zona: GET /admin/homecell-area?pastorId=, GET /admin/homecell-area/pastors (opsi filter), GET /admin/homecell-area/export?format=pdf|csv&pastorId=&search=.',
          'Kompatibilitas: perubahan server harus aman untuk app lama (2.4.4) — tambah field opsional, jangan ubah bentuk response yang sudah dipakai.',
        ],
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'BE↔Mobile koordinasi lewat file docs di mobile repo. Pattern: mobile team kirim backend-request-*.md ke folder docs → BE tim reply dgn BE Response section di doc yg sama → mark status RESOLVED. Backup: langsung message di ECC repo issue.',
      },
    ],
  },
  {
    id: 'changes-2026-11',
    title: 'Perubahan November 2026 (Els App 2.4.9)',
    icon: Smartphone,
    summary: 'Endpoint & aturan baru: pending counts, aturan pembayaran event, telemetri, kalender, catatan, zona.',
    blocks: [
      {
        kind: 'table',
        headers: ['Area', 'Endpoint / lokasi', 'Catatan'],
        rows: [
          ['Badge Portal', 'GET /admin/pending-counts', 'volunteer, feedback, prayer, tamu, jemaatDuplicate, sjRequest, eventPayment; Portal lib/pending-counts.ts (poll 60s + setelah mutation)'],
          ['Aturan bayar event', 'lib/event-payment.ts', 'requiresPayment: TETAP selalu; SUKARELA (NOMINAL_BEBAS) hanya bila nominal min > 0. paymentStatusOf: MENUNGGU juga dari status partisipasi. Dipakai tiket, self check-in, check-in petugas'],
          ['No-show event', 'lib/auto-cancel.ts', 'Hanya DAFTAR → BATAL (NO_SHOW); MENUNGGU_VERIFIKASI / BAYAR tidak dibatalkan'],
          ['Kunci pendaftaran', 'lib/event-lock.ts (lockEventParam)', 'POST /admin/event/:id/peserta & /batch diproses bergantian per event (1 proses pm2)'],
          ['Telemetri app', 'POST /telemetry (batchId)', 'Kiriman ulang dengan batchId sama diabaikan (memori 48 jam); /telemetry dikecualikan dari api_metric; analitik membuang rute penghubung & menggabung alias (/resolution → /resolusi)'],
          ['Kalender app', 'GET /admin/me/calendar-extra?from=&to=', 'Ulang tahun homecell / zona / ministry (cabang home) via privacyGate (ulangTahun; usia bila tanggalLahir) + pertemuan homecell; rentang ≤ 62 hari'],
          ['Catatan saya', 'POST /admin/me/catatan/gambar', 'Gambar di uploads/catatan/{jemaatId}/{hex32}.webp, disisipkan sebagai ![gambar](url); dihapus saat tidak dipakai / catatan dihapus / purge; maks 30 per catatan, 2000 per jemaat'],
          ['Zona di Beranda', 'GET /admin/me/homecell-area-managed', '+ zoneLeader & stats {homecells, members, met7, notMet14, noSchedule} (field baru, app lama mengabaikan)'],
          ['Pendaftaran ministry', 'lib/pelayanan-pendaftaran.ts', 'Tanpa baris = MENERIMA = "Belum dibuka" → join ditolak (PENDAFTARAN_TUTUP); isOpen hanya bila BUKA'],
          ['Foto jemaat (Portal)', 'POST/DELETE /admin/jemaat/:id/foto', 'Crop 1:1 di browser (CoverCropper variant profile), server WebP maks 800px'],
          ['App versi', 'Header X-App-Version', 'version/platform → statistik versi di Portal (Message Provider → Gateway & OTP)'],
        ],
      },
      {
        kind: 'list',
        items: [
          'Mobile 2.4.9: focusManager react-query ↔ AppState (polling berhenti di background, refetchOnWindowFocus berfungsi); useScreenInterval (polling hanya saat layar terlihat); crop gambar Android di dalam app (ImageCropHost + expo-image-manipulator); menu bawah Beranda · Resolusi · Reservasi · CKids · Profil.',
          'Istilah: NOMINAL_BEBAS ditampilkan "Sukarela" (bukan donasi/persembahan) di app, website, dan Portal; warna: Gratis hijau · Sukarela biru · Berbayar kuning (app utils/eventPrice.ts).',
        ],
      },
    ],
  },
  {
    id: 'changes-2026-11b',
    title: 'Perubahan 20–23 November 2026 (Els App 2.5.1)',
    icon: Smartphone,
    summary: 'Role Access penuh, scanner, aturan & tulisan app lewat API, kota cabang, pengajuan group, editor konten. 6 migrasi.',
    blocks: [
      {
        kind: 'table',
        headers: ['Area', 'Endpoint / lokasi', 'Catatan'],
        rows: [
          ['Kontrak server ↔ app', 'CLAUDE.md (root)', 'Tabel aturan yang tertanam di app terpasang — WAJIB dicek sebelum mengubah aturan server (app tanpa OTA)'],
          ['Role Access penuh', 'group.ts getRequester, lib/group-authz.ts, lib/homecell-pic.ts homecellAdmin, hadiah.ts, privacy.canDoCheckin', 'Tanpa jalan pintas Fulltimer; detail group canManage, detail homecell isHomecellAdmin; approval = level Write menu (migrasi approval_menu_access)'],
          ['Pengaman darurat', 'lib/menu-access.ts withBreakGlass', 'ROLE_ACCESS_ADMIN_JEMAAT_IDS (root .env, dipisah koma) selalu bisa Portal + Role Access — wajib diisi di production'],
          ['Aturan & teks app', 'GET /public/app-config → rules, texts, links; lib/app-rules.ts', 'Angka aturan dari konstanta server + override teks Portal (app_config.app_text_overrides, migrasi app_text_overrides); app src/config/appRules.ts (AsyncStorage). Editor: Diagnostics → Tulisan di App; katalog apps/portal/src/lib/app-text-catalog.json (scripts/sync-app-text-catalog.py)'],
          ['Kota cabang', 'lib/tz.ts cabangKota/tzZoneLabel/jamWithZone/instantInTzLabel; Portal lib/tz-label.ts', 'Kolom cabang_gereja.kota (migrasi cabang_kota); /auth/cabang mengirim kota'],
          ['Scanner ibadah', 'GET /admin/ibadah/:id/checkin/stats, /checkin/list?status=hadir|belum', 'assertCanScanIbadah; tanpa tanggalIbadah = hari ini zona cabang; field hadir, total, belumHadir, walkIn, late, self, byMe, checkedOut, pickedUp, scanWindow, ibadah.cabangKota'],
          ['Scanner event', 'GET /admin/event/:id/checkin/stats, /checkin/list', 'assertCanViewEventScan; event_participation.checked_in_by (migrasi event_participation_checked_in_by) → scannedBy/byMe'],
          ['Jendela per ibadah/event', 'kolom registrasi_tutup_menit, checkin_buka_menit, checkin_tutup_menit, checkin_tutup_acuan (migrasi checkin_window_config); lib/self-checkin.ts CheckinCfg/checkinBounds; lib/client-kind.ts isLegacyApp', 'NULL = bawaan (daftar tutup saat mulai; self check-in −15 / selesai +30). App < 2.5.1 menerima opensAt/closesAt bentuk bawaan (legacyWindowTimes); 2.5.1 membaca startAt/endAt/openBeforeMin/closeMin/closeRef & checkinClosesAt kalender. reservasiClosesAt / registrationClosesAt mengikuti registrasiTutupMenit; auto-cancel = max(tutup self check-in, selesai)'],
          ['Metode LATE', 'reservasi.ts & event.ts checkin; lib/attendance-report.ts CHECKIN_METHODS', 'Sudah reservasi tapi discan > 30 menit setelah mulai (dulu WALK_IN); kolom "Scan terlambat" di laporan'],
          ['Pengajuan group', 'POST /admin/group (approvalStatus), POST /:id/approve, POST /:id/reject {alasan}', 'Dari app = PENDING (migrasi group_approval); PENDING tersembunyi dari non-pembuat, join/tambah anggota ditolak (assertGroupApproved); notifikasi tipe lama GROUP_JOIN_APPROVED/REJECTED + metadata.kind; pending-counts groupApproval; Portal ?approval=PENDING'],
          ['Tiket event', 'me-event-tiket.ts totalBayar, totalBayarStatus; event list myStatus (mobile)', 'Nominal yang diberikan + CONFIRMED/PENDING; registrationClosesAt tidak dikirim untuk event sukarela di daftar'],
          ['Resolusi ayat', 'shared-types resolusiAyatSchema; lib/resolusi.ts', 'Kolom ayat_versi/kitab/bab/mulai/selesai (migrasi resolusi_ayat)'],
          ['Announcement', 'lib/announcement.ts ELS_APP_USER', 'audienceWhere & /targets hanya jemaat onboardedAt ≠ null (pemakai Els App)'],
          ['Onboarding', 'routes/auth.ts /onboarding/complete', 'Cek email bentrok & cabang aktif sebelum klaim onboardedAt'],
          ['Editor konten', 'Portal components/announcement/markdown-editor.tsx (prop tools)', 'Renungan/News KONTEN_TOOLS tanpa coret/daftar bernomor/link (SimpleMarkdown app 2.5.0); Event deskripsi semua tombol'],
          ['Badge Portal', 'GET /admin/pending-counts', '+ groupJoin, groupApproval, homecellLokasi'],
        ],
      },
      {
        kind: 'list',
        items: [
          'Migrasi (urut): approval_menu_access, cabang_kota, event_participation_checked_in_by, app_text_overrides, resolusi_ayat, group_approval — deploy: pnpm db:migrate:deploy.',
          'Mobile 2.5.1: components/ui/AppDialog.tsx appAlert (pengganti Alert.alert; DialogContainer di root & tiap Modal, handleDialogBack untuk tombol kembali Android); components/ui/DateSelectSheet.tsx (pemilih tanggal Android); scanner ScannerInfoPanel / ScanListModal; components/bible/VersePickerModal.tsx; features/share AnsweredPrayerShareCard; utils/time.ts cabangCity().',
          'App ≤ 2.5.0 tetap didukung: field baru diabaikan, aturan baru ditolak server dengan pesan (error.message tampil apa adanya).',
        ],
      },
    ],
  },
  {
    id: 'changes-2026-12',
    title: 'Perubahan Desember 2026 — Kehadiran Pelayan, Rekap Batal, Walk-in, Recap',
    icon: Smartphone,
    summary: 'Pelayan otomatis hadir (metode PELAYAN), kehadiran per orang termasuk tugas pelayanan, rekap pendaftar & jenis batal, walk-in Jemaat + pengundang, recap event. 3 migrasi.',
    blocks: [
      {
        kind: 'table',
        headers: ['Area', 'Endpoint / lokasi', 'Catatan'],
        rows: [
          ['Pelayan otomatis hadir', 'lib/pelayan-autohadir.ts autoHadirPelayanIbadah / autoHadirPelayanEvent (scheduled-jobs.ts, job auto-cancel-no-show tiap 10 menit, sebelum auto-cancel)', 'Ibadah: −10 menit sebelum self check-in dibuka; event (butuhKehadiran): 30 menit sebelum mulai s.d. selesai + 2 jam. Buat / ubah reservasi → JOIN, partisipasi → HADIR, checkinMethod PELAYAN (addedVia PELAYAN bila dibuat), joinedAt/attendedAt = jam mulai, reservedAt/registeredAt = min(ditugaskan, mulai − 1 jam). Tanpa kuota & tanpa role event. Termasuk ibadah/event anak. Tiket batal ADMIN tidak diubah'],
          ['Pelayan dibatalkan / diganti', 'reconcilePelayanIbadah / reconcilePelayanEvent, afterPetugasChanged (pelayanan.ts, ministry.ts, event.ts) + tiap putaran job', 'Hapus tiket PELAYAN yang orangnya tidak lagi bertugas — hanya ibadah tanggal ≥ hari ini & event belum selesai. Partisipasi event yang didaftarkan sendiri / berbayar dikembalikan ke DAFTAR/BAYAR'],
          ['Penanda "Anda melayani"', 'ibadahServingKeys / eventServingKeys; GET /admin/me/reservasi melayani; me-event-tiket melayani + relasi', 'App ≤ 2.5.1: tiket JOIN/HADIR tanpa tombol geser, badge relasi event dari server; build berikutnya membaca melayani (i18n tiket.serving_*)'],
          ['Status bayar PELAYANAN', 'lib/event-payment.ts paymentStatusOf → PELAYANAN; lib/event-attendance.ts myEventStatusMap payment null', 'Pelayan tanpa bayar sendiri di event berbayar/sukarela; yang membayar tetap LUNAS / MENUNGGU. Universal Form tidak meminta pelayan mengisi'],
          ['Metode PELAYAN', 'lib/attendance-report.ts CHECKIN_METHODS + METHOD_LABEL "Pelayanan"', 'isWalkIn mengecualikan PELAYAN; event-visual & ibadah-visual tidak memasukkan PELAYAN ke grafik jam datang / ketepatan / pendaftaran H-30; laporan CKids, /admin/reservasi/today?kids=1 & daftar checkout/pickup mengecualikan PELAYAN; tiket PELAYAN requiresCheckout=false'],
          ['Kehadiran per orang', 'lib/pelayan-hadir.ts ibadahHadirSql / ibadahHadirRows / ibadahHadirCount / eventPelayanRows', 'Check-in ∪ tanggal bertugas (ibadah berlangsung = ada JOIN; petugas khusus tanggal menggantikan bawaan; bawaan mulai created_at; pelayanan aktif). Dipakai jemaat-followup, /me/stats, ibadah-exec retensi, homecell-leaderboard, forecast, onboarding-roles newComerEligible'],
          ['Laporan agregat pelayan', 'lib/ibadah-team-report.ts (totalDiLokasi, pelayanTanpaCheckin, totalPerWeek = orang berbeda), lib/event-exec.ts eventServants (hadir = pelayan, checkin, tanpaCheckin), event-impact buildEventRecap', 'Excel Laporan Ibadah: pelayan orang vs tugas; Laporan Event: kolom Total di lokasi'],
          ['Rekap pendaftar & batal', 'lib/event-rekap.ts rekapPendaftar / batalJenis; GET /admin/event/:id/peserta meta.rekap; reservasi summary + ?batal=', 'Total = non-BATAL + NO_SHOW; kehadiran ÷ kuota (tanpa kuota ÷ pendaftar). cancelReason SELF / ADMIN / TIADA / NO_SHOW / FORM_*; migrasi event_cancel_reason_backfill & reservasi_cancel_reason_backfill'],
          ['Kategori tamu', 'PATCH /admin/event/:id/peserta/:pid/tamu-kategori, PATCH /admin/reservasi/:id/tamu-kategori', 'Melekat ke jemaat.tamuKategori'],
          ['Walk-in event', 'POST /admin/event/:id/walk-in-guest { kategori: JEMAAT|NEW_COMER|VISITOR, jenisJemaat, pengundangId | pengundangNama }', 'JEMAAT → isTamu=false + grantRegisterRoles, cabang = cabang event; pengundang jemaat → invitedByJemaatId + jemaat_tamu; nama bebas → event_participation.invited_by_nama (migrasi event_participation_invited_by_nama)'],
          ['Recap event', 'GET /admin/event/:id/recap, GET /admin/event/:id/recap/hero', 'Hero lewat API (canvas tidak tercemar CORS); pengundang = top 3 invitedByJemaatId tamu hadir + foto thumbDataUri 160 px; Portal components/event/event-recap-tab.tsx (warna dari gambar, logo bila kosong)'],
          ['Tamu → jemaat', 'POST /admin/jemaat/:id/jadikan-jemaat, POST /admin/jemaat-duplicate/:id/merge-tamu, lib/tamu-merge.ts', 'GET /admin/jemaat?jenis=jemaat = anggota + tamu ber-akun'],
          ['CKids', 'routes/admin/gift-stall.ts (redeem atomik updateMany stok/saldo), lib/image-thumb.ts thumbUrl', 'Katalog 512 px (mobile), riwayat 160 px — /uploads/_thumb/<size>/…'],
          ['Ulasan keluarga', 'routes/admin/me-review.ts canReviewFor', 'Keluarga / invitedByJemaatId; service_review.jemaatId = pemilik tiket'],
          ['Simulasi di Els App', 'POST /admin/simulasi/:jemaatId (menu simulasi-app), POST /auth/simulasi { kode }, lib/simulasi.ts (simulasiGuard, installSimulasiPrismaGuard)', 'Kode sekali pakai 60 detik (memori) → access token 30 menit klaim sim {by, byJemaatId, byNama}, tanpa refresh token. Token sim: selain GET/HEAD/OPTIONS → 403 SIMULASI_READONLY (logout & /telemetry dijawab no-op); semua tulisan Prisma dalam request dilewati lewat AsyncLocalStorage + prisma.$use (update/delete → baris saat ini, create → objek semu, *Many → count 0). Audit LOGIN/LOGOUT resource simulasi atas nama admin. Els App web: app/auth/simulasi.tsx, features/simulasi (banner, isSimulasi), skrip <head> di scripts/deploy-web.sh mengganti localStorage tab dengan sessionStorage; ConsentGate & popup Announcement tidak tampil'],
        ],
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Konsolidasi pelayan untuk pertemuan yang sudah lewat (sekali jalan, aman diulang)
cd /var/www/ecc-core-platform/apps/core-api
node -r dotenv/config dist/scripts/backfill-pelayan-hadir.js dotenv_config_path=../../.env            # uji coba
node -r dotenv/config dist/scripts/backfill-pelayan-hadir.js dotenv_config_path=../../.env --apply    # jalankan (backup dulu)
node -r dotenv/config dist/scripts/backfill-pelayan-hadir.js dotenv_config_path=../../.env --undo ~/backfill-pelayan-<waktu>.json`,
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Angka Hadir, kuota terisi & okupansi kini termasuk pelayan (metode PELAYAN). Statistik khusus anak & grafik jam datang harus mengecualikan PELAYAN — gunakan filter OR [{ checkinMethod: null }, { checkinMethod: { not: "PELAYAN" } }] (NOT di Prisma membuang baris NULL).',
      },
    ],
  },
  {
    id: 'changes-2026-12b',
    title: 'Perubahan Desember 2026 — Els App 2.5.2 (Chat, Push, Kabar, Keuangan)',
    icon: Smartphone,
    summary: 'Chat realtime (WebSocket), push notifikasi (Expo), Kabar Jemaat, Catatan Keuangan, profil konselor, voice note doa, kartu koordinator, API berhenti dengan rapi. Server & Portal sudah live; bagian jemaat aktif setelah Els App 2.5.2 terbit.',
    blocks: [
      {
        kind: 'table',
        headers: ['Area', 'Endpoint / lokasi', 'Catatan'],
        rows: [
          ['Chat', 'routes/admin/me-chat.ts (/admin/me/chat, dipakai app & Portal), lib/chat.ts, lib/chat-ws.ts, lib/chat-files.ts, routes/chat-file.ts, routes/admin/chat-admin.ts (menu chat, chat-moderasi)', 'Ruang otomatis HOMECELL / PELAYANAN (per cabang ≥ 2 anggota) / PELAYANAN_GLOBAL / GROUP / ADMIN + DM antar-admin; 1-lawan-1 KONSELING / DOA (anonim) / KABAR / TANYA_PIC / FEEDBACK (pool menu Portal). Anak < 13 & tamu tidak ikut. Isi terenkripsi; file PRIVAT lewat /chat-file/:id?v&exp&sig (tanda tangan dibulatkan per 3 jam → bisa di-cache). syncAllChatRooms tiap 30 menit; konseling & Tanya PIC tutup 30 hari. Saklar darurat app_config.chat_enabled'],
          ['Chat realtime', 'GET /chat/ws?token=<access token> (WebSocket RFC 6455 tanpa modul, 1 proses)', 'Server → klien: msg / edit / del / pin / read; klien → server: open / close / ping. Ruang yang sedang dibuka tidak mendapat push. Butuh Nginx location /chat/ws (Upgrade). API harus tetap 1 instance (daftar koneksi di memori)'],
          ['Ubah pesan', 'PATCH /admin/me/chat/messages/:id { isi }', 'Pesan teks sendiri, tanpa batas waktu; chat_message.edited_at → label "diedit <jam>"; WS edit; tanpa push baru; isi lama tidak disimpan'],
          ['Push', 'lib/push.ts, lib/push-broadcast.ts, routes/admin/me-push.ts (/admin/me/push token/prefs/opened), routes/admin/push-notifikasi.ts', 'Lihat bagian Notification System. Tabel push_token, push_preference, push_ticket, push_broadcast(+_open)'],
          ['Kabar Jemaat', 'lib/kabar.ts, routes/admin/me-kabar.ts, routes/admin/kabar-jemaat.ts (menu kabar-jemaat)', 'Sakit / duka / melahirkan → pastor & PIC zona, pemimpin + anggota homecell; tanpa homecell → Portal. Terenkripsi, tanpa Elsa, Simulasi ditolak'],
          ['Catatan Keuangan', 'routes/admin/me-keuangan.ts, lib/keuangan.ts, lib/keuangan-plus.ts', 'Data pribadi: tanpa route Portal, admin / Elsa tidak bisa membaca, Simulasi ditolak (KEUANGAN_PRIVAT)'],
          ['Konseling', 'routes/admin/konseling.ts /bidang*, /konselor, PUT /konselor/:jemaatId/profil, PUT /konselor/:jemaatId/tampil; routes/admin/me-konseling.ts GET /konselor', 'Profil konselor: nama bergelar, profesi, bidang keahlian. "Konselor kami" (app 2.5.2, components/konseling/KonselorList.tsx): tab "Konselor Kami" di halaman Konseling (muncul bila daftar tidak kosong; form pengajuan tidak lagi menampilkannya); hanya tampil_di_app & cakupan cabang memuat cabang jemaat (kosong = semua); konselor ikut melihat dirinya'],
          ['Prayer request', 'lib/prayer-voice.ts, routes/prayer-voice.ts, me-prayer.ts POST/DELETE /assigned/:id/voice', 'Voice note PENDOA → jemaat (kolom pendoa_voice_*, tanpa batas durasi, maks 20 MB, migrasi 20261228220000); unggah pengirim ditolak; waNumber petugas; app ≤ 2.5.1 (tanpa ?vn=1) mendapat keterangan di catatanPetugas. App 2.5.2: VoiceNote.tsx useKeepAwakeWhile (expo-keep-awake, juga rekam chat) — layar tetap menyala selama merekam supaya Android tidak menghentikan mikrofon saat layar terkunci; pauseWorship sebelum merekam'],
          ['Koordinator', 'routes/admin/ministry.ts GET /koordinator?ibadahId|eventId, GET /:id/jadwal?tanggal|eventId', 'Kartu "Anda koordinator" di detail ibadah / event (atur petugas yang sudah ditugaskan admin)'],
          ['Tamu', 'lib/tamu-status.ts TIDAK_TERGABUNG (statusAsli)', 'Jangan kirim TIDAK_TERGABUNG di field status (app ≤ 2.5.1 error)'],
          ['Server Health', 'routes/admin/server-health.ts realtime', 'Kartu Chat realtime & Push: status chat, jemaat tersambung, ruang, pesan 7 hari, laporan baru, ukuran file chat, token Expo, HP terdaftar per platform'],
          ['Portal', 'components/ui/app-version-badge.tsx (APP_NEXT)', 'Penanda ungu "Els App 2.5.2" di menu & bagian terkait; hilang sendiri setelah 2.5.2 terbit di App Versions'],
        ],
      },
      {
        kind: 'code',
        lang: 'text',
        content: `Migrasi (urut):
20261228100000_prayer_voice_note
20261228220000_prayer_pendoa_voice
20261228110000_konselor_profil
20261228120000_keuangan · 20261228120100_keuangan_notif
20261228130000_keuangan_anggaran_tujuan · 20261228130100_keuangan_info_notif
20261228140000_kabar_jemaat · 20261228140100_kabar_jemaat_notif
20261228150000_push_notifikasi
20261228160000_chat · 20261228160100_chat_notif
20261228170000_push_audience
20261228180000_chat_edit`,
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Backup: folder privat apps/core-api/private/chat (CHAT_DIR) & voice note doa (PRAYER_VOICE_DIR) TIDAK ada di /uploads — ikutkan di backup server. Role Access menu baru: chat, chat-moderasi, push-notifikasi, kabar-jemaat.',
      },
    ],
  },
  {
    id: 'map-view',
    title: 'Map View & Pemetaan Alamat',
    icon: Globe,
    summary: 'Google Maps JS di Portal, geocoding alamat jemaat, Cek Lokasi Member.',
    blocks: [
      {
        kind: 'p',
        text:
          'Portal /dashboard/map memuat Google Maps JavaScript API (libraries=marker, AdvancedMarkerElement + MarkerClusterer dari unpkg). Kunci & Map ID diambil dari server (GET /admin/map-view/config) supaya bisa diganti tanpa build ulang Portal. Menu: map-view (RBAC); pin jemaat butuh juga menu jemaat.',
      },
      {
        kind: 'table',
        headers: ['Endpoint (/admin/map-view)', 'Isi'],
        rows: [
          ['GET /', 'Cabang, Zona, homecell bertitik + yang belum punya titik'],
          ['GET /jemaat', 'Pin jemaat (foto, homecell, placeId, presisi) — hanya titik yang alamatHash-nya masih cocok'],
          ['GET /sebaran-jemaat', 'Sel kepadatan ±100 m (tanpa nama)'],
          ['GET /geocode-status · POST /geocode-run', 'Progres pemetaan (hanya hasil versi sekarang) · jalankan batch'],
          ['GET /alamat-perlu-dicek', 'Jemaat dgn status NOT_FOUND / TERLALU_UMUM'],
          ['GET /homecell/:id/member', 'Anggota + PIC + jarak garis lurus ke homecell (Cek Lokasi Member)'],
          ['GET /homecell/:id/potensial-member?radiusKm=', 'Jemaat aktif belum homecell dalam radius (0,5–50 km, maks 300 terdekat) — lib/potensial-member.ts; versi app: GET /admin/me/homecell/:id/potensial-member (PIC/pastor, privasi noHp & usia)'],
          ['GET /config', 'GOOGLE_MAPS_BROWSER_KEY + GOOGLE_MAPS_MAP_ID'],
        ],
      },
      {
        kind: 'list',
        items: [
          'Job geocoding (lib/jemaat-geocode.ts) tiap 15 menit: Google 1.000 alamat/batch (jeda 120 ms), fallback Nominatim 250/batch (1 req/detik).',
          'Query: alamat + kota cabang (dari nama cabang tanpa "ECC "), lalu versi yang dirapikan; negara pencarian dari CabangGereja.timezone (Asia/Jakarta→ID, Australia/*→AU, Asia/Kuala_Lumpur→MY, …); cadangan tanpa batas negara bila tidak ketemu.',
          'Hasil setingkat kota/kecamatan/provinsi/pulau ditolak → status TERLALU_UMUM (mencegah pin menumpuk di tengah kota).',
          'Pemrosesan ulang otomatis bila: alamat berubah (alamatHash), versi GEOCODE_VERSION naik, atau hasil Google > 30 hari. Naikkan GEOCODE_VERSION untuk memetakan ulang semua.',
          'Pin jemaat di titik yang sama disebar melingkar di Portal (sebarTitikSama) — data asli tidak diubah.',
        ],
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Kunci Google: Maps JS (browser) dibatasi Websites; Geocoding (server) dibatasi IP addresses — daftarkan IPv4 187.77.118.85 DAN IPv6 2a02:4780:59:9774::/64 (server bisa keluar lewat IPv6). REQUEST_DENIED di "Kendala terakhir" = pembatasan kunci salah.',
      },
    ],
  },
  {
    id: 'data-scripts',
    title: 'Skrip Pemeliharaan Data (scripts/*.sql)',
    icon: Database,
    summary: 'Skrip SQL sekali jalan untuk perbaikan data produksi.',
    blocks: [
      {
        kind: 'table',
        headers: ['Skrip', 'Fungsi'],
        rows: [
          ['scripts/backfill-keluarga-inti.sql', 'Hubungkan pasangan dgn anak-anak pasangannya (Ayah/Ibu ↔ Anak). -v apply=0 pratinjau, apply=1 simpan'],
          ['scripts/cari-anak-dobel.sql', 'Cari data jemaat ganda (nama sama + orang tua terkait / tanggal lahir sama) — read-only'],
          ['scripts/gabung-jemaat-dobel.sql', 'Gabungkan pasangan data ganda: pindahkan semua FK ke data yang dipertahankan, buang baris bentrok, hapus data ganda; berhenti bila keduanya punya akun login'],
        ],
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `cd /var/www/ecc-core-platform
DB_URL=$(grep '^DATABASE_URL=' .env | cut -d= -f2- | tr -d '"' | sed 's/?schema=.*//')
psql "$DB_URL" -P pager=off -v apply=0 -f scripts/<skrip>.sql   # uji (ROLLBACK)
psql "$DB_URL" -P pager=off -v apply=1 -f scripts/<skrip>.sql   # simpan (COMMIT)`,
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'Relasi keluarga baru otomatis melengkapi keluarga inti (lib/family-relation.ts lengkapiKeluargaInti): tambah anak → pasangan jadi ayah/ibu; tambah pasangan → anak-anak saling terhubung; tambah ayah/ibu → pasangan orang tua ikut terhubung.',
      },
    ],
  },
  {
    id: 'nginx',
    title: 'Nginx + SSL',
    icon: Cloud,
    summary: 'Reverse proxy config + Let\'s Encrypt SSL auto-renew.',
    blocks: [
      {
        kind: 'p',
        text:
          'Nginx 1.24 di VPS handle 4 subdomain: eccchurch.global (landing), portal.eccchurch.global (portal), api.eccchurch.global (core-api), ckids.eccchurch.global (ckids). SSL via Let\'s Encrypt / Certbot dgn auto-renew via cron.',
      },
      {
        kind: 'code',
        lang: 'nginx',
        content: `# Ticketing Tools TIDAK pakai subdomain — path /planning di server block portal.
# Taruh SEBELUM location /. Next.js planning pakai basePath '/planning', jadi proxy tanpa strip prefix.
location /planning {
  proxy_pass http://127.0.0.1:3400;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}`,
      },
      {
        kind: 'callout',
        variant: 'info',
        text: 'Karena same-origin dengan portal, planning membaca localStorage ecc-auth milik portal — tidak perlu SSO/login ulang. Di dev lokal, portal next.config punya rewrite /planning/* → localhost:3400 dengan efek yang sama.',
      },
      {
        kind: 'code',
        lang: 'nginx',
        content: `# /etc/nginx/sites-available/api.eccchurch.global
server {
  listen 443 ssl http2;
  server_name api.eccchurch.global;
  ssl_certificate /etc/letsencrypt/live/api.eccchurch.global/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/api.eccchurch.global/privkey.pem;

  client_max_body_size 20M;  # untuk upload foto

  location / {
    proxy_pass http://localhost:4100;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}`,
      },
      {
        kind: 'code',
        lang: 'nginx',
        content: `# Chat realtime (Els App 2.5.2 & Portal) — di server block api.eccchurch.global (listen 443),
# SEBELUM location /. Sudah terpasang di production (2026-12-18).
location /chat/ws {
  proxy_pass http://127.0.0.1:4100;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 120s;
  proxy_send_timeout 120s;
}`,
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Tes chat WebSocket — WAJIB --http1.1 (curl ke https memakai HTTP/2, Upgrade tidak berlaku → 404 palsu)
curl --http1.1 -s -o /dev/null -w "%{http_code}\\n" -H "Connection: Upgrade" -H "Upgrade: websocket" \\
  -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" "https://api.eccchurch.global/chat/ws?token=x"
# 401 = benar (sampai ke API, token palsu ditolak). 404/400 = blok Nginx belum ada.
# File sites-enabled berupa symlink → pakai grep -R (bukan -r) untuk mencari proxy_pass.`,
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Setup subdomain baru (contoh ckids.eccchurch.global)
# 1. DNS A record di Hostinger panel → point ke 187.77.118.85
# 2. Nginx config
sudo nano /etc/nginx/sites-available/ckids.eccchurch.global
sudo ln -s /etc/nginx/sites-available/ckids.eccchurch.global /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
# 3. SSL via certbot
sudo certbot --nginx -d ckids.eccchurch.global`,
      },
    ],
  },
  {
    id: 'pm2',
    title: 'PM2 Process Manager',
    icon: Server,
    summary: 'Cluster mode + auto-restart + log management.',
    blocks: [
      {
        kind: 'p',
        text:
          'PM2 handle 5 process (semua fork mode): ecc-core-api :4100, ecc-portal :3100, ecc-landing :3200, ecc-ckids :3300, ecc-planning :3400. Config di ecosystem.config.cjs. Auto-restart on crash, log rotation via pm2-logrotate module. ecc-core-api: kill_timeout 12000, wait_ready, listen_timeout 20000 (berhenti dengan rapi) dan HARUS 1 instance (chat WebSocket & job terjadwal di memori).',
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Cek status semua process
pm2 status

# View log real-time
pm2 logs ecc-core-api
pm2 logs ecc-core-api --lines 100 --nostream  # snapshot last 100 lines

# Restart individual dgn env reload
pm2 restart ecc-core-api --update-env
pm2 restart all --update-env

# Delete + start fresh (kalau env cache issue)
pm2 delete ecc-core-api
pm2 start ecosystem.config.cjs --only ecc-core-api

# Metrics + monitoring
pm2 monit`,
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Kalau log berisi "/usr/bin/bash: start: No such file or directory" dan restart count terus naik (mem 0b), config process di cache PM2 rusak → pm2 delete <nama> lalu pm2 start ecosystem.config.cjs --only <nama> && pm2 save. EADDRINUSE = port bentrok; cek dengan sudo ss -tulnp | grep :<port>.',
      },
    ],
  },
  {
    id: 'git',
    title: 'Git Workflow',
    icon: GitBranch,
    summary: 'Conventional commits + main branch trunk-based.',
    blocks: [
      {
        kind: 'p',
        text:
          'Trunk-based development: main branch = production. Commit dgn conventional pattern (feat/fix/chore/docs/refactor). Push langsung ke main setelah local build + tsc pass. No PR workflow (solo dev). Kalau butuh feature branch untuk experiment, boleh — merge via fast-forward atau squash.',
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `# Common commit patterns
git commit -m "feat(elsa): add dynamic entity query tool"
git commit -m "fix(dock): popover z-index tidak conflict dgn modal"
git commit -m "chore(deps): bump react-native ke 0.75.4"
git commit -m "docs(api): backend-notice in-app notifications spec"
git commit -m "refactor(family): consolidate JemaatRelasi single source"

# Cross-repo (kalau touch mobile juga)
# Terminal 1 (ecc-core-platform)
git add ... && git commit && git push

# Terminal 2 (ecc-mobile-app)
cd /Users/idea/Projects/ecc-mobile-app
git add docs/backend-request-xxx.md && git commit && git push`,
      },
    ],
  },
  {
    id: 'testing',
    title: 'Unit Testing',
    icon: FlaskConical,
    summary: 'Vitest di core-api — helper murni + guard regresi.',
    blocks: [
      {
        kind: 'p',
        text: 'Unit test pakai Vitest (apps/core-api). File *.test.ts di-exclude dari tsconfig build (tidak ikut dist). Pola: logic murni diekstrak ke lib/*.ts supaya bisa dites tanpa DB; dependency Prisma/WA di-mock via vi.mock + vi.hoisted.',
      },
      {
        kind: 'code',
        lang: 'bash',
        content: `pnpm --filter @ecc/core-api test`,
      },
      {
        kind: 'table',
        headers: ['File', 'Cakupan'],
        rows: [
          ['src/lib/wa-notif.test.ts', 'renderTemplate, sendWaIfEnabled (skip/kirim/error ditelan), cache config'],
          ['src/lib/rbac-planning.test.ts', 'Gate Planning: 401/403/lolos, cache per jemaat'],
          ['src/lib/web-action-token.test.ts', 'Token: hash, TTL, sekali pakai, expired, salah event'],
          ['src/lib/ministry-access.test.ts', 'Hak kelola ministry, validasi join, myJoinRequest'],
          ['src/schemas.test.ts', 'Zod: bulk attendance, planning'],
          ['src/wa-notif-seed.test.ts', 'Guard: semua tipe WA di code wajib ter-seed di migration'],
        ],
      },
      {
        kind: 'callout',
        variant: 'warning',
        text: 'Vitest (esbuild) membuang import yang binding-nya tidak dipakai. Kalau test mengimpor schema shared-types langsung dari src, tambahkan side-effect import \'.../schemas/common.js\' paling atas supaya extendZodWithOpenApi terpasang (.openapi() tersedia).',
      },
    ],
  },
  {
    id: 'sdk',
    title: 'Code Conventions',
    icon: Code2,
    summary: 'TypeScript strict, Zod validation, error handling patterns.',
    blocks: [
      {
        kind: 'list',
        items: [
          'TypeScript strict mode di tsconfig.json (noUncheckedIndexedAccess, exactOptionalPropertyTypes off, strict: true).',
          'Zod validation di request body wajib — pakai schema shared di packages/shared-types/src/schemas/*.',
          'Error handling: throw ApiError(status, code, message, details?) — middleware error-handler translate ke JSON response envelope.',
          'Prisma error P2002/P2003/P2025 handled otomatis di error-handler dgn friendly message.',
          'Audit log: import { audit } from "../../lib/audit.js" — call di setiap CUD action (CREATE/UPDATE/DELETE).',
          'React Query untuk fetch client-side di portal — caching + optimistic update built-in.',
          'Zustand store untuk auth state (persisted ke localStorage via zustand/middleware).',
          'Tailwind utility-first, no custom CSS classes kecuali animation keyframes.',
        ],
      },
      {
        kind: 'code',
        lang: 'typescript',
        content: `// Contoh backend endpoint pattern
import { z } from 'zod';
import { BadRequest, NotFound, ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';

const createSchema = z.object({
  nama: z.string().min(1).max(100),
  cabangId: z.string().uuid(),
});

router.post('/', async (req, res) => {
  const input = createSchema.parse(req.body);  // throws ZodError → 400
  const created = await prisma.jemaat.create({ data: input });
  audit(req, {
    action: 'CREATE',
    resource: 'jemaat',
    resourceId: created.id,
    resourceLabel: created.nama,
    after: created,
  });
  res.status(201).json({ success: true, data: created });
});`,
      },
    ],
  },
];

