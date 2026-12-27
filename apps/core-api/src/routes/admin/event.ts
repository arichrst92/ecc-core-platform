/**
 * Admin routes untuk Movement → Event.
 *
 * Pola yang dipakai banyak konsisten dengan _konten-factory.ts:
 *   - Slug auto-generate + ensureUnique
 *   - Audience scope (sinodeId / cabangId)
 *   - Hero image upload (sharp → webp)
 *
 * Tambahan event-spesifik:
 *   - QRIS image upload (info pembayaran per event)
 *   - Participation lifecycle (DAFTAR → MENUNGGU_VERIFIKASI → BAYAR → HADIR / BATAL)
 *   - Bukti transfer upload per participation + admin approval
 */
import { notifyEventCancelledBy, notifyEventDeleted } from '../../lib/ticket-cancel-notify.js';
import { pushEventPublished } from '../../lib/push-broadcast.js';
import { afterPetugasChanged } from '../../lib/pelayan-autohadir.js';
import { grantRegisterRoles } from '../../lib/onboarding-roles.js';
import { isPortalFulltimer } from '../../lib/scan-access.js';
import { pendingPaymentByEvent } from '../../lib/event-payment-pending.js';
import { DEFAULT_TZ, cabangKota, calendarDateOf, eventDateLabel, instantInTzLabel, jamWithZone, todayInTz, tzOr } from '../../lib/tz.js';
import { myEventStatusMap } from '../../lib/event-attendance.js';
import { audienceLabel, eventAudienceInclude, eventAudienceStatus, eventAudienceVisibleWhereFull, saveEventAudience } from '../../lib/event-audience.js';
import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import {
  createEventSchema,
  updateEventSchema,
  registerEventParticipationSchema,
  updateEventParticipationSchema,
  batchRegisterEventParticipationSchema,
  createEventDonationSchema,
  updateEventDonationSchema,
  linkEventPelayananSchema,
  assignEventVolunteerSchema,
  updateEventVolunteerSchema,
  eventCheckinSchema,
  paginationQuerySchema,
  parseYoutubeStreamId,
} from '@ecc/shared-types';
import { ApiError, BadRequest, Conflict, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { kategoriKey, resolveTamu, tamuInputSchema, scanTamuInfo } from '../../lib/tamu.js';
import { MAPS_URL_ERROR, mapsUrlToFields, radiusPointError } from '../../lib/geo.js';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { appAtLeast, isMobileClient } from '../../lib/client-kind.js';
import { ageYears } from '../../lib/reservasi-window.js';
import { sendEventExport } from '../../lib/event-export.js';
import { eventCancelClosesAt, eventGivingWindow, eventOnlineRegClosesAt, eventRegistrationClosesAt, givingWindowError, onlineRegClosedMessage } from '../../lib/event-time.js';
import {
  saveContentHero,
  deleteContentHero,
  saveEventQris,
  deleteEventQris,
  saveEventBuktiTransfer,
  deleteEventBuktiTransfer,
  saveEventDonationBukti,
  deleteEventDonationBukti,
} from '../../lib/storage.js';
import { idOrSlugWhere } from '../../lib/id-or-slug.js';
import { getFamilyJemaatIds } from '../../lib/family-relation.js';
import { flexImageUpload } from '../../lib/image-upload.js';
import { hasMenuAccessFor, requireMenuP } from '../../middleware/require-menu.js';
import { lockEventParam } from '../../lib/event-lock.js';
import { awardEventKidsPoint } from '../../lib/event-kids-point.js';
import { GIVING_HIDDEN_NOTE, PAY_MENU_SUKARELA, PAY_MENU_TETAP, hideGivingFor, maskGivingRow, payMenuFor } from '../../lib/giving-privacy.js';
import { paymentOkForCheckin, paymentStatusOf, selfCancelBlockedReason } from '../../lib/event-payment.js';
import { createNotification, createNotificationBatch, resolveGuardianJemaatIds } from '../../lib/notification.js';
import { sendWaIfEnabled } from '../../lib/wa-notif.js';
import { assertWalkInOpen, eventScanWindow } from '../../lib/scan-window.js';
import { inviterNames, scanWindowInfo } from '../../lib/scanner-info.js';
import {
  notifyTugasUpdated,
  parseTugas,
  refreshTugasNames,
  resolveTugas,
  tugasVisiblePelayanan,
  tugasBodyInput,
  tugasDbValue,
  tugasSig,
} from '../../lib/pelayanan-tugas.js';
import { lockGrupSesi, normGrupSesi, sesiConflict, sesiError, sesiMessage } from '../../lib/event-sesi.js';
import { createWalkInParticipation, walkInAllowed } from '../../lib/event-walkin.js';
import { buildEventVisual } from '../../lib/event-visual.js';
import { buildEventAnalisa } from '../../lib/event-analisa.js';
import { buildEventDampak, buildEventLive, buildEventRecap } from '../../lib/event-impact.js';
import path from 'node:path';
import { PUBLIC_UPLOADS_PREFIX, UPLOADS_DIR, deleteEventLampiranDir } from '../../lib/storage.js';
import { eventLampiranRouter } from './event-lampiran.js';
import { lampiranFor } from '../../lib/event-lampiran.js';
import { buildOnlineView, familyCheckedIn, isOnlineMode, legacyOnlineBlock, loadOnline } from '../../lib/event-online.js';
import type { EventOnlineInput } from '@ecc/shared-types';
import { BATAL_KETERANGAN, BATAL_LABEL, rekapPendaftar } from '../../lib/event-rekap.js';
import { buildEventRules } from '../../lib/event-rules-text.js';
import {
  assertEventEligible,
  KIDS_EVENT_LABEL,
  isEligible,
  notEligibleMessage,
  requirementLabel,
  revokeEventRole,
  syncEventRoleForStatus,
} from '../../lib/event-role.js';

/** Kolom event anak + point otomatis (2026-12). Bukan event anak → point dikosongkan. */
function kidsEventData(
  input: { isKidsEvent?: boolean; kidsPoint?: number | null; kidsPointVia?: string[] },
  create: boolean,
): { isKidsEvent?: boolean; kidsPoint?: number | null; kidsPointVia?: string[] } {
  if (input.isKidsEvent === undefined && !create) {
    return {
      ...(input.kidsPoint !== undefined ? { kidsPoint: input.kidsPoint || null } : {}),
      ...(input.kidsPointVia !== undefined ? { kidsPointVia: [...new Set(input.kidsPointVia)] } : {}),
    };
  }
  const on = !!input.isKidsEvent;
  return {
    isKidsEvent: on,
    kidsPoint: on ? input.kidsPoint || null : null,
    kidsPointVia: on ? [...new Set(input.kidsPointVia ?? ['SCAN', 'PORTAL'])] : [],
  };
}

export const eventRouter = Router();

// Upload pakai `flexImageUpload()` dari lib — accept field name fleksibel
// (foto/bukti/file/image), MIME lebih luas (HEIC/HEIF untuk iOS), max 5MB.

/**
 * Resolve approver jemaatId untuk approve action di event participation/donation.
 *
 * Approver field di EventParticipation + EventDonation relasi ke Jemaat
 * (bukan User). Kalau JWT stale (mis. setelah `prisma migrate reset` di local
 * dev), `req.user.jemaatId` bisa point ke jemaat yang sudah tidak ada di DB
 * → Prisma throw P2025 saat nested connect. Helper ini verify dulu — kalau
 * tidak ada, return undefined (approver field di-skip, audit trail tetap
 * jalan tanpa attribution).
 *
 * Catatan: kalau ini sering terjadi (production), pertimbangkan force logout
 * user. Untuk dev local, biar tidak block flow.
 */
async function resolveApproverJemaatId(
  req: import('express').Request,
): Promise<string | undefined> {
  const jemaatId = req.user?.jemaatId;
  if (!jemaatId) return undefined;
  const exists = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    select: { id: true },
  });
  if (!exists) {
    // JWT stale — jemaat tidak ada di DB. Skip approver attribution
    // supaya operasi tidak fail. Frontend tetap dapat success response.
    return undefined;
  }
  return jemaatId;
}

/**
 * Resolve Event by id (UUID) atau slug — throw NotFound kalau tidak ada.
 * Pakai untuk endpoint mobile-facing yang accept keduanya (mis. donations).
 *
 * Kalau langsung `prisma.event.findUnique({ where: { id: key } })`, Postgres
 * throw `invalid input syntax for type uuid` (P2023) saat key bukan UUID
 * (mis. slug "penggalangan-dana-2026").
 */
async function resolveEventByIdOrSlug(idOrSlug: string) {
  const event = await prisma.event.findFirst({ where: idOrSlugWhere(idOrSlug) });
  if (!event) throw NotFound('Event tidak ditemukan');
  return event;
}

// ------------------------------------------------------------
//  Role jemaat: syarat daftar + role yang diberikan
// ------------------------------------------------------------

/** Pastikan sub-role milik role, dan status milik sub-role. */
async function validateRoleTriple(
  roleId: string,
  subRoleId: string | null | undefined,
  statusId: string | null | undefined,
  label: string,
) {
  const role = await prisma.role.findUnique({ where: { id: roleId }, select: { id: true } });
  if (!role) throw BadRequest(`${label}: role tidak ditemukan`);
  if (subRoleId) {
    const sub = await prisma.subRole.findUnique({ where: { id: subRoleId }, select: { roleId: true } });
    if (!sub || sub.roleId !== roleId) throw BadRequest(`${label}: sub-role tidak sesuai role`);
  } else if (statusId) {
    throw BadRequest(`${label}: status butuh sub-role`);
  }
  if (statusId) {
    const st = await prisma.subRoleStatus.findUnique({ where: { id: statusId }, select: { subRoleId: true } });
    if (!st || st.subRoleId !== subRoleId) throw BadRequest(`${label}: status tidak sesuai sub-role`);
  }
}

type RoleConfigInput = {
  roleRequirements?: { roleId: string; subRoleId?: string | null; subRoleStatusId?: string | null }[];
  grantRoleId?: string | null;
  grantSubRoleId?: string | null;
  grantSubRoleStatusId?: string | null;
};

/** Validasi lalu simpan syarat (replace all) — grant field disimpan oleh caller. */
async function saveRoleConfig(eventId: string, input: RoleConfigInput) {
  if (input.grantRoleId) {
    await validateRoleTriple(input.grantRoleId, input.grantSubRoleId, input.grantSubRoleStatusId, 'Role yang diberikan');
  }
  if (input.roleRequirements === undefined) return;
  for (const [i, r] of input.roleRequirements.entries()) {
    await validateRoleTriple(r.roleId, r.subRoleId, r.subRoleStatusId, `Syarat #${i + 1}`);
  }
  await prisma.$transaction([
    prisma.eventRoleRequirement.deleteMany({ where: { eventId } }),
    prisma.eventRoleRequirement.createMany({
      data: input.roleRequirements.map((r) => ({
        eventId,
        roleId: r.roleId,
        subRoleId: r.subRoleId ?? null,
        subRoleStatusId: r.subRoleStatusId ?? null,
      })),
    }),
  ]);
}

const roleConfigInclude = {
  roleRequirements: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      role: { select: { id: true, nama: true } },
      subRole: { select: { id: true, nama: true } },
      subRoleStatus: { select: { id: true, nama: true } },
    },
  },
  grantRole: { select: { id: true, nama: true } },
  grantSubRole: { select: { id: true, nama: true } },
  grantSubRoleStatus: { select: { id: true, nama: true } },
};

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .substring(0, 250);
}

async function ensureUniqueSlug(base: string, excludeId?: string): Promise<string> {
  let slug = base;
  let n = 1;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const existing = await prisma.event.findUnique({ where: { slug } });
    if (!existing || existing.id === excludeId) return slug;
    n += 1;
    slug = `${base}-${n}`;
    if (n > 100) throw BadRequest('Tidak bisa generate slug unique');
  }
}

// ============================================================
//  Event online / hybrid (2026-12) — link di tabel EventOnline
// ============================================================

/** Validasi kombinasi jenis event + link + kehadiran; lempar BadRequest bila salah. */
async function assertOnlineConfig(p: {
  eventId?: string;
  mode: string;
  online: EventOnlineInput | null | undefined;
  butuhKehadiran: boolean;
  allowSelfCheckin: boolean;
}) {
  if (!isOnlineMode(p.mode)) return;
  const hasLink = p.online ? true : p.online === null ? false : p.eventId ? !!(await loadOnline(p.eventId)) : false;
  if (!hasLink) throw BadRequest('Event online / hybrid wajib diisi link acara online.');
  if (p.online?.streamInApp && !parseYoutubeStreamId(p.online.url)) {
    throw BadRequest('"Stream di app" hanya untuk link video / live YouTube (mis. youtube.com/watch?v=…, youtu.be/…, youtube.com/live/…). Matikan opsi ini atau ganti linknya.');
  }
  // Link baru dibuka setelah self check-in → peserta online harus bisa self check-in.
  if (p.butuhKehadiran && !p.allowSelfCheckin) {
    throw BadRequest('Event online / hybrid yang mencatat kehadiran wajib mengizinkan self check-in (peserta online check-in dari app sebelum link dibuka).');
  }
}

/** Simpan link online: undefined = tidak diubah, null / mode OFFLINE = hapus. */
async function saveOnline(eventId: string, mode: string, online: EventOnlineInput | null | undefined) {
  if (!isOnlineMode(mode) || online === null) {
    await prisma.eventOnline.deleteMany({ where: { eventId } });
    return;
  }
  if (!online) return;
  const data = {
    url: online.url,
    info: online.info || null,
    visibilitas: online.visibilitas,
    bukaMenit: online.bukaMenit,
    streamInApp: !!online.streamInApp && !!parseYoutubeStreamId(online.url),
  };
  await prisma.eventOnline.upsert({ where: { eventId }, create: { eventId, ...data }, update: data });
}

// ============================================================
//  Event CRUD
// ============================================================

/**
 * RBAC endpoint pengelolaan event (Portal). Fulltimer selalu lolos; selain itu
 * wajib akses menu "Event". Endpoint jemaat (daftar diri/keluarga, batal,
 * unggah bukti miliknya, check-in) memakai pemeriksaan kepemilikan sendiri.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- `any` menjaga inferensi :param Express di handler berikutnya.
const W = (level: 'read' | 'write' | 'delete' = 'write'): any => (req: import('express').Request, _res: unknown, next: (e?: unknown) => void) => {
  requireMenuP(req, 'event', level).then(() => next(), next);
};
/**
 * Verifikasi pembayaran (approve / tolak bukti transfer, ubah status bayar) =
 * Role Access "Verifikasi Pembayaran Event" (tulis) — terpisah dari mengelola event.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PAY: any = (req: import('express').Request, _res: unknown, next: (e?: unknown) => void) => {
  // Nominal tetap → "Verifikasi Pembayaran Event"; sukarela → "Verifikasi Pemberian Sukarela" (2026-12).
  requirePayMenu(req, req.params.id!).then(() => next(), next);
};
async function requirePayMenu(req: import('express').Request, eventIdOrSlug: string, tipeBayar?: string) {
  const tipe = tipeBayar ?? (await prisma.event.findFirst({ where: idOrSlugWhere(eventIdOrSlug), select: { tipeBayar: true } }))?.tipeBayar;
  await requireMenuP(req, payMenuFor(tipe), 'write');
}
/** Jenis event yang boleh diverifikasi user ini (badge & filter "Perlu verifikasi"). */
async function verifiableTipe(req: import('express').Request, level: 'read' | 'write' = 'read'): Promise<string[]> {
  const [tetap, sukarela] = await Promise.all([
    hasMenuAccessFor(req.user, PAY_MENU_TETAP, level),
    hasMenuAccessFor(req.user, PAY_MENU_SUKARELA, level),
  ]);
  return [...(tetap ? ['NOMINAL_TETAP'] : []), ...(sukarela ? ['NOMINAL_BEBAS'] : [])];
}
/** Pengelola event = Role Access menu Event (tulis). Berlaku juga untuk Fulltimer. */
async function isEventManager(req: import('express').Request): Promise<boolean> {
  // Sesi tautan web (pembayaran) selalu level jemaat.
  if (!req.user || (req as { webAction?: unknown }).webAction) return false;
  return hasMenuAccessFor(req.user, 'event', 'write');
}

