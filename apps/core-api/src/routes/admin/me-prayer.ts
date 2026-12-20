/**
 * Doa (Prayer Request) saya — mobile — /admin/me/prayer
 *
 *   GET    /                    → doa saya (?tab=aktif|terjawab)
 *   GET    /summary             → { isPetugas, assignedPending, aktif, terjawab }
 *   POST   /                    → buat
 *   GET    /assigned            → (petugas) doa yang ditugaskan ke saya (?tab=pending|done)
 *   GET    /assigned/:id        → (petugas) detail
 *   POST   /assigned/:id/prayed → (petugas) tandai sudah didoakan { catatan? }
 *   GET    /:id                 → detail milik saya
 *   PATCH  /:id                 → ubah (selama BARU/DITUGASKAN & belum terjawab)
 *   DELETE /:id                 → hapus (soft delete)
 *   POST   /:id/answered        → { answered, kesaksian? } tandai/batalkan terjawab
 *   POST   /assigned/:id/voice  → (pendoa, multipart) kirim / ganti voice note untuk jemaat — tanpa batas durasi
 *   DELETE /assigned/:id/voice  → (pendoa) hapus voice note
 *   POST/DELETE /:id/voice      → DITOLAK (2026-12: pengirim tidak lagi mengirim voice note)
 *
 * Voice note (2026-12) = dari PENDOA untuk jemaat yang meminta doa. App yang bisa memutar
 * mengirim `?vn=1`. Klien mobile tanpa `vn=1` (Els App ≤ 2.5.1) → keterangan di `catatanPetugas`.
 */
import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import { createPrayerSchema, markAnsweredSchema, markPrayedSchema, updatePrayerSchema } from '@ecc/shared-types';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { familyOf } from '../../lib/family.js';
import { audit } from '../../lib/audit.js';
import { isMobileClient } from '../../lib/client-kind.js';
import { apiBase } from '../../lib/worship.js';
import { deletePrayerVoiceFile, savePrayerVoice, voiceUpload } from '../../lib/prayer-voice.js';
import {
  UUID_RE,
  assignedSelect,
  isPetugasDoa,
  mineSelect,
  notifyPendoaVoice,
  notifyPrayed,
  serializeAssigned,
  serializeMine,
} from '../../lib/prayer.js';

export const mePrayerRouter = Router();

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user;
}

/** Klien yang belum bisa memutar voice note (app lama). */
function legacyVn(req: Request) {
  return isMobileClient(req) && req.query.vn !== '1';
}
const mine = (req: Request) => (r: Parameters<typeof serializeMine>[0]) => serializeMine(r, apiBase(req), legacyVn(req));
const assigned = (req: Request) => (r: Parameters<typeof serializeAssigned>[0]) =>
  serializeAssigned(r, apiBase(req), legacyVn(req));

function idParam(req: Request) {
  const id = String(req.params.id ?? '');
  if (!UUID_RE.test(id)) throw NotFound('Prayer request tidak ditemukan');
  return id;
}

async function loadMine(req: Request) {
  const u = me(req);
  const id = idParam(req);
  const row = await prisma.prayerRequest.findFirst({
    where: { id, jemaatId: u.jemaatId, deletedAt: null },
    select: mineSelect,
  });
  if (!row) throw NotFound('Prayer request tidak ditemukan');
  return { u, row };
}

/** Validasi target doa; untuk KELUARGA dengan untukJemaatId wajib anggota keluarga saya. */
async function resolveTarget(jemaatId: string, input: { untuk: string; untukNama: string | null; untukJemaatId?: string | null }) {
  if (input.untuk === 'DIRI_SENDIRI') return { untukNama: null, untukJemaatId: null };
  if (input.untuk === 'KELUARGA' && input.untukJemaatId) {
    const fam = await familyOf(jemaatId);
    if (!fam.has(input.untukJemaatId)) throw BadRequest('Anggota keluarga tidak ditemukan');
    return { untukNama: input.untukNama, untukJemaatId: input.untukJemaatId };
  }
  return { untukNama: input.untukNama, untukJemaatId: null };
}

