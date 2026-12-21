import { DEFAULT_TZ, instantInTzLabel, todayInTz } from '../../lib/tz.js';
import { notifyReservasiCancelledAdmin } from '../../lib/ticket-cancel-notify.js';
import { BATAL_KETERANGAN, BATAL_LABEL, batalJenis, rekapDariHitungan, type BatalJenis } from '../../lib/event-rekap.js';
import { isWalkIn } from '../../lib/event-impact.js';
import { Router } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import {
  createReservasiSchema,
  updateReservasiStatusSchema,
  bulkReserveSchema,
  checkinByKodeSchema,
  checkoutByKodeSchema,
  pickupByKodeSchema,
  walkInReservasiSchema,
  awardPointSchema,
  paginationQuerySchema,
} from '@ecc/shared-types';
import { BadRequest, NotFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { generateUniqueKode } from '../../lib/kode-reservasi.js';
import { resolveTamu, tamuInputSchema, scanTamuInfo } from '../../lib/tamu.js';
import { requireMenu } from '../../middleware/require-menu.js';
import { assertCanScanIbadah, requireAnyScanner, requireCkidsPoint, scanAccess } from '../../lib/scan-access.js';
import { assertWalkInOpen, ibadahScanWindow } from '../../lib/scan-window.js';
import { ageYears, KIDS_MAX_AGE } from '../../lib/reservasi-window.js';
import { z } from 'zod';
import { phoneSearchTerms } from '../../lib/phone-search.js';
import {
  createNotificationBatch,
  resolveGuardianJemaatIds,
} from '../../lib/notification.js';
import { ibadahPanel, upcomingIbadah } from '../../lib/ibadah-panel.js';
import { jemaatPastorWhere, jemaatZonaSelect, zonaPastorOf } from '../../lib/zona-pastor.js';
import { sendIbadahExport } from '../../lib/ibadah-export.js';

export const reservasiRouter = Router();

// Hak akses (audit scan 2026-11 — sebelumnya cukup login):
//   - Kelola data reservasi (list, ubah, hapus, buat manual) → Role Access "Kehadiran".
//   - Scan (check-in / checkout / pickup / walk-in) → petugas scan ibadah itu,
//     petugas CKids (ibadah anak), atau admin Kehadiran / Fulltimer.
const kRead = requireMenu('kehadiran', 'read');
const kWrite = requireMenu('kehadiran', 'write');
const kDelete = requireMenu('kehadiran', 'delete');
const UUID_PARAM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ===== List dengan filter =====

/** Filter list & ringkasan: ibadahId, jemaatId, tanggal, search (kode/nama/no HP/email). */
function reservasiWhere(req: { query: Record<string, unknown> }, search?: string): Prisma.ReservasiWhereInput {
  const ibadahId = typeof req.query.ibadahId === 'string' && UUID_PARAM.test(req.query.ibadahId) ? req.query.ibadahId : undefined;
  const jemaatId = typeof req.query.jemaatId === 'string' && UUID_PARAM.test(req.query.jemaatId) ? req.query.jemaatId : undefined;
  const tanggal =
    typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal) ? req.query.tanggal : undefined;
  const where: Prisma.ReservasiWhereInput = {};
  if (ibadahId) where.ibadahId = ibadahId;
  if (jemaatId) where.jemaatId = jemaatId;
  if (tanggal) where.tanggalIbadah = new Date(`${tanggal}T00:00:00.000Z`);
  // ?tamu=all|NEW_COMER|VISITOR — tamu = data tamu atau datang sebagai tamu; kategori kosong = Visitor.
  const tamu = typeof req.query.tamu === 'string' ? req.query.tamu : '';
  if (tamu === 'all' || tamu === 'NEW_COMER' || tamu === 'VISITOR') {
    const isGuest: Prisma.ReservasiWhereInput = { OR: [{ jemaat: { isTamu: true } }, { guestSource: { not: null } }] };
    const kat: Prisma.ReservasiWhereInput | null =
      tamu === 'NEW_COMER'
        ? { jemaat: { tamuKategori: 'NEW_COMER' } }
        : tamu === 'VISITOR'
          ? { OR: [{ jemaat: { tamuKategori: null } }, { jemaat: { tamuKategori: { not: 'NEW_COMER' } } }] }
          : null;
    where.AND = [isGuest, ...(kat ? [kat] : [])];
  }
  // ?batal=NO_SHOW|MANDIRI|ADMIN|FORM_AUTO|LAINNYA — jenis batal (2026-12, lib/event-rekap.ts).
  const batalQ = typeof req.query.batal === 'string' ? req.query.batal : '';
  const KNOWN = ['NO_SHOW', 'SELF', 'ADMIN', 'FORM_ADMIN', 'TIADA', 'FORM_AUTO'];
  const batalWhere: Prisma.ReservasiWhereInput | null =
    batalQ === 'NO_SHOW'
      ? { cancelReason: 'NO_SHOW' }
      : batalQ === 'MANDIRI'
        ? { cancelReason: 'SELF' }
        : batalQ === 'ADMIN'
          ? { cancelReason: { in: ['ADMIN', 'FORM_ADMIN', 'TIADA'] } }
          : batalQ === 'FORM_AUTO'
            ? { cancelReason: 'FORM_AUTO' }
            : batalQ === 'LAINNYA'
              ? { OR: [{ cancelReason: null }, { cancelReason: { notIn: KNOWN } }] }
              : null;
  if (batalWhere) {
    const and = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [...and, { status: 'CANCEL' }, batalWhere];
  }
  // ?pastor=<nama pastor zona> | __none__ (belum ada pastor) — 2026-12.
  const pastor = typeof req.query.pastor === 'string' ? req.query.pastor.trim().slice(0, 120) : '';
  if (pastor) {
    const and = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    where.AND = [...and, { jemaat: jemaatPastorWhere(pastor) }];
  }
  const q = search?.trim();
  if (q) {
    where.OR = [
      { kode: { contains: q.toUpperCase() } },
      { jemaat: { namaLengkap: { contains: q, mode: 'insensitive' } } },
      { jemaat: { email: { contains: q, mode: 'insensitive' } } },
      { jemaat: { kode: { startsWith: q.toUpperCase() } } },
      { jemaat: { noHp: { contains: q } } },
      ...phoneSearchTerms(q).map((t) => ({ jemaat: { noHp: { contains: t } } })),
    ];
  }
  return where;
}

reservasiRouter.get('/', kRead, async (req, res) => {
  const q = paginationQuerySchema.parse(req.query);
  const status =
    typeof req.query.status === 'string' && ['RESERVE', 'JOIN', 'CANCEL'].includes(req.query.status)
      ? (req.query.status as 'RESERVE' | 'JOIN' | 'CANCEL')
      : undefined;
  const where = reservasiWhere(req, q.search);
  if (status) where.status = status;

  const [data, total] = await Promise.all([
    prisma.reservasi.findMany({
      where,
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      orderBy: [{ tanggalIbadah: 'desc' }, { reservedAt: 'desc' }],
      include: {
        jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true, isTamu: true, tamuKategori: true, ...jemaatZonaSelect } },
        ibadah: { select: { id: true, nama: true } },
      },
    }),
    prisma.reservasi.count({ where }),
  ]);

  res.json({
    success: true,
    // Pastor zona per baris (sama dengan detail event); data zona mentah tidak dikirim.
    data: data.map((r) => {
      const { homecellMembership, homecellPic, areaPic, ...jemaat } = r.jemaat;
      const zp = zonaPastorOf({ homecellMembership, homecellPic, areaPic });
      return { ...r, jemaat: { ...jemaat, zona: zp.zona, zonePastors: zp.pastors } };
    }),
    meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
  });
});

// ===== Panel halaman Kehadiran: ibadah yang dituju, aturan, petugas scan =====
// GET /admin/reservasi/upcoming?cabangId= — pertemuan hari ini s/d 6 hari ke depan.
reservasiRouter.get('/upcoming', kRead, async (req, res) => {
  res.json({ success: true, data: await upcomingIbadah(typeof req.query.cabangId === 'string' ? req.query.cabangId : undefined) });
});
// GET /admin/reservasi/panel?ibadahId=&tanggal=
reservasiRouter.get('/panel', kRead, async (req, res) => {
  res.json({ success: true, data: await ibadahPanel(String(req.query.ibadahId ?? ''), String(req.query.tanggal ?? '')) });
});

// ===== Export satu pertemuan (halaman Kehadiran, 2026-12) =====
// GET /admin/reservasi/export?ibadahId=&tanggal=&format=pdf|csv[&status&tamu&pastor&search]
// Sama dengan export detail event: ikut filter, dikelompokkan per pastor zona,
// rekap Jemaat / New Comer / Visitor, + pelayanan yang bertugas (peran & tugas).
reservasiRouter.get('/export', kRead, async (req, res) => {
  const format = (typeof req.query.format === 'string' ? req.query.format : 'pdf').toLowerCase();
  await sendIbadahExport(req, res, reservasiWhere(req, typeof req.query.search === 'string' ? req.query.search : undefined), format);
});

