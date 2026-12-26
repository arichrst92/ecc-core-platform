/**
 * Kilas Balik tahunan (Els App 2.5.3) — ringkasan perjalanan jemaat dalam satu tahun,
 * ditampilkan sebagai "story" di app & bisa dibagikan.
 *
 * Hanya ANGKA milik jemaat itu sendiri (tanpa isi doa, catatan, keuangan, kabar).
 * Batas tahun = 1 Jan 00:00 s.d. 1 Jan berikutnya menurut zona cabang jemaat;
 * kolom tanggal (@db.Date) memakai tanggal kalender apa adanya.
 *
 *  - ibadah     : check-in ∪ tanggal bertugas pelayan (`lib/pelayan-hadir.ts`), minggu berbeda,
 *                 rentetan minggu terpanjang, ibadah favorit
 *  - pelayanan  : tanggal bertugas di ibadah + event yang dilayani
 *  - event      : partisipasi HADIR ∪ event yang dilayani
 *  - homecell   : kehadiran pertemuan homecell
 *  - alkitab    : bab yang ditandai dibaca di Bible 365
 *  - doa        : permintaan doa dikirim / ditandai terjawab
 *  - resolusi   : tercapai / total resolusi tahun itu
 *  - diajak     : orang berbeda yang diajak (tamu/keluarga yang didaftarkan) dan hadir
 *  - visit      : kunjungan (Visit) sebagai pemindai / yang dipindai
 */
import { prisma } from '@ecc/database';
import { calendarDateOf, todayInTz, tzOr, wallToInstant } from './tz.js';
import { ibadahHadirRows, ibadahPelayanSql, eventPelayanRows } from './pelayan-hadir.js';

export type YearRecap = {
  tahun: number;
  /** Tahun berjalan → angka "sampai hari ini". */
  berjalan: boolean;
  /** Tahun-tahun yang bisa dibuka (tahun bergabung s.d. tahun ini). */
  tahunTersedia: number[];
  anggotaSejak: number;
  ibadah: { hadir: number; minggu: number; rentetanTerpanjang: number; favorit: { nama: string; kali: number } | null; bulanTeramai: number | null };
  pelayanan: { ibadah: number; event: number };
  event: { hadir: number };
  homecell: { hadir: number };
  alkitab: { bab: number };
  doa: { dikirim: number; terjawab: number };
  resolusi: { tercapai: number; total: number };
  diajak: number;
  visit: number;
};

const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** Senin 5 Jan 1970 (UTC) — patokan nomor minggu. */
const MONDAY0 = Date.UTC(1970, 0, 5);
const weekNo = (d: Date) => Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - MONDAY0) / WEEK);

function longestRun(nums: number[]): number {
  const s = [...new Set(nums)].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < s.length; i++) {
    run = i > 0 && s[i] === s[i - 1]! + 1 ? run + 1 : 1;
    if (run > best) best = run;
  }
  return best;
}

