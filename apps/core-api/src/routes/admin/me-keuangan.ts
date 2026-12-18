/**
 * Catatan Keuangan (Els App 2.5.2) — /admin/me/keuangan
 *
 * Data PRIBADI: hanya anggota AKTIF dompet yang bisa membaca / menulis.
 * Tidak ada route Portal; admin / Fulltimer / Elsa tidak punya akses. Audit log
 * hanya mencatat kejadian (tanpa nominal / catatan).
 *
 *   GET    /summary?bulan=YYYY-MM          dompet saya (+ ringkasan bulan) & undangan masuk
 *   POST   /dompet                          { nama, jenis, mataUang }
 *   GET    /dompet/:id                      detail: anggota, kategori, kandidat undangan (keluarga)
 *   PATCH  /dompet/:id                      { nama?, mataUang? (hanya bila belum ada transaksi) }
 *   DELETE /dompet/:id                      hapus (pembuat; atau anggota bila pembuat sudah tidak aktif)
 *   POST   /dompet/:id/undang               { jemaatId } — anggota keluarga ber-akun
 *   DELETE /dompet/:id/undang/:jemaatId     batalkan undangan
 *   POST   /dompet/:id/keluar               keluar dari dompet keluarga
 *   POST   /undangan/:dompetId/terima | /tolak
 *   POST   /dompet/:id/kategori             { nama, jenis, ikon }
 *   PATCH  /kategori/:kid                   { nama?, ikon?, isHidden? }
 *   DELETE /kategori/:kid                   hanya kategori buatan sendiri yang belum dipakai
 *   GET    /dompet/:id/transaksi            ?q&jenis&kategori=a,b&oleh&from&to&min&max&sort&page&limit
 *   POST   /dompet/:id/transaksi            { kategoriId, nominal, tanggal, catatan? }
 *   GET    /transaksi/:tid
 *   PATCH  /transaksi/:tid                  { kategoriId?, nominal?, tanggal?, catatan? }
 *   DELETE /transaksi/:tid
 *   GET    /dompet/:id/laporan              ?periode=BULAN|TAHUN&bulan=YYYY-MM&tahun=YYYY&oleh=
 */
import { Router, type Request } from 'express';
import { prisma, Prisma } from '@ecc/database';
import { z } from 'zod';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { createNotification } from '../../lib/notification.js';
import { decryptText, encryptText } from '../../lib/crypto-at-rest.js';
import { familyOf } from '../../lib/family.js';
import { currentSimulasi } from '../../lib/simulasi.js';
import {
  JENIS_DOMPET,
  JENIS_TX,
  KEU_IKON,
  UUID_RE,
  addMonths,
  assertKategoriInMyDompet,
  assertMember,
  assertTxInMyDompet,
  kategoriBawaanData,
  monthRange,
  ymOf,
} from '../../lib/keuangan.js';

export const meKeuanganRouter = Router();

// Mode Simulasi Els App (admin melihat app sebagai jemaat) TIDAK boleh membuka
// catatan keuangan — data ini tidak terlihat oleh gereja.
meKeuanganRouter.use((_req, res, next) => {
  if (currentSimulasi()) {
    res.status(403).json({
      success: false,
      error: { code: 'KEUANGAN_PRIVAT', message: 'Catatan Keuangan bersifat pribadi dan tidak bisa dibuka dalam mode Simulasi.' },
    });
    return;
  }
  next();
});

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}

const YM = /^\d{4}-\d{2}$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const mataUangSchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Kode mata uang tidak valid');
const namaDompet = z.string().trim().min(2, 'Nama dompet minimal 2 karakter').max(60);
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const thisYm = () => ymOf(new Date());
const dec = (v: string | null) => {
  try {
    return (decryptText(v) as string | null) ?? null;
  } catch {
    return null;
  }
};

async function peopleMap(ids: (string | null | undefined)[]) {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map<string, { id: string; namaLengkap: string; fotoUrl: string | null }>();
  const rows = await prisma.jemaat.findMany({ where: { id: { in: uniq } }, select: { id: true, namaLengkap: true, fotoUrl: true } });
  return new Map(rows.map((r) => [r.id, r]));
}

// ------------------------------------------------------------------ ringkasan

