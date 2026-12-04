/**
 * Privasi nominal pemberian event SUKARELA (NOMINAL_BEBAS), 2026-12.
 *
 * "Siapa memberi berapa" hanya untuk Role Access **Lihat Nominal Pemberian
 * Sukarela** (menu `event-nominal`, baca). Tanpa akses itu nominal per orang
 * dikirim `null` (Portal menampilkan "Tersembunyi") di: daftar peserta & tab
 * Pembayaran event, export Excel/PDF per event, Laporan Event, profil jemaat,
 * dan Elsa. Sejak 2026-12 juga **bukti transfer** (gambar memuat nominal) dan
 * **total pembayaran / terkumpul** event itu. Event GRATIS / NOMINAL_TETAP tidak terdampak (nominalnya sama
 * untuk semua peserta).
 */
import { hasMenuAccessFor } from '../middleware/require-menu.js';

export const GIVING_MENU = 'event-nominal';
export const GIVING_HIDDEN_NOTE = 'Nominal pemberian sukarela disembunyikan — butuh Role Access "Lihat Nominal Pemberian Sukarela".';

export const isSukarela = (tipeBayar: string | null | undefined) => tipeBayar === 'NOMINAL_BEBAS';

/**
 * Role Access verifikasi pembayaran per jenis event (2026-12):
 *   nominal tetap → "Verifikasi Pembayaran Event" (`event-payment`)
 *   sukarela      → "Verifikasi Pemberian Sukarela" (`event-payment-sukarela`)
 */
export const PAY_MENU_TETAP = 'event-payment';
export const PAY_MENU_SUKARELA = 'event-payment-sukarela';
export const payMenuFor = (tipeBayar: string | null | undefined) => (isSukarela(tipeBayar) ? PAY_MENU_SUKARELA : PAY_MENU_TETAP);

/** Boleh melihat nominal pemberian sukarela per orang? */
export function canSeeGiving(user: { jemaatId: string; isFulltimer?: boolean } | undefined): Promise<boolean> {
  return hasMenuAccessFor(user, GIVING_MENU, 'read');
}

/** Nominal disembunyikan untuk event ini? */
export async function hideGivingFor(
  user: { jemaatId: string; isFulltimer?: boolean } | undefined,
  tipeBayar: string | null | undefined,
): Promise<boolean> {
  if (!isSukarela(tipeBayar)) return false;
  return !(await canSeeGiving(user));
}

/**
 * Sembunyikan nominal + bukti transfer satu baris pembayaran (partisipasi / donasi).
 * `buktiHidden` = ada bukti tapi disembunyikan (Portal menampilkan "Bukti tersembunyi").
 */
export function maskGivingRow<T extends { nominalBayar?: unknown; buktiTransferUrl?: string | null }>(row: T): T & { buktiHidden?: boolean } {
  return { ...row, nominalBayar: null, buktiTransferUrl: null, buktiHidden: !!row.buktiTransferUrl };
}
