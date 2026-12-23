/**
 * Approval perubahan homecell & zona dari Portal (2026-12).
 *
 * Buat / ubah / hapus homecell dan zona lewat Portal (`routes/admin/homecell.ts`,
 * `homecell-area.ts`) → bila pengguna BUKAN approver untuk cabang yang tersentuh,
 * perubahan disimpan sebagai pengajuan (`homecell_change_request`, HTTP 202) dan
 * baru diterapkan setelah disetujui. Approver langsung tersimpan.
 *
 * Role Access:
 *  - `homecell-approval`      Write = approver untuk cabang jemaat itu sendiri
 *  - `homecell-approval-all`  Write = approver semua cabang
 *
 * Perubahan dari Els App (PIC homecell / zona, `me-homecell.ts`, `me.ts`) TIDAK
 * memakai approval ini (keputusan pemilik). Anggota, jadwal, & file homecell juga tidak.
 */
import type { Request } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import { BadRequest, NotFound } from './errors.js';
import { hasMenuAccessFor } from '../middleware/require-menu.js';
import { isMobileClient } from './client-kind.js';

export type HcEntity = 'HOMECELL' | 'ZONA';
export type HcAction = 'CREATE' | 'UPDATE' | 'DELETE';
export type ApproverScope = 'ALL' | Set<string>;

export const HC_APPROVAL_MENU = 'homecell-approval';
export const HC_APPROVAL_ALL_MENU = 'homecell-approval-all';

/** Cabang yang boleh disetujui pengguna ini. */
export async function approverScope(req: Request, level: 'read' | 'write' = 'write'): Promise<ApproverScope> {
  if (!req.user) return new Set();
  if (await hasMenuAccessFor(req.user, HC_APPROVAL_ALL_MENU, level)) return 'ALL';
  if (!(await hasMenuAccessFor(req.user, HC_APPROVAL_MENU, level))) return new Set();
  const me = await prisma.jemaat.findUnique({ where: { id: req.user.jemaatId }, select: { cabangId: true } });
  return new Set(me?.cabangId ? [me.cabangId] : []);
}

export function scopeCovers(scope: ApproverScope, cabangIds: string[]): boolean {
  if (scope === 'ALL') return true;
  if (!cabangIds.length) return false;
  return cabangIds.every((c) => scope.has(c));
}

/**
 * Filter Prisma awal untuk lingkup approver (pra-saring); hasil akhir tetap dicek
 * `scopeCovers` per baris karena semua cabang pengajuan harus tercakup.
 */
export function scopePrefilter(scope: ApproverScope): Prisma.HomecellChangeRequestWhereInput {
  if (scope === 'ALL') return {};
  return { cabangIds: { hasSome: [...scope] } };
}

export async function cabangOfZona(areaId: string | null | undefined): Promise<string | null> {
  if (!areaId) return null;
  const a = await prisma.homecellArea.findUnique({ where: { id: areaId }, select: { cabangId: true } });
  if (!a) throw BadRequest('Zona tidak ditemukan.');
  return a.cabangId;
}

const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))];

/** Pengajuan yang masih PENDING sama sekali tidak boleh bertumpuk untuk satu target & aksi hapus. */
async function assertNoPendingDelete(entity: HcEntity, targetId: string | null) {
  if (!targetId) return;
  const p = await prisma.homecellChangeRequest.findFirst({
    where: { entity, targetId, action: 'DELETE', status: 'PENDING' },
    select: { id: true },
  });
  if (p) throw BadRequest(`${entity === 'ZONA' ? 'Zona' : 'Homecell'} ini sudah diajukan untuk dihapus dan sedang menunggu persetujuan.`);
}

export type SubmitResult<T> = { applied: true; data: T } | { applied: false; requestId: string; message: string };

/**
 * Terapkan langsung (approver / klien app) atau simpan sebagai pengajuan.
 * `payload` = data siap tulis yang nanti dipakai `applyChange`.
 */
export async function submitOrApply<T>(
  req: Request,
  o: {
    entity: HcEntity;
    action: HcAction;
    targetId: string | null;
    targetNama: string;
    cabangIds: (string | null | undefined)[];
    payload: Prisma.InputJsonValue | null;
    before?: unknown;
    apply: () => Promise<T>;
  },
): Promise<SubmitResult<T>> {
  const cabangIds = uniq(o.cabangIds);
  const direct = isMobileClient(req) || scopeCovers(await approverScope(req), cabangIds);
  if (direct) return { applied: true, data: await o.apply() };
  await assertNoPendingDelete(o.entity, o.targetId);
  const row = await prisma.homecellChangeRequest.create({
    data: {
      entity: o.entity,
      action: o.action,
      targetId: o.targetId,
      targetNama: o.targetNama.slice(0, 200),
      cabangIds,
      payload: o.payload ?? undefined,
      before: o.before === undefined ? undefined : (JSON.parse(JSON.stringify(o.before)) as Prisma.InputJsonValue),
      requestedById: req.user!.jemaatId,
    },
    select: { id: true },
  });
  const what = o.entity === 'ZONA' ? 'zona' : 'homecell';
  const verb = o.action === 'CREATE' ? 'Pembuatan' : o.action === 'DELETE' ? 'Penghapusan' : 'Perubahan';
  return {
    applied: false,
    requestId: row.id,
    message: `${verb} ${what} "${o.targetNama}" dikirim dan menunggu persetujuan approver.`,
  };
}

/** Kirim respons standar untuk hasil submitOrApply. */
export function sendSubmit<T>(
  res: import('express').Response,
  r: SubmitResult<T>,
  okStatus: number,
) {
  if (r.applied) {
    if (okStatus === 204) return res.status(204).end();
    return res.status(okStatus).json({ success: true, data: r.data });
  }
  return res.status(202).json({ success: true, data: null, pending: { id: r.requestId, message: r.message } });
}

// ---------------------------------------------------------------- penerapan

/** Penerap per entity/aksi — didaftarkan oleh route supaya logika tulis tetap satu tempat. */
type Applier = (o: { targetId: string | null; payload: Prisma.JsonValue | null }) => Promise<{ id: string; nama: string } | null>;
const appliers = new Map<string, Applier>();
export function registerApplier(entity: HcEntity, action: HcAction, fn: Applier) {
  appliers.set(`${entity}:${action}`, fn);
}

export async function applyRequest(id: string): Promise<{ id: string; nama: string } | null> {
  const r = await prisma.homecellChangeRequest.findUnique({ where: { id } });
  if (!r) throw NotFound('Pengajuan tidak ditemukan');
  const fn = appliers.get(`${r.entity}:${r.action}`);
  if (!fn) throw BadRequest('Jenis pengajuan tidak dikenal.');
  return fn({ targetId: r.targetId, payload: r.payload });
}