meKeuanganRouter.get('/summary', async (req, res) => {
  const jid = me(req);
  const bulan = typeof req.query.bulan === 'string' && YM.test(req.query.bulan) ? req.query.bulan : thisYm();
  const [from, to] = monthRange(bulan);
  const [aktif, undangan] = await Promise.all([
    prisma.keuDompet.findMany({
      where: { anggota: { some: { jemaatId: jid, status: 'AKTIF' } } },
      orderBy: [{ jenis: 'desc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        nama: true,
        jenis: true,
        mataUang: true,
        pembuatId: true,
        _count: { select: { anggota: { where: { status: 'AKTIF' } } } },
      },
    }),
    prisma.keuAnggota.findMany({
      where: { jemaatId: jid, status: 'UNDANGAN' },
      orderBy: { createdAt: 'desc' },
      select: { dompet: { select: { id: true, nama: true, mataUang: true } }, diundangOlehId: true, createdAt: true },
    }),
  ]);
  const sums = aktif.length
    ? await prisma.keuTransaksi.groupBy({
        by: ['dompetId', 'jenis'],
        where: { dompetId: { in: aktif.map((d) => d.id) }, tanggal: { gte: from, lt: to } },
        _sum: { nominal: true },
      })
    : [];
  const people = await peopleMap(undangan.map((u) => u.diundangOlehId));
  res.json({
    success: true,
    data: {
      bulan,
      dompet: aktif.map((d) => {
        const masuk = num(sums.find((s) => s.dompetId === d.id && s.jenis === 'MASUK')?._sum.nominal);
        const keluar = num(sums.find((s) => s.dompetId === d.id && s.jenis === 'KELUAR')?._sum.nominal);
        return {
          id: d.id,
          nama: d.nama,
          jenis: d.jenis,
          mataUang: d.mataUang,
          isPembuat: d.pembuatId === jid,
          anggotaAktif: d._count.anggota,
          masuk,
          keluar,
          selisih: masuk - keluar,
        };
      }),
      undangan: undangan.map((u) => ({
        dompetId: u.dompet.id,
        nama: u.dompet.nama,
        mataUang: u.dompet.mataUang,
        pengundang: u.diundangOlehId ? people.get(u.diundangOlehId)?.namaLengkap ?? null : null,
        createdAt: u.createdAt,
      })),
    },
  });
});

// ------------------------------------------------------------------ dompet

meKeuanganRouter.post('/dompet', async (req, res) => {
  const jid = me(req);
  const input = z
    .object({ nama: namaDompet, jenis: z.enum(JENIS_DOMPET), mataUang: mataUangSchema })
    .parse(req.body ?? {});
  const count = await prisma.keuAnggota.count({ where: { jemaatId: jid, status: 'AKTIF' } });
  if (count >= 20) throw BadRequest('Maksimal 20 dompet.');
  const d = await prisma.$transaction(async (tx) => {
    const d = await tx.keuDompet.create({ data: { nama: input.nama, jenis: input.jenis, mataUang: input.mataUang, pembuatId: jid } });
    await tx.keuAnggota.create({ data: { dompetId: d.id, jemaatId: jid, status: 'AKTIF', respondedAt: new Date() } });
    await tx.keuKategori.createMany({ data: kategoriBawaanData(d.id) });
    return d;
  });
  audit(req, { action: 'CREATE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Dompet catatan keuangan dibuat', metadata: { jenis: d.jenis } });
  res.status(201).json({ success: true, data: { id: d.id, nama: d.nama, jenis: d.jenis, mataUang: d.mataUang } });
});

meKeuanganRouter.get('/dompet/:id', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const [anggota, kategori, txCount] = await Promise.all([
    prisma.keuAnggota.findMany({
      where: { dompetId: d.id, status: { in: ['AKTIF', 'UNDANGAN'] } },
      orderBy: { createdAt: 'asc' },
      select: { jemaatId: true, status: true, createdAt: true },
    }),
    prisma.keuKategori.findMany({
      where: { dompetId: d.id },
      orderBy: [{ jenis: 'asc' }, { urutan: 'asc' }, { nama: 'asc' }],
      select: { id: true, nama: true, jenis: true, ikon: true, bawaan: true, isHidden: true, createdById: true, _count: { select: { transaksi: true } } },
    }),
    prisma.keuTransaksi.count({ where: { dompetId: d.id } }),
  ]);

  // Kandidat undangan: anggota keluarga saya (bukan tamu). Tanpa akun → tidak bisa diundang.
  let kandidat: { id: string; namaLengkap: string; fotoUrl: string | null; relasi: string; punyaAkun: boolean; status: string | null }[] = [];
  if (d.jenis === 'KELUARGA') {
    const fam = await familyOf(jid);
    const ids = [...fam.entries()].filter(([, rel]) => rel !== 'Tamu').map(([id]) => id);
    if (ids.length) {
      const [rows, users, existing] = await Promise.all([
        prisma.jemaat.findMany({ where: { id: { in: ids }, isActive: true, isTamu: false }, select: { id: true, namaLengkap: true, fotoUrl: true } }),
        prisma.user.findMany({ where: { jemaatId: { in: ids }, isActive: true }, select: { jemaatId: true } }),
        prisma.keuAnggota.findMany({ where: { dompetId: d.id, jemaatId: { in: ids } }, select: { jemaatId: true, status: true } }),
      ]);
      const hasUser = new Set(users.map((u) => u.jemaatId));
      const st = new Map(existing.map((e) => [e.jemaatId, e.status]));
      kandidat = rows
        .filter((r) => st.get(r.id) !== 'AKTIF')
        .map((r) => ({
          ...r,
          relasi: fam.get(r.id) ?? '',
          punyaAkun: hasUser.has(r.id),
          status: st.get(r.id) === 'UNDANGAN' ? 'UNDANGAN' : null,
        }))
        .sort((a, b) => Number(b.punyaAkun) - Number(a.punyaAkun) || a.namaLengkap.localeCompare(b.namaLengkap));
    }
  }
  const people = await peopleMap([...anggota.map((a) => a.jemaatId), ...kategori.map((k) => k.createdById)]);
  const fam = d.jenis === 'KELUARGA' ? await familyOf(jid) : new Map<string, string>();
  res.json({
    success: true,
    data: {
      id: d.id,
      nama: d.nama,
      jenis: d.jenis,
      mataUang: d.mataUang,
      isPembuat: d.pembuatId === jid,
      bisaHapus: d.pembuatId === jid || !anggota.some((a) => a.jemaatId === d.pembuatId && a.status === 'AKTIF'),
      bisaUbahMataUang: txCount === 0,
      anggota: anggota.map((a) => ({
        jemaatId: a.jemaatId,
        namaLengkap: people.get(a.jemaatId)?.namaLengkap ?? '—',
        fotoUrl: people.get(a.jemaatId)?.fotoUrl ?? null,
        status: a.status,
        isSaya: a.jemaatId === jid,
        isPembuat: a.jemaatId === d.pembuatId,
        relasi: a.jemaatId === jid ? null : fam.get(a.jemaatId) ?? null,
      })),
      kategori: kategori.map(({ _count, createdById, ...k }) => ({
        ...k,
        dipakai: _count.transaksi,
        dibuatOleh: createdById ? people.get(createdById)?.namaLengkap ?? null : null,
      })),
      kandidat,
    },
  });
});

