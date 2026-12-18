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
 *   POST   /dompet/:id/laporan/link         { periode, bulan?, tahun?, oleh?, lang } → URL PDF (print view) 10 menit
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
import { apiBase } from '../../lib/worship.js';
import { KEU_REPORT_TTL_SEC, computeLaporan, createKeuReportToken } from '../../lib/keuangan-report.js';
import {
  FREKUENSI,
  checkAnggaranAlert,
  checkTujuan,
  kategoriTabungan,
  nextOccurrence,
  statusAnggaran,
  terkumpulMap,
  terpakaiBulan,
  todayKeu,
  type Frekuensi,
} from '../../lib/keuangan-plus.js';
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
  audit(req, { action: 'UPDATE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Pengaturan dompet catatan keuangan diubah', metadata: { nama: input.nama !== undefined, mataUang: input.mataUang ?? undefined } });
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
  audit(req, { action: 'UPDATE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Undangan dompet keluarga dibatalkan' });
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
  audit(req, { action: 'UPDATE', resource: 'keuangan_dompet', resourceId: inv.dompetId, resourceLabel: 'Undangan dompet keluarga ditolak' });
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

const TX_INCLUDE = { kategori: { select: { id: true, nama: true, ikon: true } }, tujuan: { select: { id: true, nama: true } } } as const;
type TxRow = Prisma.KeuTransaksiGetPayload<{ include: typeof TX_INCLUDE }>;

function serializeTx(t: TxRow, people: Awaited<ReturnType<typeof peopleMap>>, jid: string) {
  return {
    id: t.id,
    jenis: t.jenis,
    nominal: num(t.nominal),
    tanggal: t.tanggal.toISOString().slice(0, 10),
    catatan: dec(t.catatan),
    kategori: t.kategori,
    tujuan: t.tujuan,
    otomatis: !!t.berulangId,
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
  const include = TX_INCLUDE;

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

async function tujuanOf(dompetId: string, tujuanId: string | null | undefined): Promise<string | null> {
  if (!tujuanId) return null;
  const t = await prisma.keuTujuan.findFirst({ where: { id: tujuanId, dompetId }, select: { id: true } });
  if (!t) throw BadRequest('Tujuan menabung tidak ditemukan di dompet ini.');
  return t.id;
}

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
    .object({
      kategoriId: z.string(),
      nominal: nominalSchema,
      tanggal: z.string().regex(YMD, 'Tanggal tidak valid'),
      catatan: catatanSchema,
      tujuanId: z.string().uuid().nullish(),
    })
    .parse(req.body ?? {});
  const k = await kategoriOf(d.id, input.kategoriId);
  const tujuanId = await tujuanOf(d.id, input.tujuanId);
  const t = await prisma.keuTransaksi.create({
    data: {
      dompetId: d.id,
      kategoriId: k.id,
      jenis: k.jenis,
      nominal: Math.round(input.nominal * 100) / 100,
      tanggal: new Date(`${input.tanggal}T00:00:00Z`),
      catatan: (encryptText(input.catatan || null) as string | null) ?? null,
      dicatatOlehId: jid,
      tujuanId,
    },
    include: TX_INCLUDE,
  });
  if (t.jenis === 'KELUAR') void checkAnggaranAlert(d.id, t.kategoriId, t.tanggal);
  void checkTujuan(t.tujuanId);
  res.status(201).json({ success: true, data: serializeTx(t, await peopleMap([jid]), jid) });
});

meKeuanganRouter.get('/transaksi/:tid', async (req, res) => {
  const jid = me(req);
  const t = await assertTxInMyDompet(String(req.params.tid), jid);
  const full = await prisma.keuTransaksi.findUniqueOrThrow({ where: { id: t.id }, include: TX_INCLUDE });
  res.json({ success: true, data: serializeTx(full, await peopleMap([full.dicatatOlehId]), jid) });
});

