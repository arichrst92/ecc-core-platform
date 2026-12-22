/**
 * Homecell untuk SEMUA jemaat (mobile) — /admin/me/homecell/*
 *
 *   GET    /                         ringkasan: homecell yang dipimpin, homecell saya, request pending
 *   GET    /browse?cabangId&lat&lng&q=        daftar homecell di cabang aktif (+ jarak kalau lat/lng dikirim)
 *   GET    /nearest?cabangId&lat&lng&limit=3  rekomendasi terdekat di cabang aktif (hanya yang punya lokasi)
 *   (cabangId = cabang aktif di app; default cabang asal jemaat)
 *   GET    /join-requests            [leader] permintaan bergabung PENDING di homecell yang saya pimpin
 *   POST   /join-requests/:reqId/approve   [leader] terima → otomatis jadi anggota
 *   POST   /join-requests/:reqId/reject    [leader] tolak { reason? }
 *   GET    /guest-requests                  [leader] permintaan dari MODE TAMU (tanpa akun) PENDING
 *   POST   /guest-requests/:reqId/approve   [leader] terima → dicatat sebagai tamu homecell
 *   POST   /guest-requests/:reqId/reject    [leader] tolak { reason? }
 *   GET    /:id                      detail read-only (+ anggota kalau saya anggota / leader)
 *   POST   /:id/join-request         minta bergabung { pesan? }
 *   DELETE /:id/join-request         batalkan permintaan saya
 *   PATCH  /:id/lokasi               [leader] set lokasi dari link/koordinat Google Maps { mapsUrl }
 *
 * Aturan: 1 jemaat hanya boleh punya 1 homecell aktif & 1 permintaan PENDING.
 */
import { resolveHomecellLokasi } from '../../lib/homecell-location.js';
import {
  getLastAttendanceMap,
  getLastMeetingMap,
  lastMeetingOf,
  withLastAttendance,
  type LastMeeting,
} from '../../lib/homecell-last-attendance.js';
import { Router, type Request } from 'express';
import { homecellSegmenSchema, isHomecellKategori, meUpdateHomecellSchema } from '@ecc/shared-types';
import { createReportToken, REPORT_LINK_TTL_SEC } from '../../lib/report-link.js';
import { kategoriKey, memberPhoneError, resolveTamu, tamuInputSchema } from '../../lib/tamu.js';
import { appTamuStatus, effectiveTamuStatus, tamuAttendance, tamuHasAttended } from '../../lib/tamu-status.js';
import { apiBase } from '../../lib/worship.js';
import { privacyGate } from '../../lib/privacy.js';
import { cariPotensialMember, usiaDari } from '../../lib/potensial-member.js';
import { prisma, type Prisma } from '@ecc/database';
import { z } from 'zod';
import { ApiError, BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { homecellAdmin, isHomecellAsisten } from '../../lib/homecell-pic.js';
import { audit } from '../../lib/audit.js';
import { createNotification } from '../../lib/notification.js';
import { isMobileClient } from '../../lib/client-kind.js';
import { sendWaIfEnabled } from '../../lib/wa-notif.js';
import { MAPS_URL_ERROR, distanceKm, type LatLng } from '../../lib/geo.js';
import { scheduleFileSelect } from './homecell-schedule.js';
import { familyMembersNonGuest } from '../../lib/family.js';

export const meHomecellRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user;
}

function parseLatLng(q: Record<string, unknown>): LatLng | null {
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || q.lat === undefined || q.lng === undefined) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

const listSelect = {
  id: true,
  nama: true,
  deskripsi: true,
  alamat: true,
  hari: true,
  jam: true,
  latitude: true,
  longitude: true,
  mapsUrl: true,
  kategori: true,
  usiaMin: true,
  usiaMax: true,
  area: { select: { id: true, nama: true, cabang: { select: { id: true, nama: true } } } },
  picJemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
  _count: { select: { members: { where: { isActive: true } } } },
} satisfies Prisma.HomecellSelect;

type ListRow = Prisma.HomecellGetPayload<{ select: typeof listSelect }>;

function toListItem(
  r: ListRow,
  from: LatLng | null,
  myStatus: Map<string, 'MEMBER' | 'PENDING' | 'LEADER'>,
  lastMap?: Map<string, LastMeeting>,
) {
  const { _count, latitude, longitude, ...rest } = r;
  const hasLocation = latitude != null && longitude != null;
  return {
    ...rest,
    latitude,
    longitude,
    hasLocation,
    memberCount: _count.members,
    distanceKm:
      from && hasLocation
        ? Math.round(distanceKm(from, { lat: latitude!, lng: longitude! }) * 10) / 10
        : null,
    myStatus: myStatus.get(r.id) ?? null,
    // Pertemuan terakhir (≥1 hadir) + berapa hari lalu.
    ...(lastMap ? lastMeetingOf(r.id, lastMap) : { lastMeetingAt: null, lastMeetingDaysAgo: null }),
  };
}

/**
 * 2.5.1 — "Cari homecell untuk {anggota keluarga}": `forJemaatId` (query / body)
 * = anggota keluarga (bukan tamu) yang dicarikan homecell. Tanpa parameter =
 * diri sendiri (app 2.5.0 tidak mengirim → perilaku lama).
 */
type Subject = { jemaatId: string; self: boolean; nama?: string; relasi?: string };
async function subjectOf(req: Request): Promise<Subject> {
  const myId = me(req).jemaatId;
  const raw =
    (typeof req.query.forJemaatId === 'string' ? req.query.forJemaatId : '') ||
    (req.body && typeof (req.body as Record<string, unknown>).forJemaatId === 'string'
      ? String((req.body as Record<string, unknown>).forJemaatId)
      : '');
  if (!raw || raw === myId) return { jemaatId: myId, self: true };
  if (!UUID_RE.test(raw)) throw BadRequest('Anggota keluarga tidak valid.');
  const fam = await familyMembersNonGuest(myId);
  const f = fam.find((x) => x.id === raw);
  if (!f) throw Forbidden('Hanya bisa mencarikan homecell untuk anggota keluarga Anda.');
  return { jemaatId: f.id, self: false, nama: f.namaLengkap, relasi: f.relasi };
}

/** Status saya per homecell (anggota / pending / leader). */
async function myStatusMap(jemaatId: string) {
  const [members, pending, led] = await Promise.all([
    prisma.homecellMember.findMany({ where: { jemaatId, isActive: true }, select: { homecellId: true } }),
    prisma.homecellJoinRequest.findMany({
      where: { jemaatId, status: 'PENDING' },
      select: { homecellId: true },
    }),
    prisma.homecell.findMany({ where: { picJemaatId: jemaatId }, select: { id: true } }),
  ]);
  const m = new Map<string, 'MEMBER' | 'PENDING' | 'LEADER'>();
  for (const p of pending) m.set(p.homecellId, 'PENDING');
  for (const x of members) m.set(x.homecellId, 'MEMBER');
  for (const l of led) m.set(l.id, 'LEADER');
  return m;
}