eventRouter.get('/', async (req, res) => {
  const q = paginationQuerySchema.parse(req.query);
  const sinodeId = typeof req.query.sinodeId === 'string' ? req.query.sinodeId : undefined;
  const cabangId = typeof req.query.cabangId === 'string' ? req.query.cabangId : undefined;
  const tipeBayar = typeof req.query.tipeBayar === 'string' ? req.query.tipeBayar : undefined;
  const isPublishedRaw = req.query.isPublished;
  const isPublished =
    isPublishedRaw === 'true' ? true : isPublishedRaw === 'false' ? false : undefined;

  // Date window filter for calendar navigation (per backend-request-event-list-
  // month-scoped.md 2026-09-02). Kalau BOTH from + to kirim, filter server-side.
  // Multi-day event (tanggalSelesai > tanggalMulai) yg overlap window include-in.
  const fromRaw = typeof req.query.from === 'string' ? req.query.from : undefined;
  const toRaw = typeof req.query.to === 'string' ? req.query.to : undefined;
  const fromDate = fromRaw ? new Date(fromRaw) : undefined;
  const toDate = toRaw ? new Date(toRaw) : undefined;
  if (fromDate && isNaN(fromDate.getTime())) {
    throw BadRequest('Query `from` tidak valid — pakai format YYYY-MM-DD');
  }
  if (toDate && isNaN(toDate.getTime())) {
    throw BadRequest('Query `to` tidak valid — pakai format YYYY-MM-DD');
  }
  // Include full day of `to` (end-of-day).
  const toEndOfDay = toDate
    ? new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate(), 23, 59, 59, 999)
    : undefined;

  const where: Prisma.EventWhereInput = {};
  if (sinodeId) where.sinodeId = sinodeId;
  // cabangId=none → event tanpa cabang (Global / Sinode) — dipakai filter Portal.
  if (cabangId === 'none') where.cabangId = null;
  else if (cabangId) where.cabangId = cabangId;
  if (typeof isPublished === 'boolean') where.isPublished = isPublished;
  const isActiveRaw = req.query.isActive;
  if (isActiveRaw === 'true' || isActiveRaw === 'false') where.isActive = isActiveRaw === 'true';
  // Portal: pendaftaran=penuh → kuota sudah tercapai (hitungan sama dengan pesertaCount:
  // bukan BATAL, kecuali batal otomatis no-show).
  // Portal: pembayaran=perlu-verifikasi → event yang punya bukti transfer menunggu verifikasi.
  if (req.query.pembayaran === 'perlu-verifikasi') {
    const ids = [...(await pendingPaymentByEvent(undefined, await verifiableTipe(req))).keys()];
    where.AND = [...(where.AND ? (Array.isArray(where.AND) ? where.AND : [where.AND]) : []), { id: { in: ids } }];
  }
  if (req.query.pendaftaran === 'penuh') {
    const full = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM "event" e
      WHERE e.quota_peserta IS NOT NULL
        AND e.quota_peserta <= (
          SELECT COUNT(*) FROM "event_participation" p
          WHERE p.event_id = e.id AND (p.status <> 'BATAL' OR p.cancel_reason = 'NO_SHOW')
        )`;
    where.id = { in: full.map((r) => r.id) };
  }
  if (tipeBayar && ['GRATIS', 'NOMINAL_TETAP', 'NOMINAL_BEBAS'].includes(tipeBayar)) {
    where.tipeBayar = tipeBayar as Prisma.EventWhereInput['tipeBayar'];
  }
  if (q.search) {
    where.OR = [
      { judul: { contains: q.search, mode: 'insensitive' } },
      { ringkasan: { contains: q.search, mode: 'insensitive' } },
    ];
  }
  if (fromDate || toEndOfDay) {
    // Overlap logic:
    //   include kalau tanggalMulai <= to  AND  (tanggalSelesai >= from OR tanggalSelesai IS NULL AND tanggalMulai >= from)
    // Simpler DNF: tanggalMulai in window OR (tanggalSelesai != null && tanggalSelesai in window) OR (tanggalMulai < from AND tanggalSelesai > to)
    const conds: Prisma.EventWhereInput[] = [];
    // Case 1: tanggalMulai in window
    conds.push({
      tanggalMulai: {
        ...(fromDate ? { gte: fromDate } : {}),
        ...(toEndOfDay ? { lte: toEndOfDay } : {}),
      },
    });
    // Case 2: multi-day event that starts before `from` but ends inside window
    if (fromDate) {
      conds.push({
        tanggalSelesai: { not: null, gte: fromDate },
        tanggalMulai: { lt: fromDate },
        ...(toEndOfDay ? {} : {}),
      });
    }
    where.AND = [...(where.AND ? (Array.isArray(where.AND) ? where.AND : [where.AND]) : []), { OR: conds }];
  }

  // Audiens level pelayanan: di app, event khusus pelayanan hanya untuk anggotanya
  // (+ peserta terdaftar & petugas event). Portal (pengelola) melihat semua.
  if (isMobileClient(req) && req.user?.jemaatId) {
    where.AND = [...(where.AND ? (Array.isArray(where.AND) ? where.AND : [where.AND]) : []), await eventAudienceVisibleWhereFull(req.user.jemaatId)];
  }

  // Tab Portal: periode=upcoming (belum selesai, terdekat dulu) | past (sudah lewat, terbaru dulu).
  // Batas = awal hari ini (WIB); event multi-hari dihitung dari tanggal selesai.
  const periode = req.query.periode === 'upcoming' || req.query.periode === 'past' ? req.query.periode : undefined;
  const cutoff = todayInTz(DEFAULT_TZ);
  const upcomingWhere: Prisma.EventWhereInput = {
    OR: [{ tanggalSelesai: { gte: cutoff } }, { tanggalSelesai: null, tanggalMulai: { gte: cutoff } }],
  };
  const pastWhere: Prisma.EventWhereInput = {
    OR: [{ tanggalSelesai: { lt: cutoff } }, { tanggalSelesai: null, tanggalMulai: { lt: cutoff } }],
  };
  const baseWhere = where;
  const listWhere: Prisma.EventWhereInput = periode
    ? { AND: [baseWhere, periode === 'upcoming' ? upcomingWhere : pastWhere] }
    : baseWhere;

  // App (tab Event, Beranda, Kalender) memakai jendela from/to tanpa `limit` →
  // dulu kena limit bawaan 20 + urut terjauh dulu, sehingga event TERDEKAT
  // terpotong bila total event semua cabang > 20 (app menyaring cabang di HP).
  // Jendela tanggal sudah membatasi data → halaman pertama selalu memuat
  // sampai 500 event (Beranda app minta limit 30 lalu menyaring cabang di HP),
  // diurutkan dari yang terdekat. Portal (pakai `periode`) tidak berubah.
  const windowed = !!(fromDate || toEndOfDay) && !periode;
  const take = windowed && q.page === 1 ? Math.max(q.limit, 500) : q.limit;
  const ascending = periode === 'upcoming' || windowed;

  const [rows, total, upcomingCount, pastCount] = await Promise.all([
    prisma.event.findMany({
      where: listWhere,
      skip: (q.page - 1) * take,
      take,
      orderBy: ascending
        ? [{ tanggalMulai: 'asc' }, { jamMulai: 'asc' }, { createdAt: 'desc' }]
        : [{ tanggalMulai: 'desc' }, { createdAt: 'desc' }],
      include: {
        sinode: { select: { id: true, nama: true } },
        cabang: { select: { id: true, nama: true, timezone: true } },
        author: { select: { id: true, jemaat: { select: { namaLengkap: true } } } },
        ...eventAudienceInclude,
        // pesertaCount exclude BATAL (per backend-request-pesertacount-exclude-batal.md
        // 2026-09-01). Alias `partisipasiAll` return total termasuk BATAL untuk audit.
        _count: {
          select: {
            // No-show yang dibatalkan otomatis tetap dihitung sebagai pendaftar.
            partisipasi: { where: { OR: [{ status: { not: 'BATAL' } }, { cancelReason: 'NO_SHOW' }] } },
          },
        },
      },
    }),
    prisma.event.count({ where: listWhere }),
    periode ? prisma.event.count({ where: { AND: [baseWhere, upcomingWhere] } }) : Promise.resolve(null),
    periode ? prisma.event.count({ where: { AND: [baseWhere, pastWhere] } }) : Promise.resolve(null),
  ]);

  // Badge "perlu verifikasi" per event (Portal) — hanya untuk yang boleh memverifikasi.
  const payTipe = isMobileClient(req) ? [] : await verifiableTipe(req);
  const pendingPay = payTipe.length ? await pendingPaymentByEvent(rows.map((r) => r.id), payTipe) : null;
  // Kartu event di app: status partisipasi saya (sudah memberi / menunggu / belum bayar).
  const myStatus =
    isMobileClient(req) && req.user?.jemaatId ? await myEventStatusMap(req.user.jemaatId, rows) : null;
  const data = rows.map((r) => ({
    ...r,
    pesertaCount: r._count.partisipasi,
    ...(myStatus ? { myStatus: myStatus.get(r.id) ?? null } : {}),
    // App (2026-12): kartu event SELALU menulis jumlah terdaftar, juga setelah
    // self check-in dibuka (tanpa hadirCount/checkinOpensAt → app pakai pesertaCount).
    hadirCount: null,
    checkinOpensAt: null,
    ...(pendingPay ? { pendingPaymentCount: pendingPay.get(r.id) ?? 0 } : {}),
    // Batas pendaftaran online (countdown di app) = saat event dimulai, atau
    // registrasiTutupMenit sebelum/sesudah mulai bila diatur per event.
    // Hitung mundur di KARTU event (app). Event sukarela tidak diberi hitung mundur →
    // tidak dikirim di daftar (app lama pun langsung tidak menampilkannya). Detail
    // event tetap mengirimnya (dipakai menutup pendaftaran saat event mulai).
    ...(r.tipeBayar === 'NOMINAL_BEBAS' ? {} : { registrationClosesAt: eventRegistrationClosesAt(r, tzOr(r.cabang?.timezone)).toISOString() }),
  }));

  res.json({
    success: true,
    data,
    meta: {
      page: q.page,
      limit: take,
      total,
      totalPages: Math.ceil(total / take),
      ...(periode ? { counts: { upcoming: upcomingCount, past: pastCount } } : {}),
    },
  });
});

// GET /admin/event/grup-sesi — kode grup sesi yang sedang dipakai (event yang
// belum lewat) + daftar event-nya. Untuk saran isian di form event Portal.
eventRouter.get('/grup-sesi', W('read'), async (_req, res) => {
  const cutoff = todayInTz(DEFAULT_TZ);
  const rows = await prisma.event.findMany({
    where: {
      grupSesi: { not: null },
      isActive: true,
      OR: [{ tanggalSelesai: { gte: cutoff } }, { tanggalSelesai: null, tanggalMulai: { gte: cutoff } }],
    },
    orderBy: [{ tanggalMulai: 'asc' }, { jamMulai: 'asc' }],
    select: { id: true, judul: true, jamMulai: true, tanggalMulai: true, grupSesi: true, cabang: { select: { nama: true } } },
  });
  const groups = new Map<string, { kode: string; events: { id: string; judul: string; jamMulai: string | null; tanggalMulai: Date; cabang: string | null }[] }>();
  for (const r of rows) {
    const g = groups.get(r.grupSesi!) ?? { kode: r.grupSesi!, events: [] };
    g.events.push({ id: r.id, judul: r.judul, jamMulai: r.jamMulai, tanggalMulai: r.tanggalMulai, cabang: r.cabang?.nama ?? null });
    groups.set(r.grupSesi!, g);
  }
  res.json({ success: true, data: [...groups.values()] });
});

// Detail by id atau slug.
// Note: pakai helper `idOrSlugWhere` supaya tidak crash Postgres saat key
// adalah slug — kalau langsung `OR: [{id: key}, {slug: key}]` dan key bukan
// UUID, Postgres throw `invalid input syntax for type uuid`.
//
// Response include `myParticipation` field — partisipasi user current (atau
// null kalau belum daftar). Per request mobile 2026-05-21 `backend-request-
// event-participation-status.md`. Mobile pakai field ini sebagai source of
// truth untuk render CTA event detail ("Daftar Sekarang" vs "Lanjut Pembayaran"
// vs "Menunggu Verifikasi" dll) — daripada rely on local storage yang fragile
// di edge case (fresh install, device change, storage corruption).
eventRouter.get('/:idOrSlug', async (req, res) => {
  const key = req.params.idOrSlug;
  const item = await prisma.event.findFirst({
    where: idOrSlugWhere(key),
    include: {
      sinode: { select: { id: true, nama: true } },
      cabang: { select: { id: true, nama: true, timezone: true } },
      author: { select: { id: true, jemaat: { select: { id: true, namaLengkap: true } } } },
      ...roleConfigInclude,
      ...eventAudienceInclude,
      // pesertaCount exclude BATAL (per backend-request-pesertacount-exclude-batal.md 2026-09-01).
      _count: {
        select: {
          // No-show yang dibatalkan otomatis tetap dihitung sebagai pendaftar.
          partisipasi: { where: { OR: [{ status: { not: 'BATAL' } }, { cancelReason: 'NO_SHOW' }] } },
        },
      },
    },
  });
  if (!item) throw NotFound('Event tidak ditemukan');

  // Resolve myParticipation kalau user authenticated.
  // Tetap include field-nya (null kalau belum daftar) supaya mobile bisa
  // distinguish "belum daftar" vs "field absent karena server outdated".
  let myParticipation: unknown = null;
  let familyParticipationsCount = 0;
  // Syarat role: label untuk ditampilkan + apakah user boleh daftar.
  const requirementLabels = item.roleRequirements.map(requirementLabel);
  let myEligible: boolean | null = item.roleRequirements.length === 0 ? true : null;
  if (req.user && item.roleRequirements.length > 0) {
    const roles = await prisma.jemaatRole.findMany({
      where: { jemaatId: req.user.jemaatId, isActive: true },
      select: { roleId: true, subRoleId: true, subRoleStatusId: true },
    });
    myEligible = isEligible(item.roleRequirements, roles);
  }
  // Audiens level pelayanan → tampil sebagai syarat (app lama pun sudah
  // menampilkan requirementLabels / eligibilityMessage).
  let audienceFailLabel: string | null = null;
  if (item.audiencePelayanan.length) {
    const aud = await eventAudienceStatus(item.id, req.user?.jemaatId ?? null);
    const label = audienceLabel(aud.names)!;
    requirementLabels.push(label);
    if (req.user) {
      if (!aud.ok) {
        myEligible = false;
        audienceFailLabel = label;
      } else if (myEligible === null) myEligible = true;
    }
  }
  // Event anak: syarat usia ditampilkan (dicek per peserta saat daftar — orang tua
  // tetap boleh menekan Daftar untuk anaknya, jadi myEligible tidak diubah).
  if (item.isKidsEvent) {
    requirementLabels.push(KIDS_EVENT_LABEL);
    // Badge "Syarat terpenuhi" menyesatkan untuk orang tua → tanpa badge.
    if (myEligible === true) myEligible = null;
  }
  if (req.user) {
    const row = await prisma.eventParticipation.findUnique({
      where: { eventId_jemaatId: { eventId: item.id, jemaatId: req.user.jemaatId } },
      select: {
        id: true,
        eventId: true,
        jemaatId: true,
        status: true,
        nominalBayar: true,
        catatan: true,
        buktiTransferUrl: true,
        registeredAt: true,
        paidAt: true,
        attendedAt: true,
        cancelledAt: true,
      },
    });
    myParticipation = row ?? null;

    // familyParticipationsCount (mobile UI indicator "N pendaftaran")
    // include self + family, exclude BATAL. Cheap because scoped ke satu event.
    const familyIds = await getFamilyJemaatIds(req.user.jemaatId);
    familyParticipationsCount = await prisma.eventParticipation.count({
      where: {
        eventId: item.id,
        jemaatId: { in: Array.from(familyIds) },
        status: { not: 'BATAL' },
      },
    });
  }

  // Tim pelayanan event (petugas tiap pelayanan) — tampil di detail event app,
  // bentuk sama dengan petugas di detail ibadah.
  const petugasRows = await prisma.eventPelayananPetugas.findMany({
    where: { eventPelayanan: { eventId: item.id, pelayanan: { isActive: true } }, jemaat: { isActive: true } },
    select: {
      id: true,
      jemaatId: true,
      tugas: true,
      pelayananRole: { select: { nama: true, level: true } },
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
      eventPelayanan: { select: { pelayanan: { select: { id: true, nama: true, ikon: true, warna: true } } } },
    },
  });
  // 2.5.0 — tugas hanya untuk petugas pelayanan itu (dan rekannya) & koordinatornya.
  const viewer = req.user?.jemaatId ?? null;
  const byPel = new Map<string, string[]>();
  for (const p of petugasRows) {
    const k = p.eventPelayanan.pelayanan.id;
    byPel.set(k, [...(byPel.get(k) ?? []), p.jemaatId]);
  }
  const tugasFor = await tugasVisiblePelayanan(
    viewer,
    [...byPel].map(([pelayananId, jemaatIds]) => ({ pelayananId, jemaatIds })),
    item.cabangId,
  );
  const myPelEvent = new Set(
    petugasRows.filter((p) => viewer && p.jemaatId === viewer).map((p) => p.eventPelayanan.pelayanan.nama),
  );
  const petugas = petugasRows
    .map((p) => ({
      id: p.id,
      pelayananNama: p.eventPelayanan.pelayanan.nama,
      pelayananIkon: p.eventPelayanan.pelayanan.ikon,
      pelayananWarna: p.eventPelayanan.pelayanan.warna,
      role: p.pelayananRole.nama,
      level: p.pelayananRole.level,
      jemaat: p.jemaat,
      ...(tugasFor.has(p.eventPelayanan.pelayanan.id) ? { tugas: parseTugas(p.tugas) } : {}),
      ...(viewer && p.jemaatId === viewer ? { isMe: true } : {}),
    }))
    .sort((a, b) => {
      // 2026-11: pelayanan tempat viewer bertugas paling atas & dirinya paling depan
      // (app meringkas tim besar — dulu petugas tidak menemukan tugasnya).
      const ma = myPelEvent.has(a.pelayananNama) ? 0 : 1;
      const mb = myPelEvent.has(b.pelayananNama) ? 0 : 1;
      return (
        ma - mb ||
        a.pelayananNama.localeCompare(b.pelayananNama) ||
        (a.isMe === b.isMe ? 0 : a.isMe ? -1 : 1) ||
        b.level - a.level ||
        a.jemaat.namaLengkap.localeCompare(b.jemaat.namaLengkap)
      );
    })
    .map(({ level: _l, ...r }) => r);
  await refreshTugasNames(petugas.flatMap((p) => (p.tugas ? [p.tugas] : [])));

  // Lampiran (2026-12): khusus peserta → terdaftar (diri/keluarga), pelayan event,
  // atau pengelola event di Portal. App ≤ 2.5.1 mengabaikan field ini.
  const canSeePesertaLampiran =
    familyParticipationsCount > 0 ||
    myPelEvent.size > 0 ||
    (!isMobileClient(req) && !!req.user && (await hasMenuAccessFor(req.user, 'event', 'read')));
  const lampiranInfo = await lampiranFor(item.id, canSeePesertaLampiran);

  // Event online / hybrid (2026-12): link hanya bila boleh & sudah waktunya (lib/event-online.ts).
  let online: ReturnType<typeof buildOnlineView> = null;
  let onlineConfig: Awaited<ReturnType<typeof loadOnline>> = null;
  if (isOnlineMode(item.modeEvent)) {
    const cfg = await loadOnline(item.id);
    const isPortalManager = !isMobileClient(req) && canSeePesertaLampiran && !!req.user && (await isEventManager(req));
    if (isPortalManager) onlineConfig = cfg;
    const checkedIn =
      isPortalManager ||
      (req.user ? await familyCheckedIn(item.id, Array.from(await getFamilyJemaatIds(req.user.jemaatId))) : false);
    online = buildOnlineView(item, cfg, tzOr(item.cabang?.timezone), {
      canSeePeserta: canSeePesertaLampiran,
      checkedIn,
      loggedIn: !!req.user,
      registered: familyParticipationsCount > 0,
    });
  }

  // App mobile: lokasi / jam yang dikosongkan admin dikirim sebagai "-" supaya
  // detail event menampilkan "-" (berlaku juga untuk app versi lama). Portal
  // tetap menerima nilai asli (null) agar form edit tidak ikut terisi "-".
  const mobileDisplay = isMobileClient(req)
    ? {
        lokasi: item.lokasi && item.lokasi.trim() ? item.lokasi : item.modeEvent === 'ONLINE' ? 'Online' : '-',
        // App ≤ 2.5.1 belum punya kartu "Gabung online" → info / link di deskripsi (markdown).
        ...(online && !appAtLeast(req, '2.5.2') ? { deskripsi: `${item.deskripsi}\n\n---\n\n${legacyOnlineBlock(online)}` } : {}),
        ...(item.jamMulai ? {} : { jamMulai: '-', jamSelesai: null }),
      }
    : {};

  res.json({
    success: true,
    data: {
      ...item,
      ...mobileDisplay,
      pesertaCount: item._count.partisipasi,
      // Detail event di app selalu menulis jumlah terdaftar (lihat daftar di atas).
      hadirCount: null,
      checkinOpensAt: null,
      petugas,
      ...lampiranInfo,
      online,
      ...(onlineConfig !== null ? { onlineConfig } : {}),
      // Batas pendaftaran online (countdown di app) = saat event dimulai (atau
      // sesuai registrasiTutupMenit); setelah itu registrasi walk-in di lokasi.
      // Event sukarela: tombol "Beri" aktif selama periode event → batas = event
      // selesai (app semua versi mematikan tombol bila lewat nilai ini).
      // Periode memberi event sukarela (2.5.1: tombol "Beri" nonaktif di luar periode ini).
      ...(() => {
        const tz = tzOr(item.cabang?.timezone);
        const w = eventGivingWindow(item, tz);
        // App (semua versi, termasuk build 2.5.1 sebelum givingOpensAt dibaca) hanya
        // mematikan tombol "Beri" bila now ≥ registrationClosesAt. Sebelum event
        // mulai → kirim waktu yang sudah lewat supaya tombol mati (label app lama:
        // "Pendaftaran online ditutup" — disetujui pemilik 2026-12 sbg perbaikan
        // darurat). Setelah mulai → jam selesai (tombol aktif selama event).
        // Portal tetap menerima nilai sebenarnya.
        const notOpenYet = !!w && isMobileClient(req) && Date.now() < w.opensAt.getTime();
        return {
          registrationClosesAt: notOpenYet ? item.createdAt.toISOString() : eventOnlineRegClosesAt(item, tz).toISOString(),
          ...(w ? { givingOpensAt: w.opensAt.toISOString(), givingClosesAt: w.closesAt.toISOString() } : {}),
        };
      })(),
      myParticipation,
      familyParticipationsCount,
      // Syarat role (kosong = terbuka untuk semua) + kelayakan user login.
      // myEligible null = tidak login / tidak diketahui.
      requirementLabels,
      myEligible,
      // Kalimat siap tampil untuk mobile/web kalau myEligible === false.
      eligibilityMessage:
        myEligible === false
          ? audienceFailLabel
            ? notEligibleMessage([audienceFailLabel.charAt(0).toLowerCase() + audienceFailLabel.slice(1)])
            : notEligibleMessage(requirementLabels.filter((l) => l !== KIDS_EVENT_LABEL))
          : null,
      grantLabel: item.grantRole
        ? requirementLabel({
            role: item.grantRole,
            subRole: item.grantSubRole,
            subRoleStatus: item.grantSubRoleStatus,
          })
        : null,
    },
  });
});

eventRouter.post('/', W(), async (req, res) => {
  if (!req.user) throw BadRequest('User tidak terautentikasi');

  // Verify author exists. JWT bisa stale kalau user terhapus dari DB (mis.
  // setelah `prisma migrate reset`). Tanpa cek ini akan dapat FK error
  // `event_author_id_fkey` yang membingungkan.
  const authorExists = await prisma.user.findUnique({
    where: { id: req.user.sub },
    select: { id: true },
  });
  if (!authorExists) {
    throw Unauthorized(
      'Sesi Anda tidak valid (user tidak ditemukan di database). ' +
        'Silakan logout dan login ulang.',
    );
  }

  const input = createEventSchema.parse(req.body);

  const baseSlug = input.slug ?? slugify(input.judul);
  const slug = await ensureUniqueSlug(baseSlug);

  // Auto-derive sinodeId dari cabangId
  let sinodeId = input.sinodeId;
  if (input.cabangId && !sinodeId) {
    const cabang = await prisma.cabangGereja.findUnique({
      where: { id: input.cabangId },
      select: { sinodeId: true },
    });
    sinodeId = cabang?.sinodeId;
  }

  // Validasi konfigurasi role SEBELUM event dibuat (hindari event setengah jadi).
  if (input.grantRoleId) {
    await validateRoleTriple(input.grantRoleId, input.grantSubRoleId, input.grantSubRoleStatusId, 'Role yang diberikan');
  }
  for (const [i, r] of (input.roleRequirements ?? []).entries()) {
    await validateRoleTriple(r.roleId, r.subRoleId, r.subRoleStatusId, `Syarat #${i + 1}`);
  }
  const loc = await mapsUrlToFields(input.mapsUrl);
  if (loc === null) throw BadRequest(MAPS_URL_ERROR);
  {
    const pointErr = await radiusPointError({
      radiusM: input.selfCheckinRadiusM,
      latitude: loc?.latitude,
      longitude: loc?.longitude,
      cabangId: input.cabangId,
    });
    if (pointErr) throw BadRequest(pointErr);
  }
  const modeEvent = input.modeEvent ?? 'OFFLINE';
  await assertOnlineConfig({
    mode: modeEvent,
    online: input.online,
    butuhKehadiran: input.butuhKehadiran ?? false,
    allowSelfCheckin: input.allowSelfCheckin ?? false,
  });
  const created = await prisma.event.create({
    data: {
      modeEvent,
      judul: input.judul,
      slug,
      ringkasan: input.ringkasan,
      deskripsi: input.deskripsi,
      videoUrl: input.videoUrl,
      tanggalMulai: new Date(input.tanggalMulai),
      tanggalSelesai: input.tanggalSelesai ? new Date(input.tanggalSelesai) : null,
      jamMulai: input.jamMulai ?? null,
      jamSelesai: input.jamSelesai ?? null,
      lokasi: input.lokasi,
      sinodeId,
      cabangId: input.cabangId,
      tipeBayar: input.tipeBayar,
      nominal: input.nominal ?? null,
      bankNama: input.bankNama,
      bankNomor: input.bankNomor,
      bankAtasNama: input.bankAtasNama,
      quotaPeserta: input.quotaPeserta ?? null,
      grupSesi: normGrupSesi(input.grupSesi) ?? null,
      tags: input.tags ?? [],
      butuhKehadiran: input.butuhKehadiran ?? false,
      allowSelfCheckin: input.allowSelfCheckin ?? false,
      wajibDaftar: input.wajibDaftar ?? true,
      ...kidsEventData(input, true),
      registrasiTutupMenit: input.registrasiTutupMenit ?? null,
      checkinBukaMenit: input.checkinBukaMenit ?? null,
      checkinTutupMenit: input.checkinTutupMenit ?? null,
      checkinTutupAcuan: input.checkinTutupAcuan ?? null,
      allowReview: input.allowReview ?? true,
      selfCheckinRadiusM: input.selfCheckinRadiusM ?? null,
      ...(loc ?? {}),
      isPublished: input.isPublished ?? false,
      publishedAt: input.isPublished ? new Date() : null,
      authorId: req.user.sub,
      grantRoleId: input.grantRoleId ?? null,
      grantSubRoleId: input.grantRoleId ? (input.grantSubRoleId ?? null) : null,
      grantSubRoleStatusId: input.grantRoleId ? (input.grantSubRoleStatusId ?? null) : null,
    },
  });
  await saveRoleConfig(created.id, { roleRequirements: input.roleRequirements });
  await saveEventAudience(created.id, input.audiencePelayananIds, input.audiencePelayanan);
  await saveOnline(created.id, modeEvent, input.online);
  audit(req, {
    action: 'CREATE',
    resource: 'event',
    resourceId: created.id,
    resourceLabel: created.judul,
    after: created,
  });
  // Push (2.5.2): centang "Kirim push notifikasi" saat event langsung dipublish.
  if (created.isPublished && req.body?.kirimPush === true) void pushEventPublished(created.id, req.user?.jemaatId ?? null).catch(() => {});
  res.status(201).json({ success: true, data: created });
});

/**
 * POST /admin/event/:id/duplicate — "Duplicate from": salin event menjadi DRAFT
 * (belum dipublish) untuk diubah admin. Disalin: semua isi & pengaturan event,
 * syarat role, role yang diberikan, pelayanan + petugasnya. TIDAK disalin:
 * peserta/pendaftaran, donasi, jumlah dilihat, status publish.
 */
eventRouter.post('/:id/duplicate', async (req, res) => {
  if (!req.user) throw BadRequest('User tidak terautentikasi');
  await requireMenuP(req, 'event', 'write');
  const src = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: {
      roleRequirements: true,
      audiencePelayanan: true,
      online: true,
      pelayanan: { include: { petugas: true } },
    },
  });
  if (!src) throw NotFound('Event tidak ditemukan');
  const authorExists = await prisma.user.findUnique({ where: { id: req.user.sub }, select: { id: true } });
  if (!authorExists) throw Unauthorized('Sesi Anda tidak valid. Silakan logout dan login ulang.');

  const judul = `${src.judul} (Salinan)`.slice(0, 255);
  const slug = await ensureUniqueSlug(slugify(`${src.slug}-salinan`));

  const created = await prisma.$transaction(async (tx) => {
    const ev = await tx.event.create({
      data: {
        judul,
        slug,
        ringkasan: src.ringkasan,
        deskripsi: src.deskripsi,
        heroImageUrl: src.heroImageUrl,
        videoUrl: src.videoUrl,
        tanggalMulai: src.tanggalMulai,
        tanggalSelesai: src.tanggalSelesai,
        jamMulai: src.jamMulai,
        jamSelesai: src.jamSelesai,
        lokasi: src.lokasi,
        latitude: src.latitude,
        longitude: src.longitude,
        mapsUrl: src.mapsUrl,
        selfCheckinRadiusM: src.selfCheckinRadiusM,
        modeEvent: src.modeEvent,
        online: src.online
          ? { create: { url: src.online.url, info: src.online.info, visibilitas: src.online.visibilitas, bukaMenit: src.online.bukaMenit, streamInApp: src.online.streamInApp } }
          : undefined,
        sinodeId: src.sinodeId,
        cabangId: src.cabangId,
        tipeBayar: src.tipeBayar,
        nominal: src.nominal,
        qrisImageUrl: src.qrisImageUrl,
        bankNama: src.bankNama,
        bankNomor: src.bankNomor,
        bankAtasNama: src.bankAtasNama,
        quotaPeserta: src.quotaPeserta,
        // Duplikat sesi (mis. Service 1 → Service 2) tetap di grup yang sama.
        grupSesi: src.grupSesi,
        tags: src.tags,
        butuhKehadiran: src.butuhKehadiran,
        allowReview: src.allowReview,
        allowSelfCheckin: src.allowSelfCheckin,
        wajibDaftar: src.wajibDaftar,
        isKidsEvent: src.isKidsEvent,
        kidsPoint: src.kidsPoint,
        kidsPointVia: src.kidsPointVia,
        registrasiTutupMenit: src.registrasiTutupMenit,
        checkinBukaMenit: src.checkinBukaMenit,
        checkinTutupMenit: src.checkinTutupMenit,
        checkinTutupAcuan: src.checkinTutupAcuan,
        grantRoleId: src.grantRoleId,
        grantSubRoleId: src.grantSubRoleId,
        grantSubRoleStatusId: src.grantSubRoleStatusId,
        isPublic: src.isPublic,
        isActive: true,
        // Selalu draft — admin mengubah lalu publish sendiri.
        isPublished: false,
        publishedAt: null,
        authorId: req.user!.sub,
      },
    });
    if (src.roleRequirements.length) {
      await tx.eventRoleRequirement.createMany({
        data: src.roleRequirements.map((r) => ({
          eventId: ev.id,
          roleId: r.roleId,
          subRoleId: r.subRoleId,
          subRoleStatusId: r.subRoleStatusId,
        })),
      });
    }
    if (src.audiencePelayanan.length) {
      await tx.eventAudiencePelayanan.createMany({
        data: src.audiencePelayanan.map((a) => ({ eventId: ev.id, pelayananId: a.pelayananId, minLevel: a.minLevel, cabangId: a.cabangId })),
      });
    }
    for (const link of src.pelayanan) {
      const nl = await tx.eventPelayanan.create({ data: { eventId: ev.id, pelayananId: link.pelayananId } });
      if (link.petugas.length) {
        await tx.eventPelayananPetugas.createMany({
          data: link.petugas.map((p) => ({
            eventPelayananId: nl.id,
            jemaatId: p.jemaatId,
            pelayananRoleId: p.pelayananRoleId,
            canScanAttendance: p.canScanAttendance,
            catatan: p.catatan,
            tugas: tugasDbValue(parseTugas(p.tugas)),
          })),
          skipDuplicates: true,
        });
      }
    }
    return ev;
  });

  audit(req, {
    action: 'CREATE',
    resource: 'event',
    resourceId: created.id,
    resourceLabel: created.judul,
    metadata: { duplicatedFrom: src.id, duplicatedFromJudul: src.judul },
  });
  res.status(201).json({ success: true, data: created });
});