// ===== Ringkasan (halaman Kehadiran) =====
// GET /admin/reservasi/summary?ibadahId=&tanggal=&search=
// Jumlah per status + tamu yang hadir, dengan filter yang sama seperti list
// (tanpa filter status).
reservasiRouter.get('/summary', kRead, async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const where = reservasiWhere(req, search);
  const tamuWhere: Prisma.ReservasiWhereInput = {
    AND: [where, { status: 'JOIN' }, { OR: [{ jemaat: { isTamu: true } }, { guestSource: { not: null } }] }],
  };
  const [byStatus, tamuHadir, newComerHadir] = await Promise.all([
    prisma.reservasi.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.reservasi.count({ where: tamuWhere }),
    prisma.reservasi.count({ where: { AND: [tamuWhere, { jemaat: { tamuKategori: 'NEW_COMER' } }] } }),
  ]);
  // Pilihan saring pastor (hanya bila tanggal dipilih — jumlahnya terbatas).
  let pastorOpts: { nama: string; jumlah: number }[] | null = null;
  let tanpaPastor = 0;
  if (typeof req.query.tanggal === 'string' && req.query.tanggal) {
    const rows = await prisma.reservasi.findMany({
      where: { AND: [where, { status: { not: 'CANCEL' } }] },
      select: { jemaat: { select: jemaatZonaSelect } },
      take: 5000,
    });
    const m = new Map<string, number>();
    for (const r of rows) {
      const ps = zonaPastorOf(r.jemaat).pastors;
      if (!ps.length) tanpaPastor++;
      for (const x of ps) m.set(x, (m.get(x) ?? 0) + 1);
    }
    pastorOpts = [...m.entries()].map(([nama, jumlah]) => ({ nama, jumlah })).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }
  const n = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
  const reserve = n('RESERVE');
  const join = n('JOIN');
  const cancel = n('CANCEL');
  // Rekap pendaftar (2026-12) — rumus sama dengan detail event (lib/event-rekap.ts).
  const [batalBy, joinRows] = await Promise.all([
    prisma.reservasi.groupBy({ by: ['cancelReason'], where: { AND: [where, { status: 'CANCEL' }] }, _count: { _all: true } }),
    prisma.reservasi.findMany({
      where: { AND: [where, { status: 'JOIN' }] },
      select: { checkinMethod: true, reservedAt: true, joinedAt: true },
      take: 50000,
    }),
  ]);
  const batal: Record<BatalJenis, number> = { NO_SHOW: 0, MANDIRI: 0, ADMIN: 0, FORM_AUTO: 0, LAINNYA: 0 };
  for (const b of batalBy) batal[batalJenis(b.cancelReason)] += b._count._all;
  const hadirWalkIn = joinRows.filter((r) => isWalkIn({ checkinMethod: r.checkinMethod, registeredAt: r.reservedAt, attendedAt: r.joinedAt })).length;
  // Kursi hanya bila satu ibadah & satu tanggal dipilih.
  const ibId = typeof req.query.ibadahId === 'string' ? req.query.ibadahId : '';
  const kursi =
    ibId && typeof req.query.tanggal === 'string' && req.query.tanggal && UUID_PARAM.test(ibId)
      ? ((await prisma.ibadah.findUnique({ where: { id: ibId }, select: { kapasitasSeat: true } }))?.kapasitasSeat ?? null)
      : null;
  const rekap = {
    ...rekapDariHitungan({ hadirDaftar: join - hadirWalkIn, hadirWalkIn, belumHadir: reserve, batal }, kursi),
    label: BATAL_LABEL,
    keterangan: BATAL_KETERANGAN,
  };
  res.json({
    success: true,
    data: {
      rekap,
      total: reserve + join + cancel,
      reservasi: reserve, // sudah reservasi, belum check-in
      hadir: join,
      hadirJemaat: join - tamuHadir,
      tamu: tamuHadir, // tamu yang hadir
      newComer: newComerHadir, // tamu hadir kategori New Comer
      visitor: tamuHadir - newComerHadir, // sisanya (termasuk belum ditentukan) = Visitor
      batal: cancel,
      pastors: pastorOpts,
      tanpaPastor,
    },
  });
});

// ===== Get by kode (lookup utility) =====

reservasiRouter.get('/by-kode/:kode', requireAnyScanner, async (req, res) => {
  const item = await prisma.reservasi.findUnique({
    where: { kode: (req.params.kode ?? '').toUpperCase() },
    include: {
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true } },
      ibadah: { select: { id: true, nama: true, jamMulai: true, jamSelesai: true } },
    },
  });
  if (!item) throw NotFound('Reservasi tidak ditemukan');
  res.json({ success: true, data: item });
});

// ===== Detail =====

// Path literal (mis. /by-kode, /role, /today) didaftarkan SETELAH route :param ini;
// non-UUID diteruskan ke route berikutnya supaya tidak jadi query UUID invalid (P2023).
reservasiRouter.get(
  '/:id',
  // Non-UUID (mis. /today, /active-today, /kids-reserved) → lewati route ini
  // SEBELUM cek akses Kehadiran, supaya petugas CKids / scanner tidak tertolak.
  (req, _res, next) => (UUID_PARAM.test(req.params.id ?? '') ? next() : next('route')),
  kRead,
  async (req, res) => {
  const item = await prisma.reservasi.findUnique({
    where: { id: req.params.id },
    include: {
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true } },
      ibadah: { select: { id: true, nama: true, jamMulai: true, jamSelesai: true } },
    },
  });
  if (!item) throw NotFound('Reservasi tidak ditemukan');
  res.json({ success: true, data: item });
  },
);

// ===== Create =====

