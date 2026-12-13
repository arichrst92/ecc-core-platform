/**
 * Laporan kehadiran — /admin/report
 *
 *   GET /ibadah          → ringkasan, tren mingguan, per pertemuan, daftar tamu
 *   GET /ibadah/export   → format=pdf (print view, "Powered by IDEA") | csv
 *   GET /event           → ringkasan, per event, daftar tamu
 *   GET /event/export    → format=pdf | csv
 *
 * Filter: cabangId, ibadahId / eventId, periode (last_7d … custom + from/to).
 * Akses: fulltimer, atau menu "laporan-ibadah" / "laporan-event" (baca).
 */
import { ibadahTeamReport, type TeamReport } from '../../lib/ibadah-team-report.js';
import { ibadahRetention, lastYearCompare, perCabangCompare, tamuJourney } from '../../lib/ibadah-exec.js';
import { eventGuestJourney, eventMoney, eventServants } from '../../lib/event-exec.js';
import { sendEventExport } from '../../lib/event-export.js';
import { Router, type Request, type Response } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import { BadRequest, Forbidden, Unauthorized } from '../../lib/errors.js';
import { resolveJemaatAccess } from '../../lib/menu-access.js';
import { generateOccurrences } from '../../lib/ibadah-occurrences.js';
import { occurrenceStart } from '../../lib/reservasi-window.js';
import { resolvePeriod, todayWib, ymd } from '../../lib/last-attendance.js';
import { esc, fmtTgl, sendCsv, sendPrintHtml, summaryCards } from '../../lib/print-report.js';
import { buildReviewReport, eventReviews, ibadahReviews } from '../../lib/service-review.js';
import { reviewSectionHtml } from '../../lib/service-review-html.js';
import { renderIbadahReportHtml } from '../../lib/ibadah-report-html.js';
import { renderEventReportHtml } from '../../lib/event-report-html.js';
import { buildIbadahVisual } from '../../lib/ibadah-visual.js';
import { ibadahVisualHtml } from '../../lib/visual-html.js';
import {
  CHECKIN_METHODS,
  METHOD_LABEL,
  buildEventReport,
  buildIbadahReport,
  buildOccupancy,
  occupancyPct,
  type MethodCount,
} from '../../lib/attendance-report.js';

export const reportRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_LABEL: Record<string, string> = {
  last_7d: '7 hari terakhir',
  this_week: 'Minggu ini',
  last_week: 'Minggu lalu',
  last_30d: '30 hari terakhir',
  this_month: 'Bulan ini',
  last_month: 'Bulan lalu',
  custom: 'Rentang tanggal',
};

async function assertAccess(req: Request, menuKey: string) {
  if (!req.user) throw Unauthorized();
  const access = await resolveJemaatAccess(req.user.jemaatId);
  if (!access.menuAccess[menuKey]?.canRead) throw Forbidden('Anda tidak punya akses ke laporan ini.');
}

function q(req: Request, k: string) {
  const v = req.query[k];
  return typeof v === 'string' && v ? v : undefined;
}

/** Periode laporan (default 30 hari terakhir). Maks 366 hari. */
function reportPeriod(req: Request) {
  const preset = q(req, 'periode') ?? 'last_30d';
  const p = resolvePeriod(preset, q(req, 'from'), q(req, 'to'));
  if (!p) throw BadRequest('Periode tidak valid.');
  if ((p.to.getTime() - p.from.getTime()) / 86_400_000 > 366) throw BadRequest('Rentang maksimal 366 hari.');
  return { ...p, preset };
}

async function namesOf(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await prisma.jemaat.findMany({ where: { id: { in: ids } }, select: { id: true, namaLengkap: true } });
  return new Map(rows.map((r) => [r.id, r.namaLengkap]));
}

// ============================================================
// IBADAH
// ============================================================

