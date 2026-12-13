import { z } from 'zod';
import { namaOrangSchema, teksSchema, teksHurufSchema, tanggalLahirSchema, tanggalLampauSchema } from './input-rules.js';
import { consentAcceptSchema } from './consent.js';
import { noHpSchema, uuidSchema } from './common.js';

/** Email selalu disimpan & dicari dalam huruf kecil. */
export const emailLowerSchema = z.string().trim().toLowerCase().email('Format email tidak valid').max(255);

/** Domain email sekali pakai — ditolak saat daftar / tambah email. */
export const DISPOSABLE_EMAIL_DOMAINS = [
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', '10minutemail.com',
  '10minutemail.net', 'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.net', 'yopmail.com',
  'yopmail.net', 'trashmail.com', 'getnada.com', 'nada.email', 'dispostable.com', 'maildrop.cc',
  'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com',
  'tempinbox.com', 'mailnesia.com', 'mytemp.email', 'tempr.email', 'discard.email', 'spamgourmet.com',
  'inboxkitten.com', 'mailcatch.com', 'burnermail.io', 'moakt.com', 'tmail.ws', 'tmpmail.org',
  'tmpmail.net', 'emailfake.com', 'luxusmail.org', 'minuteinbox.com', '1secmail.com', '1secmail.net',
];
export function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  return DISPOSABLE_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

// ===== Request OTP =====
export const requestOtpSchema = z
  .object({
    noHp: noHpSchema,
    purpose: z.enum(['LOGIN', 'ENROLLMENT', 'RESET_FACE', 'ONBOARDING_ADD_NOHP']).default('LOGIN'),
    // Opsional, khusus ENROLLMENT (pendaftaran): OTP ikut dikirim ke email ini
    // bila WhatsApp antre/gagal (OTP_EMAIL_COPY). Email disimpan saat /auth/register.
    email: emailLowerSchema.optional(),
  })
  .openapi('RequestOtpInput');
export type RequestOtpInput = z.infer<typeof requestOtpSchema>;

// ===== Verify OTP =====
export const verifyOtpSchema = z
  .object({
    noHp: noHpSchema,
    kode: z.string().length(6, 'OTP harus 6 digit').openapi({ example: '123456' }),
    purpose: z.enum(['LOGIN', 'ENROLLMENT', 'RESET_FACE', 'ONBOARDING_ADD_NOHP']).default('LOGIN'),
  })
  .openapi('VerifyOtpInput');
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;

// ===== OTP lewat email (daftar dengan email / login email di web) =====
export const requestEmailOtpSchema = z
  .object({
    email: emailLowerSchema,
    purpose: z.enum(['ENROLLMENT_EMAIL', 'LOGIN_EMAIL']),
  })
  .openapi('RequestEmailOtpInput');
export type RequestEmailOtpInput = z.infer<typeof requestEmailOtpSchema>;

export const verifyEmailOtpSchema = z
  .object({
    email: emailLowerSchema,
    kode: z.string().trim().length(6, 'OTP harus 6 digit'),
    purpose: z.enum(['ENROLLMENT_EMAIL', 'LOGIN_EMAIL']),
  })
  .openapi('VerifyEmailOtpInput');
export type VerifyEmailOtpInput = z.infer<typeof verifyEmailOtpSchema>;

// ===== Tambah / ubah email sendiri (OTP ke email baru) =====
export const changeEmailRequestSchema = z.object({ email: emailLowerSchema });
export const changeEmailVerifySchema = z.object({
  email: emailLowerSchema,
  kode: z.string().trim().regex(/^\d{4,8}$/, 'Kode OTP tidak valid'),
});

// ===== Face Login (shortcut, opsional) =====
// 128-dim Float32 descriptor dari MobileFaceNet (native TFLite di mobile),
// di-encode ke array number. **Patch 2026-05-21r** — switch dari face-api.js
// (FaceNet 128-dim Euclidean) ke MobileFaceNet (cosine) karena WebView TFJS
// terlalu lambat di production. **Patch 2026-05-21s** — dim correction: actual
// MobileFaceNet variant ini output 128-dim (verified via TFLite flatbuffer
// inspect mobile-side; initial estimate 192 typo'd). Descriptor space tetap
// beda dari legacy face-api.js — disambiguate via `face_model_version`.
export const faceDescriptorSchema = z
  .array(z.number())
  .length(128, 'Face descriptor harus 128 dimensi (MobileFaceNet)');

/**
 * Optional di V1 — opaque HMAC-signed nonce dari POST /auth/face/liveness-nonce.
 * Saat di-set, server verify nonce TTL + binding ke noHp + one-shot consume.
 * Future: required setelah grace period mobile migrate.
 */
const livenessNonceField = z.string().min(20).max(2048).optional().openapi({
  description:
    'Liveness nonce dari POST /auth/face/liveness-nonce (3 menit TTL, one-shot). Optional V1, required setelah grace period.',
});

