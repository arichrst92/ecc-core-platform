/**
 * Laporan Ibadah — "Tim Pelayanan" (2026-11).
 *
 * Petugas per pertemuan = penugasan tim ibadah (IbadahPelayananPetugas) dengan
 * aturan yang sama seperti detail ibadah (lib/ibadah-duty.ts): bila ada petugas
 * khusus tanggal itu → itu yang berlaku (REPLACE); bila tidak → petugas bawaan.
 * Pelayanan nonaktif tidak dihitung.
 *
 * Kehadiran pelayan (2026-12): semua petugas yang ditugaskan DIHITUNG HADIR —
 * penugasan sudah dikonfirmasi koordinator, jadi tidak perlu check-in.
 * Angka "Hadir" laporan tetap dari check-in (jemaat & tamu, dibanding kuota);
 * "Total di lokasi" = hadir check-in + pelayan yang tidak check-in (tanpa dobel).
 */
import { prisma } from '@ecc/database';
import { weekSunday } from './attendance-report.js';

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export interface TeamLink {
  ibadahId: string;
  pelayananId: string;
  pelayananNama: string;
  petugas: { jemaatId: string; namaLengkap: string; role: string; tanggalIbadah: Date | null }[];
}

export interface TeamReport {
  tim: number;
  petugas: number;
  tugas: number;
  pertemuan: number;
  perPertemuan: number | null;
  /** Tugas yang dihitung hadir (= semua tugas; pelayan selalu dihitung hadir). */
  hadir: number;
  persenHadir: number | null;
  /** Kehadiran (check-in) milik petugas — bagian dari total hadir laporan. */
  kehadiranPetugas: number;
  /** Pelayan (orang × tanggal) yang tidak check-in → ditambahkan ke total di lokasi. */
  pelayanTanpaCheckin: number;
  /** Total di lokasi = total hadir (check-in) + pelayan yang tidak check-in. */
  totalDiLokasi: number;
  /** Rata-rata jemaat + tamu (di luar petugas) per 1 tugas petugas. */
  jemaatPerPetugas: number | null;
  perPelayanan: {
    pelayananId: string;
    nama: string;
    petugas: number;
    tugas: number;
    pertemuan: number;
    perPertemuan: number | null;
    hadir: number;
    persenHadir: number | null;
    kosong: number;
  }[];
  /** ibadahId → rata-rata petugas per pertemuan. */
  perIbadah: Record<string, { tugas: number; pertemuan: number; perPertemuan: number | null }>;
  /** Pelayan (orang berbeda) per pertemuan: `${ibadahId}|${tanggal}` → jumlah. */
  perPertemuanMap: Record<string, { pelayan: number; hadir: number }>;
  /**
   * Pelayan per ibadah per pekan (label = tanggal hari Minggu, sama dengan tren).
   * Sel = orang berbeda yang melayani ibadah itu di pekan itu.
   */
  perMinggu: {
    weeks: string[];
    rows: { ibadahId: string; cells: Record<string, { pelayan: number; hadir: number }>; total: number }[];
    /** Orang berbeda yang melayani di pekan itu (semua ibadah; melayani 2 ibadah = 1 orang). */
    totalPerWeek: Record<string, number>;
  };
  /** Rinci per pekan × ibadah × pelayanan (Excel). */
  perMingguPelayanan: { week: string; ibadahId: string; pelayanan: string; pelayan: number; hadir: number }[];
  /** Daftar petugas (untuk Excel). */
  daftar: { pelayanan: string; nama: string; peran: string; tugas: number; hadir: number }[];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);