/**
 * Cabang untuk daftar homecell: `?cabangId=` (cabang aktif yang dipilih di
 * app) kalau valid, selain itu cabang asal jemaat.
 */
async function targetCabangId(req: Request, jemaatId: string): Promise<string> {
  const q = typeof req.query.cabangId === 'string' ? req.query.cabangId : '';
  if (UUID_RE.test(q)) {
    const c = await prisma.cabangGereja.findFirst({ where: { id: q, isActive: true }, select: { id: true } });
    if (c) return c.id;
  }
  const j = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { cabangId: true } });
  if (!j) throw NotFound('Jemaat tidak ditemukan');
  return j.cabangId;
}

/**
 * Permintaan bergabung / tamu homecell hanya diproses PIC homecell-nya.
 * Admin Role Access Homecell hanya lewat Portal (di app tidak melihat daftar permintaan).
 */
async function assertRequestReviewer(req: Request, homecellId: string) {
  const u = me(req);
  if (!isMobileClient(req) && (await homecellAdmin(req, 'write'))) return;
  const hc = await prisma.homecell.findUnique({ where: { id: homecellId }, select: { picJemaatId: true } });
  if (!hc) throw NotFound('Homecell tidak ditemukan');
  if (hc.picJemaatId !== u.jemaatId) throw Forbidden('Hanya pemimpin homecell ini yang dapat memproses permintaan bergabung.');
}

/** Leader = PIC homecell (atau admin Role Access Homecell tulis — bukan status Fulltimer). */
async function assertLeaderOf(req: Request, homecellId: string) {
  const u = me(req);
  if (await homecellAdmin(req, 'write')) return;
  const hc = await prisma.homecell.findUnique({ where: { id: homecellId }, select: { picJemaatId: true } });
  if (!hc) throw NotFound('Homecell tidak ditemukan');
  if (hc.picJemaatId !== u.jemaatId) throw Forbidden('Hanya pemimpin homecell ini yang dapat melakukan aksi ini.');
}

// ------------------------------------------------------------------ ringkasan

meHomecellRouter.get('/', async (req, res) => {
  const jemaatId = me(req).jemaatId;
  const [jemaat, managed, membershipsAll, pending] = await Promise.all([
    prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { cabang: { select: { id: true, nama: true } } } }),
    prisma.homecell.findMany({
      where: { picJemaatId: jemaatId, isActive: true },
      select: { ...listSelect, _count: { select: { members: { where: { isActive: true } }, joinRequests: { where: { status: 'PENDING' } }, guestRequests: { where: { status: 'PENDING' } } } } },
      orderBy: { nama: 'asc' },
    }),
    prisma.homecellMember.findMany({
      where: { jemaatId, isActive: true, homecell: { isActive: true } },
      select: { tanggalBergabung: true, homecell: { select: listSelect } },
      orderBy: { tanggalBergabung: 'desc' },
    }),
    prisma.homecellJoinRequest.findMany({
      where: { jemaatId, status: 'PENDING' },
      select: { id: true, createdAt: true, pesan: true, homecell: { select: { id: true, nama: true } } },
    }),
  ]);
  // PIC yang juga tercatat anggota homecell yang sama → cukup di `managed` (tidak tampil dobel
  // di Profil / halaman Homecell, semua versi app).
  const managedIds = new Set(managed.map((h) => h.id));
  const memberships = membershipsAll.filter((m) => !managedIds.has(m.homecell.id));
  const status = await myStatusMap(jemaatId);
  // Pertemuan berikutnya per homecell (untuk kartu Homecell di beranda/profil).
  const hcIds = [...managed.map((h) => h.id), ...memberships.map((m) => m.homecell.id)];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const upcoming = hcIds.length
    ? await prisma.homecellSchedule.findMany({
        where: { homecellId: { in: hcIds }, tanggal: { gte: today } },
        orderBy: { tanggal: 'asc' },
        select: { id: true, homecellId: true, tanggal: true, jamMulai: true, jamSelesai: true, lokasi: true, catatan: true },
      })
    : [];
  const nextByHc = new Map<string, (typeof upcoming)[number]>();
  for (const sc of upcoming) if (!nextByHc.has(sc.homecellId)) nextByHc.set(sc.homecellId, sc);
  const lastMap = await getLastMeetingMap(hcIds);
  const next = (id: string) => {
    const sc = nextByHc.get(id);
    return sc ? { id: sc.id, tanggal: sc.tanggal, jamMulai: sc.jamMulai, jamSelesai: sc.jamSelesai, lokasi: sc.lokasi, catatan: sc.catatan } : null;
  };
  res.json({
    success: true,
    data: {
      role: managed.length > 0 ? 'LEADER' : memberships.length > 0 ? 'MEMBER' : 'NONE',
      cabang: jemaat?.cabang ?? null,
      managed: managed.map((h) => ({
        ...toListItem(h as unknown as ListRow, null, status, lastMap),
        pendingJoinCount: h._count.joinRequests,
        // Permintaan dari mode tamu (app ≥ 2.4.3 menjumlahkan ke banner).
        pendingGuestCount: h._count.guestRequests,
        nextSchedule: next(h.id),
      })),
      memberships: memberships.map((m) => ({
        tanggalBergabung: m.tanggalBergabung,
        homecell: { ...toListItem(m.homecell, null, status, lastMap), nextSchedule: next(m.homecell.id) },
      })),
      pendingRequests: pending,
    },
  });
});

// ------------------------------------------------------------------ keluarga (2026-11)

/**
 * GET /admin/me/homecell/family — homecell anggota keluarga saya (bukan tamu),
 * untuk tab per anggota di halaman Homecell app 2.5.1. Hanya lihat: homecell
 * yang ia ikuti / pimpin (status relatif terhadap anggota itu) + permintaan
 * bergabung yang masih menunggu.
 */
