/**
 * Konseling — Portal (People → Konseling), 2026-12. Role Access menu `konseling`
 * (read = lihat permintaan & isi; write = tugaskan, batalkan, atur konselor).
 *
 *   GET   /                      antrian + ringkasan (status, cabang, konselor, cari)
 *   GET   /config                pelayanan sumber konselor
 *   GET   /ministry-options      pilihan pelayanan + peran
 *   PUT   /config                { ministries: [{ pelayananId, pelayananRoleId? }] }
 *   GET   /konselor-options      ?requestId= → konselor (cabang & jenis kelamin sesuai, beban aktif)
 *   GET   /bidang                  daftar bidang keahlian (+ jumlah konselor)
 *   POST  /bidang                  { nama }
 *   PATCH /bidang/:bid             { nama?, isActive?, urutan? }
 *   DELETE /bidang/:bid            hapus (lepas dari konselor)
 *   GET   /konselor                konselor saat ini + profil (gelar, profesi, bidang)
 *   PUT   /konselor/:jemaatId/profil { namaGelar?, profesi?, bidangIds[], tampilDiApp?, tampilCabangIds? }
 *   PUT   /konselor/:jemaatId/tampil { tampilDiApp } — saklar cepat di kartu konselor (cakupan cabang tidak berubah)
 *   GET   /:id                   detail
 *   PATCH /:id/assign            { konselorId }
 *   POST  /:id/cancel            { alasan }
 */
import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import { assignKonselingSchema, cancelKonselingSchema, konselingConfigSchema } from '@ecc/shared-types';
import { requireMenu } from '../../middleware/require-menu.js';
import { BadRequest, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { z } from 'zod';
import { OPEN_STATUSES, UUID_RE, konselorPelayananWhere, notifyJemaat, notifyKonselor, peopleMap, profilOut, profilSelect } from '../../lib/konseling.js';

export const konselingRouter = Router();
const MENU = 'konseling';
const R = requireMenu(MENU);
const W = requireMenu(MENU, 'write');

const str = (req: Request, k: string) => (typeof req.query[k] === 'string' && req.query[k] ? String(req.query[k]) : undefined);
const pid = (v: string | undefined) => {
  if (!v || !UUID_RE.test(v)) throw NotFound('Permintaan konseling tidak ditemukan');
  return v;
};

async function serialize(rows: Prisma.KonselingRequestGetPayload<object>[]) {
  const people = await peopleMap(rows.flatMap((r) => [r.jemaatId, r.konselorId]));
  const cab = await prisma.cabangGereja.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.cabangId).filter((x): x is string => !!x))] } }, select: { id: true, nama: true } });
  const cm = new Map(cab.map((c) => [c.id, c.nama]));
  return rows.map((r) => ({
    ...r,
    jemaat: people.get(r.jemaatId) ?? null,
    konselor: r.konselorId ? people.get(r.konselorId) ?? null : null,
    cabang: r.cabangId ? cm.get(r.cabangId) ?? null : null,
  }));
}

konselingRouter.get('/', R, async (req, res) => {
  const status = str(req, 'status');
  const cabangId = str(req, 'cabangId');
  const konselorId = str(req, 'konselorId');
  const q = str(req, 'q');
  const where: Prisma.KonselingRequestWhereInput = {
    ...(status === 'AKTIF' ? { status: { in: OPEN_STATUSES } } : status ? { status } : {}),
    ...(cabangId && UUID_RE.test(cabangId) ? { cabangId } : {}),
    ...(konselorId && UUID_RE.test(konselorId) ? { konselorId } : {}),
  };
  if (q) {
    const ids = await prisma.jemaat.findMany({ where: { namaLengkap: { contains: q, mode: 'insensitive' } }, select: { id: true }, take: 300 });
    where.jemaatId = { in: ids.map((x) => x.id) };
  }
  const [rows, counts] = await Promise.all([
    prisma.konselingRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: 300 }),
    prisma.konselingRequest.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  res.json({
    success: true,
    data: await serialize(rows),
    meta: { counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])), configured: !!(await konselorPelayananWhere()) },
  });
});