mePrayerRouter.get('/', async (req, res) => {
  const u = me(req);
  const tab = req.query.tab === 'terjawab' ? 'terjawab' : req.query.tab === 'aktif' ? 'aktif' : 'all';
  const where: Prisma.PrayerRequestWhereInput = { jemaatId: u.jemaatId, deletedAt: null };
  if (tab === 'terjawab') where.terjawabAt = { not: null };
  if (tab === 'aktif') where.terjawabAt = null;
  const rows = await prisma.prayerRequest.findMany({
    where,
    orderBy: tab === 'terjawab' ? { terjawabAt: 'desc' } : { createdAt: 'desc' },
    take: 200,
    select: mineSelect,
  });
  res.json({ success: true, data: rows.map(mine(req)) });
});

mePrayerRouter.get('/summary', async (req, res) => {
  const u = me(req);
  const [isPetugas, assignedPending, aktif, terjawab] = await Promise.all([
    isPetugasDoa(u.jemaatId),
    prisma.prayerRequest.count({
      where: { petugasId: u.jemaatId, deletedAt: null, status: 'DITUGASKAN', terjawabAt: null },
    }),
    prisma.prayerRequest.count({ where: { jemaatId: u.jemaatId, deletedAt: null, terjawabAt: null } }),
    prisma.prayerRequest.count({ where: { jemaatId: u.jemaatId, deletedAt: null, terjawabAt: { not: null } } }),
  ]);
  // voiceMaxDetik = 0 → perekam di form pengirim (build 2.5.2 awal) tidak tampil; voice note
  // sekarang hanya dari pendoa (tanpa batas durasi).
  const voiceMaxDetik = 0;
  // Tetap tampilkan tab petugas kalau masih ada tugas walau role sudah dicabut.
  res.json({ success: true, data: { isPetugas: isPetugas || assignedPending > 0, assignedPending, aktif, terjawab, voiceMaxDetik } });
});

mePrayerRouter.post('/', async (req, res) => {
  const u = me(req);
  const input = createPrayerSchema.parse(req.body ?? {});
  const target = await resolveTarget(u.jemaatId, input);
  const j = await prisma.jemaat.findUnique({ where: { id: u.jemaatId }, select: { cabangId: true } });
  const created = await prisma.prayerRequest.create({
    data: {
      jemaatId: u.jemaatId,
      cabangId: j?.cabangId ?? null,
      kategori: input.kategori,
      untuk: input.untuk,
      ...target,
      isi: input.isi,
      isAnonim: input.isAnonim,
    },
    select: mineSelect,
  });
  // Isi doa TIDAK dicatat (pribadi) — hanya kejadiannya.
  audit(req, {
    action: 'CREATE',
    resource: 'prayer_request',
    resourceId: created.id,
    resourceLabel: `Pokok doa (${input.kategori})`,
    metadata: { kategori: input.kategori, untuk: input.untuk, isAnonim: input.isAnonim },
  });
  res.status(201).json({
    success: true,
    data: mine(req)(created),
    message: 'Prayer request terkirim. Tim ECC akan mendoakan Anda.',
  });
});

// ── Petugas ────────────────────────────────────────────────
mePrayerRouter.get('/assigned', async (req, res) => {
  const u = me(req);
  const tab = req.query.tab === 'done' ? 'done' : 'pending';
  const where: Prisma.PrayerRequestWhereInput = { petugasId: u.jemaatId, deletedAt: null };
  if (tab === 'pending') Object.assign(where, { status: 'DITUGASKAN', terjawabAt: null });
  else where.OR = [{ status: 'SUDAH_DIDOAKAN' }, { terjawabAt: { not: null } }];
  const rows = await prisma.prayerRequest.findMany({
    where,
    orderBy: tab === 'pending' ? { assignedAt: 'asc' } : { didoakanAt: 'desc' },
    take: 200,
    select: assignedSelect,
  });
  res.json({ success: true, data: rows.map(assigned(req)) });
});

