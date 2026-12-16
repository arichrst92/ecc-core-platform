import { z } from 'zod';
import { uuidSchema, emptyToUndefined, emptyToNull } from './common.js';
import { checkinWindowFields } from './checkin-window.js';

/** Radius self check-in (meter). '' / null = boleh di mana saja; undefined = tidak diubah. */
const selfCheckinRadiusSchema = z
  .preprocess(
    (v) => (v === '' ? null : v),
    z.union([z.null(), z.coerce.number().int().min(10, 'Radius minimal 10 m').max(50000, 'Radius maksimal 50 km')]),
  )
  .optional();

/**
 * Jumlah seat — hanya untuk pendataan % okupansi, TIDAK membatasi check-in.
 * '' / null / NaN = tidak diisi; undefined = tidak diubah.
 */
const kapasitasSeatSchema = z
  .preprocess(
    (v) => (v === '' || (typeof v === 'number' && Number.isNaN(v)) ? null : v),
    z.union([z.null(), z.coerce.number().int().min(1, 'Seat minimal 1').max(1_000_000)]),
  )
  .optional();

/**
 * Batas deskripsi ibadah (2026-12): di Els App deskripsi > ±6 baris dilipat dengan
 * "Selengkapnya" — di Android lipatan itu kadang membuat teks menembus tombol.
 * Deskripsi dibatasi supaya selalu tampil utuh tanpa dilipat (HP sempit ±34
 * karakter per baris, teks 14 px).
 */
export const IBADAH_DESKRIPSI = { maxChars: 200, maxLines: 6, charsPerLine: 34 } as const;

/** Perkiraan jumlah baris deskripsi di HP sempit (Enter = baris baru, baris panjang membungkus). */
export function deskripsiBarisHp(text: string, charsPerLine: number = IBADAH_DESKRIPSI.charsPerLine): number {
  return text
    .trim()
    .split(/\r?\n/)
    .reduce((n, line) => n + Math.max(1, Math.ceil(line.trim().length / charsPerLine)), 0);
}

const ibadahDeskripsiSchema = z
  .string()
  .trim()
  .max(IBADAH_DESKRIPSI.maxChars, `Deskripsi maksimal ${IBADAH_DESKRIPSI.maxChars} karakter supaya tampil utuh di Els App.`)
  .refine(
    (v) => !v || deskripsiBarisHp(v) <= IBADAH_DESKRIPSI.maxLines,
    `Deskripsi maksimal ±${IBADAH_DESKRIPSI.maxLines} baris di HP — kurangi baris baru (Enter) atau persingkat.`,
  );

export const tipeJadwalSchema = z.enum(['WEEKLY', 'BIWEEKLY', 'MONTHLY', 'ONCE']);
export const hariMingguSchema = z.enum(['MINGGU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU']);

/** Jadwal Bulanan: minggu ke-1..4 dalam bulan (dipakai bersama `hari`). */
const mingguKeSchema = z.preprocess(
  (v) => (v === '' || v === undefined || (typeof v === 'number' && Number.isNaN(v)) ? undefined : v),
  z.union([z.null(), z.coerce.number().int().min(1, 'Minggu ke 1–4').max(4, 'Minggu ke 1–4')]).optional(),
);

// ===== Kategori Ibadah =====
export const createKategoriIbadahSchema = z.object({
  nama: z.string().trim().min(2).max(100),
  deskripsi: emptyToUndefined(z.string().trim()),
});
export type CreateKategoriIbadahInput = z.infer<typeof createKategoriIbadahSchema>;

export const updateKategoriIbadahSchema = z.object({
  nama: z.string().trim().min(2).max(100).optional(),
  deskripsi: emptyToUndefined(z.string().trim()),
  isActive: z.boolean().optional(),
});
export type UpdateKategoriIbadahInput = z.infer<typeof updateKategoriIbadahSchema>;

// ===== Ibadah =====
const jamRegex = /^([01]\d|2[0-3]):[0-5]\d$/;     // HH:mm

/** Point CKids otomatis saat anak check-in (ibadah anak, 2026-12). '' / null / 0 = tanpa point otomatis. */
const kidsPointFields = {
  kidsPoint: z
    .preprocess(
      (v) => (v === '' || (typeof v === 'number' && Number.isNaN(v)) ? null : v),
      z.union([z.null(), z.coerce.number().int().min(0, 'Point minimal 0').max(1000, 'Point maksimal 1000')]),
    )
    .optional(),
  kidsPointScan: z.boolean().optional(),
  kidsPointSelf: z.boolean().optional(),
  kidsPointPortal: z.boolean().optional(),
};