meHomecellRouter.get('/family', async (req, res) => {
  const jemaatId = me(req).jemaatId;
  const fam = await familyMembersNonGuest(jemaatId);
  if (!fam.length) {
    res.json({ success: true, data: [] });
    return;
  }
  const ids = fam.map((f) => f.id);
  const [members, led, pending] = await Promise.all([
    prisma.homecellMember.findMany({
      where: { jemaatId: { in: ids }, isActive: true, homecell: { isActive: true } },
      select: { jemaatId: true, homecell: { select: listSelect } },
      orderBy: { tanggalBergabung: 'desc' },
    }),
    prisma.homecell.findMany({
      where: { picJemaatId: { in: ids }, isActive: true },
      select: { ...listSelect, picJemaatId: true },
      orderBy: { nama: 'asc' },
    }),
    prisma.homecellJoinRequest.findMany({
      where: { jemaatId: { in: ids }, status: 'PENDING' },
      select: { id: true, jemaatId: true, createdAt: true, homecell: { select: { id: true, nama: true } } },
    }),
  ]);
  const lastMap = await getLastMeetingMap([...new Set([...members.map((m) => m.homecell.id), ...led.map((h) => h.id)])]);
  res.json({
    success: true,
    data: fam.map((f) => {
      const status = new Map<string, 'MEMBER' | 'PENDING' | 'LEADER'>();
      const rows: ListRow[] = [];
      for (const { picJemaatId, ...h } of led.filter((h) => h.picJemaatId === f.id)) {
        status.set(h.id, 'LEADER');
        rows.push(h);
      }
      for (const m of members.filter((m) => m.jemaatId === f.id)) {
        if (status.has(m.homecell.id)) continue;
        status.set(m.homecell.id, 'MEMBER');
        rows.push(m.homecell);
      }
      return {
        jemaat: { id: f.id, namaLengkap: f.namaLengkap, fotoUrl: f.fotoUrl },
        relasi: f.relasi,
        homecells: rows.map((r) => toListItem(r, null, status, lastMap)),
        pendingRequests: pending.filter((p) => p.jemaatId === f.id).map(({ jemaatId: _j, ...p }) => p),
      };
    }),
  });
});

// ------------------------------------------------------------------ daftar & terdekat

meHomecellRouter.get('/browse', async (req, res) => {
  const { jemaatId } = await subjectOf(req);
  const from = parseLatLng(req.query as Record<string, unknown>);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const kat = req.query.kategori;
  const cabangId = await targetCabangId(req, jemaatId);
  const rows = await prisma.homecell.findMany({
    where: {
      isActive: true,
      area: { cabangId, isActive: true },
      ...(isHomecellKategori(kat) ? { kategori: kat } : {}),
      ...(q
        ? {
            OR: [
              { nama: { contains: q, mode: 'insensitive' } },
              { alamat: { contains: q, mode: 'insensitive' } },
              { area: { nama: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    select: listSelect,
    orderBy: { nama: 'asc' },
    take: 300,
  });
  const [status, lastMap] = await Promise.all([myStatusMap(jemaatId), getLastMeetingMap(rows.map((r) => r.id))]);
  const items = rows.map((r) => toListItem(r, from, status, lastMap));
  if (from) {
    items.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.nama.localeCompare(b.nama));
  }
  res.json({ success: true, data: items });
});

meHomecellRouter.get('/nearest', async (req, res) => {
  const { jemaatId } = await subjectOf(req);
  const from = parseLatLng(req.query as Record<string, unknown>);
  if (!from) throw BadRequest('Lokasi (lat, lng) wajib dikirim.');
  const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 3));
  const cabangId = await targetCabangId(req, jemaatId);
  const rows = await prisma.homecell.findMany({
    where: { isActive: true, area: { cabangId, isActive: true } },
    select: listSelect,
  });
  const status = await myStatusMap(jemaatId);
  const withLoc = rows.filter((r) => r.latitude != null && r.longitude != null);
  const nearest = withLoc
    .map((r) => toListItem(r, from, status))
    .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity))
    .slice(0, limit);
  const lastMap = await getLastMeetingMap(nearest.map((x) => x.id));
  const items = nearest.map((x) => ({ ...x, ...lastMeetingOf(x.id, lastMap) }));
  res.json({
    success: true,
    // withoutLocation: mobile tampilkan info kalau sebagian homecell belum punya lokasi.
    data: { items, totalInCabang: rows.length, withoutLocation: rows.length - withLoc.length },
  });
});

// ------------------------------------------------------------------ leader: permintaan bergabung

meHomecellRouter.get('/join-requests', async (req, res) => {
  const u = me(req);
  const rows = await prisma.homecellJoinRequest.findMany({
    where: { status: 'PENDING', homecell: { picJemaatId: u.jemaatId } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      createdAt: true,
      pesan: true,
      homecell: { select: { id: true, nama: true } },
      jemaat: {
        select: {
          id: true,
          namaLengkap: true,
          kode: true,
          fotoUrl: true,
          noHp: true,
          jenisKelamin: true,
          tanggalLahir: true,
          alamat: true,
        },
      },
    },
  });
  res.json({ success: true, data: rows });
});

const rejectSchema = z.object({
  reason: z.string().trim().max(300).optional().transform((v) => (v ? v : undefined)),
});

async function loadRequest(reqId: string) {
  const r = await prisma.homecellJoinRequest.findUnique({
    where: { id: reqId },
    include: {
      jemaat: { select: { id: true, namaLengkap: true, noHp: true } },
      homecell: { select: { id: true, nama: true } },
    },
  });
  if (!r) throw NotFound('Permintaan tidak ditemukan.');
  return r;
}

meHomecellRouter.post('/join-requests/:reqId/approve', async (req, res) => {
  const u = me(req);
  const request = await loadRequest(req.params.reqId);
  await assertRequestReviewer(req, request.homecellId);

  const member = await prisma.$transaction(async (tx) => {
    const claimed = await tx.homecellJoinRequest.updateMany({
      where: { id: request.id, status: 'PENDING' },
      data: { status: 'APPROVED', reviewedById: u.jemaatId, reviewedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new ApiError(409, 'JOIN_REQUEST_NOT_PENDING', 'Permintaan ini sudah diproses.');
    }
    const existing = await tx.homecellMember.findUnique({
      where: { homecellId_jemaatId: { homecellId: request.homecellId, jemaatId: request.jemaatId } },
    });
    if (existing) {
      return tx.homecellMember.update({
        where: { id: existing.id },
        data: { isActive: true, tanggalKeluar: null, tanggalBergabung: existing.isActive ? undefined : new Date(), ...(existing.isActive ? {} : { isAsisten: false, alasanKeluar: null }) },
      });
    }
    return tx.homecellMember.create({
      data: { homecellId: request.homecellId, jemaatId: request.jemaatId, catatan: request.pesan },
    });
  });

  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_join_request',
    resourceId: request.id,
    resourceLabel: `Approve join homecell: ${request.jemaat.namaLengkap} @ ${request.homecell.nama}`,
    metadata: { memberId: member.id },
  });
  void createNotification({
    jemaatId: request.jemaat.id,
    type: 'HOMECELL_JOIN_APPROVED',
    title: `Selamat bergabung di ${request.homecell.nama}`,
    body: 'Permintaan bergabung Anda diterima oleh pemimpin homecell.',
    actionUrl: `/homecell/view/${request.homecell.id}`,
    metadata: { homecellId: request.homecell.id },
  });
  void sendWaIfEnabled('HOMECELL_JOIN_APPROVED', request.jemaat.noHp, {
    nama: request.jemaat.namaLengkap,
    homecell_nama: request.homecell.nama,
  });
  res.json({ success: true, data: { requestId: request.id, status: 'APPROVED', memberId: member.id } });
});

meHomecellRouter.post('/join-requests/:reqId/reject', async (req, res) => {
  const u = me(req);
  const { reason } = rejectSchema.parse(req.body ?? {});
  const request = await loadRequest(req.params.reqId);
  await assertRequestReviewer(req, request.homecellId);

  const claimed = await prisma.homecellJoinRequest.updateMany({
    where: { id: request.id, status: 'PENDING' },
    data: { status: 'REJECTED', rejectReason: reason ?? null, reviewedById: u.jemaatId, reviewedAt: new Date() },
  });
  if (claimed.count === 0) {
    throw new ApiError(409, 'JOIN_REQUEST_NOT_PENDING', 'Permintaan ini sudah diproses.');
  }
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_join_request',
    resourceId: request.id,
    resourceLabel: `Reject join homecell: ${request.jemaat.namaLengkap} @ ${request.homecell.nama}`,
    metadata: { reason: reason ?? null },
  });
  void createNotification({
    jemaatId: request.jemaat.id,
    type: 'HOMECELL_JOIN_REJECTED',
    title: `Permintaan bergabung ke ${request.homecell.nama}`,
    body: `Permintaan Anda belum dapat diterima.${reason ? ` Alasan: ${reason}` : ''} Anda bisa memilih homecell lain.`,
    actionUrl: '/homecell',
    metadata: { homecellId: request.homecell.id },
  });
  void sendWaIfEnabled('HOMECELL_JOIN_REJECTED', request.jemaat.noHp, {
    nama: request.jemaat.namaLengkap,
    homecell_nama: request.homecell.nama,
    alasan: reason ? `\nAlasan: ${reason}` : '',
  });
  res.json({ success: true, data: { requestId: request.id, status: 'REJECTED' } });
});