/** Hitung murni (tanpa DB) — diuji di ibadah-team-report.test.ts. */
export function buildTeamReport(
  occurrences: { ibadahId: string; tanggal: string; total: number }[],
  links: TeamLink[],
  attended: Set<string>, // `${tanggal}|${jemaatId}`
  totalHadir: number,
): TeamReport {
  const linksBy = new Map<string, TeamLink[]>();
  for (const l of links) linksBy.set(l.ibadahId, [...(linksBy.get(l.ibadahId) ?? []), l]);

  type Agg = { nama: string; petugas: Set<string>; tugas: number; pertemuan: number; hadir: number; kosong: number };
  const perPel = new Map<string, Agg>();
  const perIbadah: TeamReport['perIbadah'] = {};
  const people = new Map<string, { pelayanan: string; nama: string; peran: string; tugas: number; hadir: number }>();
  const allPetugas = new Set<string>();
  let tugas = 0;
  let hadir = 0;
  let pertemuanDenganTim = 0;
  const hadirKeys = new Set<string>(); // pelayan yang juga check-in
  const pelayanKeys = new Set<string>(); // `${tanggal}|${jemaatId}`
  const perPertemuanMap: TeamReport['perPertemuanMap'] = {};
  // pekan|ibadah → orang (union) ; pekan|ibadah|pelayanan → orang
  const wk = new Map<string, { ibadahId: string; week: string; orang: Set<string>; hadir: Set<string> }>();
  const weekPeople = new Map<string, Set<string>>(); // pekan → orang berbeda (semua ibadah)
  const wkPel = new Map<string, { week: string; ibadahId: string; pelayanan: string; orang: Set<string>; hadir: Set<string> }>();

  for (const o of occurrences) {
    const ls = linksBy.get(o.ibadahId) ?? [];
    if (!ls.length) continue;
    pertemuanDenganTim++;
    let slotsHere = 0;
    const week = weekSunday(new Date(`${o.tanggal}T00:00:00.000Z`));
    const occPeople = new Set<string>();
    const occHadir = new Set<string>();
    const wKey = `${week}|${o.ibadahId}`;
    const w = wk.get(wKey) ?? { ibadahId: o.ibadahId, week, orang: new Set<string>(), hadir: new Set<string>() };
    wk.set(wKey, w);
    for (const l of ls) {
      const overrides = l.petugas.filter((p) => p.tanggalIbadah && ymd(p.tanggalIbadah) === o.tanggal);
      const eff = overrides.length ? overrides : l.petugas.filter((p) => p.tanggalIbadah === null);
      const uniq = new Map(eff.map((p) => [p.jemaatId, p]));
      const a = perPel.get(l.pelayananId) ?? { nama: l.pelayananNama, petugas: new Set<string>(), tugas: 0, pertemuan: 0, hadir: 0, kosong: 0 };
      a.pertemuan++;
      if (!uniq.size) a.kosong++;
      const wpKey = `${wKey}|${l.pelayananId}`;
      const wp = wkPel.get(wpKey) ?? { week, ibadahId: o.ibadahId, pelayanan: l.pelayananNama, orang: new Set<string>(), hadir: new Set<string>() };
      wkPel.set(wpKey, wp);
      for (const p of uniq.values()) {
        // Pelayan selalu dihitung hadir (dikonfirmasi koordinator).
        const h = true;
        const checkedIn = attended.has(`${o.tanggal}|${p.jemaatId}`);
        pelayanKeys.add(`${o.tanggal}|${p.jemaatId}`);
        occPeople.add(p.jemaatId);
        w.orang.add(p.jemaatId);
        if (!weekPeople.has(week)) weekPeople.set(week, new Set());
        weekPeople.get(week)!.add(p.jemaatId);
        wp.orang.add(p.jemaatId);
        if (h) {
          occHadir.add(p.jemaatId);
          w.hadir.add(p.jemaatId);
          wp.hadir.add(p.jemaatId);
        }
        a.petugas.add(p.jemaatId);
        a.tugas++;
        if (h) a.hadir++;
        allPetugas.add(p.jemaatId);
        tugas++;
        slotsHere++;
        if (h) hadir++;
        if (checkedIn) hadirKeys.add(`${o.tanggal}|${p.jemaatId}`);
        const key = `${l.pelayananId}|${p.jemaatId}`;
        const pp = people.get(key) ?? { pelayanan: l.pelayananNama, nama: p.namaLengkap, peran: p.role, tugas: 0, hadir: 0 };
        pp.tugas++;
        if (h) pp.hadir++;
        people.set(key, pp);
      }
      perPel.set(l.pelayananId, a);
    }
    perPertemuanMap[`${o.ibadahId}|${o.tanggal}`] = { pelayan: occPeople.size, hadir: occHadir.size };
    const pi = perIbadah[o.ibadahId] ?? { tugas: 0, pertemuan: 0, perPertemuan: null };
    pi.tugas += slotsHere;
    pi.pertemuan++;
    pi.perPertemuan = r1(pi.tugas / pi.pertemuan);
    perIbadah[o.ibadahId] = pi;
  }

  const di_luar = Math.max(0, totalHadir - hadirKeys.size);
  const pelayanTanpaCheckin = [...pelayanKeys].filter((k) => !attended.has(k)).length;
  const weeks = [...new Set([...wk.values()].map((x) => x.week))].sort();
  const rowsBy = new Map<string, TeamReport['perMinggu']['rows'][number]>();
  const totalPerWeek: Record<string, number> = {};
  for (const x of wk.values()) {
    const r = rowsBy.get(x.ibadahId) ?? { ibadahId: x.ibadahId, cells: {}, total: 0 };
    r.cells[x.week] = { pelayan: x.orang.size, hadir: x.hadir.size };
    r.total += x.orang.size;
    rowsBy.set(x.ibadahId, r);
  }
  for (const [w, s] of weekPeople) totalPerWeek[w] = s.size;
  return {
    tim: perPel.size,
    petugas: allPetugas.size,
    tugas,
    pertemuan: pertemuanDenganTim,
    perPertemuan: pertemuanDenganTim ? r1(tugas / pertemuanDenganTim) : null,
    hadir,
    persenHadir: pct(hadir, tugas),
    kehadiranPetugas: hadirKeys.size,
    pelayanTanpaCheckin,
    totalDiLokasi: totalHadir + pelayanTanpaCheckin,
    jemaatPerPetugas: tugas ? r1(di_luar / tugas) : null,
    perPelayanan: [...perPel.entries()]
      .map(([pelayananId, a]) => ({
        pelayananId,
        nama: a.nama,
        petugas: a.petugas.size,
        tugas: a.tugas,
        pertemuan: a.pertemuan,
        perPertemuan: a.pertemuan ? r1(a.tugas / a.pertemuan) : null,
        hadir: a.hadir,
        persenHadir: pct(a.hadir, a.tugas),
        kosong: a.kosong,
      }))
      .sort((x, y) => y.tugas - x.tugas || x.nama.localeCompare(y.nama)),
    perIbadah,
    perPertemuanMap,
    perMinggu: { weeks, rows: [...rowsBy.values()].sort((a, b) => b.total - a.total), totalPerWeek },
    perMingguPelayanan: [...wkPel.values()]
      .filter((x) => x.orang.size > 0)
      .map((x) => ({ week: x.week, ibadahId: x.ibadahId, pelayanan: x.pelayanan, pelayan: x.orang.size, hadir: x.hadir.size }))
      .sort((a, b) => a.week.localeCompare(b.week) || a.ibadahId.localeCompare(b.ibadahId) || a.pelayanan.localeCompare(b.pelayanan)),
    daftar: [...people.values()].sort((x, y) => x.pelayanan.localeCompare(y.pelayanan) || y.tugas - x.tugas || x.nama.localeCompare(y.nama)),
  };
}

