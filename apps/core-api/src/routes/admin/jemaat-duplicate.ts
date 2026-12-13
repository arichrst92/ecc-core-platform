/**
 * Kandidat akun ganda (pendaftar baru mirip data jemaat lama / nomor milik data tamu).
 *   GET   /admin/jemaat-duplicate?status=OPEN|MERGED|DISMISSED
 *   PATCH /admin/jemaat-duplicate/:id { status: 'MERGED' | 'DISMISSED' }
 *   POST  /admin/jemaat-duplicate/:id/merge-tamu — data lama = TAMU tanpa akun:
 *         riwayat tamu disatukan ke akun baru (lib/tamu-merge.ts), lalu MERGED.
 * Data lama berakun digabung manual oleh admin (edit / konsolidasi).
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { BadRequest, NotFound } from '../../lib/errors.js';
import { absorbTamu, isMergeableTamu } from '../../lib/tamu-merge.js';
import { audit } from '../../lib/audit.js';
import { requireMenu } from '../../middleware/require-menu.js';

export const jemaatDuplicateRouter = Router();
jemaatDuplicateRouter.use(requireMenu('jemaat'));

const SELECT = {
  id: true,
  namaLengkap: true,
  kode: true,
  noHp: true,
  email: true,
  tanggalLahir: true,
  isTamu: true,
  isActive: true,
  createdAt: true,
  cabang: { select: { nama: true } },
  user: { select: { lastLoginAt: true } },
} as const;

jemaatDuplicateRouter.get('/', async (req, res) => {
  const status = z.enum(['OPEN', 'MERGED', 'DISMISSED']).catch('OPEN').parse(req.query.status);
  const rows = await prisma.duplicateCandidate.findMany({
    where: { status },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const ids = [...new Set(rows.flatMap((r) => [r.newJemaatId, r.oldJemaatId]))];
  const people = await prisma.jemaat.findMany({ where: { id: { in: ids } }, select: SELECT });
  const byId = new Map(people.map((p) => [p.id, p]));
  const openCount = status === 'OPEN' ? rows.length : await prisma.duplicateCandidate.count({ where: { status: 'OPEN' } });
  res.json({
    success: true,
    data: rows
      .map((r) => ({ ...r, baru: byId.get(r.newJemaatId) ?? null, lama: byId.get(r.oldJemaatId) ?? null }))
      .filter((r) => r.baru && r.lama),
    meta: { openCount },
  });
});

jemaatDuplicateRouter.patch('/:id', requireMenu('jemaat', 'write'), async (req, res) => {
  const { status } = z.object({ status: z.enum(['MERGED', 'DISMISSED', 'OPEN']) }).parse(req.body ?? {});
  const before = await prisma.duplicateCandidate.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Kandidat tidak ditemukan');
  const updated = await prisma.duplicateCandidate.update({
    where: { id: before.id },
    data: status === 'OPEN' ? { status, resolvedAt: null, resolvedByUserId: null } : { status, resolvedAt: new Date(), resolvedByUserId: req.user?.sub ?? null },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'duplicate_candidate',
    resourceId: before.id,
    resourceLabel: `Kandidat ganda → ${status}`,
    before,
    after: updated,
  });
  res.json({ success: true, data: updated });
});

// Satukan riwayat tamu ke akun jemaat kandidat duplikat (2026-12): semua data tamu
// (reservasi, partisipasi event, homecell, dll.) dipindah ke jemaat (lib/tamu-merge.ts
// absorbTamu); tamu dinonaktifkan.
jemaatDuplicateRouter.post('/:id/merge-tamu', requireMenu('jemaat', 'write'), async (req, res) => {
  const cand = await prisma.duplicateCandidate.findUnique({ where: { id: req.params.id } });
  if (!cand) throw NotFound('Kandidat tidak ditemukan');
  if (!(await isMergeableTamu(cand.oldJemaatId))) {
    throw BadRequest('Hanya data tamu (tanpa akun) yang bisa disatukan otomatis. Data lama berakun digabung manual.');
  }
  const akun = await prisma.jemaat.findUnique({ where: { id: cand.newJemaatId }, select: { id: true, isActive: true, isTamu: true, namaLengkap: true } });
  if (!akun || !akun.isActive || akun.isTamu) throw BadRequest('Akun tujuan tidak aktif / masih tamu.');
  const tamu = await prisma.jemaat.findUnique({ where: { id: cand.oldJemaatId }, select: { namaLengkap: true } });
  const result = await prisma.$transaction((tx) => absorbTamu(tx, cand.oldJemaatId, akun.id), { timeout: 60_000, maxWait: 10_000 });
  const updated = await prisma.duplicateCandidate.update({
    where: { id: cand.id },
    data: { status: 'MERGED', resolvedAt: new Date(), resolvedByUserId: req.user?.sub ?? null },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: akun.id,
    resourceLabel: `Satukan data tamu "${tamu?.namaLengkap ?? ''}" ke akun ${akun.namaLengkap}`,
    metadata: { kind: 'merge-tamu', tamuId: cand.oldJemaatId, ...result },
  });
  res.json({ success: true, data: { ...updated, ...result } });
});
