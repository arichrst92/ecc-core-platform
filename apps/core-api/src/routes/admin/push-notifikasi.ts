/**
 * Portal → Broadcast → Push Notifikasi (/admin/push-notifikasi, menu 'push-notifikasi').
 *
 *   GET  /                 riwayat (50 terbaru) + meta { hpAktif, jemaatHp, bulanIni, rataDibuka }
 *   GET  /targets?q=       pilihan penerima (sama dengan Announcement)
 *   POST /estimate         { audience } → { jemaat, hp, jemaatHp, sample }
 *   GET  /tujuan           ?jenis=ANNOUNCEMENT|EVENT|NEWS|IBADAH&q= → pilihan tujuan
 *   POST /gambar           unggah gambar (multipart "file") → { url } (2:1, webp)
 *   POST /                 kirim sekarang / jadwalkan
 *   POST /test             kirim ke HP sendiri (tanpa lonceng, tanpa riwayat)
 *   POST /:id/batal        batalkan jadwal
 */
import { Router } from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { requireMenu } from '../../middleware/require-menu.js';
import { BadRequest, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { flexImageUpload } from '../../lib/image-upload.js';
import { assertRasterImage } from '../../lib/image-sniff.js';
import { PUBLIC_UPLOADS_PREFIX, UPLOADS_DIR, ensureDir } from '../../lib/storage.js';
import { pushImageUrl, sendPush } from '../../lib/push.js';
import { PUSH_TUJUAN, audienceLabel, audienceOf, estimateAudience, resolveTujuan, sendBroadcast, type PushTujuan } from '../../lib/push-broadcast.js';
import { audienceTargets, previewAudience } from '../../lib/announcement.js';

export const pushNotifikasiRouter = Router();
const R = requireMenu('push-notifikasi');
const W = requireMenu('push-notifikasi', 'write');

pushNotifikasiRouter.get('/', R, async (_req, res) => {
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [rows, hpAktif, jemaatHp, bulan] = await Promise.all([
    prisma.pushBroadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.pushToken.count(),
    prisma.pushToken.groupBy({ by: ['jemaatId'] }).then((g) => g.length),
    prisma.pushBroadcast.findMany({ where: { status: 'TERKIRIM', sentAt: { gte: monthStart } }, select: { terkirim: true, dibuka: true, jumlahHp: true } }),
  ]);
  const withHp = bulan.filter((b) => b.terkirim > 0);
  const rataDibuka = withHp.length ? Math.round((withHp.reduce((s, b) => s + b.dibuka / b.terkirim, 0) / withHp.length) * 100) : null;
  res.json({
    success: true,
    data: rows.map((r) => ({ ...r, penerimaLabel: audienceLabel(audienceOf(r)) })),
    meta: { hpAktif, jemaatHp, bulanIni: bulan.length, rataDibuka },
  });
});

const audienceSchema = z.object({
  audienceMode: z.enum(['ALL', 'FILTER']).default('ALL'),
  combine: z.enum(['OR', 'AND']).default('OR'),
  cabangIds: z.array(z.string().uuid()).max(200).default([]),
  areaIds: z.array(z.string().uuid()).max(500).default([]),
  homecellIds: z.array(z.string().uuid()).max(1000).default([]),
  jemaatIds: z.array(z.string().uuid()).max(2000).default([]),
});

pushNotifikasiRouter.get('/targets', R, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  res.json({ success: true, data: await audienceTargets(q) });
});

pushNotifikasiRouter.post('/estimate', R, async (req, res) => {
  const a = audienceSchema.parse(req.body?.audience ?? req.body ?? {});
  const [est, prev] = await Promise.all([estimateAudience(a), previewAudience({ ...a, tamuKategori: [] }, 50)]);
  res.json({ success: true, data: { ...est, sample: prev.sample } });
});