eventRouter.patch('/:id', W(), async (req, res) => {
  const input = updateEventSchema.parse(req.body);
  const before = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Event tidak ditemukan');

  let slug = before.slug;
  if (input.slug && input.slug !== before.slug) {
    slug = await ensureUniqueSlug(input.slug, before.id);
  }

  let sinodeId = input.sinodeId;
  if (input.cabangId && !sinodeId) {
    const cabang = await prisma.cabangGereja.findUnique({
      where: { id: input.cabangId },
      select: { sinodeId: true },
    });
    sinodeId = cabang?.sinodeId;
  }

  const data: Prisma.EventUpdateInput = {
    judul: input.judul,
    slug,
    ringkasan: input.ringkasan,
    deskripsi: input.deskripsi,
    videoUrl: input.videoUrl,
    tanggalMulai: input.tanggalMulai ? new Date(input.tanggalMulai) : undefined,
    tanggalSelesai: input.tanggalSelesai ? new Date(input.tanggalSelesai) : undefined,
    jamMulai: input.jamMulai ?? undefined,
    jamSelesai: input.jamSelesai ?? undefined,
    lokasi: input.lokasi,
    sinode: sinodeId
      ? { connect: { id: sinodeId } }
      : input.sinodeId === undefined && input.cabangId === undefined
        ? undefined
        : { disconnect: true },
    cabang: input.cabangId
      ? { connect: { id: input.cabangId } }
      : input.cabangId === undefined
        ? undefined
        : { disconnect: true },
    tipeBayar: input.tipeBayar,
    nominal: input.nominal,
    bankNama: input.bankNama,
    bankNomor: input.bankNomor,
    bankAtasNama: input.bankAtasNama,
    quotaPeserta: input.quotaPeserta,
    grupSesi: normGrupSesi(input.grupSesi),
    tags: input.tags,
    butuhKehadiran: input.butuhKehadiran,
    allowSelfCheckin: input.allowSelfCheckin,
    wajibDaftar: input.wajibDaftar,
    ...kidsEventData(input, false),
    registrasiTutupMenit: input.registrasiTutupMenit,
    checkinBukaMenit: input.checkinBukaMenit,
    checkinTutupMenit: input.checkinTutupMenit,
    checkinTutupAcuan: input.checkinTutupAcuan,
    allowReview: input.allowReview,
    selfCheckinRadiusM: input.selfCheckinRadiusM,
    isActive: input.isActive,
  };
  {
    const loc = await mapsUrlToFields(input.mapsUrl);
    if (loc === null) throw BadRequest(MAPS_URL_ERROR);
    if (loc) Object.assign(data, loc);
    const pointErr = await radiusPointError({
      radiusM: input.selfCheckinRadiusM !== undefined ? input.selfCheckinRadiusM : before.selfCheckinRadiusM,
      latitude: loc ? loc.latitude : before.latitude,
      longitude: loc ? loc.longitude : before.longitude,
      cabangId: input.cabangId !== undefined ? input.cabangId : before.cabangId,
    });
    if (pointErr) throw BadRequest(pointErr);
  }
  // Jenis event & link online (2026-12).
  const modeEvent = input.modeEvent ?? before.modeEvent;
  await assertOnlineConfig({
    eventId: before.id,
    mode: modeEvent,
    online: input.online,
    butuhKehadiran: input.butuhKehadiran ?? before.butuhKehadiran,
    allowSelfCheckin: input.allowSelfCheckin ?? before.allowSelfCheckin,
  });
  if (input.modeEvent !== undefined) data.modeEvent = input.modeEvent;
  await saveOnline(before.id, modeEvent, input.online);
  // Role yang diberikan: undefined = tidak diubah, null = hapus.
  await saveRoleConfig(before.id, input);
  await saveEventAudience(before.id, input.audiencePelayananIds, input.audiencePelayanan);
  if (input.grantRoleId !== undefined) {
    data.grantRole = input.grantRoleId ? { connect: { id: input.grantRoleId } } : { disconnect: true };
    data.grantSubRole =
      input.grantRoleId && input.grantSubRoleId ? { connect: { id: input.grantSubRoleId } } : { disconnect: true };
    data.grantSubRoleStatus =
      input.grantRoleId && input.grantSubRoleStatusId
        ? { connect: { id: input.grantSubRoleStatusId } }
        : { disconnect: true };
  }
  // Publish toggle: set/clear publishedAt
  if (input.isPublished === true && !before.isPublished) {
    data.isPublished = true;
    data.publishedAt = new Date();
  } else if (input.isPublished === false && before.isPublished) {
    data.isPublished = false;
    data.publishedAt = null;
  }

  const updated = await prisma.event.update({ where: { id: before.id }, data });
  audit(req, {
    action: 'UPDATE',
    resource: 'event',
    resourceId: updated.id,
    resourceLabel: updated.judul,
    before,
    after: updated,
  });
  // Push (2.5.2): event baru dipublish (sebelumnya belum) + centang "Kirim push notifikasi".
  if (!before.isPublished && updated.isPublished && req.body?.kirimPush === true) void pushEventPublished(updated.id, req.user?.jemaatId ?? null).catch(() => {});
  // Jadwal / lokasi berubah pada event yang sudah tayang → peserta terdaftar diberi tahu (2.5.2).
  if (before.isPublished && updated.isPublished) void notifyEventUpdated(before, updated).catch(() => {});
  res.json({ success: true, data: updated });
});

type EventTimePlace = { id: string; slug: string | null; judul: string; tanggalMulai: Date; tanggalSelesai: Date | null; jamMulai: string | null; jamSelesai: string | null; lokasi: string | null };
/**
 * Event berubah tanggal / jam / lokasi (2.5.2, lonceng + push EVENT_UPDATED): peserta aktif
 * (bukan BATAL) & orang tua / wali peserta tanpa akun. Event yang sudah lewat tidak diberi tahu.
 */
async function notifyEventUpdated(before: EventTimePlace, after: EventTimePlace): Promise<void> {
  const t = (d: Date | null) => (d ? d.getTime() : null);
  const waktu =
    t(before.tanggalMulai) !== t(after.tanggalMulai) ||
    t(before.tanggalSelesai) !== t(after.tanggalSelesai) ||
    (before.jamMulai ?? '') !== (after.jamMulai ?? '') ||
    (before.jamSelesai ?? '') !== (after.jamSelesai ?? '');
  const tempat = (before.lokasi ?? '').trim() !== (after.lokasi ?? '').trim();
  if (!waktu && !tempat) return;
  const ev = await prisma.event.findUnique({ where: { id: after.id }, select: { cabang: { select: { timezone: true, nama: true, kota: true } } } });
  const tz = ev?.cabang?.timezone ?? DEFAULT_TZ;
  const end = calendarDateOf(after.tanggalSelesai ?? after.tanggalMulai, tzOr(tz));
  if (end.getTime() < todayInTz(tz).getTime()) return;
  const parts = await prisma.eventParticipation.findMany({
    where: { eventId: after.id, status: { not: 'BATAL' } },
    select: { jemaatId: true, jemaat: { select: { onboardedAt: true } } },
    take: 5000,
  });
  const to = new Set<string>();
  for (const p of parts) {
    to.add(p.jemaatId);
    if (!p.jemaat.onboardedAt) for (const g of await resolveGuardianJemaatIds(p.jemaatId)) to.add(g);
  }
  if (!to.size) return;
  const tgl = calendarDateOf(after.tanggalMulai, tzOr(tz)).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const lines = [
    waktu ? `Jadwal: ${tgl}, ${jamWithZone(after.jamMulai, after.jamSelesai, tz, ev?.cabang ?? undefined)}` : null,
    tempat ? `Lokasi: ${after.lokasi?.trim() || '-'}` : null,
  ].filter(Boolean);
  await createNotificationBatch([...to], {
    type: 'EVENT_UPDATED',
    title: `${waktu && tempat ? 'Jadwal & lokasi' : waktu ? 'Jadwal' : 'Lokasi'} event berubah: ${after.judul}`,
    body: `${lines.join(' · ')}.`,
    actionUrl: `/event/${after.slug || after.id}`,
    metadata: { eventId: after.id },
  });
}

eventRouter.delete('/:id', W('delete'), async (req, res) => {
  const before = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Event tidak ditemukan');
  // Peserta aktif diberi tahu SEBELUM dihapus (partisipasi ikut terhapus).
  const notified = await notifyEventDeleted(before);
  await prisma.event.delete({ where: { id: before.id } });
  // Cleanup files (best-effort, tidak block kalau gagal)
  await deleteContentHero('event', before.id).catch(() => {});
  await deleteEventQris(before.id).catch(() => {});
  await deleteEventLampiranDir(before.id).catch(() => {});
  audit(req, {
    action: 'DELETE',
    resource: 'event',
    resourceId: before.id,
    resourceLabel: before.judul,
    before,
    metadata: { pesertaDiberitahu: notified },
  });
  res.status(204).end();
});

// Lampiran event (2026-12) — kelola di Portal (Role Access Event).
eventRouter.use('/:id/lampiran', eventLampiranRouter);

// Link online (2026-12) — dibaca form edit event di Portal.
eventRouter.get('/:id/online', W('read'), async (req, res) => {
  const ev = await prisma.event.findUnique({ where: { id: req.params.id }, select: { id: true, modeEvent: true } });
  if (!ev) throw NotFound('Event tidak ditemukan');
  res.json({ success: true, data: { modeEvent: ev.modeEvent, online: await loadOnline(ev.id) } });
});

// ============================================================
//  Image uploads — hero + QRIS
// ============================================================

eventRouter.post('/:id/hero', W(), flexImageUpload(), async (req, res) => {
  if (!req.file) throw BadRequest('File foto wajib (field name: foto)');
  const item = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!item) throw NotFound('Event tidak ditemukan');

  const heroImageUrl = await saveContentHero('event', item.id, req.file.buffer);
  const updated = await prisma.event.update({
    where: { id: item.id },
    data: { heroImageUrl },
    select: { id: true, heroImageUrl: true },
  });
  audit(req, {
    action: 'UPLOAD_PHOTO',
    resource: 'event',
    resourceId: item.id,
    resourceLabel: item.judul,
    metadata: { kind: 'hero-image', size: req.file.size },
  });
  res.json({ success: true, data: updated });
});

eventRouter.delete('/:id/hero', W(), async (req, res) => {
  const item = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!item) throw NotFound('Event tidak ditemukan');
  await deleteContentHero('event', item.id);
  await prisma.event.update({ where: { id: item.id }, data: { heroImageUrl: null } });
  res.status(204).end();
});

eventRouter.post('/:id/qris', W(), flexImageUpload(), async (req, res) => {
  if (!req.file) throw BadRequest('File foto wajib (field name: foto)');
  const item = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!item) throw NotFound('Event tidak ditemukan');

  const qrisImageUrl = await saveEventQris(item.id, req.file.buffer);
  const updated = await prisma.event.update({
    where: { id: item.id },
    data: { qrisImageUrl },
    select: { id: true, qrisImageUrl: true },
  });
  audit(req, {
    action: 'UPLOAD_PHOTO',
    resource: 'event',
    resourceId: item.id,
    resourceLabel: item.judul,
    metadata: { kind: 'qris-image', size: req.file.size },
  });
  res.json({ success: true, data: updated });
});

eventRouter.delete('/:id/qris', W(), async (req, res) => {
  const item = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!item) throw NotFound('Event tidak ditemukan');
  await deleteEventQris(item.id);
  await prisma.event.update({ where: { id: item.id }, data: { qrisImageUrl: null } });
  audit(req, {
    action: 'DELETE',
    resource: 'event',
    resourceId: item.id,
    resourceLabel: `Hapus QRIS event ${item.judul}`,
    metadata: { kind: 'event-qris-delete' },
  });
  res.status(204).end();
});

// ============================================================
//  Participation — list / register / update / upload bukti / approve
// ============================================================

// List peserta per event
/**
 * GET /admin/event/:id/export?format=pdf|csv — laporan satu event: ringkasan,
 * cara check-in, daftar lengkap peserta (kontak, status, hadir, pembayaran),
 * ulasan. Lihat lib/event-export.ts.
 */
eventRouter.get('/:id/export', W('read'), async (req, res) => {
  const format = (typeof req.query.format === 'string' ? req.query.format : 'pdf').toLowerCase();
  await sendEventExport(req, res, req.params.id!, format);
});

// Zona (homecell area) + pastor zona — untuk kolom Zone Pastor di tab Peserta.
const zonaPastorSelect = {
  nama: true,
  pastors: {
    orderBy: { createdAt: 'asc' as const },
    select: { jemaat: { select: { namaLengkap: true, isActive: true } } },
  },
} as const;

eventRouter.get('/:id/peserta', W('read'), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) throw NotFound('Event tidak ditemukan');

  const statusFilter =
    typeof req.query.status === 'string' &&
    ['DAFTAR', 'MENUNGGU_VERIFIKASI', 'BAYAR', 'HADIR', 'BATAL'].includes(req.query.status)
      ? (req.query.status as Prisma.EventParticipationWhereInput['status'])
      : undefined;

  const data = await prisma.eventParticipation.findMany({
    where: { eventId: event.id, ...(statusFilter ? { status: statusFilter } : {}) },
    orderBy: [{ status: 'asc' }, { registeredAt: 'asc' }],
    include: {
      jemaat: {
        select: {
          id: true,
          namaLengkap: true,
          noHp: true,
          fotoUrl: true,
          isTamu: true,
          // Portal: penanda & filter New Comer / Visitor (NULL = Visitor, sama dengan laporan).
          tamuKategori: true,
          cabang: { select: { id: true, nama: true, timezone: true } },
          // Usia (dihitung server) — tanggal lahir tidak dikirim mentah.
          tanggalLahir: true,
          // Zone pastor (2026-12): pastor zona dari homecell aktif peserta, atau zona
          // yang ia pimpin sebagai Home Leader / Zone Leader.
          homecellMembership: {
            where: { isActive: true },
            select: { homecell: { select: { area: { select: zonaPastorSelect } } } },
          },
          homecellPic: { where: { isActive: true }, select: { area: { select: zonaPastorSelect } } },
          areaPic: { where: { isActive: true }, select: zonaPastorSelect },
        },
      },
      approver: { select: { id: true, namaLengkap: true } },
    },
  });
  const ageTz = tzOr(
    event.cabangId
      ? (await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } }))?.timezone
      : null,
  );
  // Nama pengundang tamu ("dibawa oleh").
  const inviterIds = [...new Set(data.map((p) => p.invitedByJemaatId).filter((x): x is string => !!x))];
  const inviters = inviterIds.length
    ? await prisma.jemaat.findMany({ where: { id: { in: inviterIds } }, select: { id: true, namaLengkap: true } })
    : [];
  const inviterName = new Map(inviters.map((j) => [j.id, j.namaLengkap]));
  // Event sukarela: nominal per orang hanya untuk Role Access "Lihat Nominal Pemberian Sukarela".
  const hideNominal = await hideGivingFor(req.user, event.tipeBayar);
  // Rekap pendaftar (2026-12): selalu dari SEMUA peserta (tidak ikut saringan status).
  const rekapRows = await prisma.eventParticipation.findMany({
    where: { eventId: event.id },
    select: { status: true, cancelReason: true, checkinMethod: true, registeredAt: true, attendedAt: true },
  });
  const rekap = { ...rekapPendaftar(rekapRows, event.quotaPeserta), label: BATAL_LABEL, keterangan: BATAL_KETERANGAN };
  res.json({
    success: true,
    meta: { rekap, ...(hideNominal ? { nominalHidden: true, note: GIVING_HIDDEN_NOTE } : {}) },
    data: data.map((p) => {
      const { tanggalLahir, homecellMembership, homecellPic, areaPic, ...jemaat } = p.jemaat;
      const zonas = [
        ...homecellMembership.map((m) => m.homecell.area),
        ...homecellPic.map((h) => h.area),
        ...areaPic,
      ];
      const zonaNames = [...new Set(zonas.map((z) => z.nama))];
      const pastorNames = [
        ...new Set(zonas.flatMap((z) => z.pastors.filter((x) => x.jemaat.isActive).map((x) => x.jemaat.namaLengkap))),
      ];
      return {
        ...(hideNominal ? maskGivingRow(p) : p),
        jemaat: {
          ...jemaat,
          usia: ageYears(tanggalLahir, new Date(), ageTz),
          // zona = [] → belum masuk homecell/zona; pastors = [] → "Belum ada pastor".
          zona: zonaNames,
          zonePastors: pastorNames,
        },
        invitedBy: p.invitedByJemaatId ? { id: p.invitedByJemaatId, namaLengkap: inviterName.get(p.invitedByJemaatId) ?? '—' } : null,
      };
    }),
  });
});

// Register peserta — idempotent + reactivate BATAL.
//
// Behavior berdasarkan existing row (eventId, jemaatId):
//   - Tidak ada → create baru, status DAFTAR. Response 201.
//   - Ada, status BATAL → reactivate (set ke DAFTAR, update nominal/catatan baru).
//                          Response 201, `meta.reactivated=true`.
//   - Ada, status DAFTAR/MENUNGGU_VERIFIKASI/BAYAR/HADIR → idempotent:
//     return existing tanpa modify. Response 200, `meta.alreadyRegistered=true`.
//     Mobile baca `data.status` untuk decide next step (mis. langsung navigate
//     ke upload bukti kalau status DAFTAR di event berbayar).
//
// Quota check: skip kalau existing non-BATAL (slot sudah ke-counted).
/**
 * Tandai peserta HADIR karena ditambahkan langsung oleh admin di Portal
 * (2026-11). Metode MANUAL (bukan walk-in tamu). Event berbayar: pembayaran
 * yang diterima di lokasi dicatat sebagai donasi terverifikasi (sama dengan
 * walk-in tamu) supaya laporan keuangan & tiket "Lunas" konsisten.
 */
async function markParticipationHadir(
  req: Request,
  event: { id: string; judul: string; tipeBayar: string; butuhKehadiran: boolean },
  participationId: string,
  opt: { nominal: number; pembayaran: 'BELUM' | 'TUNAI' | 'TRANSFER' | 'QRIS' | 'GRATIS' },
) {
  const now = new Date();
  const recordPay = event.tipeBayar !== 'GRATIS' && opt.pembayaran !== 'GRATIS' && opt.pembayaran !== 'BELUM' && opt.nominal > 0;
  const updated = await prisma.eventParticipation.update({
    where: { id: participationId },
    data: {
      status: 'HADIR',
      attendedAt: now,
      cancelledAt: null,
      cancelReason: null,
      checkinMethod: 'MANUAL',
      checkedInBy: req.user?.sub ?? null,
      ...(recordPay ? { nominalBayar: opt.nominal, paidAt: now } : {}),
    },
    include: { jemaat: { select: { namaLengkap: true } } },
  });
  if (recordPay) {
    await prisma.eventDonation.create({
      data: {
        participationId,
        nominalBayar: opt.nominal,
        status: 'BAYAR',
        paidAt: now,
        approvedBy: req.user?.jemaatId ?? null,
        approvedAt: now,
        catatan: `Ditambahkan di Portal — diterima admin (${opt.pembayaran})`,
      },
    });
  }
  await syncEventRoleForStatus(event, updated.jemaatId, 'HADIR');
  void awardEventKidsPoint(updated.id, 'PORTAL', req.user?.jemaatId);
  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: updated.id,
    resourceLabel: `Hadir (ditambahkan di Portal): ${updated.jemaat.namaLengkap} @ ${event.judul}`,
    metadata: { kind: 'event-portal-hadir', pembayaran: opt.pembayaran },
  });
  return updated;
}