// ------------------------------------------------------------------ leader: permintaan dari mode tamu
// Pengguna tanpa akun (mode tamu) minta bergabung lewat /public/homecell.
// Terima → dicatat sebagai tamu homecell (Jemaat isTamu + HomecellTamu),
// pemimpin jadi pengundang (masuk menu Tamu portal). Detail lokasi & kontak
// pemimpin baru terlihat oleh tamu setelah diterima.

meHomecellRouter.get('/guest-requests', async (req, res) => {
  const u = me(req);
  const rows = await prisma.homecellGuestRequest.findMany({
    where: { status: 'PENDING', homecell: { isActive: true, picJemaatId: u.jemaatId } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      createdAt: true,
      nama: true,
      noHp: true,
      jenisKelamin: true,
      usia: true,
      pesan: true,
      kategori: true,
      homecell: { select: { id: true, nama: true } },
    },
  });
  res.json({ success: true, data: rows });
});

async function loadGuestRequest(reqId: string) {
  if (!UUID_RE.test(reqId)) throw NotFound('Permintaan tidak ditemukan.');
  const r = await prisma.homecellGuestRequest.findUnique({
    where: { id: reqId },
    include: { homecell: { select: { id: true, nama: true, area: { select: { cabangId: true } } } } },
  });
  if (!r) throw NotFound('Permintaan tidak ditemukan.');
  return r;
}

meHomecellRouter.post('/guest-requests/:reqId/approve', async (req, res) => {
  const u = me(req);
  const r = await loadGuestRequest(req.params.reqId);
  await assertRequestReviewer(req, r.homecellId);
  if (r.status !== 'PENDING') throw new ApiError(409, 'JOIN_REQUEST_NOT_PENDING', 'Permintaan ini sudah diproses.');

  const { tamu, member } = await resolveTamu({ nama: r.nama, noHp: r.noHp, kategori: (r.kategori as 'VISITOR' | 'NEW_COMER' | null) ?? undefined }, r.homecell.area.cabangId);
  if (member) {
    // Sejak meminta, nomor ini sudah daftar Els App → minta ia ajukan dari akunnya.
    await prisma.homecellGuestRequest.updateMany({
      where: { id: r.id, status: 'PENDING' },
      data: { status: 'CANCELLED', reviewedById: u.jemaatId, reviewedAt: new Date() },
    });
    throw new ApiError(
      409,
      'PHONE_IS_MEMBER',
      `${r.nama} sudah terdaftar di Els App. Minta ia mengajukan bergabung dari akunnya — permintaan tamu ini ditutup.`,
    );
  }
  const catatan = [r.pesan, r.usia != null ? `Usia ±${r.usia} th` : null, 'Dari mode tamu Els App'].filter(Boolean).join(' · ');
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.homecellGuestRequest.updateMany({
      where: { id: r.id, status: 'PENDING' },
      data: { status: 'APPROVED', tamuId: tamu.id, reviewedById: u.jemaatId, reviewedAt: new Date() },
    });
    if (claimed.count === 0) throw new ApiError(409, 'JOIN_REQUEST_NOT_PENDING', 'Permintaan ini sudah diproses.');
    await tx.homecellTamu.upsert({
      where: { homecellId_tamuId: { homecellId: r.homecellId, tamuId: tamu.id } },
      create: { homecellId: r.homecellId, tamuId: tamu.id, addedById: u.jemaatId, catatan },
      update: {},
    });
    await tx.jemaatTamu.upsert({
      where: { inviterId_tamuId: { inviterId: u.jemaatId, tamuId: tamu.id } },
      create: { inviterId: u.jemaatId, tamuId: tamu.id },
      update: {},
    });
    if (r.jenisKelamin) {
      await tx.jemaat.updateMany({ where: { id: tamu.id, jenisKelamin: null }, data: { jenisKelamin: r.jenisKelamin } });
    }
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_guest_request',
    resourceId: r.id,
    resourceLabel: `Terima tamu ${r.nama} di homecell ${r.homecell.nama}`,
    metadata: { tamuId: tamu.id },
  });
  void sendWaIfEnabled('HOMECELL_GUEST_APPROVED', r.noHp, { nama: r.nama, homecell_nama: r.homecell.nama });
  res.json({ success: true, data: { requestId: r.id, status: 'APPROVED', tamuId: tamu.id } });
});

