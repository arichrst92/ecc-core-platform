/**
 * Catatan Keuangan (2.5.2) — anggaran per kategori, transaksi berulang, tujuan menabung.
 * Notifikasi hanya ke anggota AKTIF dompet; isinya kategori / nama tujuan & persen
 * (tanpa nominal) supaya aman tampil di layar kunci.
 */
import { prisma, type Prisma } from '@ecc/database';
import { createNotification } from './notification.js';
import { DEFAULT_TZ, todayInTz } from './tz.js';
import { logger } from './logger.js';
import { monthRange, ymOf } from './keuangan.js';

export const FREKUENSI = ['MINGGUAN', 'BULANAN', 'TAHUNAN'] as const;
export type Frekuensi = (typeof FREKUENSI)[number];
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
export const todayKeu = () => todayInTz(DEFAULT_TZ);

async function notifyMembers(dompetId: string, title: string, body: string, metadata: Record<string, unknown>) {
  const members = await prisma.keuAnggota.findMany({ where: { dompetId, status: 'AKTIF' }, select: { jemaatId: true } });
  for (const m of members) {
    void createNotification({ jemaatId: m.jemaatId, type: 'KEUANGAN_INFO', title, body, actionUrl: '/keuangan', metadata: { dompetId, ...metadata } });
  }
}

// ------------------------------------------------------------------ anggaran

/** Terpakai per kategori (KELUAR) di bulan `ym`. */
export async function terpakaiBulan(dompetId: string, ym: string): Promise<Map<string, number>> {
  const [from, to] = monthRange(ym);
  const rows = await prisma.keuTransaksi.groupBy({
    by: ['kategoriId'],
    where: { dompetId, jenis: 'KELUAR', tanggal: { gte: from, lt: to } },
    _sum: { nominal: true },
  });
  return new Map(rows.map((r) => [r.kategoriId, num(r._sum.nominal)]));
}

export const statusAnggaran = (persen: number) => (persen >= 100 ? 'LEWAT' : persen >= 80 ? 'HAMPIR' : 'AMAN');

/** Setelah transaksi pengeluaran dicatat / diubah: kirim peringatan 80% / 100% (sekali per bulan per tingkat). */
export async function checkAnggaranAlert(dompetId: string, kategoriId: string, tanggal: Date) {
  try {
    const ym = ymOf(tanggal);
    if (ym !== ymOf(todayKeu())) return; // hanya bulan berjalan
    const a = await prisma.keuAnggaran.findUnique({
      where: { kategoriId },
      include: { kategori: { select: { nama: true } }, dompet: { select: { nama: true } } },
    });
    if (!a || num(a.nominal) <= 0) return;
    const used = (await terpakaiBulan(dompetId, ym)).get(kategoriId) ?? 0;
    const persen = Math.round((used / num(a.nominal)) * 100);
    const level = persen >= 100 ? 100 : persen >= 80 ? 80 : 0;
    const prev = a.alertBulan === ym ? a.alertLevel : 0;
    if (!level || level <= prev) return;
    await prisma.keuAnggaran.update({ where: { id: a.id }, data: { alertBulan: ym, alertLevel: level } });
    await notifyMembers(
      dompetId,
      level >= 100 ? `Anggaran ${a.kategori.nama} terlampaui` : `Anggaran ${a.kategori.nama} hampir habis`,
      `Pengeluaran ${a.kategori.nama} di "${a.dompet.nama}" sudah ${persen}% dari anggaran bulan ini.`,
      { kind: 'anggaran', kategoriId, persen },
    );
  } catch (err) {
    logger.warn({ err }, '[keuangan] cek anggaran gagal');
  }
}

// ------------------------------------------------------------------ tujuan

export async function terkumpulMap(tujuanIds: string[]): Promise<Map<string, number>> {
  if (!tujuanIds.length) return new Map();
  const rows = await prisma.keuTransaksi.groupBy({ by: ['tujuanId', 'jenis'], where: { tujuanId: { in: tujuanIds } }, _sum: { nominal: true } });
  const m = new Map<string, number>();
  for (const r of rows) {
    if (!r.tujuanId) continue;
    m.set(r.tujuanId, (m.get(r.tujuanId) ?? 0) + (r.jenis === 'KELUAR' ? 1 : -1) * num(r._sum.nominal));
  }
  return m;
}