async function ibadahReportData(req: Request) {
  const period = reportPeriod(req);
  const cabangId = q(req, 'cabangId');
  const ibadahId = q(req, 'ibadahId');
  const kategoriId = q(req, 'kategoriIbadahId');
  const where: Prisma.IbadahWhereInput = {};
  if (cabangId && UUID_RE.test(cabangId)) where.cabangId = cabangId;
  if (ibadahId && UUID_RE.test(ibadahId)) where.id = ibadahId;
  if (kategoriId && UUID_RE.test(kategoriId)) where.kategoriIbadahId = kategoriId;

  const ibadahs = await prisma.ibadah.findMany({
    where,
    select: {
      requiresCheckout: true,
      id: true,
      nama: true,
      jamMulai: true,
      tipeJadwal: true,
      mingguKe: true,
      tanggalMulai: true,
      hari: true,
      isActive: true,
      isKidsIbadah: true,
      kapasitasSeat: true,
      cabang: { select: { id: true, nama: true, timezone: true } },
      kategoriIbadah: { select: { nama: true } },
    },
    orderBy: [{ nama: 'asc' }],
  });
  const ids = ibadahs.map((i) => i.id);

  // Pertemuan terjadwal di periode, s.d. hari ini (WIB), tanpa yang dibatalkan.
  const today = todayWib();
  const until = period.to.getTime() < today.getTime() ? period.to : today;
  const cancelled = ids.length
    ? await prisma.ibadahOccurrenceStatus.findMany({
        where: { ibadahId: { in: ids }, status: 'CANCELLED', tanggalIbadah: { gte: period.from, lte: period.to } },
        select: { ibadahId: true, tanggalIbadah: true },
      })
    : [];
  const cancelledSet = new Set(cancelled.map((c) => `${c.ibadahId}|${ymd(c.tanggalIbadah)}`));
  const scheduled = ibadahs
    .filter((i) => i.isActive)
    .flatMap((i) =>
      until.getTime() < period.from.getTime()
        ? []
        : generateOccurrences(i, period.from, until).map((dt) => ({ ibadahId: i.id, tanggal: ymd(dt) })),
    )
    .filter((o) => !cancelledSet.has(`${o.ibadahId}|${o.tanggal}`))
    // Pertemuan hari ini yang belum dimulai belum dihitung (bukan "tanpa kehadiran").
    .filter((o) => {
      if (o.tanggal !== ymd(today)) return true;
      const ib = ibadahs.find((i) => i.id === o.ibadahId);
      return !ib || occurrenceStart(o.tanggal, ib.jamMulai, ib.cabang?.timezone ?? undefined).getTime() <= Date.now();
    });

  const rows = ids.length
    ? await prisma.reservasi.findMany({
        where: { ibadahId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: period.from, lte: period.to } },
        select: {
          id: true,
          ibadahId: true,
          tanggalIbadah: true,
          checkinMethod: true,
          guestSource: true,
          invitedByJemaatId: true,
          checkedOutAt: true,
          pickedUpAt: true,
          jemaat: { select: { id: true, namaLengkap: true, noHp: true, noHpKontak: true, isTamu: true, tamuKategori: true, jenisKelamin: true, tanggalLahir: true } },
        },
      })
    : [];

  // Kunjungan pertama sepanjang waktu (semua ibadah) untuk tamu → tamu baru vs berulang.
  const guestIds = [...new Set(rows.filter((r) => r.jemaat.isTamu || r.guestSource).map((r) => r.jemaat.id))];
  const firstRows = guestIds.length
    ? await prisma.reservasi.groupBy({
        by: ['jemaatId'],
        where: { jemaatId: { in: guestIds }, status: 'JOIN' },
        _min: { tanggalIbadah: true },
      })
    : [];
  const firstVisit = new Map(
    firstRows.filter((f) => f._min.tanggalIbadah).map((f) => [f.jemaatId, f._min.tanggalIbadah!]),
  );

  const report = buildIbadahReport(scheduled, rows, firstVisit, period.from);
  const inviterNames = await namesOf([...new Set(report.guests.flatMap((g) => g.inviterIds))]);
  const ibadahById = new Map(ibadahs.map((i) => [i.id, i]));
  const ibadahLabel = (id: string) => {
    const i = ibadahById.get(id);
    return i
      ? { id, nama: i.nama, jamMulai: i.jamMulai, cabang: i.cabang?.nama ?? null, isKidsIbadah: i.isKidsIbadah, kapasitasSeat: i.kapasitasSeat }
      : { id, nama: '—', jamMulai: '', cabang: null, isKidsIbadah: false, kapasitasSeat: null };
  };
  // Okupansi memakai jumlah seat saat ini (pendataan saja, tidak membatasi check-in).
  const seatById = new Map(ibadahs.map((i) => [i.id, i.kapasitasSeat]));
  const occ = buildOccupancy(report.occurrences, seatById);
  const scopeCabangId = cabangId && UUID_RE.test(cabangId) ? cabangId : ibadahId ? (ibadahs[0]?.cabang?.id ?? null) : null;
  const kidsIds = new Set(ibadahs.filter((i) => i.isKidsIbadah).map((i) => i.id));
  const kidsOnly = ibadahs.length > 0 && kidsIds.size === ibadahs.length;
  const kids = kidsIds.size
    ? await kidsReport({
        ibadahs: ibadahs.filter((i) => kidsIds.has(i.id)),
        // Pelayan CKids (hadir otomatis "Pelayanan", 2026-12) bukan anak → tidak dihitung.
        rows: rows.filter((r) => kidsIds.has(r.ibadahId) && r.checkinMethod !== 'PELAYAN'),
        report,
        cabangId: scopeCabangId,
      })
    : null;
  const insights = await ibadahInsights({
    ids,
    ibadahs,
    period,
    cabangId: scopeCabangId,
    kidsOnly,
    rows,
    report,
    seatById,
    occ,
    ibadahLabel,
  });

  // Informasi eksekutif (retensi, perjalanan tamu, per cabang, tahun lalu). Gagal → laporan tetap jadi.
  const safe = async <T,>(f: () => Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch {
      return null;
    }
  };
  const nameOfIbadah = (id: string) => {
    const l = ibadahLabel(id);
    return `${l.nama}${l.jamMulai ? ` ${l.jamMulai}` : ''}`;
  };
  const [retensi, tamuPerjalanan, tahunLalu, perCabang] = await Promise.all([
    safe(() => ibadahRetention(ids, period, nameOfIbadah)),
    safe(() => tamuJourney([...new Set(report.guests.map((g) => g.id))], period.to)),
    safe(() => lastYearCompare(ids, period, rows)),
    scopeCabangId
      ? Promise.resolve([])
      : safe(() =>
          perCabangCompare({
            ibadahs,
            rows,
            prev: { from: new Date(`${insights.prev.from}T00:00:00.000Z`), to: new Date(`${insights.prev.to}T00:00:00.000Z`) },
            ids,
            occupancy: occ.perIbadah,
            kidsOnly,
            kidsBirthLimit: kidsBirthLimit(),
          }),
        ),
  ]);

  // Tim pelayanan (penugasan ibadah) per pertemuan. Gagal → laporan tetap jadi.
  let tim: TeamReport | null = null;
  try {
    tim = await ibadahTeamReport(ids, period, report.occurrences, rows, report.summary.totalHadir);
  } catch {
    tim = null;
  }

  // Ulasan jemaat (rating 1–5 + komentar) untuk pertemuan di periode.
  const rvRaw = buildReviewReport(await ibadahReviews(ids, period.from, period.to), (r) => r.ibadahId);
  const ibLbl = (id: string | null) => {
    const l = id ? ibadahLabel(id) : null;
    return l ? `${l.nama}${l.jamMulai ? ` ${l.jamMulai}` : ''}${l.cabang ? ` · ${l.cabang}` : ''}` : '—';
  };
  const reviews = {
    overall: rvRaw.overall,
    perItem: rvRaw.perKey.map((p) => ({ ...p, label: ibLbl(p.key) })),
    comments: rvRaw.comments.map((c) => ({ ...c, label: ibLbl(c.ibadahId) })),
  };

  return {
    period: { from: ymd(period.from), to: ymd(period.to), preset: period.preset, label: PERIOD_LABEL[period.preset] ?? '' },
    ibadahIds: ids,
    reviews,
    summary: { ...report.summary, okupansi: occ.overall },
    insights,
    kids,
    tim,
    retensi,
    tamuPerjalanan,
    tahunLalu,
    perCabang: perCabang ?? [],
    trend: report.trend,
    occurrences: report.occurrences.map((o) => ({
      ...o,
      ibadah: ibadahLabel(o.ibadahId),
      seat: seatById.get(o.ibadahId) ?? null,
      okupansi: o.total > 0 ? occupancyPct(o.total, seatById.get(o.ibadahId)) : null,
    })),
    occupancy: occ.perIbadah.map((x) => ({ ...x, ibadah: ibadahLabel(x.ibadahId) })),
    guests: report.guests.map((g) => ({
      ...g,
      ibadah: g.ibadahIds.map((id) => ibadahLabel(id).nama),
      inviters: g.inviterIds.map((id) => inviterNames.get(id) ?? '—'),
    })),
    filters: {
      cabang: cabangId ? (ibadahs[0]?.cabang?.nama ?? null) : null,
      ibadah: ibadahId ? (ibadahs[0]?.nama ?? null) : null,
      kategori: kategoriId ? (ibadahs[0]?.kategoriIbadah?.nama ?? null) : null,
      kidsOnly,
    },
  };
}

// ------------------------------------------------------------
// Insight eksekutif laporan ibadah: perbandingan periode sebelumnya,
// jangkauan jemaat, frekuensi hadir, ringkasan per ibadah, pertemuan
// tertinggi/terendah.
// ------------------------------------------------------------
/** Lahir pada/setelah tanggal ini = usia ≤13 tahun (batas CKids). */
function kidsBirthLimit(today = new Date()): Date {
  return new Date(Date.UTC(today.getUTCFullYear() - 14, today.getUTCMonth(), today.getUTCDate() + 1));
}

const KIDS_AGE = [
  { label: 'Balita (0–3)', min: 0, max: 3 },
  { label: 'Prasekolah (4–6)', min: 4, max: 6 },
  { label: 'SD kecil (7–9)', min: 7, max: 9 },
  { label: 'SD besar (10–13)', min: 10, max: 13 },
  { label: 'Di atas 13', min: 14, max: 200 },
];

/** Data khusus ibadah anak (CKids) dalam cakupan laporan. */
async function kidsReport(a: {
  ibadahs: { id: string; nama: string; jamMulai: string; requiresCheckout: boolean }[];
  rows: {
    id: string;
    ibadahId: string;
    tanggalIbadah: Date;
    guestSource: string | null;
    checkedOutAt: Date | null;
    pickedUpAt: Date | null;
    jemaat: { id: string; isTamu: boolean; jenisKelamin: 'L' | 'P' | null; tanggalLahir: Date | null };
  }[];
  report: ReturnType<typeof buildIbadahReport>;
  cabangId: string | null;
}) {
  const today = new Date();
  const ageOf = (d: Date) => {
    let x = today.getFullYear() - d.getFullYear();
    const m = today.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < d.getDate())) x -= 1;
    return x;
  };
  const anak = new Map<string, (typeof a.rows)[number]['jemaat']>();
  for (const r of a.rows) anak.set(r.jemaat.id, r.jemaat);
  const usia = KIDS_AGE.map((g) => ({ label: g.label, count: 0 }));
  let tanpaUsia = 0;
  let L = 0;
  let P = 0;
  for (const j of anak.values()) {
    if (j.jenisKelamin === 'L') L++;
    else if (j.jenisKelamin === 'P') P++;
    if (!j.tanggalLahir) tanpaUsia++;
    else {
      const age = ageOf(j.tanggalLahir);
      const idx = KIDS_AGE.findIndex((g) => age >= g.min && age <= g.max);
      if (idx >= 0) usia[idx]!.count++;
    }
  }
  const checkoutIbadah = new Set(a.ibadahs.filter((i) => i.requiresCheckout).map((i) => i.id));
  const wajib = a.rows.filter((r) => checkoutIbadah.has(r.ibadahId));
  const occ = new Set(a.rows.map((r) => `${r.ibadahId}|${ymd(r.tanggalIbadah)}`));
  const [anakTerdaftar, poin] = await Promise.all([
    prisma.jemaat.count({
      where: { isActive: true, isTamu: false, tanggalLahir: { gte: kidsBirthLimit() }, ...(a.cabangId ? { cabangId: a.cabangId } : {}) },
    }),
    a.rows.length
      ? prisma.pointTransaction.aggregate({
          where: { source: 'KEHADIRAN_KIDS', referenceId: { in: a.rows.map((r) => r.id) } },
          _sum: { amount: true },
        })
      : Promise.resolve({ _sum: { amount: 0 } }),
  ]);
  const perIbadah = a.ibadahs
    .map((i) => {
      const rs = a.rows.filter((r) => r.ibadahId === i.id);
      const o = new Set(rs.map((r) => ymd(r.tanggalIbadah)));
      return {
        nama: i.nama,
        jamMulai: i.jamMulai,
        kehadiran: rs.length,
        anakUnik: new Set(rs.map((r) => r.jemaat.id)).size,
        pertemuan: o.size,
        rataRata: o.size ? Math.round((rs.length / o.size) * 10) / 10 : 0,
        wajibCheckout: i.requiresCheckout,
      };
    })
    .sort((x, y) => y.kehadiran - x.kehadiran);
  return {
    ibadah: a.ibadahs.map((i) => i.nama),
    kehadiran: a.rows.length,
    anakHadirUnik: anak.size,
    anakTerdaftar,
    jangkauanPct: anakTerdaftar ? Math.round((anak.size * 1000) / anakTerdaftar) / 10 : 0,
    pertemuan: occ.size,
    rataRataPerPertemuan: occ.size ? Math.round((a.rows.length / occ.size) * 10) / 10 : 0,
    tamuAnak: new Set(a.rows.filter((r) => r.jemaat.isTamu || r.guestSource).map((r) => r.jemaat.id)).size,
    gender: { L, P, tanpa: anak.size - L - P },
    usia,
    tanpaUsia,
    checkout: {
      wajib: wajib.length,
      sudahCheckout: wajib.filter((r) => r.checkedOutAt).length,
      dijemput: wajib.filter((r) => r.pickedUpAt).length,
      belum: wajib.filter((r) => !r.checkedOutAt && !r.pickedUpAt).length,
    },
    poinDiberikan: poin._sum.amount ?? 0,
    perIbadah,
  };
}

