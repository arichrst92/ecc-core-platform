/**
 * Kabar Jemaat — Portal (People → Kabar Jemaat). Role Access menu `kabar-jemaat`
 * (read = lihat kabar, data sensitif; write = teruskan ke pastor, tandai, tutup).
 *
 *   GET  /                ?tab=DIBUKA|TANPA_HC|DITUTUP&q=&cabangId= → daftar + ringkasan
 *   GET  /kandidat        ?q=&cabangId= → calon pendamping (pastor / PIC zona dulu)
 *   GET  /:id             detail lengkap (peran ADMIN)
 *   POST /:id/teruskan    { jemaatId } → penerima DITERUSKAN + notifikasi
 *   POST /:id/tindak      { aksi: DIDOAKAN|DIKUNJUNGI|CATATAN, catatan? }
 *   POST /:id/tutup       { catatan? }
 */
import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import { z } from 'zod';
import { BadRequest, NotFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requireMenu } from '../../middleware/require-menu.js';
import { encryptText } from '../../lib/crypto-at-rest.js';
import { KABAR_JENIS_LABEL, UUID_RE, aktivitasBaru, dec, kabarDetail, notify, statusOf } from '../../lib/kabar.js';

export const kabarJemaatRouter = Router();
const MENU = 'kabar-jemaat';
const R = requireMenu(MENU);
const W = requireMenu(MENU, 'write');

kabarJemaatRouter.get('/', R, async (req, res) => {
  const q = z
    .object({
      tab: z.enum(['DIBUKA', 'TANPA_HC', 'DITUTUP']).default('DIBUKA'),
      q: z.string().trim().max(80).optional(),
      cabangId: z.string().uuid().optional(),
    })
    .parse(req.query);
  const base: Prisma.KabarJemaatWhereInput = q.cabangId ? { cabangId: q.cabangId } : {};
  const where: Prisma.KabarJemaatWhereInput = {
    ...base,
    ...(q.tab === 'DITUTUP' ? { ditutupAt: { not: null } } : { ditutupAt: null }),
    ...(q.tab === 'TANPA_HC' ? { homecellId: null } : {}),
    ...(q.q ? { pelapor: { namaLengkap: { contains: q.q, mode: 'insensitive' } } } : {}),
  };
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [rows, baru, dibuka, tanpaHc, ditutupBulan] = await Promise.all([
    prisma.kabarJemaat.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { pelapor: { select: { id: true, namaLengkap: true } }, _count: { select: { doa: true } } },
    }),
    prisma.kabarJemaat.count({ where: { ...base, ditutupAt: null, didoakanAt: null, dikunjungiAt: null } }),
    prisma.kabarJemaat.count({ where: { ...base, ditutupAt: null } }),
    prisma.kabarJemaat.count({ where: { ...base, ditutupAt: null, homecellId: null } }),
    prisma.kabarJemaat.count({ where: { ...base, ditutupAt: { gte: monthStart } } }),
  ]);
  const hcIds = [...new Set(rows.map((r) => r.homecellId).filter((x): x is string => !!x))];
  const untukIds = [...new Set(rows.map((r) => r.untukJemaatId).filter((x): x is string => !!x))];
  const cabIds = [...new Set(rows.map((r) => r.cabangId).filter((x): x is string => !!x))];
  const [hcs, untuk, cabs] = await Promise.all([
    prisma.homecell.findMany({ where: { id: { in: hcIds } }, select: { id: true, nama: true, area: { select: { nama: true } } } }),
    prisma.jemaat.findMany({ where: { id: { in: untukIds } }, select: { id: true, namaLengkap: true } }),
    prisma.cabangGereja.findMany({ where: { id: { in: cabIds } }, select: { id: true, nama: true } }),
  ]);
  const hm = new Map(hcs.map((h) => [h.id, h]));
  const um = new Map(untuk.map((u) => [u.id, u.namaLengkap]));
  const cm = new Map(cabs.map((c) => [c.id, c.nama]));
  res.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      pelapor: r.pelapor,
      jenis: r.jenis,
      jenisLabel: KABAR_JENIS_LABEL[r.jenis as keyof typeof KABAR_JENIS_LABEL] ?? r.jenis,
      untuk: r.untukJemaatId ? `${um.get(r.untukJemaatId) ?? '—'}${r.untukRelasi ? ` (${r.untukRelasi})` : ''}` : 'Diri sendiri',
      homecell: r.homecellId ? hm.get(r.homecellId)?.nama ?? null : null,
      zona: r.homecellId ? hm.get(r.homecellId)?.area.nama ?? null : null,
      cabang: r.cabangId ? cm.get(r.cabangId) ?? null : null,
      ringkasan: (dec(r.keterangan) ?? '').slice(0, 120),
      status: statusOf(r),
      jumlahDoa: r._count.doa,
      createdAt: r.createdAt,
    })),
    meta: { ringkasan: { baru, dibuka, tanpaHc, ditutupBulan } },
  });
});

