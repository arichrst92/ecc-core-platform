/**
 * Menu Add-on Akses Cepat (Portal, Els App 2.5.3) — /admin/menu-addon
 *
 * Tile tambahan di Akses Cepat app: nama + ikon baku + link https, kelompok Gereja / Pribadi,
 * cabang tujuan (kosong = semua cabang), "tampil di depan", aktif, urutan.
 * Role Access: `menu-addon` (cabang jemaat sendiri) / `menu-addon-all` (cabang mana pun & semua cabang).
 *
 *   GET    /           daftar (+ bisaUbah per baris)
 *   POST   /           buat
 *   PATCH  /:id        ubah
 *   DELETE /:id        hapus
 */
import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import { menuAddonInputSchema } from '@ecc/shared-types';
import { hasMenuAccessFor } from '../../middleware/require-menu.js';
import { BadRequest, Forbidden, NotFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';

export const menuAddonRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Scope = 'ALL' | Set<string>;

async function scopeOf(req: Request, level: 'read' | 'write' | 'delete'): Promise<Scope> {
  if (!req.user) throw Forbidden();
  if (await hasMenuAccessFor(req.user, 'menu-addon-all', level)) return 'ALL';
  if (!(await hasMenuAccessFor(req.user, 'menu-addon', level))) throw Forbidden('Tidak punya akses menu Menu Add-on.');
  const me = await prisma.jemaat.findUnique({ where: { id: req.user.jemaatId }, select: { cabangId: true } });
  return new Set(me?.cabangId ? [me.cabangId] : []);
}

/** Boleh mengelola baris dengan cabang ini: semua cabang (kosong) hanya untuk ALL. */
const covers = (s: Scope, cabangIds: string[]) => s === 'ALL' || (cabangIds.length > 0 && cabangIds.every((c) => s.has(c)));

function assertTarget(s: Scope, cabangIds: string[]) {
  if (covers(s, cabangIds)) return;
  throw Forbidden(cabangIds.length ? 'Anda hanya bisa memilih cabang Anda sendiri.' : 'Menu untuk semua cabang hanya bisa dibuat pemegang akses "Menu Add-on (semua cabang)". Pilih cabang Anda.');
}

async function newKode(): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const k = crypto.randomBytes(6).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase();
    if (k.length < 8) continue;
    if (!(await prisma.menuAddon.findUnique({ where: { kode: k }, select: { id: true } }))) return k;
  }
  throw BadRequest('Gagal membuat kode menu, coba lagi.');
}

menuAddonRouter.get('/', async (req, res) => {
  const s = await scopeOf(req, 'read');
  const rows = await prisma.menuAddon.findMany({
    where: s === 'ALL' ? {} : { OR: [{ cabangIds: { isEmpty: true } }, { cabangIds: { hasSome: [...s] } }] },
    orderBy: [{ grup: 'asc' }, { urutan: 'asc' }, { nama: 'asc' }],
  });
  const ws = await scopeOf(req, 'write').catch(() => null);
  res.json({ success: true, data: rows.map((r) => ({ ...r, bisaUbah: !!ws && covers(ws, r.cabangIds) })) });
});

menuAddonRouter.post('/', async (req, res) => {
  const s = await scopeOf(req, 'write');
  const input = menuAddonInputSchema.parse(req.body ?? {});
  assertTarget(s, input.cabangIds);
  const row = await prisma.menuAddon.create({ data: { ...input, kode: await newKode(), createdById: req.user!.jemaatId } });
  audit(req, { action: 'CREATE', resource: 'menu_addon', resourceId: row.id, resourceLabel: `Menu Add-on: ${row.nama}` });
  res.status(201).json({ success: true, data: row });
});

menuAddonRouter.patch('/:id', async (req, res) => {
  const s = await scopeOf(req, 'write');
  const id = String(req.params.id ?? '');
  const cur = UUID_RE.test(id) ? await prisma.menuAddon.findUnique({ where: { id } }) : null;
  if (!cur) throw NotFound('Menu tidak ditemukan');
  assertTarget(s, cur.cabangIds);
  // Form Portal selalu mengirim semua field (partial() + default akan menimpa field yang tidak dikirim).
  const input = menuAddonInputSchema.parse(req.body ?? {});
  assertTarget(s, input.cabangIds);
  const row = await prisma.menuAddon.update({ where: { id }, data: input });
  audit(req, { action: 'UPDATE', resource: 'menu_addon', resourceId: row.id, resourceLabel: `Menu Add-on: ${row.nama}` });
  res.json({ success: true, data: row });
});

menuAddonRouter.delete('/:id', async (req, res) => {
  const s = await scopeOf(req, 'delete');
  const id = String(req.params.id ?? '');
  const cur = UUID_RE.test(id) ? await prisma.menuAddon.findUnique({ where: { id } }) : null;
  if (!cur) throw NotFound('Menu tidak ditemukan');
  assertTarget(s, cur.cabangIds);
  await prisma.menuAddon.delete({ where: { id } });
  audit(req, { action: 'DELETE', resource: 'menu_addon', resourceId: id, resourceLabel: `Menu Add-on: ${cur.nama}` });
  res.json({ success: true, data: { id } });
});
