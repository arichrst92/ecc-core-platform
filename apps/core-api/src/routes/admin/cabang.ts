import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import {
  createCabangSchema,
  updateCabangSchema,
  createCabangRekeningSchema,
  updateCabangRekeningSchema,
  paginationQuerySchema,
} from '@ecc/shared-types';
import { NotFound, BadRequest } from '../../lib/errors.js';
import { MAPS_URL_ERROR, mapsUrlToFields, roundCoord } from '../../lib/geo.js';
import { audit } from '../../lib/audit.js';
import { saveCabangRekeningQris, deleteCabangRekeningQris } from '../../lib/storage.js';
import { flexImageUpload } from '../../lib/image-upload.js';
import { jemaatWhereForStage } from '../../lib/spiritual-journey.js';
import { buildEventReport, buildOccupancy, weekSunday } from '../../lib/attendance-report.js';
import { todayWib } from '../../lib/last-attendance.js';
import { sendCsv } from '../../lib/print-report.js';
import { renderCabangReportHtml } from '../../lib/cabang-report-html.js';

export const cabangRouter = Router();

cabangRouter.get('/', async (req, res) => {
  const q = paginationQuerySchema.parse(req.query);
  const sinodeId = typeof req.query.sinodeId === 'string' ? req.query.sinodeId : undefined;
  const where: any = {};
  if (q.search) where.nama = { contains: q.search, mode: 'insensitive' };
  if (sinodeId) where.sinodeId = sinodeId;

  const [rows, total] = await Promise.all([
    prisma.cabangGereja.findMany({
      where,
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      orderBy: { [q.sortBy ?? 'nama']: q.sortOrder },
      include: {
        sinode: { select: { id: true, nama: true, kode: true } },
        _count: { select: { jemaat: { where: { isTamu: false } }, ibadah: true, homecellAreas: true } },
        // Kelengkapan rekening & QRIS (badge biru "Perlu diisi" di Portal).
        rekening: { where: { isActive: true }, select: { qrisImageUrl: true } },
      },
    }),
    prisma.cabangGereja.count({ where }),
  ]);

  // Aggregate homecellCount per cabang via grouped homecell query.
  // homecell tidak punya cabangId langsung — harus join via area.cabangId.
  const cabangIds = rows.map((c) => c.id);
  const homecellRows = cabangIds.length
    ? await prisma.homecell.findMany({
        where: { area: { cabangId: { in: cabangIds } } },
        select: { area: { select: { cabangId: true } } },
      })
    : [];
  const homecellCountByCabang = new Map<string, number>();
  for (const h of homecellRows) {
    const cid = h.area.cabangId;
    homecellCountByCabang.set(cid, (homecellCountByCabang.get(cid) ?? 0) + 1);
  }

  // Jemaat (bukan tamu, aktif) yang sudah memakai Els App = sudah menyelesaikan
  // onboarding di app (onboardedAt terisi).
  const appUserRows = cabangIds.length
    ? await prisma.jemaat.groupBy({
        by: ['cabangId'],
        where: { cabangId: { in: cabangIds }, isTamu: false, isActive: true, onboardedAt: { not: null } },
        _count: { _all: true },
      })
    : [];
  const appUserByCabang = new Map(appUserRows.map((r) => [r.cabangId, r._count._all]));

  // Flatten _count → jemaatCount / ibadahCount / homecellAreaCount / homecellCount
  const data = rows.map((c) => {
    const { _count, rekening, ...rest } = c;
    return {
      ...rest,
      rekeningCount: rekening.length,
      rekeningTanpaQris: rekening.filter((r) => !r.qrisImageUrl).length,
      jemaatCount: _count.jemaat,
      ibadahCount: _count.ibadah,
      homecellAreaCount: _count.homecellAreas,
      homecellCount: homecellCountByCabang.get(c.id) ?? 0,
      appUserCount: appUserByCabang.get(c.id) ?? 0,
    };
  });
  res.json({
    success: true,
    data,
    meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
  });
});

// ============================================================
//  Cabang locations — untuk plot di Globe (dashboard).
// ============================================================
// Hanya return cabang yang punya koordinat. Tidak perlu pagination — total
// cabang per sinode realistis di bawah 1000.
//
// CATATAN ORDER: harus di-declare SEBELUM `/:id` route, kalau tidak Express
// akan match `/locations` sebagai `:id='locations'` → return NotFound.
cabangRouter.get('/locations', async (_req, res) => {
  const data = await prisma.cabangGereja.findMany({
    where: {
      isActive: true,
      latitude: { not: null },
      longitude: { not: null },
    },
    select: {
      id: true,
      nama: true,
      kode: true,
      latitude: true,
      longitude: true,
      kontak: true,
      sinode: { select: { id: true, nama: true } },
      _count: { select: { jemaat: { where: { isActive: true, isTamu: false } } } },
    },
    orderBy: { nama: 'asc' },
  });
  res.json({
    success: true,
    data: data.map((c) => ({
      id: c.id,
      nama: c.nama,
      kode: c.kode,
      latitude: c.latitude!,
      longitude: c.longitude!,
      kontak: c.kontak,
      sinode: c.sinode,
      jemaatCount: c._count.jemaat,
    })),
  });
});

cabangRouter.get('/:id', async (req, res) => {
  const item = await prisma.cabangGereja.findUnique({
    where: { id: req.params.id },
    include: { sinode: true, _count: { select: { jemaat: true, ibadah: true } } },
  });
  if (!item) throw NotFound('Cabang tidak ditemukan');
  res.json({ success: true, data: item });
});

cabangRouter.post('/', async (req, res) => {
  const input = createCabangSchema.parse(req.body);
  // Koordinat yang dikirim langsung (API lama) juga dibulatkan 7 angka di belakang koma.
  if (input.latitude != null) input.latitude = roundCoord(input.latitude);
  if (input.longitude != null) input.longitude = roundCoord(input.longitude);
  const loc = await mapsUrlToFields(input.mapsUrl);
  if (loc === null) throw BadRequest(MAPS_URL_ERROR);
  const created = await prisma.cabangGereja.create({ data: { ...input, ...(loc ?? {}) } });
  audit(req, { action: 'CREATE', resource: 'cabang_gereja', resourceId: created.id, resourceLabel: created.nama, after: created });
  res.status(201).json({ success: true, data: created });
});

