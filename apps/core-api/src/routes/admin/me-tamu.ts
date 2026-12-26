/**
 * "Tamu saya" (mobile) — /admin/me/tamu
 *
 * Tamu = teman non-anggota tanpa akun yang saya ajak ke event/ibadah.
 * Setelah ditambahkan, tamu muncul bersama keluarga di pendaftaran event dan
 * self check-in (event & ibadah), dan bisa saya bayarkan / batalkan.
 *
 *   GET    /       → daftar tamu saya + status tindak lanjut & kehadiran
 *   POST   /       → { nama, noHp } tambah (no HP anggota ditolak 409 PHONE_IS_MEMBER)
 *   DELETE /:id    → hapus dari daftar saya (data tamu & riwayat tetap)
 *
 * Follow-up (2026-12, Els App 2.5.1 tab "Untuk di-follow-up"):
 *   GET    /followup      → tamu yang ditugaskan (Portal → Tamu) kepada saya
 *                            + jejak undangan (siapa mengajak ke ibadah/event/homecell)
 *   PATCH  /followup/:id  → { status?, catatan? } — hanya petugas follow-up tamu itu
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { ApiError, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { kategoriKey, memberPhoneError, resolveTamu, sameNama, tamuInputSchema } from '../../lib/tamu.js';
import { TAMU_STATUSES, TAMU_STATUS_LABEL, appTamuStatus, effectiveTamuStatus, tamuAttendance, tamuHasAttended } from '../../lib/tamu-status.js';

export const meTamuRouter = Router();

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user;
}

const tamuSelect = {
  id: true,
  namaLengkap: true,
  noHp: true,
  noHpKontak: true,
  kode: true,
  isTamu: true,
  tamuStatus: true,
  tamuKategori: true,
  tamuFollowupAt: true,
  // Nama petugas follow-up (bukan no HP — privasi petugas).
  tamuFollowupBy: { select: { id: true, namaLengkap: true } },
} as const;

/**
 * Daftar tamu saya + status tindak lanjut (diatur admin ECC, dinaikkan
 * otomatis kalau tamu sudah hadir / sudah daftar Els App) + kehadiran.
 * Tamu yang sudah jadi anggota tetap tampil (status "Sudah terdaftar").
 */
meTamuRouter.get('/', async (req, res) => {
  const u = me(req);
  const rows = await prisma.jemaatTamu.findMany({
    where: { inviterId: u.jemaatId },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true, tamu: { select: tamuSelect } },
  });
  const att = await tamuAttendance(rows.map((r) => r.tamu.id));
  res.json({
    success: true,
    data: rows.map((r) => {
      const a = att.get(r.tamu.id);
      const status = effectiveTamuStatus({ stored: r.tamu.tamuStatus, isTamu: r.tamu.isTamu, hasAttended: tamuHasAttended(a) });
      const { tamuStatus: _s, tamuFollowupBy, tamuFollowupAt, noHpKontak, ...t } = r.tamu;
      const tamu = { ...t, noHp: t.noHp ?? noHpKontak };
      return {
        ...tamu,
        tamuKategori: kategoriKey(tamu.tamuKategori),
        addedAt: r.createdAt,
        // App ≤ 2.5.1 hanya mengenal 4 status → TIDAK_TERGABUNG dikirim aman (lihat appTamuStatus).
        ...appTamuStatus(status, tamuHasAttended(a)),
        kehadiran: a?.kehadiran ?? 0,
        kehadiranHomecell: a?.kehadiranHomecell ?? 0,
        terakhirHomecell: a?.terakhirHomecell ?? null,
        terakhirHadir: a?.terakhirHadir ?? null,
        terakhirAcara: a?.terakhirAcara ?? null,
        followupBy: tamuFollowupBy,
        followupSejak: tamuFollowupAt,
      };
    }),
  });
});