const growthPct = (cur: number, prev: number): number | null =>
  prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;

async function ibadahInsights(a: {
  ids: string[];
  ibadahs: { id: string; isActive: boolean }[];
  period: { from: Date; to: Date };
  cabangId: string | null;
  /** Semua ibadah dalam cakupan = ibadah anak → jangkauan dihitung dari anak ≤13 th. */
  kidsOnly: boolean;
  rows: { ibadahId: string; tanggalIbadah: Date; guestSource: string | null; jemaat: { id: string; isTamu: boolean } }[];
  report: ReturnType<typeof buildIbadahReport>;
  seatById: Map<string, number | null>;
  occ: ReturnType<typeof buildOccupancy>;
  ibadahLabel: (id: string) => { id: string; nama: string; jamMulai: string; cabang: string | null; isKidsIbadah: boolean };
}) {
  const { ids, period, report } = a;
  const DAY = 86_400_000;
  const len = Math.round((period.to.getTime() - period.from.getTime()) / DAY) + 1;
  const prevTo = new Date(period.from.getTime() - DAY);
  const prevFrom = new Date(period.from.getTime() - len * DAY);
  const isGuest = (r: { guestSource: string | null; jemaat: { isTamu: boolean } }) => r.jemaat.isTamu || !!r.guestSource;

  const [prevRows, jemaatAktif] = await Promise.all([
    ids.length
      ? prisma.reservasi.findMany({
          where: { ibadahId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: prevFrom, lte: prevTo } },
          select: { ibadahId: true, tanggalIbadah: true, guestSource: true, jemaat: { select: { id: true, isTamu: true } } },
        })
      : Promise.resolve([]),
    prisma.jemaat.count({
      where: {
        isActive: true,
        isTamu: false,
        ...(a.cabangId ? { cabangId: a.cabangId } : {}),
        ...(a.kidsOnly ? { tanggalLahir: { gte: kidsBirthLimit() } } : {}),
      },
    }),
  ]);

  const summarize = (rs: typeof prevRows) => {
    const occ = new Set(rs.map((r) => `${r.ibadahId}|${ymd(r.tanggalIbadah)}`));
    const jem = new Set(rs.filter((r) => !isGuest(r)).map((r) => r.jemaat.id));
    const tam = new Set(rs.filter(isGuest).map((r) => r.jemaat.id));
    return {
      totalHadir: rs.length,
      uniqueJemaat: jem.size,
      uniqueTamu: tam.size,
      pertemuan: occ.size,
      rataRata: occ.size ? Math.round((rs.length / occ.size) * 10) / 10 : 0,
    };
  };
  const cur = summarize(a.rows);
  const prev = summarize(prevRows);

  // Frekuensi hadir jemaat (bukan tamu) di periode.
  const freq = new Map<string, number>();
  for (const r of a.rows) if (!isGuest(r)) freq.set(r.jemaat.id, (freq.get(r.jemaat.id) ?? 0) + 1);
  const buckets = [
    { label: '1 kali', min: 1, max: 1, count: 0 },
    { label: '2–3 kali', min: 2, max: 3, count: 0 },
    { label: '4–7 kali', min: 4, max: 7, count: 0 },
    { label: '8 kali atau lebih', min: 8, max: Infinity, count: 0 },
  ];
  for (const c of freq.values()) buckets.find((b) => c >= b.min && c <= b.max)!.count++;

  // Ringkasan per ibadah.
  const per = new Map<string, { terjadwal: number; pertemuan: number; total: number; jemaat: number; tamu: number; tamuBaru: number; puncak: number }>();
  for (const o of report.occurrences) {
    const x = per.get(o.ibadahId) ?? { terjadwal: 0, pertemuan: 0, total: 0, jemaat: 0, tamu: 0, tamuBaru: 0, puncak: 0 };
    x.terjadwal++;
    if (o.total > 0) x.pertemuan++;
    x.total += o.total;
    x.jemaat += o.jemaat;
    x.tamu += o.tamu;
    x.tamuBaru += o.tamuBaru;
    x.puncak = Math.max(x.puncak, o.total);
    per.set(o.ibadahId, x);
  }
  const prevPer = new Map<string, number>();
  for (const r of prevRows) prevPer.set(r.ibadahId, (prevPer.get(r.ibadahId) ?? 0) + 1);
  const occById = new Map(a.occ.perIbadah.map((o) => [o.ibadahId, o]));
  const perIbadah = [...per.entries()]
    .map(([id, x]) => ({
      ibadah: a.ibadahLabel(id),
      ...x,
      rataRata: x.pertemuan ? Math.round((x.total / x.pertemuan) * 10) / 10 : 0,
      seat: a.seatById.get(id) ?? null,
      okupansi: occById.get(id)?.rataOkupansi ?? null,
      growth: growthPct(x.total, prevPer.get(id) ?? 0),
    }))
    .sort((p, q2) => q2.total - p.total);

  const held = report.occurrences.filter((o) => o.total > 0);
  const toOcc = (o: (typeof held)[number]) => ({ ibadah: a.ibadahLabel(o.ibadahId).nama, jam: a.ibadahLabel(o.ibadahId).jamMulai, tanggal: o.tanggal, total: o.total });
  const tamuBaru = report.guests.filter((g) => g.isBaru).length;

  return {
    prev: { from: ymd(prevFrom), to: ymd(prevTo), ...prev },
    growth: {
      totalHadir: growthPct(cur.totalHadir, prev.totalHadir),
      uniqueJemaat: growthPct(cur.uniqueJemaat, prev.uniqueJemaat),
      uniqueTamu: growthPct(cur.uniqueTamu, prev.uniqueTamu),
      rataRata: growthPct(cur.rataRata, prev.rataRata),
    },
    jangkauan: {
      jemaatAktif,
      hadirUnik: cur.uniqueJemaat,
      pct: jemaatAktif ? Math.round((cur.uniqueJemaat * 1000) / jemaatAktif) / 10 : 0,
      belumHadir: Math.max(0, jemaatAktif - cur.uniqueJemaat),
    },
    frekuensi: buckets.map((b) => ({ label: b.label, count: b.count })),
    tamu: { baru: tamuBaru, berulang: report.guests.length - tamuBaru, total: report.guests.length },
    perIbadah,
    tertinggi: [...held].sort((p, q2) => q2.total - p.total).slice(0, 3).map(toOcc),
    terendah: [...held].sort((p, q2) => p.total - q2.total).slice(0, 3).map(toOcc),
    pertemuanTanpaKehadiran: report.occurrences.length - held.length,
  };
}

