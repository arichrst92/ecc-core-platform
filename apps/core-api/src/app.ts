import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { reportPublicRouter } from './routes/report-public.js';
import { publicBackupRouter } from './routes/public-backup.js';
import { publicHomecellRouter } from './routes/public-homecell.js';
import { telemetryRouter } from './routes/telemetry.js';
import { publicMonitorRouter } from './routes/public-monitor.js';
import compression from 'compression';
import morgan from 'morgan';
import { apiMetricsMiddleware } from './lib/api-metrics.js';
import { appVersionMiddleware } from './lib/app-version-stats.js';
import swaggerUi from 'swagger-ui-express';

import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import {
  adminLimiter,
  publicApiLimiter,
  uploadLimiter,
  globalLimiter,
} from './middleware/rate-limit.js';
import { authRouter } from './routes/auth.js';
import { simulasiAuthRouter } from './routes/simulasi-auth.js';
import { installSimulasiPrismaGuard, simulasiGuard } from './lib/simulasi.js';
import { adminRouter } from './routes/admin/index.js';
import { publicRouter } from './routes/public/index.js';
import { publicUnauthRouter } from './routes/public-unauth.js';
import { worshipMediaRouter } from './routes/worship-media.js';
import { prayerVoiceRouter } from './routes/prayer-voice.js';
import { feedbackFileRouter } from './routes/feedback-file.js';
import { chatFileRouter } from './routes/chat-file.js';
import { keuanganReportPublicRouter } from './routes/keuangan-report-public.js';
import { ckidsBookPublicRouter } from './routes/ckids-book-public.js';
import { uploadRouter } from './routes/upload.js';
import { diagnosticsRouter } from './routes/diagnostics.js';
import { sendgridWebhookRouter } from './routes/sendgrid-webhook.js';
import { webActionMintRouter, webActionRouter } from './routes/web-action.js';
import { openApiSpec } from './openapi.js';
import { UPLOADS_DIR, PUBLIC_UPLOADS_PREFIX } from './lib/storage.js';