meKeuanganRouter.patch('/transaksi/:tid', async (req, res) => {
  const jid = me(req);
  const t = await assertTxInMyDompet(String(req.params.tid), jid);
  const input = z
    .object({
      kategoriId: z.string().optional(),
      nominal: nominalSchema.optional(),
      tanggal: z.string().regex(YMD).optional(),
      catatan: catatanSchema,
      tujuanId: z.string().uuid().nullish(),
    })
    .parse(req.body ?? {});
  const data: Prisma.KeuTransaksiUncheckedUpdateInput = {};
  if (input.tujuanId !== undefined) data.tujuanId = await tujuanOf(t.dompetId, input.tujuanId);
  if (input.kategoriId) {
    const k = await kategoriOf(t.dompetId, input.kategoriId);
    data.kategoriId = k.id;
    data.jenis = k.jenis;
  }
  if (input.nominal != null) data.nominal = Math.round(input.nominal * 100) / 100;
  if (input.tanggal) data.tanggal = new Date(`${input.tanggal}T00:00:00Z`);
  if (input.catatan !== undefined) data.catatan = (encryptText(input.catatan || null) as string | null) ?? null;
  const u = await prisma.keuTransaksi.update({ where: { id: t.id }, data, include: TX_INCLUDE });
  if (u.jenis === 'KELUAR') void checkAnggaranAlert(u.dompetId, u.kategoriId, u.tanggal);
  void checkTujuan(u.tujuanId);
  if (t.tujuanId && t.tujuanId !== u.tujuanId) void checkTujuan(t.tujuanId);
  res.json({ success: true, data: serializeTx(u, await peopleMap([u.dicatatOlehId]), jid) });
});

meKeuanganRouter.delete('/transaksi/:tid', async (req, res) => {
  const jid = me(req);
  const t = await assertTxInMyDompet(String(req.params.tid), jid);
  await prisma.keuTransaksi.delete({ where: { id: t.id } });
  void checkTujuan(t.tujuanId);
  res.json({ success: true });
});

// ------------------------------------------------------------------ laporan

const laporanQuery = z.object({
  periode: z.enum(['BULAN', 'TAHUN']).default('BULAN'),
  bulan: z.string().regex(YM).optional(),
  tahun: z.coerce.number().int().min(2000).max(2100).optional(),
  oleh: z.string().uuid().optional(),
});

meKeuanganRouter.get('/dompet/:id/laporan', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const q = laporanQuery.parse(req.query);
  const { data } = await computeLaporan(d, q);
  res.json({ success: true, data });
});

/** Link PDF laporan (print view) — bertanda tangan, 10 menit, hanya untuk anggota dompet. */
meKeuanganRouter.post('/dompet/:id/laporan/link', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const q = laporanQuery.extend({ lang: z.enum(['id', 'en']).default('id') }).parse(req.body ?? {});
  const token = createKeuReportToken({ d: d.id, j: jid, p: q.periode, b: q.bulan, y: q.tahun, o: q.oleh, l: q.lang });
  audit(req, { action: 'CREATE', resource: 'keuangan_dompet', resourceId: d.id, resourceLabel: 'Tautan PDF laporan catatan keuangan dibuat' });
  res.json({ success: true, data: { url: `${apiBase(req)}/public/keuangan-report/${token}`, expiresInSec: KEU_REPORT_TTL_SEC } });
});

// ------------------------------------------------------------------ anggaran (2.5.2)

meKeuanganRouter.get('/dompet/:id/anggaran', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const bulan = typeof req.query.bulan === 'string' && YM.test(req.query.bulan) ? req.query.bulan : ymOf(todayKeu());
  const [kategori, anggaran, used] = await Promise.all([
    prisma.keuKategori.findMany({ where: { dompetId: d.id, jenis: 'KELUAR' }, orderBy: [{ urutan: 'asc' }, { nama: 'asc' }], select: { id: true, nama: true, ikon: true, isHidden: true } }),
    prisma.keuAnggaran.findMany({ where: { dompetId: d.id } }),
    terpakaiBulan(d.id, bulan),
  ]);
  const am = new Map(anggaran.map((a) => [a.kategoriId, num(a.nominal)]));
  const items = kategori
    .filter((k) => !k.isHidden || am.has(k.id))
    .map((k) => {
      const ang = am.get(k.id) ?? null;
      const terpakai = used.get(k.id) ?? 0;
      const persen = ang ? Math.round((terpakai / ang) * 100) : null;
      return { kategori: { id: k.id, nama: k.nama, ikon: k.ikon }, anggaran: ang, terpakai, sisa: ang != null ? ang - terpakai : null, persen, status: persen == null ? null : statusAnggaran(persen) };
    })
    .sort((a, b) => Number(b.anggaran != null) - Number(a.anggaran != null) || (b.persen ?? -1) - (a.persen ?? -1));
  const withBudget = items.filter((i) => i.anggaran != null);
  const totalAnggaran = withBudget.reduce((s, i) => s + (i.anggaran ?? 0), 0);
  const totalTerpakai = withBudget.reduce((s, i) => s + i.terpakai, 0);
  res.json({
    success: true,
    data: {
      bulan,
      mataUang: d.mataUang,
      totalAnggaran,
      totalTerpakai,
      persen: totalAnggaran ? Math.round((totalTerpakai / totalAnggaran) * 100) : null,
      items,
    },
  });
});