meTamuRouter.post('/', async (req, res) => {
  const u = me(req);
  const input = tamuInputSchema.parse(req.body ?? {});
  const self = await prisma.jemaat.findUnique({ where: { id: u.jemaatId }, select: { cabangId: true, noHp: true, namaLengkap: true } });
  if (!self) throw NotFound('Jemaat tidak ditemukan');
  // Nomor sendiri boleh dipakai tamu lain (mis. pasangan / orang tua tanpa HP), asal bukan diri sendiri.
  if (self.noHp === input.noHp && sameNama(self.namaLengkap, input.nama)) throw memberPhoneError();
  const { tamu, created, member } = await resolveTamu(input, self.cabangId);
  if (member) throw memberPhoneError();
  await prisma.jemaatTamu.upsert({
    where: { inviterId_tamuId: { inviterId: u.jemaatId, tamuId: tamu.id } },
    create: { inviterId: u.jemaatId, tamuId: tamu.id },
    update: {},
  });
  audit(req, {
    action: 'CREATE',
    resource: 'jemaat_tamu',
    resourceId: tamu.id,
    resourceLabel: `Tamu ${tamu.namaLengkap}${created ? ' (baru)' : ' (berulang)'}`,
  });
  res.status(created ? 201 : 200).json({
    success: true,
    data: { id: tamu.id, namaLengkap: tamu.namaLengkap, noHp: tamu.noHp, kode: tamu.kode, isReturning: !created },
  });
});

// ============================================================
//  Follow-up — tamu yang ditugaskan kepada saya
// ============================================================

type JejakItem = {
  jenis: 'IBADAH' | 'EVENT' | 'HOMECELL' | 'TAMU_SAYA';
  nama: string | null;
  tanggal: Date;
  /** Yang mengajak / mencatat; null = datang sendiri (walk-in) / tidak diketahui. */
  oleh: string | null;
  walkIn: boolean;
  cabang: string | null;
};

/** Jejak undangan tamu: diajak siapa ke ibadah / event / homecell mana. */
async function tamuJejak(ids: string[]): Promise<Map<string, JejakItem[]>> {
  const out = new Map<string, JejakItem[]>();
  if (!ids.length) return out;
  const [resv, parts, hcs, links] = await Promise.all([
    prisma.reservasi.findMany({
      where: { jemaatId: { in: ids }, status: { not: 'CANCEL' } },
      orderBy: { tanggalIbadah: 'desc' },
      take: 200,
      select: {
        jemaatId: true,
        tanggalIbadah: true,
        invitedByJemaatId: true,
        guestSource: true,
        ibadah: { select: { nama: true, cabang: { select: { nama: true } } } },
      },
    }),
    prisma.eventParticipation.findMany({
      where: { jemaatId: { in: ids }, status: { not: 'BATAL' } },
      orderBy: { registeredAt: 'desc' },
      take: 200,
      select: {
        jemaatId: true,
        registeredAt: true,
        invitedByJemaatId: true,
        guestSource: true,
        event: { select: { judul: true, tanggalMulai: true, cabang: { select: { nama: true } } } },
      },
    }),
    prisma.homecellTamu.findMany({
      where: { tamuId: { in: ids } },
      select: {
        tamuId: true,
        createdAt: true,
        addedBy: { select: { namaLengkap: true } },
        homecell: { select: { nama: true, area: { select: { cabang: { select: { nama: true } } } } } },
      },
    }),
    prisma.jemaatTamu.findMany({
      where: { tamuId: { in: ids } },
      select: { tamuId: true, createdAt: true, inviter: { select: { namaLengkap: true } } },
    }),
  ]);
  const inviterIds = [
    ...new Set([...resv, ...parts].map((r) => r.invitedByJemaatId).filter((x): x is string => !!x)),
  ];
  const inviters = inviterIds.length
    ? await prisma.jemaat.findMany({ where: { id: { in: inviterIds } }, select: { id: true, namaLengkap: true } })
    : [];
  const nameOf = new Map(inviters.map((j) => [j.id, j.namaLengkap]));
  const push = (id: string, item: JejakItem) => {
    const arr = out.get(id) ?? [];
    arr.push(item);
    out.set(id, arr);
  };
  for (const r of resv) {
    push(r.jemaatId, {
      jenis: 'IBADAH',
      nama: r.ibadah.nama,
      tanggal: r.tanggalIbadah,
      oleh: r.invitedByJemaatId ? (nameOf.get(r.invitedByJemaatId) ?? null) : null,
      walkIn: r.guestSource === 'WALK_IN',
      cabang: r.ibadah.cabang?.nama ?? null,
    });
  }
  for (const p of parts) {
    push(p.jemaatId, {
      jenis: 'EVENT',
      nama: p.event.judul,
      tanggal: p.event.tanggalMulai ?? p.registeredAt,
      oleh: p.invitedByJemaatId ? (nameOf.get(p.invitedByJemaatId) ?? null) : null,
      walkIn: p.guestSource === 'WALK_IN',
      cabang: p.event.cabang?.nama ?? null,
    });
  }
  for (const h of hcs) {
    push(h.tamuId, {
      jenis: 'HOMECELL',
      nama: h.homecell.nama,
      tanggal: h.createdAt,
      oleh: h.addedBy?.namaLengkap ?? null,
      walkIn: false,
      cabang: h.homecell.area?.cabang?.nama ?? null,
    });
  }
  for (const l of links) {
    push(l.tamuId, { jenis: 'TAMU_SAYA', nama: null, tanggal: l.createdAt, oleh: l.inviter.namaLengkap, walkIn: false, cabang: null });
  }
  for (const [id, arr] of out) {
    arr.sort((a, b) => b.tanggal.getTime() - a.tanggal.getTime());
    out.set(id, arr.slice(0, 12));
  }
  return out;
}