/** Calon pendamping untuk diteruskan: pastor & PIC zona (cabang kabar) dulu, lalu hasil cari nama. */
kabarJemaatRouter.get('/kandidat', R, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const cabangId = typeof req.query.cabangId === 'string' && UUID_RE.test(req.query.cabangId) ? req.query.cabangId : undefined;
  const areas = await prisma.homecellArea.findMany({
    where: { isActive: true, ...(cabangId ? { cabangId } : {}) },
    select: {
      nama: true,
      picJemaat: { select: { id: true, namaLengkap: true } },
      pastors: { select: { jemaat: { select: { id: true, namaLengkap: true } } } },
    },
    take: 100,
  });
  const out = new Map<string, { id: string; nama: string; ket: string }>();
  for (const a of areas) {
    for (const p of a.pastors) if (!out.has(p.jemaat.id)) out.set(p.jemaat.id, { id: p.jemaat.id, nama: p.jemaat.namaLengkap, ket: `Pastor ${a.nama}` });
    if (a.picJemaat && !out.has(a.picJemaat.id)) out.set(a.picJemaat.id, { id: a.picJemaat.id, nama: a.picJemaat.namaLengkap, ket: `PIC ${a.nama}` });
  }
  let list = [...out.values()];
  if (q) {
    const needle = q.toLowerCase();
    list = list.filter((x) => x.nama.toLowerCase().includes(needle));
    const more = await prisma.jemaat.findMany({
      where: { isActive: true, isTamu: false, namaLengkap: { contains: q, mode: 'insensitive' } },
      select: { id: true, namaLengkap: true, cabang: { select: { nama: true } } },
      take: 20,
    });
    for (const m of more) if (!list.some((x) => x.id === m.id)) list.push({ id: m.id, nama: m.namaLengkap, ket: m.cabang?.nama ?? '' });
  }
  res.json({ success: true, data: list.slice(0, 40) });
});

async function load(req: Request) {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) throw NotFound('Kabar tidak ditemukan');
  const k = await prisma.kabarJemaat.findUnique({ where: { id }, select: { id: true, pelaporId: true, ditutupAt: true, jenis: true } });
  if (!k) throw NotFound('Kabar tidak ditemukan');
  return k;
}

kabarJemaatRouter.get('/:id', R, async (req, res) => {
  const k = await load(req);
  res.json({ success: true, data: await kabarDetail(k.id, null, 'ADMIN') });
});