meKeuanganRouter.put('/dompet/:id/anggaran/:kategoriId', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const k = await kategoriOf(d.id, String(req.params.kategoriId));
  if (k.jenis !== 'KELUAR') throw BadRequest('Anggaran hanya untuk kategori pengeluaran.');
  const { nominal } = z.object({ nominal: z.coerce.number().positive().max(1e13).nullable() }).parse(req.body ?? {});
  if (nominal == null) {
    await prisma.keuAnggaran.deleteMany({ where: { kategoriId: k.id } });
  } else {
    const val = Math.round(nominal * 100) / 100;
    await prisma.keuAnggaran.upsert({
      where: { kategoriId: k.id },
      create: { dompetId: d.id, kategoriId: k.id, nominal: val },
      // Ubah anggaran → peringatan bulan ini dihitung ulang.
      update: { nominal: val, alertBulan: null, alertLevel: 0 },
    });
    void checkAnggaranAlert(d.id, k.id, todayKeu());
  }
  res.json({ success: true });
});

// ------------------------------------------------------------------ transaksi berulang (2.5.2)

const frekSchema = z.enum(FREKUENSI);

async function serializeBerulang(rows: Prisma.KeuBerulangGetPayload<{ include: { kategori: { select: { id: true; nama: true; ikon: true; jenis: true } } } }>[]) {
  const people = await peopleMap(rows.map((r) => r.dibuatOlehId));
  return rows.map((r) => ({
    id: r.id,
    kategori: { id: r.kategori.id, nama: r.kategori.nama, ikon: r.kategori.ikon },
    jenis: r.kategori.jenis,
    nominal: num(r.nominal),
    catatan: dec(r.catatan),
    frekuensi: r.frekuensi,
    mulai: r.mulai.toISOString().slice(0, 10),
    berikutnya: r.berikutnya.toISOString().slice(0, 10),
    aktif: r.aktif,
    dibuatOleh: r.dibuatOlehId ? people.get(r.dibuatOlehId)?.namaLengkap ?? null : null,
  }));
}
const BR_INCLUDE = { kategori: { select: { id: true, nama: true, ikon: true, jenis: true } } } as const;

meKeuanganRouter.get('/dompet/:id/berulang', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const rows = await prisma.keuBerulang.findMany({ where: { dompetId: d.id }, orderBy: [{ aktif: 'desc' }, { berikutnya: 'asc' }], include: BR_INCLUDE });
  res.json({ success: true, data: await serializeBerulang(rows) });
});

meKeuanganRouter.post('/dompet/:id/berulang', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const input = z
    .object({
      kategoriId: z.string(),
      nominal: nominalSchema,
      catatan: catatanSchema,
      frekuensi: frekSchema,
      mulai: z.string().regex(YMD, 'Tanggal mulai tidak valid'),
      // true = kejadian pertama (tanggal mulai) sudah dicatat sebagai transaksi biasa.
      sudahDicatat: z.boolean().default(false),
    })
    .parse(req.body ?? {});
  if ((await prisma.keuBerulang.count({ where: { dompetId: d.id } })) >= 50) throw BadRequest('Maksimal 50 transaksi berulang per dompet.');
  const k = await kategoriOf(d.id, input.kategoriId);
  const mulai = new Date(`${input.mulai}T00:00:00Z`);
  const today = todayKeu();
  const berikutnya = nextOccurrence(mulai, input.frekuensi, today, input.sudahDicatat ? mulai : undefined);
  const r = await prisma.keuBerulang.create({
    data: {
      dompetId: d.id,
      kategoriId: k.id,
      nominal: Math.round(input.nominal * 100) / 100,
      catatan: (encryptText(input.catatan || null) as string | null) ?? null,
      frekuensi: input.frekuensi,
      mulai,
      berikutnya,
      dibuatOlehId: jid,
    },
    include: BR_INCLUDE,
  });
  res.status(201).json({ success: true, data: (await serializeBerulang([r]))[0] });
});

async function myBerulang(req: Request) {
  const jid = me(req);
  const id = String(req.params.bid);
  if (!UUID_RE.test(id)) throw NotFound('Transaksi berulang tidak ditemukan');
  const b = await prisma.keuBerulang.findUnique({ where: { id } });
  if (!b) throw NotFound('Transaksi berulang tidak ditemukan');
  await assertMember(b.dompetId, jid);
  return b;
}

