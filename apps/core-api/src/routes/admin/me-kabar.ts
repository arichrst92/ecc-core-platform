/**
 * Kabar Jemaat (Els App 2.5.2) — /admin/me/kabar
 *
 *   GET  /                 { milikSaya, untukSaya (pemimpin), homecell (anggota) }
 *   GET  /penerima         ?untuk=jemaatId → rencana penerima (pratinjau langkah 2)
 *   POST /                 { jenis, untukJemaatId?, sejak, keterangan, bersediaDikunjungi, lokasi?, infoHomecell, setuju:true }
 *   GET  /:id              detail sesuai peran
 *   POST /:id/tindak       { aksi: DIDOAKAN|DIKUNJUNGI|CATATAN, catatan? } (pemimpin)
 *   POST /:id/doa          toggle "Saya mendoakan" (penerima)
 *   POST /:id/tutup        { catatan? } (pelapor / pemimpin)
 *   POST /:id/perpanjang   hitungan tutup otomatis mulai lagi (pelapor / pemimpin)
 *
 * Tutup otomatis (2026-12): lib/kabar.ts runKabarAutoTutupJob — Sakit / Melahirkan / Lainnya 30 hari,
 * Duka 14 hari sesudah aktivitas terakhir; pengingat 3 hari sebelumnya.
 */
import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import { z } from 'zod';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { encryptText } from '../../lib/crypto-at-rest.js';
import { familyOf } from '../../lib/family.js';
import { currentSimulasi } from '../../lib/simulasi.js';
import {
  KABAR_JENIS,
  KABAR_JENIS_LABEL,
  PERAN_LABEL,
  UUID_RE,
  dec,
  aktivitasBaru,
  isPemimpin,
  kabarDetail,
  notify,
  peranSaya,
  rencanaPenerima,
  statusOf,
} from '../../lib/kabar.js';

export const meKabarRouter = Router();

// Mode Simulasi tidak boleh membuka kabar (data kesehatan / duka).
meKabarRouter.use((_req, res, next) => {
  if (currentSimulasi()) {
    res.status(403).json({ success: false, error: { code: 'KABAR_PRIVAT', message: 'Kabar jemaat tidak bisa dibuka dalam mode Simulasi.' } });
    return;
  }
  next();
});

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}
const YMD = /^\d{4}-\d{2}-\d{2}$/;

async function ringkas(rows: { id: string; pelaporId: string; untukJemaatId: string | null; untukRelasi: string | null; jenis: string; sejak: Date; keterangan: string; didoakanAt: Date | null; dikunjungiAt: Date | null; ditutupAt: Date | null; createdAt: Date; _count: { doa: number } }[]) {
  const ids = [...new Set(rows.flatMap((r) => [r.pelaporId, r.untukJemaatId].filter((x): x is string => !!x)))];
  const people = new Map((await prisma.jemaat.findMany({ where: { id: { in: ids } }, select: { id: true, namaLengkap: true } })).map((p) => [p.id, p.namaLengkap]));
  return rows.map((r) => ({
    id: r.id,
    jenis: r.jenis,
    jenisLabel: KABAR_JENIS_LABEL[r.jenis as keyof typeof KABAR_JENIS_LABEL] ?? r.jenis,
    pelapor: people.get(r.pelaporId) ?? '—',
    untuk: r.untukJemaatId ? { nama: people.get(r.untukJemaatId) ?? '—', relasi: r.untukRelasi } : null,
    sejak: r.sejak.toISOString().slice(0, 10),
    ringkasan: (dec(r.keterangan) ?? '').slice(0, 140),
    status: statusOf(r),
    jumlahDoa: r._count.doa,
    createdAt: r.createdAt,
  }));
}
const listSelect = {
  id: true,
  pelaporId: true,
  untukJemaatId: true,
  untukRelasi: true,
  jenis: true,
  sejak: true,
  keterangan: true,
  didoakanAt: true,
  dikunjungiAt: true,
  ditutupAt: true,
  createdAt: true,
  _count: { select: { doa: true } },
} as const;