// ------------------------------------------------------------------ pengaturan

async function loadConfig() {
  const cfg = await prisma.konselingKonselorPelayanan.findMany({ orderBy: { createdAt: 'asc' } });
  const [pel, roles] = await Promise.all([
    prisma.pelayanan.findMany({ where: { id: { in: cfg.map((c) => c.pelayananId) } }, select: { id: true, nama: true } }),
    prisma.pelayananRole.findMany({ where: { id: { in: cfg.map((c) => c.pelayananRoleId).filter((x): x is string => !!x) } }, select: { id: true, nama: true } }),
  ]);
  const pm = new Map(pel.map((p) => [p.id, p.nama]));
  const rm = new Map(roles.map((r) => [r.id, r.nama]));
  return cfg.map((c) => ({
    pelayananId: c.pelayananId,
    pelayananRoleId: c.pelayananRoleId,
    pelayanan: pm.get(c.pelayananId) ?? '(dihapus)',
    peran: c.pelayananRoleId ? rm.get(c.pelayananRoleId) ?? '(dihapus)' : null,
  }));
}

konselingRouter.get('/config', R, async (_req, res) => {
  const ministries = await loadConfig();
  const w = await konselorPelayananWhere();
  const konselorCount = w ? await prisma.jemaat.count({ where: { isActive: true, jemaatPelayanan: { some: w } } }) : 0;
  res.json({ success: true, data: { ministries, konselorCount } });
});

konselingRouter.get('/ministry-options', R, async (_req, res) => {
  const rows = await prisma.pelayanan.findMany({
    where: { isActive: true },
    orderBy: { nama: 'asc' },
    select: { id: true, nama: true, roles: { where: { isActive: true }, orderBy: { level: 'desc' }, select: { id: true, nama: true } } },
  });
  res.json({ success: true, data: rows });
});

konselingRouter.put('/config', W, async (req, res) => {
  const { ministries } = konselingConfigSchema.parse(req.body ?? {});
  const uniq = new Map<string, { pelayananId: string; pelayananRoleId: string | null }>();
  for (const m of ministries) uniq.set(`${m.pelayananId}:${m.pelayananRoleId ?? ''}`, { pelayananId: m.pelayananId, pelayananRoleId: m.pelayananRoleId ?? null });
  const prIds = [...uniq.values()].map((v) => v.pelayananRoleId).filter((v): v is string => !!v);
  if (prIds.length) {
    const prs = await prisma.pelayananRole.findMany({ where: { id: { in: prIds } }, select: { id: true, pelayananId: true } });
    const byId = new Map(prs.map((p) => [p.id, p.pelayananId]));
    for (const v of uniq.values()) if (v.pelayananRoleId && byId.get(v.pelayananRoleId) !== v.pelayananId) throw BadRequest('Peran tidak sesuai dengan pelayanan yang dipilih.');
  }
  const before = await loadConfig();
  await prisma.$transaction([prisma.konselingKonselorPelayanan.deleteMany({}), prisma.konselingKonselorPelayanan.createMany({ data: [...uniq.values()] })]);
  const after = await loadConfig();
  audit(req, { action: 'UPDATE', resource: 'konseling-config', resourceLabel: 'Pelayanan konselor', before, after });
  res.json({ success: true, data: { ministries: after } });
});

