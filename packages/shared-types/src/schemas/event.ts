import './common.js';
import { checkinWindowFields } from './checkin-window.js';
import { z } from 'zod';
import { uuidSchema, emptyToUndefined, emptyToNull } from './common.js';

/** Cara check-in yang memberi point di event anak. */
export const KIDS_POINT_VIA = ['SCAN', 'SELF', 'PORTAL'] as const;
export type KidsPointVia = (typeof KIDS_POINT_VIA)[number];
export const KIDS_POINT_VIA_LABEL: Record<KidsPointVia, string> = {
  SCAN: 'Saat petugas / usher men-scan QR anak',
  SELF: 'Saat orang tua mencatat kehadiran anak dari Els App',
  PORTAL: 'Saat admin menandai anak hadir di Portal',
};

/** Event anak (2026-12): anak ≤ 13 th yang check-in mendapat point CKids otomatis. */
const kidsEventFields = {
  isKidsEvent: z.boolean().optional(),
  // 0 / kosong = tanpa point otomatis.
  kidsPoint: z.coerce.number().int().min(0).max(1000).nullable().optional(),
  kidsPointVia: z.array(z.enum(KIDS_POINT_VIA)).max(3).optional(),
};

/** Radius self check-in (meter). '' / null = boleh di mana saja; undefined = tidak diubah. */
const selfCheckinRadiusSchema = z
  .preprocess(
    (v) => (v === '' ? null : v),
    z.union([z.null(), z.coerce.number().int().min(10, 'Radius minimal 10 m').max(50000, 'Radius maksimal 50 km')]),
  )
  .optional();

// Slug: kebab-case alphanumeric (sama pattern dengan Konten)
const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Slug harus huruf kecil + angka + tanda hubung')
  .max(280);

export const eventTipeBayarSchema = z.enum(['GRATIS', 'NOMINAL_TETAP', 'NOMINAL_BEBAS']);
export type EventTipeBayar = z.infer<typeof eventTipeBayarSchema>;

export const eventParticipationStatusSchema = z.enum([
  'DAFTAR',
  'MENUNGGU_VERIFIKASI',
  'BAYAR',
  'HADIR',
  'BATAL',
]);
export type EventParticipationStatus = z.infer<typeof eventParticipationStatusSchema>;

// Nominal: terima string dari form, koerse ke number ≥ 0
const nominalSchema = z.union([
  z.coerce.number().nonnegative('Nominal tidak boleh negatif'),
  z.literal('').transform(() => undefined),
]);

// ============================================================
//  Event × Role jemaat
// ============================================================
// Syarat daftar: jemaat harus punya role aktif yang cocok dengan SALAH SATU
// baris. subRoleId / subRoleStatusId null = semua sub-role / status.
export const eventRoleRequirementSchema = z.object({
  roleId: uuidSchema,
  subRoleId: uuidSchema.nullable().optional(),
  subRoleStatusId: uuidSchema.nullable().optional(),
});
export type EventRoleRequirementInput = z.infer<typeof eventRoleRequirementSchema>;

// Role yang diberikan ke peserta (saat HADIR; event tanpa absensi → saat
// daftar). null = hapus. Role + Sub-Role wajib berpasangan.
const eventRoleFields = {
  roleRequirements: z.array(eventRoleRequirementSchema).max(20).optional(),
  // Audiens level pelayanan (2026-11): kosong = semua jemaat (sesuai sinode/cabang);
  // diisi = event hanya terlihat & bisa diikuti anggota aktif salah satu pelayanan ini.
  audiencePelayananIds: z.array(uuidSchema).max(30).optional(),
  // Sama dengan audiencePelayananIds + level role minimal per pelayanan
  // (minLevel null = semua anggota; 5 = role level ≥ 5) & cabang anggota (null = semua cabang).
  // Bila dikirim, menggantikan audiencePelayananIds.
  audiencePelayanan: z
    .array(
      z.object({
        pelayananId: uuidSchema,
        minLevel: z.number().int().min(0).max(1000).nullable().optional(),
        // Cabang anggota (null = semua cabang).
        cabangId: uuidSchema.nullable().optional(),
      }),
    )
    .max(30)
    .optional(),
  grantRoleId: uuidSchema.nullable().optional(),
  grantSubRoleId: uuidSchema.nullable().optional(),
  grantSubRoleStatusId: uuidSchema.nullable().optional(),
};