reservasiRouter.post('/', kWrite, async (req, res) => {
  const input = createReservasiSchema.parse(req.body);

  const kode = await generateUniqueKode(async (k) => {
    const existing = await prisma.reservasi.findUnique({ where: { kode: k } });
    return !!existing;
  });

  const { hadir: wantHadir, ...rest } = input;
  const tanggal = new Date(input.tanggalIbadah);
  // Ditambahkan admin di Portal → langsung HADIR (2026-11) bila tanggal ibadah
  // hari ini / sudah lewat (zona cabang). Tanggal mendatang tetap reservasi.
  const ib = await prisma.ibadah.findUnique({
    where: { id: input.ibadahId },
    select: { nama: true, isKidsIbadah: true, cabang: { select: { timezone: true } } },
  });
  if (!ib) throw NotFound('Ibadah tidak ditemukan');
  const hadir = !!wantHadir && tanggal.getTime() <= todayInTz(ib.cabang?.timezone || DEFAULT_TZ).getTime();
  const now = new Date();
  const existing = hadir
    ? await prisma.reservasi.findUnique({
        where: { jemaatId_ibadahId_tanggalIbadah: { jemaatId: input.jemaatId, ibadahId: input.ibadahId, tanggalIbadah: tanggal } },
        include: { jemaat: { select: { namaLengkap: true } } },
      })
    : null;
  if (existing?.status === 'JOIN') throw BadRequest(`${existing.jemaat.namaLengkap} sudah tercatat hadir di ibadah & tanggal ini.`);
  const pickupCode = hadir && ib.isKidsIbadah ? (existing?.pickupCode ?? (await generateUniquePickupCode(input.ibadahId, tanggal))) : null;
  if (existing) {
    // Sudah reservasi / batal → cukup ditandai hadir.
    const updated = await prisma.reservasi.update({
      where: { id: existing.id },
      data: { status: 'JOIN', joinedAt: now, cancelledAt: null, cancelReason: null, checkinMethod: 'MANUAL', checkedInBy: req.user?.sub ?? null, pickupCode },
    });
    if (pickupCode && !existing.pickupCode) {
      void notifyKidsCheckin(existing.jemaatId, existing.jemaat.namaLengkap, ib.nama, pickupCode, existing.id).catch(() => {});
    }
    // Ibadah anak: point otomatis bila "Ditandai hadir di Portal" aktif (2026-12).
    if (ib.isKidsIbadah) void awardKidsCheckinPoint(existing.id, req.user?.jemaatId, 'PORTAL').catch(() => null);
    audit(req, {
      action: 'UPDATE',
      resource: 'reservasi',
      resourceId: updated.id,
      resourceLabel: `${existing.jemaat.namaLengkap} → ${ib.nama} @ ${input.tanggalIbadah} (ditandai hadir di Portal)`,
      before: existing,
      after: updated,
    });
    return res.json({ success: true, data: updated, meta: { markedHadir: true } });
  }

  try {
    const created = await prisma.reservasi.create({
      data: {
        ...rest,
        tanggalIbadah: tanggal,
        kode,
        status: hadir ? 'JOIN' : 'RESERVE',
        ...(hadir ? { joinedAt: now, checkinMethod: 'MANUAL', checkedInBy: req.user?.sub ?? null, pickupCode } : {}),
      },
      include: {
        jemaat: { select: { namaLengkap: true } },
        ibadah: { select: { nama: true } },
      },
    });
    if (pickupCode) {
      void notifyKidsCheckin(created.jemaatId, created.jemaat.namaLengkap, created.ibadah.nama, pickupCode, created.id).catch(() => {});
    }
    if (hadir && ib.isKidsIbadah) void awardKidsCheckinPoint(created.id, req.user?.jemaatId, 'PORTAL').catch(() => null);
    const label = `${created.jemaat.namaLengkap} → ${created.ibadah.nama} @ ${input.tanggalIbadah}${hadir ? ' (hadir)' : ''}`;
    audit(req, {
      action: 'CREATE',
      resource: 'reservasi',
      resourceId: created.id,
      resourceLabel: label,
      after: created,
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    // Handle unique constraint (already reserved for this ibadah+tanggal)
    if (err.code === 'P2002') {
      throw BadRequest('Jemaat ini sudah reservasi untuk ibadah & tanggal yang sama');
    }
    throw err;
  }
});

// ===== Bulk Reserve =====

reservasiRouter.post('/bulk', kWrite, async (req, res) => {
  const input = bulkReserveSchema.parse(req.body);
  const created: { id: string; kode: string; jemaatId: string }[] = [];
  const skipped: { jemaatId: string; reason: string }[] = [];

  for (const jemaatId of input.jemaatIds) {
    try {
      const kode = await generateUniqueKode(async (k) => {
        const existing = await prisma.reservasi.findUnique({ where: { kode: k } });
        return !!existing;
      });
      const r = await prisma.reservasi.create({
        data: {
          jemaatId,
          ibadahId: input.ibadahId,
          tanggalIbadah: new Date(input.tanggalIbadah),
          kode,
          status: 'RESERVE',
        },
        select: { id: true, kode: true, jemaatId: true },
      });
      created.push(r);
    } catch (err: any) {
      if (err.code === 'P2002') {
        skipped.push({ jemaatId, reason: 'sudah reservasi' });
      } else {
        skipped.push({ jemaatId, reason: err.message ?? 'unknown' });
      }
    }
  }

  audit(req, {
    action: 'CREATE',
    resource: 'reservasi',
    resourceLabel: `Bulk reserve ${created.length} jemaat`,
    metadata: { ibadahId: input.ibadahId, tanggalIbadah: input.tanggalIbadah, createdCount: created.length, skippedCount: skipped.length },
  });
  res.status(201).json({ success: true, data: { created, skipped } });
});

// ===== Update Status (admin manual) =====

// PATCH /admin/reservasi/:id/tamu-kategori { kategori: VISITOR | NEW_COMER }
// Ubah kategori tamu (Visitor ↔ New Comer) dari Kehadiran ibadah (2026-12). Melekat
// pada orangnya (jemaat.tamuKategori) — ikut berubah di menu Tamu & event.
reservasiRouter.patch('/:id/tamu-kategori', kWrite, async (req, res) => {
  const { kategori } = z.object({ kategori: z.enum(['VISITOR', 'NEW_COMER']) }).parse(req.body ?? {});
  const r = await prisma.reservasi.findUnique({
    where: { id: req.params.id },
    select: { id: true, guestSource: true, jemaat: { select: { id: true, namaLengkap: true, isTamu: true, tamuKategori: true } }, ibadah: { select: { nama: true } } },
  });
  if (!r) throw NotFound('Reservasi tidak ditemukan');
  if (!r.jemaat.isTamu) throw BadRequest(`${r.jemaat.namaLengkap} bukan tamu — kategori Visitor / New Comer hanya untuk tamu.`);
  if (r.jemaat.tamuKategori !== kategori) {
    await prisma.jemaat.update({ where: { id: r.jemaat.id }, data: { tamuKategori: kategori } });
    audit(req, {
      action: 'UPDATE',
      resource: 'jemaat',
      resourceId: r.jemaat.id,
      resourceLabel: `Kategori tamu ${r.jemaat.namaLengkap}: ${kategori === 'NEW_COMER' ? 'New Comer' : 'Visitor'} (dari kehadiran ${r.ibadah.nama})`,
      before: { tamuKategori: r.jemaat.tamuKategori },
      after: { tamuKategori: kategori },
      metadata: { kind: 'tamu-kategori-ibadah', reservasiId: r.id },
    });
  }
  res.json({ success: true, data: { jemaatId: r.jemaat.id, tamuKategori: kategori } });
});

reservasiRouter.patch('/:id/status', kWrite, async (req, res) => {
  const input = updateReservasiStatusSchema.parse(req.body);
  const before = await prisma.reservasi.findUnique({
    where: { id: req.params.id },
    include: { jemaat: { select: { namaLengkap: true } }, ibadah: { select: { id: true, nama: true } } },
  });
  if (!before) throw NotFound('Reservasi tidak ditemukan');

  const now = new Date();
  const data: Prisma.ReservasiUpdateInput = { status: input.status, catatan: input.catatan };
  if (input.status === 'JOIN' && !before.joinedAt) {
    data.joinedAt = now;
    data.checkinMethod = 'MANUAL'; // ditandai hadir oleh admin portal
  }
  if (input.status === 'CANCEL' && !before.cancelledAt) data.cancelledAt = now;
  // Rincian batal (2026-12): dibatalkan dari Portal = Dibatalkan Admin; aktif lagi → alasan dihapus.
  if (input.status === 'CANCEL' && before.status !== 'CANCEL') data.cancelReason = 'ADMIN';
  if (input.status !== 'CANCEL') data.cancelReason = null;
  if (input.status === 'RESERVE') {
    // reset timestamps kalau dibalikin
    data.joinedAt = null;
    data.cancelledAt = null;
  }

  const updated = await prisma.reservasi.update({ where: { id: req.params.id }, data });
  const label = `${before.jemaat.namaLengkap} → ${before.ibadah.nama}: ${before.status} → ${input.status}`;
  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: updated.id,
    resourceLabel: label,
    before,
    after: updated,
  });
  // Dibatalkan admin dari Portal → pemilik tiket diberi tahu (lonceng + push).
  if (input.status === 'CANCEL' && before.status !== 'CANCEL') void notifyReservasiCancelledAdmin(before.jemaatId, before.ibadah, before.tanggalIbadah);
  res.json({ success: true, data: updated });
});

// ===== Check-in by kode (admin scanner — sama logic dengan public mobile) =====

reservasiRouter.post('/checkin', requireAnyScanner, async (req, res) => {
  const { kode } = checkinByKodeSchema.parse(req.body);
  const item = await prisma.reservasi.findUnique({
    where: { kode: kode.toUpperCase() },
    include: {
      jemaat: { select: { namaLengkap: true } },
      ibadah: { select: { nama: true, isKidsIbadah: true } },
    },
  });
  if (item) {
    await assertCanScanIbadah(req, item.ibadahId, item.ibadah.nama);
    if (!(await scanAccess(req)).admin) {
      const win = await ibadahScanWindow(item.ibadahId);
      if (win && item.tanggalIbadah.getTime() !== win.tanggal.getTime()) {
        throw BadRequest(`Tiket ini untuk tanggal ${item.tanggalIbadah.toISOString().slice(0, 10)}, bukan ibadah hari ini.`);
      }
      // Mulai 30 menit sebelum ibadah s.d. akhir hari (terlambat = tetap dicatat).
      assertWalkInOpen(win, false);
    }
  }
  if (!item) throw NotFound('Kode reservasi tidak ditemukan');
  // Reservasi yang dibatalkan jemaat tetap bisa check-in kalau ternyata datang.
  if (item.status === 'JOIN') {
    return res.json({
      success: true,
      data: item,
      message: `Sudah check-in sebelumnya (${item.joinedAt?.toISOString()})`,
    });
  }

  // Modul 27 — kalau ibadah anak, generate 6-digit pickup code unique
  // dalam occurrence (ibadah + tanggal). Retry up to 5x kalau collision.
  let pickupCode: string | null = null;
  if (item.ibadah.isKidsIbadah) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = String(Math.floor(100000 + Math.random() * 900000));
      const existing = await prisma.reservasi.findFirst({
        where: {
          ibadahId: item.ibadahId,
          tanggalIbadah: item.tanggalIbadah,
          pickupCode: candidate,
        },
        select: { id: true },
      });
      if (!existing) {
        pickupCode = candidate;
        break;
      }
    }
    if (!pickupCode) {
      throw BadRequest('Gagal generate pickup code — occurrence penuh (>900k anak?). Retry.');
    }
  }

  const updated = await prisma.reservasi.update({
    where: { id: item.id },
    data: {
      status: 'JOIN',
      joinedAt: new Date(),
      cancelledAt: null,
      cancelReason: null,
      checkedInBy: req.user?.sub,
      checkinMethod: 'SCAN',
      pickupCode,
    },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: updated.id,
    resourceLabel: `Check-in: ${item.jemaat.namaLengkap} → ${item.ibadah.nama}${pickupCode ? ` (pickup ${pickupCode})` : ''}`,
    metadata: { method: 'admin-scanner', pickupCode: pickupCode ?? undefined },
    before: item,
    after: updated,
  });
  res.json({
    success: true,
    data: updated,
    message: pickupCode
      ? `Check-in berhasil. Kode jemput: ${pickupCode} — sampaikan ke parent`
      : 'Check-in berhasil',
  });
});