meKeuanganRouter.patch('/dompet/:id', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const input = z.object({ nama: namaDompet.optional(), mataUang: mataUangSchema.optional() }).parse(req.body ?? {});
  if (input.mataUang && input.mataUang !== d.mataUang && (await prisma.keuTransaksi.count({ where: { dompetId: d.id } })) > 0) {
    throw BadRequest('Mata uang tidak bisa diubah karena dompet sudah berisi transaksi.');
  }
  const u = await prisma.keuDompet.update({ where: { id: d.id }, data: input });
  res.json({ success: true, data: { id: u.id, nama: u.nama, jenis: u.jenis, mataUang: u.mataUang } });
});

meKeuanganRouter.delete('/dompet/:id', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  if (d.pembuatId !== jid) {
    const pembuatAktif = d.pembuatId
      ? await prisma.keuAnggota.count({ where: { dompetId: d.id, jemaatId: d.pembuatId, status: 'AKTIF' } })
      : 0;
    if (pembuatAktif) throw Forbidden('Hanya pembuat dompet yang bisa menghapus. Anda bisa keluar dari dompet ini.');
  }
  await prisma.keuDompet.delete({ where: { id: d.id } });
  audit(req, { action: 'DELETE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Dompet catatan keuangan dihapus', metadata: { jenis: d.jenis } });
  res.json({ success: true });
});