const pctTxt = (p: number) => `${p.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
/** Sel % okupansi untuk PDF; > 100% ditandai merah (overflow). */
const pctCell = (p: number | null) =>
  p == null ? '<span class="muted">—</span>' : p > 100 ? `<span style="color:#dc2626;font-weight:700">${pctTxt(p)}</span>` : pctTxt(p);

reportRouter.get('/ibadah', async (req, res) => {
  await assertAccess(req, 'laporan-ibadah');
  res.json({ success: true, data: await ibadahReportData(req) });
});

/** Label ibadah dari data laporan (untuk tabel tim pelayanan di Excel). */
function ibadahLabelOf(d: Awaited<ReturnType<typeof ibadahReportData>>, id: string) {
  const o = d.occurrences.find((x) => x.ibadahId === id);
  return o?.ibadah ?? { nama: '—', jamMulai: '', cabang: null as string | null };
}

reportRouter.get('/ibadah/export', async (req, res) => {
  await assertAccess(req, 'laporan-ibadah');
  const d = await ibadahReportData(req);
  const format = (q(req, 'format') ?? 'pdf').toLowerCase();
  if (format === 'csv') {
    const ins = d.insights;
    const g = (v: number | null) => (v == null ? '' : v);
    const lines = [
      ['LAPORAN IBADAH', d.filters.cabang ?? 'Semua cabang', d.filters.kategori ? `Kategori ${d.filters.kategori}` : 'Semua kategori', d.filters.ibadah ?? 'Semua ibadah'],
      ['Periode', `${d.period.from} s.d. ${d.period.to}`, `Pembanding: ${ins.prev.from} s.d. ${ins.prev.to}`],
      [],
      ['RINGKASAN', 'Periode ini', 'Periode lalu', 'Perubahan (%)'],
      ['Total kehadiran', d.summary.totalHadir, ins.prev.totalHadir, g(ins.growth.totalHadir)],
      ['Jemaat hadir (unik)', d.summary.uniqueJemaat, ins.prev.uniqueJemaat, g(ins.growth.uniqueJemaat)],
      ['Tamu (unik)', d.summary.uniqueTamu, ins.prev.uniqueTamu, g(ins.growth.uniqueTamu)],
      ['Rata-rata hadir / pertemuan', d.summary.rataRata, ins.prev.rataRata, g(ins.growth.rataRata)],
      ['Pertemuan ada kehadiran / terjadwal', `${d.summary.pertemuanAdaKehadiran}/${d.summary.pertemuan}`, ins.prev.pertemuan, ''],
      ['Tamu baru', ins.tamu.baru, '', ''],
      ['Tamu berulang', ins.tamu.berulang, '', ''],
      ['Tamu New Comer', d.summary.tamuKategori.NEW_COMER, '', ''],
      ['Tamu Visitor', d.summary.tamuKategori.VISITOR, '', ''],
      ['Okupansi rata-rata (%)', d.summary.okupansi.rataOkupansi ?? '', '', ''],
      [],
      ...(d.tahunLalu
        ? [
            ['PEMBANDING TAHUN LALU', 'Periode ini', `Tahun lalu (${d.tahunLalu.from} s.d. ${d.tahunLalu.to})`, 'Perubahan (%)'],
            ['Total kehadiran', d.summary.totalHadir, d.tahunLalu.totalHadir, g(d.tahunLalu.growth.totalHadir)],
            ['Jemaat hadir (unik)', d.summary.uniqueJemaat, d.tahunLalu.uniqueJemaat, g(d.tahunLalu.growth.uniqueJemaat)],
            ['Tamu (unik)', d.summary.uniqueTamu, d.tahunLalu.uniqueTamu, g(d.tahunLalu.growth.uniqueTamu)],
            ['Rata-rata hadir / pertemuan', d.summary.rataRata, d.tahunLalu.rataRata, g(d.tahunLalu.growth.rataRata)],
            [],
          ]
        : []),
      ...(d.perCabang.length
        ? [
            ['PERBANDINGAN CABANG'],
            ['Cabang', 'Total hadir', 'vs periode lalu (%)', 'Jemaat hadir (unik)', 'Jemaat aktif', 'Jangkauan (%)', 'Tamu (unik)', 'Pertemuan', 'Rata-rata / pertemuan', 'Okupansi (%)'],
            ...d.perCabang.map((c) => [c.nama, c.totalHadir, g(c.growth), c.uniqueJemaat, c.jemaatAktif, c.jangkauan ?? '', c.uniqueTamu, c.pertemuan, c.rataRata, c.okupansi ?? '']),
            [],
          ]
        : []),
      ...(d.retensi
        ? [
            ['RETENSI JEMAAT', 'Jumlah', 'Catatan'],
            ['Jemaat rutin', d.retensi.rutin, `hadir ≥ ${d.retensi.minHadir}× pada ${d.retensi.jendelaDasar.from} s.d. ${d.retensi.jendelaDasar.to}`],
            ['Masih hadir 4 minggu terakhir', d.retensi.tetapHadir, `${d.retensi.jendelaBaru.from} s.d. ${d.retensi.jendelaBaru.to}`],
            ['Mulai jarang hadir', d.retensi.mulaiJarang, d.retensi.persenMulaiJarang == null ? '' : `${d.retensi.persenMulaiJarang}% dari jemaat rutin`],
            ['Pertama kali hadir di periode ini', d.retensi.pertamaKali, 'jemaat (bukan tamu)'],
            [],
          ]
        : []),
      ...(d.tamuPerjalanan && d.tamuPerjalanan.tamu
        ? [
            ['PERJALANAN TAMU (status sekarang)', 'Jumlah'],
            ['Tamu hadir di periode', d.tamuPerjalanan.tamu],
            ['Datang lagi (≥ 2 kali)', d.tamuPerjalanan.datangLagi],
            ['Sudah dihubungi / masuk homecell', d.tamuPerjalanan.dihubungi],
            ['Sudah jadi jemaat', d.tamuPerjalanan.jadiJemaat],
            ['Jadi jemaat & aktif di Els App', d.tamuPerjalanan.aktifApp],
            ...d.tamuPerjalanan.perKategori.map((k) => [`${k.kategori}: tamu / jadi jemaat`, `${k.tamu} / ${k.jadiJemaat}`]),
            [],
          ]
        : []),
      ['JANGKAUAN JEMAAT', 'Jemaat'],
      ['Jemaat aktif', ins.jangkauan.jemaatAktif],
      ['Hadir minimal sekali', ins.jangkauan.hadirUnik],
      ['Hadir (% jemaat aktif)', ins.jangkauan.pct],
      ['Belum hadir', ins.jangkauan.belumHadir],
      [],
      ['FREKUENSI HADIR JEMAAT', 'Jemaat'],
      ...ins.frekuensi.map((f) => [f.label, f.count]),
      [],
      ['CARA CHECK-IN', 'Jumlah'],
      ...CHECKIN_METHODS.map((m) => [METHOD_LABEL[m], d.summary.methods[m]]),
      [],
      ['RINGKASAN PER IBADAH'],
      ['Ibadah', 'Jam', 'Cabang', 'Pertemuan (ada kehadiran)', 'Terjadwal', 'Total hadir', 'Jemaat', 'Tamu', 'Tamu baru', 'Rata-rata', 'Puncak', 'Seat', 'Okupansi (%)', 'vs periode lalu (%)'],
      ...ins.perIbadah.map((p) => [
        p.ibadah.nama,
        p.ibadah.jamMulai,
        p.ibadah.cabang ?? '',
        p.pertemuan,
        p.terjadwal,
        p.total,
        p.jemaat,
        p.tamu,
        p.tamuBaru,
        p.rataRata,
        p.puncak,
        p.seat ?? '',
        p.okupansi ?? '',
        g(p.growth),
      ]),
      [],
      ['KEHADIRAN TERTINGGI', 'Tanggal', 'Hadir'],
      ...ins.tertinggi.map((o) => [`${o.ibadah} ${o.jam}`, o.tanggal, o.total]),
      ['KEHADIRAN TERENDAH', 'Tanggal', 'Hadir'],
      ...ins.terendah.map((o) => [`${o.ibadah} ${o.jam}`, o.tanggal, o.total]),
      [],
      ...(d.kids
        ? [
            ['IBADAH ANAK (CKIDS)', 'Nilai', 'Catatan'],
            ['Ibadah anak', d.kids.ibadah.join('; '), ''],
            ['Kehadiran anak', d.kids.kehadiran, `${d.kids.pertemuan} pertemuan`],
            ['Anak hadir (unik)', d.kids.anakHadirUnik, `${d.kids.jangkauanPct}% dari ${d.kids.anakTerdaftar} anak terdaftar (≤13 th)`],
            ['Rata-rata hadir / pertemuan', d.kids.rataRataPerPertemuan, ''],
            ['Tamu anak (unik)', d.kids.tamuAnak, ''],
            ['Laki-laki / Perempuan', `${d.kids.gender.L} / ${d.kids.gender.P}`, d.kids.gender.tanpa ? `${d.kids.gender.tanpa} belum diisi` : ''],
            ...d.kids.usia.map((u) => [`Usia ${u.label}`, u.count, '']),
            ['Tanggal lahir belum diisi', d.kids.tanpaUsia, ''],
            ['Kehadiran wajib checkout', d.kids.checkout.wajib, ''],
            ['Sudah checkout', d.kids.checkout.sudahCheckout, ''],
            ['Sudah dijemput (kode jemput)', d.kids.checkout.dijemput, ''],
            ['Belum checkout / dijemput', d.kids.checkout.belum, ''],
            ['Poin kehadiran diberikan', d.kids.poinDiberikan, ''],
            ['Per ibadah anak', 'Kehadiran', 'Anak unik', 'Pertemuan', 'Rata-rata'],
            ...d.kids.perIbadah.map((p) => [`${p.nama} ${p.jamMulai}`, p.kehadiran, p.anakUnik, p.pertemuan, p.rataRata]),
            [],
          ]
        : []),
      ...(d.tim && d.tim.perPelayanan.length
        ? [
            ['TIM PELAYANAN', 'Nilai', 'Catatan'],
            ['Tim pelayanan terlibat', d.tim.tim, ''],
            ['Petugas (orang berbeda)', d.tim.petugas, ''],
            ['Tugas (1 orang × 1 pertemuan)', d.tim.tugas, `${d.tim.perPertemuan ?? ''} per pertemuan (${d.tim.pertemuan} pertemuan ada tim)`],
            ['Pelayan dihitung hadir (orang berbeda)', d.tim.petugas, 'semua pelayan yang ditugaskan (dikonfirmasi koordinator)'],
            ['Tugas pelayan (1 orang × 1 pertemuan × 1 pelayanan)', d.tim.tugas, 'orang yang melayani di 2 pelayanan / 2 ibadah = 2 tugas'],
            ['Pelayan yang juga check-in', d.tim.kehadiranPetugas, `sudah termasuk di ${d.summary.totalHadir} hadir (check-in)`],
            ['Pelayan tanpa check-in', d.tim.pelayanTanpaCheckin, ''],
            ['Total di lokasi', d.tim.totalDiLokasi, 'hadir (check-in) + pelayan tanpa check-in'],
            ['Jemaat + tamu per 1 petugas', d.tim.jemaatPerPetugas ?? '', ''],
            ['Pelayanan', 'Petugas', 'Tugas (dihitung hadir)', 'Pertemuan', 'Per pertemuan', 'Pertemuan tanpa petugas'],
            ...d.tim.perPelayanan.map((p) => [p.nama, p.petugas, p.tugas, p.pertemuan, p.perPertemuan ?? '', p.kosong]),
            [],
            ['PELAYAN PER IBADAH PER MINGGU (orang berbeda; tanggal = hari Minggu, pekan Senin–Minggu; baris Total = orang berbeda di semua ibadah pekan itu)'],
            ['Ibadah', 'Jam', 'Cabang', ...d.tim.perMinggu.weeks, 'Total'],
            ...d.tim.perMinggu.rows.map((r) => {
              const l = ibadahLabelOf(d, r.ibadahId);
              return [l.nama, l.jamMulai, l.cabang ?? '', ...d.tim!.perMinggu.weeks.map((w) => r.cells[w]?.pelayan ?? ''), r.total];
            }),
            ['Total', '', '', ...d.tim.perMinggu.weeks.map((w) => d.tim!.perMinggu.totalPerWeek[w] ?? 0), d.tim.perMinggu.rows.reduce((a, r) => a + r.total, 0)],
            [],
            ['PELAYAN PER MINGGU PER PELAYANAN'],
            ['Minggu', 'Ibadah', 'Jam', 'Cabang', 'Pelayanan', 'Pelayan (dihitung hadir)'],
            ...d.tim.perMingguPelayanan.map((x) => {
              const l = ibadahLabelOf(d, x.ibadahId);
              return [x.week, l.nama, l.jamMulai, l.cabang ?? '', x.pelayanan, x.pelayan];
            }),
            [],
            ['DAFTAR PETUGAS', 'Nama', 'Peran', 'Tugas (dihitung hadir)'],
            ...d.tim.daftar.map((x) => [x.pelayanan, x.nama, x.peran, x.tugas]),
            [],
          ]
        : []),
      ['TREN MINGGUAN (tanggal hari Minggu; pekan Senin–Minggu)', 'Jemaat', 'Tamu', 'Total'],
      ...d.trend.map((t) => [t.week, t.jemaat, t.tamu, t.jemaat + t.tamu]),
      [],
      ['OKUPANSI PER IBADAH'],
      ['Ibadah', 'Jam', 'Cabang', 'Seat', 'Pertemuan', 'Rata-rata hadir', 'Rata-rata okupansi (%)', 'Puncak hadir', 'Puncak okupansi (%)', 'Pertemuan melebihi seat'],
      ...d.occupancy.map((x) => [
        x.ibadah.nama,
        x.ibadah.jamMulai,
        x.ibadah.cabang ?? '',
        x.seat ?? '',
        x.pertemuan,
        x.rataHadir,
        x.rataOkupansi ?? '',
        x.puncakHadir,
        x.puncakOkupansi ?? '',
        x.melebihi,
      ]),
      [],
      ['PER PERTEMUAN'],
      ['Tanggal', 'Ibadah', 'Jam', 'Cabang', 'Total hadir', 'Seat', 'Okupansi (%)', 'Jemaat', 'Tamu', 'Tamu baru', ...CHECKIN_METHODS.map((m) => METHOD_LABEL[m]), 'Pelayan (dihitung hadir)'],
      ...d.occurrences.map((o) => [
        o.tanggal,
        o.ibadah.nama,
        o.ibadah.jamMulai,
        o.ibadah.cabang ?? '',
        o.total,
        o.seat ?? '',
        o.okupansi ?? '',
        o.jemaat,
        o.tamu,
        o.tamuBaru,
        ...CHECKIN_METHODS.map((m) => o.methods[m]),
        d.tim?.perPertemuanMap[`${o.ibadahId}|${o.tanggal}`]?.pelayan ?? '',
      ]),
      [],
      ['ULASAN JEMAAT', 'Jumlah', 'Rata-rata (1–5)', 'Komentar'],
      ['Semua ibadah', d.reviews.overall.count, d.reviews.overall.avg ?? '', d.reviews.overall.withComment],
      ...d.reviews.perItem.map((p) => [p.label, p.count, p.avg ?? '', p.withComment]),
      ['Sebaran bintang', '5★', '4★', '3★', '2★', '1★'],
      ['', ...[5, 4, 3, 2, 1].map((k) => d.reviews.overall.dist[k - 1])],
      ['Komentar', 'Tanggal', 'Rating', 'Ibadah', 'Nama'],
      ...d.reviews.comments.map((c) => [c.komentar ?? '', c.tanggal ?? '', c.rating, c.label, c.nama]),
      [],
      ...(d.retensi && d.retensi.daftar.length
        ? [
            ['JEMAAT MULAI JARANG HADIR (untuk tindak lanjut)'],
            ['Nama', 'No HP', 'Cabang', `Hadir ${d.retensi.jendelaDasar.from} s.d. ${d.retensi.jendelaDasar.to}`, 'Terakhir hadir', 'Ibadah terakhir'],
            ...d.retensi.daftar.map((x) => [x.nama, x.noHp ?? '', x.cabang ?? '', x.kaliHadir, x.terakhir, x.ibadahTerakhir ?? '']),
            [],
          ]
        : []),
      ['DAFTAR TAMU'],
      ['Nama', 'No HP', 'Kategori', 'Status', 'Kunjungan (periode)', 'Kunjungan pertama', 'Kunjungan terakhir', 'Ibadah', 'Dibawa oleh', 'Walk-in'],
      ...d.guests.map((g) => [
        g.namaLengkap,
        g.noHp ?? '',
        KATEGORI_LABEL[g.kategori],
        g.isBaru ? 'Baru' : 'Berulang',
        g.kunjungan,
        g.kunjunganPertama ?? '',
        g.kunjunganTerakhir,
        g.ibadah.join('; '),
        g.inviters.join('; '),
        g.walkIn ? 'Ya' : '',
      ]),
    ];
    return sendCsv(res, `laporan-ibadah-${d.period.from}_${d.period.to}.csv`, lines);
  }
  const isMobileUa = /mobi|android|iphone|ipad|ipod/.test((req.get('user-agent') ?? '').toLowerCase());
  // Visualisasi Daftar & Absen (gabungan pertemuan di periode). Gagal → laporan tetap jadi.
  let visualHtml = '';
  try {
    if (d.ibadahIds.length) {
      visualHtml = ibadahVisualHtml(
        await buildIbadahVisual(d.ibadahIds, new Date(`${d.period.from}T00:00:00.000Z`), new Date(`${d.period.to}T00:00:00.000Z`)),
      );
    }
  } catch {
    visualHtml = '';
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderIbadahReportHtml(d, { isMobileUa, visualHtml }));
});

// ============================================================
// EVENT
// ============================================================

async function eventReportData(req: Request) {
  const eventId = q(req, 'eventId');
  const cabangId = q(req, 'cabangId');
  const period = eventId && UUID_RE.test(eventId) ? null : reportPeriod(req);
  const where: Prisma.EventWhereInput = {};
  if (eventId && UUID_RE.test(eventId)) where.id = eventId;
  if (cabangId && UUID_RE.test(cabangId)) where.cabangId = cabangId;
  if (period) {
    // Event yang berlangsung (sebagian) di periode.
    const toEnd = new Date(period.to.getTime() + 86_400_000 - 1);
    where.AND = [
      { tanggalMulai: { lte: toEnd } },
      { OR: [{ tanggalSelesai: { gte: period.from } }, { tanggalSelesai: null, tanggalMulai: { gte: period.from } }] },
    ];
  }
  const events = await prisma.event.findMany({
    where,
    orderBy: { tanggalMulai: 'desc' },
    take: 500,
    select: {
      id: true,
      judul: true,
      tanggalMulai: true,
      tanggalSelesai: true,
      jamMulai: true,
      butuhKehadiran: true,
      allowSelfCheckin: true,
      tipeBayar: true,
      quotaPeserta: true,
      cabang: { select: { nama: true } },
    },
  });
  const ids = events.map((e) => e.id);
  const todayStart = todayWib();
  const rows = ids.length
    ? await prisma.eventParticipation.findMany({
        where: { eventId: { in: ids } },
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
  // % hadir hanya untuk event yang mencatat kehadiran & sudah dimulai.
  const nowTs = Date.now();
  const tracked = new Set(events.filter((e) => e.butuhKehadiran && e.tanggalMulai.getTime() <= nowTs).map((e) => e.id));
  // Total pendaftar = tidak batal + Auto Ketidakhadiran; % hadir dibanding kuota (2026-12, sama dengan detail event).
  const report = buildEventReport(ids, rows, tracked, new Map(events.map((e) => [e.id, e.quotaPeserta])));
  const rvRaw = buildReviewReport(await eventReviews(ids), (r) => r.eventId);
  const rvByEvent = new Map(rvRaw.perKey.map((p) => [p.key, p]));
  const inviterNames = await namesOf([...new Set(report.guests.map((g) => g.inviterId).filter((x): x is string => !!x))]);
  const evById = new Map(events.map((e) => [e.id, e]));

  // ---- Informasi eksekutif (2026-11). Gagal → laporan tetap jadi.
  const safe = async <T,>(f: () => Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch {
      return null;
    }
  };
  const [money, servants, tamuPerjalanan] = await Promise.all([
    safe(() => eventMoney(ids)),
    safe(() => eventServants(ids)),
    safe(() => eventGuestJourney([...new Set(report.guests.filter((g) => g.status === 'HADIR').map((g) => g.id))])),
  ]);
  // Tidak datang: event yang mencatat kehadiran & sudah selesai → masih terdaftar (belum hadir) + dibatalkan otomatis (NO_SHOW).
  const finished = (e: (typeof events)[number]) => (e.tanggalSelesai ?? e.tanggalMulai).getTime() < todayStart.getTime();
  const noShowBy = new Map<string, { belumHadir: number; batalOtomatis: number }>();
  for (const r of rows) {
    const e = evById.get(r.eventId);
    if (!e || !tracked.has(e.id) || !finished(e)) continue;
    const x = noShowBy.get(e.id) ?? { belumHadir: 0, batalOtomatis: 0 };
    if (r.status === 'BATAL') {
      if (r.cancelReason === 'NO_SHOW') x.batalOtomatis++;
    } else if (r.status !== 'HADIR') x.belumHadir++;
    noShowBy.set(e.id, x);
  }
  const moneyTotal = { diterima: 0, donasiTambahan: 0, menunggu: 0, pembayar: 0, menungguOrang: 0 };
  for (const m of money?.values() ?? []) {
    moneyTotal.diterima += m.diterima;
    moneyTotal.donasiTambahan += m.donasiTambahan;
    moneyTotal.menunggu += m.menunggu;
    moneyTotal.pembayar += m.pembayar;
    moneyTotal.menungguOrang += m.menungguOrang;
  }
  let noShowTotal = 0;
  let noShowBase = 0;
  for (const [id, x] of noShowBy) {
    noShowTotal += x.belumHadir + x.batalOtomatis;
    const r = report.events.find((e) => e.eventId === id);
    // terdaftar (total pendaftar) sudah termasuk Auto Ketidakhadiran.
    noShowBase += r?.terdaftar ?? 0;
  }
  const quotaEvents = report.events.filter((r) => evById.get(r.eventId)?.quotaPeserta);
  const quotaSum = quotaEvents.reduce((a, r) => a + (evById.get(r.eventId)!.quotaPeserta ?? 0), 0);
  const quotaFilled = quotaEvents.reduce((a, r) => a + r.terdaftar, 0);
  const pelayanTotal = [...(servants?.values() ?? [])].reduce((a, x) => a + x.pelayan, 0);
  const exec = {
    keuangan: money ? moneyTotal : null,
    noShow: { jumlah: noShowTotal, persen: noShowBase ? Math.round((noShowTotal * 1000) / noShowBase) / 10 : null, eventSelesai: noShowBy.size },
    kuota: { event: quotaEvents.length, kuota: quotaSum, terisi: quotaFilled, persen: quotaSum ? Math.round((quotaFilled * 1000) / quotaSum) / 10 : null },
    pelayan: servants ? { total: pelayanTotal, event: servants.size } : null,
    tamuPerjalanan,
  };

  // Periode sebelumnya (panjang sama) — hanya bila laporan berdasarkan periode.
  const prev = period
    ? await safe(async () => {
        const len = Math.round((period.to.getTime() - period.from.getTime()) / 86_400_000) + 1;
        const pTo = new Date(period.from.getTime() - 86_400_000);
        const pFrom = new Date(period.from.getTime() - len * 86_400_000);
        const pToEnd = new Date(pTo.getTime() + 86_400_000 - 1);
        const pWhere: Prisma.EventWhereInput = {
          ...(cabangId && UUID_RE.test(cabangId) ? { cabangId } : {}),
          AND: [{ tanggalMulai: { lte: pToEnd } }, { OR: [{ tanggalSelesai: { gte: pFrom } }, { tanggalSelesai: null, tanggalMulai: { gte: pFrom } }] }],
        };
        const pEvents = await prisma.event.findMany({ where: pWhere, take: 500, select: { id: true, butuhKehadiran: true, tanggalMulai: true, quotaPeserta: true } });
        const pIds = pEvents.map((e) => e.id);
        const pRows = pIds.length
          ? await prisma.eventParticipation.findMany({
              where: { eventId: { in: pIds } },
              select: {
                eventId: true,
                status: true,
                checkinMethod: true,
                guestSource: true,
                invitedByJemaatId: true,
                cancelReason: true,
                registeredAt: true,
                attendedAt: true,
                jemaat: { select: { id: true, namaLengkap: true, noHp: true, isTamu: true, tamuKategori: true } },
              },
            })
          : [];
        const pTracked = new Set(pEvents.filter((e) => e.butuhKehadiran && e.tanggalMulai.getTime() <= Date.now()).map((e) => e.id));
        const pr = buildEventReport(pIds, pRows, pTracked, new Map(pEvents.map((e) => [e.id, e.quotaPeserta]))).summary;
        const pMoney = await eventMoney(pIds);
        let pDiterima = 0;
        for (const m of pMoney.values()) pDiterima += m.diterima + m.donasiTambahan;
        return { from: ymd(pFrom), to: ymd(pTo), event: pr.event, terdaftar: pr.terdaftar, hadir: pr.hadir, persenHadir: pr.persenHadir, tamuHadir: pr.tamuHadir, diterima: pDiterima };
      })
    : null;
  const totalUang = moneyTotal.diterima + moneyTotal.donasiTambahan;
  const growth = prev
    ? {
        event: growthPct(report.summary.event, prev.event),
        terdaftar: growthPct(report.summary.terdaftar, prev.terdaftar),
        hadir: growthPct(report.summary.hadir, prev.hadir),
        tamuHadir: growthPct(report.summary.tamuHadir, prev.tamuHadir),
        diterima: growthPct(totalUang, prev.diterima),
      }
    : null;

  return {
    exec: { ...exec, prev, growth },
    period: period
      ? { from: ymd(period.from), to: ymd(period.to), preset: period.preset, label: PERIOD_LABEL[period.preset] ?? '' }
      : null,
    summary: report.summary,
    reviews: {
      overall: rvRaw.overall,
      perItem: rvRaw.perKey.map((p) => ({ ...p, label: evById.get(p.key)?.judul ?? '—' })),
      comments: rvRaw.comments.map((c) => ({ ...c, label: (c.eventId && evById.get(c.eventId)?.judul) || '—' })),
    },
    events: report.events.map((r) => {
      const e = evById.get(r.eventId)!;
      const rv = rvByEvent.get(r.eventId);
      return {
        ...r,
        ratingAvg: rv?.avg ?? null,
        ratingCount: rv?.count ?? 0,
        judul: e.judul,
        tanggalMulai: e.tanggalMulai,
        tanggalSelesai: e.tanggalSelesai,
        jamMulai: e.jamMulai,
        cabang: e.cabang?.nama ?? null,
        butuhKehadiran: e.butuhKehadiran,
        allowSelfCheckin: e.allowSelfCheckin,
        quotaPeserta: e.quotaPeserta,
        tipeBayar: e.tipeBayar,
        kuotaPersen: e.quotaPeserta ? Math.round((r.terdaftar * 1000) / e.quotaPeserta) / 10 : null,
        tidakDatang: noShowBy.has(r.eventId) ? noShowBy.get(r.eventId)!.belumHadir + noShowBy.get(r.eventId)!.batalOtomatis : null,
        batalOtomatis: noShowBy.get(r.eventId)?.batalOtomatis ?? 0,
        pelayan: servants?.get(r.eventId)?.pelayan ?? 0,
        pelayanHadir: servants?.get(r.eventId)?.hadir ?? 0,
        // Total di lokasi = hadir (check-in) + pelayan yang tidak check-in (pelayan dihitung hadir, 2026-12).
        totalDiLokasi: r.hadir + (servants?.get(r.eventId)?.tanpaCheckin ?? 0),
        uang: money?.get(r.eventId) ?? null,
        selesai: finished(e),
      };
    }),
    guests: report.guests.map((g) => ({
      ...g,
      eventJudul: evById.get(g.eventId)?.judul ?? '—',
      inviter: g.inviterId ? (inviterNames.get(g.inviterId) ?? '—') : null,
    })),
    filters: { cabang: cabangId ? (events[0]?.cabang?.nama ?? null) : null, event: eventId ? (events[0]?.judul ?? null) : null },
  };
}

reportRouter.get('/event', async (req, res) => {
  await assertAccess(req, 'laporan-event');
  res.json({ success: true, data: await eventReportData(req) });
});

const KATEGORI_LABEL: Record<string, string> = { VISITOR: 'Visitor', NEW_COMER: 'New Comer' };

const STATUS_LABEL: Record<string, string> = {
  DAFTAR: 'Daftar',
  MENUNGGU_VERIFIKASI: 'Menunggu verifikasi',
  BAYAR: 'Bayar',
  HADIR: 'Hadir',
};

reportRouter.get('/event/export', async (req, res) => {
  await assertAccess(req, 'laporan-event');
  // Satu event dipilih → laporan lengkap event itu (daftar peserta, pembayaran, ulasan).
  const oneEvent = q(req, 'eventId');
  if (oneEvent && UUID_RE.test(oneEvent)) return sendEventExport(req, res, oneEvent, (q(req, 'format') ?? 'pdf').toLowerCase());
  const d = await eventReportData(req);
  const format = (q(req, 'format') ?? 'pdf').toLowerCase();
  if (format === 'csv') {
    const x = d.exec;
    const g = (v: number | null | undefined) => (v == null ? '' : v);
    const lines = [
      ['LAPORAN EVENT', d.filters.cabang ?? 'Semua cabang', d.filters.event ?? 'Semua event'],
      ...(d.period ? [['Periode', `${d.period.from} s.d. ${d.period.to}`, x.prev ? `Pembanding: ${x.prev.from} s.d. ${x.prev.to}` : '']] : []),
      [],
      ['RINGKASAN', 'Periode ini', 'Periode lalu', 'Perubahan (%)'],
      ['Event', d.summary.event, x.prev?.event ?? '', g(x.growth?.event)],
      ['Total pendaftar (tidak batal + Auto Ketidakhadiran)', d.summary.terdaftar, x.prev?.terdaftar ?? '', g(x.growth?.terdaftar)],
      ['Hadir', d.summary.hadir, x.prev?.hadir ?? '', g(x.growth?.hadir)],
      ['Hadir walk-in', d.summary.hadirWalkIn, '', ''],
      ['% hadir (dibanding kuota; tanpa kuota: pendaftar)', d.summary.persenHadir ?? '', x.prev?.persenHadir ?? '', ''],
      ['Batal — Auto Ketidakhadiran (dihitung sbg pendaftar)', d.summary.batalRincian.NO_SHOW, '', ''],
      ['Batal — Batal Mandiri (tidak dihitung)', d.summary.batalRincian.MANDIRI, '', ''],
      ['Batal — Dibatalkan Admin (tidak dihitung)', d.summary.batalRincian.ADMIN, '', ''],
      ...(d.summary.batalRincian.FORM_AUTO + d.summary.batalRincian.LAINNYA ? [['Batal — lainnya', d.summary.batalRincian.FORM_AUTO + d.summary.batalRincian.LAINNYA, '', '']] : []),
      ['Tamu hadir', d.summary.tamuHadir, x.prev?.tamuHadir ?? '', g(x.growth?.tamuHadir)],
      ['Pemasukan diterima (Rp, termasuk donasi tambahan)', x.keuangan ? x.keuangan.diterima + x.keuangan.donasiTambahan : '', x.prev?.diterima ?? '', g(x.growth?.diterima)],
      ['Menunggu verifikasi (Rp)', x.keuangan?.menunggu ?? '', '', x.keuangan ? `${x.keuangan.menungguOrang} pembayaran` : ''],
      ['Tidak datang (event selesai)', x.noShow.jumlah, '', x.noShow.persen == null ? '' : `${x.noShow.persen}% dari total pendaftar`],
      ['Kuota terisi', x.kuota.kuota ? `${x.kuota.terisi}/${x.kuota.kuota}` : '', '', x.kuota.persen == null ? '' : `${x.kuota.persen}% (${x.kuota.event} event berkuota)`],
      ['Pelayan (orang, dijumlah per event)', x.pelayan?.total ?? '', '', x.pelayan ? `${x.pelayan.event} event ada tim` : ''],
      [],
      ...(x.tamuPerjalanan && x.tamuPerjalanan.tamu
        ? [
            ['PERJALANAN TAMU EVENT (status sekarang)', 'Jumlah'],
            ['Tamu hadir di event', x.tamuPerjalanan.tamu],
            ['Pernah hadir ibadah', x.tamuPerjalanan.hadirIbadah],
            ['Dihubungi / masuk homecell', x.tamuPerjalanan.dihubungi],
            ['Sudah jadi jemaat', x.tamuPerjalanan.jadiJemaat],
            ['Jadi jemaat & aktif di Els App', x.tamuPerjalanan.aktifApp],
            [],
          ]
        : []),
      ['PER EVENT'],
      ['Tanggal', 'Event', 'Cabang', 'Total pendaftar', 'Hadir', 'Hadir walk-in', '% Hadir (vs kuota)', 'Batal', 'Auto Ketidakhadiran', 'Batal Mandiri', 'Dibatalkan Admin', 'Tamu terdaftar', 'Tamu hadir', 'Rating (1–5)', 'Ulasan', ...CHECKIN_METHODS.map((m) => METHOD_LABEL[m]), 'Kuota', 'Kuota terisi (%)', 'Tidak datang', 'Batal otomatis (tidak datang)', 'Pelayan (dihitung hadir)', 'Total di lokasi (hadir + pelayan)', 'Diterima (Rp)', 'Donasi tambahan (Rp)', 'Menunggu verifikasi (Rp)', 'Pembayar'],
      ...d.events.map((e) => [
        ymd(e.tanggalMulai),
        e.judul,
        e.cabang ?? '',
        e.terdaftar,
        e.hadir,
        e.hadirWalkIn,
        e.persenHadir ?? '',
        e.batal,
        e.batalRincian.NO_SHOW,
        e.batalRincian.MANDIRI,
        e.batalRincian.ADMIN,
        e.tamuTerdaftar,
        e.tamuHadir,
        e.ratingAvg ?? '',
        e.ratingCount,
        ...CHECKIN_METHODS.map((m) => e.methods[m]),
        e.quotaPeserta ?? '',
        e.kuotaPersen ?? '',
        e.tidakDatang ?? '',
        e.batalOtomatis || '',
        e.pelayan || '',
        e.pelayan ? e.totalDiLokasi : '',
        e.uang?.diterima ?? '',
        e.uang?.donasiTambahan || '',
        e.uang?.menunggu || '',
        e.uang?.pembayar || '',
      ]),
      [],
      ['ULASAN JEMAAT', 'Jumlah', 'Rata-rata (1–5)', 'Komentar'],
      ['Semua event', d.reviews.overall.count, d.reviews.overall.avg ?? '', d.reviews.overall.withComment],
      ['Komentar', 'Rating', 'Event', 'Nama'],
      ...d.reviews.comments.map((c) => [c.komentar ?? '', c.rating, c.label, c.nama]),
      [],
      ['DAFTAR TAMU'],
      ['Event', 'Nama', 'No HP', 'Kategori', 'Status', 'Dibawa oleh / walk-in'],
      ...d.guests.map((g) => [g.eventJudul, g.namaLengkap, g.noHp ?? '', KATEGORI_LABEL[g.kategori], STATUS_LABEL[g.status] ?? g.status, g.walkIn ? 'Walk-in' : (g.inviter ?? '')]),
    ];
    return sendCsv(res, `laporan-event-${d.period?.from ?? 'event'}.csv`, lines);
  }
  if (format !== 'legacy') {
    const isMobileUa = /mobi|android|iphone|ipad|ipod/.test((req.get('user-agent') ?? '').toLowerCase());
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderEventReportHtml(d, { isMobileUa }));
    return;
  }
  const s = d.summary;
  const body = `