function refineGrant(
  data: { grantRoleId?: string | null; grantSubRoleId?: string | null; grantSubRoleStatusId?: string | null },
  ctx: z.RefinementCtx,
) {
  if (data.grantRoleId && !data.grantSubRoleId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Sub-role wajib dipilih untuk role yang diberikan',
      path: ['grantSubRoleId'],
    });
  }
  if (!data.grantRoleId && (data.grantSubRoleId || data.grantSubRoleStatusId)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Pilih role terlebih dahulu',
      path: ['grantRoleId'],
    });
  }
}

// ============================================================
//  Event CRUD
// ============================================================

// Event online / hybrid (2026-12). Link disimpan terpisah (EventOnline).
export const EVENT_MODES = ['OFFLINE', 'ONLINE', 'HYBRID'] as const;
export const eventModeSchema = z.enum(EVENT_MODES);
export const eventOnlineInputSchema = z.object({
  url: z
    .string()
    .trim()
    .max(2000)
    .regex(/^https?:\/\/\S+$/i, 'Link online harus diawali http:// atau https://'),
  info: z.string().trim().max(1000).nullable().optional(),
  visibilitas: z.enum(['SEMUA', 'PESERTA']).default('SEMUA'),
  // Link mulai tampil N menit sebelum event mulai (0–1440).
  bukaMenit: z.coerce.number().int().min(0).max(1440).default(30),
  // Link YouTube → diputar di dalam Els App (pemutar video seperti Media). Hanya untuk link
  // video / live YouTube ber-ID (server memeriksa). false = link dibuka seperti biasa.
  streamInApp: z.boolean().default(false),
});
export type EventOnlineInput = z.infer<typeof eventOnlineInputSchema>;
const eventOnlineFields = {
  modeEvent: eventModeSchema.optional(),
  // null = hapus link; undefined = tidak diubah.
  online: eventOnlineInputSchema.nullable().optional(),
};

export const createEventSchema = z
  .object({
    judul: z.string().trim().min(3, 'Minimal 3 karakter').max(255),
    slug: emptyToUndefined(slugSchema), // auto-generate kalau kosong
    ringkasan: emptyToUndefined(z.string().trim().max(500)),
    deskripsi: z.string().trim().min(3, 'Minimal 3 karakter'),
    videoUrl: emptyToUndefined(z.string().trim().url('Harus URL valid')),

    tanggalMulai: z.string().datetime({ offset: true }).or(z.string().date()),
    tanggalSelesai: emptyToUndefined(
      z.string().datetime({ offset: true }).or(z.string().date()),
    ),
    // Jam spesifik untuk display "09:00 - 12:00 WIB". Nullable — kalau null,
    // mobile assume date-only event (festival 3 hari tanpa jadwal jam).
    // Format HH:mm (24-hour). Patch 2026-05-22 per mobile event-time-fields.
    jamMulai: emptyToUndefined(
      z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:mm (24-hour)')
        .openapi({ example: '09:00' }),
    ),
    jamSelesai: emptyToUndefined(
      z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:mm (24-hour)')
        .openapi({ example: '12:00' }),
    ),
    lokasi: emptyToUndefined(z.string().trim().max(500)),
    // Link Google Maps / koordinat "lat, lng" — untuk cek radius self check-in.
    mapsUrl: z.union([z.string().trim().max(2000), z.null()]).optional(),
    // Radius self check-in (meter). null/'' = boleh di mana saja.
    selfCheckinRadiusM: selfCheckinRadiusSchema,
    ...eventOnlineFields,

    // Targeting — null/null = global
    sinodeId: emptyToUndefined(uuidSchema),
    cabangId: emptyToUndefined(uuidSchema),

    // Pembayaran
    tipeBayar: eventTipeBayarSchema.default('GRATIS'),
    nominal: nominalSchema.optional(),
    bankNama: emptyToUndefined(z.string().trim().max(100)),
    bankNomor: emptyToUndefined(z.string().trim().max(100)),
    bankAtasNama: emptyToUndefined(z.string().trim().max(255)),

    quotaPeserta: z.coerce.number().int().positive().optional().or(z.literal('').transform(() => undefined)),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
    // Grup sesi (opsional): kode sama di beberapa event → jemaat hanya bisa ikut satu.
    grupSesi: z.string().trim().max(80).nullable().optional(),

    // Apakah event butuh absensi pada hari H (admin scan QR kode jemaat).
    butuhKehadiran: z.boolean().default(false),
    // Peserta boleh self check-in dari aplikasi (butuh butuhKehadiran=true).
    allowSelfCheckin: z.boolean().default(false),
    // false = boleh langsung hadir tanpa daftar (event tidak berbayar tetap).
    wajibDaftar: z.boolean().default(true),
    // Event anak + point otomatis saat check-in (2026-12)
    ...kidsEventFields,
    // Jendela pendaftaran online & self check-in (kosong = aturan bawaan)
    ...checkinWindowFields,
    // Rating & ulasan peserta dari tiket (off = tidak muncul di app)
    allowReview: z.boolean().default(true),

    isPublished: z.boolean().default(false),
    ...eventRoleFields,
  })
  .superRefine((data, ctx) => {
    refineGrant(data, ctx);
    // tanggalSelesai harus ≥ tanggalMulai
    if (data.tanggalSelesai && data.tanggalSelesai < data.tanggalMulai) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Tanggal selesai harus setelah tanggal mulai',
        path: ['tanggalSelesai'],
      });
    }
    // NOMINAL_TETAP wajib nominal > 0
    if (data.tipeBayar === 'NOMINAL_TETAP') {
      if (data.nominal === undefined || data.nominal === null || data.nominal <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Nominal wajib diisi (> 0) untuk tipe Nominal Tetap',
          path: ['nominal'],
        });
      }
    }
  })
  .openapi('CreateEventInput');