// ------------------------------------------------------------------ anggota & undangan

meKeuanganRouter.post('/dompet/:id/undang', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  if (d.jenis !== 'KELUARGA') throw BadRequest('Hanya dompet Keluarga yang bisa dibagikan.');
  const { jemaatId } = z.object({ jemaatId: z.string().uuid() }).parse(req.body ?? {});
  const fam = await familyOf(jid);
  const rel = fam.get(jemaatId);
  if (!rel || rel === 'Tamu') throw BadRequest('Hanya anggota keluarga Anda yang bisa diundang.');
  const user = await prisma.user.findUnique({ where: { jemaatId }, select: { isActive: true } });
  if (!user?.isActive) throw BadRequest('Anggota keluarga ini belum punya akun Els App, jadi belum bisa diundang.');
  const ex = await prisma.keuAnggota.findUnique({ where: { dompetId_jemaatId: { dompetId: d.id, jemaatId } } });
  if (ex?.status === 'AKTIF') throw BadRequest('Sudah menjadi anggota dompet ini.');
  if (ex?.status === 'UNDANGAN') throw BadRequest('Undangan sudah dikirim dan menunggu jawaban.');
  if ((await prisma.keuAnggota.count({ where: { dompetId: d.id, status: { in: ['AKTIF', 'UNDANGAN'] } } })) >= 20) {
    throw BadRequest('Maksimal 20 anggota per dompet.');
  }
  await prisma.keuAnggota.upsert({
    where: { dompetId_jemaatId: { dompetId: d.id, jemaatId } },
    create: { dompetId: d.id, jemaatId, status: 'UNDANGAN', diundangOlehId: jid },
    update: { status: 'UNDANGAN', diundangOlehId: jid, respondedAt: null },
  });
  const saya = await prisma.jemaat.findUnique({ where: { id: jid }, select: { namaLengkap: true } });
  void createNotification({
    jemaatId,
    type: 'KEUANGAN_INVITED',
    title: 'Undangan dompet keluarga',
    body: `${saya?.namaLengkap ?? 'Anggota keluarga'} mengajak Anda mengelola catatan keuangan bersama di "${d.nama}". Buka Catatan Keuangan di Els App versi terbaru untuk menerima.`,
    actionUrl: '/keuangan',
    metadata: { dompetId: d.id },
  });
  audit(req, { action: 'UPDATE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Undangan dompet keluarga dikirim' });
  res.json({ success: true });
});

meKeuanganRouter.delete('/dompet/:id/undang/:jemaatId', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const target = String(req.params.jemaatId);
  if (!UUID_RE.test(target)) throw NotFound('Undangan tidak ditemukan');
  const r = await prisma.keuAnggota.deleteMany({ where: { dompetId: d.id, jemaatId: target, status: 'UNDANGAN' } });
  if (!r.count) throw NotFound('Undangan tidak ditemukan');
  res.json({ success: true });
});

meKeuanganRouter.post('/dompet/:id/keluar', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  if (d.jenis !== 'KELUARGA') throw BadRequest('Dompet pribadi tidak bisa ditinggalkan — hapus saja bila tidak dipakai.');
  await prisma.keuAnggota.update({
    where: { dompetId_jemaatId: { dompetId: d.id, jemaatId: jid } },
    data: { status: 'KELUAR', respondedAt: new Date() },
  });
  // Tidak ada anggota aktif tersisa → dompet dihapus.
  const left = await prisma.keuAnggota.count({ where: { dompetId: d.id, status: 'AKTIF' } });
  if (!left) await prisma.keuDompet.delete({ where: { id: d.id } });
  audit(req, { action: 'UPDATE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Keluar dari dompet keluarga' });
  res.json({ success: true, data: { dompetDihapus: !left } });
});

