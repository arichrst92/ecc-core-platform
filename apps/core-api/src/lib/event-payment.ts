/**
 * Aturan pembayaran event — satu sumber untuk tiket, self check-in, check-in
 * petugas, dan pembatalan otomatis.
 *
 *   GRATIS         → tidak perlu bayar.
 *   NOMINAL_TETAP  → wajib lunas sebelum check-in.
 *   NOMINAL_BEBAS  → sukarela: wajib lunas HANYA bila ada nominal minimum (> 0);
 *                    tanpa minimum, peserta boleh hadir walau belum memberi.
 */
type Ev = { tipeBayar: string; nominal?: unknown };
type Part = { status: string; donations?: { status: string }[]; checkinMethod?: string | null; nominalBayar?: unknown };

export function requiresPayment(e: Ev): boolean {
  if (e.tipeBayar === 'GRATIS') return false;
  if (e.tipeBayar === 'NOMINAL_TETAP') return true;
  return Number(e.nominal ?? 0) > 0;
}

/** PELAYANAN (2026-12) = pelayan yang dicatat hadir otomatis & tidak membayar sendiri. */
export type PaymentStatus = 'GRATIS' | 'LUNAS' | 'MENUNGGU' | 'BELUM_BAYAR' | 'PELAYANAN';

/** Status pembayaran tiket (tampilan & aturan batal). */
export function paymentStatusOf(e: Ev, p: Part): PaymentStatus {
  if (e.tipeBayar === 'GRATIS') return 'GRATIS';
  // Pelayan yang dicatat hadir otomatis (2026-12): yang benar-benar membayar tetap
  // "Lunas" / "Menunggu verifikasi"; selain itu "Pelayanan" (bukan "Lunas").
  // Hanya bila data pembayaran ikut dipilih (donations terisi).
  if (p.status === 'HADIR' && p.checkinMethod === 'PELAYAN' && p.donations !== undefined) {
    if (p.donations.some((d) => d.status === 'BAYAR') || Number(p.nominalBayar ?? 0) > 0) return 'LUNAS';
    if (p.donations.some((d) => d.status === 'MENUNGGU_VERIFIKASI')) return 'MENUNGGU';
    return 'PELAYANAN';
  }
  if (p.status === 'BAYAR' || p.status === 'HADIR') return 'LUNAS';
  // Bukti di partisipasi (alur app/web) ATAU di baris pembayaran (alur lama).
  if (p.status === 'MENUNGGU_VERIFIKASI' || p.donations?.some((d) => d.status === 'MENUNGGU_VERIFIKASI')) return 'MENUNGGU';
  // Sukarela tanpa minimum & belum memberi → diperlakukan seperti gratis (bukan "belum bayar").
  if (!requiresPayment(e)) return 'GRATIS';
  return 'BELUM_BAYAR';
}

/** Boleh check-in (self / petugas tanpa force)? */
export function paymentOkForCheckin(e: Ev, status: string): boolean {
  return !requiresPayment(e) || status === 'BAYAR' || status === 'HADIR';
}

/**
 * Boleh dibatalkan sendiri oleh jemaat (tiket / detail event): belum hadir,
 * belum ada uang (gratis / belum bayar — yang lunas atau menunggu verifikasi
 * dibatalkan lewat admin), dan event belum dimulai. null = boleh; selain itu pesan.
 */
export function selfCancelBlockedReason(
  status: string,
  payment: PaymentStatus,
  startsAt: Date,
  now: Date = new Date(),
  nama?: string,
): string | null {
  if (status === 'HADIR') return `${nama ?? 'Peserta'} sudah hadir — tidak bisa dibatalkan. Hubungi admin event bila keliru.`;
  if (payment === 'LUNAS' || payment === 'MENUNGGU' || status === 'BAYAR') {
    return 'Pendaftaran yang sudah dibayar / menunggu verifikasi pembayaran dibatalkan lewat admin event (untuk pengembalian dana).';
  }
  if (now >= startsAt) return 'Pendaftaran tidak bisa dibatalkan karena event sudah dimulai.';
  return null;
}