/** Ambil penugasan dari DB lalu hitung. */
export async function ibadahTeamReport(
  ids: string[],
  period: { from: Date; to: Date },
  occurrences: { ibadahId: string; tanggal: string; total: number }[],
  rows: { tanggalIbadah: Date; jemaat: { id: string } }[],
  totalHadir: number,
): Promise<TeamReport> {
  const linksRaw = ids.length
    ? await prisma.ibadahPelayanan.findMany({
        where: { ibadahId: { in: ids }, pelayanan: { isActive: true } },
        select: {
          ibadahId: true,
          pelayanan: { select: { id: true, nama: true } },
          petugas: {
            where: { OR: [{ tanggalIbadah: null }, { tanggalIbadah: { gte: period.from, lte: period.to } }] },
            select: {
              jemaatId: true,
              tanggalIbadah: true,
              jemaat: { select: { namaLengkap: true } },
              pelayananRole: { select: { nama: true } },
            },
          },
        },
      })
    : [];
  const links: TeamLink[] = linksRaw.map((l) => ({
    ibadahId: l.ibadahId,
    pelayananId: l.pelayanan.id,
    pelayananNama: l.pelayanan.nama,
    petugas: l.petugas.map((p) => ({ jemaatId: p.jemaatId, namaLengkap: p.jemaat.namaLengkap, role: p.pelayananRole.nama, tanggalIbadah: p.tanggalIbadah })),
  }));
  const attended = new Set(rows.map((r) => `${ymd(r.tanggalIbadah)}|${r.jemaat.id}`));
  return buildTeamReport(occurrences, links, attended, totalHadir);
}
