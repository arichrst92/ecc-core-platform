/**
 * Event anak — point CKids otomatis saat check-in (2026-12).
 *
 * Event dengan `isKidsEvent` + `kidsPoint > 0`: peserta anak (≤ KIDS_MAX_AGE,
 * atau tanggungan / tamu tanpa tanggal lahir) yang check-in mendapat point
 * sekali per partisipasi. `kidsPointVia` menentukan cara check-in yang memberi
 * point: SCAN (petugas / usher), SELF (self check-in orang tua di app),
 * PORTAL (ditandai hadir admin). Self check-in yang tidak termasuk → orang tua
 * menerima notifikasi untuk mengambil point ke petugas; scan petugas setelah
 * itu memberi point (bila SCAN termasuk).
 *
 * Point memakai sumber KEHADIRAN_KIDS (sama dengan ibadah anak, app semua
 * versi sudah mengenalnya) dengan referenceId = id partisipasi; saldo masuk
 * cabang event (event sinode → cabang anak).
 */
import { prisma } from '@ecc/database';
import type { KidsPointVia } from '@ecc/shared-types';
import { logger } from './logger.js';
import { createNotificationBatch, resolveGuardianJemaatIds } from './notification.js';
import { eligibleForKids } from './reservasi-window.js';
import { DEFAULT_TZ } from './tz.js';

export type KidsPointResult = { amount: number; newBalance: number } | null;

/** Event memberi point untuk cara check-in ini? */
export function kidsPointOn(
  ev: { isKidsEvent: boolean; kidsPoint: number | null; kidsPointVia: string[] },
  via: KidsPointVia,
): boolean {
  return ev.isKidsEvent && (ev.kidsPoint ?? 0) > 0 && ev.kidsPointVia.includes(via);
}

async function loadCtx(participationId: string) {
  return prisma.eventParticipation.findUnique({
    where: { id: participationId },
    select: {
      id: true,
      status: true,
      jemaat: { select: { id: true, namaLengkap: true, tanggalLahir: true, primaryGuardianId: true, isTamu: true, cabangId: true } },
      event: {
        select: {
          id: true,
          judul: true,
          isKidsEvent: true,
          kidsPoint: true,
          kidsPointVia: true,
          cabangId: true,
          cabang: { select: { timezone: true } },
        },
      },
    },
  });
}

function isKid(j: { tanggalLahir: Date | null; primaryGuardianId: string | null; isTamu: boolean }, tz: string | null | undefined) {
  return eligibleForKids({ tanggalLahir: j.tanggalLahir, isDependent: !!j.primaryGuardianId || j.isTamu }, new Date(), tz || DEFAULT_TZ);
}

/**
 * Beri point check-in event anak (idempoten; aman dari scan ganda).
 * `byJemaatId` = jemaat pencatat (petugas / orang tua / admin).
 */
export async function awardEventKidsPoint(
  participationId: string,
  via: KidsPointVia,
  byJemaatId: string | null | undefined,
): Promise<KidsPointResult> {
  try {
    if (!byJemaatId) return null;
    const p = await loadCtx(participationId);
    if (!p || p.status !== 'HADIR' || !kidsPointOn(p.event, via)) return null;
    if (!isKid(p.jemaat, p.event.cabang?.timezone)) return null;
    const amount = p.event.kidsPoint!;
    const cabangId = p.event.cabangId ?? p.jemaat.cabangId;
    const res = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kids-point:${participationId}`}))`;
      const done = await tx.pointTransaction.findFirst({
        where: { source: 'KEHADIRAN_KIDS', referenceId: participationId },
        select: { id: true },
      });
      if (done) return null;
      const balance = await tx.jemaatPointBalance.upsert({
        where: { jemaatId_cabangId: { jemaatId: p.jemaat.id, cabangId } },
        create: { jemaatId: p.jemaat.id, cabangId, balance: amount },
        update: { balance: { increment: amount } },
      });
      await tx.pointTransaction.create({
        data: {
          jemaatId: p.jemaat.id,
          cabangId,
          type: 'EARN',
          amount,
          source: 'KEHADIRAN_KIDS',
          referenceId: participationId,
          note: `Kehadiran event ${p.event.judul}`.slice(0, 500),
          createdById: byJemaatId,
        },
      });
      return { amount, newBalance: balance.balance };
    });
    if (res) {
      const guardians = await resolveGuardianJemaatIds(p.jemaat.id);
      if (guardians.length) {
        await createNotificationBatch(guardians, {
          type: 'POINT_EARNED',
          title: `${p.jemaat.namaLengkap} +${res.amount} point`,
          body: `Dari kehadiran event ${p.event.judul}. Balance sekarang: ${res.newBalance} pts.`,
          actionUrl: '/ckids',
          metadata: { anakId: p.jemaat.id, amount: res.amount, newBalance: res.newBalance, source: 'KEHADIRAN_KIDS', eventId: p.event.id },
        });
      }
    }
    return res;
  } catch (err) {
    logger.warn({ err, participationId, via }, '[event-kids-point] gagal memberi point');
    return null;
  }
}

/**
 * Setelah self check-in: beri point bila SELF termasuk; bila tidak, kirim
 * notifikasi ke orang tua / wali untuk mengambil point ke petugas.
 */
export async function afterSelfCheckinKidsPoint(participationId: string, byJemaatId: string | null | undefined): Promise<void> {
  try {
    const p = await loadCtx(participationId);
    if (!p || p.status !== 'HADIR') return;
    const ev = p.event;
    if (!ev.isKidsEvent || (ev.kidsPoint ?? 0) <= 0) return;
    if (!isKid(p.jemaat, ev.cabang?.timezone)) return;
    if (ev.kidsPointVia.includes('SELF')) {
      await awardEventKidsPoint(participationId, 'SELF', byJemaatId);
      return;
    }
    if (!ev.kidsPointVia.includes('SCAN')) return; // tidak ada cara lain → tanpa pengingat
    const guardians = await resolveGuardianJemaatIds(p.jemaat.id);
    const targets = guardians.length ? guardians : byJemaatId ? [byJemaatId] : [];
    if (!targets.length) return;
    await createNotificationBatch(targets, {
      type: 'CKIDS_CHECKIN',
      title: `Ambil point ${p.jemaat.namaLengkap} di petugas`,
      body: `Untuk mendapatkan point setelah self check-in ${p.jemaat.namaLengkap} di ${ev.judul}, silakan mendatangi petugas / CKids stall untuk scan QR anak.`,
      actionUrl: `/event/${ev.id}`,
      metadata: { anakId: p.jemaat.id, eventId: ev.id, participationId, kind: 'POINT_AT_STALL' },
    });
  } catch (err) {
    logger.warn({ err, participationId }, '[event-kids-point] gagal memproses self check-in');
  }
}