eventRouter.post('/:id/peserta', lockEventParam, async (req, res) => {
  const event = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { partisipasi: { where: { status: { not: 'BATAL' } } } } } },
  });
  if (!event) throw NotFound('Event tidak ditemukan');
  // Pendaftaran online (app & website) ditutup saat event dimulai (atau sesuai
  // registrasiTutupMenit) → walk-in di
  // lokasi lewat petugas. Pengelola event di Portal tetap bisa mendaftarkan.
  if (!(await isEventManager(req))) {
    const cab = event.cabangId
      ? await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } })
      : null;
    // Sukarela: daftar & memberi hanya selama event berlangsung (mulai → selesai).
    const gw = givingWindowError(event, tzOr(cab?.timezone));
    if (gw) throw new ApiError(400, gw.code, gw.message);
    if (new Date() >= eventOnlineRegClosesAt(event, tzOr(cab?.timezone))) {
      throw new ApiError(400, 'REGISTRATION_CLOSED', onlineRegClosedMessage(event));
    }
  }

  const input = registerEventParticipationSchema.parse(req.body);
  // Ditambahkan admin di Portal → langsung HADIR (2026-11), bila event mencatat kehadiran.
  const portalManager = !isMobileClient(req) && (await isEventManager(req));
  // Hanya bila event sudah memasuki hari pelaksanaan (zona cabang); sebelum itu tetap terdaftar.
  const evTz = tzOr(
    event.cabangId ? (await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } }))?.timezone : null,
  );
  const markHadir =
    !!input.hadir &&
    portalManager &&
    event.butuhKehadiran &&
    calendarDateOf(event.tanggalMulai, evTz).getTime() <= todayInTz(evTz).getTime();
  const paidEvent = event.tipeBayar !== 'GRATIS';
  const pembayaran = paidEvent ? (input.pembayaran ?? 'BELUM') : 'GRATIS';

  // Jemaat (bukan pengelola event) hanya boleh mendaftarkan diri & keluarga,
  // dan hanya ke event aktif yang sudah dipublikasikan.
  if (!(await isEventManager(req))) {
    if (!event.isActive || !event.isPublished) throw BadRequest('Event ini belum dibuka untuk pendaftaran.');
    const familyIds = await getFamilyJemaatIds(req.user!.jemaatId);
    if (!familyIds.has(input.jemaatId)) throw Forbidden('Hanya bisa mendaftarkan diri sendiri dan anggota keluarga.');
  }

  // Lookup existing dulu sebelum quota check — kalau user sudah terdaftar
  // (non-BATAL), tidak makan slot baru. Untuk BATAL, akan reactivate jadi
  // makan slot baru → tetap kena quota guard di bawah.
  const existing = await prisma.eventParticipation.findUnique({
    where: { eventId_jemaatId: { eventId: event.id, jemaatId: input.jemaatId } },
  });

  // Existing non-BATAL → 409 dengan details supaya mobile bisa show error
  // yang jelas + navigate ke step berikutnya. Bukan idempotent silent karena
  // user mungkin tidak sadar mereka sudah terdaftar.
  if (existing && existing.status !== 'BATAL' && markHadir && existing.status !== 'HADIR') {
    const lunas = existing.status === 'BAYAR';
    if (paidEvent && !lunas && pembayaran === 'BELUM') {
      throw BadRequest('Event berbayar: pilih pembayaran yang diterima (Tunai/Transfer/QRIS) atau Gratis untuk mencatat hadir.');
    }
    const updated = await markParticipationHadir(req, event, existing.id, {
      nominal: lunas ? 0 : (input.nominalBayar ?? Number(existing.nominalBayar ?? event.nominal ?? 0)),
      pembayaran: lunas ? 'GRATIS' : pembayaran,
    });
    return res.json({ success: true, data: updated, meta: { alreadyRegistered: true, currentStatus: 'HADIR', markedHadir: true } });
  }
  if (existing && existing.status !== 'BATAL') {
    const friendlyStatus = {
      DAFTAR: 'sudah terdaftar (belum bayar)',
      MENUNGGU_VERIFIKASI: 'sudah terdaftar dan bukti transfer sedang diverifikasi',
      BAYAR: 'sudah terdaftar dan pembayaran terverifikasi',
      HADIR: 'sudah hadir di event ini',
    }[existing.status as 'DAFTAR' | 'MENUNGGU_VERIFIKASI' | 'BAYAR' | 'HADIR'];

    const nextStep =
      existing.status === 'DAFTAR' || existing.status === 'MENUNGGU_VERIFIKASI'
        ? event.tipeBayar !== 'GRATIS'
          ? 'upload-bukti'
          : 'wait-attendance'
        : existing.status === 'BAYAR'
          ? 'wait-attendance'
          : 'attended';

    throw new ApiError(
      409,
      'ALREADY_REGISTERED',
      `Anda ${friendlyStatus} di event "${event.judul}".`,
      {
        participationId: existing.id,
        currentStatus: existing.status,
        nextStep,
        // Mobile UX: navigate ke screen sesuai nextStep
        //   upload-bukti      → buka screen upload bukti dengan participationId
        //   wait-attendance   → tampil "menunggu hari H"
        //   attended          → tampil "sudah hadir"
      },
    );
  }

  // Syarat role event (salah satu cocok). Berlaku juga untuk admin.
  await assertEventEligible(event.id, input.jemaatId);

  // Grup sesi: sudah terdaftar aktif di sesi lain dalam grup yang sama → tolak.
  if (event.grupSesi) {
    await lockGrupSesi(event.grupSesi, res);
    const c = await sesiConflict(event, input.jemaatId);
    if (c) {
      const nm =
        input.jemaatId === req.user?.jemaatId
          ? 'Anda'
          : (await prisma.jemaat.findUnique({ where: { id: input.jemaatId }, select: { namaLengkap: true } }))?.namaLengkap;
      throw sesiError(c, nm);
    }
  }

  // Quota guard — applies untuk new registration & reactivate BATAL.
  // Pengelola event di Portal ("Daftarkan Jemaat") tidak dibatasi kuota (2026-12):
  // kuota hanya membatasi pendaftaran sendiri dari app / website.
  if (!portalManager && event.quotaPeserta != null && event._count.partisipasi >= event.quotaPeserta) {
    throw Conflict(
      `Quota peserta ${event.quotaPeserta} sudah penuh untuk event "${event.judul}".`,
    );
  }

  // Validasi nominal
  let nominalBayar = input.nominalBayar;
  if (event.tipeBayar === 'NOMINAL_TETAP') {
    nominalBayar = nominalBayar ?? (event.nominal ? Number(event.nominal) : undefined);
  } else if (event.tipeBayar === 'NOMINAL_BEBAS') {
    const min = event.nominal ? Number(event.nominal) : 0;
    if (nominalBayar !== undefined && nominalBayar < min) {
      throw BadRequest(`Nominal minimum untuk event ini adalah ${min}`);
    }
  } else {
    nominalBayar = undefined;
  }

  // Didaftarkan langsung oleh admin di Portal (bukan dari app / web oleh jemaat
  // sendiri) → ditandai walk-in di daftar peserta Portal.
  const addedVia = portalManager && input.jemaatId !== req.user?.jemaatId ? 'PORTAL' : null;
  if (markHadir && paidEvent && pembayaran === 'BELUM') {
    throw BadRequest('Event berbayar: pilih pembayaran yang diterima (Tunai/Transfer/QRIS) atau Gratis untuk mencatat hadir.');
  }

  // Reactivate BATAL — update row existing.
  if (existing && existing.status === 'BATAL') {
    const reactivated = await prisma.eventParticipation.update({
      where: { id: existing.id },
      data: {
        status: 'DAFTAR',
        nominalBayar: nominalBayar ?? null,
        catatan: input.catatan,
        addedVia,
        cancelledAt: null,
        cancelReason: null,
        registeredAt: new Date(),
        // Daftar ulang → mulai dari nol (sama dengan pendaftaran keluarga).
        buktiTransferUrl: null,
        paidAt: null,
        approvedAt: null,
        approvedBy: null,
      },
      include: { jemaat: { select: { namaLengkap: true } } },
    });
    audit(req, {
      action: 'UPDATE',
      resource: 'event_participation',
      resourceId: reactivated.id,
      resourceLabel: `${reactivated.jemaat.namaLengkap} @ ${event.judul} (reactivated)`,
      before: existing,
      after: reactivated,
      metadata: { kind: 'event-reactivate' },
    });
    if (markHadir) {
      const hadir = await markParticipationHadir(req, event, reactivated.id, { nominal: nominalBayar ?? 0, pembayaran });
      return res.status(201).json({ success: true, data: hadir, meta: { reactivated: true, currentStatus: 'HADIR' } });
    }
    await syncEventRoleForStatus(event, reactivated.jemaatId, 'DAFTAR');
    return res.status(201).json({
      success: true,
      data: reactivated,
      meta: { reactivated: true, currentStatus: 'DAFTAR' },
    });
  }

  // New registration.
  const created = await prisma.eventParticipation.create({
    data: {
      eventId: event.id,
      jemaatId: input.jemaatId,
      status: 'DAFTAR',
      nominalBayar: nominalBayar ?? null,
      catatan: input.catatan,
      addedVia,
    },
    include: { jemaat: { select: { namaLengkap: true } } },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'event_participation',
    resourceId: created.id,
    resourceLabel: `${created.jemaat.namaLengkap} @ ${event.judul}`,
    after: created,
  });
  if (markHadir) {
    const hadir = await markParticipationHadir(req, event, created.id, { nominal: nominalBayar ?? 0, pembayaran });
    return res.status(201).json({ success: true, data: hadir, meta: { alreadyRegistered: false, currentStatus: 'HADIR' } });
  }
  await syncEventRoleForStatus(event, created.jemaatId, 'DAFTAR');
  void createNotification({
    jemaatId: input.jemaatId,
    type: 'EVENT_REGISTERED',
    title: `Pendaftaran diterima: ${event.judul}`,
    body: event.tipeBayar !== 'GRATIS'
      ? `Anda terdaftar sebagai peserta. Silakan upload bukti transfer untuk konfirmasi.`
      : `Anda terdaftar sebagai peserta event gratis. Sampai jumpa di hari H!`,
    actionUrl: `/event/${event.id}`,
    metadata: {
      eventId: event.id,
      eventJudul: event.judul,
      participationId: created.id,
      nextStep: event.tipeBayar !== 'GRATIS' ? 'upload-bukti' : 'wait-attendance',
    },
  });
  void (async () => {
    const j = await prisma.jemaat.findUnique({
      where: { id: input.jemaatId },
      select: { noHp: true, namaLengkap: true },
    });
    if (!j?.noHp) return;
    await sendWaIfEnabled('EVENT_REGISTERED', j.noHp, {
      nama: j.namaLengkap,
      event_judul: event.judul,
      event_tanggal: eventDateLabel(event.tanggalMulai, (await prisma.cabangGereja.findUnique({ where: { id: event.cabangId ?? '00000000-0000-0000-0000-000000000000' }, select: { timezone: true } }))?.timezone),
      status: event.tipeBayar !== 'GRATIS' ? 'DAFTAR (menunggu pembayaran)' : 'DAFTAR',
    });
  })();
  res.status(201).json({
    success: true,
    data: created,
    meta: { alreadyRegistered: false, currentStatus: 'DAFTAR' },
  });
});

/**
 * Batch register peserta — daftar multiple jemaat sekaligus (mobile family flow).
 *
 * Pola partial-success: tiap jemaat di-create independently. Yang sukses
 * return di `successful`, yang gagal return di `failed` dengan reason.
 * Quota check di awal — kalau slot tersisa < jumlah request, tetap proceed
 * tapi sebagian akan gagal dengan code QUOTA_FULL.
 */
eventRouter.post('/:id/peserta/batch', lockEventParam, async (req, res) => {
  const input = batchRegisterEventParticipationSchema.parse(req.body);
  const event = await prisma.event.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { partisipasi: { where: { status: { not: 'BATAL' } } } } } },
  });
  if (!event) throw NotFound('Event tidak ditemukan');
  // Pendaftaran online (app & website) ditutup saat event dimulai (atau sesuai
  // registrasiTutupMenit) → walk-in di
  // lokasi lewat petugas. Pengelola event di Portal tetap bisa mendaftarkan.
  if (!(await isEventManager(req))) {
    const cab = event.cabangId
      ? await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } })
      : null;
    // Sukarela: daftar & memberi hanya selama event berlangsung (mulai → selesai).
    const gw = givingWindowError(event, tzOr(cab?.timezone));
    if (gw) throw new ApiError(400, gw.code, gw.message);
    if (new Date() >= eventOnlineRegClosesAt(event, tzOr(cab?.timezone))) {
      throw new ApiError(400, 'REGISTRATION_CLOSED', onlineRegClosedMessage(event));
    }
  }

  // Grup sesi: proses bergantian dengan pendaftaran ke sesi lain dalam grup.
  await lockGrupSesi(event.grupSesi, res);

  const currentCount = event._count.partisipasi;
  const slotsLeft = event.quotaPeserta == null ? Infinity : event.quotaPeserta - currentCount;

  // Resolve nominal sesuai event tipe bayar
  function resolveNominal(): number | null {
    const requested = input.nominalBayarPerOrang;
    if (event!.tipeBayar === 'GRATIS') return null;
    if (event!.tipeBayar === 'NOMINAL_TETAP') {
      return event!.nominal ? Number(event!.nominal) : null;
    }
    // NOMINAL_BEBAS
    const min = event!.nominal ? Number(event!.nominal) : 0;
    return Math.max(min, requested ?? min);
  }
  const nominal = resolveNominal();

  const successful: { id: string; jemaatId: string }[] = [];
  const failed: { jemaatId: string; error: { code: string; message: string } }[] = [];

  // Dedupe input (cegah double-count slot)
  const uniqueIds = [...new Set(input.jemaatIds)];

  // Auth guard: jemaat (non-Fulltimer) hanya boleh mendaftarkan diri sendiri
  // + keluarga, dan hanya ke event aktif yang sudah dipublikasikan.
  if (!event.isPublished && !(await isEventManager(req))) throw BadRequest('Event ini belum dibuka untuk pendaftaran.');
  if (!event.isActive) throw BadRequest('Event ini sudah tidak aktif.');
  if (req.user && !(await isEventManager(req))) {
    const familyIds = await getFamilyJemaatIds(req.user.jemaatId);
    const outsider = uniqueIds.find((id) => !familyIds.has(id));
    if (outsider) {
      throw Forbidden('Hanya bisa mendaftarkan diri sendiri dan anggota keluarga.');
    }
  }

  let acceptedSoFar = 0;
  // Penolakan grup sesi (untuk pesan utuh bila semua yang dipilih ditolak).
  const sesiFails: { jemaatId: string; judul: string; jamMulai: string | null }[] = [];
  for (const jemaatId of uniqueIds) {
    try {
      // Quota guard per row (live count berdasarkan slotsLeft - acceptedSoFar)
      if (acceptedSoFar >= slotsLeft) {
        failed.push({
          jemaatId,
          error: { code: 'QUOTA_FULL', message: 'Kuota peserta event sudah penuh.' },
        });
        continue;
      }
      // Syarat role event per anggota (pesan memakai nama anggota).
      try {
        const nm = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { namaLengkap: true } });
        await assertEventEligible(event.id, jemaatId, nm?.namaLengkap ?? 'Anggota ini');
      } catch (e) {
        if (e instanceof ApiError && e.code === 'NOT_ELIGIBLE') {
          failed.push({ jemaatId, error: { code: e.code, message: e.message } });
          continue;
        }
        throw e;
      }
      // Grup sesi: anggota yang sudah terdaftar di sesi lain → gagal (per orang).
      const sesi = await sesiConflict(event, jemaatId);
      if (sesi) {
        failed.push({ jemaatId, error: { code: 'SESSION_CONFLICT', message: sesiMessage(sesi) } });
        sesiFails.push({ jemaatId, judul: sesi.judul, jamMulai: sesi.jamMulai });
        continue;
      }
      // Cek existing (per backend-request-batch-reactivate-batal.md 2026-08-31):
      // BATAL → reactivate. Active status → reject as ALREADY_REGISTERED.
      const existing = await prisma.eventParticipation.findUnique({
        where: { eventId_jemaatId: { eventId: event.id, jemaatId } },
      });
      if (existing) {
        if (existing.status === 'BATAL') {
          const reactivated = await prisma.eventParticipation.update({
            where: { id: existing.id },
            data: {
              status: 'DAFTAR',
              registeredAt: new Date(),
              cancelledAt: null,
              cancelReason: null,
              nominalBayar: nominal,
              catatan: input.catatan,
              // Reset payment artifacts — user daftar ulang, mulai dari nol.
              buktiTransferUrl: null,
              paidAt: null,
              approvedAt: null,
              approver: { disconnect: true },
            },
            include: { jemaat: { select: { id: true, namaLengkap: true, kode: true } } },
          });
          successful.push(reactivated);
          acceptedSoFar += 1;
          await syncEventRoleForStatus(event, jemaatId, 'DAFTAR');
          continue;
        }
        failed.push({
          jemaatId,
          error: {
            code: 'ALREADY_REGISTERED',
            message: 'Jemaat sudah terdaftar aktif di event ini.',
          },
        });
        continue;
      }
      // Cek jemaat exists
      const jemaat = await prisma.jemaat.findUnique({
        where: { id: jemaatId },
        select: { id: true, namaLengkap: true },
      });
      if (!jemaat) {
        failed.push({
          jemaatId,
          error: { code: 'NOT_FOUND', message: 'Jemaat tidak ditemukan.' },
        });
        continue;
      }
      const isTamu = (await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { isTamu: true } }))?.isTamu;
      const created = await prisma.eventParticipation.create({
        data: {
          eventId: event.id,
          jemaatId,
          status: 'DAFTAR',
          nominalBayar: nominal,
          catatan: input.catatan,
          // Tamu (non-anggota) yang didaftarkan pengundang.
          ...(isTamu && req.user ? { invitedByJemaatId: req.user.jemaatId, guestSource: 'DIUNDANG' } : {}),
        },
        include: { jemaat: { select: { id: true, namaLengkap: true, kode: true } } },
      });
      successful.push(created);
      acceptedSoFar += 1;
      await syncEventRoleForStatus(event, jemaatId, 'DAFTAR');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      failed.push({ jemaatId, error: { code: 'INTERNAL', message: msg } });
    }
  }

  // Semua yang dipilih ditolak karena sudah punya sesi lain → tolak utuh dengan
  // satu pesan jelas (app & website menampilkannya langsung, bukan "Sebagian berhasil").
  // Kode CONFLICT supaya app lama menampilkan pesan apa adanya + memuat ulang data.
  if (successful.length === 0 && failed.length > 0 && sesiFails.length === failed.length) {
    const jam = (x: { jamMulai: string | null }) => (x.jamMulai ? ` pukul ${x.jamMulai}` : '');
    let message: string;
    if (sesiFails.length === 1) {
      const f = sesiFails[0]!;
      const self = f.jemaatId === req.user?.jemaatId;
      const nm = self
        ? 'Anda'
        : (await prisma.jemaat.findUnique({ where: { id: f.jemaatId }, select: { namaLengkap: true } }))?.namaLengkap ?? 'Peserta ini';
      message = `${nm} sudah terdaftar di sesi lain: "${f.judul}"${jam(f)}. Satu orang hanya bisa ikut satu sesi — batalkan dulu bila ingin pindah sesi.`;
    } else {
      const names = new Map(
        (await prisma.jemaat.findMany({ where: { id: { in: sesiFails.map((f) => f.jemaatId) } }, select: { id: true, namaLengkap: true } })).map((j) => [j.id, j.namaLengkap]),
      );
      const lines = sesiFails.map((f) => `• ${f.jemaatId === req.user?.jemaatId ? 'Anda' : (names.get(f.jemaatId) ?? 'Peserta')}: "${f.judul}"${jam(f)}`);
      message = `Semua yang dipilih sudah terdaftar di sesi lain:\n${lines.join('\n')}\nSatu orang hanya bisa ikut satu sesi — batalkan dulu bila ingin pindah sesi.`;
    }
    throw new ApiError(409, 'CONFLICT', message, { reason: 'SESSION_CONFLICT', failed });
  }

  audit(req, {
    action: 'CREATE',
    resource: 'event_participation',
    resourceLabel: `Batch register ${successful.length} peserta @ ${event.judul}`,
    metadata: {
      kind: 'event-batch-register',
      eventId: event.id,
      requested: uniqueIds.length,
      successful: successful.length,
      failed: failed.length,
    },
  });

  // Notif EVENT_REGISTERED per peserta yg sukses (sama dgn endpoint single).
  // Tamu (tanpa akun) tidak dikirimi notifikasi.
  const tamuIds = new Set(
    (
      await prisma.jemaat.findMany({
        where: { id: { in: successful.map((p) => p.jemaatId) }, isTamu: true },
        select: { id: true },
      })
    ).map((j) => j.id),
  );
  for (const p of successful) {
    if (tamuIds.has(p.jemaatId)) continue;
    void createNotification({
      jemaatId: p.jemaatId,
      type: 'EVENT_REGISTERED',
      title: `Pendaftaran diterima: ${event.judul}`,
      body:
        event.tipeBayar !== 'GRATIS'
          ? `Anda terdaftar sebagai peserta. Silakan upload bukti transfer untuk konfirmasi.`
          : `Anda terdaftar sebagai peserta event gratis. Sampai jumpa di hari H!`,
      actionUrl: `/event/${event.id}`,
      metadata: {
        eventId: event.id,
        eventJudul: event.judul,
        participationId: p.id,
        nextStep: event.tipeBayar !== 'GRATIS' ? 'upload-bukti' : 'wait-attendance',
      },
    });
    void (async () => {
      const j = await prisma.jemaat.findUnique({
        where: { id: p.jemaatId },
        select: { noHp: true, namaLengkap: true },
      });
      if (!j?.noHp) return;
      await sendWaIfEnabled('EVENT_REGISTERED', j.noHp, {
        nama: j.namaLengkap,
        event_judul: event.judul,
        event_tanggal: eventDateLabel(event.tanggalMulai, (await prisma.cabangGereja.findUnique({ where: { id: event.cabangId ?? '00000000-0000-0000-0000-000000000000' }, select: { timezone: true } }))?.timezone),
        status: event.tipeBayar !== 'GRATIS' ? 'DAFTAR (menunggu pembayaran)' : 'DAFTAR',
      });
    })();
  }

  res.status(201).json({ success: true, data: { successful, failed } });
});

// Stats kehadiran event — count by status + lastUpdated.
// Polling-friendly untuk scanner mode di mobile.
/**
 * Hak lihat statistik & daftar hadir scanner event: authorized scanner event
 * ini (canScanAttendance) atau pengelola event (Role Access Event tulis).
 */
