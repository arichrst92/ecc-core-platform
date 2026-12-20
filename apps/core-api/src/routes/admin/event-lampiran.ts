/**
 * Kelola lampiran event (Portal, Role Access menu Event).
 * Di-mount di event.ts: `eventRouter.use('/:id/lampiran', eventLampiranRouter)`.
 * Jemaat membaca lampiran lewat detail event (`lampiran`), bukan dari sini.
 */
import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { prisma } from '@ecc/database';
import { z } from 'zod';
import { BadRequest, NotFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { flexMaterialUpload, materialExt, MATERIAL_TYPES } from '../../lib/material-upload.js';
import { deleteEventLampiran, saveEventLampiran } from '../../lib/storage.js';
import { requireMenuP } from '../../middleware/require-menu.js';
import { LAMPIRAN_VISIBILITAS, MAX_LAMPIRAN_PER_EVENT, lampiranOrder, lampiranSelect } from '../../lib/event-lampiran.js';

export const eventLampiranRouter = Router({ mergeParams: true });

async function loadEvent(req: Request, level: 'read' | 'write') {
  await requireMenuP(req, 'event', level);
  const id = (req.params as { id: string }).id;
  const ev = await prisma.event.findUnique({ where: { id }, select: { id: true, judul: true } });
  if (!ev) throw NotFound('Event tidak ditemukan');
  return ev;
}

const metaSchema = z.object({
  nama: z.string({ required_error: 'Judul lampiran wajib diisi.' }).trim().min(2, 'Judul lampiran wajib diisi (minimal 2 karakter).').max(200),
  deskripsi: z.string().trim().max(1000).optional().nullable(),
  visibilitas: z.enum(LAMPIRAN_VISIBILITAS).optional(),
});

eventLampiranRouter.get('/', async (req, res) => {
  const ev = await loadEvent(req, 'read');
  const rows = await prisma.eventLampiran.findMany({ where: { eventId: ev.id }, orderBy: lampiranOrder, select: lampiranSelect });
  res.json({ success: true, data: rows, meta: { max: MAX_LAMPIRAN_PER_EVENT } });
});

eventLampiranRouter.post('/', flexMaterialUpload(), async (req, res) => {
  const ev = await loadEvent(req, 'write');
  if (!req.file) throw BadRequest('File wajib diunggah.');
  const body = req.body ?? {};
  const meta = metaSchema.parse({
    // Judul wajib diisi admin (tidak diambil dari nama file).
    nama: typeof body.nama === 'string' ? body.nama : '',
    deskripsi: body.deskripsi || null,
    visibilitas: body.visibilitas || 'SEMUA',
  });
  const ext = materialExt(req.file.originalname, req.file.mimetype);
  if (!ext) throw BadRequest('Tipe file tidak didukung.');
  const count = await prisma.eventLampiran.count({ where: { eventId: ev.id } });
  if (count >= MAX_LAMPIRAN_PER_EVENT) throw BadRequest(`Maksimal ${MAX_LAMPIRAN_PER_EVENT} lampiran per event.`);

  const id = randomUUID();
  const fileUrl = await saveEventLampiran(ev.id, id, ext, req.file.buffer);
  const last = await prisma.eventLampiran.aggregate({ where: { eventId: ev.id }, _max: { urutan: true } });
  const created = await prisma.eventLampiran.create({
    data: {
      id,
      eventId: ev.id,
      nama: meta.nama,
      deskripsi: meta.deskripsi || null,
      fileUrl,
      fileMime: MATERIAL_TYPES[ext]!,
      fileName: req.file.originalname?.slice(0, 255) || null,
      fileSize: req.file.size,
      visibilitas: meta.visibilitas ?? 'SEMUA',
      urutan: (last._max.urutan ?? -1) + 1,
      uploadedById: req.user?.sub ?? null,
    },
    select: lampiranSelect,
  });
  audit(req, {
    action: 'CREATE',
    resource: 'event_lampiran',
    resourceId: id,
    resourceLabel: `${ev.judul} — ${created.nama}`,
    after: created,
    metadata: { eventId: ev.id, size: req.file.size },
  });
  res.status(201).json({ success: true, data: created });
});

const urutanSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(MAX_LAMPIRAN_PER_EVENT) });

// Didaftarkan sebelum '/:lampiranId'.
eventLampiranRouter.put('/urutan', async (req, res) => {
  const ev = await loadEvent(req, 'write');
  const { ids } = urutanSchema.parse(req.body ?? {});
  const rows = await prisma.eventLampiran.findMany({ where: { eventId: ev.id }, select: { id: true } });
  const own = new Set(rows.map((r) => r.id));
  if (ids.some((id) => !own.has(id))) throw BadRequest('Daftar lampiran tidak cocok dengan event ini.');
  await prisma.$transaction(ids.map((id, i) => prisma.eventLampiran.update({ where: { id }, data: { urutan: i } })));
  audit(req, { action: 'UPDATE', resource: 'event_lampiran', resourceId: ev.id, resourceLabel: `${ev.judul} — urutan lampiran` });
  const data = await prisma.eventLampiran.findMany({ where: { eventId: ev.id }, orderBy: lampiranOrder, select: lampiranSelect });
  res.json({ success: true, data });
});

eventLampiranRouter.patch('/:lampiranId', async (req, res) => {
  const ev = await loadEvent(req, 'write');
  const before = await prisma.eventLampiran.findFirst({ where: { id: req.params.lampiranId, eventId: ev.id }, select: lampiranSelect });
  if (!before) throw NotFound('Lampiran tidak ditemukan.');
  const meta = metaSchema.partial().parse(req.body ?? {});
  const updated = await prisma.eventLampiran.update({
    where: { id: before.id },
    data: {
      nama: meta.nama,
      deskripsi: meta.deskripsi === undefined ? undefined : meta.deskripsi || null,
      visibilitas: meta.visibilitas,
    },
    select: lampiranSelect,
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'event_lampiran',
    resourceId: before.id,
    resourceLabel: `${ev.judul} — ${updated.nama}`,
    before,
    after: updated,
  });
  res.json({ success: true, data: updated });
});

eventLampiranRouter.delete('/:lampiranId', async (req, res) => {
  const ev = await loadEvent(req, 'write');
  const before = await prisma.eventLampiran.findFirst({ where: { id: req.params.lampiranId, eventId: ev.id }, select: lampiranSelect });
  if (!before) throw NotFound('Lampiran tidak ditemukan.');
  await prisma.eventLampiran.delete({ where: { id: before.id } });
  await deleteEventLampiran(before.fileUrl).catch(() => undefined);
  audit(req, {
    action: 'DELETE',
    resource: 'event_lampiran',
    resourceId: before.id,
    resourceLabel: `${ev.judul} — ${before.nama}`,
    before,
  });
  res.json({ success: true, data: { id: before.id } });
});