meHomecellRouter.post('/guest-requests/:reqId/reject', async (req, res) => {
  const u = me(req);
  const { reason } = rejectSchema.parse(req.body ?? {});
  const r = await loadGuestRequest(req.params.reqId);
  await assertRequestReviewer(req, r.homecellId);
  const claimed = await prisma.homecellGuestRequest.updateMany({
    where: { id: r.id, status: 'PENDING' },
    data: { status: 'REJECTED', rejectReason: reason ?? null, reviewedById: u.jemaatId, reviewedAt: new Date() },
  });
  if (claimed.count === 0) throw new ApiError(409, 'JOIN_REQUEST_NOT_PENDING', 'Permintaan ini sudah diproses.');
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_guest_request',
    resourceId: r.id,
    resourceLabel: `Tolak tamu ${r.nama} di homecell ${r.homecell.nama}`,
    metadata: { reason: reason ?? null },
  });
  res.json({ success: true, data: { requestId: r.id, status: 'REJECTED' } });
});

// ------------------------------------------------------------------ detail (read-only)

meHomecellRouter.get('/:id', async (req, res) => {
  const myId = me(req).jemaatId;
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  // Status, pending & akses daftar anggota mengikuti subjek (diri / anggota keluarga).
  const { jemaatId } = await subjectOf(req);
  const hc = await prisma.homecell.findFirst({
    where: { id: req.params.id, isActive: true },
    select: listSelect,
  });
  if (!hc) throw NotFound('Homecell tidak ditemukan');
  const status = await myStatusMap(jemaatId);
  const myStatus = status.get(hc.id) ?? null;
  const isInside = myStatus === 'MEMBER' || myStatus === 'LEADER';

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [schedules, members, pic, myPending] = await Promise.all([
    prisma.homecellSchedule.findMany({
      where: { homecellId: hc.id, tanggal: { gte: today } },
      orderBy: { tanggal: 'asc' },
      take: 5,
      select: { id: true, tanggal: true, jamMulai: true, jamSelesai: true, lokasi: true, catatan: true },
    }),
    // Daftar anggota hanya untuk anggota / leader (privasi).
    isInside
      ? prisma.homecellMember.findMany({
          where: { homecellId: hc.id, isActive: true },
          orderBy: { jemaat: { namaLengkap: 'asc' } },
          select: { isAsisten: true, jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } } },
        })
      : Promise.resolve([]),
    // Kontak pemimpin hanya untuk anggota.
    hc.picJemaat && isInside
      ? prisma.jemaat
          .findUnique({ where: { id: hc.picJemaat.id }, select: { id: true, noHp: true } })
          .then(async (p) => {
            // Ikuti pengaturan privasi PIC (default: anggota homecell boleh lihat).
            if (!p) return null;
            const gate = await privacyGate(myId, [p.id]);
            return gate.can(p.id, 'noHp') ? p : { ...p, noHp: null };
          })
      : Promise.resolve(null),
    prisma.homecellJoinRequest.findFirst({
      where: { jemaatId, homecellId: hc.id, status: 'PENDING' },
      select: { id: true, createdAt: true },
    }),
  ]);
  const item = toListItem(hc, null, status, await getLastMeetingMap([hc.id]));
  const lastMap = isInside ? await getLastAttendanceMap(hc.id) : new Map();
  res.json({
    success: true,
    data: {
      ...item,
      picJemaat: hc.picJemaat ? { ...hc.picJemaat, noHp: pic?.noHp ?? null } : null,
      upcomingSchedules: schedules,
      members: members.map((m) => withLastAttendance(m.jemaat.id, { ...m.jemaat, isAsisten: m.isAsisten }, lastMap)),
      myPendingRequest: myPending,
      // Saya asisten homecell ini (2.4.7) → boleh buka halaman kelola terbatas.
      isAsisten: jemaatId === myId && members.some((m) => m.jemaat.id === jemaatId && m.isAsisten),
    },
  });
});

// ------------------------------------------------------------------ materi pertemuan

/**
 * GET /:id/materi — jadwal (berikutnya + 10 terakhir) yang punya file materi.
 * Hanya anggota / pemimpin homecell (dan admin).
 */
meHomecellRouter.get('/:id/materi', async (req, res) => {
  const u = me(req);
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  const status = (await myStatusMap(u.jemaatId)).get(req.params.id);
  if (status !== 'MEMBER' && status !== 'LEADER' && !(await homecellAdmin(req, 'read'))) {
    throw Forbidden('Materi hanya bisa dilihat anggota homecell ini.');
  }
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const select = {
    id: true,
    tanggal: true,
    jamMulai: true,
    jamSelesai: true,
    lokasi: true,
    catatan: true,
    files: { orderBy: { createdAt: 'asc' as const }, select: scheduleFileSelect },
  };
  const [upcoming, past] = await Promise.all([
    prisma.homecellSchedule.findMany({
      where: { homecellId: req.params.id, tanggal: { gte: today }, files: { some: {} } },
      orderBy: { tanggal: 'asc' },
      take: 5,
      select,
    }),
    prisma.homecellSchedule.findMany({
      where: { homecellId: req.params.id, tanggal: { lt: today }, files: { some: {} } },
      orderBy: { tanggal: 'desc' },
      take: 10,
      select,
    }),
  ]);
  res.json({ success: true, data: { upcoming, past } });
});

// ------------------------------------------------------------------ jemaat: minta bergabung

const joinSchema = z.object({
  pesan: z.string().trim().max(500).optional().transform((v) => (v ? v : undefined)),
});