async function assertCanViewEventScan(req: import('express').Request, event: { id: string; judul: string }) {
  if (!req.user) throw Forbidden('User tidak terautentikasi');
  if (isPortalFulltimer(req) || (await isEventManager(req))) return;
  const jemaatId = req.user.jemaatId ?? null;
  const ok = jemaatId
    ? await prisma.eventPelayananPetugas.findFirst({
        where: { jemaatId, canScanAttendance: true, eventPelayanan: { eventId: event.id } },
        select: { id: true },
      })
    : null;
  if (!ok) throw Forbidden(`Anda tidak berwenang melihat data scan event "${event.judul}".`);
}

// Aturan event dalam bahasa sederhana (Portal → detail event → tab Peserta).
eventRouter.get('/:id/aturan', W('read'), async (req, res) => {
  res.json({ success: true, data: await buildEventRules(req.params.id) });
});

// Dampak / Live / Recap (Portal → detail event, 2026-12).
eventRouter.get('/:id/dampak', W('read'), async (req, res) => {
  res.json({ success: true, data: await buildEventDampak(req.params.id) });
});
eventRouter.get('/:id/live', W('read'), async (req, res) => {
  res.json({ success: true, data: await buildEventLive(req.params.id) });
});
// Data recap event (tab Recap, 2026-12): judul, waktu, lokasi, angka hadir / New Comer /
// Visitor / pelayan bertugas (orang berbeda), total di lokasi, rekap pendaftar, top 3
// pembawa jiwa baru (foto thumbnail data URI) — gambar digambar di browser (canvas → PNG).
eventRouter.get('/:id/recap', W('read'), async (req, res) => {
  res.json({ success: true, data: await buildEventRecap(req.params.id) });
});
// Gambar event untuk recap (2026-12): dikirim lewat API (bukan /uploads langsung) supaya
// canvas di Portal boleh mengekspor PNG — gambar dari domain lain tanpa izin CORS
// membuat canvas "tercemar" dan tombol Unduh gagal.
eventRouter.get('/:id/recap/hero', W('read'), async (req, res) => {
  const ev = await prisma.event.findUnique({ where: { id: req.params.id }, select: { heroImageUrl: true } });
  const url = ev?.heroImageUrl?.split('?')[0] ?? '';
  if (!url.startsWith(`${PUBLIC_UPLOADS_PREFIX}/`)) throw NotFound('Event ini belum punya gambar.');
  const rel = path.posix.normalize(url.slice(PUBLIC_UPLOADS_PREFIX.length + 1));
  const abs = path.join(UPLOADS_DIR, rel);
  if (rel.startsWith('..') || !abs.startsWith(UPLOADS_DIR + path.sep)) throw NotFound('Gambar tidak ditemukan.');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(abs, (err) => {
    if (err && !res.headersSent) res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Gambar tidak ditemukan.' } });
  });
});

// Analisa (Portal → detail event, 2026-12): temuan & saran berbahasa sederhana.
eventRouter.get('/:id/analisa', W('read'), async (req, res) => {
  res.json({ success: true, data: await buildEventAnalisa(req.params.id) });
});

// Visualisasi Daftar & Absen (Portal → detail event): grafik pendaftaran harian,
// absensi per 15 menit, proporsi cara check-in, dan ringkasan pendukung.
eventRouter.get('/:id/visualisasi', W('read'), async (req, res) => {
  const hari = typeof req.query.hari === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.hari) ? req.query.hari : undefined;
  res.json({ success: true, data: await buildEventVisual(req.params.id, hari) });
});

eventRouter.get('/:id/checkin/stats', async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) throw NotFound('Event tidak ditemukan');
  // 2026-11: hanya petugas scan event ini / pengelola event.
  await assertCanViewEventScan(req, event);
  const grouped = await prisma.eventParticipation.groupBy({
    by: ['status'],
    where: { eventId: event.id },
    _count: { _all: true },
  });
  const byStatus = {
    DAFTAR: 0,
    MENUNGGU_VERIFIKASI: 0,
    BAYAR: 0,
    HADIR: 0,
    BATAL: 0,
  };
  for (const g of grouped) {
    byStatus[g.status] = g._count._all;
  }
  const total =
    byStatus.DAFTAR + byStatus.MENUNGGU_VERIFIKASI + byStatus.BAYAR + byStatus.HADIR;
  // Info petugas (2026-11, app setelah 2.5.0): cara hadir, jendela scan, info event.
  const me = req.user?.sub ?? null;
  const [byMethod, cab, byMe, tamuHadir, newComerHadir] = await Promise.all([
    prisma.eventParticipation.groupBy({ by: ['checkinMethod'], where: { eventId: event.id, status: 'HADIR' }, _count: { _all: true } }),
    event.cabangId
      ? prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { nama: true, kota: true, timezone: true } })
      : Promise.resolve(null),
    me ? prisma.eventParticipation.count({ where: { eventId: event.id, status: 'HADIR', checkedInBy: me } }) : Promise.resolve(0),
    // Tamu hadir per kategori (2026-12) — untuk usher. Tanpa kategori = Visitor.
    prisma.eventParticipation.count({ where: { eventId: event.id, status: 'HADIR', jemaat: { isTamu: true } } }),
    prisma.eventParticipation.count({ where: { eventId: event.id, status: 'HADIR', jemaat: { isTamu: true, tamuKategori: 'NEW_COMER' } } }),
  ]);
  const m = (k: string) => byMethod.find((g) => g.checkinMethod === k)?._count._all ?? 0;
  res.json({
    success: true,
    data: {
      eventId: event.id,
      // App (semua versi) menulis header "hadir/quotaPeserta" bila kuota diisi →
      // angka kuota terbaca sebagai jumlah peserta & tidak sama dengan Portal.
      // Dikirim null supaya header = hadir/total terdaftar aktif (sama dengan
      // "Terdaftar aktif" di Portal). Kuota tetap tersedia di `kuota`.
      quotaPeserta: null,
      kuota: event.quotaPeserta,
      total,
      hadir: byStatus.HADIR,
      byStatus,
      belumHadir: byStatus.DAFTAR + byStatus.MENUNGGU_VERIFIKASI + byStatus.BAYAR,
      walkIn: m('WALK_IN'),
      late: m('LATE'),
      self: m('SELF'),
      byMe,
      tamuHadir: { visitor: tamuHadir - newComerHadir, newComer: newComerHadir },
      event: {
        judul: event.judul,
        jamMulai: event.jamMulai,
        jamSelesai: event.jamSelesai,
        lokasi: event.lokasi,
        tipeBayar: event.tipeBayar,
        cabangNama: cab?.nama ?? null,
        cabangKota: cabangKota(cab),
        timezone: cab?.timezone ?? null,
      },
      scanWindow: event.butuhKehadiran ? scanWindowInfo(eventScanWindow(event, tzOr(cab?.timezone)), cab) : null,
      lastUpdated: new Date().toISOString(),
    },
  });
});

// ============================================================
// Daftar peserta yang sudah hadir — untuk halaman scanner app.
//   GET /admin/event/:id/checkin/list?q=nama
// Hanya authorized scanner event ini (canScanAttendance) / pengelola event.
// ============================================================
eventRouter.get('/:id/checkin/list', async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id }, select: { id: true, judul: true, tipeBayar: true } });
  if (!event) throw NotFound('Event tidak ditemukan');
  await assertCanViewEventScan(req, event);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  // status=belum → terdaftar tapi belum hadir (beserta status bayar).
  const belum = req.query.status === 'belum';
  const rows = await prisma.eventParticipation.findMany({
    where: {
      eventId: event.id,
      status: belum ? { in: ['DAFTAR', 'MENUNGGU_VERIFIKASI', 'BAYAR'] } : 'HADIR',
      ...(q
        ? { jemaat: { OR: [{ namaLengkap: { contains: q, mode: 'insensitive' } }, { kode: { contains: q, mode: 'insensitive' } }] } }
        : {}),
    },
    select: {
      id: true,
      status: true,
      registeredAt: true,
      attendedAt: true,
      checkinMethod: true,
      checkedInBy: true,
      guestSource: true,
      invitedByJemaatId: true,
      invitedByNama: true,
      jemaat: { select: { id: true, namaLengkap: true, kode: true, fotoUrl: true, isTamu: true, tamuKategori: true } },
    },
    orderBy: belum ? [{ jemaat: { namaLengkap: 'asc' } }] : [{ attendedAt: 'desc' }, { updatedAt: 'desc' }],
    // Dulu 500 → event besar: jumlah di daftar scanner lebih kecil dari Portal.
    take: 3000,
  });
  const userIds = [...new Set(rows.map((r) => r.checkedInBy).filter((x): x is string => !!x))];
  const [inviters, users] = await Promise.all([
    inviterNames(rows.map((r) => r.invitedByJemaatId)),
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, jemaat: { select: { namaLengkap: true } } } })
      : Promise.resolve([]),
  ]);
  const nameByUser = new Map(users.map((u) => [u.id, u.jemaat?.namaLengkap ?? null]));
  const me = req.user?.sub ?? null;
  const paid = event.tipeBayar !== 'GRATIS';
  res.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      jemaat: { id: r.jemaat.id, namaLengkap: r.jemaat.namaLengkap, kode: r.jemaat.kode, fotoUrl: r.jemaat.fotoUrl },
      // Kategori tamu (2026-12) — usher memisahkan Visitor & New Comer. null = bukan tamu.
      tamuKategori: r.jemaat.isTamu ? kategoriKey(r.jemaat.tamuKategori) : null,
      at: belum ? r.registeredAt : r.attendedAt,
      status: belum ? 'BELUM' : 'HADIR',
      // Event berbayar: status pembayaran peserta yang belum hadir.
      payment: belum && paid ? (r.status === 'BAYAR' ? 'LUNAS' : r.status === 'MENUNGGU_VERIFIKASI' ? 'MENUNGGU' : 'BELUM_BAYAR') : null,
      method: r.checkinMethod,
      guest: !!r.guestSource,
      guestSource: r.guestSource,
      invitedBy: r.invitedByJemaatId ? (inviters.get(r.invitedByJemaatId) ?? null) : (r.invitedByNama ?? null),
      byMe: !!me && r.checkedInBy === me,
      scannedBy: r.checkedInBy ? (nameByUser.get(r.checkedInBy) ?? null) : null,
      checkedOutAt: null,
      pickedUpAt: null,
      umur: null,
    })),
  });
});

// ============================================================
//  Get-own-participation — GET /admin/event/:idOrSlug/peserta/me
// ============================================================
//
// Per request mobile (docs/backend-request-event-participation-status.md):
// mobile butuh standalone endpoint untuk refetch status partisipasi user
// di event tertentu, selain dari `myParticipation` field di event detail.
// Use case: refresh participation state setelah register/cancel tanpa
// re-fetch full event detail.
//
// Accept id atau slug (sama pola dengan GET detail).
//
// Response:
//   200 → participation row user
//   404 → user belum terdaftar di event ini
eventRouter.get('/:idOrSlug/peserta/me', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const key = req.params.idOrSlug;

  const event = await prisma.event.findFirst({
    where: idOrSlugWhere(key),
    select: { id: true },
  });
  if (!event) throw NotFound('Event tidak ditemukan');

  const participation = await prisma.eventParticipation.findUnique({
    where: { eventId_jemaatId: { eventId: event.id, jemaatId: req.user.jemaatId } },
  });
  if (!participation) throw NotFound('Anda belum terdaftar di event ini.');

  res.json({ success: true, data: participation });
});

// ============================================================
//  Self-cancel — DELETE /admin/event/:id/peserta/me
// ============================================================
//
// Mobile-friendly endpoint untuk user batalkan registrasi sendiri tanpa
// perlu tahu participationId. Resolve dari JWT.
//
// HARUS di-register SEBELUM route `:participationId` (Express match in order).
// Kalau dibalik, Express akan treat "me" sebagai participationId → 404.
//
// Behavior:
//   - Tidak ada partisipasi   → 404 NOT_FOUND
//   - Status HADIR            → 400 BAD_REQUEST (sudah hadir, tidak bisa cancel)
//   - Status BATAL            → 200 idempotent, meta.alreadyCancelled=true
//   - Status DAFTAR / MENUNGGU_VERIFIKASI / BAYAR → set BATAL + cancelledAt
//
// Soft cancel: row tidak di-hard-delete supaya audit + history utuh.
// Slot kuota otomatis kembali available karena quota guard di POST /peserta
// filter `status: { not: 'BATAL' }`.
/** Aturan batal oleh jemaat (sama dengan tiket di app): 400 CANCEL_NOT_ALLOWED. */
async function assertSelfCancelAllowed(participationId: string, nama: string) {
  const p = await prisma.eventParticipation.findUnique({
    where: { id: participationId },
    select: {
      status: true,
      donations: { select: { status: true } },
      event: {
        select: {
          tipeBayar: true,
          nominal: true,
          tanggalMulai: true,
          jamMulai: true,
          registrasiTutupMenit: true,
          isActive: true,
          cabang: { select: { timezone: true } },
        },
      },
    },
  });
  if (!p) return;
  const reason = selfCancelBlockedReason(
    p.status,
    paymentStatusOf(p.event, p),
    eventCancelClosesAt(p.event, tzOr(p.event.cabang?.timezone)),
    new Date(),
    nama,
  );
  // Kode khusus (bukan BAD_REQUEST) supaya app lama menampilkan pesan ini apa adanya.
  if (reason) throw new ApiError(400, 'CANCEL_NOT_ALLOWED', reason);
}

eventRouter.delete('/:id/peserta/me', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const jemaatId = req.user.jemaatId;
  const eventId = req.params.id;

  const existing = await prisma.eventParticipation.findUnique({
    where: { eventId_jemaatId: { eventId, jemaatId } },
    include: {
      jemaat: { select: { namaLengkap: true } },
      event: { select: { judul: true } },
    },
  });
  if (!existing) {
    throw NotFound('Anda belum terdaftar di event ini.');
  }

  if (existing.status === 'HADIR') {
    throw BadRequest(
      'Anda sudah hadir di event ini — tidak bisa membatalkan partisipasi. ' +
        'Kalau ada kekeliruan, hubungi admin event.',
    );
  }

  // Idempotent — sudah BATAL, return current state tanpa modify.
  if (existing.status === 'BATAL') {
    return res.json({
      success: true,
      data: existing,
      meta: { alreadyCancelled: true },
    });
  }
  // Sudah bayar / menunggu verifikasi / event sudah mulai → lewat admin.
  await assertSelfCancelAllowed(existing.id, existing.jemaat.namaLengkap);

  const cancelled = await prisma.eventParticipation.update({
    where: { id: existing.id },
    data: {
      status: 'BATAL',
      cancelledAt: new Date(),
      cancelReason: 'SELF', // Batal Mandiri (2026-12)
    },
  });
  await revokeEventRole(existing.eventId, existing.jemaatId).catch(() => 0);

  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: cancelled.id,
    resourceLabel: `Self-cancel: ${existing.jemaat.namaLengkap} @ ${existing.event.judul}`,
    before: existing,
    after: cancelled,
    metadata: {
      kind: 'event-self-cancel',
      previousStatus: existing.status,
    },
  });

  res.json({ success: true, data: cancelled });
});

// ============================================================
//  Family multi-tracker — GET /admin/event/:idOrSlug/peserta/mine-and-family
// ============================================================
//
// Per backend-request-family-participation-list.md (2026-08-31).
//
// Return semua EventParticipation di event ini yg jemaatId-nya di family set
// (self + JemaatRelasi direct + spouse-transitive). Skip BATAL.
// Response include `isSelf` + `relationLabel` supaya mobile langsung render.
eventRouter.get('/:idOrSlug/peserta/mine-and-family', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const selfId = req.user.jemaatId;
  const key = req.params.idOrSlug;

  const event = await prisma.event.findFirst({
    where: idOrSlugWhere(key),
    select: { id: true, tipeBayar: true, nominal: true, tanggalMulai: true, jamMulai: true, isActive: true, cabang: { select: { timezone: true } } },
  });
  if (!event) throw NotFound('Event tidak ditemukan');

  const familyIds = await getFamilyJemaatIds(selfId);

  // Ambil relasi jemaat untuk label ("Istri", "Anak Laki-Laki", dst.)
  const relasi = await prisma.jemaatRelasi.findMany({
    where: { jemaatId: selfId, jemaatTerkaitId: { in: Array.from(familyIds) } },
    select: {
      jemaatTerkaitId: true,
      tipeRelasi: { select: { nama: true } },
    },
  });
  const relationLabelById = new Map<string, string>();
  for (const r of relasi) relationLabelById.set(r.jemaatTerkaitId, r.tipeRelasi.nama);

  const rows = await prisma.eventParticipation.findMany({
    where: {
      eventId: event.id,
      jemaatId: { in: Array.from(familyIds) },
      status: { not: 'BATAL' },
    },
    orderBy: { registeredAt: 'desc' },
    select: {
      id: true,
      eventId: true,
      jemaatId: true,
      status: true,
      nominalBayar: true,
      catatan: true,
      buktiTransferUrl: true,
      registeredAt: true,
      paidAt: true,
      attendedAt: true,
      cancelledAt: true,
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, tamuKategori: true } },
    },
  });

  const tamuSet = new Set(
    (await prisma.jemaatTamu.findMany({ where: { inviterId: selfId }, select: { tamuId: true } })).map((t) => t.tamuId),
  );
  // Riwayat pemberian per partisipasi (event berbayar). Donasi "utama"
  // (tambahan=false, mis. walk-in / flow lama) menggantikan pembayaran di
  // partisipasi; donasi tambahan (sukarela, berkali-kali dari web) ditambahkan.
  const donRows = rows.length
    ? await prisma.eventDonation.findMany({
        where: { participationId: { in: rows.map((r) => r.id) } },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          participationId: true,
          nominalBayar: true,
          status: true,
          tambahan: true,
          buktiTransferUrl: true,
          createdAt: true,
          paidAt: true,
        },
      })
    : [];
  const donByPart = new Map<string, typeof donRows>();
  for (const d of donRows) {
    const list = donByPart.get(d.participationId) ?? [];
    list.push(d);
    donByPart.set(d.participationId, list);
  }
  const summarize = (r: (typeof rows)[number]) => {
    const list = donByPart.get(r.id) ?? [];
    const active = list.filter((d) => d.status !== 'BATAL');
    const hasPrimary = list.some((d) => !d.tambahan);
    const tambahan = active.filter((d) => d.tambahan);
    const sum = (xs: typeof list) => xs.reduce((a, d) => a + Number(d.nominalBayar), 0);
    // Pembayaran pertama dari partisipasi (kalau belum diwakili donasi utama).
    const pertama =
      !hasPrimary && Number(r.nominalBayar ?? 0) > 0
        ? [
            {
              id: `p-${r.id}`,
              nominalBayar: String(r.nominalBayar),
              status: r.status === 'BAYAR' || r.status === 'HADIR' ? 'BAYAR' : r.status === 'MENUNGGU_VERIFIKASI' ? 'MENUNGGU_VERIFIKASI' : 'DAFTAR',
              tambahan: false,
              buktiTransferUrl: r.buktiTransferUrl,
              createdAt: r.registeredAt,
              paidAt: r.paidAt,
            },
          ]
        : [];
    const riwayat = [...pertama, ...list.map((d) => ({ ...d, nominalBayar: String(d.nominalBayar) }))];
    return {
      donasiTambahan: {
        count: tambahan.length,
        total: sum(tambahan),
        totalConfirmed: sum(tambahan.filter((d) => d.status === 'BAYAR')),
        // Semua pemberian yang menunggu verifikasi (pemberian pertama + tambahan) — app semua
        // versi menulis "N menunggu verifikasi" di samping "Memberi N kali" (dulu hanya
        // tambahan → 2 pemberian menunggu tampil "1 menunggu verifikasi").
        pending: riwayat.filter((d) => d.status === 'MENUNGGU_VERIFIKASI').length,
      },
      // Total yang diberikan = semua pemberian non-batal.
      totalDiberikan: riwayat.filter((d) => d.status !== 'BATAL').reduce((a, d) => a + Number(d.nominalBayar), 0),
      jumlahPemberian: riwayat.filter((d) => d.status !== 'BATAL').length,
      riwayatPemberian: riwayat,
    };
  };

  // Boleh batal sendiri? (aturan sama dengan self-cancel: belum hadir, belum
  // bayar / menunggu verifikasi, event belum mulai). App build berikutnya memakai
  // flag ini untuk menyembunyikan tombol "Batalkan pendaftaran"; app lama tetap
  // menampilkan tombol, tetapi server menolak dengan pesan CANCEL_NOT_ALLOWED.
  const startsAt = eventCancelClosesAt(event, tzOr(event.cabang?.timezone));
  const nowCancel = new Date();
  const participations = rows.map((r) => ({
    ...r,
    ...summarize(r),
    canCancel:
      event.isActive &&
      selfCancelBlockedReason(
        r.status,
        paymentStatusOf(event, { status: r.status, donations: (donByPart.get(r.id) ?? []).map((d) => ({ status: d.status })) }),
        startsAt,
        nowCancel,
      ) === null,
    isSelf: r.jemaatId === selfId,
    isTamu: tamuSet.has(r.jemaatId),
    relationLabel:
      r.jemaatId === selfId
        ? 'Diri sendiri'
        : tamuSet.has(r.jemaatId)
          ? `Tamu · ${r.jemaat.tamuKategori === 'NEW_COMER' ? 'New Comer' : 'Visitor'}`
          : relationLabelById.get(r.jemaatId) ?? 'Keluarga',
  }));

  res.json({ success: true, data: { participations } });
});

// ============================================================
//  Self/family cancel by participationId
//  POST /admin/event/:idOrSlug/peserta/:participationId/self-cancel
// ============================================================
//
// Per backend-request-family-participation-list.md (2026-08-31).
//
// Beda dgn admin `DELETE /:id/peserta/:participationId` (hard delete, admin
// only) — endpoint ini SOFT cancel dgn auth guard:
//   - Participation.jemaatId harus di family set requester.
// Behavior sama seperti `/peserta/me` (BATAL, cancelledAt, idempotent, tolak HADIR).
eventRouter.post('/:idOrSlug/peserta/:participationId/self-cancel', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const selfId = req.user.jemaatId;
  const { idOrSlug, participationId } = req.params;

  const event = await prisma.event.findFirst({
    where: idOrSlugWhere(idOrSlug),
    select: { id: true, judul: true, slug: true },
  });
  if (!event) throw NotFound('Event tidak ditemukan');

  const existing = await prisma.eventParticipation.findUnique({
    where: { id: participationId },
    include: { jemaat: { select: { namaLengkap: true } } },
  });
  if (!existing || existing.eventId !== event.id) {
    throw NotFound('Partisipasi tidak ditemukan di event ini.');
  }

  // Auth guard: participation harus milik self atau family
  const familyIds = await getFamilyJemaatIds(selfId);
  if (!familyIds.has(existing.jemaatId)) {
    throw Forbidden('Anda tidak berhak membatalkan partisipasi ini.');
  }

  if (existing.status === 'HADIR') {
    throw BadRequest(
      `${existing.jemaat.namaLengkap} sudah hadir di event ini — tidak bisa dibatalkan. Hubungi admin event.`,
    );
  }

  if (existing.status === 'BATAL') {
    return res.json({
      success: true,
      data: existing,
      meta: { alreadyCancelled: true },
    });
  }
  // Sudah bayar / menunggu verifikasi / event sudah mulai → lewat admin.
  await assertSelfCancelAllowed(existing.id, existing.jemaat.namaLengkap);

  const cancelled = await prisma.eventParticipation.update({
    where: { id: existing.id },
    data: { status: 'BATAL', cancelledAt: new Date(), cancelReason: 'SELF' }, // dibatalkan keluarga = Batal Mandiri
  });
  await revokeEventRole(existing.eventId, existing.jemaatId).catch(() => 0);
  // Dibatalkan keluarga → pemilik pendaftaran diberi tahu (lonceng + push).
  void notifyEventCancelledBy([existing.jemaatId], selfId, event);

  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: cancelled.id,
    resourceLabel: `Family-cancel: ${existing.jemaat.namaLengkap} @ ${event.judul}`,
    before: existing,
    after: cancelled,
    metadata: {
      kind: 'event-family-cancel',
      previousStatus: existing.status,
      cancelledBy: selfId,
      cancelledFor: existing.jemaatId,
    },
  });

  res.json({ success: true, data: cancelled, meta: { alreadyCancelled: false } });
});