cabangRouter.patch('/:id', async (req, res) => {
  const input = updateCabangSchema.parse(req.body);
  if (input.latitude != null) input.latitude = roundCoord(input.latitude);
  if (input.longitude != null) input.longitude = roundCoord(input.longitude);
  const before = await prisma.cabangGereja.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Cabang tidak ditemukan');
  // Link Google Maps → latitude/longitude (link kosong = hapus titik).
  const loc = await mapsUrlToFields(input.mapsUrl);
  if (loc === null) throw BadRequest(MAPS_URL_ERROR);
  // Kota kosong = pakai nama cabang (null).
  if (input.kota !== undefined) input.kota = input.kota?.trim() || null;
  const updated = await prisma.cabangGereja.update({ where: { id: req.params.id }, data: { ...input, ...(loc ?? {}) } });
  audit(req, { action: 'UPDATE', resource: 'cabang_gereja', resourceId: updated.id, resourceLabel: updated.nama, before, after: updated });
  res.json({ success: true, data: updated });
});

cabangRouter.delete('/:id', async (req, res) => {
  const before = await prisma.cabangGereja.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Cabang tidak ditemukan');
  await prisma.cabangGereja.delete({ where: { id: req.params.id } });
  audit(req, { action: 'DELETE', resource: 'cabang_gereja', resourceId: before.id, resourceLabel: before.nama, before });
  res.status(204).end();
});

// ============================================================
//  STATS — Statistik kehadiran cabang (ibadah, event, homecell)
// ============================================================
// Query: GET /admin/cabang/:id/stats?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// Default periode: 30 hari terakhir (kalau from/to tidak dikirim).
// Return:
//   - meta: cabang info + range
//   - kpi: total counts (jemaat aktif, ibadah aktif, event di periode,
//          homecell aktif, total kehadiran ibadah+event)
//   - topIbadah[]: { ibadahNama, kehadiran }  (top 10)
//   - topEvent[]: { eventJudul, kehadiran, kapasitas?, butuhKehadiran }
//   - timeSeries[]: { tanggal (ISO YYYY-MM-DD), ibadahCheckin, eventCheckin }
//   - homecells[]: { nama, area, memberAktif, memberBaru (di periode) }
//   - reservasiStatusBreakdown: { JOIN, RESERVE, CANCEL } untuk periode
// ============================================================

/** YYYY-MM-DD → tengah malam UTC (sama dengan kolom @db.Date). Tidak bergantung zona waktu server. */
function parseDate(s: string | undefined, fallback: Date): Date {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return fallback;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (isNaN(d.getTime())) return fallback;
  return d;
}

export type CabangStats = Awaited<ReturnType<typeof computeCabangStats>>;

