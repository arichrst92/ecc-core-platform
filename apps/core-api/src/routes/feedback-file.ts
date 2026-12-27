/**
 * Gambar lampiran Kritik & Saran — GET /feedback-file/:lampiranId?exp&sig[&thumb=1]
 * Tanpa JWT (dipakai <Image> app / <img> Portal) — akses dijaga tanda tangan HMAC
 * berumur pendek yang hanya dibuat untuk pengirim & admin menu Kritik & Saran.
 */
import { Router } from 'express';
import { prisma } from '@ecc/database';
import { Forbidden, NotFound } from '../lib/errors.js';
import { feedbackImagePath, verifyFeedbackSig } from '../lib/feedback-files.js';

export const feedbackFileRouter = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

feedbackFileRouter.get('/:id', async (req, res) => {
  const id = String(req.params.id ?? '');
  if (!UUID_RE.test(id)) throw NotFound('Gambar tidak ditemukan');
  if (!verifyFeedbackSig(id, String(req.query.exp ?? ''), String(req.query.sig ?? ''))) {
    throw Forbidden('Link gambar kedaluwarsa. Buka ulang halamannya.');
  }
  const row = await prisma.feedbackLampiran.findUnique({ where: { id }, select: { feedbackId: true } });
  if (!row) throw NotFound('Gambar tidak ditemukan');
  const thumb = req.query.thumb === '1';
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.type(thumb ? 'image/webp' : 'image/jpeg');
  res.sendFile(feedbackImagePath(row.feedbackId, id, thumb), (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});
