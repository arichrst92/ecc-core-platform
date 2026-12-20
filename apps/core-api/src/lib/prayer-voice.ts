/**
 * Prayer request — voice note PENDOA untuk jemaat yang meminta doa (2026-12).
 * (Dulu voice note pengirim — dihentikan; data lama hanya diputar admin Portal.)
 *
 *   File  → {PRAYER_VOICE_DIR}/{prayerId}-{ts}.{m4a|mp3}  (PRIVAT, bukan /uploads)
 *   Putar → GET /prayer-voice/{prayerId}?exp=…&sig=…  (HMAC, berumur pendek)
 *
 * Rekaman web (webm/ogg) diubah ke M4A (AAC) dengan ffmpeg supaya bisa
 * diputar di iPhone; kalau ffmpeg tidak ada, file asli disimpan apa adanya.
 * Tanpa batas durasi (keputusan pemilik); hanya batas ukuran file (Nginx API 20 MB ≈ 80 menit
 * rekaman app 32 kbps).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { prisma } from '@ecc/database';
import { BadRequest } from './errors.js';
import { ensureDir } from './storage.js';
import { probeDuration } from './worship-media.js';

const execFileP = promisify(execFile);

export const PRAYER_VOICE_DIR = path.resolve(process.env.PRAYER_VOICE_DIR ?? './private/prayer-voice');
const SECRET = process.env.PRAYER_VOICE_SECRET ?? process.env.JWT_SECRET ?? 'dev-prayer-voice-secret';
const PLAY_TTL_SEC = 6 * 60 * 60;
// Batas ukuran mengikuti client_max_body_size Nginx API (20 MB) — bukan batas durasi.
export const PRAYER_VOICE_MAX_BYTES = 20 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/3gpp': '3gp',
  'video/3gpp': '3gp',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'video/mp4': 'm4a',
};

function extOf(mime: string, name: string): string | null {
  const m = MIME_EXT[(mime ?? '').toLowerCase().split(';')[0]!.trim()];
  if (m) return m;
  const e = path.extname(name ?? '').toLowerCase().replace('.', '');
  if (e === 'mp4' || e === 'aac' || e === 'caf') return 'm4a';
  return ['m4a', 'mp3', 'webm', 'ogg', '3gp', 'wav'].includes(e) ? e : null;
}

const mimeOfExt = (ext: string) =>
  ext === 'mp3' ? 'audio/mpeg' : ext === 'webm' ? 'audio/webm' : ext === 'ogg' ? 'audio/ogg' : ext === 'wav' ? 'audio/wav' : ext === '3gp' ? 'audio/3gpp' : 'audio/mp4';

/** Multer: 1 file audio (field bebas) ≤ 20 MB. */
export function voiceUpload(): RequestHandler {
  const m = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: PRAYER_VOICE_MAX_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!extOf(file.mimetype, file.originalname)) return cb(new Error('Format rekaman tidak didukung.'));
      cb(null, true);
    },
  }).any();
  return (req, res, next) =>
    m(req, res, (err: unknown) => {
      if (!err) {
        const files = (req as unknown as { files?: Express.Multer.File[] }).files;
        if (files?.[0]) (req as unknown as { file?: Express.Multer.File }).file = files[0];
        return next();
      }
      const e = err as { code?: string; message?: string };
      if (e.code === 'LIMIT_FILE_SIZE') return next(BadRequest('Rekaman terlalu besar (maks 20 MB, sekitar 80 menit).'));
      return next(BadRequest(e.message ?? 'Unggah rekaman gagal.'));
    });
}

export async function toM4a(src: string): Promise<string | null> {
  const out = src.replace(/\.[a-z0-9]+$/i, '') + '.m4a';
  try {
    await execFileP(process.env.FFMPEG_BIN ?? 'ffmpeg', ['-y', '-v', 'error', '-i', src, '-vn', '-ac', '1', '-c:a', 'aac', '-b:a', '48k', out], {
      // Rekaman panjang (tanpa batas durasi) → beri waktu cukup.
      timeout: 10 * 60_000,
    });
    return out;
  } catch {
    await fs.unlink(out).catch(() => {});
    return null;
  }
}

/** Simpan rekaman (tanpa batas durasi). Nama file diawali `prefix` (mis. "pendoa-<id>"). */
export async function savePrayerVoice(prefix: string, file: Express.Multer.File) {
  const ext = extOf(file.mimetype, file.originalname);
  if (!ext) throw BadRequest('Format rekaman tidak didukung.');
  await ensureDir(PRAYER_VOICE_DIR);
  const base = `${prefix}-${Date.now()}`;
  let abs = path.join(PRAYER_VOICE_DIR, `${base}.${ext}`);
  await fs.writeFile(abs, file.buffer);
  let finalExt = ext;
  if (ext !== 'm4a' && ext !== 'mp3') {
    const conv = await toM4a(abs);
    if (conv) {
      await fs.unlink(abs).catch(() => {});
      abs = conv;
      finalExt = 'm4a';
    }
  }
  const durasi = await probeDuration(abs);
  const stat = await fs.stat(abs);
  return {
    file: path.basename(abs),
    mime: mimeOfExt(finalExt),
    durasi: durasi != null ? Math.round(durasi) : null,
    size: stat.size,
  };
}

export async function deletePrayerVoiceFile(name: string | null | undefined) {
  if (!name) return;
  await fs.unlink(path.join(PRAYER_VOICE_DIR, path.basename(name))).catch(() => {});
}

export function prayerVoicePath(name: string) {
  return path.join(PRAYER_VOICE_DIR, path.basename(name));
}

export function fmtDurasi(detik: number): string {
  if (detik < 60) return `${detik} detik`;
  const m = Math.floor(detik / 60);
  const s = detik % 60;
  return s ? `${m} menit ${s} detik` : `${m} menit`;
}

// ---- URL bertanda tangan ----
function sig(prayerId: string, file: string, exp: number) {
  return crypto.createHmac('sha256', SECRET).update(`prayer-voice:${prayerId}:${file}:${exp}`).digest('base64url');
}

/** Path putar relatif (tanpa host). File ikut ditandatangani → ganti rekaman = link lama mati. */
export function signedPrayerVoicePath(prayerId: string, file: string) {
  const exp = Math.floor(Date.now() / 1000) + PLAY_TTL_SEC;
  return `/prayer-voice/${prayerId}?exp=${exp}&sig=${sig(prayerId, file, exp)}`;
}

export function verifyPrayerVoiceSig(prayerId: string, file: string, exp: string, signature: string): boolean {
  const e = Number(exp);
  if (!Number.isFinite(e) || e < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(sig(prayerId, file, e));
  const got = Buffer.from(String(signature));
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

/** Bentuk yang dikirim ke app / Portal. */
export function voiceNoteOf(
  r: { id: string; voiceFile: string | null; voiceMime: string | null; voiceDurasi: number | null },
  base: string,
) {
  if (!r.voiceFile) return null;
  return { url: `${base}${signedPrayerVoicePath(r.id, r.voiceFile)}`, mime: r.voiceMime ?? 'audio/mp4', durasi: r.voiceDurasi };
}