export type CreateEventInput = z.infer<typeof createEventSchema>;

export const updateEventSchema = z
  .object({
    judul: z.string().trim().min(3, 'Minimal 3 karakter').max(255).optional(),
    slug: emptyToUndefined(slugSchema),
    ringkasan: emptyToNull(z.string().trim().max(500)),
    deskripsi: z.string().trim().min(3, 'Minimal 3 karakter').optional(),
    // '' / null = kosongkan (dulu diabaikan → nilai lama muncul lagi).
    videoUrl: emptyToNull(z.string().trim().url('Harus URL valid')),
    tanggalMulai: emptyToUndefined(
      z.string().datetime({ offset: true }).or(z.string().date()),
    ),
    tanggalSelesai: emptyToUndefined(
      z.string().datetime({ offset: true }).or(z.string().date()),
    ),
    jamMulai: emptyToUndefined(
      z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:mm (24-hour)')
        .openapi({ example: '09:00' }),
    ),
    jamSelesai: emptyToUndefined(
      z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam harus HH:mm (24-hour)')
        .openapi({ example: '12:00' }),
    ),
    lokasi: emptyToNull(z.string().trim().max(500)),
    // Link Google Maps / koordinat "lat, lng" — untuk cek radius self check-in.
    mapsUrl: z.union([z.string().trim().max(2000), z.null()]).optional(),
    // Radius self check-in (meter). null/'' = boleh di mana saja.
    selfCheckinRadiusM: selfCheckinRadiusSchema,
    ...eventOnlineFields,
    sinodeId: emptyToUndefined(uuidSchema),
    cabangId: emptyToUndefined(uuidSchema),
    tipeBayar: eventTipeBayarSchema.optional(),
    nominal: nominalSchema.optional(),
    bankNama: emptyToNull(z.string().trim().max(100)),
    bankNomor: emptyToNull(z.string().trim().max(100)),
    bankAtasNama: emptyToNull(z.string().trim().max(255)),
    quotaPeserta: z.coerce.number().int().positive().optional().or(z.literal('').transform(() => undefined)),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    // '' / null = lepas dari grup sesi.
    grupSesi: z.string().trim().max(80).nullable().optional(),
    butuhKehadiran: z.boolean().optional(),
    allowSelfCheckin: z.boolean().optional(),
    wajibDaftar: z.boolean().optional(),
    ...kidsEventFields,
    ...checkinWindowFields,
    allowReview: z.boolean().optional(),
    isPublished: z.boolean().optional(),
    isActive: z.boolean().optional(),
    ...eventRoleFields,
  })
  .superRefine(refineGrant)
  .openapi('UpdateEventInput');
export type UpdateEventInput = z.infer<typeof updateEventSchema>;

// ============================================================
//  Event Participation
// ============================================================

export const registerEventParticipationSchema = z
  .object({
    jemaatId: uuidSchema,
    // Untuk NOMINAL_BEBAS, jemaat tentukan nominal di sini. Untuk NOMINAL_TETAP,
    // backend bisa auto-set dari event.nominal. Untuk GRATIS, undefined.
    nominalBayar: nominalSchema.optional(),
    catatan: emptyToUndefined(z.string().trim().max(1000)),
    // Portal (pengelola event): langsung tandai HADIR (event yang mencatat kehadiran).
    // Event berbayar wajib menyebut pembayaran yang diterima. App tidak mengirim field ini.
    hadir: z.boolean().optional(),
    pembayaran: z.enum(['BELUM', 'TUNAI', 'TRANSFER', 'QRIS', 'GRATIS']).optional(),
  })
  .openapi('RegisterEventParticipationInput');
