/**
 * "Simulasi di Els App" (2026-12) — tim perbaikan (Role Access "Simulasi Els App")
 * membuka Els App web sebagai jemaat tertentu, HANYA UNTUK MELIHAT.
 *
 * Alur:
 *   1. Portal → POST /admin/simulasi/:jemaatId → kode sekali pakai (60 detik) + URL
 *      Els App web `/auth/simulasi?kode=…`.
 *   2. Els App web → POST /auth/simulasi { kode } → access token khusus (30 menit,
 *      TANPA refresh token) berklaim `sim` + data user jemaat.
 *   3. Setiap request bertoken `sim`:
 *        - selain GET/HEAD/OPTIONS ditolak (SIMULASI_READONLY), kecuali logout &
 *          telemetri yang dijawab sukses tanpa diproses;
 *        - seluruh tulisan database di dalam request itu (termasuk efek samping GET:
 *          tanda "sudah dibaca", penghitung kunjungan, aktivitas app, dll.) DILEWATI
 *          oleh middleware Prisma — data jemaat tidak berubah sedikit pun, dan tidak
 *          ada WhatsApp / email / notifikasi yang terkirim ke jemaat.
 *   4. Mulai & akhir simulasi tercatat di Audit Log atas nama admin.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { prisma } from '@ecc/database';
import { extractBearerToken, verifyAccessToken } from '@ecc/auth';
import { isPersonalToken } from './personal-token.js';
import { logger } from './logger.js';
import { audit } from './audit.js';

export const SIMULASI_TTL_SEC = 30 * 60;
const KODE_TTL_MS = 60_000;

type SimCtx = { by: string; jemaatId: string };
const als = new AsyncLocalStorage<SimCtx>();

/** Konteks simulasi request saat ini (null = request biasa). */
export const currentSimulasi = (): SimCtx | null => als.getStore() ?? null;

// ------------------------------------------------------------ kode serah-terima
// Satu proses API (pm2 fork, 1 instance) → cukup di memori; reload = kode hangus.
const kodes = new Map<string, { jemaatId: string; by: string; byJemaatId: string; byNama: string; exp: number }>();

export function createSimulasiKode(x: { jemaatId: string; by: string; byJemaatId: string; byNama: string }): { kode: string; expiresAt: Date } {
  const now = Date.now();
  for (const [k, v] of kodes) if (v.exp < now) kodes.delete(k);
  const kode = randomBytes(24).toString('base64url');
  kodes.set(kode, { ...x, exp: now + KODE_TTL_MS });
  return { kode, expiresAt: new Date(now + KODE_TTL_MS) };
}

/** Tukar kode (sekali pakai). null = tidak ada / kedaluwarsa. */
export function takeSimulasiKode(kode: string) {
  const v = kodes.get(kode);
  kodes.delete(kode);
  if (!v || v.exp < Date.now()) return null;
  return v;
}

// ------------------------------------------------------------ penjaga request
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Dijawab sukses tanpa diproses (supaya app tidak menampilkan galat untuk proses latar). */
const NOOP_PATHS = [/^\/auth\/logout\b/, /^\/telemetry\b/];

export const simulasiGuard: RequestHandler = (req, res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token || isPersonalToken(token)) return next();
  let sim: { by: string; byNama?: string } | undefined;
  let jemaatId = '';
  try {
    const p = verifyAccessToken(token);
    sim = p.sim;
    jemaatId = p.jemaatId;
  } catch {
    return next(); // token rusak / kedaluwarsa → ditangani requireAuth seperti biasa
  }
  if (!sim) return next();
  if (!SAFE.has(req.method)) {
    if (NOOP_PATHS.some((r) => r.test(req.path))) {
      if (/^\/auth\/logout\b/.test(req.path)) {
        audit(req, {
          action: 'LOGOUT',
          resource: 'simulasi',
          resourceId: jemaatId,
          resourceLabel: 'Simulasi Els App selesai',
          userId: sim.by,
          userName: sim.byNama,
          metadata: { kind: 'simulasi-selesai', jemaatId },
        });
      }
      res.json({ success: true, data: null, message: 'Mode simulasi — tidak diproses.' });
      return;
    }
    res.status(403).json({
      success: false,
      error: { code: 'SIMULASI_READONLY', message: 'Mode simulasi hanya untuk melihat — perubahan tidak disimpan.' },
    });
    return;
  }
  als.run({ by: sim.by, jemaatId }, () => next());
};

// ------------------------------------------------------------ penjaga database
const WRITE_ACTIONS = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany', 'executeRaw', 'executeRawUnsafe']);
let installed = false;

/**
 * Pasang sekali saat start: dalam konteks simulasi, operasi tulis Prisma tidak
 * dijalankan. update / upsert / delete mengembalikan baris saat ini (tanpa
 * perubahan), create mengembalikan objek semu, *Many → { count: 0 }.
 */
export function installSimulasiPrismaGuard(): void {
  if (installed) return;
  installed = true;
  // $use: middleware Prisma 5 (tidak mengubah tipe client).
  (prisma as unknown as { $use: (fn: (params: PrismaParams, next: (p: PrismaParams) => Promise<unknown>) => Promise<unknown>) => void }).$use(
    async (params, next) => {
      const ctx = als.getStore();
      if (!ctx || !WRITE_ACTIONS.has(params.action)) return next(params);
      logger.debug({ model: params.model, action: params.action, simulasiBy: ctx.by }, 'simulasi: tulisan dilewati');
      if (params.action.endsWith('Many') || params.action === 'createManyAndReturn') return params.action === 'createManyAndReturn' ? [] : { count: 0 };
      if (params.action === 'executeRaw' || params.action === 'executeRawUnsafe') return 0;
      const args = (params.args ?? {}) as { where?: unknown; select?: unknown; include?: unknown; data?: Record<string, unknown>; create?: Record<string, unknown> };
      const delegate = params.model ? (prisma as unknown as Record<string, { findUnique: (a: unknown) => Promise<unknown> }>)[lowerFirst(params.model)] : undefined;
      if (params.action === 'create') return { id: randomUUID(), ...(args.data ?? {}) };
      // update / upsert / delete → baris yang ada sekarang (tanpa perubahan).
      const current =
        delegate && args.where
          ? await delegate.findUnique({ where: args.where, ...(args.select ? { select: args.select } : {}), ...(args.include ? { include: args.include } : {}) }).catch(() => null)
          : null;
      if (current) return current;
      return params.action === 'upsert' ? { id: randomUUID(), ...(args.create ?? {}) } : { ...(args.data ?? {}) };
    },
  );
}

type PrismaParams = { model?: string; action: string; args: unknown; dataPath: string[]; runInTransaction: boolean };
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