meHomecellRouter.post('/:id/join-request', async (req, res) => {
  const subject = await subjectOf(req);
  const jemaatId = subject.jemaatId;
  const { pesan: pesanIn } = joinSchema.parse(req.body ?? {});
  const requester = subject.self
    ? null
    : await prisma.jemaat.findUnique({ where: { id: me(req).jemaatId }, select: { namaLengkap: true } });
  // Diajukan oleh anggota keluarga → dicatat di pesan (tampil di Portal & app PIC semua versi).
  const pesan = requester
    ? `[Diajukan oleh ${requester.namaLengkap} (${subject.relasi})]${pesanIn ? ` ${pesanIn}` : ''}`.slice(0, 500)
    : pesanIn;
  const siapa = subject.self ? 'Anda' : subject.nama!;
  const hc = await prisma.homecell.findFirst({
    where: { id: req.params.id, isActive: true },
    select: { id: true, nama: true, picJemaat: { select: { id: true, namaLengkap: true, noHp: true } } },
  });
  if (!hc) throw NotFound('Homecell tidak ditemukan');

  const active = await prisma.homecellMember.findFirst({
    where: { jemaatId, isActive: true, homecell: { isActive: true } },
    select: { homecell: { select: { nama: true } } },
  });
  if (active) {
    throw new ApiError(409, 'ALREADY_IN_HOMECELL', `${siapa} sudah tergabung di homecell ${active.homecell.nama}.`);
  }
  const pending = await prisma.homecellJoinRequest.findFirst({
    where: { jemaatId, status: 'PENDING' },
    select: { homecell: { select: { nama: true } } },
  });
  if (pending) {
    throw new ApiError(
      409,
      'JOIN_REQUEST_PENDING',
      `${siapa} masih punya permintaan bergabung ke ${pending.homecell.nama}. Batalkan dulu kalau ingin memilih homecell lain.`,
    );
  }

  const created = await prisma.homecellJoinRequest.create({
    data: { homecellId: hc.id, jemaatId, pesan },
    include: { jemaat: { select: { namaLengkap: true } } },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'homecell_join_request',
    resourceId: created.id,
    resourceLabel: `Request join homecell: ${created.jemaat.namaLengkap} @ ${hc.nama}${requester ? ` (oleh ${requester.namaLengkap})` : ''}`,
  });
  if (hc.picJemaat) {
    void createNotification({
      jemaatId: hc.picJemaat.id,
      type: 'HOMECELL_JOIN_REQUESTED',
      title: `Permintaan bergabung: ${hc.nama}`,
      body: requester
        ? `${created.jemaat.namaLengkap} ingin bergabung ke homecell Anda (diajukan oleh ${requester.namaLengkap}, ${subject.relasi?.toLowerCase()}).${pesanIn ? ` Pesan: ${pesanIn}` : ''}`
        : `${created.jemaat.namaLengkap} ingin bergabung ke homecell Anda.${pesan ? ` Pesan: ${pesan}` : ''}`,
      actionUrl: '/homecell/requests',
      metadata: { homecellId: hc.id, requestId: created.id },
    });
    void sendWaIfEnabled('HOMECELL_JOIN_REQUESTED', hc.picJemaat.noHp, {
      nama: hc.picJemaat.namaLengkap,
      pemohon: created.jemaat.namaLengkap,
      homecell_nama: hc.nama,
    });
  }
  res.status(201).json({
    success: true,
    data: { requestId: created.id, status: 'PENDING', homecell: { id: hc.id, nama: hc.nama } },
    message: subject.self
      ? `Permintaan bergabung ke ${hc.nama} terkirim. Menunggu persetujuan pemimpin homecell.`
      : `Permintaan bergabung ${subject.nama} ke ${hc.nama} terkirim. Menunggu persetujuan pemimpin homecell.`,
  });
});

meHomecellRouter.delete('/:id/join-request', async (req, res) => {
  const subject = await subjectOf(req);
  const jemaatId = subject.jemaatId;
  const pending = await prisma.homecellJoinRequest.findFirst({
    where: { jemaatId, homecellId: req.params.id, status: 'PENDING' },
    select: { id: true },
  });
  if (!pending) throw NotFound('Tidak ada permintaan bergabung yang menunggu.');
  await prisma.homecellJoinRequest.update({
    where: { id: pending.id },
    data: { status: 'CANCELLED', reviewedAt: new Date() },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_join_request',
    resourceId: pending.id,
    resourceLabel: subject.self ? 'Cancel join homecell (self)' : `Cancel join homecell: ${subject.nama} (oleh keluarga)`,
  });
  res.json({ success: true, data: { id: pending.id, status: 'CANCELLED' } });
});

// ------------------------------------------------------------------ leader: lokasi

const lokasiSchema = z.object({ mapsUrl: z.string().trim().max(2000).nullable() });

