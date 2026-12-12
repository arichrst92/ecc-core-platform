/**
 * Ulasan jemaat untuk ibadah / event dari tiket — /admin/me/reviews
 *
 *   GET ?kind=IBADAH|EVENT&ticketId=<reservasiId|participationId>
 *       → { window, review|null }
 *   PUT { kind, ticketId, rating 1–5, komentar?, isAnonim? } → simpan/ubah
 *
 * Pemilik tiket ATAU keluarganya (pasangan, anak, orang tua, relasi keluarga lain,
 * tamu yang diajak — 2026-12). Ulasan tetap milik tiket itu (satu per tiket, atas
 * nama pemilik tiket); siapa yang menulis dicatat di audit.
 * Dibuka saat acara dimulai s/d 14 hari setelah selesai.
 */
import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import { z } from 'zod';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { eventReviewWindow, ibadahReviewWindow, type ReviewWindow } from '../../lib/service-review.js';
import { getFamilyJemaatIds } from '../../lib/family-relation.js';

/** Boleh mengulas tiket orang lain: anggota keluarga saya, atau tamu yang saya ajak ke acara itu. */
async function canReviewFor(me: string, ownerId: string, invitedBy: string | null): Promise<boolean> {
  if (ownerId === me || invitedBy === me) return true;
  return (await getFamilyJemaatIds(me)).has(ownerId);
}

export const meReviewRouter = Router();

const kindSchema = z.enum(['IBADAH', 'EVENT']);

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}

const REASON_TEXT: Record<string, string> = {
  NOT_STARTED: 'Ulasan bisa diberikan setelah acara dimulai.',
  CLOSED: 'Masa pemberian ulasan sudah berakhir.',
  CANCELLED: 'Tiket ini dibatalkan.',
  NOT_OWNER: 'Hanya pemilik tiket atau keluarganya yang bisa memberi ulasan.',
  DISABLED: 'Ulasan tidak dibuka untuk acara ini.',
};

async function loadTicket(kind: 'IBADAH' | 'EVENT', ticketId: string, jemaatId: string) {
  if (kind === 'IBADAH') {
    const r = await prisma.reservasi.findUnique({
      where: { id: ticketId },
      select: {
        id: true,
        jemaatId: true,
        invitedByJemaatId: true,
        status: true,
        tanggalIbadah: true,
        ibadahId: true,
        ibadah: { select: { jamMulai: true, jamSelesai: true, allowReview: true, cabangId: true, cabang: { select: { timezone: true } } } },
        review: true,
      },
    });
    if (!r) throw NotFound('Tiket tidak ditemukan');
    const base = ibadahReviewWindow(r, r.ibadah.cabang?.timezone);
    const win: ReviewWindow = !r.ibadah.allowReview
      ? { ...base, open: false, reason: 'DISABLED' }
      : !(await canReviewFor(jemaatId, r.jemaatId, r.invitedByJemaatId))
        ? { ...base, open: false, reason: 'NOT_OWNER' }
        : base;
    return {
      win,
      review: r.review,
      target: { kind, reservasiId: r.id, ibadahId: r.ibadahId, tanggal: r.tanggalIbadah, cabangId: r.ibadah.cabangId, jemaatId: r.jemaatId },
    };
  }
  const p = await prisma.eventParticipation.findUnique({
    where: { id: ticketId },
    select: {
      id: true,
      jemaatId: true,
      invitedByJemaatId: true,
      status: true,
      eventId: true,
      event: { select: { tanggalMulai: true, tanggalSelesai: true, jamMulai: true, jamSelesai: true, allowReview: true, cabangId: true, cabang: { select: { timezone: true } } } },
      review: true,
    },
  });
  if (!p) throw NotFound('Tiket tidak ditemukan');
  const base = eventReviewWindow(p, p.event.cabang?.timezone);
  const win: ReviewWindow = !p.event.allowReview
    ? { ...base, open: false, reason: 'DISABLED' }
    : !(await canReviewFor(jemaatId, p.jemaatId, p.invitedByJemaatId))
      ? { ...base, open: false, reason: 'NOT_OWNER' }
      : base;
  return {
    win,
    review: p.review,
    target: { kind, participationId: p.id, eventId: p.eventId, cabangId: p.event.cabangId, jemaatId: p.jemaatId },
  };
}