const followupSelect = {
  id: true,
  namaLengkap: true,
  noHp: true,
  noHpKontak: true,
  kode: true,
  isTamu: true,
  tamuStatus: true,
  tamuKategori: true,
  tamuCatatan: true,
  tamuFollowupAt: true,
  cabang: { select: { id: true, nama: true } },
} as const;

meTamuRouter.get('/followup', async (req, res) => {
  const u = me(req);
  // Pengaman: tanpa jemaatId, filter Prisma `undefined` = tanpa filter → jangan kirim apa pun.
  if (!u.jemaatId) return res.json({ success: true, data: [], meta: { statusOptions: [] } });
  const rows = await prisma.jemaat.findMany({
    where: { tamuFollowupById: u.jemaatId },
    orderBy: [{ tamuFollowupAt: { sort: 'desc', nulls: 'last' } }, { namaLengkap: 'asc' }],
    take: 300,
    select: followupSelect,
  });
  const ids = rows.map((r) => r.id);
  const [att, jejak] = await Promise.all([tamuAttendance(ids), tamuJejak(ids)]);
  res.json({
    success: true,
    data: rows.map((r) => {
      const a = att.get(r.id);
      const status = effectiveTamuStatus({ stored: r.tamuStatus, isTamu: r.isTamu, hasAttended: tamuHasAttended(a) });
      return {
        id: r.id,
        namaLengkap: r.namaLengkap,
        noHp: r.noHp ?? r.noHpKontak,
        kode: r.kode,
        isTamu: r.isTamu,
        cabang: r.cabang,
        tamuKategori: kategoriKey(r.tamuKategori),
        ...appTamuStatus(status, tamuHasAttended(a)),
        catatan: r.tamuCatatan,
        followupSejak: r.tamuFollowupAt,
        kehadiran: a?.kehadiran ?? 0,
        kehadiranHomecell: a?.kehadiranHomecell ?? 0,
        terakhirHadir: a?.terakhirHadir ?? null,
        terakhirAcara: a?.terakhirAcara ?? null,
        jejak: jejak.get(r.id) ?? [],
      };
    }),
    meta: { statusOptions: TAMU_STATUSES.map((v) => ({ value: v, label: TAMU_STATUS_LABEL[v] })) },
  });
});

