/**
 * Catatan Keuangan (Els App 2.5.2) — helper.
 *
 * Data PRIBADI jemaat: hanya anggota AKTIF dompet yang boleh membaca / menulis.
 * Tidak ada akses Portal / admin / Fulltimer / Elsa. Catatan transaksi
 * dienkripsi (crypto-at-rest, DATA_ENCRYPTION_KEY).
 */
import { prisma, type Prisma } from '@ecc/database';
import { Forbidden, NotFound } from './errors.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const JENIS_DOMPET = ['PRIBADI', 'KELUARGA'] as const;
export const JENIS_TX = ['MASUK', 'KELUAR'] as const;

/** Ikon yang boleh dipakai kategori (app memetakan ke ikon lucide). */
export const KEU_IKON = [
  'utensils', 'car', 'home', 'book', 'heart-pulse', 'hand-heart', 'credit-card', 'shopping-bag', 'film',
  'briefcase', 'store', 'sparkles', 'gift', 'more', 'users', 'plane', 'phone', 'shirt', 'baby', 'paw',
  'coffee', 'fuel', 'wifi', 'piggy-bank', 'tag', 'wrench', 'graduation', 'church',
] as const;

export const KATEGORI_BAWAAN: { jenis: 'MASUK' | 'KELUAR'; nama: string; ikon: string }[] = [
  { jenis: 'MASUK', nama: 'Gaji', ikon: 'briefcase' },
  { jenis: 'MASUK', nama: 'Usaha', ikon: 'store' },
  { jenis: 'MASUK', nama: 'Bonus', ikon: 'sparkles' },
  { jenis: 'MASUK', nama: 'Hadiah', ikon: 'gift' },
  { jenis: 'MASUK', nama: 'Tarik Tabungan', ikon: 'piggy-bank' },
  { jenis: 'MASUK', nama: 'Lainnya', ikon: 'more' },
  { jenis: 'KELUAR', nama: 'Makan', ikon: 'utensils' },
  { jenis: 'KELUAR', nama: 'Transportasi', ikon: 'car' },
  { jenis: 'KELUAR', nama: 'Rumah & Listrik', ikon: 'home' },
  { jenis: 'KELUAR', nama: 'Pendidikan', ikon: 'book' },
  { jenis: 'KELUAR', nama: 'Kesehatan', ikon: 'heart-pulse' },
  { jenis: 'KELUAR', nama: 'Persembahan/Perpuluhan', ikon: 'hand-heart' },
  { jenis: 'KELUAR', nama: 'Cicilan', ikon: 'credit-card' },
  { jenis: 'KELUAR', nama: 'Belanja', ikon: 'shopping-bag' },
  { jenis: 'KELUAR', nama: 'Hiburan', ikon: 'film' },
  { jenis: 'KELUAR', nama: 'Tabungan', ikon: 'piggy-bank' },
  { jenis: 'KELUAR', nama: 'Lainnya', ikon: 'more' },
];

export function kategoriBawaanData(dompetId: string): Prisma.KeuKategoriCreateManyInput[] {
  return KATEGORI_BAWAAN.map((k, i) => ({ dompetId, nama: k.nama, jenis: k.jenis, ikon: k.ikon, bawaan: true, urutan: i }));
}

/** Pastikan saya anggota AKTIF dompet; kembalikan dompet. */
export async function assertMember(dompetId: string, jemaatId: string) {
  if (!UUID_RE.test(dompetId)) throw NotFound('Dompet tidak ditemukan');
  const d = await prisma.keuDompet.findFirst({
    where: { id: dompetId, anggota: { some: { jemaatId, status: 'AKTIF' } } },
  });
  if (!d) throw NotFound('Dompet tidak ditemukan');
  return d;
}

export async function assertTxInMyDompet(txId: string, jemaatId: string) {
  if (!UUID_RE.test(txId)) throw NotFound('Transaksi tidak ditemukan');
  const t = await prisma.keuTransaksi.findUnique({ where: { id: txId } });
  if (!t) throw NotFound('Transaksi tidak ditemukan');
  await assertMember(t.dompetId, jemaatId);
  return t;
}

export async function assertKategoriInMyDompet(kid: string, jemaatId: string) {
  if (!UUID_RE.test(kid)) throw NotFound('Kategori tidak ditemukan');
  const k = await prisma.keuKategori.findUnique({ where: { id: kid } });
  if (!k) throw NotFound('Kategori tidak ditemukan');
  await assertMember(k.dompetId, jemaatId);
  return k;
}

export const notMember = () => Forbidden('Anda bukan anggota dompet ini.');

/** "YYYY-MM" → [awal bulan, awal bulan berikutnya) UTC (kolom @db.Date). */
export function monthRange(ym: string): [Date, Date] {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return [new Date(Date.UTC(y, m - 1, 1)), new Date(Date.UTC(y, m, 1))];
}
export const ymOf = (d: Date) => d.toISOString().slice(0, 7);
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return ymOf(d);
}

/**
 * Hapus data keuangan milik jemaat saat data pribadinya dibersihkan:
 * keanggotaan dilepas; dompet yang tidak punya anggota AKTIF lain ikut dihapus
 * (dompet keluarga dengan anggota lain tetap — transaksinya tetap ada).
 */
export async function purgeKeuanganOf(tx: Prisma.TransactionClient, jemaatId: string) {
  const mine = await tx.keuAnggota.findMany({ where: { jemaatId }, select: { dompetId: true } });
  await tx.keuAnggota.deleteMany({ where: { jemaatId } });
  for (const { dompetId } of mine) {
    const left = await tx.keuAnggota.count({ where: { dompetId, status: 'AKTIF' } });
    if (!left) await tx.keuDompet.delete({ where: { id: dompetId } }).catch(() => undefined);
  }
  await tx.keuTransaksi.updateMany({ where: { dicatatOlehId: jemaatId }, data: { dicatatOlehId: null } });
}