/** Konselor yang bisa ditugaskan: anggota pelayanan terkonfigurasi; cabang & jenis kelamin sesuai lebih dulu. */
konselingRouter.get('/konselor-options', R, async (req, res) => {
  const w = await konselorPelayananWhere();
  if (!w) {
    res.json({ success: true, data: [], meta: { configured: false } });
    return;
  }
  const rid = str(req, 'requestId');
  const r = rid && UUID_RE.test(rid) ? await prisma.konselingRequest.findUnique({ where: { id: rid } }) : null;
  const jg = r ? (await prisma.jemaat.findUnique({ where: { id: r.jemaatId }, select: { jenisKelamin: true } }))?.jenisKelamin ?? null : null;
  const all = str(req, 'all') === '1';
  const where: Prisma.JemaatWhereInput = {
    isActive: true,
    jemaatPelayanan: { some: w },
    ...(r ? { id: { not: r.jemaatId } } : {}),
    ...(r?.preferensiGender === 'SAME' && jg && !all ? { jenisKelamin: jg } : {}),
  };
  const q = str(req, 'q');
  if (q) where.namaLengkap = { contains: q, mode: 'insensitive' };
  const rows = await prisma.jemaat.findMany({
    where,
    take: 200,
    select: {
      id: true,
      namaLengkap: true,
      fotoUrl: true,
      jenisKelamin: true,
      cabangId: true,
      cabang: { select: { nama: true } },
      jemaatPelayanan: { where: w, select: { pelayanan: { select: { nama: true } }, pelayananRole: { select: { nama: true } } } },
      konselorProfil: { select: profilSelect },
    },
  });
  const load = await prisma.konselingRequest.groupBy({
    by: ['konselorId'],
    where: { konselorId: { in: rows.map((x) => x.id) }, status: { in: ['DITUGASKAN', 'DIJADWALKAN'] } },
    _count: { _all: true },
  });
  const lm = new Map(load.map((l) => [l.konselorId, l._count._all]));
  const data = rows
    .map(({ jemaatPelayanan, cabang, konselorProfil, ...x }) => ({
      ...x,
      profil: profilOut(konselorProfil),
      cabang: cabang?.nama ?? null,
      sameCabang: !!r?.cabangId && x.cabangId === r.cabangId,
      sameGender: !!jg && x.jenisKelamin === jg,
      pelayanan: jemaatPelayanan.map((p) => `${p.pelayanan.nama} · ${p.pelayananRole.nama}`),
      aktif: lm.get(x.id) ?? 0,
    }))
    .sort((a, b) => Number(b.sameCabang) - Number(a.sameCabang) || a.aktif - b.aktif || a.namaLengkap.localeCompare(b.namaLengkap));
  res.json({ success: true, data, meta: { configured: true, preferensiGender: r?.preferensiGender ?? 'ANY', jemaatGender: jg } });
});

// ------------------------------------------------------------------ profil konselor (2026-12)

const bidangInput = z.object({ nama: z.string().trim().min(2).max(100) });
const bidangPatch = z.object({
  nama: z.string().trim().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
  urutan: z.number().int().min(0).max(9999).optional(),
});
const bid = (v: string | undefined) => {
  if (!v || !UUID_RE.test(v)) throw NotFound('Bidang tidak ditemukan');
  return v;
};
const dupNama = (e: unknown) => (e as { code?: string })?.code === 'P2002';

konselingRouter.get('/bidang', R, async (_req, res) => {
  const rows = await prisma.konselingBidang.findMany({
    orderBy: [{ urutan: 'asc' }, { nama: 'asc' }],
    select: { id: true, nama: true, urutan: true, isActive: true, _count: { select: { konselor: true } } },
  });
  res.json({ success: true, data: rows.map(({ _count, ...b }) => ({ ...b, jumlahKonselor: _count.konselor })) });
});

konselingRouter.post('/bidang', W, async (req, res) => {
  const { nama } = bidangInput.parse(req.body ?? {});
  const max = await prisma.konselingBidang.aggregate({ _max: { urutan: true } });
  try {
    const row = await prisma.konselingBidang.create({ data: { nama, urutan: (max._max.urutan ?? 0) + 1 } });
    audit(req, { action: 'CREATE', resource: 'konseling-bidang', resourceId: row.id, resourceLabel: nama });
    res.status(201).json({ success: true, data: row });
  } catch (e) {
    if (dupNama(e)) throw BadRequest('Bidang dengan nama ini sudah ada.');
    throw e;
  }
});

