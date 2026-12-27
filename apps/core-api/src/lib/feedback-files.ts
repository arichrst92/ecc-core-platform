/**
 * Lampiran screenshot Kritik & Saran (Els App 2.5.3) — PRIVAT di
 * {FEEDBACK_DIR}/{feedbackId}/{lampiranId}.jpg (+ .thumb.webp), bukan /uploads.
 * Ditampilkan lewat GET /feedback-file/:lampiranId?exp&sig[&thumb=1] (HMAC berumur pendek).
 *
 * Gambar selalu disimpan ulang sebagai JPEG (sisi terpanjang ≤ 2000 px) → metadata EXIF
 * (termasuk lokasi GPS) ikut terbuang; pratinjau 480 px WebP untuk daftar.
 * Maks 3 gambar per kiriman, 10 MB per file.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import multer from 'multer';
import sharp from 'sharp';
import type { RequestHandler } from 'express';
import { BadRequest } from './errors.js';
import { ensureDir } from './storage.js';
import { assertRasterImage } from './image-sniff.js';

export const FEEDBACK_DIR = path.resolve(process.env.FEEDBACK_DIR ?? './private/feedback');
export const FEEDBACK_MAX_LAMPIRAN = 3;
const MAX_MB = 10;
const SECRET = process.env.FEEDBACK_FILE_SECRET ?? process.env.JWT_SECRET ?? 'dev-feedback-file-secret';
const TTL_SEC = 6 * 60 * 60;

/** Multer: 1 gambar (field "file") ≤ 10 MB. */
export function feedbackUpload(): RequestHandler {
  const m = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } }).single('file');
  return (req, res, next) =>
    m(req, res, (err: unknown) => {
      if (!err) return next();
      const e = err as { code?: string; message?: string };
      if (e.code === 'LIMIT_FILE_SIZE') return next(BadRequest(`Gambar terlalu besar (maks ${MAX_MB} MB).`));
      return next(BadRequest(e.message ?? 'Unggah gambar gagal.'));
    });
}

const fileOf = (feedbackId: string, lampiranId: string, thumb = false) =>
  path.join(FEEDBACK_DIR, path.basename(feedbackId), `${path.basename(lampiranId)}${thumb ? '.thumb.webp' : '.jpg'}`);

export async function saveFeedbackImage(feedbackId: string, lampiranId: string, file: Express.Multer.File) {
  const buf = assertRasterImage(file.buffer);
  const img = sharp(buf).rotate();
  const meta = await img.metadata().catch(() => null);
  if (!meta?.format) throw BadRequest('File bukan gambar yang didukung.');
  await ensureDir(path.join(FEEDBACK_DIR, path.basename(feedbackId)));
  const out = await sharp(buf)
    .rotate()
    .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  await fs.writeFile(fileOf(feedbackId, lampiranId), out.data);
  await sharp(out.data).resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(fileOf(feedbackId, lampiranId, true));
  return { size: out.data.length, width: out.info.width, height: out.info.height };
}

export async function deleteFeedbackImage(feedbackId: string, lampiranId: string) {
  await Promise.all([fs.unlink(fileOf(feedbackId, lampiranId)).catch(() => {}), fs.unlink(fileOf(feedbackId, lampiranId, true)).catch(() => {})]);
}

export async function deleteFeedbackDir(feedbackId: string) {
  await fs.rm(path.join(FEEDBACK_DIR, path.basename(feedbackId)), { recursive: true, force: true });
}

export const feedbackImagePath = fileOf;

function sig(id: string, exp: number) {
  return crypto.createHmac('sha256', SECRET).update(`feedback-file:${id}:${exp}`).digest('base64url');
}

export function verifyFeedbackSig(id: string, exp: string, signature: string): boolean {
  const e = Number(exp);
  if (!Number.isFinite(e) || e < Math.floor(Date.now() / 1000)) return false;
  const a = Buffer.from(sig(id, e));
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Bentuk lampiran untuk app / Portal (URL absolut bertanda tangan). */
export function lampiranOut(rows: { id: string; width: number | null; height: number | null }[], base: string) {
  const exp = Math.floor(Date.now() / 1000) + TTL_SEC;
  return rows.map((r) => {
    const q = `exp=${exp}&sig=${sig(r.id, exp)}`;
    return { id: r.id, url: `${base}/feedback-file/${r.id}?${q}`, thumbUrl: `${base}/feedback-file/${r.id}?${q}&thumb=1`, width: r.width, height: r.height };
  });
}
