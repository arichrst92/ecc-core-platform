/**
 * Thumbnail gambar upload (2026-12) — untuk daftar di app yang menampilkan
 * banyak gambar kecil (katalog hadiah CKids, riwayat penukaran). Android
 * mendekode gambar WebP pada ukuran aslinya (mis. 800×800 ≈ 2,5 MB memori per
 * gambar) walau tampil 40 px → scroll terasa berat. Server mengirim URL
 * thumbnail yang lebih kecil; app tidak perlu diubah.
 *
 * URL lokal `/uploads/<path>?v=…` → `/uploads/_thumb/<size>/<path>?v=…`.
 * Thumbnail dibuat saat pertama diminta (atau bila gambar asli lebih baru).
 * URL lain (http eksternal / bukan /uploads) dikembalikan apa adanya.
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { PUBLIC_UPLOADS_PREFIX, UPLOADS_DIR, ensureDir } from './storage.js';
import { logger } from './logger.js';

const pending = new Map<string, Promise<boolean>>();

async function ensureThumb(srcAbs: string, dstAbs: string, size: number): Promise<boolean> {
  const key = dstAbs;
  const running = pending.get(key);
  if (running) return running;
  const job = (async () => {
    try {
      const src = await fs.stat(srcAbs);
      const dst = await fs.stat(dstAbs).catch(() => null);
      if (dst && dst.mtimeMs >= src.mtimeMs) return true;
      await ensureDir(path.dirname(dstAbs));
      const tmp = `${dstAbs}.${process.pid}.tmp`;
      await sharp(srcAbs)
        .rotate()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toFile(tmp);
      await fs.rename(tmp, dstAbs);
      return true;
    } catch (err) {
      logger.warn({ err, srcAbs }, '[image-thumb] gagal membuat thumbnail — pakai gambar asli');
      return false;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, job);
  return job;
}

/** URL thumbnail (sisi terpanjang `size` px) untuk gambar upload lokal; selain itu URL asli. */
export async function thumbUrl(url: string | null | undefined, size: number): Promise<string | null> {
  if (!url) return url ?? null;
  const [p, query] = url.split('?');
  if (!p || !p.startsWith(`${PUBLIC_UPLOADS_PREFIX}/`) || p.includes('/_thumb/')) return url;
  const rel = path.posix.normalize(p.slice(PUBLIC_UPLOADS_PREFIX.length + 1));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return url;
  const srcAbs = path.join(UPLOADS_DIR, rel);
  const relOut = rel.replace(/\.[a-z0-9]+$/i, '') + '.webp';
  const dstAbs = path.join(UPLOADS_DIR, '_thumb', String(size), relOut);
  if (!srcAbs.startsWith(UPLOADS_DIR + path.sep) || !dstAbs.startsWith(UPLOADS_DIR + path.sep)) return url;
  const ok = await ensureThumb(srcAbs, dstAbs, size);
  if (!ok) return url;
  return `${PUBLIC_UPLOADS_PREFIX}/_thumb/${size}/${relOut}${query ? `?${query}` : ''}`;
}

/** Thumbnail sebagai data URI (untuk canvas / embed). Null bila bukan gambar upload lokal atau gagal. */
export async function thumbDataUri(url: string | null | undefined, size: number): Promise<string | null> {
  if (!url) return null;
  const t = await thumbUrl(url, size);
  if (!t || !t.startsWith(`${PUBLIC_UPLOADS_PREFIX}/_thumb/`)) return null;
  const rel = t.split('?')[0]!.slice(PUBLIC_UPLOADS_PREFIX.length + 1);
  try {
    const buf = await fs.readFile(path.join(UPLOADS_DIR, rel));
    return `data:image/webp;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}