pushNotifikasiRouter.get('/tujuan', R, async (req, res) => {
  const jenis = z.enum(['ANNOUNCEMENT', 'EVENT', 'NEWS', 'IBADAH']).parse(req.query.jenis);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  const ci = q ? { contains: q, mode: 'insensitive' as const } : undefined;
  let data: { id: string; label: string; sub: string | null }[] = [];
  if (jenis === 'ANNOUNCEMENT') {
    const a = await prisma.announcement.findMany({ where: { status: { in: ['SENT', 'SENDING', 'SCHEDULED'] }, sumber: 'PORTAL', ...(ci ? { judul: ci } : {}) }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, judul: true, status: true } });
    data = a.map((x) => ({ id: x.id, label: x.judul, sub: x.status }));
  } else if (jenis === 'EVENT') {
    const e = await prisma.event.findMany({
      where: { ...(ci ? { judul: ci } : {}), tanggalSelesai: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      orderBy: { tanggalMulai: 'asc' },
      take: 20,
      select: { id: true, judul: true, tanggalMulai: true, cabang: { select: { nama: true } } },
    });
    data = e.map((x) => ({ id: x.id, label: x.judul, sub: [x.cabang?.nama, x.tanggalMulai.toISOString().slice(0, 10)].filter(Boolean).join(' · ') }));
  } else if (jenis === 'NEWS') {
    const k = await prisma.konten.findMany({ where: { tipe: 'NEWS', isPublished: true, ...(ci ? { judul: ci } : {}) }, orderBy: { publishedAt: 'desc' }, take: 20, select: { id: true, judul: true } });
    data = k.map((x) => ({ id: x.id, label: x.judul, sub: null }));
  } else {
    const i = await prisma.ibadah.findMany({ where: { isActive: true, ...(ci ? { nama: ci } : {}) }, orderBy: { nama: 'asc' }, take: 30, select: { id: true, nama: true, cabang: { select: { nama: true } } } });
    data = i.map((x) => ({ id: x.id, label: x.nama, sub: x.cabang.nama }));
  }
  res.json({ success: true, data });
});

pushNotifikasiRouter.post('/gambar', W, flexImageUpload({ maxBytes: 5 * 1024 * 1024 }), async (req, res) => {
  if (!req.file) throw BadRequest('Pilih gambar dulu.');
  const dir = path.join(UPLOADS_DIR, 'content', 'push');
  await ensureDir(dir);
  const filename = `${crypto.randomUUID()}.webp`;
  await sharp(assertRasterImage(req.file.buffer))
    .rotate()
    .resize({ width: 1280, height: 640, fit: 'cover', position: 'centre' })
    .webp({ quality: 82 })
    .toFile(path.join(dir, filename));
  res.json({ success: true, data: { url: `${PUBLIC_UPLOADS_PREFIX}/content/push/${filename}` } });
});

const bodySchema = z.object({
  judul: z.string().trim().min(3, 'Judul minimal 3 huruf').max(60),
  isi: z.string().trim().min(3, 'Isi minimal 3 huruf').max(180),
  tujuanJenis: z.enum(PUSH_TUJUAN),
  tujuanId: z.string().trim().max(100).nullish(),
  tujuanUrl: z.string().trim().max(500).nullish(),
  gambarMode: z.enum(['AUTO', 'UPLOAD', 'NONE']).default('AUTO'),
  gambarUrl: z.string().trim().max(500).nullish(),
  audience: audienceSchema.default({}),
  jadwalAt: z.string().datetime().nullish(),
});

async function validate(b: z.infer<typeof bodySchema>) {
  let t: Awaited<ReturnType<typeof resolveTujuan>>;
  try {
    t = await resolveTujuan(b.tujuanJenis as PushTujuan, b.tujuanId ?? null, b.tujuanUrl ?? null);
  } catch (e) {
    throw BadRequest((e as Error).message);
  }
  if (b.gambarMode === 'UPLOAD' && !(b.gambarUrl ?? '').startsWith(`${PUBLIC_UPLOADS_PREFIX}/content/push/`)) throw BadRequest('Unggah gambar dulu.');
  return t;
}