async function loadAssigned(req: Request) {
  const u = me(req);
  const id = idParam(req);
  const row = await prisma.prayerRequest.findFirst({
    where: { id, deletedAt: null },
    select: assignedSelect,
  });
  if (!row) throw NotFound('Prayer request tidak ditemukan');
  if (row.petugasId !== u.jemaatId) throw Forbidden('Prayer request ini tidak ditugaskan ke Anda.');
  return { u, row };
}

mePrayerRouter.get('/assigned/:id', async (req, res) => {
  const { row } = await loadAssigned(req);
  res.json({ success: true, data: assigned(req)(row) });
});

mePrayerRouter.post('/assigned/:id/prayed', async (req, res) => {
  const { u, row } = await loadAssigned(req);
  const { catatan } = markPrayedSchema.parse(req.body ?? {});
  const first = row.status !== 'SUDAH_DIDOAKAN';
  const updated = await prisma.prayerRequest.update({
    where: { id: row.id },
    data: {
      status: 'SUDAH_DIDOAKAN',
      didoakanAt: first ? new Date() : undefined,
      didoakanById: first ? u.jemaatId : undefined,
      catatanPetugas: catatan,
    },
    select: assignedSelect,
  });
  if (first) void notifyPrayed(row.id);
  audit(req, {
    action: 'UPDATE',
    resource: 'prayer_request',
    resourceId: row.id,
    resourceLabel: 'Pokok doa ditandai sudah didoakan',
    metadata: { kind: 'prayer-prayed', pertamaKali: first, adaCatatan: !!catatan },
  });
  res.json({ success: true, data: assigned(req)(updated), message: 'Ditandai sudah didoakan.' });
});

// ── Voice note pendoa → jemaat (tanpa batas durasi) ────────
mePrayerRouter.post('/assigned/:id/voice', voiceUpload(), async (req, res) => {
  const { u, row } = await loadAssigned(req);
  const file = (req as unknown as { file?: Express.Multer.File }).file;
  if (!file) throw BadRequest('Rekaman belum dipilih.');
  const saved = await savePrayerVoice(`pendoa-${row.id}`, file);
  const old = await prisma.prayerRequest.findUnique({ where: { id: row.id }, select: { pendoaVoiceFile: true } });
  const updated = await prisma.prayerRequest.update({
    where: { id: row.id },
    data: {
      pendoaVoiceFile: saved.file,
      pendoaVoiceMime: saved.mime,
      pendoaVoiceDurasi: saved.durasi,
      pendoaVoiceSize: saved.size,
      pendoaVoiceAt: new Date(),
      pendoaVoiceById: u.jemaatId,
    },
    select: assignedSelect,
  });
  if (old?.pendoaVoiceFile && old.pendoaVoiceFile !== saved.file) await deletePrayerVoiceFile(old.pendoaVoiceFile);
  void notifyPendoaVoice(row.id, !!old?.pendoaVoiceFile);
  audit(req, {
    action: 'UPDATE',
    resource: 'prayer_request',
    resourceId: row.id,
    resourceLabel: old?.pendoaVoiceFile ? 'Voice note pendoa diganti' : 'Voice note pendoa dikirim',
    metadata: { kind: 'prayer-pendoa-voice', durasi: saved.durasi },
  });
  res.json({ success: true, data: assigned(req)(updated), message: 'Voice note terkirim ke jemaat.' });
});

mePrayerRouter.delete('/assigned/:id/voice', async (req, res) => {
  const { row } = await loadAssigned(req);
  const old = await prisma.prayerRequest.findUnique({ where: { id: row.id }, select: { pendoaVoiceFile: true } });
  const updated = await prisma.prayerRequest.update({
    where: { id: row.id },
    data: { pendoaVoiceFile: null, pendoaVoiceMime: null, pendoaVoiceDurasi: null, pendoaVoiceSize: null, pendoaVoiceAt: null },
    select: assignedSelect,
  });
  await deletePrayerVoiceFile(old?.pendoaVoiceFile);
  audit(req, { action: 'UPDATE', resource: 'prayer_request', resourceId: row.id, resourceLabel: 'Voice note pendoa dihapus', metadata: { kind: 'prayer-pendoa-voice-delete' } });
  res.json({ success: true, data: assigned(req)(updated) });
});

