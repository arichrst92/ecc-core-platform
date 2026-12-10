/**
 * Leaderboard homecell & zona (2026-12) — top 10 berdasarkan track record dalam
 * periode (bawaan 3 bulan). Nilai 0–100 = gabungan berbobot:
 *   Kehadiran homecell 30 · Kehadiran ibadah/event anggota 25 · Keaktifan Els App 20
 *   · Jumlah & pertumbuhan anggota 15 · Tamu / jiwa baru 10.
 * Saring per cabang & kategori homecell (Single / Couple / Anak).
 */
import { prisma, type Prisma } from '@ecc/database';

export const LB_WEIGHTS = { hc: 30, ibadah: 25, app: 20, anggota: 15, tamu: 10 } as const;
export type LbType = 'homecell' | 'zona';
export type LbFilter = { type: LbType; cabangId?: string; kategori?: string; bulan: number };

type Person = { id: string; nama: string; fotoUrl: string | null };
export type LbRow = {
  rank: number;
  id: string;
  nama: string;
  cabang: string | null;
  kategori: string | null;
  zona: { id: string; nama: string } | null;
  leader: Person | null; // PIC homecell / PIC zona
  pastors: Person[];
  homecellCount: number;
  skor: number;
  komponen: { hc: number; ibadah: number; app: number; anggota: number; tamu: number };
  angka: {
    anggota: number;
    anggotaBaru: number;
    pertemuan: number;
    hadirHcPersen: number;
    ibadahPerMinggu: number; // rata-rata kehadiran ibadah+event per anggota per minggu
    appPersen: number;
    tamu: number;
  };
};

const pct = (n: number, d: number) => (d > 0 ? Math.min(1, n / d) : 0);
const DAY = 86_400_000;

