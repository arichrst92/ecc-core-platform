/**
 * Laporan Ibadah — informasi level eksekutif (2026-11):
 *  - retensi: jemaat yang mulai jarang hadir & jemaat yang pertama kali hadir;
 *  - perjalanan tamu: datang lagi → dihubungi → jadi jemaat → aktif di Els App;
 *  - perbandingan antar cabang;
 *  - pembanding periode yang sama tahun lalu.
 * Semua memakai cakupan ibadah laporan (filter cabang / kategori / ibadah).
 */
import { prisma } from '@ecc/database';
import { todayWib } from './last-attendance.js';

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const pct1 = (a: number, b: number) => (b > 0 ? Math.round((a * 1000) / b) / 10 : null);
export const growthPct = (cur: number, prev: number): number | null => (prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null);

/** Batas jendela retensi (lihat ibadahRetention). */
export const RETENSI = { recentDays: 28, baseDays: 84, minHadir: 3 } as const;

export interface RetensiRow {
  jemaatId: string;
  nama: string;
  noHp: string | null;
  cabang: string | null;
  kaliHadir: number;
  terakhir: string;
  ibadahTerakhir: string | null;
}

/**
 * Murni (diuji): kelompokkan kehadiran jemaat (bukan tamu) ke jendela
 *   dasar  = 12 minggu sebelum 4 minggu terakhir,
 *   baru   = 4 minggu terakhir s/d `to`.
 * Rutin = hadir ≥ 3 tanggal berbeda di jendela dasar.
 * Mulai jarang = rutin tetapi 0 kali di 4 minggu terakhir.
 */
export function classifyRetention(rows: { jemaatId: string; tanggal: string; ibadahId: string }[], to: Date) {
  const recentFrom = ymd(new Date(to.getTime() - (RETENSI.recentDays - 1) * DAY));
  const baseFrom = ymd(new Date(to.getTime() - (RETENSI.recentDays + RETENSI.baseDays - 1) * DAY));
  const toS = ymd(to);
  const by = new Map<string, { base: Set<string>; recent: number; last: string; lastIbadah: string }>();
  for (const r of rows) {
    if (r.tanggal < baseFrom || r.tanggal > toS) continue;
    const x = by.get(r.jemaatId) ?? { base: new Set<string>(), recent: 0, last: '', lastIbadah: '' };
    if (r.tanggal >= recentFrom) x.recent++;
    else x.base.add(r.tanggal);
    if (r.tanggal > x.last) {
      x.last = r.tanggal;
      x.lastIbadah = r.ibadahId;
    }
    by.set(r.jemaatId, x);
  }
  let rutin = 0;
  let tetapHadir = 0;
  const mulaiJarang: { jemaatId: string; kaliHadir: number; terakhir: string; ibadahId: string }[] = [];
  for (const [jemaatId, x] of by) {
    if (x.base.size < RETENSI.minHadir) continue;
    rutin++;
    if (x.recent > 0) tetapHadir++;
    else mulaiJarang.push({ jemaatId, kaliHadir: x.base.size, terakhir: x.last, ibadahId: x.lastIbadah });
  }
  mulaiJarang.sort((a, b) => b.kaliHadir - a.kaliHadir || b.terakhir.localeCompare(a.terakhir));
  return { recentFrom, baseFrom, rutin, tetapHadir, mulaiJarang };
}