export type RegisterEventParticipationInput = z.infer<typeof registerEventParticipationSchema>;

export const updateEventParticipationSchema = z
  .object({
    status: eventParticipationStatusSchema.optional(),
    nominalBayar: nominalSchema.optional(),
    catatan: emptyToUndefined(z.string().trim().max(1000)),
  })
  .openapi('UpdateEventParticipationInput');
export type UpdateEventParticipationInput = z.infer<typeof updateEventParticipationSchema>;

// ============================================================
//  Event Donation (multi-payment per participation, fundraising)
// ============================================================

export const eventDonationStatusSchema = z.enum([
  'MENUNGGU_VERIFIKASI',
  'BAYAR',
  'BATAL',
]);
export type EventDonationStatus = z.infer<typeof eventDonationStatusSchema>;

/**
 * Create donation untuk event tertentu. Endpoint resolve participation
 * via current user (JWT) — kalau user belum punya participation, BE
 * auto-create participation status DAFTAR dulu, lalu attach donation.
 *
 * Nominal harus > 0. Untuk NOMINAL_TETAP, nominal harus match event.nominal
 * (BE validate). Untuk NOMINAL_BEBAS, nominal >= event.nominal (minimum).
 */
export const createEventDonationSchema = z
  .object({
    nominalBayar: z.coerce.number().positive('Nominal harus > 0'),
    catatan: emptyToUndefined(z.string().trim().max(500)),
  })
  .openapi('CreateEventDonationInput');
export type CreateEventDonationInput = z.infer<typeof createEventDonationSchema>;

/** Update donation (admin: status / nominal / catatan). */
export const updateEventDonationSchema = z
  .object({
    status: eventDonationStatusSchema.optional(),
    nominalBayar: z.coerce.number().positive().optional(),
    catatan: emptyToUndefined(z.string().trim().max(500)),
  })
  .openapi('UpdateEventDonationInput');
export type UpdateEventDonationInput = z.infer<typeof updateEventDonationSchema>;

/**
 * Batch register multiple jemaat ke 1 event (mobile family registration).
 * Backend transactional per-peserta — kalau salah satu gagal, sisanya tetap
 * di-create. Response: { successful: Participation[], failed: { jemaatId, error }[] }.
 */
export const batchRegisterEventParticipationSchema = z
  .object({
    jemaatIds: z
      .array(uuidSchema)
      .min(1, 'Minimal 1 jemaat')
      .max(20, 'Maksimal 20 jemaat per request'),
    nominalBayarPerOrang: nominalSchema.optional(),
    catatan: emptyToUndefined(z.string().trim().max(1000)),
  })
  .openapi('BatchRegisterEventParticipationInput');
export type BatchRegisterEventParticipationInput = z.infer<
  typeof batchRegisterEventParticipationSchema
>;

// ============================================================
//  Ministry & Volunteer (event butuhKehadiran)
// ============================================================

export const linkEventPelayananSchema = z
  .object({
    pelayananId: uuidSchema,
  })
  .openapi('LinkEventPelayananInput');
export type LinkEventPelayananInput = z.infer<typeof linkEventPelayananSchema>;

export const assignEventVolunteerSchema = z
  .object({
    jemaatId: uuidSchema,
    pelayananRoleId: uuidSchema,
    canScanAttendance: z.boolean().default(false),
    catatan: emptyToUndefined(z.string().trim().max(500)),
  })
  .openapi('AssignEventVolunteerInput');
export type AssignEventVolunteerInput = z.infer<typeof assignEventVolunteerSchema>;

export const updateEventVolunteerSchema = z
  .object({
    pelayananRoleId: uuidSchema.optional(),
    canScanAttendance: z.boolean().optional(),
    catatan: emptyToUndefined(z.string().trim().max(500)),
  })
  .openapi('UpdateEventVolunteerInput');
export type UpdateEventVolunteerInput = z.infer<typeof updateEventVolunteerSchema>;

// ============================================================
//  Check-in (hari H event)
// ============================================================

export const eventCheckinSchema = z
  .object({
    kode: z
      .string()
      .trim()
      .min(4, 'Kode terlalu pendek')
      .max(20)
      .transform((v) => v.toUpperCase()),
    // Kalau true, admin secara eksplisit override warning (mis. belum BAYAR).
    force: z.boolean().default(false),
  })
  .openapi('EventCheckinInput');
export type EventCheckinInput = z.infer<typeof eventCheckinSchema>;