export async function computeYearRecap(jemaatId: string, tahunReq?: number): Promise<YearRecap | null> {
  const j = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    select: { createdAt: true, cabang: { select: { timezone: true } } },
  });
  if (!j) return null;
  const tz = tzOr(j.cabang?.timezone);
  const kini = todayInTz(tz).getUTCFullYear();
  const sejak = Math.min(dateYear(j.createdAt, tz), kini);
  const tahun = tahunReq && tahunReq >= sejak && tahunReq <= kini ? tahunReq : kini;

  const d0 = `${tahun}-01-01`;
  const d1 = `${tahun}-12-31`;
  const from = wallToInstant(d0, 0, tz);
  const to = wallToInstant(`${tahun + 1}-01-01`, 0, tz);
  const dateFrom = new Date(`${d0}T00:00:00.000Z`);
  const dateTo = new Date(`${d1}T00:00:00.000Z`);

  const [hadir, pelayanIbadah, eventServed, eventHadir, homecell, bab, doaKirim, doaJawab, resolusi, diajakRows, visit] =
    await Promise.all([
      ibadahHadirRows({ jemaatIds: [jemaatId], from: dateFrom, to: dateTo }),
      // Satu pertemuan dihitung sekali walau bertugas di beberapa pelayanan sekaligus.
      prisma.$queryRaw<{ c: bigint }[]>`
        SELECT count(DISTINCT (s.ibadah_id, s.tanggal_ibadah)) AS c
        FROM (${ibadahPelayanSql({ jemaatIds: [jemaatId], from: dateFrom, to: dateTo })}) s`,
      // Event: tanggal mulai disaring longgar lalu dipastikan per tanggal kalender (zona cabang).
      eventPelayanRows({ jemaatIds: [jemaatId], from: new Date(from.getTime() - DAY), to: new Date(to.getTime() + DAY) }),
      prisma.eventParticipation.findMany({
        where: {
          jemaatId,
          status: 'HADIR',
          event: { tanggalMulai: { gte: new Date(from.getTime() - DAY), lt: new Date(to.getTime() + DAY) } },
        },
        select: { eventId: true, event: { select: { tanggalMulai: true } } },
      }),
      prisma.homecellAttendance.count({ where: { jemaatId, schedule: { tanggal: { gte: dateFrom, lte: dateTo } } } }),
      prisma.bible365Reading.count({ where: { plan: { jemaatId }, readAt: { gte: from, lt: to } } }),
      prisma.prayerRequest.count({ where: { jemaatId, createdAt: { gte: from, lt: to } } }),
      prisma.prayerRequest.count({ where: { jemaatId, terjawabAt: { gte: from, lt: to } } }),
      prisma.resolusi.groupBy({ by: ['isDone'], where: { jemaatId, tahun }, _count: { _all: true } }),
      prisma.$queryRaw<{ c: bigint }[]>`
        SELECT count(DISTINCT x.jid) AS c FROM (
          SELECT r.jemaat_id AS jid FROM reservasi r
          WHERE r.invited_by_jemaat_id = ${jemaatId}::uuid AND r.status = 'JOIN'
            AND r.jemaat_id <> ${jemaatId}::uuid
            AND r.tanggal_ibadah >= ${dateFrom}::date AND r.tanggal_ibadah <= ${dateTo}::date
          UNION
          SELECT p.jemaat_id AS jid FROM event_participation p JOIN event e ON e.id = p.event_id
          WHERE p.invited_by_jemaat_id = ${jemaatId}::uuid AND p.status = 'HADIR'
            AND p.jemaat_id <> ${jemaatId}::uuid
            AND e.tanggal_mulai >= ${from} AND e.tanggal_mulai < ${to}
        ) x`,
      prisma.visit.count({
        where: {
          OR: [{ initiatorJemaatId: jemaatId }, { targetJemaatId: jemaatId }],
          tanggalVisit: { gte: from, lt: to },
        },
      }),
    ]);

  const inYear = (d: Date) => calendarDateOf(d, tz).getUTCFullYear() === tahun;
  const servedIds = new Set(eventServed.filter((e) => inYear(e.tanggal)).map((e) => e.eventId));
  const hadirIds = new Set(eventHadir.filter((e) => inYear(e.event.tanggalMulai)).map((e) => e.eventId));

  // Ibadah favorit & bulan teramai.
  const perIbadah = new Map<string, number>();
  const perBulan = new Array<number>(12).fill(0);
  for (const r of hadir) {
    perIbadah.set(r.ibadahId, (perIbadah.get(r.ibadahId) ?? 0) + 1);
    perBulan[r.tanggal.getUTCMonth()]! += 1;
  }
  let favorit: YearRecap['ibadah']['favorit'] = null;
  const top = [...perIbadah.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 2) {
    const ib = await prisma.ibadah.findUnique({ where: { id: top[0] }, select: { nama: true } });
    if (ib) favorit = { nama: ib.nama, kali: top[1] };
  }
  const maxBulan = Math.max(...perBulan);
  const weeks = hadir.map((r) => weekNo(r.tanggal));

  const res = { tercapai: 0, total: 0 };
  for (const g of resolusi) {
    res.total += g._count._all;
    if (g.isDone) res.tercapai += g._count._all;
  }

  const tahunTersedia: number[] = [];
  for (let y = kini; y >= sejak; y--) tahunTersedia.push(y);

  return {
    tahun,
    berjalan: tahun === kini,
    tahunTersedia,
    anggotaSejak: sejak,
    ibadah: {
      hadir: hadir.length,
      minggu: new Set(weeks).size,
      rentetanTerpanjang: longestRun(weeks),
      favorit,
      bulanTeramai: maxBulan > 0 ? perBulan.indexOf(maxBulan) + 1 : null,
    },
    pelayanan: { ibadah: Number(pelayanIbadah[0]?.c ?? 0), event: servedIds.size },
    event: { hadir: new Set([...hadirIds, ...servedIds]).size },
    homecell: { hadir: homecell },
    alkitab: { bab },
    doa: { dikirim: doaKirim, terjawab: doaJawab },
    resolusi: res,
    diajak: Number(diajakRows[0]?.c ?? 0),
    visit,
  };
}

function dateYear(d: Date, tz: string): number {
  return todayInTz(tz, d).getUTCFullYear();
}