// ===== Checkout by kode (Modul 26 — admin scanner mirror check-in) =====
//
// Guard chain:
//   - Reservasi must exist by kode
//   - Ibadah.requiresCheckout must be true (opt-in per ibadah)
//   - Status must be JOIN (sudah check-in)
//   - checkedOutAt must be null (belum di-checkout)
// Idempotent: sudah checkout return success dengan pesan info.
reservasiRouter.post('/checkout', requireAnyScanner, async (req, res) => {
  const { kode } = checkoutByKodeSchema.parse(req.body);
  const item = await prisma.reservasi.findUnique({
    where: { kode: kode.toUpperCase() },
    include: {
      jemaat: { select: { namaLengkap: true } },
      ibadah: { select: { nama: true, requiresCheckout: true } },
    },
  });
  if (item) await assertCanScanIbadah(req, item.ibadahId, item.ibadah.nama);
  if (!item) throw NotFound('Kode reservasi tidak ditemukan');
  if (!item.ibadah.requiresCheckout) {
    throw BadRequest('Ibadah ini tidak require checkout — skip aja.');
  }
  if (item.status === 'CANCEL') throw BadRequest('Reservasi sudah dibatalkan');
  if (item.status !== 'JOIN') {
    throw BadRequest('Jemaat belum check-in — tidak bisa checkout.');
  }
  if (item.checkedOutAt) {
    return res.json({
      success: true,
      data: item,
      message: `Sudah checkout sebelumnya (${item.checkedOutAt.toISOString()})`,
    });
  }

  const updated = await prisma.reservasi.update({
    where: { id: item.id },
    data: {
      checkedOutAt: new Date(),
      checkedOutBy: req.user?.sub,
    },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: updated.id,
    resourceLabel: `Checkout: ${item.jemaat.namaLengkap} ← ${item.ibadah.nama}`,
    metadata: { method: 'admin-scanner-checkout' },
    before: item,
    after: updated,
  });
  res.json({ success: true, data: updated, message: 'Checkout berhasil' });
});

// ===== Pickup Anak by Kode Jemput (Modul 27) =====
//
// Admin scan/input 6-digit pickup code + (opsional) scan QR jemaat parent
// yang jemput. Backend validate + set pickedUpAt.
//
// Guard chain:
//   - pickupCode ditemukan di occurrence hari ini (scope: latest 24h supaya
//     kode kemarin gak reused hari ini)
//   - Reservasi belum di-pickup (pickedUpAt IS NULL)
//   - Reservasi status JOIN (sudah check-in)
//   - Ibadah must isKidsIbadah=true
reservasiRouter.post('/pickup', requireAnyScanner, async (req, res) => {
  const { pickupCode, kodeReservasi, pickedUpByJemaatId } = pickupByKodeSchema.parse(req.body);

  // Lookup by pickupCode. Kalau kodeReservasi dikirim, extra validation
  // untuk pastikan match anak yg benar (defensive against typo).
  const now = new Date();
  const yesterdayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const candidates = await prisma.reservasi.findMany({
    where: {
      pickupCode,
      status: 'JOIN',
      pickedUpAt: null,
      joinedAt: { gte: yesterdayStart },
      ibadah: { isKidsIbadah: true },
    },
    include: {
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
      ibadah: { select: { nama: true } },
    },
    orderBy: { joinedAt: 'desc' },
  });

  if (candidates.length === 0) {
    throw NotFound(
      'Kode jemput tidak ditemukan atau sudah kadaluarsa. Cek kode di app parent.',
    );
  }

  // Kalau kodeReservasi dikirim, filter match — safety guard.
  let target = candidates[0]!;
  if (kodeReservasi) {
    const match = candidates.find((c) => c.kode === kodeReservasi.toUpperCase());
    if (!match) {
      throw BadRequest(
        'Kode reservasi anak tidak match dgn kode jemput. Cek ulang kode QR anak.',
      );
    }
    target = match;
  } else if (candidates.length > 1) {
    // 6-digit random punya risk kecil collision cross-ibadah dalam 24h.
    // Kalau ambiguous, minta admin kirim kodeReservasi juga.
    throw BadRequest(
      `Multiple match untuk kode ${pickupCode}. Scan QR anak juga untuk disambiguate.`,
    );
  }

  await assertCanScanIbadah(req, target.ibadahId, target.ibadah.nama);

  // Validate pickedUpByJemaatId exist kalau dikirim.
  if (pickedUpByJemaatId) {
    const parent = await prisma.jemaat.findUnique({
      where: { id: pickedUpByJemaatId },
      select: { id: true },
    });
    if (!parent) throw BadRequest('Jemaat parent tidak ditemukan');
  }

  const updated = await prisma.reservasi.update({
    where: { id: target.id },
    data: {
      pickedUpAt: new Date(),
      pickedUpByJemaatId: pickedUpByJemaatId ?? null,
    },
  });

  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: updated.id,
    resourceLabel: `Pickup anak: ${target.jemaat.namaLengkap} ← ${target.ibadah.nama} (kode ${pickupCode})`,
    metadata: { pickupCode, method: 'admin-pickup', pickedUpByJemaatId },
    before: target,
    after: updated,
  });

  void notifyKidsPickup(target.jemaat.id, target.jemaat.namaLengkap, target.ibadah.nama, updated.id);

  res.json({
    success: true,
    data: {
      reservasi: updated,
      anak: target.jemaat,
      ibadahNama: target.ibadah.nama,
    },
    message: `Anak ${target.jemaat.namaLengkap} berhasil di-pickup`,
  });
});

// ===== Award Point (Modul 28 — Point earn saat kids ibadah check-in) =====
//
// Body: { reservasiId, amount, note? }
// Award point ke jemaat berdasarkan reservasi kids ibadah. Cuma valid kalau:
//   - Reservasi.status = JOIN (sudah check-in)
//   - Ibadah.isKidsIbadah = true
//   - Belum pernah di-award point untuk reservasi ini (idempotent guard via
//     source=KEHADIRAN_KIDS + referenceId=reservasiId)
reservasiRouter.post('/award-point', requireCkidsPoint, async (req, res) => {
  const { reservasiId, amount, note } = awardPointSchema.parse(req.body);
  const adminId = req.user?.jemaatId;
  if (!adminId) throw BadRequest('Admin tidak punya jemaatId');

  const reservasi = await prisma.reservasi.findUnique({
    where: { id: reservasiId },
    include: {
      jemaat: { select: { id: true, namaLengkap: true, cabangId: true } },
      ibadah: { select: { nama: true, isKidsIbadah: true, cabangId: true } },
    },
  });
  if (!reservasi) throw NotFound('Reservasi tidak ditemukan');
  if (reservasi.status !== 'JOIN') throw BadRequest('Jemaat belum check-in');
  if (!reservasi.ibadah.isKidsIbadah) {
    throw BadRequest('Point cuma untuk ibadah anak (isKidsIbadah=true)');
  }

  // Idempotency guard
  const existing = await prisma.pointTransaction.findFirst({
    where: {
      source: 'KEHADIRAN_KIDS',
      referenceId: reservasiId,
    },
  });
  if (existing) {
    throw BadRequest(`Point sudah pernah di-award (${existing.amount} pts, ${existing.createdAt.toISOString()})`);
  }

  const cabangId = reservasi.ibadah.cabangId;

  const result = await prisma.$transaction(async (tx) => {
    // Kunci per reservasi — kunci yang sama dengan point otomatis saat check-in
    // (awardKidsCheckinPoint), supaya tombol "Beri poin" yang ditekan dobel / berbarengan
    // dengan point otomatis tidak memberi point dua kali (2026-12).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kids-point:${reservasiId}`}))`;
    const dup = await tx.pointTransaction.findFirst({
      where: { source: 'KEHADIRAN_KIDS', referenceId: reservasiId },
      select: { amount: true },
    });
    if (dup) throw BadRequest(`Point kehadiran untuk anak ini sudah diberikan (${dup.amount} pts).`);
    const balance = await tx.jemaatPointBalance.upsert({
      where: { jemaatId_cabangId: { jemaatId: reservasi.jemaatId, cabangId } },
      create: { jemaatId: reservasi.jemaatId, cabangId, balance: amount },
      update: { balance: { increment: amount } },
    });
    const txRow = await tx.pointTransaction.create({
      data: {
        jemaatId: reservasi.jemaatId,
        cabangId,
        type: 'EARN',
        amount,
        source: 'KEHADIRAN_KIDS',
        referenceId: reservasiId,
        note: note ?? `Kehadiran ${reservasi.ibadah.nama}`,
        createdById: adminId,
      },
    });
    return { balance, txRow };
  });

  audit(req, {
    action: 'CREATE',
    resource: 'point_transaction',
    resourceId: result.txRow.id,
    resourceLabel: `+${amount} pts untuk ${reservasi.jemaat.namaLengkap} (${reservasi.ibadah.nama})`,
    metadata: { reservasiId, amount, newBalance: result.balance.balance },
  });

  void notifyPointEarned(
    reservasi.jemaat.id,
    reservasi.jemaat.namaLengkap,
    amount,
    result.balance.balance,
    reservasi.ibadah.nama,
  );

  res.status(201).json({
    success: true,
    data: {
      transaction: result.txRow,
      newBalance: result.balance.balance,
    },
    message: `+${amount} point untuk ${reservasi.jemaat.namaLengkap}. Balance: ${result.balance.balance}`,
  });
});

