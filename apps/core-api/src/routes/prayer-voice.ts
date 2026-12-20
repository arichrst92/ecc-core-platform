/**
 * Putar voice note prayer request — GET /prayer-voice/:prayerId?exp&sig
 * Tanpa JWT (dipakai pemutar audio app / <audio> Portal) — akses dijaga tanda
 * tangan HMAC berumur pendek. Voice note pendoa → dibagikan ke jemaat peminta,
 * pendoanya, dan admin Portal; voice note pengirim lama → hanya admin Portal.
 * Tanda tangan mengikat nama file → tahu file mana yang diminta.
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
    select: { voiceFile: true, voiceMime: true, pendoaVoiceFile: true, pendoaVoiceMime: true },
  });
  const exp = String(req.query.exp ?? '');
  const sig = String(req.query.sig ?? '');
  const candidates = [
    { file: row?.pendoaVoiceFile, mime: row?.pendoaVoiceMime },
    { file: row?.voiceFile, mime: row?.voiceMime },
  ].filter((c): c is { file: string; mime: string | null } => !!c.file);
  if (!candidates.length) throw NotFound('Voice note tidak ditemukan');
  const hit = candidates.find((c) => verifyPrayerVoiceSig(id, c.file, exp, sig));
  if (!hit) throw Forbidden('Link voice note kedaluwarsa. Buka ulang halamannya.');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.type(hit.mime ?? 'audio/mp4');
  res.sendFile(prayerVoicePath(hit.file), { acceptRanges: true });
});