export const faceLoginSchema = z
  .object({
    noHp: noHpSchema,
    descriptor: faceDescriptorSchema,
    modelVersion: z.string().min(1).max(32).optional(),
    livenessNonce: livenessNonceField,
  })
  .openapi('FaceLoginInput');
export type FaceLoginInput = z.infer<typeof faceLoginSchema>;

// ===== Face Enrollment =====
//
// Body: 128-dim descriptor (MobileFaceNet) + optional modelVersion + metadata.
// Mobile dev kirim descriptor dari client-side MobileFaceNet (TFLite native via
// react-native-fast-tflite). modelVersion + metadata optional untuk audit +
// future model migration. Default modelVersion server-side: `mobilefacenet-v1`.
export const faceEnrollmentSchema = z
  .object({
    descriptor: faceDescriptorSchema,
    modelVersion: z
      .string()
      .min(1)
      .max(32)
      .optional()
      .openapi({ example: 'mobilefacenet-v1', description: 'ML model identifier, default mobilefacenet-v1' }),
    metadata: z
      .object({
        platform: z.enum(['ios', 'android', 'web']).optional(),
        deviceModel: z.string().max(100).optional(),
        appVersion: z.string().max(32).optional(),
        consentVersion: z.string().max(32).optional(),
      })
      .optional()
      .openapi({ description: 'Audit metadata: device + consent info' }),
    livenessNonce: livenessNonceField,
  })
  .openapi('FaceEnrollmentInput');
export type FaceEnrollmentInput = z.infer<typeof faceEnrollmentSchema>;

// ===== Liveness Nonce Request =====
// POST /auth/face/liveness-nonce — caller specify noHp + purpose.
// Response include nonce (opaque token, JWT-style HMAC signed, TTL 3 menit).
export const requestLivenessNonceSchema = z
  .object({
    noHp: noHpSchema,
    purpose: z.enum(['ENROLL', 'LOGIN']).openapi({
      description: 'ENROLL untuk face enrollment baru, LOGIN untuk shortcut login.',
    }),
  })
  .openapi('RequestLivenessNonceInput');
export type RequestLivenessNonceInput = z.infer<typeof requestLivenessNonceSchema>;

// ===== JWT Payload =====
export interface JwtPayload {
  sub: string;            // user id
  jemaatId: string;
  roles: string[];        // contoh: ["Fulltimer:Pastoral:Lead Pastor", "Jemaat:Jemaat Tetap"]
  isFulltimer: boolean;   // shortcut untuk portal access check
  /**
   * Mode "Simulasi di Els App" (2026-12): token sementara untuk melihat Els App
   * sebagai jemaat ini — HANYA LIHAT. by = userId admin yang mensimulasikan.
   */
  sim?: { by: string; byJemaatId: string; byNama: string };
  iat: number;
  exp: number;
}

// ===== Auth Response =====
export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: {
    id: string;
    jemaatId: string;
    namaLengkap: string;
    noHp: string;
    isFulltimer: boolean;
    hasFaceEnrolled: boolean;
    // URL foto profil — prioritas: user.fotoUrl (avatar), fallback ke jemaat.fotoUrl
    fotoUrl: string | null;
  };
}

// ===== Refresh =====
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1),
});
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

// ===== Self-Registration (mobile app, post-OTP) =====
// Flow: jemaat baru request OTP purpose=ENROLLMENT → verify OTP → submit form
// data diri ke POST /auth/register. Backend cek OTP record terakhir untuk
// noHp+purpose=ENROLLMENT yang status `usedAt != null` (sudah verified) dalam
// window 15 menit. Anti-abuse: rate limit per noHp (1 register / nomor).
// Per request `docs/backend-request-optional-signup-fields.md` (2026-05-21):
// Mobile simplify form ke 3 field saja (nama, JK, cabang). tanggalLahir &
// alamat opsional supaya user onboard cepat dan lengkapi data via PATCH /admin/me
// setelah login.
/**
 * Jenis Jemaat — picker di mobile signup screen (per request M23.2 2026-05-24).
 * Routes user ke sub-role yang sesuai saat backend create jemaat record:
 *   - JEMAAT_TETAP → sub_role "Jemaat Tetap"
 *   - NEW_COMER    → sub_role "New Comer"
 *
 * Backwards-compat: kalau mobile lama tidak kirim field ini → default
 * JEMAAT_TETAP (preserve behavior pra-2026-05-24).
 *
 * Fulltimer sub-role assignment TIDAK di-handle di signup — admin assign
 * manual via portal supaya tidak ada self-claim. Lihat
 * docs/backend-request-signup-role-assignment.md (revised).
 */
export const jenisJemaatSchema = z.enum(['JEMAAT_TETAP', 'NEW_COMER']);
export type JenisJemaat = z.infer<typeof jenisJemaatSchema>;