/** Tandai tercapai (dan beri tahu anggota) atau batalkan tanda bila turun lagi. */
export async function checkTujuan(tujuanId: string | null | undefined) {
  if (!tujuanId) return;
  try {
    const t = await prisma.keuTujuan.findUnique({ where: { id: tujuanId }, include: { dompet: { select: { nama: true } } } });
    if (!t) return;
    const sum = (await terkumpulMap([t.id])).get(t.id) ?? 0;
    const reached = sum >= num(t.target) && num(t.target) > 0;
    if (reached && !t.tercapaiAt) {
      await prisma.keuTujuan.update({ where: { id: t.id }, data: { tercapaiAt: new Date() } });
      await notifyMembers(t.dompetId, `Tujuan "${t.nama}" tercapai`, `Puji Tuhan! Tujuan menabung "${t.nama}" di "${t.dompet.nama}" sudah tercapai.`, {
        kind: 'tujuan',
        tujuanId: t.id,
      });
    } else if (!reached && t.tercapaiAt) {
      await prisma.keuTujuan.update({ where: { id: t.id }, data: { tercapaiAt: null } });
    }
  } catch (err) {
    logger.warn({ err }, '[keuangan] cek tujuan gagal');
  }
}

/** Kategori Tabungan / Tarik Tabungan (dibuat bila belum ada di dompet lama). */
export async function kategoriTabungan(dompetId: string, jenis: 'KELUAR' | 'MASUK') {
  const nama = jenis === 'KELUAR' ? 'Tabungan' : 'Tarik Tabungan';
  return prisma.keuKategori.upsert({
    where: { dompetId_jenis_nama: { dompetId, jenis, nama } },
    create: { dompetId, jenis, nama, ikon: 'piggy-bank', bawaan: true, urutan: 20 },
    update: {},
  });
}

// ------------------------------------------------------------------ berulang

const DAY = 86_400_000;
const daysIn = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

/** Kejadian ke-n dari tanggal acuan `mulai` (n = 0 → mulai). Bulanan/tahunan memakai hari acuan (dipotong ke akhir bulan). */
export function occurrence(mulai: Date, frek: Frekuensi, n: number): Date {
  if (frek === 'MINGGUAN') return new Date(mulai.getTime() + n * 7 * DAY);
  const day = mulai.getUTCDate();
  const months = frek === 'BULANAN' ? n : n * 12;
  const y = mulai.getUTCFullYear() + Math.floor((mulai.getUTCMonth() + months) / 12);
  const m0 = (mulai.getUTCMonth() + months) % 12;
  return new Date(Date.UTC(y, m0, Math.min(day, daysIn(y, m0))));
}

/** Kejadian pertama ≥ `min` (dan > `after` bila diisi). */
export function nextOccurrence(mulai: Date, frek: Frekuensi, min: Date, after?: Date): Date {
  for (let n = 0; n < 5000; n++) {
    const d = occurrence(mulai, frek, n);
    if (d >= min && (!after || d > after)) return d;
  }
  return occurrence(mulai, frek, 5000);
}

/** Job: buat transaksi berulang yang jatuh tempo (≤ hari ini). Maks 24 kejadian per jadwal per putaran. */
export async function runBerulangJob(): Promise<{ dibuat: number }> {
  const today = todayKeu();
  const due = await prisma.keuBerulang.findMany({
    where: { aktif: true, berikutnya: { lte: today } },
    take: 500,
    include: { kategori: { select: { jenis: true } } },
  });
  let dibuat = 0;
  for (const b of due) {
    let next = b.berikutnya;
    let n = 0;
    const touched = new Set<string>();
    while (next <= today && n < 24) {
      await prisma.keuTransaksi.create({
        data: {
          dompetId: b.dompetId,
          kategoriId: b.kategoriId,
          jenis: b.kategori.jenis,
          nominal: b.nominal,
          tanggal: next,
          catatan: b.catatan,
          dicatatOlehId: b.dibuatOlehId,
          berulangId: b.id,
        },
      });
      dibuat++;
      n++;
      if (b.kategori.jenis === 'KELUAR') touched.add(ymOf(next));
      next = nextOccurrence(b.mulai, b.frekuensi as Frekuensi, next, next);
    }
    await prisma.keuBerulang.update({ where: { id: b.id }, data: { berikutnya: next, terakhirAt: new Date() } });
    if (touched.size) await checkAnggaranAlert(b.dompetId, b.kategoriId, today);
  }
  return { dibuat };
}
