/**
 * File chat (gambar & voice note) — PRIVAT di {CHAT_DIR}/{roomId}/{messageId}.{ext}
 * (bukan /uploads), diputar / ditampilkan lewat GET /chat-file/:messageId?v&exp&sig.
 * Batas hanya ukuran file (Portal → Chat → Pengaturan); gambar disimpan apa adanya +
 * pratinjau 640 px untuk gelembung chat; voice webm/ogg/3gp diubah ke m4a.
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import multer from 'multer';
import sharp from 'sharp';
import type { RequestHandler } from 'express';
import { BadRequest } from './errors.js';
import { ensureDir } from './storage.js';
import { assertRasterImage } from './image-sniff.js';
import { toM4a } from './prayer-voice.js';
import { probeDuration } from './worship-media.js';
import { chatConfig } from './chat.js';

export const CHAT_DIR = path.resolve(process.env.CHAT_DIR ?? './private/chat');
const HARD_MAX_MB = 50;

const AUDIO_EXT: Record<string, string> = {
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'm4a', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/3gpp': '3gp', 'video/3gpp': '3gp', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'video/mp4': 'm4a',
};
const IMG_EXT: Record<string, string> = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
const MIME_OF: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav' };

const mb = (n: number) => (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',');

/** Multer: 1 file (field "file"), batas keras 50 MB; batas sebenarnya dicek per jenis. */
export function chatUpload(): RequestHandler {
  const m = multer({ storage: multer.memoryStorage(), limits: { fileSize: HARD_MAX_MB * 1024 * 1024, files: 1 } }).single('file');
  return (req, res, next) =>
    m(req, res, (err: unknown) => {
      if (!err) return next();
      const e = err as { code?: string; message?: string };
      if (e.code === 'LIMIT_FILE_SIZE') return next(BadRequest(`File melebihi batas ${HARD_MAX_MB} MB.`));
      return next(BadRequest(e.message ?? 'Unggah file gagal.'));
    });
}

/** Lampiran dokumen di chat (2.5.2): batas tetap & jenis aman (tanpa file program / skrip). */
export const CHAT_FILE_MAX_MB = 20;
const DOC_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  txt: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
};

export async function saveChatFile(roomId: string, messageId: string, jenis: 'GAMBAR' | 'VOICE' | 'FILE', file: Express.Multer.File) {
  if (jenis === 'FILE') {
    const orig = (file.originalname || 'dokumen').normalize('NFC');
    const ext = path.extname(orig).slice(1).toLowerCase();
    if (!DOC_MIME[ext]) throw BadRequest(`Jenis file .${ext || '?'} tidak didukung. Kirim PDF, Word, Excel, PowerPoint, teks, CSV, atau ZIP.`);
    if (file.size > CHAT_FILE_MAX_MB * 1024 * 1024) throw BadRequest(`${orig.slice(0, 80)} ${mb(file.size)} MB — melebihi batas ${CHAT_FILE_MAX_MB} MB.`);
    // Nama aman untuk disk (tanpa / \ : dsb.), tetap terbaca.
    const base = path.basename(orig, path.extname(orig)).replace(/[^\p{L}\p{N} ._()-]+/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'dokumen';
    const name = `${messageId}__${base}.${ext}`;
    const dir = path.join(CHAT_DIR, roomId);
    await ensureDir(dir);
    await fs.writeFile(path.join(dir, name), file.buffer);
    return { name, mime: DOC_MIME[ext]!, size: file.size, width: null, height: null, durasi: null };
  }
  const cfg = await chatConfig();
  const limit = (jenis === 'GAMBAR' ? cfg.maxImageMb : cfg.maxVoiceMb) * 1024 * 1024;
  const nama = (file.originalname || (jenis === 'GAMBAR' ? 'gambar' : 'voice note')).slice(0, 120);
  if (file.size > limit) {
    throw BadRequest(`${nama} ${mb(file.size)} MB — melebihi batas ${jenis === 'GAMBAR' ? cfg.maxImageMb : cfg.maxVoiceMb} MB. Pilih file yang lebih kecil.`);
  }
  const dir = path.join(CHAT_DIR, roomId);
  await ensureDir(dir);
  if (jenis === 'GAMBAR') {
    const buf = assertRasterImage(file.buffer);
    const meta = await sharp(buf).metadata().catch(() => null);
    if (!meta?.format) throw BadRequest('File bukan gambar yang didukung.');
    let ext = IMG_EXT[meta.format];
    let out = buf;
    if (!ext) {
      // HEIC / TIFF / dll → JPEG supaya bisa dibuka di semua HP & browser.
      out = await sharp(buf).rotate().jpeg({ quality: 88 }).toBuffer();
      ext = 'jpg';
    }
    const name = `${messageId}.${ext}`;
    await fs.writeFile(path.join(dir, name), out);
    await sharp(out).rotate().resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toFile(path.join(dir, `${messageId}.thumb.webp`));
    const rotated = meta.orientation && meta.orientation >= 5;
    return { name, mime: MIME_OF[ext]!, size: out.length, width: (rotated ? meta.height : meta.width) ?? null, height: (rotated ? meta.width : meta.height) ?? null, durasi: null };
  }
  const ext0 = AUDIO_EXT[(file.mimetype ?? '').toLowerCase().split(';')[0]!.trim()] ?? (path.extname(file.originalname ?? '').slice(1).toLowerCase() || '');
  if (!['m4a', 'mp3', 'webm', 'ogg', '3gp', 'wav', 'aac', 'caf', 'mp4'].includes(ext0)) throw BadRequest('Format voice note tidak didukung.');
  let abs = path.join(dir, `${messageId}.${ext0}`);
  await fs.writeFile(abs, file.buffer);
  let ext = ext0;
  if (!['m4a', 'mp3'].includes(ext0)) {
    const conv = await toM4a(abs);
    if (conv) {
      await fs.unlink(abs).catch(() => {});
      abs = conv;
      ext = 'm4a';
    }
  }
  const durasi = await probeDuration(abs);
  const st = await fs.stat(abs);
  return { name: path.basename(abs), mime: MIME_OF[ext] ?? 'audio/mp4', size: st.size, width: null, height: null, durasi: durasi != null ? Math.round(durasi) : null };
}

export function chatFilePath(roomId: string, name: string, thumb = false) {
  const base = path.basename(name);
  return path.join(CHAT_DIR, roomId, thumb ? base.replace(/\.[a-z0-9]+$/i, '.thumb.webp') : base);
}

/** Hapus file pesan (pesan dihapus / ruang dihapus). */
export async function deleteChatFile(roomId: string, name: string | null | undefined) {
  if (!name) return;
  await fs.unlink(chatFilePath(roomId, name)).catch(() => {});
  await fs.unlink(chatFilePath(roomId, name, true)).catch(() => {});
}
