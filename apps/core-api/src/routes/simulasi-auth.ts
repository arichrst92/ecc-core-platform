/**
 * POST /auth/simulasi { kode } — Els App web menukar kode simulasi (lib/simulasi.ts)
 * dengan access token khusus 30 menit (klaim `sim`, tanpa refresh token).
 * Tidak mengubah data jemaat (tanpa lastLoginAt / refresh token / audit LOGIN atas
 * nama jemaat); tercatat di Audit Log atas nama admin.
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { signAccessTokenWithTtl } from '@ecc/auth';
import { BadRequest, Forbidden } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { resolveJemaatAccess } from '../lib/menu-access.js';
import { SIMULASI_TTL_SEC, takeSimulasiKode } from '../lib/simulasi.js';

export const simulasiAuthRouter = Router();

// Tukar kode simulasi sekali pakai → token hanya-lihat 30 menit untuk Els App web.
simulasiAuthRouter.post('/simulasi', async (req, res) => {
  const { kode } = z.object({ kode: z.string().min(10).max(200) }).parse(req.body ?? {});
  const k = takeSimulasiKode(kode);
  if (!k) throw BadRequest('Tautan simulasi sudah tidak berlaku (sekali pakai, 60 detik). Buat lagi dari Portal.');
  // Admin harus masih berhak saat kode ditukar.
  const adminAccess = await resolveJemaatAccess(k.byJemaatId);
  if (!adminAccess.menuAccess['simulasi-app']?.canRead) throw Forbidden('Akses Simulasi Els App Anda sudah dicabut.');
  const jemaat = await prisma.jemaat.findUniqueOrThrow({
    where: { id: k.jemaatId },
    include: { user: true, jemaatRoles: { where: { isActive: true }, include: { role: true, subRole: true, subRoleStatus: true } } },
  });
  if (!jemaat.user || !jemaat.isActive) throw BadRequest('Akun jemaat ini tidak bisa disimulasikan.');
  const roles = jemaat.jemaatRoles.map((jr) => `${jr.role.nama}:${jr.subRole.nama}${jr.subRoleStatus?.nama ? `:${jr.subRoleStatus.nama}` : ''}`);
  const isFulltimer = jemaat.jemaatRoles.some((jr) => jr.role.nama === 'Fulltimer');
  const accessToken = signAccessTokenWithTtl(
    { sub: jemaat.user.id, jemaatId: jemaat.id, roles, isFulltimer, sim: { by: k.by, byJemaatId: k.byJemaatId, byNama: k.byNama } },
    SIMULASI_TTL_SEC,
  );
  const access = await resolveJemaatAccess(jemaat.id);
  audit(req, {
    action: 'LOGIN',
    resource: 'simulasi',
    resourceId: jemaat.id,
    resourceLabel: `Simulasi Els App sebagai ${jemaat.namaLengkap} (hanya lihat)`,
    userId: k.by,
    userName: k.byNama,
    metadata: { kind: 'simulasi-mulai', jemaatId: jemaat.id, menitBerlaku: SIMULASI_TTL_SEC / 60 },
  });
  const expiresAt = new Date(Date.now() + SIMULASI_TTL_SEC * 1000);
  res.json({
    success: true,
    data: {
      accessToken,
      refreshToken: '',
      expiresIn: SIMULASI_TTL_SEC,
      simulasi: { namaLengkap: jemaat.namaLengkap, oleh: k.byNama, expiresAt: expiresAt.toISOString() },
      user: {
        id: jemaat.user.id,
        jemaatId: jemaat.id,
        namaLengkap: jemaat.namaLengkap,
        noHp: jemaat.noHp ?? '',
        email: jemaat.email ?? null,
        isFulltimer,
        canAccessPortal: access.canAccessPortal,
        menuAccess: access.menuAccess,
        hasFaceEnrolled: !!jemaat.user.faceDescriptor,
        fotoUrl: jemaat.user.fotoUrl ?? jemaat.fotoUrl ?? null,
        needsOnboarding: false,
        onboardingReason: null,
      },
    },
  });
});