async function computeCabangStats(req: Request) {
  const cabang = await prisma.cabangGereja.findUnique({
    where: { id: req.params.id },
    include: { sinode: { select: { id: true, nama: true, kode: true } } },
  });
  if (!cabang) throw NotFound('Cabang tidak ditemukan');

  // Resolve periode (default 30 hari terakhir, kalender WIB). Semua tanggal
  // tengah malam UTC → akhir hari 23:59:59.999 UTC (tidak bergantung TZ server).
  const DAY0 = 86_400_000;
  const todayW = todayWib();
  const from = parseDate(req.query.from as string | undefined, new Date(todayW.getTime() - 29 * DAY0));
  const toDay = parseDate(req.query.to as string | undefined, todayW);
  const to = new Date(toDay.getTime() + DAY0 - 1);

  if (to.getTime() < from.getTime()) {
    throw BadRequest('Tanggal `to` harus setelah `from`');
  }
  const DAY = 1000 * 60 * 60 * 24;
  if ((to.getTime() - from.getTime()) / DAY > 366) {
    throw BadRequest('Rentang maksimal 366 hari');
  }

  // ============== KPI counts ==============
  const [
    jemaatAktifCount,
    ibadahAktifCount,
    homecellAktifCount,
    homecellAreaCount,
    eventDiPeriodeCount,
  ] = await Promise.all([
    prisma.jemaat.count({ where: { cabangId: cabang.id, isActive: true, isTamu: false } }),
    prisma.ibadah.count({ where: { cabangId: cabang.id, isActive: true } }),
    prisma.homecell.count({
      where: { area: { cabangId: cabang.id }, isActive: true },
    }),
    prisma.homecellArea.count({ where: { cabangId: cabang.id, isActive: true } }),
    prisma.event.count({
      where: {
        OR: [
          { cabangId: cabang.id },
          { cabangId: null, sinodeId: cabang.sinodeId },
          { cabangId: null, sinodeId: null },
        ],
        tanggalMulai: { gte: from, lte: to },
      },
    }),
  ]);

  // ============== Total kehadiran (KPI total) ==============
  const totalIbadahCheckin = await prisma.reservasi.count({
    where: {
      ibadah: { cabangId: cabang.id },
      status: 'JOIN',
      tanggalIbadah: { gte: from, lte: to },
    },
  });

  // ============== Top Ibadah ==============
  const topIbadahGroup = await prisma.reservasi.groupBy({
    by: ['ibadahId'],
    where: {
      ibadah: { cabangId: cabang.id },
      status: 'JOIN',
      tanggalIbadah: { gte: from, lte: to },
    },
    _count: { _all: true },
    orderBy: { _count: { ibadahId: 'desc' } },
    take: 10,
  });
  const ibadahIds = topIbadahGroup.map((g) => g.ibadahId);
  const ibadahNames = ibadahIds.length
    ? await prisma.ibadah.findMany({
        where: { id: { in: ibadahIds } },
        select: { id: true, nama: true, kategoriIbadah: { select: { nama: true } } },
      })
    : [];
  const ibadahNameMap = new Map(ibadahNames.map((i) => [i.id, i]));
  const topIbadah = topIbadahGroup.map((g) => {
    const meta = ibadahNameMap.get(g.ibadahId);
    return {
      ibadahId: g.ibadahId,
      ibadahNama: meta?.nama ?? '(unknown)',
      kategori: meta?.kategoriIbadah?.nama ?? null,
      kehadiran: g._count._all,
    };
  });

  // ============== Event — rumus sama dengan Laporan Event & detail event (2026-12) ==============
  // Event yang berlangsung (sebagian) di periode. Event cabang ini dihitung SEMUA pesertanya
  // (angka = Laporan Event dengan saringan cabang); event sinode/umum hanya peserta dari
  // cabang ini (tanpa kuota → % hadir dibanding pendaftar cabang ini).
  // Total pendaftar = tidak batal + Auto Ketidakhadiran; kehadiran = hadir ÷ kuota (tanpa kuota:
  // ÷ total pendaftar), hanya event yang mencatat kehadiran & sudah dimulai.
  const eventsDiPeriode = await prisma.event.findMany({
    where: {
      OR: [
        { cabangId: cabang.id },
        { cabangId: null, sinodeId: cabang.sinodeId },
        { cabangId: null, sinodeId: null },
      ],
      AND: [
        { tanggalMulai: { lte: to } },
        { OR: [{ tanggalSelesai: { gte: from } }, { tanggalSelesai: null, tanggalMulai: { gte: from } }] },
      ],
    },
    select: {
      id: true,
      judul: true,
      tanggalMulai: true,
      tanggalSelesai: true,
      butuhKehadiran: true,
      quotaPeserta: true,
      cabangId: true,
    },
    orderBy: { tanggalMulai: 'desc' },
    take: 500,
  });
  const eventIds = eventsDiPeriode.map((e) => e.id);
  const ownEventIds = new Set(eventsDiPeriode.filter((e) => e.cabangId === cabang.id).map((e) => e.id));
  const otherEventIds = eventIds.filter((id) => !ownEventIds.has(id));
  const evRows = eventIds.length
    ? await prisma.eventParticipation.findMany({
        where: {
          OR: [
            { eventId: { in: [...ownEventIds] } },
            ...(otherEventIds.length ? [{ eventId: { in: otherEventIds }, jemaat: { cabangId: cabang.id } }] : []),
          ],
        },
        select: {
          eventId: true,
          status: true,
          checkinMethod: true,
          guestSource: true,
          invitedByJemaatId: true,
          cancelReason: true,
          registeredAt: true,
          attendedAt: true,
          jemaat: { select: { id: true, namaLengkap: true, noHp: true, noHpKontak: true, isTamu: true, tamuKategori: true } },
        },
      })
    : [];
  const nowTs = Date.now();
  const tracked = new Set(eventsDiPeriode.filter((e) => e.butuhKehadiran && e.tanggalMulai.getTime() <= nowTs).map((e) => e.id));
  const evReport = buildEventReport(
    eventIds,
    evRows,
    tracked,
    new Map(eventsDiPeriode.map((e) => [e.id, ownEventIds.has(e.id) ? e.quotaPeserta : null])),
  );
  const evById = new Map(evReport.events.map((r) => [r.eventId, r]));
  const statusCount = new Map<string, { bayar: number; daftar: number }>();
  for (const r of evRows) {
    const x = statusCount.get(r.eventId) ?? { bayar: 0, daftar: 0 };
    if (r.status === 'BAYAR' || r.status === 'MENUNGGU_VERIFIKASI') x.bayar++;
    else if (r.status === 'DAFTAR') x.daftar++;
    statusCount.set(r.eventId, x);
  }
  const topEvent = eventsDiPeriode
    .map((e) => {
      const r = evById.get(e.id)!;
      const sc = statusCount.get(e.id) ?? { bayar: 0, daftar: 0 };
      return {
        eventId: e.id,
        judul: e.judul,
        tanggalMulai: e.tanggalMulai,
        tanggalSelesai: e.tanggalSelesai,
        butuhKehadiran: e.butuhKehadiran,
        kapasitas: ownEventIds.has(e.id) ? e.quotaPeserta : null,
        hadir: r.hadir,
        hadirWalkIn: r.hadirWalkIn,
        bayar: sc.bayar,
        daftar: sc.daftar,
        /** Belum hadir = masih terdaftar tapi belum check-in. */
        belumHadir: Math.max(0, r.aktif - r.hadir),
        batal: r.batal,
        batalRincian: r.batalRincian,
        /** Total pendaftar (termasuk Auto Ketidakhadiran) — sama dengan Laporan Event. */
        totalPartisipasi: r.terdaftar,
        persenHadir: r.persenHadir,
        /** Pembanding % hadir: kuota event, atau total pendaftar bila tanpa kuota. */
        basisHadir: r.kuota ? ('KUOTA' as const) : ('PENDAFTAR' as const),
        tamuHadir: r.tamuHadir,
        milikCabang: ownEventIds.has(e.id),
      };
    })
    // Event sinode/global hanya ditampilkan bila ada jemaat cabang ini yang ikut.
    .filter((e) => e.milikCabang || e.totalPartisipasi + e.batal > 0)
    .sort((a, b) => +new Date(b.tanggalMulai) - +new Date(a.tanggalMulai));
  const eventRelevan = topEvent.length;
  const sumEv = (f: (e: (typeof topEvent)[number]) => number) => topEvent.reduce((n, e) => n + f(e), 0);
  const trackedRel = topEvent.filter((e) => tracked.has(e.eventId));
  const basisRel = trackedRel.reduce((n, e) => n + (e.kapasitas ?? e.totalPartisipasi), 0);
  const eventRingkasan = {
    event: eventRelevan,
    eventCabang: topEvent.filter((e) => e.milikCabang).length,
    terdaftar: sumEv((e) => e.totalPartisipasi),
    hadir: sumEv((e) => e.hadir),
    hadirWalkIn: sumEv((e) => e.hadirWalkIn),
    belumHadir: sumEv((e) => e.belumHadir),
    tamuHadir: sumEv((e) => e.tamuHadir),
    batal: sumEv((e) => e.batal),
    batalRincian: {
      NO_SHOW: sumEv((e) => e.batalRincian.NO_SHOW),
      MANDIRI: sumEv((e) => e.batalRincian.MANDIRI),
      ADMIN: sumEv((e) => e.batalRincian.ADMIN + e.batalRincian.FORM_AUTO + e.batalRincian.LAINNYA),
    },
    persenHadir: basisRel ? Math.round((trackedRel.reduce((n, e) => n + e.hadir, 0) / basisRel) * 100) : null,
    eventTanpaPersen: topEvent.filter((e) => !tracked.has(e.eventId)).length,
  };

  // ============== Time series — kehadiran per tanggal ==============
  // Aggregate per hari. Pakai SQL groupBy supaya cepat.
  const ibadahByDay = await prisma.reservasi.groupBy({
    by: ['tanggalIbadah'],
    where: {
      ibadah: { cabangId: cabang.id },
      status: 'JOIN',
      tanggalIbadah: { gte: from, lte: to },
    },
    _count: { _all: true },
    orderBy: { tanggalIbadah: 'asc' },
  });
  // Untuk event, group by event.tanggalMulai
  const eventCheckinByDay = await prisma.eventParticipation.findMany({
    where: {
      eventId: { in: eventIds },
      jemaat: { cabangId: cabang.id },
      status: 'HADIR',
    },
    select: { event: { select: { tanggalMulai: true } } },
  });
  const eventByDayMap = new Map<string, number>();
  for (const r of eventCheckinByDay) {
    const iso = r.event.tanggalMulai.toISOString().slice(0, 10);
    eventByDayMap.set(iso, (eventByDayMap.get(iso) ?? 0) + 1);
  }
  // Bangun list semua tanggal dalam range untuk x-axis chart yang continuous.
  const timeSeries: { tanggal: string; ibadahCheckin: number; eventCheckin: number }[] = [];
  for (let d = new Date(from); d.getTime() <= to.getTime(); d = new Date(d.getTime() + DAY0)) {
    const iso = d.toISOString().slice(0, 10);
    const ibadahForDay = ibadahByDay.find(
      (g) => g.tanggalIbadah.toISOString().slice(0, 10) === iso,
    );
    timeSeries.push({
      tanggal: iso,
      ibadahCheckin: ibadahForDay?._count._all ?? 0,
      eventCheckin: eventByDayMap.get(iso) ?? 0,
    });
  }

  // Periode > 62 hari → per pekan (label = hari Minggu, pekan Senin–Minggu) supaya tren terbaca.
  const perPekan = timeSeries.length > 62;
  const trend = perPekan
    ? (() => {
        const m = new Map<string, { tanggal: string; ibadahCheckin: number; eventCheckin: number }>();
        for (const t of timeSeries) {
          const w = weekSunday(new Date(`${t.tanggal}T00:00:00.000Z`));
          const x = m.get(w) ?? { tanggal: w, ibadahCheckin: 0, eventCheckin: 0 };
          x.ibadahCheckin += t.ibadahCheckin;
          x.eventCheckin += t.eventCheckin;
          m.set(w, x);
        }
        return [...m.values()];
      })()
    : timeSeries;

  // ============== Homecell breakdown ==============
  // Include schedules di periode + attendances-nya untuk hitung total pertemuan
  // & rata-rata % kehadiran per homecell.
  const homecells = await prisma.homecell.findMany({
    where: { area: { cabangId: cabang.id } },
    include: {
      area: { select: { id: true, nama: true } },
      _count: { select: { members: { where: { isActive: true } } } },
      members: {
        where: {
          tanggalBergabung: { gte: from, lte: to },
        },
        select: { id: true },
      },
      schedules: {
        where: { tanggal: { gte: from, lte: to } },
        select: { _count: { select: { attendances: true } } },
      },
    },
    orderBy: { nama: 'asc' },
  });

  let totalHomecellPertemuan = 0;
  let totalHomecellKehadiran = 0;

  const homecellSummary = homecells.map((h) => {
    const memberAktif = h._count.members;
    const scheduleCount = h.schedules.length;
    const totalAttendance = h.schedules.reduce(
      (sum, s) => sum + s._count.attendances,
      0,
    );
    // % dihitung dari pertemuan yang absennya sudah diisi (pertemuan tanpa absen tidak menurunkan %).
    const tercatat = h.schedules.filter((s) => s._count.attendances > 0).length;
    const avgAttendancePercent =
      memberAktif > 0 && tercatat > 0 ? Math.min(100, Math.round((totalAttendance / (memberAktif * tercatat)) * 100)) : null;
    totalHomecellPertemuan += scheduleCount;
    totalHomecellKehadiran += totalAttendance;
    return {
      id: h.id,
      nama: h.nama,
      area: h.area.nama,
      memberAktif,
      memberBaru: h.members.length,
      scheduleCount,
      pertemuanTanpaAbsen: scheduleCount - tercatat,
      totalAttendance,
      avgAttendancePercent,
      isActive: h.isActive,
    };
  });

  // ============== Reservasi status breakdown ==============
  const reservasiStatusBreakdown = await prisma.reservasi.groupBy({
    by: ['status', 'cancelReason', 'checkinMethod'],
    where: {
      ibadah: { cabangId: cabang.id },
      tanggalIbadah: { gte: from, lte: to },
    },
    _count: { _all: true },
  });
  const statusMap = { JOIN: 0, RESERVE: 0, CANCEL: 0 } as Record<string, number>;
  // Rekap pendaftar ibadah (2026-12) — rumus sama dengan Kehadiran ibadah: total = tidak batal +
  // Auto Ketidakhadiran; batal dirinci Auto Ketidakhadiran / Batal Mandiri / Dibatalkan Admin.
  const ibadahRekap = { terdaftar: 0, hadir: 0, pelayan: 0, belumHadir: 0, batal: { NO_SHOW: 0, MANDIRI: 0, ADMIN: 0 } };
  for (const r of reservasiStatusBreakdown) {
    const c = r._count._all;
    statusMap[r.status] = (statusMap[r.status] ?? 0) + c;
    if (r.status === 'JOIN') {
      ibadahRekap.hadir += c;
      ibadahRekap.terdaftar += c;
      if (r.checkinMethod === 'PELAYAN') ibadahRekap.pelayan += c;
    } else if (r.status === 'RESERVE') {
      ibadahRekap.belumHadir += c;
      ibadahRekap.terdaftar += c;
    } else if (r.cancelReason === 'NO_SHOW') {
      ibadahRekap.batal.NO_SHOW += c;
      ibadahRekap.terdaftar += c;
    } else if (r.cancelReason === 'SELF') ibadahRekap.batal.MANDIRI += c;
    else ibadahRekap.batal.ADMIN += c;
  }

  const executive = await computeExecutive(cabang.id, from, to);

  return {
      cabang: {
        id: cabang.id,
        nama: cabang.nama,
        kode: cabang.kode,
        alamat: cabang.alamat,
        kontak: cabang.kontak,
        sinode: cabang.sinode,
      },
      periode: {
        from: from.toISOString().slice(0, 10),
        to: to.toISOString().slice(0, 10),
        days: Math.floor((to.getTime() - from.getTime()) / DAY) + 1,
      },
      kpi: {
        jemaatAktif: jemaatAktifCount,
        ibadahAktif: ibadahAktifCount,
        homecellAktif: homecellAktifCount,
        homecellArea: homecellAreaCount,
        // Event cabang ini + event sinode/global yang diikuti jemaat cabang ini.
        eventDiPeriode: eventRelevan,
        eventSemua: eventDiPeriodeCount,
        totalIbadahCheckin,
        // Kehadiran event = hadir di event cabang ini (semua peserta) + jemaat cabang ini di event sinode/umum.
        totalEventCheckin: eventRingkasan.hadir,
        totalHomecellPertemuan,
        totalHomecellKehadiran,
      },
      topIbadah,
      topEvent,
      eventRingkasan,
      timeSeries: trend,
      timeSeriesPerPekan: perPekan,
      homecells: homecellSummary,
      reservasiStatusBreakdown: statusMap,
      ibadahRekap,
      executive,
  };
}