// ============================================================
//  Event Donations — multi-payment per participation
// ============================================================
//
// Per patch 2026-05-21l (request mobile fundraising):
// Sub-table baru `EventDonation` untuk track tiap giving secara terpisah.
// Existing EventParticipation tetap (1 jemaat = 1 row registration), tapi
// payment data sekarang lebih ekspresif via EventDonation (1-to-many).
//
// Endpoints:
//   POST   /admin/event/:id/donations              — create donation (mobile / admin)
//   GET    /admin/event/:id/donations              — admin list semua (paginated)
//   GET    /admin/event/:id/donations/me           — mobile list own donations
//   GET    /admin/event/:id/donations/:donationId  — admin detail
//   PATCH  /admin/event/:id/donations/:donationId  — admin update (status/nominal)
//   POST   /admin/event/:id/donations/:donationId/bukti     — upload bukti
//   POST   /admin/event/:id/donations/:donationId/approve   — admin approve shortcut
//   DELETE /admin/event/:id/donations/:donationId           — admin / owner cancel
// ============================================================

// Helper: resolve OR create participation untuk donation (lazy upsert).
// Untuk fundraising NOMINAL_BEBAS, user bisa langsung donasi tanpa explicit
// register dulu. BE akan auto-create participation status DAFTAR.
async function ensureParticipation(eventId: string, jemaatId: string) {
  const existing = await prisma.eventParticipation.findUnique({
    where: { eventId_jemaatId: { eventId, jemaatId } },
  });
  if (existing) return existing;
  await assertEventEligible(eventId, jemaatId);
  const ev = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true, grupSesi: true } });
  if (ev?.grupSesi) {
    const c = await sesiConflict(ev, jemaatId);
    if (c) throw sesiError(c);
  }
  const created = await prisma.eventParticipation.create({
    data: {
      eventId,
      jemaatId,
      status: 'DAFTAR',
    },
    include: { event: { select: { id: true, butuhKehadiran: true } } },
  });
  await syncEventRoleForStatus(created.event, jemaatId, 'DAFTAR');
  return created;
}

// List semua donations event (admin view). Paginated, dengan info jemaat.
eventRouter.get('/:id/donations', W('read'), async (req, res) => {
  const event = await resolveEventByIdOrSlug(req.params.id);

  const q = paginationQuerySchema.parse(req.query);
  const statusFilter =
    typeof req.query.status === 'string' &&
    ['MENUNGGU_VERIFIKASI', 'BAYAR', 'BATAL'].includes(req.query.status)
      ? (req.query.status as 'MENUNGGU_VERIFIKASI' | 'BAYAR' | 'BATAL')
      : undefined;

  const donationWhere: Prisma.EventDonationWhereInput = {
    participation: { eventId: event.id },
    ...(statusFilter ? { status: statusFilter } : {}),
  };

  // 1) Real EventDonation rows
  const [donationRows, donationTotal, donationSumAgg] = await Promise.all([
    prisma.eventDonation.findMany({
      where: donationWhere,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      include: {
        participation: {
          select: {
            id: true,
            jemaat: {
              select: { id: true, namaLengkap: true, noHp: true, fotoUrl: true },
            },
          },
        },
        approver: { select: { id: true, namaLengkap: true } },
      },
    }),
    prisma.eventDonation.count({ where: donationWhere }),
    prisma.eventDonation.aggregate({
      where: { participation: { eventId: event.id }, status: 'BAYAR' },
      _sum: { nominalBayar: true },
    }),
  ]);

  // 2) Synthesized rows dari EventParticipation legacy single-payment.
  //    Include participation yang punya buktiTransferUrl / paidAt tapi BELUM
  //    punya EventDonation row (dibedakan by participationId).
  //    Ini fix untuk kasus admin approve via /peserta/:pid/approve → cuma
  //    update participation, tidak create donation row → payment history kosong.
  // Hanya donasi "utama" (bukan tambahan) yang menggantikan pembayaran
  // partisipasi — donasi tambahan (NOMINAL_BEBAS, berkali-kali) dicatat di
  // samping pembayaran pertama, bukan menggantikannya.
  const primaryDonations = await prisma.eventDonation.findMany({
    where: { participation: { eventId: event.id }, tambahan: false },
    select: { participationId: true },
  });
  const existingPartIds = new Set(primaryDonations.map((d) => d.participationId));
  const legacyParts = await prisma.eventParticipation.findMany({
    where: {
      eventId: event.id,
      OR: [
        { buktiTransferUrl: { not: null } },
        { paidAt: { not: null } },
        { status: { in: ['MENUNGGU_VERIFIKASI', 'BAYAR'] } },
      ],
    },
    orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    include: {
      jemaat: { select: { id: true, namaLengkap: true, noHp: true, fotoUrl: true } },
      approver: { select: { id: true, namaLengkap: true } },
    },
  });

  const synthesized = legacyParts
    .filter((p) => !existingPartIds.has(p.id))
    .filter((p) => {
      // Map participation.status → donation-eligible status
      const mapped: 'MENUNGGU_VERIFIKASI' | 'BAYAR' | 'BATAL' | null =
        p.status === 'BAYAR' || p.status === 'HADIR'
          ? 'BAYAR'
          : p.status === 'MENUNGGU_VERIFIKASI'
            ? 'MENUNGGU_VERIFIKASI'
            : p.status === 'BATAL'
              ? 'BATAL'
              : null;
      if (!mapped) return false;
      return !statusFilter || statusFilter === mapped;
    })
    .map((p) => {
      const mapped =
        p.status === 'BAYAR' || p.status === 'HADIR'
          ? 'BAYAR'
          : p.status === 'MENUNGGU_VERIFIKASI'
            ? 'MENUNGGU_VERIFIKASI'
            : 'BATAL';
      return {
        // ID stable — pakai participationId prefix supaya FE bisa distinguish
        // (untuk approve/cancel button, FE fallback ke peserta endpoint).
        id: `virt-${p.id}`,
        participationId: p.id,
        nominalBayar: p.nominalBayar ?? '0',
        buktiTransferUrl: p.buktiTransferUrl,
        status: mapped as 'MENUNGGU_VERIFIKASI' | 'BAYAR' | 'BATAL',
        catatan: p.catatan,
        paidAt: p.paidAt,
        approvedAt: p.approvedAt,
        createdAt: p.createdAt,
        participation: { id: p.id, jemaat: p.jemaat },
        approver: p.approver,
        _synthesized: true as const,
      };
    });

  // 3) Merge + sort + paginate
  const merged = [
    ...donationRows.map((d) => ({ ...d, _synthesized: false as const })),
    ...synthesized,
  ].sort((a, b) => {
    // status ASC (MENUNGGU_VERIFIKASI < BAYAR < BATAL alphabet-wise not desired)
    // Custom priority: MENUNGGU_VERIFIKASI first, then BAYAR, then BATAL.
    const prio = { MENUNGGU_VERIFIKASI: 0, BAYAR: 1, BATAL: 2 };
    const pa = prio[a.status] ?? 99;
    const pb = prio[b.status] ?? 99;
    if (pa !== pb) return pa - pb;
    const ta = new Date(a.createdAt).getTime();
    const tb = new Date(b.createdAt).getTime();
    return tb - ta;
  });

  const total = merged.length;
  const paged = merged.slice((q.page - 1) * q.limit, q.page * q.limit);

  // Total confirmed = donation BAYAR + participation BAYAR (yg synthesized)
  const donationConfirmed = Number(donationSumAgg._sum.nominalBayar ?? 0);
  const partConfirmed = synthesized
    .filter((s) => s.status === 'BAYAR')
    .reduce((sum, s) => sum + Number(s.nominalBayar ?? 0), 0);
  const totalAmountConfirmed = donationConfirmed + partConfirmed;
  // Event sukarela: nominal per orang hanya untuk Role Access "Lihat Nominal Pemberian Sukarela".
  // Bukti transfer & total terkumpul ikut disembunyikan (2026-12).
  const hideNominal = await hideGivingFor(req.user, event.tipeBayar);

  res.json({
    success: true,
    data: hideNominal ? paged.map((d) => maskGivingRow(d)) : paged,
    meta: {
      page: q.page,
      limit: q.limit,
      total,
      totalPages: Math.ceil(total / q.limit) || 1,
      totalAmountConfirmed: hideNominal ? null : totalAmountConfirmed,
      ...(hideNominal ? { nominalHidden: true, note: GIVING_HIDDEN_NOTE } : {}),
      // Debug info: berapa yang real vs synthesized (FE bisa show badge kalau mau)
      realCount: donationTotal,
      synthesizedCount: synthesized.length,
    },
  });
});

// List donations milik user current (mobile).
eventRouter.get('/:id/donations/me', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const event = await resolveEventByIdOrSlug(req.params.id);

  const data = await prisma.eventDonation.findMany({
    where: {
      participation: { eventId: event.id, jemaatId: req.user.jemaatId },
    },
    orderBy: [{ createdAt: 'desc' }],
  });

  const totalConfirmed = data
    .filter((d) => d.status === 'BAYAR')
    .reduce((sum, d) => sum + Number(d.nominalBayar), 0);

  res.json({
    success: true,
    data,
    meta: {
      count: data.length,
      totalConfirmed,
    },
  });
});

// Create donation. Mobile flow: user di event fundraising tap "Beri Donasi" →
// POST /donations dengan nominal. BE auto-resolve/create participation.
//
// Validasi nominal per event.tipeBayar:
//   - GRATIS         → tolak (event gratis tidak perlu donation)
//   - NOMINAL_TETAP  → nominal harus == event.nominal
//   - NOMINAL_BEBAS  → nominal >= event.nominal (kalau di-set sebagai minimum)
eventRouter.post('/:id/donations', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const event = await resolveEventByIdOrSlug(req.params.id);

  if (event.tipeBayar === 'GRATIS') {
    throw BadRequest(
      'Event ini gratis — tidak menerima donation. Tidak perlu kirim pembayaran.',
    );
  }

  const input = createEventDonationSchema.parse(req.body);

  // Validasi nominal
  if (event.tipeBayar === 'NOMINAL_TETAP') {
    const expected = event.nominal ? Number(event.nominal) : 0;
    if (Number(input.nominalBayar) !== expected) {
      throw BadRequest(
        `Event ini nominal tetap ${expected}. Nominal donation harus tepat ${expected}.`,
      );
    }
  } else if (event.tipeBayar === 'NOMINAL_BEBAS') {
    const min = event.nominal ? Number(event.nominal) : 0;
    if (Number(input.nominalBayar) < min) {
      throw BadRequest(`Nominal minimum untuk event ini adalah ${min}.`);
    }
    // Memberi hanya selama event berlangsung (mulai → selesai).
    if (!(await isEventManager(req))) {
      const cab = event.cabangId
        ? await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } })
        : null;
      const gw = givingWindowError(event, tzOr(cab?.timezone));
      if (gw) throw new ApiError(400, gw.code, gw.message);
    }
  }

  // Resolve / create participation
  const participation = await ensureParticipation(event.id, req.user.jemaatId);

  // Nominal tetap = bayar sekali saja. Donasi berkali-kali hanya untuk
  // event sukarela (NOMINAL_BEBAS).
  if (event.tipeBayar === 'NOMINAL_TETAP') {
    const sudahBayar =
      ['MENUNGGU_VERIFIKASI', 'BAYAR', 'HADIR'].includes(participation.status) ||
      !!participation.buktiTransferUrl ||
      (await prisma.eventDonation.count({
        where: { participationId: participation.id, status: { not: 'BATAL' } },
      })) > 0;
    if (sudahBayar) {
      throw BadRequest('Event ini nominal tetap — pembayaran hanya sekali dan sudah tercatat.');
    }
  }

  const created = await prisma.eventDonation.create({
    data: {
      participationId: participation.id,
      nominalBayar: input.nominalBayar,
      catatan: input.catatan,
      status: 'MENUNGGU_VERIFIKASI', // default — naik ke BAYAR setelah admin approve
    },
  });

  audit(req, {
    action: 'CREATE',
    resource: 'event_donation',
    resourceId: created.id,
    resourceLabel: `Donation ${event.judul}: ${Number(input.nominalBayar)}`,
    after: created,
    metadata: { kind: 'event-donation-create', eventId: event.id },
  });

  res.status(201).json({ success: true, data: created });
});

// Detail donation
const VIRT_PREFIX = 'virt-';
const UUID_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Validasi :donationId — baris sintetis (virt-…) hanya bisa di-approve; aksi lain
// (detail/ubah/upload bukti/batal) dilakukan dari daftar Peserta.
eventRouter.param('donationId', (req, _res, next, id: string) => {
  if (id.startsWith(VIRT_PREFIX)) {
    const pid = id.slice(VIRT_PREFIX.length);
    if (!UUID_ID_RE.test(pid)) return next(BadRequest('ID pembayaran tidak valid.'));
    const isApprove = req.method === 'POST' && /\/approve$/.test(req.path);
    if (!isApprove) {
      return next(BadRequest('Pembayaran ini tercatat di data peserta — ubah atau batalkan dari daftar Peserta event.'));
    }
    return next();
  }
  if (!UUID_ID_RE.test(id)) return next(NotFound('Donation tidak ditemukan'));
  next();
});

eventRouter.get('/:id/donations/:donationId', W('read'), async (req, res) => {
  const event = await resolveEventByIdOrSlug(req.params.id);
  const donation = await prisma.eventDonation.findUnique({
    where: { id: req.params.donationId },
    include: {
      participation: {
        select: {
          id: true,
          eventId: true,
          jemaat: {
            select: { id: true, namaLengkap: true, noHp: true, fotoUrl: true },
          },
        },
      },
      approver: { select: { id: true, namaLengkap: true } },
    },
  });
  if (!donation || donation.participation.eventId !== event.id) {
    throw NotFound('Donation tidak ditemukan');
  }
  const hideNominal = await hideGivingFor(req.user, event.tipeBayar);
  res.json({ success: true, data: hideNominal ? maskGivingRow(donation) : donation });
});

// Update donation (admin: status / nominal / catatan)
eventRouter.patch('/:id/donations/:donationId', W(), async (req, res) => {
  const event = await resolveEventByIdOrSlug(req.params.id);
  const before = await prisma.eventDonation.findUnique({
    where: { id: req.params.donationId },
    include: {
      participation: {
        select: {
          eventId: true,
          jemaat: { select: { namaLengkap: true } },
          event: { select: { judul: true } },
        },
      },
    },
  });
  if (!before || before.participation.eventId !== event.id) {
    throw NotFound('Donation tidak ditemukan');
  }
  const input = updateEventDonationSchema.parse(req.body);
  // Mengubah nominal pemberian sukarela butuh akses melihat nominalnya.
  const hideNominal = await hideGivingFor(req.user, event.tipeBayar);
  if (hideNominal && input.nominalBayar !== undefined && Number(input.nominalBayar) !== Number(before.nominalBayar)) {
    throw Forbidden('Mengubah nominal pemberian sukarela butuh Role Access "Lihat Nominal Pemberian Sukarela".');
  }
  // Mengubah status bayar = verifikasi pembayaran.
  if (input.status && input.status !== before.status) await requirePayMenu(req, event.id, event.tipeBayar);
  // approver relasi ke Jemaat — pakai jemaatId. Verify exist (cegah P2025).
  const approverJemaatId = await resolveApproverJemaatId(req);

  const data: Prisma.EventDonationUpdateInput = {
    nominalBayar: input.nominalBayar,
    catatan: input.catatan,
  };
  if (input.status && input.status !== before.status) {
    data.status = input.status;
    if (input.status === 'BAYAR') {
      data.paidAt = new Date();
      data.approver = approverJemaatId
        ? { connect: { id: approverJemaatId } }
        : { disconnect: true };
      data.approvedAt = new Date();
    } else if (input.status === 'BATAL') {
      // Tidak ada timestamp khusus untuk cancel
    }
  }

  const updated = await prisma.eventDonation.update({
    where: { id: before.id },
    data,
  });

  audit(req, {
    action: 'UPDATE',
    resource: 'event_donation',
    resourceId: updated.id,
    resourceLabel: `${before.participation.jemaat.namaLengkap} @ ${before.participation.event.judul}`,
    before,
    after: updated,
  });
  if (input.status && input.status !== before.status && (input.status === 'BAYAR' || input.status === 'BATAL')) {
    void notifyDonationStatus(before.participationId, input.status === 'BAYAR' ? 'confirmed' : 'cancelled', input.catatan ?? null).catch(() => {});
  }
  res.json({ success: true, data: hideNominal ? maskGivingRow(updated) : updated });
});

// Upload bukti transfer per donation
eventRouter.post(
  '/:id/donations/:donationId/bukti',
  flexImageUpload(),
  async (req, res) => {
    if (!req.file) {
      const contentType = req.get('content-type') ?? '';
      const isMultipart = contentType.startsWith('multipart/form-data');
      throw BadRequest(
        isMultipart
          ? 'File bukti donation tidak ditemukan di body. Pastikan FormData.append pakai bentuk { uri, type, name }.'
          : `Content-Type "${contentType || '(kosong)'}" bukan multipart/form-data.`,
      );
    }

    const event = await resolveEventByIdOrSlug(String(req.params.id));
    const before = await prisma.eventDonation.findUnique({
      where: { id: req.params.donationId },
      include: {
        participation: {
          select: {
            eventId: true,
            jemaat: { select: { namaLengkap: true } },
            event: { select: { judul: true } },
          },
        },
      },
    });
    if (!before || before.participation.eventId !== event.id) {
      throw NotFound('Donation tidak ditemukan');
    }
    // Hanya pengelola event atau pemilik pembayaran (diri / keluarga).
    if (!(await isEventManager(req))) {
      const owner = await prisma.eventParticipation.findUnique({ where: { id: before.participationId }, select: { jemaatId: true } });
      const familyIds = await getFamilyJemaatIds(req.user!.jemaatId);
      if (!owner || !familyIds.has(owner.jemaatId)) throw Forbidden('Anda tidak berhak mengunggah bukti untuk pembayaran ini.');
    }

    const buktiTransferUrl = await saveEventDonationBukti(before.id, req.file.buffer);
    // Auto-set ke MENUNGGU_VERIFIKASI kalau sebelumnya batal/draft
    const nextStatus = before.status === 'BATAL' ? 'MENUNGGU_VERIFIKASI' : before.status;

    const updated = await prisma.eventDonation.update({
      where: { id: before.id },
      data: { buktiTransferUrl, status: nextStatus },
    });

    audit(req, {
      action: 'UPLOAD_PHOTO',
      resource: 'event_donation',
      resourceId: before.id,
      resourceLabel: `bukti donation ${before.participation.jemaat.namaLengkap} @ ${before.participation.event.judul}`,
      metadata: { kind: 'event-donation-bukti', size: req.file.size },
    });

    res.json({ success: true, data: updated });
  },
);

/**
 * Beri tahu pemberi (2.5.2, lonceng + push): pemberian / pembayaran tambahan (EventDonation)
 * diterima atau dibatalkan oleh pengelola. Pemilik tanpa akun (anak / tamu) → orang tua / wali.
 * Memakai tipe lama EVENT_APPROVED / EVENT_PAYMENT_REJECTED supaya app lama tetap bisa membuka event.
 */
async function notifyDonationStatus(
  participationId: string,
  kind: 'confirmed' | 'cancelled',
  alasan?: string | null,
): Promise<void> {
  const p = await prisma.eventParticipation.findUnique({
    where: { id: participationId },
    select: { jemaatId: true, eventId: true, jemaat: { select: { onboardedAt: true } }, event: { select: { judul: true, slug: true, tipeBayar: true } } },
  });
  if (!p) return;
  const to = new Set<string>([p.jemaatId]);
  if (!p.jemaat.onboardedAt) for (const g of await resolveGuardianJemaatIds(p.jemaatId)) to.add(g);
  const sukarela = p.event.tipeBayar === 'NOMINAL_BEBAS';
  const what = sukarela ? 'Pemberian' : 'Pembayaran';
  await createNotificationBatch([...to], {
    type: kind === 'confirmed' ? 'EVENT_APPROVED' : 'EVENT_PAYMENT_REJECTED',
    title: kind === 'confirmed' ? `${what} diterima: ${p.event.judul}` : `${what} dibatalkan: ${p.event.judul}`,
    body:
      kind === 'confirmed'
        ? `${what} Anda untuk ${p.event.judul} sudah diverifikasi panitia. Terima kasih.`
        : `${what} Anda untuk ${p.event.judul} dibatalkan panitia${alasan ? ` — ${alasan}` : ''}. Hubungi panitia bila ada pertanyaan.`,
    actionUrl: `/event/${p.event.slug || p.eventId}`,
    metadata: { eventId: p.eventId, participationId, kind: `donation-${kind}` },
  });
}

/** Respons baris pembayaran setelah approve/tolak/batal — disembunyikan untuk event sukarela tanpa akses nominal. */
async function givingResponse<T extends { nominalBayar?: unknown; buktiTransferUrl?: string | null }>(
  req: import('express').Request,
  idOrSlug: string,
  row: T,
): Promise<T> {
  const ev = await resolveEventByIdOrSlug(idOrSlug);
  return (await hideGivingFor(req.user, ev.tipeBayar)) ? (maskGivingRow(row) as T) : row;
}