konselingRouter.patch('/bidang/:bid', W, async (req, res) => {
  const id = bid(req.params.bid);
  const input = bidangPatch.parse(req.body ?? {});
  const before = await prisma.konselingBidang.findUnique({ where: { id } });
  if (!before) throw NotFound('Bidang tidak ditemukan');
  try {
    const row = await prisma.konselingBidang.update({ where: { id }, data: input });
    audit(req, { action: 'UPDATE', resource: 'konseling-bidang', resourceId: id, resourceLabel: row.nama, before, after: row });
    res.json({ success: true, data: row });
  } catch (e) {
    if (dupNama(e)) throw BadRequest('Bidang dengan nama ini sudah ada.');
    throw e;
  }
});

konselingRouter.delete('/bidang/:bid', W, async (req, res) => {
  const id = bid(req.params.bid);
  const before = await prisma.konselingBidang.findUnique({ where: { id } });
  if (!before) throw NotFound('Bidang tidak ditemukan');
  await prisma.konselingBidang.delete({ where: { id } });
  audit(req, { action: 'DELETE', resource: 'konseling-bidang', resourceId: id, resourceLabel: before.nama, before });
  res.json({ success: true });
});

/** Konselor saat ini (anggota pelayanan terkonfigurasi) + profilnya. */
konselingRouter.get('/konselor', R, async (_req, res) => {
  const w = await konselorPelayananWhere();
  if (!w) {
    res.json({ success: true, data: [], meta: { configured: false } });
    return;
  }
  const rows = await prisma.jemaat.findMany({
    where: { isActive: true, jemaatPelayanan: { some: w } },
    orderBy: { namaLengkap: 'asc' },
    take: 300,
    select: {
      id: true,
      namaLengkap: true,
      fotoUrl: true,
      jenisKelamin: true,
      cabang: { select: { nama: true } },
      konselorProfil: { select: { ...profilSelect, tampilDiApp: true, tampilCabangIds: true } },
    },
  });
  res.json({
    success: true,
    data: rows.map(({ konselorProfil, cabang, ...x }) => ({
      ...x,
      cabang: cabang?.nama ?? null,
      profil: profilOut(konselorProfil),
      // Ditampilkan ke jemaat di form pengajuan (app 2.5.2); cabang kosong = semua cabang.
      tampilDiApp: konselorProfil?.tampilDiApp ?? false,
      tampilCabangIds: konselorProfil?.tampilCabangIds ?? [],
    })),
    meta: { configured: true },
  });
});

const profilInput = z.object({
  namaGelar: z.string().trim().max(200).nullish(),
  profesi: z.string().trim().max(100).nullish(),
  bidangIds: z.array(z.string().uuid()).max(40).default([]),
  tampilDiApp: z.boolean().optional(),
  tampilCabangIds: z.array(z.string().uuid()).max(100).optional(),
});