meKabarRouter.get('/', async (req, res) => {
  const jid = me(req);
  const since = new Date(Date.now() - 120 * 86_400_000);
  const [milik, pimpin, anggota] = await Promise.all([
    prisma.kabarJemaat.findMany({ where: { pelaporId: jid }, orderBy: { createdAt: 'desc' }, take: 50, select: listSelect }),
    prisma.kabarJemaat.findMany({
      where: { penerima: { some: { jemaatId: jid, peran: { not: 'ANGGOTA' } } }, OR: [{ ditutupAt: null }, { ditutupAt: { gte: since } }] },
      orderBy: [{ ditutupAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 50,
      select: listSelect,
    }),
    // Anggota homecell: hanya kabar yang masih dibuka.
    prisma.kabarJemaat.findMany({
      where: { ditutupAt: null, penerima: { some: { jemaatId: jid, peran: 'ANGGOTA' } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { ...listSelect, doa: { where: { jemaatId: jid }, select: { jemaatId: true } } },
    }),
  ]);
  const [m, p, a] = await Promise.all([ringkas(milik), ringkas(pimpin), ringkas(anggota)]);
  res.json({
    success: true,
    data: { milikSaya: m, untukSaya: p, homecell: a.map((x, i) => ({ ...x, sayaMendoakan: anggota[i]!.doa.length > 0 })) },
  });
});

meKabarRouter.get('/penerima', async (req, res) => {
  const jid = me(req);
  const untuk = typeof req.query.untuk === 'string' && UUID_RE.test(req.query.untuk) ? req.query.untuk : null;
  const r = await rencanaPenerima(jid, untuk);
  const cab = r.cabangId ? await prisma.cabangGereja.findUnique({ where: { id: r.cabangId }, select: { nama: true } }) : null;
  res.json({
    success: true,
    data: {
      homecell: r.homecell,
      zona: r.zona,
      cabang: cab?.nama ?? null,
      pemimpin: r.pemimpin.map((p) => ({ ...p, peranLabel: PERAN_LABEL[p.peran] })),
      jumlahAnggota: r.anggotaIds.length,
      keAdmin: !r.homecell,
    },
  });
});

const createSchema = z.object({
  jenis: z.enum(KABAR_JENIS),
  untukJemaatId: z.string().uuid().nullish(),
  sejak: z.string().regex(YMD, 'Tanggal tidak valid'),
  keterangan: z.string().trim().min(5, 'Keterangan minimal 5 karakter').max(1000),
  bersediaDikunjungi: z.boolean().default(false),
  lokasi: z.string().trim().max(300).nullish(),
  infoHomecell: z.boolean().default(true),
  setuju: z.literal(true, { errorMap: () => ({ message: 'Setujui dulu pembagian kabar ini.' }) }),
});

meKabarRouter.post('/', async (req, res) => {
  const jid = me(req);
  const input = createSchema.parse(req.body ?? {});
  let relasi: string | null = null;
  if (input.untukJemaatId && input.untukJemaatId !== jid) {
    const fam = await familyOf(jid);
    relasi = fam.get(input.untukJemaatId) ?? null;
    if (!relasi || relasi === 'Tamu') throw BadRequest('Hanya untuk diri sendiri atau anggota keluarga Anda.');
  }
  const open = await prisma.kabarJemaat.count({ where: { pelaporId: jid, ditutupAt: null } });
  if (open >= 5) throw BadRequest('Masih ada 5 kabar yang dibuka. Tutup kabar yang sudah selesai dulu.');
  const untukId = input.untukJemaatId && input.untukJemaatId !== jid ? input.untukJemaatId : null;
  const plan = await rencanaPenerima(jid, untukId);
  const now = new Date();
  const k = await prisma.kabarJemaat.create({
    data: {
      pelaporId: jid,
      untukJemaatId: untukId,
      untukRelasi: relasi,
      jenis: input.jenis,
      sejak: new Date(`${input.sejak}T00:00:00Z`),
      keterangan: (encryptText(input.keterangan) as string) ?? input.keterangan,
      bersediaDikunjungi: input.bersediaDikunjungi,
      lokasi: input.bersediaDikunjungi && input.lokasi ? ((encryptText(input.lokasi) as string) ?? input.lokasi) : null,
      infoHomecell: input.infoHomecell,
      cabangId: plan.cabangId,
      homecellId: plan.homecell?.id ?? null,
      setujuAt: now,
      penerima: {
        create: [
          ...plan.pemimpin.map((p) => ({ jemaatId: p.jemaatId, peran: p.peran })),
          ...(input.infoHomecell ? plan.anggotaIds.map((id) => ({ jemaatId: id, peran: 'ANGGOTA' })) : []),
        ],
      },
    },
  });
  const pel = await prisma.jemaat.findUnique({ where: { id: jid }, select: { namaLengkap: true } });
  const untukNama = untukId ? (await prisma.jemaat.findUnique({ where: { id: untukId }, select: { namaLengkap: true } }))?.namaLengkap : null;
  const jl = KABAR_JENIS_LABEL[input.jenis];
  const siapa = untukNama ? `${untukNama}${relasi ? ` (${relasi})` : ''}` : (pel?.namaLengkap ?? 'Jemaat');
  // Pemimpin: jenis + siapa; anggota: jenis + nama keluarga (tanpa keterangan).
  notify(plan.pemimpin.map((p) => p.jemaatId), `Kabar jemaat: ${jl}`, `${pel?.namaLengkap ?? 'Jemaat'} mengabarkan: ${siapa} — ${jl.toLowerCase()}. Buka untuk detail & tindak lanjut.`, k.id);
  if (input.infoHomecell && plan.anggotaIds.length) {
    notify(plan.anggotaIds, 'Kabar keluarga homecell', `Keluarga ${pel?.namaLengkap ?? ''}: ${jl.toLowerCase()}. Mari mendoakan.`, k.id);
  }
  audit(req, { action: 'CREATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: `Kabar jemaat (${jl})`, metadata: { jenis: input.jenis, keAdmin: !plan.homecell } });
  res.status(201).json({ success: true, data: { id: k.id }, message: 'Kabar terkirim. Terima kasih sudah memberi kabar — kami mendoakan.' });
});

async function loadFor(req: Request) {
  const jid = me(req);
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) throw NotFound('Kabar tidak ditemukan');
  const k = await prisma.kabarJemaat.findUnique({ where: { id }, select: { id: true, pelaporId: true, ditutupAt: true, jenis: true } });
  if (!k) throw NotFound('Kabar tidak ditemukan');
  const peran = await peranSaya(k, jid);
  if (!peran) throw NotFound('Kabar tidak ditemukan');
  // Anggota homecell tidak melihat kabar yang sudah ditutup.
  if (peran === 'ANGGOTA' && k.ditutupAt) throw NotFound('Kabar ini sudah ditutup.');
  return { jid, k, peran };
}

meKabarRouter.get('/:id', async (req, res) => {
  const { jid, k, peran } = await loadFor(req);
  if (peran !== 'PELAPOR') {
    await prisma.kabarPenerima.updateMany({ where: { kabarId: k.id, jemaatId: jid, dibacaAt: null }, data: { dibacaAt: new Date() } });
  }
  res.json({ success: true, data: await kabarDetail(k.id, jid, peran) });
});

meKabarRouter.post('/:id/tindak', async (req, res) => {
  const { jid, k, peran } = await loadFor(req);
  if (!isPemimpin(peran)) throw Forbidden('Hanya pastor, PIC zona, dan pemimpin homecell yang bisa menindaklanjuti.');
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup.');
  const { aksi, catatan } = z.object({ aksi: z.enum(['DIDOAKAN', 'DIKUNJUNGI', 'CATATAN']), catatan: z.string().trim().max(1000).nullish() }).parse(req.body ?? {});
  if (aksi === 'CATATAN' && !catatan) throw BadRequest('Tulis catatannya dulu.');
  const now = new Date();
  await prisma.$transaction([
    prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: jid, jenis: aksi, isi: catatan ? ((encryptText(catatan) as string) ?? catatan) : null } }),
    // Tindak lanjut = aktivitas → hitungan tutup otomatis mulai lagi.
    prisma.kabarJemaat.update({
      where: { id: k.id },
      data: { ...aktivitasBaru(), ...(aksi === 'DIDOAKAN' ? { didoakanAt: now } : aksi === 'DIKUNJUNGI' ? { dikunjungiAt: now, didoakanAt: now } : {}) },
    }),
  ]);
  const oleh = await prisma.jemaat.findUnique({ where: { id: jid }, select: { namaLengkap: true } });
  const t = aksi === 'DIDOAKAN' ? 'sudah mendoakan' : aksi === 'DIKUNJUNGI' ? 'sudah berkunjung' : 'menulis catatan';
  notify([k.pelaporId], 'Kabar Anda ditindaklanjuti', `${oleh?.namaLengkap ?? 'Pastor'} ${t}.${catatan ? ` "${catatan.slice(0, 120)}"` : ''}`, k.id);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: `Kabar jemaat: ${aksi.toLowerCase()}` });
  res.json({ success: true, data: await kabarDetail(k.id, jid, peran) });
});