export function createApp(): Express {
  const app = express();

  // ---------- Trust proxy ----------
  // Production di belakang Nginx reverse proxy — Nginx set X-Forwarded-For
  // header dengan real client IP. Tanpa trust proxy, Express ambil IP dari
  // socket (= IP Nginx = 127.0.0.1) yang bikin rate-limit + audit log salah,
  // dan express-rate-limit complain ERR_ERL_UNEXPECTED_X_FORWARDED_FOR.
  //
  // Value '1' = trust 1 hop (Nginx). Jangan pakai `true` (trust all hops) —
  // itu lubang security karena client bisa spoof X-Forwarded-For tanpa batas.
  app.set('trust proxy', 1);

  // ---------- Security & infra middleware ----------
  app.use(helmet());
  // CORS — dev mode allow localhost + LAN IP + Expo origin, prod mode strict whitelist.
  // Lihat docs/backend-request-dev-environment-access.md untuk konteks LAN access.
  const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS ?? 'http://localhost:3100')
    .split(',')
    .map((o) => o.trim());

  // Pola origin yang diizinkan di dev (NODE_ENV !== production):
  //   - http://localhost:<port>          → web portal lokal
  //   - http://127.0.0.1:<port>          → IP loopback eksplisit
  //   - http://192.168.x.x:<port>        → LAN class C (rumah/kantor umum)
  //   - http://10.x.x.x:<port>           → LAN class A (corp/VPN)
  //   - http://172.16-31.x.x:<port>      → LAN class B (Docker bridge, hotspot)
  //   - exp://<host>:<port>              → Expo Go dev client
  //   - exps://<host>:<port>             → Expo Go dev client TLS
  const DEV_ORIGIN_PATTERNS: RegExp[] = [
    /^http:\/\/localhost(:\d+)?$/,
    /^http:\/\/127\.0\.0\.1(:\d+)?$/,
    /^http:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/,
    /^http:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$/,
    /^http:\/\/172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}(:\d+)?$/,
    /^exps?:\/\//,
  ];

  app.use(
    cors({
      origin: (origin, callback) => {
        // Native mobile fetch (RN/Expo Go) biasanya tanpa Origin header → izinkan.
        if (!origin) return callback(null, true);

        if (process.env.NODE_ENV !== 'production') {
          if (DEV_ORIGIN_PATTERNS.some((re) => re.test(origin))) {
            return callback(null, true);
          }
        }

        if (allowedOrigins.includes(origin)) return callback(null, true);
        callback(new Error(`CORS: origin ${origin} not allowed`));
      },
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  // Simulasi di Els App (2026-12): token `sim` = hanya lihat — tulisan HTTP & database diblokir.
  installSimulasiPrismaGuard();
  app.use(simulasiGuard);
  app.use(morgan('dev'));
  // Latency & status per endpoint → menu Analitik (Performa API).
  app.use(apiMetricsMiddleware);
  // Versi Els App (header X-App-Version) → Portal WhatsApp Config.
  app.use(appVersionMiddleware);

  // ---------- Health & docs ----------
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'core-api', timestamp: new Date().toISOString() });
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // ---------- Static uploads ----------
  // Serve foto profil dari VPS filesystem.
  // Production: pertimbangkan reverse-proxy (Nginx/Caddy) langsung serve folder ini
  // tanpa lewat Node, untuk performa lebih baik dan offload bandwidth.
  app.use(
    PUBLIC_UPLOADS_PREFIX,
    express.static(UPLOADS_DIR, {
      maxAge: '7d',
      immutable: false,
      fallthrough: true,
      setHeaders: (res) => {
        // Allow cross-origin <img> dari portal (port 3100 ↔ core-api 4100).
        // Helmet default Cross-Origin-Resource-Policy=same-origin akan blocked.
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Access-Control-Allow-Origin', '*');
      },
    }),
  );

  // ---------- Routes (dengan rate limiting per kategori) ----------
  // Web action token mint (POST /auth/web-action-token) — sebelum authRouter.
  app.use('/auth', webActionMintRouter);
  // Auth: per-endpoint limiter di dalam authRouter (lihat routes/auth.ts)
  app.use('/auth', simulasiAuthRouter);
  app.use('/auth', authRouter);

  // Web action session (landing web SSR, header X-Web-Session) — scoped 1 jemaat + 1 event.
  app.use('/web-action', webActionRouter);

  // Admin endpoints — moderate per-user limit.
  app.use('/admin', adminLimiter, adminRouter);

  // Upload — tighter limit karena resource-heavy.
  app.use('/upload', uploadLimiter, uploadRouter);

  // Public/consumer endpoints — auth via API key, limit per API key.
  app.use('/api/v1', publicApiLimiter, publicRouter);

  // Public (unauthenticated) — legal docs + app version check + app config + maintenance.
  // Diakses sebelum login (splash, signup screen). Limit pakai globalLimiter
  // saja karena unauthenticated.
  // Laporan homecell/area untuk app mobile (link bertanda tangan, tanpa JWT).
  app.use('/public/report', reportPublicRouter);
  // Catatan Keuangan — PDF laporan (link bertanda tangan 10 menit, khusus anggota dompet).
  app.use('/public/keuangan-report', keuanganReportPublicRouter);
  app.use('/public/ckids-book', ckidsBookPublicRouter);
  app.use('/public/backup', publicBackupRouter);
  // Mode tamu: cari homecell & minta bergabung (tanpa akun).
  app.use('/public/homecell', publicHomecellRouter);
  // Layar monitor ibadah/event tanpa login (kode akses .env MONITOR_ACCESS_CODE).
  app.use('/public/monitor', publicMonitorRouter);
  app.use('/public', publicUnauthRouter);
  // ECC Worship — streaming audio via URL bertanda tangan (tanpa JWT).
  app.use('/worship-media', worshipMediaRouter);
  app.use('/prayer-voice', prayerVoiceRouter);
  // Screenshot Kritik & Saran (2.5.3): file privat, link bertanda tangan.
  app.use('/feedback-file', feedbackFileRouter);
  // Chat (2.5.2): gambar & voice note privat, link bertanda tangan.
  app.use('/chat-file', chatFileRouter);

  // Diagnostics — mobile fire-and-forget error reporting. No auth.
  // Lihat docs/backend-request-diagnostics-error-endpoint.md.
  app.use('/diagnostics', diagnosticsRouter);
  // Event Webhook SendGrid (status pengiriman email kode / link)
  app.use('/webhooks', sendgridWebhookRouter);

  // Analitik anonim Els App (halaman, aktif sekarang, latency sisi app). Limiter sendiri.
  app.use('/telemetry', telemetryRouter);

  // Fallback global limiter untuk endpoint lain (mis. /health di luar trust)
  app.use(globalLimiter);

  // ---------- Error handling ----------
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
