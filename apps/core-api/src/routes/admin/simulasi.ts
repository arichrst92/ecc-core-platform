/**
 * Simulasi di Els App (2026-12) — lihat lib/simulasi.ts.
 *
 *   POST /admin/simulasi/:jemaatId → { kode, url, expiresAt }
 *
 * Akses: Role Access "Simulasi Els App" (menu `simulasi-app`, Read). Jemaat harus
 * aktif, bukan tamu, sudah punya akun Els App & selesai pendaftaran. Tidak ada
 * yang dikirim ke jemaat (WhatsApp / email / notifikasi).
 */
import { Router } from 'express';
import { prisma } from '@ecc/database';
import { BadRequest, NotFound, Unauthorized } from '../../lib/errors.js';
import { requireMenu } from '../../middleware/require-menu.js';
import { audit } from '../../lib/audit.js';
import { createSimulasiKode } from '../../lib/simulasi.js';

export const simulasiRouter = Router();

// Buat kode sekali pakai (60 detik) untuk membuka Els App web sebagai jemaat ini — hanya lihat.
simulasiRouter.post('/:jemaatId', requireMenu('simulasi-app', 'read'), async (req, res) => {
  if (!req.user) throw Unauthorized();
  if (req.pat) throw BadRequest('Simulasi tidak bisa dibuat lewat token API.');
  const j = await prisma.jemaat.findUnique({
    where: { id: req.params.jemaatId },
    select: { id: true, namaLengkap: true, isActive: true, isTamu: true, onboardedAt: true, dataPurgedAt: true, user: { select: { id: true } } },
  });
  if (!j) throw NotFound('Jemaat tidak ditemukan');
  if (j.dataPurgedAt) throw BadRequest('Data pribadi orang ini sudah dihapus.');
  if (j.isTamu) throw BadRequest(`${j.namaLengkap} masih tercatat sebagai tamu — belum punya akun Els App.`);
  if (!j.isActive) throw BadRequest(`Akun ${j.namaLengkap} nonaktif.`);
  if (!j.user) throw BadRequest(`${j.namaLengkap} belum pernah masuk Els App — tidak ada yang bisa disimulasikan.`);
  if (!j.onboardedAt) throw BadRequest(`${j.namaLengkap} belum menyelesaikan pendaftaran di Els App — simulasi akan berhenti di layar pendaftaran.`);
  if (j.id === req.user.jemaatId) throw BadRequest('Tidak perlu mensimulasikan akun sendiri.');
  const admin = await prisma.jemaat.findUnique({ where: { id: req.user.jemaatId }, select: { namaLengkap: true } });
  const { kode, expiresAt } = createSimulasiKode({
    jemaatId: j.id,
    by: req.user.sub,
    byJemaatId: req.user.jemaatId,
    byNama: admin?.namaLengkap ?? 'Admin',
  });
  const base = (process.env.ELSAPP_WEB_URL || 'https://elsapp.eccchurch.global').replace(/\/$/, '');
  audit(req, {
    action: 'CREATE',
    resource: 'simulasi',
    resourceId: j.id,
    resourceLabel: `Simulasi Els App sebagai ${j.namaLengkap}`,
    metadata: { kind: 'simulasi-kode', jemaatId: j.id },
  });
  res.status(201).json({ success: true, data: { kode, url: `${base}/auth/simulasi?kode=${encodeURIComponent(kode)}`, expiresAt, namaLengkap: j.namaLengkap } });
});
