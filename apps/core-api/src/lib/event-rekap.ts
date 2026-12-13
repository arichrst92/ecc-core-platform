/**
 * Rekap pendaftar event & ibadah (2026-12) — satu rumus untuk detail event Portal,
 * Kehadiran ibadah, export PDF & Excel, supaya angka tidak berbeda-beda.
 * Ibadah: RESERVE = terdaftar belum hadir, JOIN = hadir, CANCEL = batal; kuota = kursi.
 *
 *   Total pendaftar = semua yang tidak batal (termasuk yang sudah hadir & walk-in)
 *                     + yang dibatalkan otomatis karena tidak hadir (Auto Ketidakhadiran).
 *                     (Sama dengan angka "N/kuota" di app.) Batal Mandiri &
 *                     Dibatalkan Admin TIDAK dihitung.
 *   Hadir           = sudah check-in (pendaftar + walk-in).
 *   Kehadiran       = hadir ÷ kuota (event tanpa kuota: ÷ total pendaftar).
 *
 * Contoh: 600 daftar, kuota 600 → 550 hadir, 30 tidak datang (dibatalkan otomatis),
 * 20 batal mandiri; + 40 walk-in → total pendaftar 620/600, hadir 590/600 (98%).
 */
import { isWalkIn } from './event-impact.js';

export type BatalJenis = 'NO_SHOW' | 'MANDIRI' | 'ADMIN' | 'FORM_AUTO' | 'LAINNYA';

export const BATAL_LABEL: Record<BatalJenis, string> = {
  NO_SHOW: 'Auto Ketidakhadiran',
  MANDIRI: 'Batal Mandiri',
  ADMIN: 'Dibatalkan Admin',
  FORM_AUTO: 'Otomatis (formulir tidak diisi)',
  LAINNYA: 'Batal lainnya (data lama)',
};

export const BATAL_KETERANGAN: Record<BatalJenis, string> = {
  NO_SHOW: 'Sudah daftar tetapi tidak datang sampai check-in ditutup — dibatalkan otomatis oleh sistem. Tetap dihitung sebagai pendaftar.',
  MANDIRI: 'Dibatalkan sendiri oleh jemaat / keluarganya dari app sebelum acara (termasuk membatalkan self check-in). Tidak dihitung sebagai pendaftar.',
  ADMIN: 'Dibatalkan oleh admin di Portal (termasuk formulir ditolak / ibadah ditiadakan). Tidak dihitung sebagai pendaftar.',
  FORM_AUTO: 'Dibatalkan otomatis karena formulir wajib tidak diisi sampai batas waktu. Tidak dihitung sebagai pendaftar.',
  LAINNYA: 'Pembatalan lama yang sumbernya tidak tercatat. Tidak dihitung sebagai pendaftar.',
};

export function batalJenis(cancelReason: string | null | undefined): BatalJenis {
  switch (cancelReason) {
    case 'NO_SHOW':
      return 'NO_SHOW';
    case 'SELF':
      return 'MANDIRI';
    case 'ADMIN':
    case 'FORM_ADMIN':
    case 'TIADA': // ibadah ditiadakan admin
      return 'ADMIN';
    case 'FORM_AUTO':
      return 'FORM_AUTO';
    default:
      return 'LAINNYA';
  }
}

export interface RekapRow {
  status: string;
  cancelReason?: string | null;
  checkinMethod?: string | null;
  registeredAt?: Date | string | null;
  attendedAt?: Date | string | null;
}

export interface RekapPendaftar {
  /** Total pendaftar (tidak batal + Auto Ketidakhadiran). */
  totalPendaftar: number;
  /** Masih terdaftar & belum hadir (belum bayar / menunggu / lunas). */
  belumHadir: number;
  hadir: number;
  hadirDaftar: number;
  hadirWalkIn: number;
  batal: Record<BatalJenis, number>;
  batalTotal: number;
  /** Batal yang tidak dihitung sebagai pendaftar (semua selain Auto Ketidakhadiran). */
  batalTidakDihitung: number;
  kuota: number | null;
  /** Pembanding kehadiran: kuota, atau total pendaftar bila tanpa kuota. */
  kehadiranDari: number;
  kehadiranDariLabel: 'kuota' | 'pendaftar';
  persenHadir: number | null;
}

const d = (v: Date | string | null | undefined) => (v ? (v instanceof Date ? v : new Date(v)) : null);

