/**
 * Laporan Event — informasi level eksekutif (2026-11):
 *  keuangan per event, kuota terisi, tidak datang (no-show), pelayan per event,
 *  perjalanan tamu event (hadir ibadah → jadi jemaat → aktif), dan ringkasan
 *  periode sebelumnya.
 */
import { prisma } from '@ecc/database';

const pct1 = (a: number, b: number) => (b > 0 ? Math.round((a * 1000) / b) / 10 : null);
const num = (v: unknown) => (v == null ? 0 : Number(v));

export interface EventMoney {
  diterima: number;
  donasiTambahan: number;
  menunggu: number;
  pembayar: number;
  menungguOrang: number;
}

/**
 * Murni (diuji): uang per event dari EventDonation + pembayaran lama di
 * partisipasi (hanya bila partisipasi itu belum punya donasi utama).
 */
export function buildEventMoney(
  donations: { eventId: string; participationId: string; nominal: number; status: string; tambahan: boolean }[],
  legacy: { eventId: string; participationId: string; nominal: number; status: string; paidAt: Date | null }[],
): Map<string, EventMoney> {
  const out = new Map<string, EventMoney>();
  const get = (id: string) => {
    const x = out.get(id) ?? { diterima: 0, donasiTambahan: 0, menunggu: 0, pembayar: 0, menungguOrang: 0 };
    out.set(id, x);
    return x;
  };
  const primary = new Set(donations.filter((d) => !d.tambahan).map((d) => d.participationId));
  const payers = new Map<string, Set<string>>();
  const waiters = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, e: string, p: string) => {
    if (!m.has(e)) m.set(e, new Set());
    m.get(e)!.add(p);
  };
  for (const d of donations) {
    const x = get(d.eventId);
    if (d.status === 'BAYAR') {
      if (d.tambahan) x.donasiTambahan += d.nominal;
      else x.diterima += d.nominal;
      add(payers, d.eventId, d.participationId);
    } else if (d.status === 'MENUNGGU_VERIFIKASI') {
      x.menunggu += d.nominal;
      add(waiters, d.eventId, d.participationId);
    }
  }
  for (const l of legacy) {
    if (primary.has(l.participationId) || !l.nominal) continue;
    const x = get(l.eventId);
    if (l.status === 'BAYAR' || (l.status === 'HADIR' && l.paidAt)) {
      x.diterima += l.nominal;
      add(payers, l.eventId, l.participationId);
    } else if (l.status === 'MENUNGGU_VERIFIKASI') {
      x.menunggu += l.nominal;
      add(waiters, l.eventId, l.participationId);
    }
  }
  for (const [e, x] of out) {
    x.pembayar = payers.get(e)?.size ?? 0;
    x.menungguOrang = waiters.get(e)?.size ?? 0;
  }
  return out;
}

export async function eventMoney(ids: string[]) {
  if (!ids.length) return new Map<string, EventMoney>();
  const [dons, legacy] = await Promise.all([
    prisma.eventDonation.findMany({
      where: { participation: { eventId: { in: ids } }, status: { in: ['BAYAR', 'MENUNGGU_VERIFIKASI'] } },
      select: { participationId: true, nominalBayar: true, status: true, tambahan: true, participation: { select: { eventId: true } } },
    }),
    prisma.eventParticipation.findMany({
      where: { eventId: { in: ids }, nominalBayar: { not: null }, status: { in: ['BAYAR', 'HADIR', 'MENUNGGU_VERIFIKASI'] } },
      select: { id: true, eventId: true, nominalBayar: true, status: true, paidAt: true },
    }),
  ]);
  // Partisipasi yang punya donasi utama (status apa pun, termasuk BATAL) tidak memakai data lama.
  const anyPrimary = await prisma.eventDonation.findMany({
    where: { participation: { eventId: { in: ids } }, tambahan: false },
    select: { participationId: true },
  });
  const primarySet = new Set(anyPrimary.map((p) => p.participationId));
  return buildEventMoney(
    dons.map((d) => ({ eventId: d.participation.eventId, participationId: d.participationId, nominal: num(d.nominalBayar), status: d.status, tambahan: d.tambahan })),
    legacy
      .filter((l) => !primarySet.has(l.id))
      .map((l) => ({ eventId: l.eventId, participationId: l.id, nominal: num(l.nominalBayar), status: l.status, paidAt: l.paidAt })),
  );
}