// ============================================================
//  Ringkasan eksekutif cabang — snapshot (sekarang) + periode.
// ============================================================
const AGE_GROUPS = [
  { label: 'Anak (0–12)', min: 0, max: 12 },
  { label: 'Remaja (13–17)', min: 13, max: 17 },
  { label: 'Pemuda (18–35)', min: 18, max: 35 },
  { label: 'Dewasa (36–59)', min: 36, max: 59 },
  { label: 'Lansia (60+)', min: 60, max: 200 },
];

function ageOf(d: Date, today = new Date()): number {
  let a = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) a -= 1;
  return a;
}

async function computeExecutive(cabangId: string, from: Date, to: Date) {
  const base = { cabangId, isActive: true, isTamu: false };
  const DAY = 86_400_000;
  const since30 = new Date(Date.now() - 30 * DAY);
  const steps = await prisma.spiritualJourneyStep.findMany({
    where: { isActive: true },
    orderBy: [{ urutan: 'asc' }, { createdAt: 'asc' }],
    select: { judul: true, roleId: true, subRoleId: true, subRoleStatusId: true },
  });

  const [
    aktif,
    tamuTotal,
    jemaatBaru,
    tamuBaru,
    pria,
    wanita,
    pelayanan,
    homecell,
    keduanya,
    pernahLogin,
    aktifApp30,
    lahir,
    stageCounts,
    hadirUnik,
    tamuHadirUnik,
    pertemuan,
    totalHadir,
  ] = await Promise.all([
    prisma.jemaat.count({ where: base }),
    prisma.jemaat.count({ where: { cabangId, isActive: true, isTamu: true } }),
    prisma.jemaat.count({ where: { ...base, createdAt: { gte: from, lte: to } } }),
    prisma.jemaat.count({ where: { cabangId, isTamu: true, createdAt: { gte: from, lte: to } } }),
    prisma.jemaat.count({ where: { ...base, jenisKelamin: 'L' } }),
    prisma.jemaat.count({ where: { ...base, jenisKelamin: 'P' } }),
    prisma.jemaat.count({ where: { ...base, jemaatPelayanan: { some: { isActive: true } } } }),
    prisma.jemaat.count({ where: { ...base, homecellMembership: { some: { isActive: true } } } }),
    prisma.jemaat.count({
      where: {
        ...base,
        jemaatPelayanan: { some: { isActive: true } },
        homecellMembership: { some: { isActive: true } },
      },
    }),
    prisma.jemaat.count({ where: { ...base, user: { lastLoginAt: { not: null } } } }),
    // Aktif di app = tercatat membuka Els App (jemaat_activity_monthly) di bulan yang mencakup 30 hari terakhir;
    // login terakhir tidak dipakai karena sesi bertahan lama tanpa login ulang.
    prisma.$queryRaw<{ c: bigint }[]>`
      SELECT count(DISTINCT a.jemaat_id) AS c FROM jemaat_activity_monthly a JOIN jemaat j ON j.id = a.jemaat_id
      WHERE j.cabang_id = ${cabangId}::uuid AND j.is_active = true AND j.is_tamu = false
        AND a.month >= date_trunc('month', ${since30}::timestamp)::date`
      .then((r) => Number(r[0]?.c ?? 0))
      .catch(() => prisma.jemaat.count({ where: { ...base, user: { lastLoginAt: { gte: since30 } } } })),
    prisma.jemaat.findMany({ where: { ...base, tanggalLahir: { not: null } }, select: { tanggalLahir: true } }),
    Promise.all(
      steps.length
        ? Array.from({ length: steps.length + 1 }, (_x, stage) =>
            prisma.jemaat.count({ where: { ...base, ...jemaatWhereForStage(steps, stage) } }),
          )
        : [],
    ),
    prisma.reservasi.groupBy({
      by: ['jemaatId'],
      where: { ibadah: { cabangId }, status: 'JOIN', tanggalIbadah: { gte: from, lte: to }, jemaat: { isTamu: false } },
    }),
    prisma.reservasi.groupBy({
      by: ['jemaatId'],
      where: {
        ibadah: { cabangId },
        status: 'JOIN',
        tanggalIbadah: { gte: from, lte: to },
        OR: [{ jemaat: { isTamu: true } }, { guestSource: { not: null } }],
      },
    }),
    prisma.reservasi.groupBy({
      by: ['ibadahId', 'tanggalIbadah'],
      where: { ibadah: { cabangId }, status: 'JOIN', tanggalIbadah: { gte: from, lte: to } },
      _count: { _all: true },
    }),
    prisma.reservasi.count({
      where: { ibadah: { cabangId }, status: 'JOIN', tanggalIbadah: { gte: from, lte: to } },
    }),
  ]);

  const [okupansi, visit, ckids] = await Promise.all([
    computeOccupancy(cabangId, pertemuan.map((p) => ({ ibadahId: p.ibadahId, total: p._count._all }))),
    computeVisit(cabangId, from, to),
    computeCkids(cabangId, from, to),
  ]);

  const today = new Date();
  const ageGroups = AGE_GROUPS.map((g) => ({ label: g.label, count: 0 }));
  for (const r of lahir) {
    const a = ageOf(r.tanggalLahir!, today);
    const idx = AGE_GROUPS.findIndex((g) => a >= g.min && a <= g.max);
    if (idx >= 0) ageGroups[idx]!.count++;
  }
  const pct = (n: number) => (aktif ? Math.round((n * 1000) / aktif) / 10 : 0);
  const terhubung = pelayanan + homecell - keduanya;
  // Tamu aktif per kategori (Visitor / New Comer; tanpa kategori = Visitor).
  const katRows = await prisma.jemaat.groupBy({
    by: ['tamuKategori'],
    where: { cabangId, isActive: true, isTamu: true },
    _count: { _all: true },
  });
  const katCount = (k: string | null) => katRows.find((r) => r.tamuKategori === k)?._count._all ?? 0;
  const tamuKategori = {
    NEW_COMER: katCount('NEW_COMER'),
    VISITOR: tamuTotal - katCount('NEW_COMER'),
  };

  return {
    jemaat: {
      aktif,
      tamu: tamuTotal,
      tamuKategori,
      baru: jemaatBaru,
      tamuBaru,
      pria,
      wanita,
      tanpaGender: aktif - pria - wanita,
      tanpaTanggalLahir: aktif - lahir.length,
    },
    ageGroups,
    journey: {
      total: steps.length,
      stages: stageCounts.map((count, stage) => ({
        stage,
        label: stage === 0 ? 'Belum mulai' : `Tahap ${stage} · ${steps[stage - 1]!.judul}`,
        count,
        pct: pct(count),
      })),
    },
    keterlibatan: {
      pelayanan,
      pelayananPct: pct(pelayanan),
      homecell,
      homecellPct: pct(homecell),
      keduanya,
      keduanyaPct: pct(keduanya),
      belumTerhubung: aktif - terhubung,
      belumTerhubungPct: pct(aktif - terhubung),
    },
    app: { pernahLogin, pernahLoginPct: pct(pernahLogin), aktif30Hari: aktifApp30, aktif30HariPct: pct(aktifApp30) },
    ibadah: {
      jemaatHadirUnik: hadirUnik.length,
      jemaatHadirPct: pct(hadirUnik.length),
      tamuHadirUnik: tamuHadirUnik.length,
      pertemuan: pertemuan.length,
      rataRataPerPertemuan: pertemuan.length ? Math.round((totalHadir / pertemuan.length) * 10) / 10 : 0,
    },
    okupansi,
    visit,
    ckids,
  };
}

