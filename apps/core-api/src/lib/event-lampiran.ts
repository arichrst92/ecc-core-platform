/**
 * Lampiran event (2026-12) — dibaca detail event (app/Portal) & website publik.
 *
 * visibilitas:
 *   SEMUA   → siapa pun yang bisa membuka detail event (website publik juga, bila event publik)
 *   PESERTA → hanya yang terdaftar (diri / keluarga, bukan BATAL), pelayan event, atau pengelola event (Portal)
 *
 * App ≤ 2.5.1 mengabaikan field `lampiran` (tidak tampil); 2.5.2 menampilkan bagian "Lampiran".
 */
import { prisma } from '@ecc/database';

export const LAMPIRAN_VISIBILITAS = ['SEMUA', 'PESERTA'] as const;
export type LampiranVisibilitas = (typeof LAMPIRAN_VISIBILITAS)[number];

export const MAX_LAMPIRAN_PER_EVENT = 20;

export const lampiranSelect = {
  id: true,
  nama: true,
  deskripsi: true,
  fileUrl: true,
  fileMime: true,
  fileName: true,
  fileSize: true,
  visibilitas: true,
  urutan: true,
  createdAt: true,
} as const;

export const lampiranOrder = [{ urutan: 'asc' as const }, { createdAt: 'asc' as const }];

/**
 * Lampiran yang boleh dilihat + jumlah lampiran khusus peserta yang disembunyikan
 * (app/website menulis "N lampiran khusus peserta").
 */
export async function lampiranFor(eventId: string, canSeePeserta: boolean) {
  const rows = await prisma.eventLampiran.findMany({ where: { eventId }, orderBy: lampiranOrder, select: lampiranSelect });
  const lampiran = canSeePeserta ? rows : rows.filter((r) => r.visibilitas !== 'PESERTA');
  return { lampiran, lampiranTerkunci: rows.length - lampiran.length };
}
