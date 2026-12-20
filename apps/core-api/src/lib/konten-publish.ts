/**
 * Terbit otomatis News & Renungan (2026-12).
 *
 * Konten dengan `autoPublish=true` tetap draft sampai `tanggal` tiba —
 * dihitung 00:00 di zona cabang tujuan (konten global / sinode = WIB).
 * Job menyetel isPublished=true, publishedAt=sekarang, autoPublish=false,
 * jadi bila admin membatalkan terbit (unpublish) konten tidak terbit lagi.
 *
 * Semua pembaca (app, website, /public/*) sudah menyaring isPublished=true →
 * tidak ada perubahan di app (semua versi).
 */
import { prisma } from '@ecc/database';
import { todayInTz, tzOr, wallToInstant } from './tz.js';
import { pushKontenPublished } from './push-broadcast.js';
import { logger } from './logger.js';

/** Zona konten: zona cabang tujuan, selain itu WIB. */
export async function kontenTz(cabangId: string | null | undefined): Promise<string> {
  if (!cabangId) return tzOr(null);
  const c = await prisma.cabangGereja.findUnique({ where: { id: cabangId }, select: { timezone: true } });
  return tzOr(c?.timezone);
}

/** Sudah waktunya terbit? `tanggal` = kolom @db.Date (UTC midnight). */
export function kontenDue(tanggal: Date | null | undefined, tz: string, now: Date = new Date()): boolean {
  if (!tanggal) return false;
  return tanggal.getTime() <= todayInTz(tz, now).getTime();
}

/** Job: terbitkan konten terjadwal yang tanggalnya sudah tiba. */
export async function publishDueKonten(now: Date = new Date()): Promise<{ published: number }> {
  // Saring kasar (zona paling timur ≤ UTC+14 → tanggal ≤ besok UTC), lalu tepat per zona.
  const horizon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const rows = await prisma.konten.findMany({
    where: { autoPublish: true, isPublished: false, tanggal: { not: null, lte: horizon } },
    select: { id: true, tipe: true, judul: true, tanggal: true, cabang: { select: { timezone: true } } },
    take: 500,
  });
  let published = 0;
  for (const r of rows) {
    if (!kontenDue(r.tanggal, tzOr(r.cabang?.timezone), now)) continue;
    // updateMany + syarat → aman bila admin mengubah di saat yang sama / dua proses.
    const res = await prisma.konten.updateMany({
      where: { id: r.id, autoPublish: true, isPublished: false },
      data: { isPublished: true, publishedAt: now, autoPublish: false },
    });
    if (res.count) {
      published += 1;
      // Centang "Kirim push" (2.5.2): dikirim mulai 06.00 zona cabang, bukan tengah malam.
      const tz = tzOr(r.cabang?.timezone);
      void pushKontenPublished(r.id, null, wallToInstant(todayInTz(tz, now), 6 * 60, tz)).catch(() => {});
      logger.info({ job: 'konten-auto-publish', id: r.id, tipe: r.tipe, judul: r.judul }, '📰 konten terbit otomatis');
    }
  }
  return { published };
}