/** Okupansi seat per ibadah (pendataan) dari pertemuan yang ada kehadirannya. */
async function computeOccupancy(cabangId: string, occ: { ibadahId: string; total: number }[]) {
  const ibadahs = await prisma.ibadah.findMany({
    where: { cabangId, isActive: true },
    select: { id: true, nama: true, jamMulai: true, kapasitasSeat: true, isKidsIbadah: true },
  });
  const seatById = new Map(ibadahs.map((i) => [i.id, i.kapasitasSeat]));
  const o = buildOccupancy(occ, seatById);
  const byId = new Map(ibadahs.map((i) => [i.id, i]));
  return {
    rataOkupansi: o.overall.rataOkupansi,
    melebihi: o.overall.melebihi,
    pertemuanDenganSeat: o.overall.pertemuanDenganSeat,
    ibadahTanpaSeat: ibadahs.filter((i) => !i.kapasitasSeat).length,
    perIbadah: o.perIbadah
      .filter((x) => byId.has(x.ibadahId))
      .map((x) => ({ ...x, nama: byId.get(x.ibadahId)!.nama, jamMulai: byId.get(x.ibadahId)!.jamMulai })),
  };
}

/** Aktivitas visit (kunjungan) — pelaku ATAU yang dikunjungi dari cabang ini. */
async function computeVisit(cabangId: string, from: Date, to: Date) {
  const rows = await prisma.visit.findMany({
    where: {
      tanggalVisit: { gte: from, lte: to },
      OR: [{ initiator: { cabangId } }, { target: { cabangId } }],
    },
    select: {
      tanggalVisit: true,
      initiatorJemaatId: true,
      targetJemaatId: true,
      initiator: { select: { namaLengkap: true } },
    },
  });
  const pelaku = new Map<string, { nama: string; count: number }>();
  const target = new Set<string>();
  const perMinggu = new Map<string, number>();
  for (const v of rows) {
    const p = pelaku.get(v.initiatorJemaatId) ?? { nama: v.initiator.namaLengkap, count: 0 };
    p.count++;
    pelaku.set(v.initiatorJemaatId, p);
    target.add(v.targetJemaatId);
    const d = new Date(v.tanggalVisit);
    const dow = (d.getUTCDay() + 6) % 7;
    const wk = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow)).toISOString().slice(0, 10);
    perMinggu.set(wk, (perMinggu.get(wk) ?? 0) + 1);
  }
  return {
    total: rows.length,
    pelakuUnik: pelaku.size,
    dikunjungiUnik: target.size,
    rataPerPelaku: pelaku.size ? Math.round((rows.length / pelaku.size) * 10) / 10 : 0,
    topPelaku: [...pelaku.values()].sort((a, b) => b.count - a.count).slice(0, 5),
    perMinggu: [...perMinggu.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, count]) => ({ week, count })),
  };
}