const present = (win: ReviewWindow, review: { rating: number; komentar: string | null; isAnonim: boolean; updatedAt: Date } | null) => ({
  window: { ...win, reasonText: win.reason ? REASON_TEXT[win.reason] : null },
  review: review ? { rating: review.rating, komentar: review.komentar, isAnonim: review.isAnonim, updatedAt: review.updatedAt.toISOString() } : null,
});

meReviewRouter.get('/', async (req, res) => {
  const jemaatId = me(req);
  const kind = kindSchema.parse(String(req.query.kind ?? '').toUpperCase());
  const ticketId = z.string().uuid().parse(req.query.ticketId);
  const t = await loadTicket(kind, ticketId, jemaatId);
  // Ulasan dimatikan → tanpa data ulasan (app lama pun menyembunyikan kartu).
  if (t.win.reason === 'DISABLED') return res.json({ success: true, data: present(t.win, null) });
  // Bukan pemilik & bukan keluarga → status saja, tanpa data ulasan orang lain.
  if (t.win.reason === 'NOT_OWNER') return res.json({ success: true, data: present(t.win, null) });
  // Pemilik / keluarga melihat ulasan tiket itu (bisa ditulis keluarga lain) supaya bisa diubah.
  res.json({ success: true, data: present(t.win, t.review) });
});

const putSchema = z.object({
  kind: kindSchema,
  ticketId: z.string().uuid(),
  rating: z.coerce.number().int().min(1).max(5),
  komentar: z.string().trim().max(1000).optional().nullable(),
  isAnonim: z.boolean().optional(),
});

meReviewRouter.put('/', async (req, res) => {
  const jemaatId = me(req);
  const input = putSchema.parse(req.body ?? {});
  const t = await loadTicket(input.kind, input.ticketId, jemaatId);
  if (t.win.reason === 'NOT_OWNER') throw Forbidden(REASON_TEXT.NOT_OWNER!);
  if (!t.win.open) throw BadRequest(REASON_TEXT[t.win.reason ?? 'CLOSED'] ?? 'Ulasan belum bisa diberikan.');
  const data = {
    rating: input.rating,
    komentar: input.komentar?.trim() || null,
    isAnonim: input.isAnonim ?? false,
  };
  const tg = t.target;
  const saved =
    tg.kind === 'IBADAH'
      ? await prisma.serviceReview.upsert({
          where: { reservasiId: tg.reservasiId },
          // Ulasan atas nama pemilik tiket (bukan penulis) — penulis tercatat di audit.
          create: { kind: 'IBADAH', reservasiId: tg.reservasiId, ibadahId: tg.ibadahId, tanggal: tg.tanggal, cabangId: tg.cabangId, jemaatId: tg.jemaatId, ...data },
          update: data,
        })
      : await prisma.serviceReview.upsert({
          where: { participationId: tg.participationId },
          create: { kind: 'EVENT', participationId: tg.participationId, eventId: tg.eventId, cabangId: tg.cabangId, jemaatId: tg.jemaatId, ...data },
          update: data,
        });
  const isNew = Math.abs(saved.updatedAt.getTime() - saved.createdAt.getTime()) < 1000;
  audit(req, {
    action: isNew ? 'CREATE' : 'UPDATE',
    resource: 'service_review',
    resourceId: saved.id,
    resourceLabel: `Ulasan ${tg.kind === 'IBADAH' ? 'ibadah' : 'event'} · ${input.rating} bintang${tg.jemaatId !== jemaatId ? ' (ditulis keluarga)' : ''}`,
    // Penulis = pengguna yang login (audit.actor); pemilik tiket bisa berbeda.
    metadata: {
      rating: input.rating,
      adaKomentar: !!data.komentar,
      isAnonim: data.isAnonim,
      pemilikTiketJemaatId: tg.jemaatId,
      ditulisOlehJemaatId: jemaatId,
      ditulisKeluarga: tg.jemaatId !== jemaatId,
    },
  });
  res.json({ success: true, data: present(t.win, saved) });
});