export const registerJemaatSchema = z
  .object({
    // Wajib untuk daftar dengan WhatsApp (default, app lama). Daftar dengan
    // email (otpChannel='email') tidak mengirim noHp.
    noHp: noHpSchema.optional(),
    otpChannel: z.enum(['whatsapp', 'email']).optional().default('whatsapp'),
    // Klaim data lama (hasil /auth/register/match + OTP CLAIM_RECORD ke email data lama).
    claimJemaatId: uuidSchema.optional(),
    claimKode: z.string().trim().length(6).optional(),
    namaLengkap: namaOrangSchema(),
    jenisKelamin: z.enum(['L', 'P']),
    cabangId: uuidSchema,
    // Email — opsional, disarankan untuk recovery via magic link (module 24).
    // Kalau diisi, auto-save di jemaat.email. Verified implicit saat first
    // magic link use, jadi tidak butuh verification email di register flow.
    email: emailLowerSchema
      .optional()
      .openapi({
        example: 'jemaat@example.com',
        description: 'Opsional (daftar WhatsApp) / wajib (daftar email)',
      }),
    // Optional — user bisa lengkapi nanti via PATCH /admin/me.
    tanggalLahir: tanggalLahirSchema
      .optional()
      .openapi({ example: '1992-05-15', description: 'ISO date, opsional' }),
    alamat: teksSchema(500, 3).optional(),
    homecellId: uuidSchema.optional(),
    // OPSIONAL: foto profile bisa di-upload setelah register via /admin/me/foto.
    fotoBase64: z
      .string()
      .max(5 * 1024 * 1024) // ~5MB base64 string
      .optional()
      .openapi({ description: 'Base64-encoded JPEG/PNG (max ~5MB)' }),
    // Pilihan dari mobile signup screen — default JEMAAT_TETAP untuk
    // backwards-compat (mobile lama tidak kirim field ini).
    jenisJemaat: jenisJemaatSchema
      .optional()
      .default('JEMAAT_TETAP')
      .openapi({
        description:
          'Pilihan jemaat tetap vs jemaat baru (default JEMAAT_TETAP). Backend ' +
          'auto-assign sub-role Jemaat:Jemaat Tetap atau Jemaat:New Comer.',
      }),
    // Persetujuan S&K + Kebijakan Privasi saat daftar (opsional untuk
    // kompatibilitas app lama; app lama diminta setuju di layar persetujuan).
    consent: consentAcceptSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.otpChannel === 'email' && !v.email) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Email wajib diisi.' });
    if (v.otpChannel !== 'email' && !v.noHp) ctx.addIssue({ code: 'custom', path: ['noHp'], message: 'Nomor HP wajib diisi.' });
  })
  .openapi('RegisterJemaatInput');
export type RegisterJemaatInput = z.infer<typeof registerJemaatSchema>;

// ===== Deteksi data lama saat daftar (POST /auth/register/match, /register/claim-otp) =====
export const registerMatchSchema = z
  .object({
    otpChannel: z.enum(['whatsapp', 'email']).default('whatsapp'),
    noHp: noHpSchema.optional(),
    email: emailLowerSchema.optional(),
    namaLengkap: namaOrangSchema(),
    tanggalLahir: tanggalLahirSchema,
    cabangId: uuidSchema,
    // Hanya untuk /register/claim-otp
    claimJemaatId: uuidSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.otpChannel === 'email' && !v.email) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Email wajib diisi.' });
    if (v.otpChannel !== 'email' && !v.noHp) ctx.addIssue({ code: 'custom', path: ['noHp'], message: 'Nomor HP wajib diisi.' });
  })
  .openapi('RegisterMatchInput');
export type RegisterMatchInput = z.infer<typeof registerMatchSchema>;