export function rekapPendaftar(rows: RekapRow[], kuota: number | null | undefined): RekapPendaftar {
  const batal: Record<BatalJenis, number> = { NO_SHOW: 0, MANDIRI: 0, ADMIN: 0, FORM_AUTO: 0, LAINNYA: 0 };
  let hadirDaftar = 0;
  let hadirWalkIn = 0;
  let belumHadir = 0;
  for (const r of rows) {
    if (r.status === 'BATAL') {
      batal[batalJenis(r.cancelReason)]++;
    } else if (r.status === 'HADIR') {
      const walk = isWalkIn({ checkinMethod: r.checkinMethod ?? null, registeredAt: d(r.registeredAt), attendedAt: d(r.attendedAt) });
      if (walk) hadirWalkIn++;
      else hadirDaftar++;
    } else {
      belumHadir++;
    }
  }
  return rekapDariHitungan({ hadirDaftar, hadirWalkIn, belumHadir, batal }, kuota);
}

/** Rekap dari jumlah yang sudah dihitung (mis. groupBy di database). */
export function rekapDariHitungan(
  c: { hadirDaftar: number; hadirWalkIn: number; belumHadir: number; batal: Record<BatalJenis, number> },
  kuota: number | null | undefined,
): RekapPendaftar {
  const { hadirDaftar, hadirWalkIn, belumHadir, batal } = c;
  const hadir = hadirDaftar + hadirWalkIn;
  const totalPendaftar = hadir + belumHadir + batal.NO_SHOW;
  const batalTotal = Object.values(batal).reduce((a, b) => a + b, 0);
  const q = kuota && kuota > 0 ? kuota : null;
  const kehadiranDari = q ?? totalPendaftar;
  return {
    totalPendaftar,
    belumHadir,
    hadir,
    hadirDaftar,
    hadirWalkIn,
    batal,
    batalTotal,
    batalTidakDihitung: batalTotal - batal.NO_SHOW,
    kuota: q,
    kehadiranDari,
    kehadiranDariLabel: q ? 'kuota' : 'pendaftar',
    persenHadir: kehadiranDari > 0 ? Math.round((hadir / kehadiranDari) * 100) : null,
  };
}

/** Kalimat cara hitung untuk orang awam (PDF & Excel). */
export function rekapCaraHitung(r: RekapPendaftar, butuhKehadiran: boolean, kuotaLabel = 'kuota'): string {
  const nf = (n: number) => n.toLocaleString('id-ID');
  const isi = butuhKehadiran
    ? `${nf(r.hadir)} hadir (${nf(r.hadirDaftar)} pendaftar + ${nf(r.hadirWalkIn)} walk-in) + ${nf(r.belumHadir)} belum hadir`
    : `${nf(r.hadir + r.belumHadir)} terdaftar`;
  return (
    `Total pendaftar ${nf(r.totalPendaftar)} = ${isi} + ${nf(r.batal.NO_SHOW)} tidak datang (Auto Ketidakhadiran). ` +
    `Batal Mandiri (${nf(r.batal.MANDIRI)}) & Dibatalkan Admin (${nf(r.batal.ADMIN)})${r.batal.FORM_AUTO || r.batal.LAINNYA ? ` serta batal lainnya (${nf(r.batal.FORM_AUTO + r.batal.LAINNYA)})` : ''} tidak dihitung.` +
    (butuhKehadiran ? ` Kehadiran ${nf(r.hadir)} dibanding ${r.kuota ? `${kuotaLabel} ${nf(r.kuota)}` : `total pendaftar ${nf(r.totalPendaftar)}`}${r.persenHadir != null ? ` (${r.persenHadir}%)` : ''}.` : '')
  );
}

/** Rincian batal ringkas: "Auto Ketidakhadiran 30 · Batal Mandiri 20 · Dibatalkan Admin 0". */
export function rekapBatalText(r: RekapPendaftar): string {
  return (['NO_SHOW', 'MANDIRI', 'ADMIN', 'FORM_AUTO', 'LAINNYA'] as const)
    .filter((k) => k === 'NO_SHOW' || k === 'MANDIRI' || k === 'ADMIN' || r.batal[k] > 0)
    .map((k) => `${BATAL_LABEL[k]} ${r.batal[k].toLocaleString('id-ID')}`)
    .join(' · ');
}