// ===== Daftar kehadiran hari ini per cabang (Modul 28-R) =====
//
// Untuk halaman /hadir di ckids — admin monitor siapa saja yg sudah check-in
// hari ini di cabang tsb, plus status checkout/pickup.
reservasiRouter.get('/today', requireAnyScanner, async (req, res) => {
  const cabangId = typeof req.query.cabangId === 'string' ? req.query.cabangId : '';
  if (!cabangId) throw BadRequest('cabangId required');
  // ?kids=1 → hanya ibadah anak (halaman Daftar Hadir CKids).
  const kidsOnly = req.query.kids === '1' || req.query.kids === 'true';

  // "Hari ini" menurut zona waktu cabang (bukan jam server UTC).
  const cabang = await prisma.cabangGereja.findUnique({ where: { id: cabangId }, select: { timezone: true } });
  const today = todayInTz(cabang?.timezone || DEFAULT_TZ);

  const items = await prisma.reservasi.findMany({
    where: {
      status: 'JOIN',
      tanggalIbadah: today,
      ibadah: { cabangId, ...(kidsOnly ? { isKidsIbadah: true } : {}) },
      // Daftar Hadir CKids: pelayan CKids (dicatat otomatis, 2026-12) bukan anak.
      ...(kidsOnly ? { OR: [{ checkinMethod: null }, { checkinMethod: { not: 'PELAYAN' } }] } : {}),
    },
    include: {
      jemaat: {
        select: {
          id: true,
          namaLengkap: true,
          fotoUrl: true,
          tanggalLahir: true,
          noHp: true,
          kode: true,
        },
      },
      ibadah: {
        select: {
          id: true,
          nama: true,
          jamMulai: true,
          isKidsIbadah: true,
          requiresCheckout: true,
        },
      },
    },
    orderBy: { joinedAt: 'desc' },
    take: 500, // safety cap
  });

  res.json({ success: true, data: items });
});

// ===== Active reservasi jemaat hari ini (Modul 28-P) =====
//
// Untuk auto-detect ibadah mana yang jemaat sudah check-in hari ini,
// supaya admin checkout / pickup gak perlu pilih ibadah manual.
//
// Query params:
//   - jemaatId (required)
//   - mode: 'checkout' | 'pickup' (filter capability)
//     - checkout: reservasi status=JOIN + ibadah.requiresCheckout + belum checkedOut
//     - pickup:   reservasi status=JOIN + ibadah.isKidsIbadah + belum pickedUp
//     - none:     semua reservasi status=JOIN hari ini
reservasiRouter.get('/active-today', requireAnyScanner, async (req, res) => {
  const jemaatId = typeof req.query.jemaatId === 'string' ? req.query.jemaatId : '';
  const mode = typeof req.query.mode === 'string' ? req.query.mode : '';
  if (!jemaatId) throw BadRequest('jemaatId required');

  // `tanggal` (YYYY-MM-DD, tanggal lokal meja CKids) — tanggalIbadah disimpan
  // sebagai tengah malam UTC tanggal lokal; tanpa param pakai jam server (lama).
  const tanggalQ = typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal) ? req.query.tanggal : null;
  const today = tanggalQ ? new Date(`${tanggalQ}T00:00:00.000Z`) : new Date();
  if (!tanggalQ) today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);

  const where: any = {
    jemaatId,
    tanggalIbadah: { gte: today, lt: tomorrow },
    status: 'JOIN',
  };
  if (mode === 'checkout') {
    where.checkedOutAt = null;
    where.ibadah = { requiresCheckout: true };
  } else if (mode === 'pickup') {
    where.pickedUpAt = null;
    where.ibadah = { isKidsIbadah: true };
  }
  // Pelayan yang dicatat hadir otomatis (2026-12) tidak perlu checkout / dijemput.
  if (mode === 'checkout' || mode === 'pickup') where.AND = [{ OR: [{ checkinMethod: null }, { checkinMethod: { not: 'PELAYAN' } }] }];

  const items = await prisma.reservasi.findMany({
    where,
    include: {
      ibadah: {
        select: {
          id: true,
          nama: true,
          jamMulai: true,
          isKidsIbadah: true,
          requiresCheckout: true,
        },
      },
    },
    orderBy: { joinedAt: 'desc' },
  });
  // Poin kehadiran anak sudah diberikan? (meja CKids menampilkan tombol "Beri poin" bila belum)
  const awarded = await pointAwardedIds(items.filter((r) => r.ibadah.isKidsIbadah).map((r) => r.id));

  res.json({ success: true, data: items.map((r) => ({ ...r, pointAwarded: awarded.has(r.id) })) });
});

/** Reservasi yang sudah mendapat poin kehadiran anak (KEHADIRAN_KIDS). */
async function pointAwardedIds(reservasiIds: string[]): Promise<Set<string>> {
  if (!reservasiIds.length) return new Set();
  const rows = await prisma.pointTransaction.findMany({
    where: { source: 'KEHADIRAN_KIDS', referenceId: { in: reservasiIds } },
    select: { referenceId: true },
  });
  return new Set(rows.map((r) => r.referenceId).filter((x): x is string => !!x));
}

/** Cara check-in ibadah anak yang memberi point (konfigurasi per ibadah, 2026-12). */
export type KidsPointVia = 'SCAN' | 'SELF' | 'PORTAL';

/** Ibadah memberi point otomatis untuk cara check-in ini? Return jumlah point (0 = tidak). */
export function kidsIbadahPoint(
  ib: { isKidsIbadah: boolean; kidsPoint: number | null; kidsPointScan: boolean; kidsPointSelf: boolean; kidsPointPortal: boolean },
  via: KidsPointVia,
): number {
  if (!ib.isKidsIbadah || !ib.kidsPoint || ib.kidsPoint <= 0) return 0;
  const on = via === 'SCAN' ? ib.kidsPointScan : via === 'SELF' ? ib.kidsPointSelf : ib.kidsPointPortal;
  return on ? ib.kidsPoint : 0;
}

const KIDS_POINT_IB_SELECT = {
  nama: true,
  cabangId: true,
  isKidsIbadah: true,
  kidsPoint: true,
  kidsPointScan: true,
  kidsPointSelf: true,
  kidsPointPortal: true,
} as const;

/**
 * Beri poin kehadiran anak sekali per reservasi (idempoten, aman dari scan ganda),
 * sesuai konfigurasi point ibadah untuk cara check-in `via`.
 * Return null bila tidak diberi (konfigurasi mati / sudah pernah / tanpa data jemaat pencatat).
 */
