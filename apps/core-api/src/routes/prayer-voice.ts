/**
 * Putar voice note prayer request — GET /prayer-voice/:prayerId?exp&sig
 * Tanpa JWT (dipakai pemutar audio app / <audio> Portal) — akses dijaga tanda
 * tangan HMAC berumur pendek yang hanya dibagikan ke pengirim, petugasnya, dan
 * admin Portal (menu prayer-request).
 */
import { Router } from 'express';
import { prisma } from '@ecc/database';
import { Forbidden, NotFound } from '../lib/errors.js';
import { UUID_RE } from '../lib/prayer.js';
import { prayerVoicePath, verifyPrayerVoiceSig } from '../lib/prayer-voice.js';

export const prayerVoiceRouter = Router();

prayerVoiceRouter.get('/:id', async (req, res) => {
  const id = String(req.params.id ?? '');
  if (!UUID_RE.test(id)) throw NotFound('Voice note tidak ditemukan');
  const row = await prisma.prayerRequest.findFirst({
    where: { id, deletedAt: null },
    select: { voiceFile: true, voiceMime: true },
  });
  if (!row?.voiceFile) throw NotFound('Voice note tidak ditemukan');
  if (!verifyPrayerVoiceSig(id, row.voiceFile, String(req.query.exp ?? ''), String(req.query.sig ?? ''))) {
    throw Forbidden('Link voice note kedaluwarsa. Buka ulang halamannya.');
  }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.type(row.voiceMime ?? 'audio/mp4');
  res.sendFile(prayerVoicePath(row.voiceFile), { acceptRanges: true });
});