meKeuanganRouter.patch('/berulang/:bid', async (req, res) => {
  const b = await myBerulang(req);
  const input = z
    .object({
      kategoriId: z.string().optional(),
      nominal: nominalSchema.optional(),
      catatan: catatanSchema,
      frekuensi: frekSchema.optional(),
      mulai: z.string().regex(YMD).optional(),
      aktif: z.boolean().optional(),
    })
    .parse(req.body ?? {});
  const data: Prisma.KeuBerulangUncheckedUpdateInput = {};
  if (input.kategoriId) data.kategoriId = (await kategoriOf(b.dompetId, input.kategoriId)).id;
  if (input.nominal != null) data.nominal = Math.round(input.nominal * 100) / 100;
  if (input.catatan !== undefined) data.catatan = (encryptText(input.catatan || null) as string | null) ?? null;
  if (input.frekuensi) data.frekuensi = input.frekuensi;
  if (input.mulai) data.mulai = new Date(`${input.mulai}T00:00:00Z`);
  if (input.aktif !== undefined) data.aktif = input.aktif;
  // Jadwal berubah / diaktifkan lagi → kejadian berikutnya dihitung dari hari ini (tidak mengejar yang terlewat).
  if (input.frekuensi || input.mulai || (input.aktif && !b.aktif)) {
    const mulai = input.mulai ? new Date(`${input.mulai}T00:00:00Z`) : b.mulai;
    const frek = (input.frekuensi ?? b.frekuensi) as Frekuensi;
    const last = await prisma.keuTransaksi.findFirst({ where: { berulangId: b.id }, orderBy: { tanggal: 'desc' }, select: { tanggal: true } });
    data.berikutnya = nextOccurrence(mulai, frek, todayKeu(), last?.tanggal);
  }
  const r = await prisma.keuBerulang.update({ where: { id: b.id }, data, include: BR_INCLUDE });
  res.json({ success: true, data: (await serializeBerulang([r]))[0] });
});

meKeuanganRouter.delete('/berulang/:bid', async (req, res) => {
  const b = await myBerulang(req);
  // Transaksi yang sudah dibuat tetap ada (berulangId → null).
  await prisma.keuBerulang.delete({ where: { id: b.id } });
  res.json({ success: true });
});

// ------------------------------------------------------------------ tujuan menabung (2.5.2)

function tujuanOut(t: { id: string; nama: string; target: Prisma.Decimal; tenggat: Date | null; ikon: string; tercapaiAt: Date | null; arsipAt: Date | null }, terkumpul: number) {
  const target = num(t.target);
  const sisa = Math.max(0, target - terkumpul);
  let perBulan: number | null = null;
  let bulanTersisa: number | null = null;
  if (t.tenggat && sisa > 0) {
    const now = todayKeu();
    const months = (t.tenggat.getUTCFullYear() - now.getUTCFullYear()) * 12 + (t.tenggat.getUTCMonth() - now.getUTCMonth()) + 1;
    bulanTersisa = Math.max(1, months);
    perBulan = Math.ceil((sisa / bulanTersisa) * 100) / 100;
  }
  return {
    id: t.id,
    nama: t.nama,
    target,
    terkumpul,
    sisa,
    persen: target > 0 ? Math.min(999, Math.round((terkumpul / target) * 100)) : 0,
    tenggat: t.tenggat ? t.tenggat.toISOString().slice(0, 10) : null,
    lewatTenggat: !!t.tenggat && t.tenggat < todayKeu() && sisa > 0,
    perBulan,
    bulanTersisa,
    ikon: t.ikon,
    tercapai: !!t.tercapaiAt,
    arsip: !!t.arsipAt,
  };
}

const tujuanInput = z.object({
  nama: z.string().trim().min(2, 'Nama tujuan minimal 2 karakter').max(60),
  target: z.coerce.number().positive('Target harus lebih dari 0').max(1e13),
  tenggat: z.string().regex(YMD).nullish(),
  ikon: ikonSchema.default('piggy-bank'),
});

meKeuanganRouter.get('/dompet/:id/tujuan', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const rows = await prisma.keuTujuan.findMany({ where: { dompetId: d.id }, orderBy: [{ arsipAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }] });
  const sums = await terkumpulMap(rows.map((r) => r.id));
  res.json({ success: true, data: rows.map((r) => tujuanOut(r, sums.get(r.id) ?? 0)) });
});