meKabarRouter.post('/:id/doa', async (req, res) => {
  const { jid, k, peran } = await loadFor(req);
  if (peran === 'PELAPOR') throw BadRequest('Kabar Anda sendiri.');
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup.');
  const ex = await prisma.kabarDoa.findUnique({ where: { kabarId_jemaatId: { kabarId: k.id, jemaatId: jid } } });
  if (ex) await prisma.kabarDoa.delete({ where: { kabarId_jemaatId: { kabarId: k.id, jemaatId: jid } } });
  else await prisma.kabarDoa.create({ data: { kabarId: k.id, jemaatId: jid } });
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: ex ? 'Kabar jemaat: batal mendoakan' : 'Kabar jemaat: saya mendoakan' });
  res.json({ success: true, data: await kabarDetail(k.id, jid, peran) });
});

meKabarRouter.post('/:id/tutup', async (req, res) => {
  const { jid, k, peran } = await loadFor(req);
  if (peran !== 'PELAPOR' && !isPemimpin(peran)) throw Forbidden('Hanya pelapor atau pemimpin yang bisa menutup kabar.');
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup.');
  const { catatan } = z.object({ catatan: z.string().trim().max(1000).nullish() }).parse(req.body ?? {});
  await prisma.$transaction([
    prisma.kabarJemaat.update({ where: { id: k.id }, data: { ditutupAt: new Date(), ditutupOlehId: jid } }),
    prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: jid, jenis: 'DITUTUP', isi: catatan ? ((encryptText(catatan) as string) ?? catatan) : null } }),
  ]);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: `Kabar jemaat ditutup (${peran === 'PELAPOR' ? 'pelapor' : 'pendamping'})` });
  if (peran !== 'PELAPOR') notify([k.pelaporId], 'Kabar Anda ditutup', 'Kabar ditutup oleh pendamping. Tuhan memberkati keluarga Anda.', k.id);
  res.json({ success: true, data: await kabarDetail(k.id, jid, peran) });
});

meKabarRouter.post('/:id/perpanjang', async (req, res) => {
  const { jid, k, peran } = await loadFor(req);
  if (peran !== 'PELAPOR' && !isPemimpin(peran)) throw Forbidden('Hanya pelapor atau pemimpin yang bisa memperpanjang kabar.');
  if (k.ditutupAt) throw BadRequest('Kabar sudah ditutup. Kirim kabar baru bila masih perlu didoakan.');
  await prisma.$transaction([
    prisma.kabarJemaat.update({ where: { id: k.id }, data: aktivitasBaru() }),
    prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: jid, jenis: 'DIPERPANJANG', isi: null } }),
  ]);
  audit(req, { action: 'UPDATE', resource: 'kabar_jemaat', resourceId: k.id, resourceLabel: `Kabar jemaat diperpanjang (${peran === 'PELAPOR' ? 'pelapor' : 'pendamping'})` });
  res.json({ success: true, data: await kabarDetail(k.id, jid, peran) });
});