export async function buildLeaderboard(f: LbFilter) {
  const bulan = [1, 3, 6, 12].includes(f.bulan) ? f.bulan : 3;
  const now = new Date();
  const from = new Date(now);
  from.setUTCMonth(from.getUTCMonth() - bulan);
  const fromDay = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const fromMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const weeks = Math.max(1, (now.getTime() - fromDay.getTime()) / (7 * DAY));
  const kategori = f.kategori && ['SINGLE', 'COUPLE', 'ANAK'].includes(f.kategori) ? (f.kategori as 'SINGLE' | 'COUPLE' | 'ANAK') : undefined;

  const where: Prisma.HomecellWhereInput = {
    isActive: true,
    area: { isActive: true, ...(f.cabangId ? { cabangId: f.cabangId } : {}) },
    ...(kategori ? { kategori } : {}),
  };
  const personSel = { select: { id: true, namaLengkap: true, fotoUrl: true } } as const;
  const hcs = await prisma.homecell.findMany({
    where,
    select: {
      id: true,
      nama: true,
      kategori: true,
      picJemaat: personSel,
      area: {
        select: {
          id: true,
          nama: true,
          picJemaat: personSel,
          cabang: { select: { nama: true } },
          pastors: { select: { jemaat: personSel } },
        },
      },
      members: { where: { isActive: true }, select: { jemaatId: true, tanggalBergabung: true } },
      schedules: {
        where: { tanggal: { gte: fromDay, lte: now } },
        select: { _count: { select: { attendances: true, tamuAttendances: true } } },
      },
      tamu: { where: { createdAt: { gte: fromDay } }, select: { tamuId: true } },
    },
  });
  const memberIds = [...new Set(hcs.flatMap((h) => h.members.map((m) => m.jemaatId)))];
  const [ib, ev, act] = memberIds.length
    ? await Promise.all([
        prisma.reservasi.groupBy({
          by: ['jemaatId'],
          where: { jemaatId: { in: memberIds }, status: 'JOIN', tanggalIbadah: { gte: fromDay, lte: now } },
          _count: { _all: true },
        }),
        prisma.eventParticipation.groupBy({
          by: ['jemaatId'],
          where: { jemaatId: { in: memberIds }, status: 'HADIR', attendedAt: { gte: fromDay, lte: now } },
          _count: { _all: true },
        }),
        prisma.jemaatActivityMonthly.findMany({ where: { jemaatId: { in: memberIds }, month: { gte: fromMonth } }, select: { jemaatId: true }, distinct: ['jemaatId'] }),
      ])
    : [[], [], []];
  const attendBy = new Map<string, number>();
  for (const r of ib) attendBy.set(r.jemaatId, (attendBy.get(r.jemaatId) ?? 0) + r._count._all);
  for (const r of ev) attendBy.set(r.jemaatId, (attendBy.get(r.jemaatId) ?? 0) + r._count._all);
  const appActive = new Set(act.map((a) => a.jemaatId));

  // Unit = homecell atau zona (gabungan homecell-nya).
  type Acc = {
    id: string;
    nama: string;
    cabang: string | null;
    kategori: string | null;
    zona: { id: string; nama: string } | null;
    leader: Person | null;
    pastors: Person[];
    homecellCount: number;
    members: Set<string>;
    baru: number;
    pertemuan: number;
    hadirHc: number; // jumlah absen di pertemuan yang tercatat
    slotHc: number; // anggota × pertemuan tercatat
    tamu: Set<string>;
    tamuHadir: number;
  };
  const P = (j: { id: string; namaLengkap: string; fotoUrl: string | null } | null): Person | null =>
    j ? { id: j.id, nama: j.namaLengkap, fotoUrl: j.fotoUrl } : null;
  const units = new Map<string, Acc>();
  for (const h of hcs) {
    const key = f.type === 'zona' ? h.area.id : h.id;
    const u =
      units.get(key) ??
      ({
        id: key,
        nama: f.type === 'zona' ? h.area.nama : h.nama,
        cabang: h.area.cabang?.nama ?? null,
        kategori: f.type === 'zona' ? null : (h.kategori ?? null),
        zona: f.type === 'zona' ? null : { id: h.area.id, nama: h.area.nama },
        leader: f.type === 'zona' ? P(h.area.picJemaat) : P(h.picJemaat),
        pastors: h.area.pastors.map((p) => P(p.jemaat)!).filter(Boolean),
        homecellCount: 0,
        members: new Set<string>(),
        baru: 0,
        pertemuan: 0,
        hadirHc: 0,
        slotHc: 0,
        tamu: new Set<string>(),
        tamuHadir: 0,
      } as Acc);
    u.homecellCount++;
    for (const m of h.members) {
      u.members.add(m.jemaatId);
      if (m.tanggalBergabung >= fromDay) u.baru++;
    }
    const recorded = h.schedules.filter((s) => s._count.attendances > 0);
    u.pertemuan += recorded.length;
    u.hadirHc += recorded.reduce((a, s) => a + s._count.attendances, 0);
    u.slotHc += recorded.length * Math.max(1, h.members.length);
    u.tamuHadir += h.schedules.reduce((a, s) => a + s._count.tamuAttendances, 0);
    for (const t of h.tamu) u.tamu.add(t.tamuId);
    units.set(key, u);
  }

  const list = [...units.values()].filter((u) => u.members.size > 0);
  const raw = list.map((u) => {
    const ids = [...u.members];
    const attends = ids.reduce((a, id) => a + (attendBy.get(id) ?? 0), 0);
    const tamu = Math.max(u.tamu.size, u.tamuHadir);
    return {
      u,
      hcRate: pct(u.hadirHc, u.slotHc),
      ibadahRate: pct(attends, ids.length * weeks),
      ibadahPerMinggu: ids.length ? attends / ids.length / weeks : 0,
      appRate: pct(ids.filter((id) => appActive.has(id)).length, ids.length),
      anggota: ids.length,
      // Zona dibandingkan per homecell supaya zona besar tidak otomatis menang.
      anggotaNorm: ids.length / (f.type === 'zona' ? u.homecellCount : 1),
      baruNorm: u.baru / (f.type === 'zona' ? u.homecellCount : 1),
      tamu,
      tamuNorm: tamu / (f.type === 'zona' ? u.homecellCount : 1),
    };
  });
  const maxA = Math.max(1, ...raw.map((r) => r.anggotaNorm));
  const maxB = Math.max(0, ...raw.map((r) => r.baruNorm));
  const maxT = Math.max(0, ...raw.map((r) => r.tamuNorm));
  const scored = raw.map((r) => {
    const k = {
      hc: Math.round(r.hcRate * 100),
      ibadah: Math.round(r.ibadahRate * 100),
      app: Math.round(r.appRate * 100),
      anggota: Math.round(100 * (0.6 * (r.anggotaNorm / maxA) + 0.4 * (maxB ? r.baruNorm / maxB : 0))),
      tamu: Math.round(maxT ? (100 * r.tamuNorm) / maxT : 0),
    };
    const skor = Math.round(
      (k.hc * LB_WEIGHTS.hc + k.ibadah * LB_WEIGHTS.ibadah + k.app * LB_WEIGHTS.app + k.anggota * LB_WEIGHTS.anggota + k.tamu * LB_WEIGHTS.tamu) / 100,
    );
    return { r, k, skor };
  });
  scored.sort((a, b) => b.skor - a.skor || b.r.anggota - a.r.anggota || a.r.u.nama.localeCompare(b.r.u.nama, 'id'));
  const rows: LbRow[] = scored.slice(0, 10).map(({ r, k, skor }, i) => ({
    rank: i + 1,
    id: r.u.id,
    nama: r.u.nama,
    cabang: r.u.cabang,
    kategori: r.u.kategori,
    zona: r.u.zona,
    leader: r.u.leader,
    pastors: r.u.pastors,
    homecellCount: r.u.homecellCount,
    skor,
    komponen: k,
    angka: {
      anggota: r.anggota,
      anggotaBaru: r.u.baru,
      pertemuan: r.u.pertemuan,
      hadirHcPersen: Math.round(r.hcRate * 100),
      ibadahPerMinggu: Math.round(r.ibadahPerMinggu * 10) / 10,
      appPersen: Math.round(r.appRate * 100),
      tamu: r.tamu,
    },
  }));
  const cab = f.cabangId ? await prisma.cabangGereja.findUnique({ where: { id: f.cabangId }, select: { nama: true } }) : null;
  return {
    type: f.type,
    bulan,
    dari: fromDay.toISOString().slice(0, 10),
    sampai: now.toISOString().slice(0, 10),
    cabang: cab?.nama ?? null,
    kategori: kategori ?? null,
    dinilai: scored.length,
    rataRata: scored.length ? Math.round(scored.reduce((a, s) => a + s.skor, 0) / scored.length) : 0,
    bobot: LB_WEIGHTS,
    rows,
  };
}
export type Leaderboard = Awaited<ReturnType<typeof buildLeaderboard>>;