kabarJemaatRouter.post('/:id/teruskan', W, async (req, res) => {
  const k = await load(req);
  const { jemaatId } = z.object({ jemaatId: z.string().uuid() }).parse(req.body ?? {});
  if (jemaatId === k.pelaporId) throw BadRequest('Tidak bisa meneruskan ke pelapor sendiri.');
  const j = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { namaLengkap: true, isActive: true } });
  if (!j?.isActive) throw BadRequest('Jemaat tidak ditemukan / nonaktif.');
  await prisma.kabarPenerima.upsert({
    where: { kabarId_jemaatId: { kabarId: k.id, jemaatId } },
    create: { kabarId: k.id, jemaatId, peran: 'DITERUSKAN' },
    update: { peran: 'DITERUSKAN' },
  });
  if (!k.ditutupAt) await prisma.kabarJemaat.update({ where: { id: k.id }, data: aktivitasBaru() });
  await prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: req.user?.jemaatId ?? null, jenis: 'DITERUSKAN', isi: (encryptText(`Diteruskan ke ${j.namaLengkap}`) as string) ?? null } });
  const jl = KABAR_JENIS_LABEL[k.jenis as keyof typeof KABAR_JENIS_LABEL] ?? k.jenis;
  notify([jemaatId], `Kabar jemaat untuk Anda dampingi: ${jl}`, 'Admin gereja meneruskan kabar jemaat kepada Anda. Buka untuk detail & tindak lanjut.', k.id);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: `Kabar jemaat diteruskan ke ${j.namaLengkap}` });
  res.json({ success: true, data: await kabarDetail(k.id, null, 'ADMIN') });
});

kabarJemaatRouter.post('/:id/tindak', W, async (req, res) => {
  const k = await load(req);
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup.');
  const { aksi, catatan } = z.object({ aksi: z.enum(['DIDOAKAN', 'DIKUNJUNGI', 'CATATAN']), catatan: z.string().trim().max(1000).nullish() }).parse(req.body ?? {});
  if (aksi === 'CATATAN' && !catatan) throw BadRequest('Tulis catatannya dulu.');
  const now = new Date();
  await prisma.$transaction([
    prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: req.user?.jemaatId ?? null, jenis: aksi, isi: catatan ? ((encryptText(catatan) as string) ?? catatan) : null } }),
    prisma.kabarJemaat.update({
      where: { id: k.id },
      data: { ...aktivitasBaru(), ...(aksi === 'DIDOAKAN' ? { didoakanAt: now } : aksi === 'DIKUNJUNGI' ? { dikunjungiAt: now, didoakanAt: now } : {}) },
    }),
  ]);
  const t = aksi === 'DIDOAKAN' ? 'Tim gereja sudah mendoakan.' : aksi === 'DIKUNJUNGI' ? 'Tim gereja sudah berkunjung.' : 'Ada catatan dari tim gereja.';
  notify([k.pelaporId], 'Kabar Anda ditindaklanjuti', `${t}${catatan ? ` "${catatan.slice(0, 120)}"` : ''}`, k.id);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: `Kabar jemaat (Portal): ${aksi.toLowerCase()}` });
  res.json({ success: true, data: await kabarDetail(k.id, null, 'ADMIN') });
});

kabarJemaatRouter.post('/:id/tutup', W, async (req, res) => {
  const k = await load(req);
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup.');
  const { catatan } = z.object({ catatan: z.string().trim().max(1000).nullish() }).parse(req.body ?? {});
  await prisma.$transaction([
    prisma.kabarJemaat.update({ where: { id: k.id }, data: { ditutupAt: new Date(), ditutupOlehId: req.user?.jemaatId ?? null } }),
    prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: req.user?.jemaatId ?? null, jenis: 'DITUTUP', isi: catatan ? ((encryptText(catatan) as string) ?? catatan) : null } }),
  ]);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: 'Kabar jemaat ditutup (Portal)' });
  res.json({ success: true, data: await kabarDetail(k.id, null, 'ADMIN') });
});

// Perpanjang (2026-12): hitungan tutup otomatis mulai lagi.
kabarJemaatRouter.post('/:id/perpanjang', W, async (req, res) => {
  const k = await load(req);
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup.');
  await prisma.$transaction([
    prisma.kabarJemaat.update({ where: { id: k.id }, data: aktivitasBaru() }),
    prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: req.user?.jemaatId ?? null, jenis: 'DIPERPANJANG', isi: null } }),
  ]);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: 'Kabar jemaat diperpanjang (Portal)' });
  res.json({ success: true, data: await kabarDetail(k.id, null, 'ADMIN') });
});