${summaryCards([
  ['Event', s.event],
  ['Terdaftar', s.terdaftar],
  ['Hadir', s.hadir],
  ['% Hadir', s.persenHadir != null ? `${s.persenHadir}%` : '—'],
  ['Tamu hadir', s.tamuHadir],
  ['Tamu unik', s.tamuUnik],
  ['Tamu New Comer', s.tamuKategori.NEW_COMER],
  ['Tamu Visitor', s.tamuKategori.VISITOR],
  ['Rating', d.reviews.overall.avg != null ? `${d.reviews.overall.avg} ★ (${d.reviews.overall.count})` : '—'],
])}
${methodLine(s.methods)}
<h2>Per event</h2>
<table><thead><tr><th>Tanggal</th><th>Event</th><th>Cabang</th><th class="r">Terdaftar</th><th class="r">Hadir</th><th class="r">%</th><th class="r">Batal</th><th class="r">Tamu</th><th class="r">Rating</th><th>Cara check-in</th></tr></thead><tbody>
${d.events
  .map(
    (e) =>
      `<tr><td>${fmtTgl(ymd(e.tanggalMulai))}</td><td>${esc(e.judul)}</td><td>${esc(e.cabang ?? 'Global')}</td><td class="r">${e.terdaftar}</td><td class="r b">${e.hadir}</td><td class="r">${e.persenHadir != null ? `${e.persenHadir}%` : '—'}</td><td class="r">${e.batal}</td><td class="r">${e.tamuHadir}/${e.tamuTerdaftar}</td><td class="r">${e.ratingAvg != null ? `${e.ratingAvg}★ <span class="muted">(${e.ratingCount})</span>` : '—'}</td><td class="muted">${methodInline(e.methods)}</td></tr>`,
  )
  .join('')}