// Link laporan PDF (print view) untuk app — homecell (pemimpin / PIC area) atau
// area (PIC area). Berlaku 30 menit. Body: { kind, id, periode?, from?, to? }.
const reportLinkSchema = z.object({
  kind: z.enum(['homecell', 'area']),
  id: z.string().regex(UUID_RE),
  periode: z.enum(['last_7d', 'this_week', 'last_week', 'last_30d', 'this_month', 'last_month', 'custom']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  lang: z.enum(['id', 'en']).optional(),
});
meHomecellRouter.post('/report-link', async (req, res) => {
  const u = me(req);
  const input = reportLinkSchema.parse(req.body ?? {});
  if (input.kind === 'homecell') {
    // Pastor zona boleh membuka laporan homecell di zonanya.
    const pastorOk = await prisma.homecell.count({
      where: { id: input.id, area: { pastors: { some: { jemaatId: u.jemaatId } } } },
    });
    if (!pastorOk) await assertLeaderOrAreaPic(req, input.id);
  } else if (!(await homecellAdmin(req, 'read'))) {
    const area = await prisma.homecellArea.findUnique({
      where: { id: input.id },
      select: { picJemaatId: true, pastors: { where: { jemaatId: u.jemaatId }, select: { id: true } } },
    });
    if (!area) throw NotFound('Zona tidak ditemukan');
    if (area.picJemaatId !== u.jemaatId && area.pastors.length === 0)
      throw Forbidden('Hanya PIC atau pastor zona ini yang dapat membuka laporannya.');
  }
  const token = createReportToken({ k: input.kind, id: input.id, p: input.periode, f: input.from, t: input.to, l: input.lang });
  const target =
    input.kind === 'homecell'
      ? await prisma.homecell.findUnique({ where: { id: input.id }, select: { nama: true } })
      : await prisma.homecellArea.findUnique({ where: { id: input.id }, select: { nama: true } });
  audit(req, {
    action: 'CREATE',
    resource: 'report_link',
    resourceId: input.id,
    resourceLabel: `Tautan laporan ${input.kind === 'homecell' ? 'homecell' : 'area'} ${target?.nama ?? ''}`.trim(),
    metadata: {
      jenis: input.kind,
      periode: input.periode ?? 'last_30d',
      ...(input.from ? { dari: input.from } : {}),
      ...(input.to ? { sampai: input.to } : {}),
      berlakuMenit: Math.round(REPORT_LINK_TTL_SEC / 60),
    },
  });
  res.json({ success: true, data: { url: `${apiBase(req)}/public/report/${token}`, expiresInSec: REPORT_LINK_TTL_SEC } });
});

// ------------------------------------------------------------------ tamu homecell
// Pemimpin homecell / PIC area mencatat tamu yang berkunjung ke homecell.
// Tamu masuk ke menu Tamu portal (Jemaat isTamu + JemaatTamu pengundang).
//   GET    /:id/tamu
//   POST   /:id/tamu            { nama, noHp, catatan? }
//   DELETE /:id/tamu/:tamuId    (hapus dari daftar homecell; data tamu tetap)
const homecellTamuSchema = tamuInputSchema.extend({ catatan: z.string().trim().max(500).optional() });

meHomecellRouter.get('/:id/tamu', async (req, res) => {
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  await assertLeaderAreaPicOrAsisten(req, req.params.id);
  const rows = await prisma.homecellTamu.findMany({
    where: { homecellId: req.params.id },
    orderBy: { createdAt: 'desc' },
    select: {
      catatan: true,
      createdAt: true,
      addedBy: { select: { id: true, namaLengkap: true } },
      tamu: { select: { id: true, namaLengkap: true, noHp: true, noHpKontak: true, kode: true, isTamu: true, tamuStatus: true, tamuKategori: true } },
    },
  });
  const att = await tamuAttendance(rows.map((r) => r.tamu.id));
  res.json({
    success: true,
    data: rows.map((r) => {
      const a = att.get(r.tamu.id);
      const status = effectiveTamuStatus({ stored: r.tamu.tamuStatus, isTamu: r.tamu.isTamu, hasAttended: tamuHasAttended(a) });
      const { tamuStatus: _s, noHpKontak, ...t } = r.tamu;
      const tamu = { ...t, noHp: t.noHp ?? noHpKontak };
      return {
        ...tamu,
        tamuKategori: kategoriKey(tamu.tamuKategori),
        catatan: r.catatan,
        addedAt: r.createdAt,
        addedBy: r.addedBy,
        ...appTamuStatus(status, tamuHasAttended(a)),
        kehadiran: a?.kehadiran ?? 0,
        kehadiranHomecell: a?.kehadiranHomecell ?? 0,
        terakhirHomecell: a?.terakhirHomecell ?? null,
        terakhirHadir: a?.terakhirHadir ?? null,
        terakhirAcara: a?.terakhirAcara ?? null,
      };
    }),
  });
});

meHomecellRouter.post('/:id/tamu', async (req, res) => {
  const u = me(req);
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  await assertLeaderAreaPicOrAsisten(req, req.params.id);
  const input = homecellTamuSchema.parse(req.body ?? {});
  const hc = await prisma.homecell.findUnique({
    where: { id: req.params.id },
    select: { id: true, nama: true, area: { select: { cabangId: true } } },
  });
  if (!hc) throw NotFound('Homecell tidak ditemukan');
  const { tamu, created, member } = await resolveTamu({ nama: input.nama, noHp: input.noHp, kategori: input.kategori }, hc.area.cabangId);
  if (member) throw memberPhoneError();
  await prisma.$transaction([
    prisma.homecellTamu.upsert({
      where: { homecellId_tamuId: { homecellId: hc.id, tamuId: tamu.id } },
      create: { homecellId: hc.id, tamuId: tamu.id, addedById: u.jemaatId, catatan: input.catatan || null },
      update: input.catatan ? { catatan: input.catatan } : {},
    }),
    // Pemimpin tercatat sebagai pengundang → tampil di menu Tamu portal & "Tamu saya".
    prisma.jemaatTamu.upsert({
      where: { inviterId_tamuId: { inviterId: u.jemaatId, tamuId: tamu.id } },
      create: { inviterId: u.jemaatId, tamuId: tamu.id },
      update: {},
    }),
  ]);
  audit(req, {
    action: 'CREATE',
    resource: 'homecell_tamu',
    resourceId: tamu.id,
    resourceLabel: `Tamu ${tamu.namaLengkap} di homecell ${hc.nama}${created ? ' (baru)' : ' (berulang)'}`,
  });
  res.status(created ? 201 : 200).json({
    success: true,
    data: { id: tamu.id, namaLengkap: tamu.namaLengkap, noHp: tamu.noHp, kode: tamu.kode, isReturning: !created },
  });
});

meHomecellRouter.delete('/:id/tamu/:tamuId', async (req, res) => {
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  await assertLeaderAreaPicOrAsisten(req, req.params.id);
  const r = await prisma.homecellTamu.deleteMany({ where: { homecellId: req.params.id, tamuId: String(req.params.tamuId ?? '') } });
  if (r.count === 0) throw NotFound('Tamu tidak ditemukan di homecell ini');
  audit(req, { action: 'DELETE', resource: 'homecell_tamu', resourceId: String(req.params.tamuId), resourceLabel: 'Hapus tamu dari homecell' });
  res.json({ success: true, data: { id: req.params.tamuId } });
});

/**
 * Cari potensial member (app) — jemaat belum homecell dalam radius X km dari
 * titik homecell. Untuk pemimpin homecell / PIC & pastor zona. Alamat & titik
 * rumah tidak dikirim; no HP & usia mengikuti pengaturan privasi jemaat.
 *   GET /admin/me/homecell/:id/potensial-member?radiusKm=3
 */
meHomecellRouter.get('/:id/potensial-member', async (req, res) => {
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  await assertLeaderOrAreaPic(req, req.params.id);
  const { radiusKm } = z.object({ radiusKm: z.coerce.number().positive().default(3) }).parse(req.query);
  const r = await cariPotensialMember(req.params.id, radiusKm);
  const gate = await privacyGate(me(req).jemaatId, r.data.map((j) => j.id));
  res.json({
    success: true,
    data: {
      homecell: { id: r.homecell.id, nama: r.homecell.nama },
      radiusKm: r.radiusKm,
      total: r.total,
      data: r.data.map((j) => ({
        id: j.id,
        namaLengkap: j.namaLengkap,
        fotoUrl: j.fotoUrl,
        jenisKelamin: j.jenisKelamin,
        cabang: j.cabang,
        jarakKm: j.jarakKm,
        noHp: gate.can(j.id, 'noHp') ? j.noHp : null,
        usia: gate.can(j.id, 'tanggalLahir') ? usiaDari(j.tanggalLahir) : null,
      })),
    },
  });
});

/** Seperti assertLeaderOrAreaPic, plus asisten homecell (catat tamu). */
async function assertLeaderAreaPicOrAsisten(req: Request, homecellId: string) {
  const u = me(req);
  if (await isHomecellAsisten(homecellId, u.jemaatId)) return;
  await assertLeaderOrAreaPic(req, homecellId);
}

/** Pemimpin homecell ATAU PIC / pastor zona homecell tsb (atau admin Role Access Homecell). */
async function assertLeaderOrAreaPic(req: Request, homecellId: string) {
  const u = me(req);
  if (await homecellAdmin(req, 'write')) return;
  const hc = await prisma.homecell.findUnique({
    where: { id: homecellId },
    select: { picJemaatId: true, area: { select: { picJemaatId: true, pastors: { where: { jemaatId: u.jemaatId }, select: { id: true } } } } },
  });
  if (!hc) throw NotFound('Homecell tidak ditemukan');
  if (hc.picJemaatId !== u.jemaatId && hc.area.picJemaatId !== u.jemaatId && hc.area.pastors.length === 0) {
    throw Forbidden('Hanya pemimpin homecell / PIC atau pastor zona yang dapat mengubah homecell ini.');
  }
}

// Tunjuk / lepas asisten homecell (2.4.7) — oleh PIC homecell (atau PIC / pastor zona).
// Asisten boleh: jadwal pertemuan, absen, catat tamu, pengumuman, voting, lampiran.
const asistenSchema = z.object({ jemaatId: z.string().uuid(), isAsisten: z.boolean() });

meHomecellRouter.patch('/:id/asisten', async (req, res) => {
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  await assertLeaderOrAreaPic(req, req.params.id);
  const input = asistenSchema.parse(req.body ?? {});
  const m = await prisma.homecellMember.findUnique({
    where: { homecellId_jemaatId: { homecellId: req.params.id, jemaatId: input.jemaatId } },
    select: { id: true, isActive: true, isAsisten: true, jemaat: { select: { namaLengkap: true } }, homecell: { select: { id: true, nama: true, picJemaatId: true } } },
  });
  if (!m || !m.isActive) throw BadRequest('Asisten harus anggota aktif homecell ini.');
  if (m.homecell.picJemaatId === input.jemaatId) throw BadRequest('PIC homecell tidak perlu dijadikan asisten.');
  if (m.isAsisten === input.isAsisten) {
    res.json({ success: true, data: { jemaatId: input.jemaatId, isAsisten: m.isAsisten } });
    return;
  }
  await prisma.homecellMember.update({ where: { id: m.id }, data: { isAsisten: input.isAsisten } });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_member',
    resourceId: m.id,
    resourceLabel: `${input.isAsisten ? 'Tunjuk' : 'Lepas'} asisten: ${m.jemaat.namaLengkap} @ ${m.homecell.nama}`,
  });
  if (input.isAsisten) {
    void createNotification({
      jemaatId: input.jemaatId,
      type: 'HOMECELL_ASISTEN_ASSIGNED',
      title: `Anda asisten ${m.homecell.nama}`,
      body: `Anda ditunjuk sebagai asisten homecell ${m.homecell.nama}: membantu jadwal pertemuan, absen, tamu, pengumuman, voting, dan lampiran.`,
      actionUrl: `/homecell/${m.homecell.id}`,
      metadata: { homecellId: m.homecell.id },
    });
  }
  res.json({ success: true, data: { jemaatId: input.jemaatId, isAsisten: input.isAsisten } });
});

