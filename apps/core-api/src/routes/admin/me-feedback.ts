/**
 * Kritik & Saran milik saya (mobile) — /admin/me/feedback
 *
 *   GET  /                → daftar kiriman saya (terbaru), + unread balasan admin
 *   POST /                → kirim { tipe, kategori, isi, appInfo? }
 *   GET  /:id             → detail + percakapan (tandai balasan admin terbaca)
 *   POST /:id/replies     → tanggapan lanjutan saya { isi }
 *   POST /:id/lampiran    → unggah 1 screenshot (multipart "file"; maks 3, ≤ 24 jam setelah kirim) — 2.5.3
 *   DELETE /:id/lampiran/:lampiranId → hapus screenshot saya (≤ 24 jam)
 */
import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import { NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { createFeedbackSchema, feedbackPersonSelect, replySchema } from '../../lib/feedback.js';
import { BadRequest } from '../../lib/errors.js';
import { apiBase } from '../../lib/worship.js';
import { FEEDBACK_MAX_LAMPIRAN, deleteFeedbackImage, feedbackUpload, lampiranOut, saveFeedbackImage } from '../../lib/feedback-files.js';

const LAMPIRAN_WINDOW_MS = 24 * 60 * 60 * 1000;

export const meFeedbackRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user;
}

async function loadMine(req: Request) {
  const u = me(req);
  const id = String(req.params.id ?? '');
  if (!UUID_RE.test(id)) throw NotFound('Kritik/saran tidak ditemukan');
  const fb = await prisma.feedback.findFirst({ where: { id, jemaatId: u.jemaatId } });
  if (!fb) throw NotFound('Kritik/saran tidak ditemukan');
  return { u, fb };
}

meFeedbackRouter.get('/', async (req, res) => {
  const u = me(req);
  const rows = await prisma.feedback.findMany({
    where: { jemaatId: u.jemaatId },
    orderBy: { lastActivityAt: 'desc' },
    take: 100,
    select: {
      id: true,
      tipe: true,
      kategori: true,
      isi: true,
      status: true,
      unreadForUser: true,
      createdAt: true,
      lastActivityAt: true,
      _count: { select: { replies: true } },
    },
  });
  res.json({
    success: true,
    data: rows.map(({ _count, ...r }) => ({ ...r, replyCount: _count.replies })),
  });
});

meFeedbackRouter.post('/', async (req, res) => {
  const u = me(req);
  const input = createFeedbackSchema.parse(req.body ?? {});
  const j = await prisma.jemaat.findUnique({ where: { id: u.jemaatId }, select: { cabangId: true } });
  const created = await prisma.feedback.create({
    data: {
      jemaatId: u.jemaatId,
      cabangId: j?.cabangId ?? null,
      tipe: input.tipe,
      kategori: input.kategori,
      isi: input.isi,
      appInfo: input.appInfo ?? null,
    },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'feedback',
    resourceId: created.id,
    resourceLabel: `Masukan (${input.tipe} · ${input.kategori})`,
    metadata: { tipe: input.tipe, kategori: input.kategori },
  });
  res.status(201).json({
    success: true,
    data: created,
    message: 'Terima kasih! Kritik/saran Anda sudah kami terima.',
  });
});

meFeedbackRouter.get('/:id', async (req, res) => {
  const { fb } = await loadMine(req);
  const replies = await prisma.feedbackReply.findMany({
    where: { feedbackId: fb.id },
    orderBy: { createdAt: 'asc' },
    select: { id: true, isi: true, fromAdmin: true, createdAt: true, author: { select: feedbackPersonSelect } },
  });
  if (fb.unreadForUser) {
    await prisma.feedback.update({ where: { id: fb.id }, data: { unreadForUser: false } });
  }
  const lampiran = await prisma.feedbackLampiran.findMany({
    where: { feedbackId: fb.id },
    orderBy: { createdAt: 'asc' },
    select: { id: true, width: true, height: true },
  });
  res.json({
    success: true,
    data: {
      ...fb,
      lampiran: lampiranOut(lampiran, apiBase(req)),
      unreadForUser: false,
      // Nama admin tidak ditampilkan ke jemaat — cukup "Tim Gereja".
      replies: replies.map((r) => ({ ...r, author: r.fromAdmin ? null : r.author })),
    },
  });
});

meFeedbackRouter.post('/:id/replies', async (req, res) => {
  const { u, fb } = await loadMine(req);
  const { isi } = replySchema.parse(req.body ?? {});
  const now = new Date();
  const [reply] = await prisma.$transaction([
    prisma.feedbackReply.create({
      data: { feedbackId: fb.id, authorJemaatId: u.jemaatId, fromAdmin: false, isi },
      select: { id: true, isi: true, fromAdmin: true, createdAt: true },
    }),
    prisma.feedback.update({
      where: { id: fb.id },
      // Tanggapan baru dari jemaat membuka kembali yang sudah selesai.
      data: { lastActivityAt: now, status: fb.status === 'SELESAI' ? 'DIPROSES' : fb.status },
    }),
  ]);
  audit(req, {
    action: 'CREATE',
    resource: 'feedback_reply',
    resourceId: reply.id,
    resourceLabel: 'Balasan jemaat pada masukan',
    metadata: { feedbackId: fb.id, dibukaKembali: fb.status === 'SELESAI' },
  });
  res.status(201).json({ success: true, data: reply });
});

meFeedbackRouter.post('/:id/lampiran', feedbackUpload(), async (req, res) => {
  const { fb } = await loadMine(req);
  const file = (req as unknown as { file?: Express.Multer.File }).file;
  if (!file) throw BadRequest('Pilih gambar yang akan dikirim.');
  if (Date.now() - fb.createdAt.getTime() > LAMPIRAN_WINDOW_MS) {
    throw BadRequest('Screenshot hanya bisa ditambahkan sampai 24 jam setelah kritik/saran dikirim. Kirim lewat chat dengan tim gereja.');
  }
  const n = await prisma.feedbackLampiran.count({ where: { feedbackId: fb.id } });
  if (n >= FEEDBACK_MAX_LAMPIRAN) throw BadRequest(`Maksimal ${FEEDBACK_MAX_LAMPIRAN} screenshot per kritik/saran.`);
  const id = crypto.randomUUID();
  const saved = await saveFeedbackImage(fb.id, id, file);
  const row = await prisma.feedbackLampiran.create({
    data: { id, feedbackId: fb.id, size: saved.size, width: saved.width ?? null, height: saved.height ?? null },
    select: { id: true, width: true, height: true },
  });
  audit(req, { action: 'CREATE', resource: 'feedback_lampiran', resourceId: row.id, resourceLabel: 'Screenshot kritik/saran', metadata: { feedbackId: fb.id } });
  res.status(201).json({ success: true, data: lampiranOut([row], apiBase(req))[0] });
});

meFeedbackRouter.delete('/:id/lampiran/:lampiranId', async (req, res) => {
  const { fb } = await loadMine(req);
  if (Date.now() - fb.createdAt.getTime() > LAMPIRAN_WINDOW_MS) throw BadRequest('Screenshot tidak bisa dihapus lagi (lebih dari 24 jam).');
  const lid = String(req.params.lampiranId ?? '');
  const row = UUID_RE.test(lid) ? await prisma.feedbackLampiran.findFirst({ where: { id: lid, feedbackId: fb.id } }) : null;
  if (!row) throw NotFound('Screenshot tidak ditemukan');
  await prisma.feedbackLampiran.delete({ where: { id: row.id } });
  await deleteFeedbackImage(fb.id, row.id);
  res.json({ success: true, data: { id: row.id } });
});
