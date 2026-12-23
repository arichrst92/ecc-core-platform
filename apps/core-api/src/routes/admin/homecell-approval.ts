/**
 * /admin/homecell-approval — antrean pengajuan buat / ubah / hapus homecell & zona
 * dari Portal (2026-12, lib/homecell-approval.ts).
 *
 *   GET  /            ?status=PENDING|APPROVED|REJECTED|CANCELLED|ALL  (approver: lingkup cabangnya)
 *   GET  /mine        ?entity=HOMECELL|ZONA  pengajuan saya yang masih menunggu (semua admin homecell/zona)
 *   POST /:id/approve { catatan? }  terapkan perubahan
 *   POST /:id/reject  { catatan }
 *   POST /:id/cancel  pembuat membatalkan pengajuannya sendiri
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma, type Prisma } from '@ecc/database';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { applyRequest, approverScope, scopeCovers, scopePrefilter, type ApproverScope } from '../../lib/homecell-approval.js';

export const homecellApprovalRouter = Router();

type Row = Prisma.HomecellChangeRequestGetPayload<object>;

async function decorate(rows: Row[]) {
  const peopleIds = [...new Set(rows.flatMap((r) => [r.requestedById, r.decidedById]).filter((x): x is string => !!x))];
  const cabangIds = [...new Set(rows.flatMap((r) => r.cabangIds))];
  const [people, cabang] = await Promise.all([
    prisma.jemaat.findMany({ where: { id: { in: peopleIds } }, select: { id: true, namaLengkap: true } }),
    prisma.cabangGereja.findMany({ where: { id: { in: cabangIds } }, select: { id: true, nama: true } }),
  ]);
  const pName = new Map(people.map((p) => [p.id, p.namaLengkap]));
  const cName = new Map(cabang.map((c) => [c.id, c.nama]));

  // Nama untuk id relasi di payload (zona, cabang, PIC, pastor) supaya beda mudah dibaca.
  const refIds = new Set<string>();
  for (const r of rows) {
    for (const obj of [r.payload, r.before] as Record<string, unknown>[]) {
      if (!obj || typeof obj !== 'object') continue;
      for (const k of ['areaId', 'cabangId', 'picJemaatId']) if (typeof obj[k] === 'string') refIds.add(obj[k] as string);
      if (Array.isArray(obj.pastorIds)) for (const p of obj.pastorIds) if (typeof p === 'string') refIds.add(p);
    }
  }
  const ids = [...refIds];
  const [zona, cab2, ppl2] = await Promise.all([
    prisma.homecellArea.findMany({ where: { id: { in: ids } }, select: { id: true, nama: true } }),
    prisma.cabangGereja.findMany({ where: { id: { in: ids } }, select: { id: true, nama: true } }),
    prisma.jemaat.findMany({ where: { id: { in: ids } }, select: { id: true, namaLengkap: true } }),
  ]);
  const refs: Record<string, string> = {};
  for (const z of zona) refs[z.id] = z.nama;
  for (const c of cab2) refs[c.id] = c.nama;
  for (const p of ppl2) refs[p.id] = p.namaLengkap;

  return rows.map((r) => ({
    id: r.id,
    entity: r.entity,
    action: r.action,
    targetId: r.targetId,
    targetNama: r.targetNama,
    cabang: r.cabangIds.map((id) => ({ id, nama: cName.get(id) ?? '—' })),
    payload: r.payload,
    before: r.before,
    refs,
    status: r.status,
    catatan: r.catatan,
    resultId: r.resultId,
    requestedBy: r.requestedById ? { id: r.requestedById, nama: pName.get(r.requestedById) ?? '—' } : null,
    decidedBy: r.decidedById ? { id: r.decidedById, nama: pName.get(r.decidedById) ?? '—' } : null,
    decidedAt: r.decidedAt,
    createdAt: r.createdAt,
  }));
}

async function requireApprover(req: Request, level: 'read' | 'write'): Promise<ApproverScope> {
  if (!req.user) throw Unauthorized();
  const scope = await approverScope(req, level);
  if (scope !== 'ALL' && scope.size === 0) {
    throw Forbidden('Anda tidak punya akses Approval Homecell & Zona (atur di Role Access).');
  }
  return scope;
}

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;

homecellApprovalRouter.get('/', async (req, res) => {
  const scope = await requireApprover(req, 'read');
  const st = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : 'PENDING';
  const where: Prisma.HomecellChangeRequestWhereInput = {
    ...scopePrefilter(scope),
    ...(st === 'ALL' ? {} : { status: (STATUSES as readonly string[]).includes(st) ? st : 'PENDING' }),
  };
  const rows = await prisma.homecellChangeRequest.findMany({
    where,
    orderBy: { createdAt: st === 'PENDING' ? 'asc' : 'desc' },
    take: 300,
  });
  const visible = rows.filter((r) => scopeCovers(scope, r.cabangIds));
  const writeScope = await approverScope(req, 'write');
  const data = (await decorate(visible)).map((r) => ({
    ...r,
    canDecide: r.status === 'PENDING' && scopeCovers(writeScope, r.cabang.map((c) => c.id)) && r.requestedBy?.id !== req.user!.jemaatId,
  }));
  res.json({ success: true, data });
});

homecellApprovalRouter.get('/mine', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const entity = req.query.entity === 'ZONA' ? 'ZONA' : req.query.entity === 'HOMECELL' ? 'HOMECELL' : undefined;
  const rows = await prisma.homecellChangeRequest.findMany({
    where: {
      requestedById: req.user.jemaatId,
      ...(entity ? { entity } : {}),
      OR: [{ status: 'PENDING' }, { decidedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }],
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  res.json({ success: true, data: await decorate(rows) });
});

async function loadPending(id: string) {
  const r = await prisma.homecellChangeRequest.findUnique({ where: { id } });
  if (!r) throw NotFound('Pengajuan tidak ditemukan');
  if (r.status !== 'PENDING') throw BadRequest('Pengajuan ini sudah diproses.');
  return r;
}

const decideSchema = z.object({ catatan: z.string().trim().max(1000).optional() });

homecellApprovalRouter.post('/:id/approve', async (req, res) => {
  const scope = await requireApprover(req, 'write');
  const { catatan } = decideSchema.parse(req.body ?? {});
  const r = await loadPending(req.params.id);
  if (!scopeCovers(scope, r.cabangIds)) throw Forbidden('Pengajuan ini di luar cabang yang boleh Anda setujui.');
  if (r.requestedById === req.user!.jemaatId) throw Forbidden('Pengajuan sendiri harus disetujui approver lain.');
  // Kunci status dulu supaya tidak diterapkan dua kali bila ditekan bersamaan.
  const lock = await prisma.homecellChangeRequest.updateMany({
    where: { id: r.id, status: 'PENDING' },
    data: { status: 'APPROVED', decidedById: req.user!.jemaatId, decidedAt: new Date(), catatan: catatan ?? null },
  });
  if (lock.count === 0) throw BadRequest('Pengajuan ini sudah diproses.');
  let result: { id: string; nama: string } | null;
  try {
    result = await applyRequest(r.id);
  } catch (err) {
    // Gagal diterapkan (mis. sudah dihapus / data tidak valid lagi) → kembalikan ke antrean.
    await prisma.homecellChangeRequest.update({
      where: { id: r.id },
      data: { status: 'PENDING', decidedById: null, decidedAt: null, catatan: null },
    });
    throw err;
  }
  await prisma.homecellChangeRequest.update({ where: { id: r.id }, data: { resultId: result?.id ?? null } });
  const resource = r.entity === 'ZONA' ? 'homecell_area' : 'homecell';
  audit(req, {
    action: r.action === 'CREATE' ? 'CREATE' : r.action === 'DELETE' ? 'DELETE' : 'UPDATE',
    resource,
    resourceId: result?.id ?? r.targetId ?? r.id,
    resourceLabel: `${result?.nama ?? r.targetNama} (disetujui dari pengajuan)`,
    before: r.before ?? undefined,
    after: r.payload ?? undefined,
    metadata: { kind: 'homecell-approval', requestId: r.id, requestedById: r.requestedById },
  });
  res.json({ success: true, data: { id: r.id, status: 'APPROVED', resultId: result?.id ?? null } });
});

homecellApprovalRouter.post('/:id/reject', async (req, res) => {
  const scope = await requireApprover(req, 'write');
  const { catatan } = decideSchema.parse(req.body ?? {});
  if (!catatan) throw BadRequest('Tulis alasan penolakan.');
  const r = await loadPending(req.params.id);
  if (!scopeCovers(scope, r.cabangIds)) throw Forbidden('Pengajuan ini di luar cabang yang boleh Anda setujui.');
  await prisma.homecellChangeRequest.update({
    where: { id: r.id },
    data: { status: 'REJECTED', decidedById: req.user!.jemaatId, decidedAt: new Date(), catatan },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_change_request',
    resourceId: r.id,
    resourceLabel: `Tolak pengajuan ${r.entity === 'ZONA' ? 'zona' : 'homecell'} ${r.targetNama}`,
    metadata: { catatan },
  });
  res.json({ success: true, data: { id: r.id, status: 'REJECTED' } });
});

homecellApprovalRouter.post('/:id/cancel', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const r = await loadPending(req.params.id);
  if (r.requestedById !== req.user.jemaatId) throw Forbidden('Hanya pembuat pengajuan yang bisa membatalkannya.');
  await prisma.homecellChangeRequest.update({
    where: { id: r.id },
    data: { status: 'CANCELLED', decidedById: req.user.jemaatId, decidedAt: new Date() },
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'homecell_change_request',
    resourceId: r.id,
    resourceLabel: `Batalkan pengajuan ${r.entity === 'ZONA' ? 'zona' : 'homecell'} ${r.targetNama}`,
  });
  res.json({ success: true, data: { id: r.id, status: 'CANCELLED' } });
});

/** Jumlah pengajuan PENDING yang bisa diputuskan pengguna ini (badge Portal). */
export async function homecellApprovalPendingCount(req: Request): Promise<number> {
  const scope = await approverScope(req, 'write');
  if (scope !== 'ALL' && scope.size === 0) return 0;
  const rows = await prisma.homecellChangeRequest.findMany({
    where: { status: 'PENDING', ...scopePrefilter(scope), NOT: { requestedById: req.user?.jemaatId } },
    select: { cabangIds: true },
    take: 500,
  });
  return rows.filter((r) => scopeCovers(scope, r.cabangIds)).length;
}
