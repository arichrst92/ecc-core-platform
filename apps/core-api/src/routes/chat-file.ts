/**
 * File chat — GET /chat-file/:messageId?v=full|thumb&exp&sig
 * Tanpa JWT (dipakai <Image>/<audio> app & Portal); akses dijaga tanda tangan HMAC
 * berumur 6 jam yang hanya dibagikan ke anggota ruang lewat /admin/me/chat.
 */
import { Router } from 'express';
import { prisma } from '@ecc/database';
import { Forbidden, NotFound } from '../lib/errors.js';
import { UUID_RE, chatFileDisplayName, verifyFileSig } from '../lib/chat.js';
import { chatFilePath } from '../lib/chat-files.js';

export const chatFileRouter = Router();

chatFileRouter.get('/:id', async (req, res) => {
  const id = String(req.params.id ?? '');
  const v = req.query.v === 'thumb' ? 'thumb' : 'full';
  if (!UUID_RE.test(id)) throw NotFound('File tidak ditemukan');
  if (!verifyFileSig(id, v, String(req.query.exp ?? ''), String(req.query.sig ?? ''))) throw Forbidden('Link file kedaluwarsa. Buka ulang percakapannya.');
  const m = await prisma.chatMessage.findUnique({ where: { id }, select: { roomId: true, fileName: true, fileMime: true, deletedAt: true } });
  if (!m?.fileName || m.deletedAt) throw NotFound('File tidak ditemukan');
  // File pesan tidak pernah berubah (hapus = 404) → cache selama tanda tangan berlaku.
  res.setHeader('Cache-Control', 'private, max-age=21600, immutable');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.type(v === 'thumb' ? 'image/webp' : (m.fileMime ?? 'application/octet-stream'));
  // Dokumen (2.5.2): nama asli saat diunduh / dibuka; PDF & teks tetap bisa dilihat langsung di browser.
  const docName = /^[0-9a-f-]{36}__/i.test(m.fileName) ? chatFileDisplayName(m.fileName) : null;
  if (docName && v === 'full') {
    const inline = /^(application\/pdf|text\/plain)/.test(m.fileMime ?? '');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${docName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(docName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  res.sendFile(chatFilePath(m.roomId, m.fileName, v === 'thumb'), { acceptRanges: true }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});