// Ubah info homecell dari app: deskripsi, alamat, link Google Maps, kategori,
// rentang usia. Field yang tidak dikirim tidak diubah.
// Nama homecell hanya bisa diubah admin di Portal (2026-12). App ≤ 2.5.1 selalu
// mengirim `nama` (nilai saat ini) → nama sama diterima & diabaikan; nama beda
// ditolak dengan pesan (tampil apa adanya di app).
meHomecellRouter.patch('/:id', async (req, res) => {
  if (!UUID_RE.test(req.params.id)) throw NotFound('Homecell tidak ditemukan');
  await assertLeaderOrAreaPic(req, req.params.id);
  const input = meUpdateHomecellSchema.parse(req.body ?? {});
  const before = await prisma.homecell.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Homecell tidak ditemukan');
  const nextMin = input.usiaMin === undefined ? before.usiaMin : input.usiaMin;
  const nextMax = input.usiaMax === undefined ? before.usiaMax : input.usiaMax;
  if (nextMin != null && nextMax != null && nextMin > nextMax) {
    throw BadRequest('Usia minimal tidak boleh lebih besar dari usia maksimal.');
  }
  const normNama = (v: string) => v.trim().replace(/\s+/g, ' ');
  if (input.nama !== undefined && normNama(input.nama) !== normNama(before.nama)) {
    throw BadRequest(
      `Nama homecell hanya bisa diubah oleh admin di Portal. Kembalikan nama ke "${before.nama}" untuk menyimpan perubahan lainnya.`,
    );
  }
  const data: Prisma.HomecellUpdateInput = {};
  if (input.deskripsi !== undefined) data.deskripsi = input.deskripsi;
  if (input.alamat !== undefined) data.alamat = input.alamat;
  if (input.kategori !== undefined) data.kategori = input.kategori;
  if (input.usiaMin !== undefined) data.usiaMin = input.usiaMin;
  if (input.usiaMax !== undefined) data.usiaMax = input.usiaMax;
  if (input.mapsUrl !== undefined && input.mapsUrl !== before.mapsUrl) {
    if (!input.mapsUrl) {
      Object.assign(data, { mapsUrl: null, latitude: null, longitude: null });
    } else {
      const loc = await resolveHomecellLokasi(input.mapsUrl, { homecellId: req.params.id }, MAPS_URL_ERROR);
      Object.assign(data, { mapsUrl: input.mapsUrl, latitude: loc.lat, longitude: loc.lng });
    }
  }
  const updated = await prisma.homecell.update({
    where: { id: req.params.id },
    data,
    select: {
      id: true, nama: true, deskripsi: true, alamat: true, mapsUrl: true, latitude: true, longitude: true,
      kategori: true, usiaMin: true, usiaMax: true,
    },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell',
    resourceId: updated.id,
    resourceLabel: `Info homecell ${updated.nama} (app)`,
    before,
    after: updated,
  });
  res.json({ success: true, data: updated });
});

// Pemimpin homecell mengatur kategori (Single/Couple/Anak) + rentang usia anggota.
meHomecellRouter.patch('/:id/segmen', async (req, res) => {
  await assertLeaderOf(req, req.params.id);
  const input = homecellSegmenSchema.parse(req.body ?? {});
  const updated = await prisma.homecell.update({
    where: { id: req.params.id },
    data: { kategori: input.kategori ?? null, usiaMin: input.usiaMin ?? null, usiaMax: input.usiaMax ?? null },
    select: { id: true, nama: true, kategori: true, usiaMin: true, usiaMax: true },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell',
    resourceId: updated.id,
    resourceLabel: `Kategori & usia homecell ${updated.nama}`,
    after: updated,
  });
  res.json({ success: true, data: updated });
});

meHomecellRouter.patch('/:id/lokasi', async (req, res) => {
  await assertLeaderOf(req, req.params.id);
  const { mapsUrl } = lokasiSchema.parse(req.body ?? {});
  let data: { mapsUrl: string | null; latitude: number | null; longitude: number | null };
  if (!mapsUrl) {
    data = { mapsUrl: null, latitude: null, longitude: null };
  } else {
    const loc = await resolveHomecellLokasi(mapsUrl, { homecellId: req.params.id }, MAPS_URL_ERROR);
    data = { mapsUrl, latitude: loc.lat, longitude: loc.lng };
  }
  const updated = await prisma.homecell.update({
    where: { id: req.params.id },
    data,
    select: { id: true, nama: true, mapsUrl: true, latitude: true, longitude: true },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell',
    resourceId: updated.id,
    resourceLabel: `Lokasi homecell ${updated.nama}`,
    after: updated,
  });
  res.json({ success: true, data: updated });
});