/**
 * Pelayan (orang berbeda) per event. Semua pelayan yang ditugaskan DIHITUNG HADIR
 * (dikonfirmasi koordinator, 2026-12): `hadir` = `pelayan`. `checkin` = pelayan yang
 * juga punya partisipasi HADIR (sudah termasuk di angka hadir event);
 * `tanpaCheckin` = sisanya → total di lokasi = hadir event + tanpaCheckin.
 */
export async function eventServants(ids: string[]) {
  const out = new Map<string, { pelayan: number; tim: number; hadir: number; checkin: number; tanpaCheckin: number }>();
  if (!ids.length) return out;
  const links = await prisma.eventPelayanan.findMany({
    where: { eventId: { in: ids }, pelayanan: { isActive: true } },
    select: { eventId: true, petugas: { select: { jemaatId: true } } },
  });
  const people = new Map<string, Set<string>>();
  const tim = new Map<string, number>();
  for (const l of links) {
    if (!people.has(l.eventId)) people.set(l.eventId, new Set());
    for (const p of l.petugas) people.get(l.eventId)!.add(p.jemaatId);
    tim.set(l.eventId, (tim.get(l.eventId) ?? 0) + 1);
  }
  const allJemaat = [...new Set([...people.values()].flatMap((x) => [...x]))];
  const hadir = allJemaat.length
    ? await prisma.eventParticipation.findMany({
        where: { status: 'HADIR', eventId: { in: [...people.keys()] }, jemaatId: { in: allJemaat } },
        select: { eventId: true, jemaatId: true },
      })
    : [];
  const hadirBy = new Map<string, number>();
  for (const h of hadir) if (people.get(h.eventId)?.has(h.jemaatId)) hadirBy.set(h.eventId, (hadirBy.get(h.eventId) ?? 0) + 1);
  for (const [e, s] of people) {
    const checkin = hadirBy.get(e) ?? 0;
    out.set(e, { pelayan: s.size, tim: tim.get(e) ?? 0, hadir: s.size, checkin, tanpaCheckin: Math.max(0, s.size - checkin) });
  }
  return out;
}

/** Tamu event (hadir) → kemudian hadir ibadah → jadi jemaat → aktif di Els App (status sekarang). */
export async function eventGuestJourney(guestIds: string[]) {
  if (!guestIds.length) return { tamu: 0, hadirIbadah: 0, dihubungi: 0, jadiJemaat: 0, aktifApp: 0, persenJadiJemaat: null as number | null };
  const [ib, people, hc, act] = await Promise.all([
    prisma.reservasi.findMany({ where: { jemaatId: { in: guestIds }, status: 'JOIN' }, select: { jemaatId: true }, distinct: ['jemaatId'] }),
    prisma.jemaat.findMany({ where: { id: { in: guestIds } }, select: { id: true, isTamu: true, tamuFollowupById: true } }),
    prisma.homecellTamu.findMany({ where: { tamuId: { in: guestIds } }, select: { tamuId: true } }),
    prisma.$queryRaw<{ jid: string }[]>`SELECT DISTINCT jemaat_id AS jid FROM jemaat_activity_monthly WHERE jemaat_id = ANY(${guestIds}::uuid[])`.catch(() => [] as { jid: string }[]),
  ]);
  const hcSet = new Set(hc.map((h) => h.tamuId));
  const actSet = new Set(act.map((a) => a.jid));
  const jadi = people.filter((p) => !p.isTamu);
  return {
    tamu: people.length,
    hadirIbadah: ib.length,
    dihubungi: people.filter((p) => !!p.tamuFollowupById || hcSet.has(p.id)).length,
    jadiJemaat: jadi.length,
    aktifApp: jadi.filter((p) => actSet.has(p.id)).length,
    persenJadiJemaat: pct1(jadi.length, people.length),
  };
}