export const createIbadahSchema = z
  .object({
    cabangId: uuidSchema,
    kategoriIbadahId: uuidSchema,
    nama: z.string().trim().min(2).max(255),
    tipeJadwal: tipeJadwalSchema,
    tanggalMulai: z.string().date(),
    hari: emptyToUndefined(hariMingguSchema),
    mingguKe: mingguKeSchema,
    jamMulai: z.string().regex(jamRegex, 'Format jam HH:mm'),
    jamSelesai: z.string().regex(jamRegex, 'Format jam HH:mm'),
    lokasi: emptyToUndefined(z.string().trim()),
    // Link Google Maps / koordinat "lat, lng" — untuk cek radius self check-in.
    mapsUrl: emptyToUndefined(z.string().trim().max(2000)),
    // Radius self check-in (meter). null/'' = boleh di mana saja.
    selfCheckinRadiusM: selfCheckinRadiusSchema,
    kapasitasSeat: kapasitasSeatSchema,
    isOnline: z.boolean().default(false),
    linkOnline: emptyToUndefined(z.string().url()),
    // Modul 26 — toggle wajib checkout (biasanya untuk ibadah anak)
    requiresCheckout: z.boolean().default(false),
    // Modul 27 — flag ibadah anak: mobile tampil badge, checkin auto-gen pickup code
    isKidsIbadah: z.boolean().default(false),
    allowKidsSelfCheckin: z.boolean().default(true),
    ...kidsPointFields,
    // Jendela reservasi & self check-in (kosong = aturan bawaan)
    ...checkinWindowFields,
    // Rating & ulasan jemaat dari tiket (off = tidak muncul di app)
    allowReview: z.boolean().default(true),
    deskripsi: emptyToUndefined(ibadahDeskripsiSchema),
  })
  .refine(
    // Hari wajib untuk Mingguan / Dua Mingguan / Bulanan. ONCE = sekali di tanggalMulai.
    (d) => (d.tipeJadwal === 'ONCE' ? true : !!d.hari),
    { message: 'Pilih hari ibadah', path: ['hari'] },
  )
  .refine(
    // Bulanan: pilih minggu ke-berapa (1–4) — mis. "Sabtu minggu ke-2".
    (d) => (d.tipeJadwal === 'MONTHLY' ? d.mingguKe != null : true),
    { message: 'Pilih minggu ke-berapa (pertama–keempat)', path: ['mingguKe'] },
  )
  .refine(
    (d) => (!d.isOnline ? true : !!d.linkOnline),
    { message: 'linkOnline wajib jika ibadah online', path: ['linkOnline'] },
  );
export type CreateIbadahInput = z.infer<typeof createIbadahSchema>;

export const updateIbadahSchema = z.object({
  cabangId: uuidSchema.optional(),
  kategoriIbadahId: uuidSchema.optional(),
  nama: z.string().trim().min(2).max(255).optional(),
  tipeJadwal: tipeJadwalSchema.optional(),
  tanggalMulai: emptyToUndefined(z.string().date()),
  hari: emptyToUndefined(hariMingguSchema),
  mingguKe: mingguKeSchema,
  jamMulai: emptyToUndefined(z.string().regex(jamRegex)),
  jamSelesai: emptyToUndefined(z.string().regex(jamRegex)),
  lokasi: emptyToNull(z.string().trim()),
  mapsUrl: z.union([z.string().trim().max(2000), z.null()]).optional(),
  // Radius self check-in (meter). null/'' = boleh di mana saja.
  selfCheckinRadiusM: selfCheckinRadiusSchema,
  kapasitasSeat: kapasitasSeatSchema,
  isOnline: z.boolean().optional(),
  // '' = kosongkan link (dulu diabaikan → link lama muncul lagi setelah disimpan).
  linkOnline: emptyToNull(z.string().url()),
  requiresCheckout: z.boolean().optional(),
  isKidsIbadah: z.boolean().optional(),
  allowKidsSelfCheckin: z.boolean().optional(),
  ...kidsPointFields,
  ...checkinWindowFields,
  allowReview: z.boolean().optional(),
  deskripsi: emptyToNull(ibadahDeskripsiSchema),
  isActive: z.boolean().optional(),
});
export type UpdateIbadahInput = z.infer<typeof updateIbadahSchema>;
