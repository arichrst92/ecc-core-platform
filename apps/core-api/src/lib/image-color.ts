/**
 * Warna dominan gambar hero (2.5.2) — latar kartu share bergambar di Els App
 * (renungan, news, event, lagu / album worship) mengikuti warna gambarnya.
 *
 * Sumber yang diizinkan (tanpa SSRF):
 *  - gambar upload server ini: `/uploads/...` (relatif atau URL absolut apa pun
 *    yang path-nya `/uploads/...`) → dibaca dari disk, TIDAK diambil lewat HTTP;
 *  - thumbnail YouTube `https://i.ytimg.com/...` / `https://img.youtube.com/...`
 *    → diambil (maks 3 MB, 6 dtk, tanpa redirect).
 * Selain itu → null (app memakai latar bawaan).
 *
 * Warna disesuaikan supaya teks putih tetap terbaca (kecerahan dibatasi).
 * Hasil disimpan di memori (1 proses PM2).
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { PUBLIC_UPLOADS_PREFIX, UPLOADS_DIR } from './storage.js';
import { logger } from './logger.js';

export type ImageColor = { color: string; color2: string };

const YT_HOSTS = new Set(['i.ytimg.com', 'img.youtube.com']);
const MAX_REMOTE_BYTES = 3 * 1024 * 1024;
const CACHE_MAX = 800;
const REMOTE_TTL_MS = 24 * 3600_000;

const cache = new Map<string, { at: number; key: string; val: ImageColor | null }>();

function remember(id: string, key: string, val: ImageColor | null) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(id, { at: Date.now(), key, val });
}

type Source = { kind: 'local'; abs: string } | { kind: 'remote'; url: string };

function resolveSource(src: string): Source | null {
  const raw = src.trim();
  if (!raw || raw.length > 2000) return null;
  let pathname: string;
  let parsed: URL | null = null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol === 'https:' && YT_HOSTS.has(parsed.hostname.toLowerCase())) {
      return { kind: 'remote', url: parsed.toString() };
    }
    pathname = parsed.pathname;
  } else {
    pathname = raw.split('?')[0]!;
  }
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!pathname.startsWith(`${PUBLIC_UPLOADS_PREFIX}/`)) return null;
  const rel = path.posix.normalize(pathname.slice(PUBLIC_UPLOADS_PREFIX.length + 1));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const abs = path.join(UPLOADS_DIR, rel);
  if (!abs.startsWith(UPLOADS_DIR + path.sep)) return null;
  return { kind: 'local', abs };
}

async function fetchRemote(url: string): Promise<Buffer | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(url, { redirect: 'manual', signal: ctrl.signal });
    if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/')) return null;
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > MAX_REMOTE_BYTES) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length > MAX_REMOTE_BYTES ? null : buf;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- warna

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

/**
 * Warna dominan: piksel dikelompokkan menurut rona & terang, kelompok terbanyak menang;
 * warna berwarna (saturasi tinggi) sedikit diunggulkan supaya latar tidak selalu
 * abu-abu / putih dari langit / dinding.
 */
async function dominant(buf: Buffer): Promise<ImageColor | null> {
  const { data, info } = await sharp(buf, { failOn: 'none' })
    .rotate()
    .resize(48, 48, { fit: 'inside' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  const buckets = new Map<number, { w: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 2 < data.length; i += ch) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const [h, s, l] = rgbToHsl(r, g, b);
    // Hampir putih / hitam pekat kurang mewakili gambar.
    const w = (l > 0.94 || l < 0.05 ? 0.25 : 1) * (1 + s * 1.5);
    // Kelompok menurut rona (24) × terang (3); abu-abu (saturasi rendah) menurut terang saja.
    const key = s < 0.18 ? 1000 + Math.min(3, Math.floor(l * 4)) : Math.min(23, Math.floor(h * 24)) * 3 + Math.min(2, Math.floor(l * 3));
    const e = buckets.get(key) ?? { w: 0, r: 0, g: 0, b: 0 };
    e.w += w;
    e.r += r * w;
    e.g += g * w;
    e.b += b * w;
    buckets.set(key, e);
  }
  let best: { w: number; r: number; g: number; b: number } | null = null;
  for (const e of buckets.values()) if (!best || e.w > best.w) best = e;
  if (!best || best.w <= 0) return null;
  const [h, s0, l0] = rgbToHsl(best.r / best.w, best.g / best.w, best.b / best.w);
  // Teks putih harus terbaca: kecerahan 0.16–0.40, saturasi dibatasi supaya tidak "neon".
  const s = Math.min(s0, 0.75);
  const l = Math.max(0.16, Math.min(l0, 0.4));
  return { color: hslToHex(h, s, l), color2: hslToHex(h, Math.min(s + 0.05, 0.8), Math.max(0.08, l * 0.62)) };
}

/** Warna dominan gambar `src`; null bila sumber tidak diizinkan / gagal dibaca. */
export async function imageColor(src: string): Promise<ImageColor | null> {
  const source = resolveSource(src);
  if (!source) return null;
  try {
    if (source.kind === 'local') {
      const st = await fs.stat(source.abs).catch(() => null);
      if (!st?.isFile()) return null;
      const key = String(st.mtimeMs);
      const hit = cache.get(source.abs);
      if (hit && hit.key === key) return hit.val;
      const val = await dominant(await fs.readFile(source.abs));
      remember(source.abs, key, val);
      return val;
    }
    const hit = cache.get(source.url);
    if (hit && Date.now() - hit.at < REMOTE_TTL_MS) return hit.val;
    const buf = await fetchRemote(source.url);
    const val = buf ? await dominant(buf) : null;
    remember(source.url, 'remote', val);
    return val;
  } catch (err) {
    logger.warn({ err, src }, '[image-color] gagal membaca warna gambar');
    return null;
  }
}