/** CKids: anak ≤13 th, kehadiran ibadah anak, poin & penukaran hadiah. */
async function computeCkids(cabangId: string, from: Date, to: Date) {
  const today = new Date();
  const batasLahir = new Date(Date.UTC(today.getUTCFullYear() - 14, today.getUTCMonth(), today.getUTCDate() + 1));
  const kidsIbadah = { cabangId, isKidsIbadah: true };
  const [anak, ibadahAnak, hadir, hadirUnik, pertemuan, earn, spend, redeems, hadiah, topHadiah] = await Promise.all([
    prisma.jemaat.count({ where: { cabangId, isActive: true, isTamu: false, tanggalLahir: { gte: batasLahir } } }),
    prisma.ibadah.count({ where: { ...kidsIbadah, isActive: true } }),
    prisma.reservasi.count({ where: { ibadah: kidsIbadah, status: 'JOIN', tanggalIbadah: { gte: from, lte: to } } }),
    prisma.reservasi.groupBy({
      by: ['jemaatId'],
      where: { ibadah: kidsIbadah, status: 'JOIN', tanggalIbadah: { gte: from, lte: to } },
    }),
    prisma.reservasi.groupBy({
      by: ['ibadahId', 'tanggalIbadah'],
      where: { ibadah: kidsIbadah, status: 'JOIN', tanggalIbadah: { gte: from, lte: to } },
    }),
    prisma.pointTransaction.aggregate({
      where: { cabangId, type: 'EARN', createdAt: { gte: from, lte: to } },
      _sum: { amount: true },
    }),
    prisma.pointTransaction.aggregate({
      where: { cabangId, type: 'SPEND', createdAt: { gte: from, lte: to } },
      _sum: { amount: true },
    }),
    prisma.hadiahRedeem.count({ where: { cabangId, cancelledAt: null, processedAt: { gte: from, lte: to } } }),
    prisma.hadiahKatalog.findMany({ where: { cabangId, isActive: true, deletedAt: null }, select: { stock: true } }),
    prisma.hadiahRedeem.groupBy({
      by: ['hadiahNama'],
      where: { cabangId, cancelledAt: null, processedAt: { gte: from, lte: to } },
      _count: { _all: true },
      orderBy: { _count: { hadiahNama: 'desc' } },
      take: 5,
    }),
  ]);
  return {
    anakTerdaftar: anak,
    ibadahAnak,
    kehadiran: hadir,
    anakHadirUnik: hadirUnik.length,
    anakHadirPct: anak ? Math.round((hadirUnik.length * 1000) / anak) / 10 : 0,
    pertemuan: pertemuan.length,
    rataRataPerPertemuan: pertemuan.length ? Math.round((hadir / pertemuan.length) * 10) / 10 : 0,
    poinDiberikan: earn._sum.amount ?? 0,
    poinDitukar: Math.abs(spend._sum.amount ?? 0),
    penukaranHadiah: redeems,
    hadiahAktif: hadiah.length,
    stokHadiah: hadiah.reduce((a, h) => a + h.stock, 0),
    hadiahStokHabis: hadiah.filter((h) => h.stock <= 0).length,
    topHadiah: topHadiah.map((h) => ({ nama: h.hadiahNama, count: h._count._all })),
  };
}

cabangRouter.get('/:id/stats', async (req, res) => {
  res.json({ success: true, data: await computeCabangStats(req) });
});

/**
 * GET /admin/cabang/:id/stats/export?format=pdf|csv&from&to
 * Laporan cabang untuk rapat eksekutif (PDF print view / Excel CSV).
 */
