/**
 * Notifikasi pembatalan tiket oleh orang lain (2026-12) — lonceng + push (Saluran notifikasi) + English
 * (lib/notif-i18n.ts). Pemilik yang membatalkan sendiri tidak diberi tahu. Hanya akun yang sudah
 * memakai Els App (bukan tamu, sudah onboarding). Memakai tipe yang sudah ada (tanpa migrasi):
 * ibadah → IBADAH_CANCELLED, event → EVENT_CANCELLED_BY_ADMIN.
 */
import { prisma } from '@ecc/database';
import { createNotificationBatch } from './notification.js';
import { logger } from './logger.js';

const tglLabel = (d: Date | string) =>
  new Date(typeof d === 'string' ? `${d.slice(0, 10)}T00:00:00.000Z` : d).toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

/** Akun aktif Els App di antara `ids` (kecuali `exclude`). */
async function appUsers(ids: string[], exclude?: string | null): Promise<string[]> {
  const uniq = [...new Set(ids)].filter((id) => id && id !== exclude);
  if (!uniq.length) return [];
  const rows = await prisma.jemaat.findMany({
    where: { id: { in: uniq }, isActive: true, isTamu: false, onboardedAt: { not: null } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

async function namaOf(id: string): Promise<string> {
  const j = await prisma.jemaat.findUnique({ where: { id }, select: { namaLengkap: true } });
  return j?.namaLengkap ?? 'anggota keluarga';
}

/** Reservasi ibadah dibatalkan keluarga / pengajak (`byJemaatId`). */
export async function notifyReservasiCancelledBy(
  ownerIds: string[],
  byJemaatId: string,
  ibadah: { id: string; nama: string },
  tanggal: Date | string,
) {
  try {
    const to = await appUsers(ownerIds, byJemaatId);
    if (!to.length) return;
    const oleh = await namaOf(byJemaatId);
    await createNotificationBatch(to, {
      type: 'IBADAH_CANCELLED',
      title: `Reservasi dibatalkan: ${ibadah.nama}`,
      body: `Reservasi Anda di ${ibadah.nama} ${tglLabel(tanggal)} dibatalkan oleh ${oleh}.`,
      actionUrl: '/my-reservasi',
      metadata: { ibadahId: ibadah.id, tanggal: String(tanggal).slice(0, 10), kind: 'reservasi-cancel-by-family' },
    });
  } catch (err) {
    logger.warn({ err }, '[ticket-cancel] notifikasi reservasi batal gagal');
  }
}

/** Reservasi ibadah dibatalkan admin dari Portal. */
export async function notifyReservasiCancelledAdmin(ownerId: string, ibadah: { id: string; nama: string }, tanggal: Date | string) {
  try {
    const to = await appUsers([ownerId]);
    if (!to.length) return;
    await createNotificationBatch(to, {
      type: 'IBADAH_CANCELLED',
      title: `Reservasi dibatalkan: ${ibadah.nama}`,
      body: `Reservasi Anda di ${ibadah.nama} ${tglLabel(tanggal)} dibatalkan oleh admin ibadah. Hubungi admin bila ada pertanyaan.`,
      actionUrl: '/my-reservasi',
      metadata: { ibadahId: ibadah.id, tanggal: String(tanggal).slice(0, 10), kind: 'reservasi-cancel-admin' },
    });
  } catch (err) {
    logger.warn({ err }, '[ticket-cancel] notifikasi reservasi batal admin gagal');
  }
}

/** Pendaftaran event dibatalkan keluarga / pengajak (`byJemaatId`). */
export async function notifyEventCancelledBy(
  ownerIds: string[],
  byJemaatId: string,
  event: { id: string; judul: string; slug?: string | null },
) {
  try {
    const to = await appUsers(ownerIds, byJemaatId);
    if (!to.length) return;
    const oleh = await namaOf(byJemaatId);
    await createNotificationBatch(to, {
      type: 'EVENT_CANCELLED_BY_ADMIN',
      title: `Pendaftaran dibatalkan: ${event.judul}`,
      body: `Pendaftaran Anda di "${event.judul}" dibatalkan oleh ${oleh}.`,
      actionUrl: `/event/${event.slug || event.id}`,
      metadata: { eventId: event.id, kind: 'event-cancel-by-family' },
    });
  } catch (err) {
    logger.warn({ err }, '[ticket-cancel] notifikasi event batal gagal');
  }
}

/**
 * Event dihapus admin → semua peserta aktif (bukan BATAL) & pengajaknya diberi tahu.
 * Dipanggil SEBELUM event dihapus (partisipasi ikut terhapus).
 */
export async function notifyEventDeleted(event: { id: string; judul: string }) {
  try {
    const parts = await prisma.eventParticipation.findMany({
      where: { eventId: event.id, status: { not: 'BATAL' } },
      select: { jemaatId: true, invitedByJemaatId: true, donations: { where: { status: { not: 'BATAL' } }, select: { id: true }, take: 1 } },
    });
    if (!parts.length) return 0;
    const paid = new Set(parts.filter((p) => p.donations.length).flatMap((p) => [p.jemaatId, p.invitedByJemaatId ?? '']));
    const all = await appUsers(parts.flatMap((p) => [p.jemaatId, p.invitedByJemaatId ?? '']));
    const withPay = all.filter((id) => paid.has(id));
    const noPay = all.filter((id) => !paid.has(id));
    const base = {
      type: 'EVENT_CANCELLED_BY_ADMIN' as const,
      title: `Event dibatalkan: ${event.judul}`,
      actionUrl: '/my-reservasi',
      metadata: { eventId: event.id, kind: 'event-deleted' },
    };
    if (noPay.length) await createNotificationBatch(noPay, { ...base, body: `Event "${event.judul}" dibatalkan oleh panitia. Pendaftaran Anda ikut dibatalkan.` });
    if (withPay.length)
      await createNotificationBatch(withPay, {
        ...base,
        body: `Event "${event.judul}" dibatalkan oleh panitia. Pendaftaran Anda ikut dibatalkan. Hubungi panitia untuk pembayaran / pemberian yang sudah dikirim.`,
      });
    return parts.length;
  } catch (err) {
    logger.warn({ err }, '[ticket-cancel] notifikasi event dihapus gagal');
    return 0;
  }
}