export async function ibadahRetention(
  ids: string[],
  period: { from: Date; to: Date },
  ibadahNama: (id: string) => string,
) {
  const today = todayWib();
  const to = period.to.getTime() > today.getTime() ? today : period.to;
  const since = new Date(to.getTime() - (RETENSI.recentDays + RETENSI.baseDays - 1) * DAY);
  const raw = ids.length
    ? await prisma.reservasi.findMany({
        where: { ibadahId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: since, lte: to }, guestSource: null, jemaat: { isTamu: false, isActive: true } },
        select: { jemaatId: true, tanggalIbadah: true, ibadahId: true },
      })
    : [];
  const c = classifyRetention(
    raw.map((r) => ({ jemaatId: r.jemaatId, tanggal: ymd(r.tanggalIbadah), ibadahId: r.ibadahId })),
    to,
  );
  // Pertama kali hadir (sepanjang waktu, di ibadah mana pun) jatuh di periode laporan.
  const inPeriod = ids.length
    ? await prisma.reservasi.findMany({
        where: { ibadahId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: period.from, lte: period.to }, guestSource: null, jemaat: { isTamu: false } },
        select: { jemaatId: true },
        distinct: ['jemaatId'],
      })
    : [];
  const firsts = inPeriod.length
    ? await prisma.reservasi.groupBy({
        by: ['jemaatId'],
        where: { jemaatId: { in: inPeriod.map((r) => r.jemaatId) }, status: 'JOIN' },
        _min: { tanggalIbadah: true },
      })
    : [];
  const pertamaKali = firsts.filter((f) => f._min.tanggalIbadah && f._min.tanggalIbadah >= period.from).length;

  const top = c.mulaiJarang.slice(0, 300);
  const people = top.length
    ? await prisma.jemaat.findMany({
        where: { id: { in: top.map((m) => m.jemaatId) } },
        select: { id: true, namaLengkap: true, noHp: true, cabang: { select: { nama: true } } },
      })
    : [];
  const pBy = new Map(people.map((p) => [p.id, p]));
  const daftar: RetensiRow[] = top.map((m) => ({
    jemaatId: m.jemaatId,
    nama: pBy.get(m.jemaatId)?.namaLengkap ?? '—',
    noHp: pBy.get(m.jemaatId)?.noHp ?? null,
    cabang: pBy.get(m.jemaatId)?.cabang?.nama ?? null,
    kaliHadir: m.kaliHadir,
    terakhir: m.terakhir,
    ibadahTerakhir: m.ibadahId ? ibadahNama(m.ibadahId) : null,
  }));
  return {
    sampai: ymd(to),
    jendelaBaru: { from: c.recentFrom, to: ymd(to) },
    jendelaDasar: { from: c.baseFrom, to: ymd(new Date(new Date(`${c.recentFrom}T00:00:00.000Z`).getTime() - DAY)) },
    minHadir: RETENSI.minHadir,
    rutin: c.rutin,
    tetapHadir: c.tetapHadir,
    mulaiJarang: c.mulaiJarang.length,
    persenMulaiJarang: pct1(c.mulaiJarang.length, c.rutin),
    pertamaKali,
    daftar,
  };
}

/** Perjalanan tamu yang hadir di periode (status sekarang). */
export async function tamuJourney(guestIds: string[], to: Date) {
  if (!guestIds.length) {
    return { tamu: 0, datangLagi: 0, dihubungi: 0, jadiJemaat: 0, aktifApp: 0, persenJadiJemaat: null as number | null, perKategori: [] as { kategori: string; tamu: number; jadiJemaat: number }[] };
  }
  const [visits, people, hc, act] = await Promise.all([
    prisma.reservasi.groupBy({ by: ['jemaatId', 'tanggalIbadah'], where: { jemaatId: { in: guestIds }, status: 'JOIN', tanggalIbadah: { lte: to } } }),
    prisma.jemaat.findMany({ where: { id: { in: guestIds } }, select: { id: true, isTamu: true, tamuKategori: true, tamuFollowupById: true } }),
    prisma.homecellTamu.findMany({ where: { tamuId: { in: guestIds } }, select: { tamuId: true } }),
    prisma.$queryRaw<{ jid: string }[]>`SELECT DISTINCT jemaat_id AS jid FROM jemaat_activity_monthly WHERE jemaat_id = ANY(${guestIds}::uuid[])`.catch(() => [] as { jid: string }[]),
  ]);
  const days = new Map<string, number>();
  for (const v of visits) days.set(v.jemaatId, (days.get(v.jemaatId) ?? 0) + 1);
  const hcSet = new Set(hc.map((h) => h.tamuId));
  const actSet = new Set(act.map((a) => a.jid));
  const jadi = people.filter((p) => !p.isTamu);
  const kat = (k: string | null) => (k === 'NEW_COMER' ? 'New Comer' : k === 'VISITOR' ? 'Visitor' : 'Belum dikategorikan');
  const perKat = new Map<string, { tamu: number; jadiJemaat: number }>();
  for (const p of people) {
    const x = perKat.get(kat(p.tamuKategori)) ?? { tamu: 0, jadiJemaat: 0 };
    x.tamu++;
    if (!p.isTamu) x.jadiJemaat++;
    perKat.set(kat(p.tamuKategori), x);
  }
  return {
    tamu: people.length,
    datangLagi: people.filter((p) => (days.get(p.id) ?? 0) >= 2).length,
    dihubungi: people.filter((p) => !!p.tamuFollowupById || hcSet.has(p.id)).length,
    jadiJemaat: jadi.length,
    aktifApp: jadi.filter((p) => actSet.has(p.id)).length,
    persenJadiJemaat: pct1(jadi.length, people.length),
    perKategori: [...perKat.entries()].map(([kategori, x]) => ({ kategori, ...x })),
  };
}

type Row = { ibadahId: string; tanggalIbadah: Date; guestSource: string | null; jemaat: { id: string; isTamu: boolean } };
const isGuest = (r: Row) => r.jemaat.isTamu || !!r.guestSource;