// Approve shortcut — set status BAYAR
eventRouter.post('/:id/donations/:donationId/approve', PAY, async (req, res) => {
  // Baris sintetis (virt-<participationId>) = pembayaran dari data partisipasi
  // lama tanpa row donation → approve partisipasinya langsung.
  if (req.params.donationId.startsWith(VIRT_PREFIX)) {
    const ev = await resolveEventByIdOrSlug(req.params.id);
    const updated = await approveParticipation(req, ev.id, req.params.donationId.slice(VIRT_PREFIX.length));
    res.json({ success: true, data: await givingResponse(req, String(req.params.id), updated) });
    return;
  }
  const event = await resolveEventByIdOrSlug(req.params.id);
  const before = await prisma.eventDonation.findUnique({
    where: { id: req.params.donationId },
    include: {
      participation: {
        select: {
          eventId: true,
          jemaat: { select: { namaLengkap: true } },
          event: { select: { judul: true } },
        },
      },
    },
  });
  if (!before || before.participation.eventId !== event.id) {
    throw NotFound('Donation tidak ditemukan');
  }
  // approver relasi ke Jemaat — pakai jemaatId. Verify exist (cegah P2025).
  const approverJemaatId = await resolveApproverJemaatId(req);
  const now = new Date();
  const updated = await prisma.eventDonation.update({
    where: { id: before.id },
    data: {
      status: 'BAYAR',
      paidAt: now,
      approvedAt: now,
      approver: approverJemaatId ? { connect: { id: approverJemaatId } } : undefined,
    },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'event_donation',
    resourceId: before.id,
    resourceLabel: `approve donation ${before.participation.jemaat.namaLengkap} @ ${before.participation.event.judul}`,
    before,
    after: updated,
    metadata: { kind: 'event-donation-approve' },
  });
  if (before.status !== 'BAYAR') void notifyDonationStatus(before.participationId, 'confirmed').catch(() => {});
  res.json({ success: true, data: await givingResponse(req, String(req.params.id), updated) });
});

// Cancel donation (admin atau owner)
eventRouter.delete('/:id/donations/:donationId', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const event = await resolveEventByIdOrSlug(req.params.id);
  const before = await prisma.eventDonation.findUnique({
    where: { id: req.params.donationId },
    include: {
      participation: {
        select: {
          eventId: true,
          jemaatId: true,
          jemaat: { select: { namaLengkap: true } },
          event: { select: { judul: true } },
        },
      },
    },
  });
  if (!before || before.participation.eventId !== event.id) {
    throw NotFound('Donation tidak ditemukan');
  }

  // Authorization: owner (jemaatId match) atau admin.
  // Untuk simplicity, semua user yang lewat /admin/* (JWT valid) di-allow.
  // RBAC strict bisa di-add via menu access middleware nanti.

  if (before.status === 'BATAL') {
    return res.json({
      success: true,
      data: before,
      meta: { alreadyCancelled: true },
    });
  }

  const updated = await prisma.eventDonation.update({
    where: { id: before.id },
    data: { status: 'BATAL' },
  });

  // Hapus file bukti kalau ada (best-effort)
  if (before.buktiTransferUrl) {
    await deleteEventDonationBukti(before.id).catch(() => {});
  }

  audit(req, {
    action: 'UPDATE',
    resource: 'event_donation',
    resourceId: before.id,
    resourceLabel: `cancel donation ${before.participation.jemaat.namaLengkap} @ ${before.participation.event.judul}`,
    before,
    after: updated,
    metadata: { kind: 'event-donation-cancel', previousStatus: before.status },
  });
  // Dibatalkan pengelola (bukan pemiliknya / keluarganya) → pemberi diberi tahu.
  void (async () => {
    const fam = await getFamilyJemaatIds(req.user!.jemaatId);
    if (!fam.has(before.participation.jemaatId)) await notifyDonationStatus(before.participationId, 'cancelled');
  })().catch(() => {});

  res.json({ success: true, data: updated });
});

// Update partisipasi (status, nominal, catatan)
// PATCH /admin/event/:id/peserta/:participationId/tamu-kategori { kategori: VISITOR | NEW_COMER }
// Ubah kategori tamu (Visitor ↔ New Comer) dari detail event (2026-12). Kategori melekat
// pada orangnya (jemaat.tamuKategori) — ikut berubah di event/ibadah lain & menu Tamu.
eventRouter.patch('/:id/peserta/:participationId/tamu-kategori', W(), async (req, res) => {
  const { kategori } = z.object({ kategori: z.enum(['VISITOR', 'NEW_COMER']) }).parse(req.body ?? {});
  const p = await prisma.eventParticipation.findUnique({
    where: { id: req.params.participationId },
    select: { id: true, eventId: true, jemaat: { select: { id: true, namaLengkap: true, isTamu: true, tamuKategori: true } }, event: { select: { judul: true } } },
  });
  if (!p || p.eventId !== req.params.id) throw NotFound('Partisipasi tidak ditemukan');
  if (!p.jemaat.isTamu) throw BadRequest(`${p.jemaat.namaLengkap} bukan tamu — kategori Visitor / New Comer hanya untuk tamu.`);
  if (p.jemaat.tamuKategori !== kategori) {
    await prisma.jemaat.update({ where: { id: p.jemaat.id }, data: { tamuKategori: kategori } });
    audit(req, {
      action: 'UPDATE',
      resource: 'jemaat',
      resourceId: p.jemaat.id,
      resourceLabel: `Kategori tamu ${p.jemaat.namaLengkap}: ${kategori === 'NEW_COMER' ? 'New Comer' : 'Visitor'} (dari event ${p.event.judul})`,
      before: { tamuKategori: p.jemaat.tamuKategori },
      after: { tamuKategori: kategori },
      metadata: { kind: 'tamu-kategori-event', eventId: p.eventId, participationId: p.id },
    });
  }
  res.json({ success: true, data: { jemaatId: p.jemaat.id, tamuKategori: kategori } });
});

eventRouter.patch('/:id/peserta/:participationId', W(), async (req, res) => {
  const before = await prisma.eventParticipation.findUnique({
    where: { id: req.params.participationId },
    include: {
      event: { select: { id: true, judul: true, butuhKehadiran: true, grupSesi: true } },
      jemaat: { select: { namaLengkap: true } },
    },
  });
  if (!before || before.eventId !== req.params.id) {
    throw NotFound('Partisipasi tidak ditemukan');
  }

  const input = updateEventParticipationSchema.parse(req.body);
  // Menandai lunas (BAYAR) = verifikasi pembayaran → butuh akses Verifikasi Pembayaran Event.
  if (input.status === 'BAYAR' && before.status !== 'BAYAR') await requirePayMenu(req, req.params.id!);
  // Mengaktifkan kembali pendaftaran BATAL → patuhi grup sesi.
  if (before.status === 'BATAL' && input.status && input.status !== 'BATAL' && before.event.grupSesi) {
    const c = await sesiConflict(before.event, before.jemaatId);
    if (c) throw sesiError(c, before.jemaat.namaLengkap);
  }
  // approver relasi ke Jemaat — pakai jemaatId. Verify exist (cegah P2025).
  const approverJemaatId = await resolveApproverJemaatId(req);

  // Lifecycle timestamps mengikuti transisi status
  const data: Prisma.EventParticipationUpdateInput = {
    nominalBayar: input.nominalBayar,
    catatan: input.catatan,
  };
  if (input.status && input.status !== before.status) {
    data.status = input.status;
    if (input.status === 'BAYAR') {
      data.paidAt = new Date();
      data.approver = approverJemaatId
        ? { connect: { id: approverJemaatId } }
        : { disconnect: true };
      data.approvedAt = new Date();
    } else if (input.status === 'HADIR') {
      data.attendedAt = new Date();
      data.checkinMethod = 'MANUAL'; // ditandai hadir oleh admin portal
      // Kalau berbayar tapi belum BAYAR, beri warning lewat error
      if (
        before.status !== 'BAYAR' &&
        before.event &&
        // Event tipe bayar tetap berarti perlu BAYAR sebelum HADIR.
        // (Logic di sini bisa di-skip kalau admin sengaja toleran — tetap kasih warning di FE.)
        false
      ) {
        // intentionally no-op; toleransi bisnis
      }
    } else if (input.status === 'BATAL') {
      data.cancelledAt = new Date();
      data.cancelReason = 'ADMIN'; // Dibatalkan Admin (2026-12)
    }
    // Diaktifkan kembali dari BATAL → alasan batal dihapus.
    if (before.status === 'BATAL' && input.status && input.status !== 'BATAL') data.cancelReason = null;
  }

  const updated = await prisma.eventParticipation.update({
    where: { id: before.id },
    data,
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: updated.id,
    resourceLabel: `${before.jemaat.namaLengkap} @ ${before.event.judul}`,
    before,
    after: updated,
  });
  if (input.status && input.status !== before.status) {
    await syncEventRoleForStatus(before.event, before.jemaatId, input.status);
  }
  if (input.status === 'HADIR' && before.status !== 'HADIR') void awardEventKidsPoint(updated.id, 'PORTAL', req.user?.jemaatId);
  // Dibatalkan admin → beri tahu jemaat (sebelumnya diam-diam; tiket hilang begitu saja).
  if (input.status === 'BATAL' && before.status !== 'BATAL') {
    void createNotification({
      jemaatId: before.jemaatId,
      type: 'EVENT_CANCELLED_BY_ADMIN',
      title: `Pendaftaran dibatalkan: ${before.event.judul}`,
      body: `Pendaftaran ${before.jemaat.namaLengkap} di event "${before.event.judul}" dibatalkan oleh admin event. Hubungi admin bila ada pertanyaan.`,
      actionUrl: `/event/${before.eventId}`,
      metadata: { eventId: before.eventId, participationId: before.id },
    });
  }
  res.json({ success: true, data: updated });
});

// Hapus partisipasi
eventRouter.delete('/:id/peserta/:participationId', W('delete'), async (req, res) => {
  const before = await prisma.eventParticipation.findUnique({
    where: { id: req.params.participationId },
    include: { event: { select: { id: true, judul: true } }, jemaat: { select: { namaLengkap: true } } },
  });
  if (!before || before.eventId !== req.params.id) {
    throw NotFound('Partisipasi tidak ditemukan');
  }
  await prisma.eventParticipation.delete({ where: { id: before.id } });
  await deleteEventBuktiTransfer(before.id).catch(() => {});
  await revokeEventRole(before.eventId, before.jemaatId).catch(() => 0);
  audit(req, {
    action: 'DELETE',
    resource: 'event_participation',
    resourceId: before.id,
    resourceLabel: `${before.jemaat.namaLengkap} @ ${before.event.judul}`,
    before,
  });
  res.status(204).end();
});

// Upload bukti transfer (admin / mobile user upload atas nama jemaat).
// Auto-set status ke MENUNGGU_VERIFIKASI (kalau sebelumnya DAFTAR/BATAL).
//
// Body: multipart/form-data — field name fleksibel (foto/bukti/file/image
// semuanya diterima berkat flexImageUpload helper).
eventRouter.post(
  '/:id/peserta/:participationId/bukti',
  flexImageUpload(),
  async (req, res) => {
    if (!req.file) {
      // Helper sudah log diagnostic — lihat server log untuk info Content-Type
      // dan field names yang diterima.
      const contentType = req.get('content-type') ?? '';
      const isMultipart = contentType.startsWith('multipart/form-data');
      throw BadRequest(
        isMultipart
          ? 'File bukti transfer tidak ditemukan di body. Multipart diterima tapi file kosong — pastikan FormData.append pakai bentuk { uri, type, name } (BUKAN string plain).'
          : `Content-Type "${contentType || '(kosong)'}" bukan multipart/form-data. Mobile harus kirim FormData; JANGAN set header Content-Type manual (biarkan client auto-set dengan boundary).`,
      );
    }
    const before = await prisma.eventParticipation.findUnique({
      where: { id: req.params.participationId },
      include: { jemaat: { select: { namaLengkap: true } }, event: { select: { judul: true } } },
    });
    if (!before || before.eventId !== req.params.id) {
      throw NotFound('Partisipasi tidak ditemukan');
    }

    // Auth guard (per backend-request-family-participation-list.md 2026-08-31):
    // admin (Fulltimer) allowed always; jemaat user allowed only kalau
    // participation-nya di family set.
    if (req.user && !(await isEventManager(req))) {
      const familyIds = await getFamilyJemaatIds(req.user.jemaatId);
      if (!familyIds.has(before.jemaatId)) {
        throw Forbidden('Anda tidak berhak upload bukti untuk partisipasi ini.');
      }
    }

    if (before.status === 'BATAL') {
      throw BadRequest('Pendaftaran ini sudah dibatalkan. Daftar ulang dulu sebelum mengunggah bukti.');
    }
    const evPay = await prisma.event.findUnique({ where: { id: before.eventId }, select: { tipeBayar: true } });
    if (evPay?.tipeBayar === 'GRATIS') throw BadRequest('Event ini gratis — tidak perlu bukti transfer.');
    const buktiTransferUrl = await saveEventBuktiTransfer(before.id, req.file.buffer);
    // Naikkan ke MENUNGGU_VERIFIKASI kalau belum BAYAR / HADIR
    const nextStatus =
      before.status === 'BAYAR' || before.status === 'HADIR' ? before.status : 'MENUNGGU_VERIFIKASI';

    const updated = await prisma.eventParticipation.update({
      where: { id: before.id },
      data: { buktiTransferUrl, status: nextStatus },
    });
    audit(req, {
      action: 'UPLOAD_PHOTO',
      resource: 'event_participation',
      resourceId: before.id,
      resourceLabel: `bukti ${before.jemaat.namaLengkap} @ ${before.event.judul}`,
      metadata: { kind: 'event-bukti', size: req.file.size },
    });
    res.json({ success: true, data: updated });
  },
);

// ============================================================
//  Check-in (hari H event)
// ============================================================
//
// POST /admin/event/:id/checkin  body { kode, force? }
//
// Workflow:
//   1. Validate event butuhKehadiran=true (kalau false, tolak).
//   2. Lookup jemaat by kode (case-insensitive).
//   3. Cek partisipasi (event, jemaat) — harus ada, status bukan BATAL.
//   4. Untuk berbayar: status harus BAYAR (kecuali `force=true`).
//   5. Set status HADIR, attendedAt=now. Idempotent: kalau sudah HADIR,
//      return data lama dengan flag alreadyCheckedIn=true.
eventRouter.post('/:id/checkin', async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) throw NotFound('Event tidak ditemukan');
  if (!event.butuhKehadiran) {
    throw BadRequest('Event ini tidak butuh kehadiran (absensi tidak aktif).');
  }

  // Authorization: user (fulltimer) harus terdaftar sebagai volunteer event ini
  // dengan canScanAttendance=true. Resolve userId → jemaatId → check.
  if (!req.user) throw Forbidden('User tidak terautentikasi');
  const callerUser = await prisma.user.findUnique({
    where: { id: req.user.sub },
    select: { jemaatId: true, jemaat: { select: { namaLengkap: true } } },
  });
  if (!callerUser) throw Forbidden('User tidak terkait jemaat');
  // Petugas scan event ini, pengelola event (Role Access Event tulis), atau
  // Fulltimer lewat Portal (2026-11) — tanpa perlu ditunjuk sebagai petugas scan.
  const portalAdmin = isPortalFulltimer(req) || (await isEventManager(req));
  const isAuthorized =
    portalAdmin ||
    (await prisma.eventPelayananPetugas.findFirst({
      where: {
        jemaatId: callerUser.jemaatId,
        canScanAttendance: true,
        eventPelayanan: { eventId: event.id },
      },
      select: { id: true },
    }));
  if (!isAuthorized) {
    throw Forbidden(
      `${callerUser.jemaat.namaLengkap} tidak berwenang scan check-in event "${event.judul}". ` +
        'Hubungi admin event untuk minta akses sebagai authorized scanner.',
    );
  }

  const input = eventCheckinSchema.parse(req.body);

  // Petugas: dibuka 30 menit sebelum event dimulai s.d. akhir hari event (jam
  // server, zona cabang). Lewat 30 menit setelah mulai = terlambat → dicatat
  // sebagai walk-in. Pengelola event / Fulltimer boleh kapan saja.
  let late = false;
  {
    const cab = event.cabangId
      ? await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } })
      : null;
    const bypass = portalAdmin;
    const win = eventScanWindow(event, tzOr(cab?.timezone));
    assertWalkInOpen(win, bypass);
    late = !bypass && win.phase === 'LATE';
  }

  const jemaat = await prisma.jemaat.findUnique({
    where: { kode: input.kode },
    select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true, isActive: true },
  });
  if (!jemaat) {
    throw NotFound(`Kode jemaat "${input.kode}" tidak ditemukan.`);
  }
  if (!jemaat.isActive) {
    throw BadRequest(`Jemaat "${jemaat.namaLengkap}" sudah nonaktif — tidak bisa check-in.`);
  }

  const partisipasi = await prisma.eventParticipation.findUnique({
    where: { eventId_jemaatId: { eventId: event.id, jemaatId: jemaat.id } },
  });
  // Event tidak wajib daftar (2026-11): belum terdaftar / batal → langsung dicatat hadir.
  if ((!partisipasi || partisipasi.status === 'BATAL') && walkInAllowed(event)) {
    const { participation: created, already } = await createWalkInParticipation(event, jemaat.id, 'WALK_IN', {
      checkedInBy: req.user?.sub ?? null,
      who: jemaat.namaLengkap,
    });
    const updated = await prisma.eventParticipation.findUniqueOrThrow({
      where: { id: created.id },
      include: { jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true } } },
    });
    const tamu = await scanTamuInfo(jemaat.id, updated.invitedByJemaatId);
    // Event anak: point otomatis (sekali per peserta).
    const autoPoint = await awardEventKidsPoint(updated.id, 'SCAN', req.user?.jemaatId);
    if (already) {
      res.json({ success: true, data: { ...updated, tamu, autoPoint }, meta: { alreadyCheckedIn: true } });
      return;
    }
    audit(req, {
      action: 'CREATE',
      resource: 'event_participation',
      resourceId: updated.id,
      resourceLabel: `checkin tanpa daftar ${jemaat.namaLengkap} @ ${event.judul}`,
      metadata: { kind: 'event-checkin-walkin', kode: input.kode },
    });
    void createNotification({
      jemaatId: jemaat.id,
      type: 'EVENT_CHECKED_IN',
      title: `Kehadiran tercatat: ${event.judul}`,
      body: `Anda sudah check-in di event "${event.judul}". Terima kasih atas partisipasinya.`,
      actionUrl: `/event/${event.id}`,
      metadata: { eventId: event.id, eventJudul: event.judul, participationId: updated.id },
    });
    void sendWaIfEnabled('EVENT_CHECKED_IN', jemaat.noHp, { nama: jemaat.namaLengkap, judul: event.judul });
    res.json({ success: true, data: { ...updated, tamu, autoPoint }, meta: { alreadyCheckedIn: false, walkIn: true, late: false } });
    return;
  }
  if (!partisipasi) {
    // Grup sesi: mungkin datang ke sesi yang salah → sebutkan sesinya.
    const lain = event.grupSesi ? await sesiConflict(event, jemaat.id) : null;
    throw BadRequest(
      lain
        ? `${jemaat.namaLengkap} terdaftar di sesi lain: "${lain.judul}"${lain.jamMulai ? ` pukul ${lain.jamMulai}` : ''} — bukan sesi ini.`
        : `${jemaat.namaLengkap} belum terdaftar sebagai peserta event "${event.judul}".`,
    );
  }
  // Pendaftaran batal (dibatal sendiri / admin / otomatis) tapi orangnya datang:
  // dulu ditolak tanpa jalan keluar. Sekarang 409 → scanner menawarkan
  // "Tetap check-in" (force) yang mengaktifkan lagi pendaftarannya sebagai HADIR.
  const reactivate = partisipasi.status === 'BATAL';
  if (reactivate && !input.force) {
    const why =
      partisipasi.cancelReason === 'FORM_AUTO'
        ? ' otomatis karena formulir belum diisi'
        : partisipasi.cancelReason === 'FORM_ADMIN'
          ? ' oleh admin (formulir)'
          : partisipasi.cancelReason === 'NO_SHOW'
            ? ' otomatis (tidak hadir / belum bayar)'
            : '';
    throw Conflict(
      `Pendaftaran ${jemaat.namaLengkap} sudah dibatalkan${why}. Bila orangnya datang, tekan "Tetap check-in" untuk mencatat hadir.`,
    );
  }
  if (reactivate) {
    // Diaktifkan lagi → tetap tidak boleh bentrok dengan sesi lain di grup yang sama.
    const c = await sesiConflict(event, jemaat.id);
    if (c) throw BadRequest(`${jemaat.namaLengkap}: ${sesiMessage(c)}`);
  }

  // Tamu? → badge Tamu + kategori + pengundang di layar hasil scan.
  const tamu = await scanTamuInfo(jemaat.id, partisipasi.invitedByJemaatId);

  // Idempotent: sudah HADIR → return data tanpa update
  if (partisipasi.status === 'HADIR') {
    // Anak yang sudah self check-in lalu discan petugas → point (bila belum).
    const autoPoint = await awardEventKidsPoint(partisipasi.id, 'SCAN', req.user?.jemaatId);
    return res.json({
      success: true,
      data: { ...partisipasi, jemaat, tamu, autoPoint },
      meta: { alreadyCheckedIn: true },
    });
  }

  // Untuk event berbayar, wajib sudah BAYAR — kecuali admin force.
  if (!reactivate && !paymentOkForCheckin(event, partisipasi.status) && !input.force) {
    throw Conflict(
      `${jemaat.namaLengkap} belum melakukan pembayaran (status: ${partisipasi.status}). ` +
        `Approve bukti transfer dulu, atau kirim ulang dengan force=true untuk override.`,
    );
  }

  const now = new Date();
  const updated = await prisma.eventParticipation.update({
    where: { id: partisipasi.id },
    data: {
      status: 'HADIR',
      attendedAt: now,
      // Terdaftar tapi terlambat → LATE (bukan WALK_IN = tamu/tanpa pendaftaran).
      // Batal lalu dicatat hadir (force) → WALK_IN & alasan batal dihapus.
      checkinMethod: reactivate ? 'WALK_IN' : late ? 'LATE' : 'SCAN',
      checkedInBy: req.user?.sub ?? null,
      ...(reactivate ? { cancelledAt: null, cancelReason: null } : {}),
    },
    include: {
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true } },
    },
  });
  await syncEventRoleForStatus(event, updated.jemaatId, 'HADIR');

  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: updated.id,
    resourceLabel: `checkin ${jemaat.namaLengkap} @ ${event.judul}`,
    before: partisipasi,
    after: updated,
    metadata: { kind: 'event-checkin', kode: input.kode, force: input.force },
  });

  void createNotification({
    jemaatId: jemaat.id,
    type: 'EVENT_CHECKED_IN',
    title: `Kehadiran tercatat: ${event.judul}`,
    body: `Anda sudah check-in di event "${event.judul}" pada ${await (async () => { const c = await prisma.cabangGereja.findUnique({ where: { id: event.cabangId ?? '00000000-0000-0000-0000-000000000000' }, select: { timezone: true, nama: true, kota: true } }); return instantInTzLabel(now, c?.timezone, true, c); })()}. Terima kasih atas partisipasinya.`,
    actionUrl: `/event/${event.id}`,
    metadata: { eventId: event.id, eventJudul: event.judul, participationId: updated.id },
  });
  void sendWaIfEnabled('EVENT_CHECKED_IN', jemaat.noHp, {
    nama: jemaat.namaLengkap,
    judul: event.judul,
  });

  const autoPoint = await awardEventKidsPoint(updated.id, 'SCAN', req.user?.jemaatId);
  res.json({ success: true, data: { ...updated, tamu, autoPoint }, meta: { alreadyCheckedIn: false, walkIn: late, late } });
});