konselingRouter.put('/konselor/:jemaatId/profil', W, async (req, res) => {
  const jemaatId = String(req.params.jemaatId ?? '');
  if (!UUID_RE.test(jemaatId)) throw NotFound('Konselor tidak ditemukan');
  const input = profilInput.parse(req.body ?? {});
  const w = await konselorPelayananWhere();
  const ok = w && (await prisma.jemaat.count({ where: { id: jemaatId, jemaatPelayanan: { some: w } } })) > 0;
  if (!ok) throw BadRequest('Jemaat ini bukan konselor. Tambahkan ke pelayanan konselor dulu.');
  const ids = [...new Set(input.bidangIds)];
  if (ids.length && (await prisma.konselingBidang.count({ where: { id: { in: ids } } })) !== ids.length) {
    throw BadRequest('Ada bidang yang tidak ditemukan. Muat ulang halaman.');
  }
  const tampilCabangIds = input.tampilCabangIds ? [...new Set(input.tampilCabangIds)] : undefined;
  if (tampilCabangIds?.length && (await prisma.cabangGereja.count({ where: { id: { in: tampilCabangIds } } })) !== tampilCabangIds.length) {
    throw BadRequest('Ada cabang yang tidak ditemukan. Muat ulang halaman.');
  }
  const sel = { ...profilSelect, tampilDiApp: true, tampilCabangIds: true } as const;
  const before = await prisma.konselorProfil.findUnique({ where: { jemaatId }, select: sel });
  const data = {
    namaGelar: input.namaGelar || null,
    profesi: input.profesi || null,
    ...(input.tampilDiApp === undefined ? {} : { tampilDiApp: input.tampilDiApp }),
    ...(tampilCabangIds === undefined ? {} : { tampilCabangIds }),
  };
  await prisma.$transaction([
    prisma.konselorProfil.upsert({ where: { jemaatId }, create: { jemaatId, ...data }, update: data }),
    prisma.konselorBidang.deleteMany({ where: { konselorId: jemaatId } }),
    prisma.konselorBidang.createMany({ data: ids.map((bidangId) => ({ konselorId: jemaatId, bidangId })) }),
  ]);
  const after = await prisma.konselorProfil.findUnique({ where: { jemaatId }, select: sel });
  const view = (p: typeof after) => (p ? { ...profilOut(p), tampilDiApp: p.tampilDiApp, tampilCabangIds: p.tampilCabangIds } : null);
  audit(req, {
    action: 'UPDATE',
    resource: 'konselor-profil',
    resourceId: jemaatId,
    resourceLabel: `Profil konselor ${data.namaGelar ?? ''}`.trim(),
    before: view(before),
    after: view(after),
  });
  res.json({ success: true, data: view(after) });
});

// Saklar cepat "Tampil ke jemaat" (kartu konselor Portal) — hanya tampilDiApp, data profil lain tidak disentuh.
konselingRouter.put('/konselor/:jemaatId/tampil', W, async (req, res) => {
  const jemaatId = String(req.params.jemaatId ?? '');
  if (!UUID_RE.test(jemaatId)) throw NotFound('Konselor tidak ditemukan');
  const { tampilDiApp } = z.object({ tampilDiApp: z.boolean() }).parse(req.body ?? {});
  const w = await konselorPelayananWhere();
  const ok = w && (await prisma.jemaat.count({ where: { id: jemaatId, jemaatPelayanan: { some: w } } })) > 0;
  if (!ok) throw BadRequest('Jemaat ini bukan konselor. Tambahkan ke pelayanan konselor dulu.');
  const before = await prisma.konselorProfil.findUnique({ where: { jemaatId }, select: { tampilDiApp: true, namaGelar: true } });
  const after = await prisma.konselorProfil.upsert({
    where: { jemaatId },
    create: { jemaatId, tampilDiApp },
    update: { tampilDiApp },
    select: { tampilDiApp: true, tampilCabangIds: true, namaGelar: true },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'konselor-profil',
    resourceId: jemaatId,
    resourceLabel: `Profil konselor ${after.namaGelar ?? ''} — ${tampilDiApp ? 'tampil ke jemaat' : 'disembunyikan dari jemaat'}`.trim(),
    before: { tampilDiApp: before?.tampilDiApp ?? false },
    after: { tampilDiApp },
  });
  res.json({ success: true, data: { tampilDiApp: after.tampilDiApp, tampilCabangIds: after.tampilCabangIds } });
});

// ------------------------------------------------------------------ per permintaan

konselingRouter.get('/:id', R, async (req, res) => {
  const r = await prisma.konselingRequest.findUnique({ where: { id: pid(req.params.id) } });
  if (!r) throw NotFound('Permintaan konseling tidak ditemukan');
  const [row] = await serialize([r]);
  res.json({ success: true, data: row });
});