async function myInvite(req: Request) {
  const jid = me(req);
  const dompetId = String(req.params.dompetId);
  if (!UUID_RE.test(dompetId)) throw NotFound('Undangan tidak ditemukan');
  const inv = await prisma.keuAnggota.findUnique({ where: { dompetId_jemaatId: { dompetId, jemaatId: jid } } });
  if (!inv || inv.status !== 'UNDANGAN') throw NotFound('Undangan tidak ditemukan atau sudah dijawab.');
  return { jid, inv };
}

meKeuanganRouter.post('/undangan/:dompetId/terima', async (req, res) => {
  const { inv } = await myInvite(req);
  await prisma.keuAnggota.update({ where: { id: inv.id }, data: { status: 'AKTIF', respondedAt: new Date() } });
  audit(req, { action: 'UPDATE', resource: 'keuangan_dompet', resourceId: inv.dompetId, resourceLabel: 'Undangan dompet keluarga diterima' });
  res.json({ success: true });
});

meKeuanganRouter.post('/undangan/:dompetId/tolak', async (req, res) => {
  const { inv } = await myInvite(req);
  await prisma.keuAnggota.update({ where: { id: inv.id }, data: { status: 'DITOLAK', respondedAt: new Date() } });
  res.json({ success: true });
});

// ------------------------------------------------------------------ kategori

const namaKategori = z.string().trim().min(2, 'Nama kategori minimal 2 karakter').max(40);
const ikonSchema = z.enum(KEU_IKON);
const dupe = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

meKeuanganRouter.post('/dompet/:id/kategori', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const input = z.object({ nama: namaKategori, jenis: z.enum(JENIS_TX), ikon: ikonSchema }).parse(req.body ?? {});
  if ((await prisma.keuKategori.count({ where: { dompetId: d.id } })) >= 80) throw BadRequest('Maksimal 80 kategori per dompet.');
  const max = await prisma.keuKategori.aggregate({ where: { dompetId: d.id, jenis: input.jenis }, _max: { urutan: true } });
  try {
    const k = await prisma.keuKategori.create({
      data: { dompetId: d.id, nama: input.nama, jenis: input.jenis, ikon: input.ikon, createdById: jid, urutan: (max._max.urutan ?? 0) + 1 },
    });
    res.status(201).json({ success: true, data: { ...k, dipakai: 0 } });
  } catch (e) {
    if (dupe(e)) throw BadRequest('Kategori dengan nama ini sudah ada.');
    throw e;
  }
});

meKeuanganRouter.patch('/kategori/:kid', async (req, res) => {
  const jid = me(req);
  const k = await assertKategoriInMyDompet(String(req.params.kid), jid);
  const input = z.object({ nama: namaKategori.optional(), ikon: ikonSchema.optional(), isHidden: z.boolean().optional() }).parse(req.body ?? {});
  if (k.bawaan && (input.nama !== undefined || input.ikon !== undefined)) {
    throw BadRequest('Kategori bawaan tidak bisa diganti nama / ikonnya — sembunyikan saja bila tidak dipakai.');
  }
  try {
    const u = await prisma.keuKategori.update({ where: { id: k.id }, data: input });
    res.json({ success: true, data: u });
  } catch (e) {
    if (dupe(e)) throw BadRequest('Kategori dengan nama ini sudah ada.');
    throw e;
  }
});

meKeuanganRouter.delete('/kategori/:kid', async (req, res) => {
  const jid = me(req);
  const k = await assertKategoriInMyDompet(String(req.params.kid), jid);
  if (k.bawaan) throw BadRequest('Kategori bawaan tidak bisa dihapus — sembunyikan saja.');
  const used = await prisma.keuTransaksi.count({ where: { kategoriId: k.id } });
  if (used) throw BadRequest(`Kategori ini dipakai di ${used} transaksi. Sembunyikan saja, atau pindahkan transaksinya dulu.`);
  await prisma.keuKategori.delete({ where: { id: k.id } });
  res.json({ success: true });
});

// ------------------------------------------------------------------ transaksi

const nominalSchema = z.coerce.number().positive('Nominal harus lebih dari 0').max(1e13, 'Nominal terlalu besar');
const catatanSchema = z.string().trim().max(300).nullish();

type TxRow = Prisma.KeuTransaksiGetPayload<{ include: { kategori: { select: { id: true; nama: true; ikon: true } } } }>;