meKeuanganRouter.post('/dompet/:id/tujuan', async (req, res) => {
  const jid = me(req);
  const d = await assertMember(String(req.params.id), jid);
  const input = tujuanInput.parse(req.body ?? {});
  if ((await prisma.keuTujuan.count({ where: { dompetId: d.id, arsipAt: null } })) >= 30) throw BadRequest('Maksimal 30 tujuan aktif per dompet.');
  const t = await prisma.keuTujuan.create({
    data: {
      dompetId: d.id,
      nama: input.nama,
      target: Math.round(input.target * 100) / 100,
      tenggat: input.tenggat ? new Date(`${input.tenggat}T00:00:00Z`) : null,
      ikon: input.ikon,
      dibuatOlehId: jid,
    },
  });
  res.status(201).json({ success: true, data: tujuanOut(t, 0) });
});

async function myTujuan(req: Request) {
  const jid = me(req);
  const id = String(req.params.tid);
  if (!UUID_RE.test(id)) throw NotFound('Tujuan tidak ditemukan');
  const t = await prisma.keuTujuan.findUnique({ where: { id } });
  if (!t) throw NotFound('Tujuan tidak ditemukan');
  const d = await assertMember(t.dompetId, jid);
  return { jid, t, d };
}

meKeuanganRouter.get('/tujuan/:tid', async (req, res) => {
  const { jid, t, d } = await myTujuan(req);
  const [sums, tx] = await Promise.all([
    terkumpulMap([t.id]),
    prisma.keuTransaksi.findMany({ where: { tujuanId: t.id }, orderBy: [{ tanggal: 'desc' }, { createdAt: 'desc' }], take: 200, include: TX_INCLUDE }),
  ]);
  const people = await peopleMap(tx.map((x) => x.dicatatOlehId));
  res.json({
    success: true,
    data: { ...tujuanOut(t, sums.get(t.id) ?? 0), mataUang: d.mataUang, dompet: { id: d.id, nama: d.nama, jenis: d.jenis }, riwayat: tx.map((x) => serializeTx(x, people, jid)) },
  });
});

meKeuanganRouter.patch('/tujuan/:tid', async (req, res) => {
  const { t } = await myTujuan(req);
  const input = tujuanInput.partial().extend({ arsip: z.boolean().optional() }).parse(req.body ?? {});
  const u = await prisma.keuTujuan.update({
    where: { id: t.id },
    data: {
      ...(input.nama ? { nama: input.nama } : {}),
      ...(input.target != null ? { target: Math.round(input.target * 100) / 100 } : {}),
      ...(input.tenggat !== undefined ? { tenggat: input.tenggat ? new Date(`${input.tenggat}T00:00:00Z`) : null } : {}),
      ...(input.ikon ? { ikon: input.ikon } : {}),
      ...(input.arsip !== undefined ? { arsipAt: input.arsip ? new Date() : null } : {}),
    },
  });
  if (input.target != null) await checkTujuan(u.id);
  const fresh = await prisma.keuTujuan.findUniqueOrThrow({ where: { id: u.id } });
  res.json({ success: true, data: tujuanOut(fresh, (await terkumpulMap([u.id])).get(u.id) ?? 0) });
});

meKeuanganRouter.delete('/tujuan/:tid', async (req, res) => {
  const { t } = await myTujuan(req);
  // Transaksi tertaut tetap ada (tujuanId → null).
  await prisma.keuTujuan.delete({ where: { id: t.id } });
  res.json({ success: true });
});

/** Setor ke / ambil dari tujuan → transaksi kategori Tabungan / Tarik Tabungan yang tertaut. */
meKeuanganRouter.post('/tujuan/:tid/setoran', async (req, res) => {
  const { jid, t } = await myTujuan(req);
  const input = z
    .object({ arah: z.enum(['SETOR', 'AMBIL']), nominal: nominalSchema, tanggal: z.string().regex(YMD, 'Tanggal tidak valid'), catatan: catatanSchema })
    .parse(req.body ?? {});
  const k = await kategoriTabungan(t.dompetId, input.arah === 'SETOR' ? 'KELUAR' : 'MASUK');
  const tx = await prisma.keuTransaksi.create({
    data: {
      dompetId: t.dompetId,
      kategoriId: k.id,
      jenis: k.jenis,
      nominal: Math.round(input.nominal * 100) / 100,
      tanggal: new Date(`${input.tanggal}T00:00:00Z`),
      catatan: (encryptText(input.catatan || null) as string | null) ?? null,
      dicatatOlehId: jid,
      tujuanId: t.id,
    },
    include: TX_INCLUDE,
  });
  await checkTujuan(t.id);
  res.status(201).json({ success: true, data: serializeTx(tx, await peopleMap([jid]), jid) });
});