export async function awardKidsCheckinPoint(
  reservasiId: string,
  byJemaatId: string | null | undefined,
  via: KidsPointVia,
): Promise<{ amount: number; newBalance: number } | null> {
  if (!byJemaatId) return null;
  const r = await prisma.reservasi.findUnique({
    where: { id: reservasiId },
    select: { status: true, jemaatId: true, jemaat: { select: { namaLengkap: true } }, ibadah: { select: KIDS_POINT_IB_SELECT } },
  });
  if (!r || r.status !== 'JOIN' || !r.ibadah.isKidsIbadah) return null;
  const amount = kidsIbadahPoint(r.ibadah, via);
  if (amount <= 0) return null;
  const res = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kids-point:${reservasiId}`}))`;
    const done = await tx.pointTransaction.findFirst({ where: { source: 'KEHADIRAN_KIDS', referenceId: reservasiId }, select: { id: true } });
    if (done) return null;
    const balance = await tx.jemaatPointBalance.upsert({
      where: { jemaatId_cabangId: { jemaatId: r.jemaatId, cabangId: r.ibadah.cabangId } },
      create: { jemaatId: r.jemaatId, cabangId: r.ibadah.cabangId, balance: amount },
      update: { balance: { increment: amount } },
    });
    await tx.pointTransaction.create({
      data: {
        jemaatId: r.jemaatId,
        cabangId: r.ibadah.cabangId,
        type: 'EARN',
        amount,
        source: 'KEHADIRAN_KIDS',
        referenceId: reservasiId,
        note: `Kehadiran ${r.ibadah.nama} (otomatis saat check-in${via === 'SELF' ? ' mandiri' : via === 'PORTAL' ? ' — ditandai admin' : ''})`,
        createdById: byJemaatId,
      },
    });
    return { amount, newBalance: balance.balance };
  });
  if (res) void notifyPointEarned(r.jemaatId, r.jemaat.namaLengkap, res.amount, res.newBalance, r.ibadah.nama).catch(() => {});
  return res;
}