konselingRouter.patch('/:id/assign', W, async (req, res) => {
  if (!req.user) throw Unauthorized();
  const r = await prisma.konselingRequest.findUnique({ where: { id: pid(req.params.id) } });
  if (!r) throw NotFound('Permintaan konseling tidak ditemukan');
  if (!OPEN_STATUSES.includes(r.status)) throw BadRequest('Permintaan ini sudah selesai / dibatalkan.');
  const { konselorId } = assignKonselingSchema.parse(req.body ?? {});
  if (konselorId === r.jemaatId) throw BadRequest('Konselor tidak boleh jemaat yang sama.');
  const w = await konselorPelayananWhere();
  if (!w || !(await prisma.jemaat.count({ where: { id: konselorId, isActive: true, jemaatPelayanan: { some: w } } })))
    throw BadRequest('Jemaat ini bukan konselor (bukan anggota pelayanan konselor).');
  const prev = r.konselorId;
  const u = await prisma.konselingRequest.update({
    where: { id: r.id },
    data: {
      konselorId,
      assignedById: req.user.jemaatId,
      assignedAt: new Date(),
      // Ganti konselor → jadwal lama dari konselor sebelumnya tidak berlaku.
      ...(prev && prev !== konselorId ? { status: 'DITUGASKAN', jadwalFinal: null, catatanKonselor: null } : r.status === 'BARU' ? { status: 'DITUGASKAN' } : {}),
    },
  });
  const people = await peopleMap([konselorId, r.jemaatId]);
  notifyKonselor(konselorId, 'Permintaan konseling baru', `Anda ditugaskan mendampingi ${people.get(r.jemaatId)?.namaLengkap ?? 'jemaat'}. Buka untuk melihat pokok masalah & kontaknya.`, r.id);
  if (prev && prev !== konselorId) notifyKonselor(prev, 'Tugas konseling dialihkan', 'Permintaan konseling yang ditugaskan kepada Anda dialihkan ke konselor lain.', r.id);
  notifyJemaat(r.jemaatId, 'KONSELING_UPDATED', 'Konselor sudah ditugaskan', `${people.get(konselorId)?.profil?.namaGelar || people.get(konselorId)?.namaLengkap || 'Konselor'} akan menghubungi Anda untuk menentukan jadwal.`, r.id);
  audit(req, { action: 'UPDATE', resource: 'konseling_request', resourceId: r.id, resourceLabel: `Tugaskan konselor ${people.get(konselorId)?.namaLengkap ?? ''}` });
  const [row] = await serialize([u]);
  res.json({ success: true, data: row });
});

konselingRouter.post('/:id/cancel', W, async (req, res) => {
  const r = await prisma.konselingRequest.findUnique({ where: { id: pid(req.params.id) } });
  if (!r) throw NotFound('Permintaan konseling tidak ditemukan');
  if (!OPEN_STATUSES.includes(r.status)) throw BadRequest('Permintaan ini sudah selesai / dibatalkan.');
  const { alasan } = cancelKonselingSchema.parse(req.body ?? {});
  const u = await prisma.konselingRequest.update({
    where: { id: r.id },
    data: { status: 'DIBATALKAN', dibatalkanAt: new Date(), dibatalkanOleh: 'ADMIN', alasanBatal: alasan ?? null },
  });
  notifyJemaat(r.jemaatId, 'KONSELING_UPDATED', 'Permintaan konseling dibatalkan', alasan ? `Dibatalkan admin: ${alasan}` : 'Permintaan konseling Anda dibatalkan admin.', r.id);
  if (r.konselorId) notifyKonselor(r.konselorId, 'Konseling dibatalkan', 'Permintaan konseling yang ditugaskan kepada Anda dibatalkan admin.', r.id);
  audit(req, { action: 'UPDATE', resource: 'konseling_request', resourceId: r.id, resourceLabel: 'Konseling dibatalkan admin' });
  const [row] = await serialize([u]);
  res.json({ success: true, data: row });
});