pushNotifikasiRouter.post('/', W, async (req, res) => {
  if (!req.user) throw Unauthorized();
  const b = bodySchema.parse(req.body ?? {});
  const t = await validate(b);
  const jadwalAt = b.jadwalAt ? new Date(b.jadwalAt) : null;
  if (jadwalAt && jadwalAt.getTime() < Date.now() - 60_000) throw BadRequest('Waktu jadwal sudah lewat.');
  const est = await estimateAudience(b.audience);
  if (!est.jemaat) throw BadRequest('Tidak ada pemakai Els App yang cocok dengan penerima ini.');
  const oleh = req.user.jemaatId ? await prisma.jemaat.findUnique({ where: { id: req.user.jemaatId }, select: { namaLengkap: true } }) : null;
  const row = await prisma.pushBroadcast.create({
    data: {
      judul: b.judul,
      isi: b.isi,
      tujuanJenis: b.tujuanJenis,
      tujuanId: b.tujuanId ?? null,
      tujuanUrl: b.tujuanJenis === 'TAUTAN' ? (b.tujuanUrl ?? null) : null,
      tujuanLabel: t.label.slice(0, 200),
      gambarMode: b.gambarMode,
      gambarUrl: b.gambarMode === 'UPLOAD' ? (b.gambarUrl ?? null) : null,
      ...b.audience,
      jadwalAt,
      status: 'TERJADWAL',
      jumlahJemaat: est.jemaat,
      jumlahHp: est.hp,
      dibuatOlehId: req.user.sub ?? null,
      dibuatOlehNama: oleh?.namaLengkap ?? null,
    },
  });
  if (!jadwalAt) void sendBroadcast(row.id);
  audit(req, { action: 'CREATE', resource: 'push_broadcast', resourceId: row.id, resourceLabel: `Push: ${b.judul}`, metadata: { jadwalAt, penerima: audienceLabel(b.audience), perkiraanHp: est.hp } });
  res.status(201).json({ success: true, data: row, message: jadwalAt ? 'Push dijadwalkan.' : `Push sedang dikirim ke ±${est.hp} HP.` });
});

pushNotifikasiRouter.post('/test', W, async (req, res) => {
  if (!req.user?.jemaatId) throw BadRequest('Akun Portal Anda belum terhubung ke data jemaat.');
  const b = bodySchema.parse(req.body ?? {});
  const t = await validate(b);
  const raw = b.gambarMode === 'NONE' ? null : b.gambarMode === 'UPLOAD' ? b.gambarUrl : t.image;
  const r = await sendPush([{ jemaatId: req.user.jemaatId }], {
    type: 'ANNOUNCEMENT',
    group: 'OTHER',
    title: b.judul,
    body: b.isi,
    actionUrl: t.actionUrl,
    url: t.url,
    image: await pushImageUrl(raw),
  });
  audit(req, { action: 'CREATE', resource: 'push_broadcast', resourceLabel: `Push tes ke HP sendiri: ${b.judul}`, metadata: { hp: r.hp } });
  if (!r.hp) throw BadRequest('HP Anda belum terdaftar: login di Els App 2.5.2, izinkan notifikasi, dan pastikan kategori "Pengumuman & lainnya" aktif.');
  res.json({ success: true, data: r, message: `Tes dikirim ke ${r.hp} HP Anda.` });
});

pushNotifikasiRouter.post('/:id/batal', W, async (req, res) => {
  const id = String(req.params.id);
  const r = await prisma.pushBroadcast.updateMany({ where: { id, status: 'TERJADWAL' }, data: { status: 'DIBATALKAN' } });
  if (!r.count) throw NotFound('Push tidak ditemukan atau sudah dikirim.');
  audit(req, { action: 'UPDATE', resource: 'push_broadcast', resourceId: id, resourceLabel: 'Push dibatalkan' });
  res.json({ success: true, data: { ok: true } });
});