</tbody></table>
<h2>Ulasan jemaat</h2>
${reviewSectionHtml(d.reviews, 'Event')}
<h2>Daftar tamu (${d.guests.length})</h2>
${
  d.guests.length
    ? `<table><thead><tr><th>Event</th><th>Nama</th><th>No HP</th><th>Kategori</th><th>Status</th><th>Dibawa oleh</th></tr></thead><tbody>
${d.guests
  .map(
    (g) =>
      `<tr><td>${esc(g.eventJudul)}</td><td>${esc(g.namaLengkap)}</td><td>${esc(g.noHp ?? '')}</td><td>${esc(KATEGORI_LABEL[g.kategori] ?? '')}</td><td>${esc(STATUS_LABEL[g.status] ?? g.status)}</td><td>${esc(g.walkIn ? 'Walk-in' : (g.inviter ?? ''))}</td></tr>`,
  )
  .join('')}
</tbody></table>`
    : '<p class="muted">Tidak ada tamu.</p>'
}`;
  sendPrintHtml(req, res, 'Laporan Event', d.period, [d.filters.cabang, d.filters.event], body);
});

// ============================================================
// Helpers export
// ============================================================



function methodInline(m: MethodCount) {
  return CHECKIN_METHODS.filter((k) => m[k] > 0)
    .map((k) => `${METHOD_LABEL[k]} ${m[k]}`)
    .join(' · ');
}
function methodLine(m: MethodCount) {
  const total = CHECKIN_METHODS.reduce((n, k) => n + m[k], 0);
  if (!total) return '';
  return `<p class="meth"><b>Cara check-in:</b> ${CHECKIN_METHODS.filter((k) => m[k] > 0)
    .map((k) => `${METHOD_LABEL[k]} ${m[k]} (${Math.round((m[k] / total) * 100)}%)`)
    .join(' · ')}</p>`;
}
function trendTable(trend: { week: string; jemaat: number; tamu: number }[]) {
  if (!trend.length) return '<p class="muted">Belum ada kehadiran.</p>';
  const max = Math.max(1, ...trend.map((t) => t.jemaat + t.tamu));
  return `<table class="trend"><tbody>${trend
    .map((t) => {
      const wj = (t.jemaat / max) * 100;
      const wt = (t.tamu / max) * 100;
      return `<tr><td class="w">Mg ${fmtTgl(t.week)}</td><td><div class="bar"><span class="j" style="width:${wj}%"></span><span class="t" style="width:${wt}%"></span></div></td><td class="r">${t.jemaat} + ${t.tamu} tamu</td></tr>`;
    })
    .join('')}</tbody></table>`;
}