// ===== Reservasi ibadah anak milik 1 jemaat di tanggal tertentu =====
// GET /admin/reservasi/kids-reserved?jemaatId=&tanggal=YYYY-MM-DD
// Dipakai meja CKids: anak yang sudah reservasi langsung terpilih ibadahnya
// (tidak perlu pilih ibadah lagi). Mengembalikan RESERVE & JOIN (JOIN supaya
// meja tahu anak sudah check-in).
reservasiRouter.get('/kids-reserved', requireAnyScanner, async (req, res) => {
  const jemaatId = typeof req.query.jemaatId === 'string' ? req.query.jemaatId : '';
  const tanggal = typeof req.query.tanggal === 'string' ? req.query.tanggal : '';
  if (!/^[0-9a-f-]{36}$/i.test(jemaatId)) throw BadRequest('jemaatId required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) throw BadRequest('tanggal (YYYY-MM-DD) required');
  const items = await prisma.reservasi.findMany({
    where: {
      jemaatId,
      tanggalIbadah: new Date(`${tanggal}T00:00:00.000Z`),
      status: { in: ['RESERVE', 'JOIN'] },
      ibadah: { isKidsIbadah: true },
    },
    orderBy: { ibadah: { jamMulai: 'asc' } },
    select: {
      id: true,
      kode: true,
      status: true,
      tanggalIbadah: true,
      ibadah: { select: { id: true, nama: true, jamMulai: true, isKidsIbadah: true, requiresCheckout: true, cabangId: true } },
    },
  });
  res.json({ success: true, data: items });
});

// ===== Walk-in check-in / checkout / pickup (Modul 28-K) =====
//
// Universal endpoint — jemaat identified by jemaatId (from scan QR profile
// atau search by nama), ibadah context dari admin selector.
//
// Backend do upsert Reservasi based on action:
//   - checkin: create Reservasi kalau belum ada, atau flip RESERVE→JOIN kalau
//     sudah reserved. Auto-generate kode reservasi + pickup code (kids).
//   - checkout: cari Reservasi existing → set checkedOutAt.
//   - pickup: cari kids Reservasi → set pickedUpAt (skip validate pickup code
//     karena admin verify secara fisik lewat scan QR anak).
reservasiRouter.post('/walk-in', requireAnyScanner, async (req, res) => {
  const parsed = walkInReservasiSchema.parse(req.body);
  const { ibadahId, tanggalIbadah, action } = parsed;
  const adminId = req.user?.sub;

  // Resolve jemaat via jemaatId (UUID) atau kode (8-char QR scan).
  // Schema refine sudah guarantee exactly one is present.
  const jemaatRow = parsed.jemaatId
    ? await prisma.jemaat.findUnique({
        where: { id: parsed.jemaatId },
        select: { id: true, namaLengkap: true, isActive: true, kode: true, fotoUrl: true, tanggalLahir: true },
      })
    : await prisma.jemaat.findUnique({
        where: { kode: (parsed.kode as string).toUpperCase() },
        select: { id: true, namaLengkap: true, isActive: true, kode: true, fotoUrl: true, tanggalLahir: true },
      });
  if (!jemaatRow) {
    throw NotFound(
      parsed.kode
        ? `Jemaat dgn kode ${parsed.kode.toUpperCase()} tidak ditemukan`
        : 'Jemaat tidak ditemukan',
    );
  }
  const { tanggalLahir, ...jemaat } = jemaatRow;
  // Tamu? → layar hasil scan petugas menampilkan badge Tamu + kategori + pengundang.
  const tamu = await scanTamuInfo(jemaat.id);

  if (!jemaat.isActive) throw BadRequest('Jemaat tidak aktif');
  const jemaatId = jemaat.id;

  const ibadah = await prisma.ibadah.findUnique({
    where: { id: ibadahId },
    select: {
      id: true,
      nama: true,
      isActive: true,
      isKidsIbadah: true,
      requiresCheckout: true,
    },
  });
  if (!ibadah || !ibadah.isActive) throw BadRequest('Ibadah tidak valid / tidak aktif');
  await assertCanScanIbadah(req, ibadah.id, ibadah.nama);

  // Tanggal = tanggal SERVER di zona cabang (bukan jam HP petugas). Admin
  // Kehadiran/Fulltimer (Portal) boleh memakai tanggal yang dikirim (koreksi).
  const isAdmin = (await scanAccess(req)).admin;
  const win = await ibadahScanWindow(ibadah.id);
  const tanggal = isAdmin || !win ? new Date(tanggalIbadah) : win.tanggal;
  const now = new Date();
  // Lewat 30 menit setelah mulai → tetap dicatat petugas sebagai walk-in (terlambat).
  const late = !isAdmin && win?.phase === 'LATE';
  if (action === 'checkin') {
    // Petugas: dibuka 30 menit sebelum ibadah s.d. akhir hari ibadah.
    if (!isAdmin) assertWalkInOpen(win, false);
    // Ibadah anak: tolak bila usia (tanggal lahir terisi) di atas batas.
    if (ibadah.isKidsIbadah) {
      const age = ageYears(tanggalLahir, now, win?.tz);
      if (age !== null && age > KIDS_MAX_AGE) {
        throw BadRequest(`${jemaat.namaLengkap} berusia ${age} tahun — ibadah anak hanya untuk usia ${KIDS_MAX_AGE} tahun ke bawah.`);
      }
    }
  }

  // Lookup existing reservasi untuk (jemaat, ibadah, tanggal).
  const existing = await prisma.reservasi.findUnique({
    where: {
      jemaatId_ibadahId_tanggalIbadah: {
        jemaatId,
        ibadahId,
        tanggalIbadah: tanggal,
      },
    },
  });

  // ═══════════ CHECK-IN ═══════════
  if (action === 'checkin') {
    if (existing) {
      // Reservasi dibatalkan jemaat (bisa dari app) tapi ternyata datang →
      // tetap check-in (diproses sama seperti RESERVE di bawah).
      if (existing.status === 'JOIN') {
        // Anak yang sudah self check-in lewat app (orang tua / wali) tetap bisa
        // diberi poin di meja CKids → kirim kode jemput + status poin.
        // Anak yang self check-in lewat app datang ke meja → poin otomatis (sekali).
        const autoPoint = ibadah.isKidsIbadah ? await awardKidsCheckinPoint(existing.id, req.user?.jemaatId, 'SCAN').catch(() => null) : null;
        const pointAwarded = ibadah.isKidsIbadah ? (await pointAwardedIds([existing.id])).has(existing.id) : false;
        return res.json({
          success: true,
          data: {
            tamu,
            reservasi: existing,
            jemaat,
            ibadahNama: ibadah.nama,
            ...(ibadah.isKidsIbadah ? { pickupCode: existing.pickupCode, pointAwarded, isKidsIbadah: true, autoPoint } : {}),
          },
          meta: { alreadyDone: true, walkIn: false },
          message: `Sudah check-in sebelumnya (${existing.joinedAt?.toISOString()})`,
        });
      }
      // Status = RESERVE / CANCEL → flip ke JOIN
      let pickupCode: string | null = null;
      if (ibadah.isKidsIbadah) {
        pickupCode = await generateUniquePickupCode(ibadahId, tanggal);
      }
      const updated = await prisma.reservasi.update({
        where: { id: existing.id },
        data: {
          status: 'JOIN',
          joinedAt: now,
          cancelledAt: null,
          cancelReason: null,
          checkedInBy: adminId,
          // Sudah reservasi tapi terlambat → LATE (bukan WALK_IN = tamu/tanpa reservasi).
          checkinMethod: late ? 'LATE' : parsed.via === 'search' ? 'MANUAL' : 'SCAN',
          pickupCode,
        },
      });
      audit(req, {
        action: 'UPDATE',
        resource: 'reservasi',
        resourceId: updated.id,
        resourceLabel: `Walk-in check-in: ${jemaat.namaLengkap} → ${ibadah.nama}`,
        metadata: { method: 'walk-in', flip: 'RESERVE→JOIN', pickupCode },
        before: existing,
        after: updated,
      });
      // Notif in-app ke parent kalau kids ibadah
      if (ibadah.isKidsIbadah && pickupCode) {
        void notifyKidsCheckin(jemaat.id, jemaat.namaLengkap, ibadah.nama, pickupCode, updated.id);
      }
      const autoPoint = ibadah.isKidsIbadah ? await awardKidsCheckinPoint(updated.id, req.user?.jemaatId, 'SCAN').catch(() => null) : null;
      return res.json({
        success: true,
        data: {
          tamu,
          reservasi: updated,
          jemaat,
          ibadahNama: ibadah.nama,
          pickupCode,
          ...(ibadah.isKidsIbadah ? { isKidsIbadah: true, autoPoint, pointAwarded: !!autoPoint } : {}),
        },
        // Sudah reservasi sebelumnya → bukan walk-in (kecuali datang terlambat).
        meta: { alreadyDone: false, walkIn: late, late },
        message: pickupCode
          ? `Check-in berhasil. Kode jemput: ${pickupCode}`
          : 'Check-in berhasil',
      });
    }
    // No existing — create baru dgn status JOIN
    const kode = await generateUniqueKode(async (k) => {
      const r = await prisma.reservasi.findUnique({ where: { kode: k } });
      return !!r;
    });
    let pickupCode: string | null = null;
    if (ibadah.isKidsIbadah) {
      pickupCode = await generateUniquePickupCode(ibadahId, tanggal);
    }
    const created = await prisma.reservasi.create({
      data: {
        jemaatId,
        ibadahId,
        tanggalIbadah: tanggal,
        status: 'JOIN',
        kode,
        joinedAt: now,
        checkedInBy: adminId,
        checkinMethod: parsed.via === 'search' ? 'MANUAL' : 'SCAN',
        pickupCode,
      },
    });
    audit(req, {
      action: 'CREATE',
      resource: 'reservasi',
      resourceId: created.id,
      resourceLabel: `Walk-in check-in: ${jemaat.namaLengkap} → ${ibadah.nama}`,
      metadata: { method: 'walk-in-create', pickupCode },
      after: created,
    });
    if (ibadah.isKidsIbadah && pickupCode) {
      void notifyKidsCheckin(jemaat.id, jemaat.namaLengkap, ibadah.nama, pickupCode, created.id);
    }
    const autoPoint = ibadah.isKidsIbadah ? await awardKidsCheckinPoint(created.id, req.user?.jemaatId, 'SCAN').catch(() => null) : null;
    return res.status(201).json({
      success: true,
      data: {
        tamu,
        reservasi: created,
        jemaat,
        ibadahNama: ibadah.nama,
        pickupCode,
        ...(ibadah.isKidsIbadah ? { isKidsIbadah: true, autoPoint, pointAwarded: !!autoPoint } : {}),
      },
      // Tanpa reservasi sebelumnya → walk-in.
      meta: { alreadyDone: false, walkIn: true },
      message: pickupCode
        ? `Check-in berhasil. Kode jemput: ${pickupCode}`
        : 'Check-in berhasil',
    });
  }

  // ═══════════ CHECKOUT ═══════════
  if (action === 'checkout') {
    if (!existing) throw NotFound('Jemaat belum check-in di ibadah ini');
    if (existing.status !== 'JOIN') throw BadRequest('Jemaat belum check-in');
    if (!ibadah.requiresCheckout) {
      throw BadRequest('Ibadah ini tidak require checkout');
    }
    if (existing.checkedOutAt) {
      // Bentuk data sama dengan respons sukses (app scanner membaca data.jemaat).
      return res.json({
        success: true,
        data: { tamu, reservasi: existing, jemaat, ibadahNama: ibadah.nama },
        meta: { alreadyDone: true },
        message: `Sudah checkout sebelumnya (${existing.checkedOutAt.toISOString()})`,
      });
    }
    const updated = await prisma.reservasi.update({
      where: { id: existing.id },
      data: { checkedOutAt: now, checkedOutBy: adminId },
    });
    audit(req, {
      action: 'UPDATE',
      resource: 'reservasi',
      resourceId: updated.id,
      resourceLabel: `Walk-in checkout: ${jemaat.namaLengkap} ← ${ibadah.nama}`,
      metadata: { method: 'walk-in' },
      before: existing,
      after: updated,
    });
    return res.json({
      success: true,
      data: { tamu, reservasi: updated, jemaat, ibadahNama: ibadah.nama },
      meta: { alreadyDone: false },
      message: 'Checkout berhasil',
    });
  }

  // ═══════════ PICKUP ═══════════
  if (action === 'pickup') {
    if (!existing) throw NotFound('Jemaat belum check-in — tidak bisa pickup');
    if (!ibadah.isKidsIbadah) throw BadRequest('Ibadah ini bukan ibadah anak');
    if (existing.status !== 'JOIN') throw BadRequest('Jemaat belum check-in');
    if (existing.pickedUpAt) {
      return res.json({
        success: true,
        data: { tamu, reservasi: existing, jemaat, ibadahNama: ibadah.nama },
        meta: { alreadyDone: true },
        message: `Sudah di-pickup sebelumnya (${existing.pickedUpAt.toISOString()})`,
      });
    }
    const updated = await prisma.reservasi.update({
      where: { id: existing.id },
      data: { pickedUpAt: now },
    });
    audit(req, {
      action: 'UPDATE',
      resource: 'reservasi',
      resourceId: updated.id,
      resourceLabel: `Walk-in pickup: ${jemaat.namaLengkap} ← ${ibadah.nama}`,
      metadata: { method: 'walk-in-pickup' },
      before: existing,
      after: updated,
    });
    void notifyKidsPickup(jemaat.id, jemaat.namaLengkap, ibadah.nama, updated.id);
    return res.json({
      success: true,
      data: { tamu, reservasi: updated, jemaat, ibadahNama: ibadah.nama },
      meta: { alreadyDone: false },
      message: `Anak ${jemaat.namaLengkap} berhasil di-pickup`,
    });
  }

  throw BadRequest(`Unknown action: ${action}`);
});

// ============================================================
//  Notification helpers (Modul 30 — parent bell icon feed)
// ============================================================

/**
 * Kirim notif in-app ke semua guardian anak saat check-in kids ibadah.
 * Include pickup code di body + metadata untuk mobile display prominently.
 */
/**
 * Penerima notifikasi CKids: wali anak; tamu anak (tanpa wali di data) → jemaat
 * yang mengundang / mereservasikannya (wali sementara, 2026-11).
 */
async function kidsNotifyTargets(anakId: string, reservasiId: string): Promise<string[]> {
  const guardians = await resolveGuardianJemaatIds(anakId);
  if (guardians.length) return guardians;
  const r = await prisma.reservasi.findUnique({ where: { id: reservasiId }, select: { invitedByJemaatId: true } });
  if (r?.invitedByJemaatId) return [r.invitedByJemaatId];
  const inv = await prisma.jemaatTamu.findMany({ where: { tamuId: anakId }, select: { inviterId: true }, take: 3 });
  return inv.map((x) => x.inviterId);
}

export async function notifyKidsCheckin(
  anakId: string,
  anakNama: string,
  ibadahNama: string,
  pickupCode: string,
  reservasiId: string,
): Promise<void> {
  const guardians = await kidsNotifyTargets(anakId, reservasiId);
  if (guardians.length === 0) return;
  await createNotificationBatch(guardians, {
    type: 'CKIDS_CHECKIN',
    title: `${anakNama} sudah check-in`,
    body: `Ibadah: ${ibadahNama}. Kode jemput: ${pickupCode}. Tunjukkan kode ini ke admin saat menjemput.`,
    actionUrl: '/my-reservasi',
    metadata: { anakId, reservasiId, pickupCode, ibadahNama },
  });
  // Self check-in lewat app (orang tua / wali): sesuai konfigurasi point ibadah —
  // langsung diberi point, atau diminta mengambil point di CKids stall (2026-12).
  const r = await prisma.reservasi.findUnique({
    where: { id: reservasiId },
    select: { checkinMethod: true, checkedInBy: true, ibadah: { select: KIDS_POINT_IB_SELECT } },
  });
  if (r?.checkinMethod !== 'SELF' || (await pointAwardedIds([reservasiId])).has(reservasiId)) return;
  if (kidsIbadahPoint(r.ibadah, 'SELF') > 0) {
    const by = r.checkedInBy
      ? (await prisma.user.findUnique({ where: { id: r.checkedInBy }, select: { jemaatId: true } }))?.jemaatId
      : guardians[0];
    await awardKidsCheckinPoint(reservasiId, by ?? guardians[0], 'SELF').catch(() => null);
    return;
  }
  if (kidsIbadahPoint(r.ibadah, 'SCAN') > 0) {
    await createNotificationBatch(guardians, {
      type: 'CKIDS_CHECKIN',
      title: `Ambil point ${anakNama} di CKids stall`,
      body: `Untuk mendapatkan point setelah self check-in ${anakNama} di ${ibadahNama}, silakan mendatangi CKids stall.`,
      actionUrl: '/my-reservasi',
      metadata: { anakId, reservasiId, ibadahNama, kind: 'POINT_AT_STALL' },
    });
  }
}

/**
 * Kirim notif in-app ke semua guardian anak saat anak dijemput.
 * Confirmation + safety net kalau kode bocor / pickup tidak-authorized.
 */
async function notifyKidsPickup(
  anakId: string,
  anakNama: string,
  ibadahNama: string,
  reservasiId: string,
): Promise<void> {
  const guardians = await kidsNotifyTargets(anakId, reservasiId);
  if (guardians.length === 0) return;
  // Jam jemput di zona waktu cabang ibadah (bukan zona server).
  const tzRow = await prisma.reservasi.findUnique({
    where: { id: reservasiId },
    select: { ibadah: { select: { cabang: { select: { timezone: true, nama: true, kota: true } } } } },
  });
  const jam = instantInTzLabel(new Date(), tzRow?.ibadah.cabang.timezone, false, tzRow?.ibadah.cabang);
  await createNotificationBatch(guardians, {
    type: 'CKIDS_PICKUP',
    title: `${anakNama} sudah dijemput`,
    body: `Ibadah: ${ibadahNama}. Dijemput jam ${jam}. Kalau bukan Anda yang menjemput, segera hubungi admin ibadah.`,
    actionUrl: '/my-reservasi',
    metadata: { anakId, reservasiId, ibadahNama, pickedUpAt: new Date().toISOString() },
  });
}

/**
 * Kirim notif ke guardian saat anak earn point (kehadiran kids ibadah auto).
 */
async function notifyPointEarned(
  anakId: string,
  anakNama: string,
  amount: number,
  newBalance: number,
  ibadahNama: string,
): Promise<void> {
  const guardians = await resolveGuardianJemaatIds(anakId);
  if (guardians.length === 0) return;
  await createNotificationBatch(guardians, {
    type: 'POINT_EARNED',
    title: `${anakNama} +${amount} point`,
    body: `Dari kehadiran ${ibadahNama}. Saldo sekarang: ${newBalance} point.`,
    actionUrl: '/ckids',
    metadata: { anakId, amount, newBalance, source: 'KEHADIRAN_KIDS' },
  });
}

/**
 * Helper: generate 6-digit pickup code unique dalam (ibadah, tanggal) occurrence.
 * Retry sampai 5x kalau collision.
 */
export async function generateUniquePickupCode(
  ibadahId: string,
  tanggalIbadah: Date,
): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = String(Math.floor(100000 + Math.random() * 900000));
    const existing = await prisma.reservasi.findFirst({
      where: { ibadahId, tanggalIbadah, pickupCode: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  throw BadRequest('Gagal generate pickup code — occurrence penuh, retry');
}

// ===== Delete =====

/**
 * DELETE /:id — reservasi AKTIF (Terdaftar / Hadir) tidak dihapus permanen: diubah menjadi
 * "Dibatalkan Admin" (tetap di Riwayat & laporan) dan pemilik diberi tahu (2026-12).
 * Reservasi yang sudah dibatalkan → dihapus permanen (bersih-bersih).
 */
reservasiRouter.delete('/:id', kDelete, async (req, res) => {
  const before = await prisma.reservasi.findUnique({
    where: { id: req.params.id },
    include: { jemaat: { select: { namaLengkap: true } }, ibadah: { select: { id: true, nama: true } } },
  });
  if (!before) throw NotFound('Reservasi tidak ditemukan');
  if (before.status !== 'CANCEL') {
    const updated = await prisma.reservasi.update({
      where: { id: before.id },
      data: { status: 'CANCEL', cancelledAt: new Date(), cancelReason: 'ADMIN' },
    });
    audit(req, {
      action: 'UPDATE',
      resource: 'reservasi',
      resourceId: before.id,
      resourceLabel: `Dibatalkan admin: ${before.jemaat.namaLengkap} @ ${before.ibadah.nama}`,
      before,
      after: updated,
      metadata: { kind: 'admin-cancel-via-delete' },
    });
    void notifyReservasiCancelledAdmin(before.jemaatId, before.ibadah, before.tanggalIbadah);
    return res.status(204).end();
  }
  await prisma.reservasi.delete({ where: { id: req.params.id } });
  audit(req, {
    action: 'DELETE',
    resource: 'reservasi',
    resourceId: before.id,
    resourceLabel: `${before.jemaat.namaLengkap} @ ${before.ibadah.nama}`,
    before,
  });
  res.status(204).end();
});

// ===== Walk-in TAMU ibadah (Tamu tahap 1) =====
//
// POST /admin/reservasi/walk-in-guest { ibadahId, tanggalIbadah, nama, noHp }
// Petugas mencatat orang yang datang tanpa akun. No HP milik anggota →
// anggota itu yang di-check-in. Selain itu dibuat/dipakai record tamu.
// Ibadah anak (CKids) tidak menerima tamu walk-in.
const walkInGuestIbadahSchema = tamuInputSchema.extend({
  ibadahId: z.string().uuid(),
  tanggalIbadah: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD'),
});

reservasiRouter.post('/walk-in-guest', requireAnyScanner, async (req, res) => {
  const input = walkInGuestIbadahSchema.parse(req.body ?? {});
  const ibadah = await prisma.ibadah.findUnique({
    where: { id: input.ibadahId },
    select: { id: true, nama: true, isActive: true, isKidsIbadah: true, cabangId: true },
  });
  if (!ibadah || !ibadah.isActive) throw BadRequest('Ibadah tidak valid / tidak aktif');
  if (ibadah.isKidsIbadah) throw BadRequest('Ibadah anak tidak menerima tamu walk-in — gunakan meja CKids.');
  await assertCanScanIbadah(req, ibadah.id, ibadah.nama);
  // Tanggal server (zona cabang) + jendela check-in, kecuali admin Kehadiran.
  const isAdmin = (await scanAccess(req)).admin;
  const win = await ibadahScanWindow(ibadah.id);
  if (!isAdmin) assertWalkInOpen(win, false);

  const { tamu, created, member } = await resolveTamu(input, ibadah.cabangId);
  const tanggal = isAdmin || !win ? new Date(`${input.tanggalIbadah}T00:00:00.000Z`) : win.tanggal;
  const now = new Date();
  const existing = await prisma.reservasi.findUnique({
    where: { jemaatId_ibadahId_tanggalIbadah: { jemaatId: tamu.id, ibadahId: ibadah.id, tanggalIbadah: tanggal } },
  });
  if (existing?.status === 'JOIN') {
    return res.json({ success: true, data: { reservasi: existing, jemaat: tamu, isMember: member }, meta: { alreadyCheckedIn: true } });
  }
  const guestData = member ? {} : { guestSource: 'WALK_IN' };
  const reservasi = existing
    ? await prisma.reservasi.update({
        where: { id: existing.id },
        data: { status: 'JOIN', joinedAt: now, cancelledAt: null, cancelReason: null, checkedInBy: req.user?.sub ?? null, checkinMethod: 'WALK_IN', ...guestData },
      })
    : await prisma.reservasi.create({
        data: {
          jemaatId: tamu.id,
          ibadahId: ibadah.id,
          tanggalIbadah: tanggal,
          status: 'JOIN',
          kode: await generateUniqueKode(async (k) => !!(await prisma.reservasi.findUnique({ where: { kode: k } }))),
          joinedAt: now,
          checkedInBy: req.user?.sub ?? null,
          checkinMethod: 'WALK_IN',
          ...guestData,
        },
      });
  audit(req, {
    action: 'CREATE',
    resource: 'reservasi',
    resourceId: reservasi.id,
    resourceLabel: `Walk-in ${member ? 'jemaat' : 'tamu'} ${tamu.namaLengkap} → ${ibadah.nama}`,
    metadata: { kind: 'ibadah-walk-in-guest', tamuBaru: created },
  });
  res.status(201).json({
    success: true,
    data: { reservasi, jemaat: tamu, isMember: member, isReturningGuest: !member && !created },
    meta: { alreadyCheckedIn: false },
    message: member
      ? `${tamu.namaLengkap} ternyata sudah terdaftar sebagai jemaat — tercatat hadir.`
      : `Tamu ${tamu.namaLengkap} tercatat hadir.`,
  });
});