// ============================================================
//  Walk-in TAMU (hari H) — POST /admin/event/:id/walk-in-guest
// ============================================================
// Petugas (volunteer scan / fulltimer) mencatat orang yang datang tanpa
// daftar: { nama, noHp, kategori?, jenisJemaat?, pengundangId?, pengundangNama?, pembayaran?, nominal?, force? }.
//   - kategori VISITOR / NEW_COMER → tamu. kategori JEMAAT (Portal, 2026-12) → langsung
//     dicatat sebagai jemaat (anggota) cabang event; jenisJemaat JEMAAT_TETAP / NEW_COMER
//     menentukan role (Onboarding Config), sama dengan "Jadikan jemaat".
//   - Pengundang: jemaat Els App (pengundangId → invitedByJemaatId + Tamu Saya) atau
//     nama bebas (pengundangNama → invitedByNama).
//   - No HP milik anggota → anggota itu yang didaftarkan + HADIR.
//   - Selain itu → tamu (isTamu) + partisipasi HADIR, guestSource=WALK_IN.
//   - Event berbayar: wajib `pembayaran` (TUNAI/TRANSFER/QRIS/GRATIS).
//     Selain GRATIS → dicatat sebagai donation BAYAR (diterima petugas).
//   - Kuota penuh → 409 QUOTA_FULL kecuali force=true.
const walkInGuestSchema = tamuInputSchema.extend({
  kategori: z.enum(['VISITOR', 'NEW_COMER', 'BELUM', 'JEMAAT']).optional(),
  jenisJemaat: z.enum(['JEMAAT_TETAP', 'NEW_COMER']).optional(),
  pengundangId: z.string().uuid().optional().nullable(),
  pengundangNama: z.string().trim().max(120).optional().nullable(),
  pembayaran: z.enum(['TUNAI', 'TRANSFER', 'QRIS', 'GRATIS']).optional(),
  nominal: z.coerce.number().nonnegative().optional(),
  force: z.boolean().optional(),
});

eventRouter.post('/:id/walk-in-guest', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) throw NotFound('Event tidak ditemukan');
  if (!event.butuhKehadiran) throw BadRequest('Event ini tidak mencatat kehadiran.');
  const caller = await prisma.user.findUnique({
    where: { id: req.user.sub },
    select: { jemaatId: true },
  });
  if (!caller) throw Forbidden('User tidak terkait jemaat');
  if (!isPortalFulltimer(req) && !(await isEventManager(req))) {
    const ok = await prisma.eventPelayananPetugas.findFirst({
      where: { jemaatId: caller.jemaatId, canScanAttendance: true, eventPelayanan: { eventId: event.id } },
      select: { id: true },
    });
    if (!ok) throw Forbidden('Anda tidak berwenang mencatat kehadiran di event ini.');
  }
  // Jendela check-in yang sama dengan scan (30 menit sebelum s.d. 30 menit setelah mulai).
  {
    const cab = event.cabangId
      ? await prisma.cabangGereja.findUnique({ where: { id: event.cabangId }, select: { timezone: true } })
      : null;
    assertWalkInOpen(eventScanWindow(event, tzOr(cab?.timezone)), isPortalFulltimer(req) || (await isEventManager(req)));
  }
  const input = walkInGuestSchema.parse(req.body ?? {});
  const paid = event.tipeBayar !== 'GRATIS';
  if (paid && !input.pembayaran) {
    throw BadRequest('Event berbayar: pilih metode pembayaran tamu (Tunai/Transfer/QRIS) atau Gratis.');
  }

  const cabangId = event.cabangId ?? (await prisma.jemaat.findUnique({ where: { id: caller.jemaatId }, select: { cabangId: true } }))!.cabangId;
  const asJemaat = input.kategori === 'JEMAAT';
  const jenisJemaat = input.jenisJemaat ?? 'JEMAAT_TETAP';
  // Pengundang: jemaat Els App (bukan tamu) atau nama bebas.
  let pengundang: { id: string; namaLengkap: string } | null = null;
  if (input.pengundangId) {
    pengundang = await prisma.jemaat.findFirst({
      where: { id: input.pengundangId, isTamu: false, dataPurgedAt: null },
      select: { id: true, namaLengkap: true },
    });
    if (!pengundang) throw BadRequest('Pengundang tidak ditemukan sebagai jemaat. Pilih dari daftar atau ketik namanya saja.');
  }
  const pengundangNama = pengundang ? null : input.pengundangNama?.trim() || null;
  const { tamu, created, member: wasMember } = await resolveTamu(
    // Kategori JEMAAT: record dibuat / dicari lewat alur tamu, lalu langsung dijadikan anggota.
    {
      nama: input.nama,
      noHp: input.noHp,
      kategori: input.kategori === 'JEMAAT' ? (jenisJemaat === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR') : input.kategori,
    },
    cabangId,
  );
  if (pengundang?.id === tamu.id) throw BadRequest('Pengundang tidak boleh orang yang sama dengan yang hadir.');
  let jadiJemaat = false;
  if (asJemaat && !wasMember) {
    await prisma.jemaat.update({
      where: { id: tamu.id },
      data: {
        isTamu: false,
        isActive: true,
        // Cabang mengikuti cabang event.
        ...(event.cabangId ? { cabangId: event.cabangId } : {}),
        tamuStatus: 'TERDAFTAR',
        tamuStatusUpdatedAt: new Date(),
        tamuStatusUpdatedById: caller.jemaatId,
      },
    });
    try {
      await grantRegisterRoles(tamu.id, jenisJemaat);
    } catch {
      // Role gagal diberikan → status tetap jemaat; admin bisa menambah role manual.
    }
    jadiJemaat = true;
  }
  const member = wasMember || jadiJemaat;
  if (pengundang && !member) {
    // Tamu muncul di "Tamu Saya" pengundang.
    await prisma.jemaatTamu.createMany({ data: [{ inviterId: pengundang.id, tamuId: tamu.id }], skipDuplicates: true });
  }

  const existing = await prisma.eventParticipation.findUnique({
    where: { eventId_jemaatId: { eventId: event.id, jemaatId: tamu.id } },
  });
  if (existing?.status === 'HADIR') {
    return res.json({ success: true, data: { participation: existing, jemaat: tamu, isMember: member }, meta: { alreadyCheckedIn: true } });
  }
  if (!existing || existing.status === 'BATAL') {
    if (event.quotaPeserta != null && !input.force) {
      const count = await prisma.eventParticipation.count({ where: { eventId: event.id, status: { not: 'BATAL' } } });
      if (count >= event.quotaPeserta) {
        throw new ApiError(409, 'QUOTA_FULL', 'Kuota peserta penuh. Kirim ulang dengan force=true untuk tetap memasukkan.');
      }
    }
  }

  const now = new Date();
  const nominal =
    event.tipeBayar === 'NOMINAL_TETAP' ? Number(event.nominal ?? 0) : Math.max(Number(event.nominal ?? 0), input.nominal ?? 0);
  const pengundangData = pengundang
    ? { invitedByJemaatId: pengundang.id, invitedByNama: null }
    : pengundangNama
      ? { invitedByJemaatId: null, invitedByNama: pengundangNama }
      : {};
  const guestData = member
    ? pengundangData
    : { guestSource: 'WALK_IN', invitedByJemaatId: null, invitedByNama: null, ...pengundangData };
  const participation = existing
    ? await prisma.eventParticipation.update({
        where: { id: existing.id },
        data: { status: 'HADIR', attendedAt: now, cancelledAt: null, cancelReason: null, checkinMethod: 'WALK_IN', checkedInBy: req.user?.sub ?? null, ...(paid ? { paidAt: now } : {}), ...guestData },
      })
    : await prisma.eventParticipation
        .create({
          data: {
            eventId: event.id,
            jemaatId: tamu.id,
            status: 'HADIR',
            attendedAt: now,
            checkinMethod: 'WALK_IN',
            checkedInBy: req.user?.sub ?? null,
            nominalBayar: paid ? nominal : null,
            ...(paid ? { paidAt: now } : {}),
            ...guestData,
          },
        })
        .catch(async (e: { code?: string }) => {
          // Dicatat bersamaan oleh petugas lain → pakai baris yang ada.
          if (e.code !== 'P2002') throw e;
          return prisma.eventParticipation.update({
            where: { eventId_jemaatId: { eventId: event.id, jemaatId: tamu.id } },
            data: { status: 'HADIR', attendedAt: now, cancelledAt: null, cancelReason: null, checkinMethod: 'WALK_IN', checkedInBy: req.user?.sub ?? null },
          });
        });
  if (paid && input.pembayaran && input.pembayaran !== 'GRATIS' && nominal > 0) {
    await prisma.eventDonation.create({
      data: {
        participationId: participation.id,
        nominalBayar: nominal,
        status: 'BAYAR',
        paidAt: now,
        approvedBy: caller.jemaatId,
        approvedAt: now,
        catatan: `Walk-in — diterima petugas (${input.pembayaran})`,
      },
    });
  }
  await syncEventRoleForStatus(event, tamu.id, 'HADIR');
  void awardEventKidsPoint(participation.id, 'SCAN', caller.jemaatId);
  audit(req, {
    action: 'CREATE',
    resource: 'event_participation',
    resourceId: participation.id,
    resourceLabel: `Walk-in ${member ? 'jemaat' : 'tamu'} ${tamu.namaLengkap} @ ${event.judul}`,
    metadata: {
      kind: 'event-walk-in-guest',
      pembayaran: input.pembayaran ?? null,
      force: !!input.force,
      tamuBaru: created,
      ...(jadiJemaat ? { jadiJemaat: jenisJemaat } : {}),
      pengundang: pengundang?.namaLengkap ?? pengundangNama,
    },
  });
  res.status(201).json({
    success: true,
    data: { participation, jemaat: tamu, isMember: member, isReturningGuest: !member && !created },
    meta: { alreadyCheckedIn: false },
    message: jadiJemaat
      ? `${tamu.namaLengkap} dicatat sebagai jemaat${jenisJemaat === 'NEW_COMER' ? ' (New Comer)' : ''} dan tercatat hadir.`
      : member
        ? `${tamu.namaLengkap} ternyata sudah terdaftar sebagai jemaat — tercatat hadir.`
        : `Tamu ${tamu.namaLengkap} tercatat hadir.`,
  });
});

// Approve = set status BAYAR + approvedBy + approvedAt + paidAt.
// Shortcut konvenien (versus PATCH manual).
/**
 * Approve pembayaran partisipasi (status → BAYAR) + notif in-app & WA.
 * Dipakai endpoint peserta/:pid/approve dan donations/virt-<pid>/approve
 * (baris "payment history" sintetis dari partisipasi lama).
 */
async function approveParticipation(req: import('express').Request, eventId: string, participationId: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(participationId)) {
    throw NotFound('Partisipasi tidak ditemukan');
  }
  const before = await prisma.eventParticipation.findUnique({
    where: { id: participationId },
    include: { jemaat: { select: { namaLengkap: true } }, event: { select: { judul: true } } },
  });
  if (!before || before.eventId !== eventId) {
    throw NotFound('Partisipasi tidak ditemukan');
  }
  // approver relasi ke Jemaat — pakai jemaatId. Verify jemaat exists supaya
  // tidak P2025 kalau JWT stale (mis. setelah prisma migrate reset).
  const approverJemaatId = await resolveApproverJemaatId(req);
  const now = new Date();
  const updated = await prisma.eventParticipation.update({
    where: { id: before.id },
    data: {
      status: 'BAYAR',
      paidAt: now,
      approvedAt: now,
      approver: approverJemaatId ? { connect: { id: approverJemaatId } } : undefined,
    },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: before.id,
    resourceLabel: `approve ${before.jemaat.namaLengkap} @ ${before.event.judul}`,
    before,
    after: updated,
    metadata: { kind: 'event-approve' },
  });
  void createNotification({
    jemaatId: before.jemaatId,
    type: 'EVENT_APPROVED',
    title: `Pembayaran dikonfirmasi: ${before.event.judul}`,
    body: `Pembayaran Anda untuk event "${before.event.judul}" sudah dikonfirmasi. Sampai jumpa di hari H!`,
    actionUrl: `/event/${before.eventId}`,
    metadata: { eventId: before.eventId, eventJudul: before.event.judul, participationId: before.id },
  });
  void (async () => {
    const j = await prisma.jemaat.findUnique({
      where: { id: before.jemaatId },
      select: { noHp: true, namaLengkap: true },
    });
    if (!j?.noHp) return;
    await sendWaIfEnabled('EVENT_APPROVED', j.noHp, {
      nama: j.namaLengkap,
      event_judul: before.event.judul,
    });
  })();
  return updated;
}

eventRouter.post('/:id/peserta/:participationId/approve', PAY, async (req, res) => {
  const updated = await approveParticipation(req, req.params.id, req.params.participationId);
  res.json({ success: true, data: await givingResponse(req, String(req.params.id), updated) });
});

// Tolak bukti bayar (2026-11): status kembali "Daftar" (belum bayar), bukti
// dihapus dari tiket, jemaat diberi tahu alasannya & diminta unggah ulang.
// Sebelumnya admin hanya bisa Approve atau Batalkan seluruh pendaftaran.
eventRouter.post('/:id/peserta/:participationId/reject-payment', PAY, async (req, res) => {
  const { alasan } = z.object({ alasan: z.string().trim().min(3, 'Tulis alasan penolakan (min. 3 karakter).').max(300) }).parse(req.body ?? {});
  const before = await prisma.eventParticipation.findUnique({
    where: { id: req.params.participationId ?? '' },
    include: { jemaat: { select: { namaLengkap: true } }, event: { select: { judul: true } } },
  });
  if (!before || before.eventId !== req.params.id) throw NotFound('Partisipasi tidak ditemukan');
  if (before.status !== 'MENUNGGU_VERIFIKASI') {
    throw BadRequest('Hanya bukti yang sedang menunggu verifikasi yang bisa ditolak.');
  }
  const updated = await prisma.eventParticipation.update({
    where: { id: before.id },
    data: { status: 'DAFTAR', buktiTransferUrl: null, paidAt: null, approvedAt: null, approver: { disconnect: true } },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: before.id,
    resourceLabel: `tolak bukti ${before.jemaat.namaLengkap} @ ${before.event.judul}: ${alasan}`,
    before,
    after: updated,
    metadata: { kind: 'event-reject-payment', alasan },
  });
  void createNotification({
    jemaatId: before.jemaatId,
    type: 'EVENT_PAYMENT_REJECTED',
    title: `Bukti pembayaran ditolak: ${before.event.judul}`,
    body: `Alasan: ${alasan}. Silakan unggah ulang bukti pembayaran dari halaman event.`,
    actionUrl: `/event/${before.eventId}`,
    metadata: { eventId: before.eventId, participationId: before.id, alasan },
  });
  res.json({ success: true, data: await givingResponse(req, String(req.params.id), updated) });
});

// ============================================================
//  Ministry & Volunteer (untuk event yang butuhKehadiran)
// ============================================================
// Pattern mirror /admin/pelayanan/ibadah-link/*. Tambahan: per-petugas flag
// `canScanAttendance` yang menentukan siapa yang berwenang scan QR di hari H.

// List pelayanan + petugas-nya untuk satu event
eventRouter.get('/:id/pelayanan', W('read'), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) throw NotFound('Event tidak ditemukan');
  const data = await prisma.eventPelayanan.findMany({
    // Pelayanan nonaktif tidak ditampilkan di penugasan (tautan tetap tersimpan, muncul lagi bila diaktifkan).
    where: { eventId: event.id, pelayanan: { isActive: true } },
    orderBy: { pelayanan: { nama: 'asc' } },
    include: {
      pelayanan: { select: { id: true, nama: true, deskripsi: true, ikon: true, warna: true } },
      petugas: {
        orderBy: [
          { canScanAttendance: 'desc' },
          { pelayananRole: { level: 'desc' } },
          { jemaat: { namaLengkap: 'asc' } },
        ],
        include: {
          jemaat: {
            select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true },
          },
          pelayananRole: { select: { id: true, nama: true, level: true } },
        },
      },
    },
  });
  // 2.5.0 — tugas dinormalisasi + nama terkini dari master.
  const out = data.map((l) => ({ ...l, petugas: l.petugas.map((p) => ({ ...p, tugas: parseTugas(p.tugas) })) }));
  await refreshTugasNames(out.flatMap((l) => l.petugas.map((p) => p.tugas)));
  res.json({ success: true, data: out });
});

// Link Pelayanan ke event
eventRouter.post('/:id/pelayanan', W(), async (req, res) => {
  const event = await prisma.event.findUnique({ where: { id: req.params.id } });
  if (!event) throw NotFound('Event tidak ditemukan');
  const input = linkEventPelayananSchema.parse(req.body);
  const created = await prisma.eventPelayanan.create({
    data: { eventId: event.id, pelayananId: input.pelayananId },
    include: { pelayanan: { select: { nama: true } } },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'event_pelayanan',
    resourceId: created.id,
    resourceLabel: `${created.pelayanan.nama} → ${event.judul}`,
    after: created,
  });
  res.status(201).json({ success: true, data: created });
});

// Unlink Pelayanan (cascade petugas)
eventRouter.delete('/:id/pelayanan/:linkId', W(), async (req, res) => {
  const before = await prisma.eventPelayanan.findUnique({
    where: { id: req.params.linkId },
    include: { pelayanan: { select: { nama: true } }, event: { select: { judul: true } } },
  });
  if (!before || before.eventId !== req.params.id) {
    throw NotFound('Tautan pelayanan event tidak ditemukan');
  }
  await prisma.eventPelayanan.delete({ where: { id: before.id } });
  afterPetugasChanged({ eventIds: [before.eventId] });
  audit(req, {
    action: 'DELETE',
    resource: 'event_pelayanan',
    resourceId: before.id,
    resourceLabel: `${before.pelayanan.nama} → ${before.event.judul}`,
    before,
  });
  res.status(204).end();
});

// Assign volunteer (petugas) ke link pelayanan
eventRouter.post('/:id/pelayanan/:linkId/petugas', W(), async (req, res) => {
  const link = await prisma.eventPelayanan.findUnique({
    where: { id: req.params.linkId },
    include: {
      pelayanan: { select: { id: true, nama: true } },
      event: { select: { id: true, judul: true } },
    },
  });
  if (!link || link.eventId !== req.params.id) {
    throw NotFound('Tautan pelayanan event tidak ditemukan');
  }
  const input = assignEventVolunteerSchema.parse(req.body);
  const tugasIn = tugasBodyInput.parse(req.body ?? {}).tugas;

  // Validate role belongs to pelayanan
  const role = await prisma.pelayananRole.findUnique({
    where: { id: input.pelayananRoleId },
  });
  if (!role) throw NotFound('Role tidak ditemukan');
  if (role.pelayananId !== link.pelayananId) {
    throw BadRequest(`Role "${role.nama}" bukan milik pelayanan ${link.pelayanan.nama}`);
  }

  const created = await prisma.eventPelayananPetugas.create({
    data: {
      eventPelayananId: link.id,
      jemaatId: input.jemaatId,
      pelayananRoleId: input.pelayananRoleId,
      canScanAttendance: input.canScanAttendance ?? false,
      catatan: input.catatan,
      tugas: tugasDbValue(tugasIn ? await resolveTugas(link.pelayananId, tugasIn) : null),
    },
    include: {
      jemaat: { select: { namaLengkap: true } },
      pelayananRole: { select: { nama: true } },
    },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'event_pelayanan_petugas',
    resourceId: created.id,
    resourceLabel: `${created.jemaat.namaLengkap} (${created.pelayananRole.nama}) — ${link.pelayanan.nama} @ ${link.event.judul}`,
    after: created,
  });
  res.status(201).json({ success: true, data: created });
});

// Update volunteer (role / canScanAttendance / catatan)
eventRouter.patch('/:id/pelayanan/:linkId/petugas/:petugasId', W(), async (req, res) => {
  const before = await prisma.eventPelayananPetugas.findUnique({
    where: { id: req.params.petugasId },
    include: {
      eventPelayanan: {
        include: {
          pelayanan: { select: { id: true, nama: true } },
          event: { select: { id: true, judul: true } },
        },
      },
      jemaat: { select: { namaLengkap: true } },
    },
  });
  if (
    !before ||
    before.eventPelayananId !== req.params.linkId ||
    before.eventPelayanan.eventId !== req.params.id
  ) {
    throw NotFound('Petugas event tidak ditemukan');
  }
  const input = updateEventVolunteerSchema.parse(req.body);
  const tugasIn = tugasBodyInput.parse(req.body ?? {}).tugas;

  if (input.pelayananRoleId) {
    const role = await prisma.pelayananRole.findUnique({
      where: { id: input.pelayananRoleId },
    });
    if (!role || role.pelayananId !== before.eventPelayanan.pelayananId) {
      throw BadRequest(
        `Role tidak terkait dengan pelayanan ${before.eventPelayanan.pelayanan.nama}`,
      );
    }
  }

  const tugasNew =
    tugasIn === undefined
      ? undefined
      : await resolveTugas(before.eventPelayanan.pelayananId, tugasIn ?? [], parseTugas(before.tugas));
  const updated = await prisma.eventPelayananPetugas.update({
    where: { id: before.id },
    data: { ...input, ...(tugasNew !== undefined ? { tugas: tugasDbValue(tugasNew) } : {}) },
  });
  if (tugasNew !== undefined && tugasSig(before.tugas) !== tugasSig(tugasNew)) {
    void notifyTugasUpdated({
      jemaatId: before.jemaatId,
      ministry: before.eventPelayanan.pelayanan.nama,
      ministryId: before.eventPelayanan.pelayanan.id,
      label: before.eventPelayanan.event.judul,
      tugas: tugasNew,
    });
  }
  audit(req, {
    action: 'UPDATE',
    resource: 'event_pelayanan_petugas',
    resourceId: updated.id,
    resourceLabel: `${before.jemaat.namaLengkap} @ ${before.eventPelayanan.event.judul}`,
    before,
    after: updated,
  });
  res.json({ success: true, data: updated });
});

// Hapus volunteer
eventRouter.delete('/:id/pelayanan/:linkId/petugas/:petugasId', W(), async (req, res) => {
  const before = await prisma.eventPelayananPetugas.findUnique({
    where: { id: req.params.petugasId },
    include: {
      eventPelayanan: {
        include: {
          pelayanan: { select: { nama: true } },
          event: { select: { id: true, judul: true } },
        },
      },
      jemaat: { select: { namaLengkap: true } },
    },
  });
  if (
    !before ||
    before.eventPelayananId !== req.params.linkId ||
    before.eventPelayanan.eventId !== req.params.id
  ) {
    throw NotFound('Petugas event tidak ditemukan');
  }
  await prisma.eventPelayananPetugas.delete({ where: { id: before.id } });
  afterPetugasChanged({ eventIds: [req.params.id] });
  audit(req, {
    action: 'DELETE',
    resource: 'event_pelayanan_petugas',
    resourceId: before.id,
    resourceLabel: `${before.jemaat.namaLengkap} — ${before.eventPelayanan.pelayanan.nama} @ ${before.eventPelayanan.event.judul}`,
    before,
  });
  res.status(204).end();
});