// ===== Self profile edit (PATCH /admin/me) =====
// Field yang user boleh self-edit (subset dari updateJemaatSchema admin).
// noHp tidak boleh — pindah HP perlu re-verify OTP.
//
// **Patch 2026-05-22** — cabangId sekarang **boleh** untuk direct branch
// change (per request mobile direct-branch-change.md). Sebelumnya wajib via
// branch-change-request flow + admin approval. UX decision: trust-based,
// audit log capture pindah supaya ops bisa trace.
export const selfEditJemaatSchema = z
  .object({
    namaLengkap: namaOrangSchema().optional(),
    email: z.string().trim().toLowerCase().email().nullable().optional(),
    tanggalLahir: tanggalLahirSchema.nullable().optional(),
    jenisKelamin: z.enum(['L', 'P']).nullable().optional(),
    alamat: teksSchema(500, 3).nullable().optional(),
    cabangId: uuidSchema.optional(),
    // Pekerjaan & pernikahan (2026-10-18) — null = kosongkan. Nilai pilihan
    // divalidasi di route (PEKERJAAN_OPTIONS / PERNIKAHAN_OPTIONS + nilai lama).
    statusPekerjaan: z.string().trim().max(100).nullable().optional(),
    namaKantor: teksHurufSchema(255).nullable().optional(),
    statusPernikahan: z.string().trim().max(50).nullable().optional(),
    tanggalPernikahan: tanggalLampauSchema.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.statusPernikahan === 'Single' && v.tanggalPernikahan) {
      ctx.addIssue({ code: 'custom', path: ['tanggalPernikahan'], message: 'Tanggal pernikahan hanya untuk status Menikah, Janda, Duda, atau Cerai.' });
    }
    if (v.tanggalLahir && v.tanggalPernikahan && v.tanggalPernikahan <= v.tanggalLahir) {
      ctx.addIssue({ code: 'custom', path: ['tanggalPernikahan'], message: 'Tanggal pernikahan harus setelah tanggal lahir.' });
    }
  })
  .openapi('SelfEditJemaatInput');
export type SelfEditJemaatInput = z.infer<typeof selfEditJemaatSchema>;

// ===== Ganti no HP sendiri (OTP ke nomor BARU) =====
export const changePhoneRequestSchema = z.object({ noHp: noHpSchema });
export const changePhoneVerifySchema = z.object({
  noHp: noHpSchema,
  kode: z.string().trim().regex(/^\d{4,8}$/, 'Kode OTP tidak valid'),
});

// ===== Edit dependent (PATCH /admin/me/family/:jemaatId/profile) =====
// Patch 2026-05-22 per request mobile profile-edit-completeness.md +
// extended 2026-05-22 per dependent-edit-fuller.md untuk include
// noHp + email — guardian bisa promote dependent ke full member (anak
// balita yg sudah remaja + punya HP sendiri).
//
// Cabang/kode/primaryGuardianId/role tetap admin-only.
export const editDependentJemaatSchema = z
  .object({
    namaLengkap: namaOrangSchema().optional(),
    tanggalLahir: tanggalLahirSchema.nullable().optional(),
    jenisKelamin: z.enum(['L', 'P']).nullable().optional(),
    alamat: teksSchema(500, 3).nullable().optional(),
    // noHp & email: pakai noHpSchema (E.164 international) + email standard.
    // Nullable supaya guardian bisa clear field dengan kirim null/"".
    // Empty string '' di-coerce ke null via preprocess.
    noHp: z
      .preprocess(
        (v) => (v === '' || v === null ? null : v),
        z.union([noHpSchema, z.null()]),
      )
      .optional(),
    email: z
      .preprocess(
        (v) => (v === '' || v === null ? null : v),
        z.union([emailLowerSchema, z.null()]),
      )
      .optional(),
  })
  .openapi('EditDependentJemaatInput');
export type EditDependentJemaatInput = z.infer<typeof editDependentJemaatSchema>;

// ===== User Profile =====
export const userProfileSchema = z.object({
  userId: uuidSchema,
  jemaatId: uuidSchema,
  hasFaceEnrolled: z.boolean(),
});
export type UserProfile = z.infer<typeof userProfileSchema>;

// ============================================================
// MODULE 24 — Magic Link Email Login
// ============================================================

/** POST /auth/email/request-magic-link */
export const requestMagicLinkSchema = z
  .object({
    email: emailLowerSchema,
  })
  .openapi('RequestMagicLinkInput');
export type RequestMagicLinkInput = z.infer<typeof requestMagicLinkSchema>;

/** POST /auth/email/verify-magic-link */
export const verifyMagicLinkSchema = z
  .object({
    // Token 64-char hex dari email link
    token: z.string().trim().length(64).regex(/^[0-9a-f]+$/i, 'Invalid token format'),
  })
  .openapi('VerifyMagicLinkInput');
export type VerifyMagicLinkInput = z.infer<typeof verifyMagicLinkSchema>;

/**
 * POST /auth/onboarding/complete — set profile + onboardedAt=now()
 * Semua field opsional; handler auto-fill dari legacy data + overwrite dari input.
 */
export const completeOnboardingSchema = z
  .object({
    namaLengkap: namaOrangSchema().optional(),
    jenisKelamin: z.enum(['L', 'P']).optional(),
    tanggalLahir: tanggalLahirSchema.optional(),
    alamat: teksSchema(500, 3).optional(),
    cabangId: uuidSchema.optional(),
    email: emailLowerSchema.optional(),
    // Pilihan jenis jemaat (opsional) → role sesuai Onboarding Config. Default JEMAAT_TETAP.
    jenisJemaat: jenisJemaatSchema.optional(),
  })
  .openapi('CompleteOnboardingInput');
export type CompleteOnboardingInput = z.infer<typeof completeOnboardingSchema>;