function summarize(rs: Row[]) {
  const occ = new Set(rs.map((r) => `${r.ibadahId}|${ymd(r.tanggalIbadah)}`));
  return {
    totalHadir: rs.length,
    uniqueJemaat: new Set(rs.filter((r) => !isGuest(r)).map((r) => r.jemaat.id)).size,
    uniqueTamu: new Set(rs.filter(isGuest).map((r) => r.jemaat.id)).size,
    pertemuan: occ.size,
    rataRata: occ.size ? Math.round((rs.length / occ.size) * 10) / 10 : 0,
  };
}

/** Periode yang sama tahun lalu. */
export async function lastYearCompare(ids: string[], period: { from: Date; to: Date }, cur: Row[]) {
  const shift = (d: Date) => new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate()));
  const from = shift(period.from);
  const to = shift(period.to);
  const rows = ids.length
    ? await prisma.reservasi.findMany({
        where: { ibadahId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: from, lte: to } },
        select: { ibadahId: true, tanggalIbadah: true, guestSource: true, jemaat: { select: { id: true, isTamu: true } } },
      })
    : [];
  const a = summarize(cur);
  const b = summarize(rows);
  return {
    from: ymd(from),
    to: ymd(to),
    ...b,
    ada: b.totalHadir > 0,
    growth: {
      totalHadir: growthPct(a.totalHadir, b.totalHadir),
      uniqueJemaat: growthPct(a.uniqueJemaat, b.uniqueJemaat),
      uniqueTamu: growthPct(a.uniqueTamu, b.uniqueTamu),
      rataRata: growthPct(a.rataRata, b.rataRata),
    },
  };
}

/** Perbandingan antar cabang (hanya bila laporan mencakup > 1 cabang). */
export async function perCabangCompare(a: {
  ibadahs: { id: string; cabang: { id: string; nama: string } | null }[];
  rows: Row[];
  prev: { from: Date; to: Date };
  ids: string[];
  occupancy: { ibadahId: string; seat: number | null; rataHadir: number; pertemuan: number }[];
  kidsOnly: boolean;
  kidsBirthLimit: Date;
}) {
  const cabOf = new Map(a.ibadahs.map((i) => [i.id, i.cabang]));
  const cabIds = [...new Set(a.ibadahs.map((i) => i.cabang?.id).filter((x): x is string => !!x))];
  if (cabIds.length < 2) return [];
  const [prevCounts, aktif] = await Promise.all([
    prisma.reservasi.groupBy({
      by: ['ibadahId'],
      where: { ibadahId: { in: a.ids }, status: 'JOIN', tanggalIbadah: { gte: a.prev.from, lte: a.prev.to } },
      _count: { _all: true },
    }),
    prisma.jemaat.groupBy({
      by: ['cabangId'],
      where: { isActive: true, isTamu: false, cabangId: { in: cabIds }, ...(a.kidsOnly ? { tanggalLahir: { gte: a.kidsBirthLimit } } : {}) },
      _count: { _all: true },
    }),
  ]);
  const prevBy = new Map<string, number>();
  for (const p of prevCounts) {
    const c = cabOf.get(p.ibadahId)?.id;
    if (c) prevBy.set(c, (prevBy.get(c) ?? 0) + p._count._all);
  }
  const aktifBy = new Map(aktif.map((x) => [x.cabangId, x._count._all]));
  const occBy = new Map<string, { seat: number; hadir: number }>();
  for (const o of a.occupancy) {
    const c = cabOf.get(o.ibadahId)?.id;
    if (!c || !o.seat) continue;
    const x = occBy.get(c) ?? { seat: 0, hadir: 0 };
    x.seat += o.seat * o.pertemuan;
    x.hadir += o.rataHadir * o.pertemuan;
    occBy.set(c, x);
  }
  return cabIds
    .map((cid) => {
      const rs = a.rows.filter((r) => cabOf.get(r.ibadahId)?.id === cid);
      const s = summarize(rs);
      const jemaatAktif = aktifBy.get(cid) ?? 0;
      const oc = occBy.get(cid);
      return {
        cabangId: cid,
        nama: a.ibadahs.find((i) => i.cabang?.id === cid)?.cabang?.nama ?? '—',
        ...s,
        growth: growthPct(s.totalHadir, prevBy.get(cid) ?? 0),
        jemaatAktif,
        jangkauan: pct1(s.uniqueJemaat, jemaatAktif),
        okupansi: oc && oc.seat ? Math.round((oc.hadir / oc.seat) * 1000) / 10 : null,
      };
    })
    .sort((x, y) => y.totalHadir - x.totalHadir);
}