cabangRouter.get('/:id/stats/export', async (req, res) => {
  const d = await computeCabangStats(req);
  const x = d.executive;
  const format = String(req.query.format ?? 'pdf').toLowerCase();
  const fname = `laporan-cabang-${d.cabang.kode}-${d.periode.from}_${d.periode.to}`;

  if (format === 'csv' || format === 'excel') {
    const lines: unknown[][] = [
      ['LAPORAN CABANG', `${d.cabang.nama} (${d.cabang.kode})`],
      ['Periode', `${d.periode.from} s.d. ${d.periode.to}`],
      [],
      ['RINGKASAN', 'Nilai', 'Catatan'],
      ['Jemaat aktif', x.jemaat.aktif, ''],
      ['Jemaat baru (periode)', x.jemaat.baru, 'terdaftar di periode'],
      ['Tamu (data tamu)', x.jemaat.tamu, `New Comer ${x.jemaat.tamuKategori.NEW_COMER} · Visitor ${x.jemaat.tamuKategori.VISITOR}`],
      ['Tamu baru (periode)', x.jemaat.tamuBaru, ''],
      ['Jemaat hadir ibadah (unik)', x.ibadah.jemaatHadirUnik, `${x.ibadah.jemaatHadirPct}% dari jemaat aktif`],
      ['Tamu hadir ibadah (unik)', x.ibadah.tamuHadirUnik, ''],
      ['Total kehadiran ibadah', d.kpi.totalIbadahCheckin, `${x.ibadah.pertemuan} pertemuan, rata-rata ${x.ibadah.rataRataPerPertemuan}`],
      ['Kehadiran event', d.kpi.totalEventCheckin, `${d.kpi.eventDiPeriode} event diikuti jemaat cabang`],
      ['Kehadiran homecell', d.kpi.totalHomecellKehadiran, `${d.kpi.totalHomecellPertemuan} pertemuan`],
      ['Rata-rata okupansi ibadah (%)', x.okupansi.rataOkupansi ?? '', x.okupansi.melebihi ? `${x.okupansi.melebihi}x melebihi seat` : ''],
      ['Total visit', x.visit.total, `${x.visit.pelakuUnik} pelaku`],
      ['Anak hadir ibadah anak (unik)', x.ckids.anakHadirUnik, `${x.ckids.anakHadirPct}% dari ${x.ckids.anakTerdaftar} anak`],
      ['Ibadah aktif', d.kpi.ibadahAktif, ''],
      ['Homecell aktif', d.kpi.homecellAktif, `${d.kpi.homecellArea} zona`],
      ['Pengguna app (pernah login)', x.app.pernahLogin, `${x.app.pernahLoginPct}%`],
      ['Aktif di app ±30 hari terakhir (membuka Els App)', x.app.aktif30Hari, `${x.app.aktif30HariPct}%`],
      [],
      ['KETERLIBATAN', 'Jemaat', '% jemaat aktif'],
      ['Terlibat pelayanan', x.keterlibatan.pelayanan, x.keterlibatan.pelayananPct],
      ['Terlibat homecell', x.keterlibatan.homecell, x.keterlibatan.homecellPct],
      ['Pelayanan & homecell', x.keterlibatan.keduanya, x.keterlibatan.keduanyaPct],
      ['Belum terhubung', x.keterlibatan.belumTerhubung, x.keterlibatan.belumTerhubungPct],
      [],
      ['SPIRITUAL JOURNEY (tahap saat ini)', 'Jemaat', '% jemaat aktif'],
      ...x.journey.stages.map((st) => [st.label, st.count, st.pct]),
      [],
      ['DEMOGRAFI', 'Jemaat'],
      ['Laki-laki', x.jemaat.pria],
      ['Perempuan', x.jemaat.wanita],
      ['Jenis kelamin belum diisi', x.jemaat.tanpaGender],
      ...x.ageGroups.map((g) => [g.label, g.count]),
      ['Tanggal lahir belum diisi', x.jemaat.tanpaTanggalLahir],
      [],
      ['OKUPANSI IBADAH', 'Seat', 'Pertemuan', 'Rata-rata hadir', 'Rata-rata okupansi (%)', 'Puncak hadir', 'Puncak okupansi (%)', 'Melebihi seat'],
      ['Rata-rata keseluruhan', '', x.okupansi.pertemuanDenganSeat, '', x.okupansi.rataOkupansi ?? '', '', '', x.okupansi.melebihi],
      ...x.okupansi.perIbadah.map((r) => [
        `${r.nama} ${r.jamMulai}`,
        r.seat ?? '',
        r.pertemuan,
        r.rataHadir,
        r.rataOkupansi ?? '',
        r.puncakHadir,
        r.puncakOkupansi ?? '',
        r.melebihi,
      ]),
      [],
      ['AKTIVITAS VISIT', 'Nilai'],
      ['Total visit', x.visit.total],
      ['Pelaku (unik)', x.visit.pelakuUnik],
      ['Jemaat dikunjungi (unik)', x.visit.dikunjungiUnik],
      ['Rata-rata visit per pelaku', x.visit.rataPerPelaku],
      ['Pelaku paling aktif', 'Visit'],
      ...x.visit.topPelaku.map((p) => [p.nama, p.count]),
      ['Visit per minggu (mulai Senin)', 'Visit'],
      ...x.visit.perMinggu.map((w) => [w.week, w.count]),
      [],
      ['CKIDS', 'Nilai'],
      ['Anak terdaftar (≤13 th)', x.ckids.anakTerdaftar],
      ['Ibadah anak aktif', x.ckids.ibadahAnak],
      ['Kehadiran ibadah anak', x.ckids.kehadiran],
      ['Anak hadir (unik)', x.ckids.anakHadirUnik],
      ['Anak hadir (% anak terdaftar)', x.ckids.anakHadirPct],
      ['Pertemuan ibadah anak', x.ckids.pertemuan],
      ['Rata-rata hadir / pertemuan', x.ckids.rataRataPerPertemuan],
      ['Poin diberikan', x.ckids.poinDiberikan],
      ['Poin ditukar', x.ckids.poinDitukar],
      ['Penukaran hadiah', x.ckids.penukaranHadiah],
      ['Hadiah aktif', x.ckids.hadiahAktif],
      ['Total stok hadiah', x.ckids.stokHadiah],
      ['Hadiah stok habis', x.ckids.hadiahStokHabis],
      ['Hadiah favorit', 'Ditukar'],
      ...x.ckids.topHadiah.map((h) => [h.nama, h.count]),
      [],
      ['IBADAH TERPOPULER', 'Kategori', 'Kehadiran'],
      ...d.topIbadah.map((i) => [i.ibadahNama, i.kategori ?? '', i.kehadiran]),
      [],
      ['EVENT (cabang ini: semua peserta · sinode/umum: peserta dari cabang ini)'],
      ['Event', 'Tanggal', 'Jenis', 'Kuota', 'Total pendaftar', 'Hadir', 'Hadir walk-in', '% hadir', 'Dibanding', 'Belum hadir', 'Auto Ketidakhadiran', 'Batal Mandiri', 'Dibatalkan Admin'],
      ...d.topEvent.map((e) => [
        e.judul,
        new Date(e.tanggalMulai).toISOString().slice(0, 10),
        e.milikCabang ? 'Cabang ini' : 'Sinode / umum',
        e.kapasitas ?? '',
        e.totalPartisipasi,
        e.hadir,
        e.hadirWalkIn,
        e.persenHadir ?? '',
        e.basisHadir === 'KUOTA' ? 'kuota' : 'total pendaftar',
        e.belumHadir,
        e.batalRincian.NO_SHOW,
        e.batalRincian.MANDIRI,
        e.batalRincian.ADMIN + e.batalRincian.FORM_AUTO + e.batalRincian.LAINNYA,
      ]),
      [
        'Total',
        '',
        `${d.eventRingkasan.event} event`,
        '',
        d.eventRingkasan.terdaftar,
        d.eventRingkasan.hadir,
        d.eventRingkasan.hadirWalkIn,
        d.eventRingkasan.persenHadir ?? '',
        '',
        d.eventRingkasan.belumHadir,
        d.eventRingkasan.batalRincian.NO_SHOW,
        d.eventRingkasan.batalRincian.MANDIRI,
        d.eventRingkasan.batalRincian.ADMIN,
      ],
      [],
      ['HOMECELL', 'Zona', 'Anggota', 'Anggota baru', 'Pertemuan', 'Pertemuan belum diabsen', 'Kehadiran', 'Rata-rata hadir (%)'],
      ...d.homecells.map((h) => [h.nama, h.area, h.memberAktif, h.memberBaru, h.scheduleCount, h.pertemuanTanpaAbsen, h.totalAttendance, h.avgAttendancePercent ?? '']),
    ];
    return sendCsv(res, `${fname}.csv`, lines);
  }

  const isMobileUa = /mobi|android|iphone|ipad|ipod/.test((req.get('user-agent') ?? '').toLowerCase());
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderCabangReportHtml(d, { isMobileUa }));
});