// ── Milik saya ─────────────────────────────────────────────
mePrayerRouter.get('/:id', async (req, res) => {
  const { row } = await loadMine(req);
  res.json({ success: true, data: mine(req)(row) });
});

mePrayerRouter.patch('/:id', async (req, res) => {
  const { u, row } = await loadMine(req);
  if (!mine(req)(row).canEdit) throw BadRequest('Prayer request yang sudah didoakan tidak bisa diubah.');
  const input = updatePrayerSchema.parse(req.body ?? {});
  const target = await resolveTarget(u.jemaatId, input);
  const updated = await prisma.prayerRequest.update({
    where: { id: row.id },
    data: { kategori: input.kategori, untuk: input.untuk, ...target, isi: input.isi, isAnonim: input.isAnonim },
    select: mineSelect,
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'prayer_request',
    resourceId: row.id,
    resourceLabel: `Pokok doa (${input.kategori})`,
    metadata: { kind: 'prayer-edit', kategori: input.kategori, untuk: input.untuk, isAnonim: input.isAnonim },
  });
  res.json({ success: true, data: mine(req)(updated) });
});

mePrayerRouter.delete('/:id', async (req, res) => {
  const { row } = await loadMine(req);
  const old = await prisma.prayerRequest.findUnique({ where: { id: row.id }, select: { voiceFile: true, pendoaVoiceFile: true } });
  await prisma.prayerRequest.update({
    where: { id: row.id },
    data: {
      deletedAt: new Date(),
      voiceFile: null,
      voiceMime: null,
      voiceDurasi: null,
      voiceSize: null,
      pendoaVoiceFile: null,
      pendoaVoiceMime: null,
      pendoaVoiceDurasi: null,
      pendoaVoiceSize: null,
    },
  });
  await deletePrayerVoiceFile(old?.voiceFile);
  await deletePrayerVoiceFile(old?.pendoaVoiceFile);
  audit(req, { action: 'DELETE', resource: 'prayer_request', resourceId: row.id, resourceLabel: 'Pokok doa dihapus pemiliknya' });
  res.json({ success: true, message: 'Prayer request dihapus.' });
});

mePrayerRouter.post('/:id/answered', async (req, res) => {
  const { row } = await loadMine(req);
  const { answered, kesaksian } = markAnsweredSchema.parse(req.body ?? {});
  const updated = await prisma.prayerRequest.update({
    where: { id: row.id },
    data: answered
      ? { terjawabAt: row.terjawabAt ?? new Date(), kesaksian }
      : { terjawabAt: null, kesaksian: null },
    select: mineSelect,
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'prayer_request',
    resourceId: row.id,
    resourceLabel: answered ? 'Pokok doa ditandai terjawab' : 'Tanda terjawab dibatalkan',
    metadata: { kind: answered ? 'prayer-answered' : 'prayer-unanswered' },
  });
  res.json({
    success: true,
    data: mine(req)(updated),
    message: answered ? 'Puji Tuhan! Doa ditandai sudah terjawab.' : 'Tanda terjawab dibatalkan.',
  });
});

// ── Voice note pengirim: dihentikan (2026-12) ─────────────
const PENGIRIM_VOICE_OFF = 'Voice note sekarang dikirim oleh pendoa untuk Anda, bukan dari pengirim doa.';
mePrayerRouter.post('/:id/voice', async () => {
  throw BadRequest(PENGIRIM_VOICE_OFF);
});
mePrayerRouter.delete('/:id/voice', async () => {
  throw BadRequest(PENGIRIM_VOICE_OFF);
});
