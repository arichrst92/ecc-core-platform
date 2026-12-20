/**
 * Diagnostics — public (no-auth) endpoints untuk mobile fire-and-forget push.
 *
 * Mount di app.ts sebagai `/diagnostics/*`.
 *
 * Endpoints:
 *   - POST /diagnostics/error — runtime error report dari production mobile build
 *
 * Pattern: fire-and-forget. Mobile tidak retry, BE tidak guarantee delivery.
 * Async insert OK untuk pilot scale (<100 users).
 *
 * Privacy: noHp optional. Right-to-delete propagate dari DELETE /admin/me
 * handler (cascade ke diagnostics_error_event).
 */
import { Router } from 'express';
import { prisma, Prisma } from '@ecc/database';
import { diagnosticsErrorInputSchema } from '@ecc/shared-types';
import { diagnosticsErrorLimiter } from '../middleware/rate-limit.js';
import { logger } from '../lib/logger.js';

export const diagnosticsRouter = Router();

// ============================================================
//  POST /diagnostics/error — mobile push runtime error
//  Fire-and-forget. Return 200 cepat tanpa heavy processing.
// ============================================================
diagnosticsRouter.post('/error', diagnosticsErrorLimiter, async (req, res) => {
  // Defensive parse — kalau invalid, return 200 OK supaya mobile tidak retry.
  // Log warning untuk debug kalau ada client send invalid payload sistemik.
  const parsed = diagnosticsErrorInputSchema.safeParse(req.body);
  if (!parsed.success) {
    logger.warn(
      { errors: parsed.error.flatten() },
      '[diagnostics/error] Invalid payload, dropping silently',
    );
    return res.json({ success: true, data: { received: true, dropped: true } });
  }
  const input = parsed.data;

  // Cek app_config — kalau errorReportingEnabled=false (kill switch saat
  // incident), drop event tanpa write ke DB.
  const config = await prisma.appConfig.findUnique({ where: { id: 'global' } });
  if (config && !config.errorReportingEnabled) {
    return res.json({ success: true, data: { received: true, disabled: true } });
  }

  // Gangguan dari luar app (web): skrip bawaan browser aplikasi lain, ekstensi / Google Translate,
  // browser lama — bukan bug Els App → dibuang supaya Diagnostics hanya berisi error sungguhan (2026-12).
  const noise = externalNoise(input.device.platform, input.message, input.name ?? null);
  if (noise === 'drop') return res.json({ success: true, data: { received: true, dropped: true } });
  // Koneksi jemaat putus saat memuat (web) → dicatat sebagai peringatan, bukan error.
  const type = noise === 'message' ? 'message' : input.type;

  // Insert async — tidak await pada response (true fire-and-forget). Kalau
  // insert gagal di-log tapi mobile sudah dapat 200.
  prisma.diagnosticsErrorEvent
    .create({
      data: {
        type,
        release: input.release,
        platform: input.device.platform,
        osVersion: input.device.osVersion ?? null,
        appVersion: input.device.appVersion ?? null,
        userNoHp: input.user?.noHp ?? null,
        message: input.message,
        stack: input.stack ?? null,
        errorName: input.name ?? null,
        // Cast via `as Prisma.InputJsonValue` — zod `z.record(z.unknown())` /
        // `z.array(...)` return type tidak match dengan Prisma narrow JSON type
        // (recursive `InputJsonValue`). Safe karena Prisma akan JSON.stringify
        // pas insert ke kolom JSONB.
        context: input.context
          ? (input.context as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        breadcrumbs: input.breadcrumbs
          ? (input.breadcrumbs as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        timestamp: input.timestamp,
      },
    })
    .catch((err: unknown) => {
      logger.error({ err }, '[diagnostics/error] DB insert failed');
    });

  res.json({ success: true, data: { received: true } });
});

/** Pola error web yang berasal dari luar Els App (lihat Portal → Diagnostics). */
const WEB_NOISE: RegExp[] = [
  /WebViewJavascriptBridge/i, // browser bawaan aplikasi lain (mis. aplikasi chat) yang membuka elsapp
  /^Script error\.?$/i, // skrip lintas domain (ekstensi) — tanpa detail
  /Failed to execute 'insertRule' on 'CSSStyleSheet'/i, // browser lama
  /Failed to execute 'removeChild' on 'Node'/i, // Google Translate / ekstensi mengubah halaman
  /Failed to execute 'insertBefore' on 'Node'/i,
  /ResizeObserver loop/i,
];
function externalNoise(platform: string, message: string, name: string | null): 'drop' | 'message' | null {
  if (platform !== 'web') return null;
  if (WEB_NOISE.some((re) => re.test(message))) return 'drop';
  if (name === 'NetworkError' || /^A network error occurred\.?$/i.test(message) || /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/i.test(message)) return 'message';
  return null;
}