// ============================================================
//  REKENING — multi rekening bank per cabang (dgn purpose + QRIS)
// ============================================================
// Endpoint:
//   GET    /admin/cabang/:id/rekening              # list (semua)
//   POST   /admin/cabang/:id/rekening              # tambah rekening
//   PATCH  /admin/cabang/:id/rekening/:rekeningId  # update field
//   DELETE /admin/cabang/:id/rekening/:rekeningId  # hapus
//   POST   /admin/cabang/:id/rekening/:rekeningId/qris   # multipart 'foto'
//   DELETE /admin/cabang/:id/rekening/:rekeningId/qris
// ============================================================

cabangRouter.get('/:id/rekening', async (req, res) => {
  const cabang = await prisma.cabangGereja.findUnique({ where: { id: req.params.id } });
  if (!cabang) throw NotFound('Cabang tidak ditemukan');
  const data = await prisma.cabangRekening.findMany({
    where: { cabangId: cabang.id },
    orderBy: [{ isActive: 'desc' }, { purpose: 'asc' }],
  });
  res.json({ success: true, data });
});

cabangRouter.post('/:id/rekening', async (req, res) => {
  const cabang = await prisma.cabangGereja.findUnique({ where: { id: req.params.id } });
  if (!cabang) throw NotFound('Cabang tidak ditemukan');
  const input = createCabangRekeningSchema.parse(req.body);
  const created = await prisma.cabangRekening.create({
    data: { ...input, cabangId: cabang.id },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'cabang_rekening',
    resourceId: created.id,
    resourceLabel: `${cabang.nama} · ${created.purpose} · ${created.bankNama} ${created.bankNomor}`,
    after: created,
  });
  res.status(201).json({ success: true, data: created });
});

cabangRouter.patch('/:id/rekening/:rekeningId', async (req, res) => {
  const before = await prisma.cabangRekening.findUnique({
    where: { id: req.params.rekeningId },
    include: { cabang: { select: { nama: true } } },
  });
  if (!before || before.cabangId !== req.params.id) {
    throw NotFound('Rekening tidak ditemukan');
  }
  const input = updateCabangRekeningSchema.parse(req.body);
  const updated = await prisma.cabangRekening.update({
    where: { id: before.id },
    data: input,
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'cabang_rekening',
    resourceId: updated.id,
    resourceLabel: `${before.cabang.nama} · ${updated.purpose}`,
    before,
    after: updated,
  });
  res.json({ success: true, data: updated });
});

cabangRouter.delete('/:id/rekening/:rekeningId', async (req, res) => {
  const before = await prisma.cabangRekening.findUnique({
    where: { id: req.params.rekeningId },
    include: { cabang: { select: { nama: true } } },
  });
  if (!before || before.cabangId !== req.params.id) {
    throw NotFound('Rekening tidak ditemukan');
  }
  await prisma.cabangRekening.delete({ where: { id: before.id } });
  await deleteCabangRekeningQris(before.id).catch(() => {});
  audit(req, {
    action: 'DELETE',
    resource: 'cabang_rekening',
    resourceId: before.id,
    resourceLabel: `${before.cabang.nama} · ${before.purpose}`,
    before,
  });
  res.status(204).end();
});

cabangRouter.post(
  '/:id/rekening/:rekeningId/qris',
  flexImageUpload(),
  async (req, res) => {
    if (!req.file) throw BadRequest('File foto wajib (field name: foto)');
    const rek = await prisma.cabangRekening.findUnique({
      where: { id: req.params.rekeningId },
    });
    if (!rek || rek.cabangId !== req.params.id) {
      throw NotFound('Rekening tidak ditemukan');
    }
    const qrisImageUrl = await saveCabangRekeningQris(rek.id, req.file.buffer);
    const updated = await prisma.cabangRekening.update({
      where: { id: rek.id },
      data: { qrisImageUrl },
      select: { id: true, qrisImageUrl: true },
    });
    audit(req, {
      action: 'UPLOAD_PHOTO',
      resource: 'cabang_rekening',
      resourceId: rek.id,
      resourceLabel: `QRIS ${rek.purpose}`,
      metadata: { kind: 'cabang-rekening-qris', size: req.file.size },
    });
    res.json({ success: true, data: updated });
  },
);

cabangRouter.delete('/:id/rekening/:rekeningId/qris', async (req, res) => {
  const rek = await prisma.cabangRekening.findUnique({
    where: { id: req.params.rekeningId },
  });
  if (!rek || rek.cabangId !== req.params.id) {
    throw NotFound('Rekening tidak ditemukan');
  }
  await deleteCabangRekeningQris(rek.id);
  await prisma.cabangRekening.update({
    where: { id: rek.id },
    data: { qrisImageUrl: null },
  });
  res.status(204).end();
});
