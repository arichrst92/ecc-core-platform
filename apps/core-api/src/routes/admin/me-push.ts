/**
 * Push notifikasi (Els App 2.5.2) — /admin/me/push
 *
 *   POST   /token     { token, platform: ios|android, appVersion?, lang? (id|en, 2.5.2) } → daftarkan / perbarui HP ini
 *   DELETE /token     { token } → hapus (logout / matikan notifikasi)
 *   GET    /prefs     { groups: [{ key, muted }] }
 *   PUT    /prefs     { muted: PushGroup[] }
 *   POST   /opened    { broadcastId } → hitungan "Dibuka" push dari Portal
 */
import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import { z } from 'zod';
import { notifLang } from '../../lib/notif-i18n.js';
import { Unauthorized } from '../../lib/errors.js';
import { PUSH_GROUPS } from '../../lib/push.js';
import { recordBroadcastOpen } from '../../lib/push-broadcast.js';
import { audit } from '../../lib/audit.js';

export const mePushRouter = Router();

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}

const TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,180}\]$/;

mePushRouter.post('/token', async (req, res) => {
  const jemaatId = me(req);
  const b = z
    .object({
      token: z.string().trim().regex(TOKEN_RE, 'Alamat push tidak valid'),
      platform: z.enum(['ios', 'android']),
      appVersion: z.string().trim().max(20).nullish(),
      lang: z.string().trim().max(10).nullish(),
    })
    .parse(req.body ?? {});
  // Satu HP = satu pemilik: bila HP berganti akun, alamat pindah ke akun yang login sekarang.
  await prisma.pushToken.upsert({
    where: { token: b.token },
    create: { token: b.token, jemaatId, platform: b.platform, appVersion: b.appVersion ?? null, lang: b.lang ? notifLang(b.lang) : null },
    // App lama tidak mengirim lang → bahasa yang tersimpan tidak diubah.
    update: { jemaatId, platform: b.platform, appVersion: b.appVersion ?? null, lastSeenAt: new Date(), ...(b.lang ? { lang: notifLang(b.lang) } : {}) },
  });
  res.json({ success: true, data: { ok: true } });
});

mePushRouter.delete('/token', async (req, res) => {
  const jemaatId = me(req);
  const token = typeof req.body?.token === 'string' ? req.body.token : typeof req.query.token === 'string' ? req.query.token : '';
  if (token) await prisma.pushToken.deleteMany({ where: { token, jemaatId } });
  res.json({ success: true, data: { ok: true } });
});

mePushRouter.get('/prefs', async (req, res) => {
  const jemaatId = me(req);
  const [p, devices] = await Promise.all([
    prisma.pushPreference.findUnique({ where: { jemaatId } }),
    prisma.pushToken.count({ where: { jemaatId } }),
  ]);
  const muted = new Set(p?.mutedGroups ?? []);
  res.json({ success: true, data: { groups: PUSH_GROUPS.map((key) => ({ key, muted: muted.has(key) })), devices } });
});

mePushRouter.put('/prefs', async (req, res) => {
  const jemaatId = me(req);
  const { muted } = z.object({ muted: z.array(z.enum(PUSH_GROUPS)).max(PUSH_GROUPS.length) }).parse(req.body ?? {});
  const uniq = [...new Set(muted)];
  await prisma.pushPreference.upsert({ where: { jemaatId }, create: { jemaatId, mutedGroups: uniq }, update: { mutedGroups: uniq } });
  audit(req, { action: 'UPDATE', resource: 'push_preference', resourceId: jemaatId, resourceLabel: uniq.length ? `Kategori push dimatikan: ${uniq.join(', ').toLowerCase()}` : 'Semua kategori push aktif' });
  res.json({ success: true, data: { groups: PUSH_GROUPS.map((key) => ({ key, muted: uniq.includes(key) })) } });
});

mePushRouter.post('/opened', async (req, res) => {
  const jemaatId = me(req);
  const { broadcastId } = z.object({ broadcastId: z.string().uuid() }).parse(req.body ?? {});
  await recordBroadcastOpen(broadcastId, jemaatId);
  res.json({ success: true, data: { ok: true } });
});
