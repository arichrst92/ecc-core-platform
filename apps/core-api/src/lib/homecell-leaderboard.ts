/**
 * Leaderboard homecell & zona (2026-12) — top 10 berdasarkan track record dalam
 * periode (bawaan 3 bulan). Nilai 0–100 = gabungan berbobot:
 *   Kehadiran homecell 25 · Kehadiran ibadah 20 · Kehadiran event 10 · Keaktifan Els App 15
 *   · Spiritual journey 10 · Jumlah & pertumbuhan anggota 10 · Tamu / jiwa baru 10
 *   (tamu = dibawa ke homecell, ibadah, atau event oleh anggota).
 * Saring per cabang & kategori homecell (Single / Couple / Anak).
 */
import { prisma, type Prisma } from '@ecc/database';
import { eventPelayanRows, ibadahHadirCount } from './pelayan-hadir.js';

export const LB_WEIGHTS = { hc: 25, ibadah: 20, event: 10, app: 15, sj: 10, anggota: 10, tamu: 10 } as const;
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
  komponen: { hc: number; ibadah: number; event: number; app: number; sj: number; anggota: number; tamu: number };
  angka: {
    anggota: number;
    anggotaBaru: number;
    pertemuan: number;
    hadirHcPersen: number;
    ibadahPerMinggu: number; // rata-rata kehadiran ibadah per anggota per minggu
    eventPersen: number; // % anggota yang hadir ≥ 1 event
    appPersen: number;
    sjPersen: number; // % anggota yang sudah punya tahap spiritual journey
    sjNaik: number; // anggota yang naik tahap dalam periode
    tamu: number;
    tamuIbadah: number; // tamu yang diajak anggota ke ibadah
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
  const [ib, ev, act, sjAny, sjNew, tamuIb, tamuEv] = memberIds.length
    ? await Promise.all([
        // Kehadiran ibadah = check-in + bertugas sebagai pelayan (2026-12).
        ibadahHadirCount({ jemaatIds: memberIds, from: fromDay, to: now }),
        Promise.all([
          prisma.eventParticipation.groupBy({
            by: ['jemaatId'],
            where: { jemaatId: { in: memberIds }, status: 'HADIR', attendedAt: { gte: fromDay, lte: now } },
            _count: { _all: true },
          }),
          eventPelayanRows({ jemaatIds: memberIds, from: fromDay, to: now }),
        ]).then(([a, b]) => [...a.map((r) => r.jemaatId), ...b.map((r) => r.jemaatId)]),
        prisma.jemaatActivityMonthly.findMany({ where: { jemaatId: { in: memberIds }, month: { gte: fromMonth } }, select: { jemaatId: true }, distinct: ['jemaatId'] }),
        // Spiritual journey: sudah punya tahap (disetujui kapan pun / level terisi) & naik tahap dalam periode.
        prisma.jemaat.findMany({
          where: {
            id: { in: memberIds },
            OR: [{ spiritualJourneyLevel: { not: null } }, { spiritualJourneyRequests: { some: { status: 'APPROVED' } } }],
          },
          select: { id: true },
        }),
        prisma.spiritualJourneyRequest.findMany({
          where: { jemaatId: { in: memberIds }, status: 'APPROVED', reviewedAt: { gte: fromDay, lte: now } },
          select: { jemaatId: true },
          distinct: ['jemaatId'],
        }),
        // Tamu yang diajak anggota ke ibadah & event (hadir) dalam periode.
        prisma.reservasi.findMany({
          where: { invitedByJemaatId: { in: memberIds }, status: 'JOIN', tanggalIbadah: { gte: fromDay, lte: now } },
          select: { invitedByJemaatId: true, jemaatId: true },
          distinct: ['invitedByJemaatId', 'jemaatId'],
        }),
        prisma.eventParticipation.findMany({
          where: { invitedByJemaatId: { in: memberIds }, status: 'HADIR', attendedAt: { gte: fromDay, lte: now } },
          select: { invitedByJemaatId: true, jemaatId: true },
          distinct: ['invitedByJemaatId', 'jemaatId'],
        }),
      ])
    : [new Map<string, number>(), [] as string[], [], [], [], [], []];
  const ibadahBy = ib;
  const eventHadir = new Set<string>(ev);
  const appActive = new Set(act.map((a) => a.jemaatId));
  const sjPunya = new Set(sjAny.map((j) => j.id));
  const sjNaik = new Set(sjNew.map((r) => r.jemaatId));
  // Tamu per pengajak (anggota) → digabung ke homecell / zona pengajak.
  const tamuIbadahBy = new Map<string, Set<string>>();
  const tamuEventBy = new Map<string, Set<string>>();
  const push = (m: Map<string, Set<string>>, k: string | null, v: string) => {
    if (!k) return;
    const x = m.get(k) ?? new Set<string>();
    x.add(v);
    m.set(k, x);
  };
  for (const r of tamuIb) push(tamuIbadahBy, r.invitedByJemaatId, r.jemaatId);
  for (const r of tamuEv) push(tamuEventBy, r.invitedByJemaatId, r.jemaatId);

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
    tamu: Set<string>; // semua tamu unik (homecell + ibadah + event)
    tamuIbadah: Set<string>;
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
        tamuIbadah: new Set<string>(),
        tamuHadir: 0,
      } as Acc);
    u.homecellCount++;
    for (const m of h.members) {
      u.members.add(m.jemaatId);
      if (m.tanggalBergabung >= fromDay) u.baru++;
      for (const t of tamuIbadahBy.get(m.jemaatId) ?? []) {
        u.tamu.add(t);
        u.tamuIbadah.add(t);
      }
      for (const t of tamuEventBy.get(m.jemaatId) ?? []) u.tamu.add(t);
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
    const attends = ids.reduce((a, id) => a + (ibadahBy.get(id) ?? 0), 0);
    const tamu = Math.max(u.tamu.size, u.tamuHadir);
    const sjPunyaN = ids.filter((id) => sjPunya.has(id)).length;
    const sjNaikN = ids.filter((id) => sjNaik.has(id)).length;
    return {
      u,
      hcRate: pct(u.hadirHc, u.slotHc),
      ibadahRate: pct(attends, ids.length * weeks),
      ibadahPerMinggu: ids.length ? attends / ids.length / weeks : 0,
      eventRate: pct(ids.filter((id) => eventHadir.has(id)).length, ids.length),
      appRate: pct(ids.filter((id) => appActive.has(id)).length, ids.length),
      sjRate: pct(sjPunyaN, ids.length),
      sjNaikRate: pct(sjNaikN, ids.length),
      sjNaikN,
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
      event: Math.round(r.eventRate * 100),
      app: Math.round(r.appRate * 100),
      // Separuh: sudah punya tahap; separuh: naik tahap dalam periode (1/4 anggota naik = penuh).
      sj: Math.round(100 * (0.5 * r.sjRate + 0.5 * Math.min(1, r.sjNaikRate * 4))),
      anggota: Math.round(100 * (0.6 * (r.anggotaNorm / maxA) + 0.4 * (maxB ? r.baruNorm / maxB : 0))),
      tamu: Math.round(maxT ? (100 * r.tamuNorm) / maxT : 0),
    };
    const skor = Math.round(
      (k.hc * LB_WEIGHTS.hc +
        k.ibadah * LB_WEIGHTS.ibadah +
        k.event * LB_WEIGHTS.event +
        k.app * LB_WEIGHTS.app +
        k.sj * LB_WEIGHTS.sj +
        k.anggota * LB_WEIGHTS.anggota +
        k.tamu * LB_WEIGHTS.tamu) /
        100,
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
      eventPersen: Math.round(r.eventRate * 100),
      appPersen: Math.round(r.appRate * 100),
      sjPersen: Math.round(r.sjRate * 100),
      sjNaik: r.sjNaikN,
      tamu: r.tamu,
      tamuIbadah: r.u.tamuIbadah.size,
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