function serializeTx(t: TxRow, people: Awaited<ReturnType<typeof peopleMap>>, jid: string) {
  return {
    id: t.id,
    jenis: t.jenis,
    nominal: num(t.nominal),
    tanggal: t.tanggal.toISOString().slice(0, 10),
    catatan: dec(t.catatan),
    kategori: t.kategori,
    dicatatOleh: t.dicatatOlehId
      ? { id: t.dicatatOlehId, nama: people.get(t.dicatatOlehId)?.namaLengkap ?? '—', isSaya: t.dicatatOlehId === jid }
      : null,
    createdAt: t.createdAt,
  };
}

const listQuery = z.object({
  q: z.string().trim().max(60).optional(),
  jenis: z.enum(JENIS_TX).optional(),
  kategori: z.string().optional(),
  oleh: z.string().uuid().optional(),
  from: z.string().regex(YMD).optional(),
  to: z.string().regex(YMD).optional(),
  min: z.coerce.number().nonnegative().optional(),
  max: z.coerce.number().nonnegative().optional(),
  sort: z.enum(['TERBARU', 'TERLAMA', 'NOMINAL']).default('TERBARU'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

meKeuanganRouter.get('/dompet/:id/transaksi', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const q = listQuery.parse(req.query);
  const kategoriIds = (q.kategori ?? '').split(',').filter((x) => UUID_RE.test(x));
  const where: Prisma.KeuTransaksiWhereInput = {
    dompetId: d.id,
    ...(q.jenis ? { jenis: q.jenis } : {}),
    ...(kategoriIds.length ? { kategoriId: { in: kategoriIds } } : {}),
    ...(q.oleh ? { dicatatOlehId: q.oleh } : {}),
    ...(q.from || q.to
      ? { tanggal: { ...(q.from ? { gte: new Date(`${q.from}T00:00:00Z`) } : {}), ...(q.to ? { lte: new Date(`${q.to}T00:00:00Z`) } : {}) } }
      : {}),
    ...(q.min != null || q.max != null
      ? { nominal: { ...(q.min != null ? { gte: q.min } : {}), ...(q.max != null ? { lte: q.max } : {}) } }
      : {}),
  };
  const orderBy: Prisma.KeuTransaksiOrderByWithRelationInput[] =
    q.sort === 'TERLAMA'
      ? [{ tanggal: 'asc' }, { createdAt: 'asc' }]
      : q.sort === 'NOMINAL'
        ? [{ nominal: 'desc' }, { tanggal: 'desc' }]
        : [{ tanggal: 'desc' }, { createdAt: 'desc' }];
  const include = { kategori: { select: { id: true, nama: true, ikon: true } } } as const;

  let rows: TxRow[];
  let total: number;
  let masuk = 0;
  let keluar = 0;
  if (q.q) {
    // Catatan terenkripsi → pencarian setelah dibuka (maks 5.000 transaksi terbaru sesuai filter).
    const needle = q.q.toLowerCase();
    const all = await prisma.keuTransaksi.findMany({ where, orderBy, include, take: 5000 });
    const hit = all.filter((t) => (dec(t.catatan) ?? '').toLowerCase().includes(needle) || t.kategori.nama.toLowerCase().includes(needle));
    total = hit.length;
    for (const t of hit) (t.jenis === 'MASUK' ? (masuk += num(t.nominal)) : (keluar += num(t.nominal)));
    rows = hit.slice((q.page - 1) * q.limit, q.page * q.limit);
  } else {
    const [list, count, sums] = await Promise.all([
      prisma.keuTransaksi.findMany({ where, orderBy, include, skip: (q.page - 1) * q.limit, take: q.limit }),
      prisma.keuTransaksi.count({ where }),
      prisma.keuTransaksi.groupBy({ by: ['jenis'], where, _sum: { nominal: true } }),
    ]);
    rows = list;
    total = count;
    masuk = num(sums.find((s) => s.jenis === 'MASUK')?._sum.nominal);
    keluar = num(sums.find((s) => s.jenis === 'KELUAR')?._sum.nominal);
  }
  const people = await peopleMap(rows.map((r) => r.dicatatOlehId));
  res.json({
    success: true,
    data: rows.map((r) => serializeTx(r, people, jid)),
    meta: { total, page: q.page, limit: q.limit, hasMore: q.page * q.limit < total, ringkasan: { masuk, keluar, selisih: masuk - keluar } },
  });
});

async function kategoriOf(dompetId: string, kategoriId: string) {
  if (!UUID_RE.test(kategoriId)) throw BadRequest('Pilih kategori.');
  const k = await prisma.keuKategori.findFirst({ where: { id: kategoriId, dompetId } });
  if (!k) throw BadRequest('Kategori tidak ditemukan di dompet ini.');
  return k;
}

meKeuanganRouter.post('/dompet/:id/transaksi', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const input = z
    .object({ kategoriId: z.string(), nominal: nominalSchema, tanggal: z.string().regex(YMD, 'Tanggal tidak valid'), catatan: catatanSchema })
    .parse(req.body ?? {});
  const k = await kategoriOf(d.id, input.kategoriId);
  const t = await prisma.keuTransaksi.create({
    data: {
      dompetId: d.id,
      kategoriId: k.id,
      jenis: k.jenis,
      nominal: Math.round(input.nominal * 100) / 100,
      tanggal: new Date(`${input.tanggal}T00:00:00Z`),
      catatan: (encryptText(input.catatan || null) as string | null) ?? null,
      dicatatOlehId: jid,
    },
    include: { kategori: { select: { id: true, nama: true, ikon: true } } },
  });
  res.status(201).json({ success: true, data: serializeTx(t, await peopleMap([jid]), jid) });
});

meKeuanganRouter.get('/transaksi/:tid', async (req, res) => {
  const jid = me(req);
  const t = await assertTxInMyDompet(String(req.params.tid), jid);
  const full = await prisma.keuTransaksi.findUniqueOrThrow({ where: { id: t.id }, include: { kategori: { select: { id: true, nama: true, ikon: true } } } });
  res.json({ success: true, data: serializeTx(full, await peopleMap([full.dicatatOlehId]), jid) });
});

meKeuanganRouter.patch('/transaksi/:tid', async (req, res) => {
  const jid = me(req);
  const t = await assertTxInMyDompet(String(req.params.tid), jid);
  const input = z
    .object({ kategoriId: z.string().optional(), nominal: nominalSchema.optional(), tanggal: z.string().regex(YMD).optional(), catatan: catatanSchema })
    .parse(req.body ?? {});
  const data: Prisma.KeuTransaksiUncheckedUpdateInput = {};
  if (input.kategoriId) {
    const k = await kategoriOf(t.dompetId, input.kategoriId);
    data.kategoriId = k.id;
    data.jenis = k.jenis;
  }
  if (input.nominal != null) data.nominal = Math.round(input.nominal * 100) / 100;
  if (input.tanggal) data.tanggal = new Date(`${input.tanggal}T00:00:00Z`);
  if (input.catatan !== undefined) data.catatan = (encryptText(input.catatan || null) as string | null) ?? null;
  const u = await prisma.keuTransaksi.update({ where: { id: t.id }, data, include: { kategori: { select: { id: true, nama: true, ikon: true } } } });
  res.json({ success: true, data: serializeTx(u, await peopleMap([u.dicatatOlehId]), jid) });
});

meKeuanganRouter.delete('/transaksi/:tid', async (req, res) => {
  const jid = me(req);
  const t = await assertTxInMyDompet(String(req.params.tid), jid);
  await prisma.keuTransaksi.delete({ where: { id: t.id } });
  res.json({ success: true });
});

// ------------------------------------------------------------------ laporan

meKeuanganRouter.get('/dompet/:id/laporan', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const q = z
    .object({
      periode: z.enum(['BULAN', 'TAHUN']).default('BULAN'),
      bulan: z.string().regex(YM).optional(),
      tahun: z.coerce.number().int().min(2000).max(2100).optional(),
      oleh: z.string().uuid().optional(),
    })
    .parse(req.query);
  const bulan = q.bulan ?? thisYm();
  const tahun = q.tahun ?? Number(thisYm().slice(0, 4));
  // Periode utama & pembanding.
  const [from, to] = q.periode === 'BULAN' ? monthRange(bulan) : [new Date(Date.UTC(tahun, 0, 1)), new Date(Date.UTC(tahun + 1, 0, 1))];
  const [pFrom, pTo] =
    q.periode === 'BULAN' ? monthRange(addMonths(bulan, -1)) : [new Date(Date.UTC(tahun - 1, 0, 1)), new Date(Date.UTC(tahun, 0, 1))];
  // Tren: 6 bulan berakhir di bulan terpilih, atau 12 bulan tahun terpilih.
  const trenMonths = q.periode === 'BULAN' ? Array.from({ length: 6 }, (_, i) => addMonths(bulan, i - 5)) : Array.from({ length: 12 }, (_, i) => `${tahun}-${String(i + 1).padStart(2, '0')}`);
  const [tFrom] = monthRange(trenMonths[0]!);
  const [, tTo] = monthRange(trenMonths[trenMonths.length - 1]!);
  const base: Prisma.KeuTransaksiWhereInput = { dompetId: d.id, ...(q.oleh ? { dicatatOlehId: q.oleh } : {}) };

  const [kini, lalu, trenRows, kategori] = await Promise.all([
    prisma.keuTransaksi.groupBy({ by: ['kategoriId', 'jenis'], where: { ...base, tanggal: { gte: from, lt: to } }, _sum: { nominal: true }, _count: { _all: true } }),
    prisma.keuTransaksi.groupBy({ by: ['kategoriId', 'jenis'], where: { ...base, tanggal: { gte: pFrom, lt: pTo } }, _sum: { nominal: true } }),
    prisma.keuTransaksi.findMany({ where: { ...base, tanggal: { gte: tFrom, lt: tTo } }, select: { tanggal: true, jenis: true, nominal: true } }),
    prisma.keuKategori.findMany({ where: { dompetId: d.id }, select: { id: true, nama: true, ikon: true } }),
  ]);
  const km = new Map(kategori.map((k) => [k.id, k]));
  const perKategori = (jenis: 'MASUK' | 'KELUAR') =>
    kini
      .filter((r) => r.jenis === jenis)
      .map((r) => ({ kategoriId: r.kategoriId, nama: km.get(r.kategoriId)?.nama ?? '—', ikon: km.get(r.kategoriId)?.ikon ?? 'more', total: num(r._sum.nominal), jumlah: r._count._all }))
      .sort((a, b) => b.total - a.total);
  const keluar = perKategori('KELUAR');
  const masukK = perKategori('MASUK');
  const totalKeluar = keluar.reduce((s, x) => s + x.total, 0);
  const totalMasuk = masukK.reduce((s, x) => s + x.total, 0);

  const tren = trenMonths.map((ym) => ({ bulan: ym, masuk: 0, keluar: 0 }));
  const ti = new Map(tren.map((t, i) => [t.bulan, i]));
  for (const r of trenRows) {
    const i = ti.get(ymOf(r.tanggal));
    if (i == null) continue;
    if (r.jenis === 'MASUK') tren[i]!.masuk += num(r.nominal);
    else tren[i]!.keluar += num(r.nominal);
  }

  // Perubahan terbesar pengeluaran per kategori vs periode sebelumnya.
  const laluMap = new Map(lalu.filter((r) => r.jenis === 'KELUAR').map((r) => [r.kategoriId, num(r._sum.nominal)]));
  const ids = new Set([...keluar.map((k) => k.kategoriId), ...laluMap.keys()]);
  const banding = [...ids]
    .map((id) => {
      const k = keluar.find((x) => x.kategoriId === id)?.total ?? 0;
      const l = laluMap.get(id) ?? 0;
      return { kategoriId: id, nama: km.get(id)?.nama ?? '—', kini: k, lalu: l, selisih: k - l, persen: l > 0 ? Math.round(((k - l) / l) * 100) : null };
    })
    .filter((b) => b.selisih !== 0)
    .sort((a, b) => Math.abs(b.selisih) - Math.abs(a.selisih))
    .slice(0, 5);

  res.json({
    success: true,
    data: {
      mataUang: d.mataUang,
      periode: q.periode,
      bulan: q.periode === 'BULAN' ? bulan : null,
      tahun: q.periode === 'TAHUN' ? tahun : null,
      totalMasuk,
      totalKeluar,
      selisih: totalMasuk - totalKeluar,
      pengeluaranPerKategori: keluar,
      pemasukanPerKategori: masukK,
      tren,
      banding,
    },
  });
});