const followupPatchSchema = z.object({
  status: z.enum(TAMU_STATUSES).optional(),
  catatan: z.string().trim().max(2000).nullish(),
});

meTamuRouter.patch('/followup/:id', async (req, res) => {
  const u = me(req);
  const id = String(req.params.id ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw NotFound('Tamu tidak ditemukan');
  const input = followupPatchSchema.parse(req.body ?? {});
  const before = await prisma.jemaat.findUnique({
    where: { id },
    select: { id: true, namaLengkap: true, tamuStatus: true, tamuCatatan: true, tamuFollowupById: true },
  });
  if (!before) throw NotFound('Tamu tidak ditemukan');
  if (before.tamuFollowupById !== u.jemaatId) {
    throw Forbidden('Tamu ini tidak ditugaskan kepada Anda untuk di-follow-up.');
  }
  const data: { tamuStatus?: string; tamuStatusUpdatedAt?: Date; tamuStatusUpdatedById?: string; tamuCatatan?: string | null } = {};
  if (input.status) {
    data.tamuStatus = input.status;
    data.tamuStatusUpdatedAt = new Date();
    data.tamuStatusUpdatedById = u.jemaatId;
  }
  if (input.catatan !== undefined) data.tamuCatatan = input.catatan || null;
  const updated = await prisma.jemaat.update({
    where: { id },
    data,
    select: { id: true, tamuStatus: true, tamuCatatan: true, tamuStatusUpdatedAt: true },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'tamu_status',
    resourceId: id,
    resourceLabel: `Tamu ${before.namaLengkap} (dari app, petugas follow-up): ${before.tamuStatus ?? 'DIUNDANG'} → ${updated.tamuStatus ?? 'DIUNDANG'}${
      input.catatan !== undefined ? ' · catatan diubah' : ''
    }`,
    before,
    after: updated,
  });
  res.json({ success: true, data: { ...updated, catatan: updated.tamuCatatan } });
});

// Hapus dari Tamu Saya (2026-12): hanya bila tamu BELUM pernah ikut event (pendaftaran yang
// dibatalkan tidak dihitung). Sudah pernah ikut event → tamu sedang di-follow-up tim
// penjangkauan; penghapusan dilakukan admin di Portal. Pesan server tampil apa adanya di app.
meTamuRouter.delete('/:id', async (req, res) => {
  const u = me(req);
  const tamuId = String(req.params.id ?? '');
  const link = await prisma.jemaatTamu.findFirst({
    where: { inviterId: u.jemaatId, tamuId },
    select: { tamu: { select: { namaLengkap: true } } },
  });
  if (!link) throw NotFound('Tamu tidak ditemukan di daftar Anda');
  const pernahEvent = await prisma.eventParticipation.findFirst({
    where: { jemaatId: tamuId, status: { not: 'BATAL' } },
    select: { id: true },
  });
  if (pernahEvent) {
    throw new ApiError(
      409,
      'TAMU_FOLLOWUP',
      `Tamu ${link.tamu.namaLengkap} tidak bisa dihapus karena sedang di followup oleh tim penjangkauan ECC`,
    );
  }
  const r = await prisma.jemaatTamu.deleteMany({ where: { inviterId: u.jemaatId, tamuId } });
  if (r.count === 0) throw NotFound('Tamu tidak ditemukan di daftar Anda');
  audit(req, { action: 'DELETE', resource: 'jemaat_tamu', resourceId: String(req.params.id), resourceLabel: 'Hapus tamu dari daftar saya' });
  res.json({ success: true, data: { id: req.params.id } });
});
