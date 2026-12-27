/**
 * Mobile-app-centric self-service endpoints under /admin/me/*.
 *
 * Semua endpoint di sini operate terhadap "jemaat current" (req.user.jemaatId),
 * tidak butuh role admin/fulltimer — siapapun yang punya akun valid bisa pakai.
 *
 * Cakupan endpoint:
 *   - GET    /admin/me                          → profil diri (Jemaat + User)
 *   - PATCH  /admin/me                          → self-edit profile (subset field)
 *   - POST   /admin/me/foto                     → upload foto profile (multipart)
 *   - GET    /admin/me/stats                    → streak + summary (M2)
 *   - GET    /admin/me/scanner-events           → event yang user-nya scanner (M7)
 *   - GET    /admin/me/scanner-ibadah           → ibadah yang user-nya scanner (M7)
 *   - GET    /admin/me/homecell-managed         → homecell user-nya PIC (M9)
 *   - GET    /admin/me/homecell-area-managed    → area user-nya PIC (M9)
 *   - GET    /admin/me/zona-saya                → zona homecell yang saya ikuti (2.4.6)
 *   - GET    /admin/me/zona-keluarga            → zona anggota keluarga (bukan tamu) (2026-11)
 *
 *   - GET    /admin/me/family                   → list family network
 *   - POST   /admin/me/family/link-by-kode      → link via scan QR kode
 *   - POST   /admin/me/family/link-by-phone     → link via no HP
 *   - GET    /admin/me/family/search?q=         → cari jemaat (nama sebagian / email & no HP persis)
 *   - POST   /admin/me/family/link-by-id        → link hasil pencarian
 *   - POST   /admin/me/family/register-new      → register jemaat baru + auto-link
 *   - PATCH  /admin/me/family/:jemaatId         → update role relasi
 *   - DELETE /admin/me/family/:jemaatId         → unlink
 *
 *   - GET    /admin/me/branch-change-requests   → list request user (riwayat)
 *   - POST   /admin/me/branch-change-request    → submit request pindah cabang
 */
import { notifyReservasiCancelledBy } from '../../lib/ticket-cancel-notify.js';
import { ZONE_MET_DAYS, ZONE_NOT_MET_DAYS } from '../../lib/app-rules.js';
import { homecellAdmin } from '../../lib/homecell-pic.js';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma, Prisma } from '@ecc/database';
import {
  selfEditJemaatSchema,
  editDependentJemaatSchema,
  linkFamilyByKodeSchema,
  linkFamilyByPhoneSchema,
  linkFamilyByIdSchema,
  normalizePhoneNumber,
  registerFamilyNewSchema,
  updateFamilyRelationSchema,
  createBranchChangeRequestSchema,
  deleteMyAccountSchema,
  changePhoneRequestSchema,
  changePhoneVerifySchema,
  changeEmailRequestSchema,
  changeEmailVerifySchema,
  isDisposableEmail,
  meUpdateHomecellAreaSchema,
  PEKERJAAN_OPTIONS,
  PERNIKAHAN_OPTIONS,
  selisihTahun,
  type FamilyRole,
} from '@ecc/shared-types';
import { generateOtp, getOtpExpiry, hashOtp, sendOtpViaWhatsApp, verifyOtpHash } from '@ecc/auth';
import { meHomecellMaterialRouter } from './homecell-material.js';
import { nameSimilarity } from '../../lib/jemaat-consolidation.js';
import { assertOtpCooldown, consumeOtp, createOtp, otpTtlSeconds, setOtpProvider } from '../../lib/otp-store.js';
import { sendOtpEmail } from '../../lib/sendgrid.js';
import { CKIDS_BOOK_TTL_SEC, computeCkidsBook, createCkidsBookToken } from '../../lib/ckids-book.js';
import { guardEmailSend } from '../../lib/email-delivery.js';
import { otpRequestLimiter, authVerifyLimiter, familySearchLimiter } from '../../middleware/rate-limit.js';
import { BadRequest, Conflict, Forbidden, NotFound, ServiceUnavailable, Unauthorized } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { scheduleBadgeSync } from '../../lib/push.js';
import { setVerifiedPhone } from '../../lib/tamu-merge.js';
import { thumbUrl } from '../../lib/image-thumb.js';
import { eventPelayanRows, ibadahHadirRows } from '../../lib/pelayan-hadir.js';
import { computeYearRecap } from '../../lib/year-recap.js';
import { currentSimulasi } from '../../lib/simulasi.js';
import { ibadahServingKeys } from '../../lib/pelayan-autohadir.js';
import { audit } from '../../lib/audit.js';
import { apiBase } from '../../lib/worship.js';
import { localizeNotif, notifLang } from '../../lib/notif-i18n.js';
import { saveProfilePhoto } from '../../lib/storage.js';
import { generateUniqueKode } from '../../lib/kode-reservasi.js';
import { flexImageUpload } from '../../lib/image-upload.js';
import { upsertJemaatRelasi, tipeNamaToBroadRole } from '../../lib/family-relation.js';
import {
  approveFamilyLinkRequest,
  cancelFamilyLinkRequest,
  createFamilyLinkRequest,
  listFamilyLinkRequests,
  rejectFamilyLinkRequest,
  supportsFamilyRequest,
  type FamilyVia,
} from '../../lib/family-request.js';
import { meVisitRouter } from './me-visit.js';
import { meIbadahRouter } from './me-ibadah.js';
import { meEventCheckinRouter } from './me-event-checkin.js';
import { meEventTiketRouter } from './me-event-tiket.js';
import { meAnnouncementRouter } from './me-announcement.js';
import { meFeedbackRouter } from './me-feedback.js';
import { meTamuRouter } from './me-tamu.js';
import { meHomecellRouter } from './me-homecell.js';
import { meUniversalFormRouter } from './me-universal-form.js';
import { meKonselingRouter } from './me-konseling.js';
import { mePrivacyRouter } from './me-privacy.js';
import { meConsentRouter } from './me-consent.js';
import { meExportRouter } from './me-export.js';
import { meCommPrefsRouter } from './me-comm-prefs.js';
import { meReviewRouter } from './me-review.js';
import { meSpiritualJourneyRouter } from './me-spiritual-journey.js';
import { notDiscoverableByPhone, privacyGate } from '../../lib/privacy.js';
import { activeWindow, hidePickupCode, isActiveRow, relationFor } from '../../lib/my-reservasi.js';
import { resolveIbadahDuties } from '../../lib/ibadah-duty.js';
import { calendarDateOf, cabangKota, tzOr } from '../../lib/tz.js';
import { getLastMeetingMap } from '../../lib/homecell-last-attendance.js';
import { todayWib } from '../../lib/last-attendance.js';
import { canCancelCheckin, canCancelReservasi } from '../../lib/reservasi-window.js';
import { CHECKIN_CFG_SELECT, ibadahTicketCheckin, venueInfo, venuePoint } from '../../lib/self-checkin.js';
import { isLegacyApp } from '../../lib/client-kind.js';
import { familyMembersNonGuest, familyOf } from '../../lib/family.js';
import { sertifikatSelect } from './jemaat-sertifikat.js';
import { meBusinessRouter, meLocalMarketRouter } from './me-business.js';
import { mePrayerRouter } from './me-prayer.js';
import { meKeuanganRouter } from './me-keuangan.js';
import { meKabarRouter } from './me-kabar.js';
import { mePushRouter } from './me-push.js';
import { meChatRouter } from './me-chat.js';
import { meResolusiRouter } from './me-resolusi.js';
import { meBible365Router } from './me-bible365.js';
import { meCatatanRouter } from './me-catatan.js';
import { meWorshipRouter } from './me-worship.js';
import { parseTugas, refreshTugasNames, type TugasEntry } from '../../lib/pelayanan-tugas.js';
import { guestKategori } from '../../lib/attendance-report.js';

export const meRouter = Router();

// Sub-router untuk Movement → Visit (scan QR antar jemaat).
// Mount dulu di atas supaya path /me/visits ke-resolve sebelum route lain.
meRouter.use('/visits', meVisitRouter);
// Homecell untuk semua jemaat: browse, terdekat, join request, approve (leader).
meRouter.use('/homecell', meHomecellRouter);
meRouter.use('/forms', meUniversalFormRouter);
meRouter.use('/konseling', meKonselingRouter);
// Materi homecell dari Portal — Pastor zona, Zone Leader, PIC, Asisten.
meRouter.use('/homecell-material', meHomecellMaterialRouter);
meRouter.use('/privacy', mePrivacyRouter);
meRouter.use('/consent', meConsentRouter);
meRouter.use('/export', meExportRouter);
meRouter.use('/communication', meCommPrefsRouter);
meRouter.use('/reviews', meReviewRouter);
meRouter.use('/spiritual-journey', meSpiritualJourneyRouter);
// Self check-in ibadah (saya + keluarga) → me-ibadah.ts
meRouter.use('/ibadah', meIbadahRouter);
// Self check-in event (saya + keluarga terdaftar) → me-event-checkin.ts
meRouter.use('/event-checkin', meEventCheckinRouter);
// Tiket event saya (lintas event) — Reservasi Saya tab Event.
meRouter.use('/event-tiket', meEventTiketRouter);
meRouter.use('/announcements', meAnnouncementRouter);
// Kritik & Saran saya → me-feedback.ts
meRouter.use('/feedback', meFeedbackRouter);
// Doa (prayer request) saya + tugas petugas doa → me-prayer.ts
meRouter.use('/prayer', mePrayerRouter);
// Catatan Keuangan (2.5.2) — data pribadi, hanya anggota dompet.
meRouter.use('/keuangan', meKeuanganRouter);
// Kabar jemaat (2.5.2) — sakit / duka / melahirkan ke pastor & homecell.
meRouter.use('/kabar', meKabarRouter);
meRouter.use('/push', mePushRouter);
meRouter.use('/chat', meChatRouter);
// Resolusi tahunan saya → me-resolusi.ts
meRouter.use('/resolusi', meResolusiRouter);
// Bible 365 (program baca Alkitab 365 hari) → me-bible365.ts
meRouter.use('/bible365', meBible365Router);
// Catatan saya (khotbah, pribadi) → me-catatan.ts
meRouter.use('/catatan', meCatatanRouter);
// ECC Worship (album & lagu) → me-worship.ts
meRouter.use('/worship', meWorshipRouter);
// Tamu saya (non-anggota yang saya ajak) → me-tamu.ts
meRouter.use('/tamu', meTamuRouter);
// Local Business — CRUD owner + browse public.
meRouter.use('/businesses', meBusinessRouter);
meRouter.use('/local-market', meLocalMarketRouter);

// Upload pakai flexImageUpload() dari lib/image-upload.ts (lebih lenient:
// field name agnostic + accept HEIC dari iOS).

// ============================================================
//  Helpers
// ============================================================

/** Helper: assert authenticated + return jemaatId. */
function assertJemaatId(req: Parameters<Parameters<typeof meRouter.get>[1]>[0]): string {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}

// (Helper upsertJemaatRelasi + tipeNamaToBroadRole di-extract ke
// ../../lib/family-relation.ts supaya bisa dipakai portal /admin/keluarga juga.)

// ============================================================
//  Profile (self)
// ============================================================

// GET /admin/me/sertifikat — sertifikat milik jemaat login (read-only, untuk
// ditampilkan di profil mobile). Dikelola admin lewat portal.
meRouter.get('/sertifikat', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const data = await prisma.jemaatSertifikat.findMany({
    where: { jemaatId },
    orderBy: [{ tanggal: 'desc' }, { createdAt: 'desc' }],
    select: sertifikatSelect,
  });
  res.json({ success: true, data });
});

meRouter.get('/', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  let jemaat = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    include: {
      cabang: { select: { id: true, nama: true, kode: true } },
      jemaatRoles: {
        where: { isActive: true },
        include: { role: true, subRole: true, subRoleStatus: true },
      },
      homecellMembership: {
        where: { isActive: true },
        include: {
          homecell: {
            select: {
              id: true,
              nama: true,
              area: { select: { id: true, nama: true } },
            },
          },
        },
      },
      // Ministry membership (Pelayanan via JemaatPelayanan junction).
      // Patch 2026-05-22 per request mobile ministry-endpoints.md.
      jemaatPelayanan: {
        where: { isActive: true },
        include: {
          pelayanan: { select: { id: true, nama: true, deskripsi: true, ikon: true, warna: true } },
          pelayananRole: { select: { id: true, nama: true, level: true } },
        },
        orderBy: { tanggalMulai: 'desc' },
      },
      user: { select: { id: true, fotoUrl: true, faceEnrolledAt: true } },
    },
  });
  if (!jemaat) throw NotFound('Jemaat tidak ditemukan');

  // Patch 2026-05-22 (#4 Issue 1): self-heal kode kosong. Kalau jemaat lama
  // belum punya kode (legacy data), generate on-the-fly + persist. Idempotent.
  if (!jemaat.kode) {
    const newKode = await generateUniqueKode(
      async (k) => !!(await prisma.jemaat.findUnique({ where: { kode: k } })),
    );
    jemaat = await prisma.jemaat.update({
      where: { id: jemaatId },
      data: { kode: newKode },
      include: {
        cabang: { select: { id: true, nama: true, kode: true } },
        jemaatRoles: {
          where: { isActive: true },
          include: { role: true, subRole: true, subRoleStatus: true },
        },
        homecellMembership: {
          where: { isActive: true },
          include: {
            homecell: {
              select: {
                id: true,
                nama: true,
                area: { select: { id: true, nama: true } },
              },
            },
          },
        },
        jemaatPelayanan: {
          where: { isActive: true },
          include: {
            pelayanan: { select: { id: true, nama: true, deskripsi: true, ikon: true, warna: true } },
            pelayananRole: { select: { id: true, nama: true, level: true } },
          },
          orderBy: { tanggalMulai: 'desc' },
        },
        user: { select: { id: true, fotoUrl: true, faceEnrolledAt: true } },
      },
    });
  }

  // Shape response — flatten jemaatPelayanan → ministries (mobile-friendly).
  const ministries = jemaat.jemaatPelayanan.map((jp) => ({
    id: jp.id,
    pelayananId: jp.pelayananId,
    nama: jp.pelayanan.nama,
    deskripsi: jp.pelayanan.deskripsi,
    ikon: jp.pelayanan.ikon,
    warna: jp.pelayanan.warna,
    posisi: jp.pelayananRole.nama,
    posisiLevel: jp.pelayananRole.level,
    tanggalMulai: jp.tanggalMulai,
  }));

  res.json({
    success: true,
    data: {
      ...jemaat,
      ministries,
    },
  });
});

/**
 * Aturan isian baru (audit 2026-11) hanya berlaku untuk nilai yang DIUBAH.
 * App mengirim ulang seluruh form; nilai lama (data lama / hasil sync Shiftsoft)
 * yang belum memenuhi aturan tidak boleh memblokir edit field lain → field
 * yang sama persis dengan nilai tersimpan dibuang sebelum validasi.
 */
function buangNilaiTetap(body: unknown, before: Record<string, unknown>): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {};
  const out: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const teks = (v: unknown) => (typeof v === 'string' ? v.trim() : v instanceof Date ? v.toISOString().slice(0, 10) : v ?? null);
  for (const k of ['namaLengkap', 'alamat', 'namaKantor', 'tanggalLahir', 'tanggalPernikahan']) {
    if (!(k in out)) continue;
    const a = teks(out[k]);
    const b = teks(before[k]);
    const aa = typeof a === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a) ? a.slice(0, 10) : a;
    if (aa === b || (aa === '' && b === null)) delete out[k];
  }
  return out;
}

meRouter.patch('/', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const before = await prisma.jemaat.findUnique({ where: { id: jemaatId } });
  if (!before) throw NotFound('Jemaat tidak ditemukan');
  const input = selfEditJemaatSchema.parse(buangNilaiTetap(req.body, before as unknown as Record<string, unknown>));

  // Kontak: akun dewasa tidak boleh kehilangan kontak terakhir (tidak bisa login lagi).
  if (input.email === null && before.email && !before.noHp && !before.primaryGuardianId) {
    throw BadRequest('Email adalah satu-satunya cara Anda masuk. Tambahkan nomor WhatsApp dulu sebelum menghapus email.');
  }
  // Email diubah lewat form biasa (app lama) → diterima, tapi belum terverifikasi.
  const emailChanged = input.email !== undefined && (input.email ?? null) !== (before.email?.toLowerCase() ?? null);
  if (emailChanged && input.email) {
    const other = await prisma.jemaat.findFirst({
      where: { email: { equals: input.email, mode: 'insensitive' }, NOT: { id: jemaatId } },
      select: { id: true },
    });
    if (other) throw Conflict('Email sudah dipakai akun lain. Hubungi admin cabang kalau ini email Anda.');
  }

  // Audit input 2026-11: pilihan pekerjaan & pernikahan harus dari daftar
  // (nilai lama yang sudah tersimpan tetap diterima), dan tanggal pernikahan
  // konsisten dengan status & tanggal lahir.
  if (input.statusPekerjaan && input.statusPekerjaan !== before.statusPekerjaan && !(PEKERJAAN_OPTIONS as readonly string[]).includes(input.statusPekerjaan)) {
    throw BadRequest('Pilih pekerjaan dari daftar yang tersedia.');
  }
  if (input.statusPernikahan && input.statusPernikahan !== before.statusPernikahan && !(PERNIKAHAN_OPTIONS as readonly string[]).includes(input.statusPernikahan)) {
    throw BadRequest('Pilih status pernikahan dari daftar yang tersedia.');
  }
  {
    const status = input.statusPernikahan !== undefined ? input.statusPernikahan : before.statusPernikahan;
    const tglNikah =
      input.tanggalPernikahan !== undefined ? input.tanggalPernikahan : before.tanggalPernikahan?.toISOString().slice(0, 10) ?? null;
    const tglLahir =
      input.tanggalLahir !== undefined ? input.tanggalLahir : before.tanggalLahir?.toISOString().slice(0, 10) ?? null;
    if (tglNikah && (!status || status === 'Single')) {
      if (input.tanggalPernikahan) throw BadRequest('Tanggal pernikahan hanya untuk status Menikah, Janda, Duda, atau Cerai.');
      // Status diubah ke Single → tanggal pernikahan lama dikosongkan.
      input.tanggalPernikahan = null;
    }
    if (tglNikah && tglLahir && input.tanggalPernikahan !== null && selisihTahun(tglLahir, tglNikah) < 15) {
      throw BadRequest('Tanggal pernikahan tidak wajar terhadap tanggal lahir.');
    }
  }

  // Patch 2026-05-22: cabangId boleh di-update langsung (direct-branch-change).
  // Validate cabang exists + active. Pindahkan ke cabang yang sama = no-op (skip).
  let cabangIdToUpdate: string | undefined;
  if (input.cabangId && input.cabangId !== before.cabangId) {
    const targetCabang = await prisma.cabangGereja.findUnique({
      where: { id: input.cabangId },
      select: { id: true, nama: true, isActive: true },
    });
    if (!targetCabang) throw BadRequest('Cabang tujuan tidak ditemukan.');
    if (!targetCabang.isActive) throw BadRequest('Cabang tujuan nonaktif.');
    cabangIdToUpdate = input.cabangId;
  }

  const data: Prisma.JemaatUpdateInput = {
    namaLengkap: input.namaLengkap,
    ...(emailChanged
      ? { email: input.email ?? null, emailVerifiedAt: null, emailSource: input.email ? 'SELF' : null }
      : {}),
    tanggalLahir: input.tanggalLahir ? new Date(input.tanggalLahir) : undefined,
    jenisKelamin: input.jenisKelamin ?? undefined,
    alamat: input.alamat ?? undefined,
    cabang: cabangIdToUpdate ? { connect: { id: cabangIdToUpdate } } : undefined,
    // Pekerjaan & pernikahan: null / '' = kosongkan, undefined = tidak diubah.
    statusPekerjaan: input.statusPekerjaan === undefined ? undefined : input.statusPekerjaan || null,
    // Pekerjaan tanpa kantor (belum bekerja, IRT, pensiunan) → nama kantor dikosongkan.
    namaKantor: ['Belum Bekerja', 'Ibu Rumah Tangga', 'Pensiunan'].includes(input.statusPekerjaan ?? '')
      ? null
      : input.namaKantor === undefined
        ? undefined
        : input.namaKantor || null,
    statusPernikahan: input.statusPernikahan === undefined ? undefined : input.statusPernikahan || null,
    tanggalPernikahan:
      input.tanggalPernikahan === undefined ? undefined : input.tanggalPernikahan ? new Date(input.tanggalPernikahan) : null,
  };
  const updated = await prisma.jemaat.update({ where: { id: jemaatId }, data });

  // Separate audit row untuk branch change supaya ops bisa filter by resource
  // type. Existing self-edit audit tetap capture full before/after.
  if (cabangIdToUpdate) {
    audit(req, {
      action: 'UPDATE',
      resource: 'jemaat_cabang',
      resourceId: updated.id,
      resourceLabel: `Pindah cabang: ${updated.namaLengkap}`,
      before: { cabangId: before.cabangId },
      after: { cabangId: updated.cabangId },
      metadata: {
        kind: 'direct-branch-change-mobile',
        fromCabangId: before.cabangId,
        toCabangId: updated.cabangId,
      },
    });
  }

  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: updated.id,
    resourceLabel: `Self-edit: ${updated.namaLengkap}`,
    before,
    after: updated,
    metadata: { kind: 'self-edit-mobile' },
  });
  res.json({ success: true, data: updated });
});

// ============================================================
// Ganti no HP sendiri — OTP dikirim ke nomor BARU (WhatsApp).
//   POST /admin/me/phone/request-otp { noHp }
//   POST /admin/me/phone/verify      { noHp, kode }
// Memakai OtpVerification purpose ONBOARDING_ADD_NOHP (verifikasi nomor
// baru untuk jemaat yang sudah login) — tanpa migrasi enum.
// ============================================================
const PHONE_OTP_PURPOSE = 'ONBOARDING_ADD_NOHP' as const;

async function assertPhoneFree(jemaatId: string, noHp: string) {
  const me = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { noHp: true } });
  if (me?.noHp === noHp) throw BadRequest('Nomor ini sudah menjadi nomor Anda.');
  const other = await prisma.jemaat.findUnique({ where: { noHp }, select: { id: true, isTamu: true, user: { select: { id: true } } } });
  if (other && other.id !== jemaatId) {
    // Data tamu (tanpa akun) dengan nomor ini → boleh; setelah OTP terverifikasi
    // riwayat tamunya disatukan ke akun ini (lib/tamu-merge.ts setVerifiedPhone).
    if (other.isTamu && !other.user) return;
    throw Conflict('Nomor HP sudah dipakai jemaat lain. Hubungi admin gereja kalau ini nomor Anda.');
  }
}

meRouter.post('/phone/request-otp', otpRequestLimiter, async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const { noHp } = changePhoneRequestSchema.parse(req.body ?? {});
  await assertPhoneFree(jemaatId, noHp);

  const recent = await prisma.otpVerification.findFirst({
    where: { noHp, purpose: PHONE_OTP_PURPOSE, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  const cooldown = Number(process.env.OTP_RESEND_COOLDOWN_SECONDS ?? 60);
  if (recent && Date.now() - recent.createdAt.getTime() < cooldown * 1000) {
    throw BadRequest(`Mohon tunggu ${cooldown} detik sebelum meminta kode baru.`);
  }
  const { row: otpRow, otp } = await createOtp({ noHp }, PHONE_OTP_PURPOSE, { ttlSeconds: otpTtlSeconds('wa'), req, jemaatId });
  try {
    const sent = await sendOtpViaWhatsApp(noHp, otp);
    if (sent.provider) await setOtpProvider(otpRow.id, sent.provider);
  } catch (e) {
    logger.error({ err: e, noHp }, '[me] gagal kirim OTP ganti no HP via WhatsApp');
    await prisma.otpVerification.delete({ where: { id: otpRow.id } }).catch(() => undefined);
    throw ServiceUnavailable(
      'Kode OTP belum bisa dikirim lewat WhatsApp saat ini. Coba lagi beberapa menit lagi.',
      'WHATSAPP_UNAVAILABLE',
    );
  }
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: jemaatId,
    resourceLabel: `Minta kode ganti no HP ke ${noHp.slice(0, 5)}••••${noHp.slice(-3)}`,
    metadata: { kind: 'phone-change-otp-request' },
  });
  res.json({ success: true, message: 'Kode verifikasi dikirim via WhatsApp ke nomor baru.', data: { noHp } });
});

meRouter.post('/phone/verify', authVerifyLimiter, async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const { noHp, kode } = changePhoneVerifySchema.parse(req.body ?? {});
  const record = await prisma.otpVerification.findFirst({
    where: { noHp, purpose: PHONE_OTP_PURPOSE, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!record) throw Unauthorized('Kode tidak ditemukan atau sudah kedaluwarsa. Minta kode baru.');
  const maxAttempts = Number(process.env.OTP_MAX_ATTEMPTS ?? 3);
  if (record.attempts >= maxAttempts) throw Unauthorized('Terlalu banyak percobaan. Minta kode baru.');
  if (!(await verifyOtpHash(kode, record.kodeHash))) {
    await prisma.otpVerification.update({ where: { id: record.id }, data: { attempts: { increment: 1 } } });
    throw Unauthorized('Kode salah.');
  }
  await prisma.otpVerification.update({ where: { id: record.id }, data: { usedAt: new Date() } });

  await assertPhoneFree(jemaatId, noHp);
  const before = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { noHp: true, namaLengkap: true } });
  let merged = 0;
  try {
    ({ merged } = await setVerifiedPhone(jemaatId, noHp));
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode) throw err;
    throw Conflict('Nomor HP sudah dipakai jemaat lain.');
  }
  const updated = { id: jemaatId, noHp };
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: jemaatId,
    resourceLabel: `Ganti no HP sendiri: ${before?.namaLengkap ?? ''}`,
    before: { noHp: before?.noHp ?? null },
    after: { noHp },
    metadata: { kind: 'self-change-phone', tamuDisatukan: merged },
  });
  res.json({
    success: true,
    message: merged
      ? 'Nomor HP berhasil diganti. Riwayat Anda sebagai tamu sudah disatukan ke akun ini. Gunakan nomor baru untuk login berikutnya.'
      : 'Nomor HP berhasil diganti. Gunakan nomor baru untuk login berikutnya.',
    data: updated,
  });
});

// ============================================================
//  Tambah / ubah email sendiri — OTP 6 digit ke email baru
// ============================================================
//   POST /admin/me/email/request-otp { email }
//   POST /admin/me/email/verify      { email, kode }
// Email yang sama dengan email sekarang tapi belum terverifikasi juga boleh
// (verifikasi email lama).
async function assertEmailFree(jemaatId: string, email: string) {
  const me = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { email: true, emailVerifiedAt: true } });
  if (me?.email?.toLowerCase() === email && me.emailVerifiedAt) throw BadRequest('Email ini sudah menjadi email Anda dan sudah terverifikasi.');
  const other = await prisma.jemaat.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, NOT: { id: jemaatId } },
    select: { id: true, isTamu: true },
  });
  if (other) throw Conflict('Email sudah dipakai akun lain. Hubungi admin cabang kalau ini email Anda.');
}

meRouter.post('/email/request-otp', otpRequestLimiter, async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const { email } = changeEmailRequestSchema.parse(req.body ?? {});
  if (isDisposableEmail(email)) throw BadRequest('Gunakan alamat email pribadi (bukan email sementara).');
  await assertEmailFree(jemaatId, email);
  await assertOtpCooldown({ email }, 'ADD_EMAIL');
  const note = await guardEmailSend(email, 'verify');
  const me = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { namaLengkap: true } });
  const ttl = otpTtlSeconds('email');
  const { row, otp } = await createOtp({ email }, 'ADD_EMAIL', { ttlSeconds: ttl, req, jemaatId, provider: 'email' });
  try {
    await sendOtpEmail({ to: email, namaLengkap: me?.namaLengkap ?? 'Jemaat', otp, expiresInMinutes: Math.round(ttl / 60), kind: 'verify' });
  } catch (err) {
    logger.error({ err }, '[me] gagal kirim OTP email');
    await prisma.otpVerification.delete({ where: { id: row.id } }).catch(() => undefined);
    throw ServiceUnavailable('Layanan email sedang gangguan. Coba lagi beberapa menit lagi.', 'EMAIL_UNAVAILABLE');
  }
  res.json({
    success: true,
    message: note ? `Kode verifikasi dikirim ke email. Bila tidak ada di Inbox, cek folder Spam / Promosi. ${note}` : 'Kode verifikasi dikirim ke email. Bila tidak ada di Inbox, cek folder Spam / Promosi.',
    data: { email, expiresIn: ttl },
  });
});

meRouter.post('/email/verify', authVerifyLimiter, async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const { email, kode } = changeEmailVerifySchema.parse(req.body ?? {});
  const { record } = await consumeOtp({ email }, 'ADD_EMAIL', kode);
  if (record.jemaatId !== jemaatId) throw Unauthorized('Kode tidak ditemukan atau sudah kedaluwarsa. Minta kode baru.');
  await assertEmailFree(jemaatId, email).catch((e) => {
    // "sudah terverifikasi" bukan masalah di tahap ini.
    if ((e as { statusCode?: number }).statusCode === 409) throw e;
  });
  const before = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { email: true, namaLengkap: true } });
  let updated;
  try {
    updated = await prisma.jemaat.update({
      where: { id: jemaatId },
      data: { email, emailVerifiedAt: new Date(), emailSource: 'SELF_VERIFIED' },
      select: { id: true, email: true, emailVerifiedAt: true },
    });
  } catch {
    throw Conflict('Email sudah dipakai akun lain.');
  }
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: jemaatId,
    resourceLabel: `${before?.email ? 'Ganti' : 'Tambah'} email sendiri: ${before?.namaLengkap ?? ''}`,
    before: { email: before?.email ?? null },
    after: { email },
    metadata: { kind: 'self-change-email' },
  });
  res.json({ success: true, message: 'Email berhasil diverifikasi.', data: updated });
});

meRouter.post('/foto', flexImageUpload(), async (req, res) => {
  const jemaatId = assertJemaatId(req);
  if (!req.file) {
    throw BadRequest(
      'File foto wajib. Kirim sebagai multipart/form-data dengan field name "foto" (atau "file" / "image").',
    );
  }
  const fotoUrl = await saveProfilePhoto('jemaat', jemaatId, req.file.buffer);
  const updated = await prisma.jemaat.update({
    where: { id: jemaatId },
    data: { fotoUrl },
    select: { id: true, fotoUrl: true },
  });
  audit(req, {
    action: 'UPLOAD_PHOTO',
    resource: 'jemaat',
    resourceId: jemaatId,
    metadata: { kind: 'self-foto-mobile', size: req.file.size },
  });
  res.json({ success: true, data: updated });
});

// ============================================================
//  Stats (streak + summary)
// ============================================================
//
// streakWeeks = jumlah minggu berturut-turut (paling baru → ke belakang) di mana
// jemaat punya ≥ 1 Reservasi status=JOIN. Streak break kalau ada gap (minggu
// kosong) > 1.
//
// Window evaluasi: 52 minggu terakhir (max streak yang ditampilkan = 52).
// ============================================================

function startOfIsoWeek(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  const day = out.getDay(); // 0 = Sunday
  const mondayOffset = (day + 6) % 7;
  out.setDate(out.getDate() - mondayOffset);
  return out;
}

function isoWeekKey(d: Date): string {
  const s = startOfIsoWeek(d);
  return `${s.getFullYear()}-W${String(Math.floor(s.getTime() / (7 * 24 * 60 * 60 * 1000))).slice(-4)}`;
}

meRouter.get('/stats', async (req, res) => {
  const jemaatId = assertJemaatId(req);

  // 1. Streak — kehadiran ibadah 52 minggu terakhir. Hadir = check-in (reservasi
  //    JOIN) ATAU bertugas sebagai pelayan ibadah itu (2026-12, lib/pelayan-hadir.ts).
  const sinceStreak = new Date();
  sinceStreak.setDate(sinceStreak.getDate() - 52 * 7);
  const startOfYear = new Date(new Date().getFullYear(), 0, 1);
  const hadirRows = await ibadahHadirRows({
    jemaatIds: [jemaatId],
    from: startOfYear < sinceStreak ? startOfYear : sinceStreak,
  });
  const joins = hadirRows
    .filter((r) => r.tanggal >= sinceStreak)
    .map((r) => ({ tanggalIbadah: r.tanggal }))
    .sort((a, b) => b.tanggalIbadah.getTime() - a.tanggalIbadah.getTime());

  const weekSet = new Set<string>();
  for (const r of joins) {
    weekSet.add(isoWeekKey(r.tanggalIbadah));
  }
  // Hitung streak: mulai dari minggu ini, hitung berturut-turut ke belakang.
  let streakWeeks = 0;
  let cursor = startOfIsoWeek(new Date());
  for (let i = 0; i < 52; i++) {
    const key = isoWeekKey(cursor);
    if (weekSet.has(key)) {
      streakWeeks += 1;
      cursor = new Date(cursor.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else {
      // Toleransi: kalau minggu ini belum hadir tapi minggu lalu hadir, jangan
      // break streak (counted from start of last hadir week).
      if (streakWeeks > 0) break;
      cursor = new Date(cursor.getTime() - 7 * 24 * 60 * 60 * 1000);
      // boleh 1x skip kalau belum start, untuk handle "minggu ini belum sempat hadir".
      if (i > 0) break;
    }
  }

  // 2. Attended this year (check-in + bertugas sebagai pelayan)
  const attendedThisYear = hadirRows.filter((r) => r.tanggal >= startOfYear).length;

  // 3. Event yang diikuti (terdaftar, status != BATAL) + event yang dilayani.
  const [joinedEvents, servedEvents] = await Promise.all([
    prisma.eventParticipation.findMany({ where: { jemaatId, status: { not: 'BATAL' } }, select: { eventId: true } }),
    eventPelayanRows({ jemaatIds: [jemaatId] }),
  ]);
  const eventsJoined = new Set([...joinedEvents.map((e) => e.eventId), ...servedEvents.map((e) => e.eventId)]).size;

  // 4. Homecell membership count (active)
  const homecellsActive = await prisma.homecellMember.count({
    where: { jemaatId, isActive: true },
  });

  res.json({
    success: true,
    data: {
      streakWeeks,
      attendedThisYear,
      eventsJoined,
      homecellsActive,
      totalAttended: joins.length,
    },
  });
});

// Akses Cepat Beranda (Els App 2.5.3): favorit per kelompok, maks 7, disimpan per akun.
// Kunci fitur ditentukan app (`src/features/quickaccess/catalog.ts`); server hanya memeriksa
// bentuknya — kunci yang tidak dikenal app diabaikan di app.
const QA_KEY = z.string().regex(/^[a-z0-9_-]{1,30}$/);
const QA_LIST = z.array(QA_KEY).max(7);
meRouter.get('/quick-access', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const p = await prisma.quickAccessPref.findUnique({ where: { jemaatId } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    success: true,
    data: { gereja: p?.gereja ?? null, pribadi: p?.pribadi ?? null, hintSeen: !!p?.hintSeenAt, saved: !!p },
  });
});
meRouter.put('/quick-access', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const body = z
    .object({ gereja: QA_LIST.optional(), pribadi: QA_LIST.optional(), hintSeen: z.literal(true).optional() })
    .parse(req.body ?? {});
  const uniq = (a?: string[]) => (a ? [...new Set(a)] : undefined);
  const data = {
    ...(body.gereja ? { gereja: uniq(body.gereja) } : {}),
    ...(body.pribadi ? { pribadi: uniq(body.pribadi) } : {}),
    ...(body.hintSeen ? { hintSeenAt: new Date() } : {}),
  };
  // Mode Simulasi (admin melihat app sebagai jemaat): pilihan jemaat tidak diubah.
  if (currentSimulasi()) {
    const cur = await prisma.quickAccessPref.findUnique({ where: { jemaatId } });
    res.json({ success: true, data: { gereja: body.gereja ?? cur?.gereja ?? null, pribadi: body.pribadi ?? cur?.pribadi ?? null, hintSeen: true, saved: false } });
    return;
  }
  const p = await prisma.quickAccessPref.upsert({ where: { jemaatId }, create: { jemaatId, ...data }, update: data });
  res.json({ success: true, data: { gereja: p.gereja, pribadi: p.pribadi, hintSeen: !!p.hintSeenAt, saved: true } });
});

// GET /admin/me/menu-addon?cabangId= — Menu Add-on Akses Cepat (Els App 2.5.3): menu aktif untuk
// cabang yang sedang dilihat (cabangId dari app) atau cabang jemaat; cabangIds kosong = semua cabang.
meRouter.get('/menu-addon', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const q = typeof req.query.cabangId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.query.cabangId) ? req.query.cabangId : null;
  const cabangId = q ?? (await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { cabangId: true } }))?.cabangId ?? null;
  const rows = await prisma.menuAddon.findMany({
    where: { isActive: true, OR: [{ cabangIds: { isEmpty: true } }, ...(cabangId ? [{ cabangIds: { has: cabangId } }] : [])] },
    orderBy: [{ urutan: 'asc' }, { nama: 'asc' }],
    select: { kode: true, nama: true, ikon: true, url: true, grup: true, tampilDepan: true },
  });
  // Tanpa cache HTTP (dulu max-age=120 → app / web memakai daftar lama setelah admin mengubah / menghapus).
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: rows });
});

// GET /admin/me/year-recap?tahun=2026 — Kilas Balik tahunan (Els App 2.5.3).
// Hanya angka milik jemaat login (lib/year-recap.ts). Tanpa `tahun` = tahun berjalan.
meRouter.get('/year-recap', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const t = Number(req.query.tahun);
  const data = await computeYearRecap(jemaatId, Number.isInteger(t) ? t : undefined);
  if (!data) throw NotFound('Data jemaat tidak ditemukan');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.json({ success: true, data });
});

// ============================================================
//  Scanner endpoints (M7)
// ============================================================
//
// User yang ditandai canScanAttendance=true di event/ibadah pelayanan petugas
// dapat scan QR kode jemaat di endpoint POST /admin/{event,ibadah}/:id/checkin.
// Endpoint ini list semua event/ibadah yang user-nya scanner — mobile pakai
// untuk hint "Anda authorized scanner di X event ini".
// ============================================================

meRouter.get('/scanner-events', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const rows = await prisma.eventPelayananPetugas.findMany({
    where: { jemaatId, canScanAttendance: true },
    include: {
      eventPelayanan: {
        include: {
          pelayanan: { select: { nama: true } },
          event: {
            select: {
              id: true,
              judul: true,
              slug: true,
              tanggalMulai: true,
              tanggalSelesai: true,
              lokasi: true,
              butuhKehadiran: true,
              cabang: { select: { timezone: true } },
            },
          },
        },
      },
      pelayananRole: { select: { nama: true, level: true } },
    },
    orderBy: { eventPelayanan: { event: { tanggalMulai: 'desc' } } },
  });
  // App (semua versi) menyaring `tanggalSelesai >= hari ini (YYYY-MM-DD HP)`. Event satu hari
  // sering tanpa tanggalSelesai (null → tersaring) dan tanggal yang tersimpan sebagai jam lokal
  // (mis. 17:00Z = 00:00 WIB) terbaca sehari lebih awal → kirim hari terakhir event sebagai
  // "YYYY-MM-DD" menurut zona cabang (cadangan: tanggal mulai). (2026-12)
  const lastDay = (ev: { tanggalMulai: Date; tanggalSelesai: Date | null; cabang: { timezone: string | null } | null }) =>
    calendarDateOf(ev.tanggalSelesai ?? ev.tanggalMulai, tzOr(ev.cabang?.timezone)).toISOString().slice(0, 10);
  const data = rows
    .filter((r) => r.eventPelayanan.event.butuhKehadiran)
    .map((r) => ({
      eventId: r.eventPelayanan.event.id,
      judul: r.eventPelayanan.event.judul,
      slug: r.eventPelayanan.event.slug,
      tanggalMulai: r.eventPelayanan.event.tanggalMulai,
      tanggalSelesai: lastDay(r.eventPelayanan.event),
      lokasi: r.eventPelayanan.event.lokasi,
      pelayananNama: r.eventPelayanan.pelayanan.nama,
      role: r.pelayananRole.nama,
      level: r.pelayananRole.level,
    }));
  res.json({ success: true, data });
});

meRouter.get('/scanner-ibadah', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const rows = await prisma.ibadahPelayananPetugas.findMany({
    where: { jemaatId, canScanAttendance: true },
    include: {
      ibadahPelayanan: {
        include: {
          pelayanan: { select: { nama: true } },
          ibadah: {
            select: {
              id: true,
              nama: true,
              cabangId: true,
              tipeJadwal: true,
              mingguKe: true,
              hari: true,
              jamMulai: true,
              jamSelesai: true,
              lokasi: true,
              kategoriIbadah: { select: { nama: true } },
            },
          },
        },
      },
      pelayananRole: { select: { nama: true, level: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Dedupe by ibadahId (banyak link via pelayanan berbeda)
  const seen = new Set<string>();
  const data: unknown[] = [];
  for (const r of rows) {
    const ib = r.ibadahPelayanan.ibadah;
    if (seen.has(ib.id)) continue;
    seen.add(ib.id);
    data.push({
      ibadahId: ib.id,
      nama: ib.nama,
      cabangId: ib.cabangId,
      tipeJadwal: ib.tipeJadwal,
      hari: ib.hari,
      jamMulai: ib.jamMulai,
      jamSelesai: ib.jamSelesai,
      lokasi: ib.lokasi,
      kategori: ib.kategoriIbadah.nama,
      pelayananNama: r.ibadahPelayanan.pelayanan.nama,
      role: r.pelayananRole.nama,
      level: r.pelayananRole.level,
    });
  }
  res.json({ success: true, data });
});

// ============================================================
//  Homecell managed (M9)
// ============================================================

// ============================================================
//  Group membership — list group yg current jemaat ikut (module 23)
// ============================================================
// Untuk mobile "My Groups" tab: group aktif tempat saya anggota aktif ATAU PIC.
// `isPic` = saya PIC group tsb.
meRouter.get('/group-membership', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const groupInclude = {
    cabang: { select: { id: true, nama: true } },
    picJemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
    _count: { select: { members: { where: { isActive: true } } } },
  } as const;
  const [memberships, picGroups] = await Promise.all([
    prisma.groupMember.findMany({
      where: { jemaatId, isActive: true },
      include: { group: { include: groupInclude } },
      orderBy: { tanggalBergabung: 'desc' },
    }),
    // Group yang saya pimpin (PIC) tapi belum tercatat sebagai anggota —
    // mis. group lama sebelum PIC otomatis jadi anggota.
    prisma.group.findMany({
      where: { picJemaatId: jemaatId, isActive: true, members: { none: { jemaatId, isActive: true } } },
      include: groupInclude,
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const data = [
    ...picGroups.map((g) => ({
      membershipId: `pic-${g.id}`,
      tanggalBergabung: g.createdAt,
      isPic: true,
      group: { ...g, memberCount: g._count.members },
    })),
    ...memberships
      .filter((m) => m.group.isActive)
      .map((m) => ({
        membershipId: m.id,
        tanggalBergabung: m.tanggalBergabung,
        isPic: m.group.picJemaatId === jemaatId,
        group: { ...m.group, memberCount: m.group._count.members },
      })),
  ];
  res.json({ success: true, data });
});

meRouter.get('/homecell-managed', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const data = await prisma.homecell.findMany({
    where: { picJemaatId: jemaatId, isActive: true },
    include: {
      area: { select: { id: true, nama: true, cabang: { select: { id: true, nama: true } } } },
      _count: { select: { members: { where: { isActive: true } } } },
    },
    orderBy: { nama: 'asc' },
  });
  res.json({ success: true, data: data.map((r) => ({ ...r, memberCount: r._count.members })) });
});

// PIC area mengubah nama & deskripsi area dari app.
meRouter.patch('/homecell-area/:id', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = meUpdateHomecellAreaSchema.parse(req.body ?? {});
  const before = await prisma.homecellArea.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Zona tidak ditemukan');
  // Admin Role Access Homecell (tulis) boleh juga — tanpa jalan pintas Fulltimer.
  if (before.picJemaatId !== jemaatId && !(await homecellAdmin(req, 'write'))) {
    throw Forbidden('Hanya PIC zona ini yang dapat mengubahnya.');
  }
  try {
    const updated = await prisma.homecellArea.update({
      where: { id: before.id },
      data: {
        ...(input.nama !== undefined ? { nama: input.nama } : {}),
        ...(input.deskripsi !== undefined ? { deskripsi: input.deskripsi } : {}),
      },
      select: { id: true, nama: true, deskripsi: true },
    });
    audit(req, {
      action: 'UPDATE',
      resource: 'homecell_area',
      resourceId: updated.id,
      resourceLabel: `Area ${updated.nama} (app)`,
      before,
      after: updated,
    });
    res.json({ success: true, data: updated });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw Conflict('Nama area sudah dipakai di cabang ini.');
    throw e;
  }
});

meRouter.get('/homecell-area-managed', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  // Zona yang user-nya PIC atau pastor (pastor bisa memegang banyak zona).
  const data = await prisma.homecellArea.findMany({
    where: { isActive: true, OR: [{ picJemaatId: jemaatId }, { pastors: { some: { jemaatId } } }] },
    include: {
      cabang: { select: { id: true, nama: true } },
      picJemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
      _count: { select: { homecells: true } },
    },
    orderBy: { nama: 'asc' },
  });
  const stats = await zoneStats(data.map((a) => a.id));
  res.json({
    success: true,
    data: data.map(({ picJemaat, ...r }) => ({
      ...r,
      homecellCount: r._count.homecells,
      // 2.4.6: app membedakan PIC (boleh ubah zona) dan pastor (lihat saja).
      myRole: r.picJemaatId === jemaatId ? 'PIC' : 'PASTOR',
      // 2.4.9: kartu zona di Beranda (field baru — app lama mengabaikan).
      zoneLeader: picJemaat,
      stats: stats.get(r.id) ?? { homecells: 0, members: 0, met7: 0, notMet14: 0, noSchedule: 0 },
    })),
  });
});

/**
 * Ringkasan zona untuk kartu Beranda (homecell aktif saja):
 *   homecells  jumlah homecell aktif
 *   members    anggota aktif di homecell-homecell tsb
 *   met7       homecell yang bertemu (ada kehadiran) dalam 7 hari terakhir
 *   notMet14   homecell yang belum bertemu > 14 hari (atau belum pernah)
 *   noSchedule homecell tanpa jadwal pertemuan mendatang
 */
async function zoneStats(areaIds: string[]) {
  const out = new Map<string, { homecells: number; members: number; met7: number; notMet14: number; noSchedule: number }>();
  if (!areaIds.length) return out;
  const hcs = await prisma.homecell.findMany({
    where: { areaId: { in: areaIds }, isActive: true },
    select: { id: true, areaId: true, _count: { select: { members: { where: { isActive: true } } } } },
  });
  const ids = hcs.map((h) => h.id);
  const today = todayWib();
  const [lastMap, upcoming] = await Promise.all([
    getLastMeetingMap(ids),
    ids.length
      ? prisma.homecellSchedule.groupBy({ by: ['homecellId'], where: { homecellId: { in: ids }, tanggal: { gte: today } } })
      : Promise.resolve([] as { homecellId: string }[]),
  ]);
  const hasUpcoming = new Set(upcoming.map((u) => u.homecellId));
  for (const id of areaIds) out.set(id, { homecells: 0, members: 0, met7: 0, notMet14: 0, noSchedule: 0 });
  for (const h of hcs) {
    const s = out.get(h.areaId)!;
    s.homecells++;
    s.members += h._count.members;
    const ago = lastMap.get(h.id)?.lastMeetingDaysAgo ?? null;
    // Nama field tetap (met7 / notMet14) untuk app lama; angkanya dari app-rules.
    if (ago !== null && ago <= ZONE_MET_DAYS - 1) s.met7++;
    if (ago === null || ago > ZONE_NOT_MET_DAYS) s.notMet14++;
    if (!hasUpcoming.has(h.id)) s.noSchedule++;
  }
  return out;
}

/**
 * Kalender (2.4.9) — data tambahan untuk layar Kalender app:
 *   GET /admin/me/calendar-extra?from=YYYY-MM-DD&to=YYYY-MM-DD   (maks 62 hari)
 *
 *   birthdays : ulang tahun (berulang tiap tahun) dari
 *               - anggota & PIC homecell yang saya ikuti / pimpin   (source HOMECELL)
 *               - anggota homecell di zona yang saya pimpin / gembalakan (ZONA)
 *               - rekan pelayanan (ministry) di cabang home saya   (MINISTRY)
 *               Mengikuti Privasi jemaat: "Ulang tahun" harus boleh dilihat;
 *               usia hanya bila "Tanggal lahir" juga boleh dilihat.
 *               Keluarga tidak dikirim (app sudah punya dari /family).
 *   meetings  : pertemuan homecell saya + homecell di zona saya dalam rentang.
 */
const ymdRe = /^\d{4}-\d{2}-\d{2}$/;
meRouter.get('/calendar-extra', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const q = req.query as Record<string, string | undefined>;
  if (!q.from || !q.to || !ymdRe.test(q.from) || !ymdRe.test(q.to)) throw BadRequest('from & to wajib (YYYY-MM-DD).');
  const from = new Date(`${q.from}T00:00:00.000Z`);
  const to = new Date(`${q.to}T00:00:00.000Z`);
  if (to < from || to.getTime() - from.getTime() > 62 * 86_400_000) throw BadRequest('Rentang maksimal 62 hari.');

  const [me, memberOf, ledHc, ledAreas, myMinistries] = await Promise.all([
    prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { cabangId: true } }),
    prisma.homecellMember.findMany({
      where: { jemaatId, isActive: true, homecell: { isActive: true } },
      select: { homecellId: true },
    }),
    prisma.homecell.findMany({ where: { picJemaatId: jemaatId, isActive: true }, select: { id: true } }),
    prisma.homecellArea.findMany({
      where: { isActive: true, OR: [{ picJemaatId: jemaatId }, { pastors: { some: { jemaatId } } }] },
      select: { id: true },
    }),
    prisma.jemaatPelayanan.findMany({
      where: { jemaatId, isActive: true, pelayanan: { isActive: true } },
      select: { pelayananId: true, pelayanan: { select: { nama: true } } },
    }),
  ]);

  const myHcIds = [...new Set([...memberOf.map((m) => m.homecellId), ...ledHc.map((h) => h.id)])];
  const zoneHc = ledAreas.length
    ? await prisma.homecell.findMany({ where: { areaId: { in: ledAreas.map((a) => a.id) }, isActive: true }, select: { id: true } })
    : [];
  const zoneHcIds = zoneHc.map((h) => h.id).filter((id) => !myHcIds.includes(id));
  const allHcIds = [...myHcIds, ...zoneHcIds];

  const personSel = { id: true, namaLengkap: true, fotoUrl: true, tanggalLahir: true } as const;
  const activePerson = { isActive: true, isTamu: false, dataPurgedAt: null, tanggalLahir: { not: null } } as const;
  const [hcRows, ministryRows, meetings] = await Promise.all([
    allHcIds.length
      ? prisma.homecell.findMany({
          where: { id: { in: allHcIds } },
          select: {
            id: true,
            nama: true,
            picJemaat: { select: personSel },
            members: { where: { isActive: true, jemaat: activePerson }, select: { jemaat: { select: personSel } } },
          },
        })
      : Promise.resolve([]),
    myMinistries.length && me?.cabangId
      ? prisma.jemaatPelayanan.findMany({
          where: {
            pelayananId: { in: myMinistries.map((m) => m.pelayananId) },
            isActive: true,
            jemaat: { ...activePerson, cabangId: me.cabangId },
          },
          select: { pelayanan: { select: { nama: true } }, jemaat: { select: personSel } },
        })
      : Promise.resolve([]),
    allHcIds.length
      ? prisma.homecellSchedule.findMany({
          where: { homecellId: { in: allHcIds }, tanggal: { gte: from, lte: to } },
          orderBy: [{ tanggal: 'asc' }, { jamMulai: 'asc' }],
          select: { id: true, tanggal: true, jamMulai: true, jamSelesai: true, lokasi: true, homecell: { select: { id: true, nama: true } } },
        })
      : Promise.resolve([]),
  ]);

  // Kumpulkan orang + sumber (satu orang bisa dari beberapa sumber).
  type P = { id: string; namaLengkap: string; fotoUrl: string | null; tanggalLahir: Date | null };
  const people = new Map<string, { p: P; sources: Set<string>; context: Set<string> }>();
  const addP = (p: P | null | undefined, source: string, context: string) => {
    if (!p || p.id === jemaatId || !p.tanggalLahir) return;
    const cur = people.get(p.id) ?? { p, sources: new Set<string>(), context: new Set<string>() };
    cur.sources.add(source);
    cur.context.add(context);
    people.set(p.id, cur);
  };
  const zoneSet = new Set(zoneHcIds);
  for (const h of hcRows) {
    const src = zoneSet.has(h.id) ? 'ZONA' : 'HOMECELL';
    addP(h.picJemaat, src, h.nama);
    for (const m of h.members) addP(m.jemaat, src, h.nama);
  }
  for (const r of ministryRows) addP(r.jemaat, 'MINISTRY', r.pelayanan.nama);

  // Rentang tanggal (bulan-hari) yang diminta → set "MM-DD" + tahunnya.
  const wanted = new Map<string, string>(); // MM-DD → YYYY-MM-DD
  for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86_400_000)) {
    wanted.set(d.toISOString().slice(5, 10), d.toISOString().slice(0, 10));
  }
  // Lahir 29 Februari → dirayakan 28 Februari di tahun bukan kabisat.
  const mdOf = (d: Date) => {
    const md = d.toISOString().slice(5, 10);
    return md === '02-29' && !wanted.has(md) ? '02-28' : md;
  };
  const candidates = [...people.values()].filter((x) => wanted.has(mdOf(x.p.tanggalLahir!)));
  const gate = await privacyGate(jemaatId, candidates.map((x) => x.p.id));

  const birthdays = candidates
    .filter((x) => gate.can(x.p.id, 'ulangTahun'))
    .map((x) => {
      const lahir = x.p.tanggalLahir!;
      const date = wanted.get(mdOf(lahir))!;
      const age = Number(date.slice(0, 4)) - lahir.getUTCFullYear();
      // Prioritas sumber untuk label: HOMECELL > ZONA > MINISTRY.
      const order = ['HOMECELL', 'ZONA', 'MINISTRY'];
      return {
        jemaatId: x.p.id,
        nama: x.p.namaLengkap,
        fotoUrl: x.p.fotoUrl,
        date,
        age: gate.can(x.p.id, 'tanggalLahir') && age > 0 ? age : null,
        source: order.find((o) => x.sources.has(o))!,
        context: [...x.context].slice(0, 2).join(', '),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.nama.localeCompare(b.nama));

  res.json({
    success: true,
    data: {
      birthdays,
      meetings: meetings.map((m) => ({
        id: m.id,
        date: m.tanggal.toISOString().slice(0, 10),
        jamMulai: m.jamMulai,
        jamSelesai: m.jamSelesai,
        lokasi: m.lokasi,
        homecellId: m.homecell.id,
        homecellNama: m.homecell.nama,
        scope: zoneSet.has(m.homecell.id) ? 'ZONA' : 'MINE',
        canManage: ledHc.some((h) => h.id === m.homecell.id),
      })),
    },
  });
});

/**
 * Zona saya (2.4.6) — zona dari homecell yang saya ikuti (anggota aktif / PIC
 * homecell), untuk SEMUA jemaat. Hanya lihat: nama, cabang, PIC, pastor, dan
 * daftar homecell aktif di zona itu.
 *   GET /admin/me/zona-saya
 */
meRouter.get('/zona-saya', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  res.json({ success: true, data: await zonaOf(jemaatId) });
});

/**
 * Zona anggota keluarga saya (bukan tamu) — tab per anggota di halaman Zona
 * app 2.5.1 (2026-11). Bentuk zona sama dengan /zona-saya; `isMine` = homecell
 * anggota keluarga itu.
 *   GET /admin/me/zona-keluarga
 */
meRouter.get('/zona-keluarga', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const fam = await familyMembersNonGuest(jemaatId);
  const data = [];
  for (const f of fam) {
    data.push({ jemaat: { id: f.id, namaLengkap: f.namaLengkap, fotoUrl: f.fotoUrl }, relasi: f.relasi, zonas: await zonaOf(f.id) });
  }
  res.json({ success: true, data });
});

async function zonaOf(jemaatId: string) {
  const [memberOf, ledHc] = await Promise.all([
    prisma.homecellMember.findMany({
      where: { jemaatId, isActive: true, homecell: { isActive: true } },
      select: { homecellId: true, homecell: { select: { areaId: true } } },
    }),
    prisma.homecell.findMany({ where: { picJemaatId: jemaatId, isActive: true }, select: { id: true, areaId: true } }),
  ]);
  const myHc = new Set([...memberOf.map((m) => m.homecellId), ...ledHc.map((h) => h.id)]);
  const areaIds = [...new Set([...memberOf.map((m) => m.homecell.areaId), ...ledHc.map((h) => h.areaId)])];
  if (!areaIds.length) return [];
  const areas = await prisma.homecellArea.findMany({
    where: { id: { in: areaIds }, isActive: true },
    orderBy: { nama: 'asc' },
    select: {
      id: true,
      nama: true,
      deskripsi: true,
      cabang: { select: { id: true, nama: true } },
      picJemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
      pastors: { orderBy: { createdAt: 'asc' }, select: { jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } } } },
      homecells: {
        where: { isActive: true },
        orderBy: { nama: 'asc' },
        select: {
          id: true,
          nama: true,
          hari: true,
          jam: true,
          kategori: true,
          usiaMin: true,
          usiaMax: true,
          picJemaat: { select: { id: true, namaLengkap: true } },
          _count: { select: { members: { where: { isActive: true } } } },
        },
      },
    },
  });
  return areas.map(({ pastors, homecells, ...a }) => ({
    ...a,
    pastors: pastors.map((p) => p.jemaat),
    homecellCount: homecells.length,
    homecells: homecells.map(({ _count, ...h }) => ({ ...h, memberCount: _count.members, isMine: myHc.has(h.id) })),
  }));
}

// ============================================================
//  Family management (M5, auto-verify)
// ============================================================

meRouter.get('/family', async (req, res) => {
  const jemaatId = assertJemaatId(req);

  const jemaatSelect = {
    id: true,
    namaLengkap: true,
    noHp: true,
    kode: true,
    fotoUrl: true,
    tanggalLahir: true,
    jenisKelamin: true,
    cabang: { select: { id: true, nama: true } },
    primaryGuardianId: true,
  } as const;

  // 1) Direct relations — row di JemaatRelasi where jemaatId = self.
  const directRows = await prisma.jemaatRelasi.findMany({
    where: { jemaatId },
    orderBy: { createdAt: 'desc' },
    include: {
      tipeRelasi: { select: { id: true, nama: true } },
      jemaatTerkait: { select: jemaatSelect },
    },
  });

  // 2) Transitive via spouse — kalau salah satu direct row itu pasangan
  //    (Suami/Istri), ambil relasi milik pasangan tsb supaya user bisa lihat
  //    anak/orang tua pasangan tanpa harus manual re-link.
  //    Contoh: W add C1,C2 sebagai Anak. W add H sebagai Suami. Login H:
  //    direct = [W (Istri)], viaSpouse = [C1 (Anak via W), C2 (Anak via W)].
  const spouseRows = directRows.filter((r) =>
    r.tipeRelasi.nama === 'Suami' || r.tipeRelasi.nama === 'Istri',
  );

  type SpouseRelExtra = {
    id: string;
    tipeRelasi: { id: string; nama: string };
    createdAt: Date;
    jemaatTerkait: {
      id: string;
      namaLengkap: string;
      noHp: string | null;
      kode: string | null;
      fotoUrl: string | null;
      tanggalLahir: Date | null;
      jenisKelamin: 'L' | 'P' | null;
      cabang: { id: string; nama: string } | null;
      primaryGuardianId: string | null;
    };
    _viaSpouse: { id: string; namaLengkap: string };
  };

  let viaSpouseRows: SpouseRelExtra[] = [];
  if (spouseRows.length > 0) {
    const directTargetIds = new Set(directRows.map((r) => r.jemaatTerkaitId));
    directTargetIds.add(jemaatId); // exclude self

    for (const sRow of spouseRows) {
      const spouseId = sRow.jemaatTerkaitId;
      const spouseFamily = await prisma.jemaatRelasi.findMany({
        where: {
          jemaatId: spouseId,
          NOT: { jemaatTerkaitId: { in: Array.from(directTargetIds) } },
          // Hanya include yg relevan sbg keluarga inti extended: anak, ortu,
          // saudara. Skip lain-lain (Suami/Istri lain, Wali, Lainnya)
          // supaya list tidak bocor kontak yg tidak related.
          tipeRelasi: {
            nama: {
              in: [
                'Anak Laki-Laki',
                'Anak Perempuan',
                'Ayah',
                'Ibu',
                'Saudara Kandung',
              ],
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        include: {
          tipeRelasi: { select: { id: true, nama: true } },
          jemaatTerkait: { select: jemaatSelect },
        },
      });

      for (const r of spouseFamily) {
        // Guard against duplicate: kalau anak sudah muncul via spouse A,
        // jangan re-tambah via spouse B (rare tapi mungkin edge case).
        if (directTargetIds.has(r.jemaatTerkaitId)) continue;
        directTargetIds.add(r.jemaatTerkaitId);
        viaSpouseRows.push({
          id: r.id,
          tipeRelasi: r.tipeRelasi,
          createdAt: r.createdAt,
          jemaatTerkait: r.jemaatTerkait,
          _viaSpouse: {
            id: sRow.jemaatTerkait.id,
            namaLengkap: sRow.jemaatTerkait.namaLengkap,
          },
        });
      }
    }
  }

  const directData = directRows.map((r) => ({
    id: r.id,
    role: tipeNamaToBroadRole(r.tipeRelasi.nama),
    tipeRelasi: r.tipeRelasi,
    isVerified: true,
    viaSpouse: null as null | { id: string; namaLengkap: string },
    createdAt: r.createdAt,
    jemaat: {
      ...r.jemaatTerkait,
      isDependent: r.jemaatTerkait.primaryGuardianId === jemaatId,
    },
  }));

  const spouseData = viaSpouseRows.map((r) => ({
    id: r.id,
    role: tipeNamaToBroadRole(r.tipeRelasi.nama),
    tipeRelasi: r.tipeRelasi,
    isVerified: true,
    viaSpouse: r._viaSpouse,
    createdAt: r.createdAt,
    jemaat: {
      ...r.jemaatTerkait,
      // Note: isDependent hanya true kalau primary guardian = self.
      // Untuk anak-via-pasangan, primaryGuardian biasanya pasangan, jadi false.
      isDependent: r.jemaatTerkait.primaryGuardianId === jemaatId,
    },
  }));

  // Privasi: no HP & tanggal lahir anggota keluarga dewasa mengikuti
  // pengaturan mereka (anak & tanggungan selalu terlihat oleh orang tua/wali).
  const all = [...directData, ...spouseData];
  const gate = await privacyGate(jemaatId, all.map((r) => r.jemaat.id));
  const data = all.map((r) => ({
    ...r,
    jemaat: {
      ...r.jemaat,
      noHp: gate.can(r.jemaat.id, 'noHp') ? r.jemaat.noHp : null,
      tanggalLahir: gate.can(r.jemaat.id, 'tanggalLahir') ? r.jemaat.tanggalLahir : null,
    },
  }));
  res.json({ success: true, data });
});

/**
 * Menambah jemaat berakun → permintaan yang harus disetujui (2.4.7).
 * App baru (header X-Family-Request: 1) menerima { status: 'PENDING' }.
 * App lama tidak mengenal status itu → kirim sebagai pesan (success:false)
 * supaya yang tampil "Permintaan terkirim…", bukan "berhasil ditambahkan".
 */
async function respondFamilyLink(
  req: Request,
  res: Response,
  jemaatId: string,
  targetId: string,
  input: { role?: FamilyRole; tipeRelasiId?: string },
  via: FamilyVia,
) {
  // Sementara (sampai Els App 2.4.7 rilis & menu persetujuan tersedia di semua HP):
  // persetujuan dimatikan → langsung terhubung seperti sebelumnya. Aktifkan dengan
  // env FAMILY_APPROVAL_ENABLED=true lalu restart core-api.
  if (process.env.FAMILY_APPROVAL_ENABLED !== 'true') {
    const link = await upsertJemaatRelasi(jemaatId, targetId, input);
    const t = await prisma.jemaat.findUnique({ where: { id: targetId }, select: { id: true, namaLengkap: true, kode: true } });
    audit(req, {
      action: 'CREATE',
      resource: 'jemaat_relasi',
      resourceId: link.id,
      resourceLabel: `${link.tipeRelasi.nama} ↔ ${t?.namaLengkap ?? targetId}`,
      metadata: { kind: `family-link-${via.toLowerCase()}`, via: via.toLowerCase(), tipe: link.tipeRelasi.nama },
    });
    res.status(201).json({ success: true, data: { ...link, target: t, status: 'LINKED' } });
    return;
  }
  const r = await createFamilyLinkRequest(jemaatId, targetId, input, via);
  const target = { id: r.target.id, namaLengkap: r.target.namaLengkap, kode: r.target.kode };
  if (r.status === 'LINKED') {
    audit(req, {
      action: 'CREATE',
      resource: 'jemaat_relasi',
      resourceId: r.link.id,
      resourceLabel: `${r.link.tipeRelasi.nama} ↔ ${target.namaLengkap}`,
      metadata: { kind: 'family-link-guardian', via, tipe: r.link.tipeRelasi.nama },
    });
    res.status(201).json({ success: true, data: { ...r.link, target, status: 'LINKED' } });
    return;
  }
  audit(req, {
    action: 'CREATE',
    resource: 'family_link_request',
    resourceId: r.requestId,
    resourceLabel: `Permintaan keluarga: ${r.tipe.nama} ↔ ${target.namaLengkap}`,
    metadata: { via, tipe: r.tipe.nama, viaGuardian: r.viaGuardian },
  });
  if (supportsFamilyRequest(req)) {
    res.status(201).json({
      success: true,
      data: { status: 'PENDING', requestId: r.requestId, target, tipeRelasi: r.tipe, viaGuardian: r.viaGuardian, message: r.message },
    });
    return;
  }
  res.status(202).json({ success: false, error: { code: 'FAMILY_REQUEST_SENT', message: r.message } });
}

// ---- Permintaan hubungan keluarga (2.4.7)
meRouter.get('/family/requests', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  res.json({ success: true, data: await listFamilyLinkRequests(jemaatId) });
});

meRouter.post('/family/requests/:id/approve', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  if (!UUID_RE_FAMILY.test(req.params.id)) throw NotFound('Permintaan tidak ditemukan.');
  const r = await approveFamilyLinkRequest(req.params.id, jemaatId);
  audit(req, {
    action: 'UPDATE',
    resource: 'family_link_request',
    resourceId: r.id,
    resourceLabel: `Setujui keluarga: ${r.requester.namaLengkap} → ${r.target.namaLengkap} (${r.tipeRelasi.nama})`,
  });
  res.json({ success: true, data: { id: r.id, status: 'APPROVED' } });
});

meRouter.post('/family/requests/:id/reject', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  if (!UUID_RE_FAMILY.test(req.params.id)) throw NotFound('Permintaan tidak ditemukan.');
  const { reason } = z.object({ reason: z.string().trim().max(300).optional() }).parse(req.body ?? {});
  const r = await rejectFamilyLinkRequest(req.params.id, jemaatId, reason || null);
  audit(req, {
    action: 'UPDATE',
    resource: 'family_link_request',
    resourceId: r.id,
    resourceLabel: `Tolak keluarga: ${r.requester.namaLengkap} → ${r.target.namaLengkap}`,
  });
  res.json({ success: true, data: { id: r.id, status: 'REJECTED' } });
});

meRouter.delete('/family/requests/:id', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  if (!UUID_RE_FAMILY.test(req.params.id)) throw NotFound('Permintaan tidak ditemukan.');
  await cancelFamilyLinkRequest(req.params.id, jemaatId);
  audit(req, { action: 'UPDATE', resource: 'family_link_request', resourceId: req.params.id, resourceLabel: 'Batalkan permintaan keluarga' });
  res.json({ success: true, data: { id: req.params.id, status: 'CANCELLED' } });
});

const UUID_RE_FAMILY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

meRouter.post('/family/link-by-kode', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = linkFamilyByKodeSchema.parse(req.body);
  const target = await prisma.jemaat.findUnique({
    where: { kode: input.kode },
    select: { id: true, namaLengkap: true, kode: true, isActive: true },
  });
  if (!target) throw NotFound(`Kode jemaat "${input.kode}" tidak ditemukan.`);
  // Inactive (self-deactivated) jemaat tidak boleh di-link sebagai family.
  if (!target.isActive) {
    throw BadRequest(`Jemaat "${target.namaLengkap}" sudah nonaktif. Hubungi admin.`);
  }
  if (target.id === jemaatId) throw BadRequest('Tidak bisa link diri sendiri.');
  await respondFamilyLink(req, res, jemaatId, target.id, input, 'KODE');
});

meRouter.post('/family/link-by-phone', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = linkFamilyByPhoneSchema.parse(req.body);
  const target = await prisma.jemaat.findUnique({
    where: { noHp: input.noHp },
    select: { id: true, namaLengkap: true, noHp: true, isActive: true },
  });
  if (!target) throw NotFound(`No HP "${input.noHp}" tidak ditemukan.`);
  if (!target.isActive) {
    throw BadRequest(`Jemaat "${target.namaLengkap}" sudah nonaktif. Hubungi admin.`);
  }
  if (target.id === jemaatId) throw BadRequest('Tidak bisa link diri sendiri.');
  await respondFamilyLink(req, res, jemaatId, target.id, input, 'PHONE');
});

/**
 * Cari jemaat untuk ditambahkan sebagai keluarga.
 *  - Ada "@"            → email, harus persis (tidak peka huruf besar/kecil).
 *  - Nomor (≥ 8 digit)  → no HP, harus persis (dinormalisasi ke +62…).
 *  - Selain itu         → nama, cocok sebagian (min. 3 huruf).
 * Hasil hanya nama, foto, kode, cabang — kontak tidak pernah dikirim.
 */
meRouter.get('/family/search', familySearchLimiter, async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const q = z.object({ q: z.string().trim().max(120) }).parse(req.query).q;
  const digits = q.replace(/[\s\-().+]/g, '');
  let mode: 'email' | 'phone' | 'nama';
  let where: Prisma.JemaatWhereInput;
  if (q.includes('@')) {
    mode = 'email';
    where = { email: { equals: q.toLowerCase(), mode: 'insensitive' } };
  } else if (/^\d{8,}$/.test(digits)) {
    mode = 'phone';
    const e164 = normalizePhoneNumber(q);
    if (!e164) {
      res.json({ success: true, data: { mode, items: [] } });
      return;
    }
    where = { noHp: e164 };
  } else {
    mode = 'nama';
    if (q.length < 3) throw BadRequest('Ketik minimal 3 huruf nama.');
    where = { namaLengkap: { contains: q, mode: 'insensitive' } };
  }
  const [found, linked] = await Promise.all([
    prisma.jemaat.findMany({
      where: { ...where, isActive: true, isTamu: false, id: { not: jemaatId } },
      orderBy: { namaLengkap: 'asc' },
      take: 20,
      select: { id: true, namaLengkap: true, kode: true, fotoUrl: true, jenisKelamin: true, cabang: { select: { nama: true } } },
    }),
    prisma.jemaatRelasi.findMany({ where: { jemaatId }, select: { jemaatTerkaitId: true } }),
  ]);
  // Privasi → "Bisa dicari lewat nomor HP atau email": yang mematikannya tidak
  // muncul saat dicari dengan nomor HP / email (tetap bisa lewat nama atau kode).
  const hidden = mode === 'nama' ? new Set<string>() : await notDiscoverableByPhone(found.map((r) => r.id));
  const rows = found.filter((r) => !hidden.has(r.id));
  const sudah = new Set(linked.map((l) => l.jemaatTerkaitId));
  const pend = await prisma.familyLinkRequest.findMany({
    where: { requesterId: jemaatId, status: 'PENDING', targetId: { in: rows.map((r) => r.id) } },
    select: { targetId: true },
  });
  const menunggu = new Set(pend.map((p) => p.targetId));
  res.json({
    success: true,
    data: {
      mode,
      items: rows.map(({ cabang, ...j }) => ({ ...j, cabang: cabang.nama, alreadyLinked: sudah.has(j.id), pendingRequest: menunggu.has(j.id) })),
    },
  });
});

meRouter.post('/family/link-by-id', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = linkFamilyByIdSchema.parse(req.body);
  const target = await prisma.jemaat.findUnique({
    where: { id: input.jemaatId },
    select: { id: true, namaLengkap: true, kode: true, isActive: true, isTamu: true },
  });
  if (!target || target.isTamu) throw NotFound('Jemaat tidak ditemukan.');
  if (!target.isActive) {
    throw BadRequest(`Jemaat "${target.namaLengkap}" sudah nonaktif. Hubungi admin.`);
  }
  if (target.id === jemaatId) throw BadRequest('Tidak bisa link diri sendiri.');
  await respondFamilyLink(req, res, jemaatId, target.id, input, 'SEARCH');
});

meRouter.post('/family/register-new', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = registerFamilyNewSchema.parse(req.body);
  const me = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    select: { cabangId: true, namaLengkap: true },
  });
  if (!me) throw NotFound('Jemaat current tidak ditemukan');

  const cabangId = input.cabangId ?? me.cabangId;
  const cabang = await prisma.cabangGereja.findUnique({
    where: { id: cabangId },
    select: { isActive: true },
  });
  if (!cabang?.isActive) throw BadRequest('Cabang tidak valid.');

  // Nomor HP milik data tamu (pernah dibawa ke event/ibadah) dengan nama mirip →
  // data tamu itu yang dijadikan anggota (riwayatnya tetap), bukan akun baru.
  let tamuBase: { id: string; kode: string | null } | null = null;
  if (input.noHp) {
    const existing = await prisma.jemaat.findUnique({
      where: { noHp: input.noHp },
      select: { id: true, isActive: true, isTamu: true, namaLengkap: true, kode: true },
    });
    if (existing?.isTamu) {
      const sama = Math.max(nameSimilarity(input.namaLengkap, existing.namaLengkap), nameSimilarity(existing.namaLengkap, input.namaLengkap));
      if (sama < 0.7) {
        throw Conflict('Nomor HP ini tercatat sebagai data tamu atas nama lain. Periksa kembali nomornya, atau hubungi admin cabang.');
      }
      tamuBase = { id: existing.id, kode: existing.kode };
    } else if (existing) {
      if (!existing.isActive) {
        throw Conflict(
          'Nomor HP sudah terdaftar tapi statusnya nonaktif. Hubungi admin cabang untuk reaktivasi.',
        );
      }
      throw Conflict('Nomor HP sudah terdaftar sebagai jemaat — hubungkan lewat Tambah Keluarga → cari dengan nomor HP.');
    }
  }
  if (input.email) {
    if (isDisposableEmail(input.email)) throw BadRequest('Gunakan alamat email pribadi (bukan email sementara).');
    const owner = await prisma.jemaat.findFirst({
      where: { email: { equals: input.email, mode: 'insensitive' }, NOT: tamuBase ? { id: tamuBase.id } : undefined },
      select: { id: true },
    });
    if (owner) throw Conflict('Email sudah dipakai jemaat lain — hubungkan lewat Tambah Keluarga → cari, atau gunakan email lain.');
  }

  const kode =
    tamuBase?.kode ??
    (await generateUniqueKode(async (k) => !!(await prisma.jemaat.findUnique({ where: { kode: k } }))));
  // Punya nomor HP atau email → anggota penuh (bisa masuk sendiri). Tanpa
  // keduanya → tanggungan (dikelola wali).
  const bisaMasuk = !!(input.noHp || input.email);
  const jemaatData = {
    cabangId,
    namaLengkap: input.namaLengkap,
    kode,
    noHp: input.noHp,
    noHpSource: input.noHp ? 'GUARDIAN' : null,
    // Data tamu: email lamanya tidak ditimpa kosong.
    ...(input.email ? { email: input.email, emailSource: 'GUARDIAN', emailVerifiedAt: null } : {}),
    tanggalLahir: input.tanggalLahir ? new Date(input.tanggalLahir) : undefined,
    jenisKelamin: input.jenisKelamin ?? undefined,
    alamat: input.alamat,
    primaryGuardianId: bisaMasuk ? null : jemaatId,
    registeredViaJemaatId: jemaatId,
    isActive: true,
  };
  const created = tamuBase
    ? await prisma.jemaat.update({
        where: { id: tamuBase.id },
        data: { ...jemaatData, isTamu: false },
        select: { id: true, namaLengkap: true, kode: true, noHp: true },
      })
    : await prisma.jemaat.create({
        data: { ...jemaatData, tanggalBergabung: new Date() },
        select: { id: true, namaLengkap: true, kode: true, noHp: true },
      });

  const link = await upsertJemaatRelasi(jemaatId, created.id, input);

  audit(req, {
    action: 'CREATE',
    resource: 'jemaat',
    resourceId: created.id,
    resourceLabel: `Family register-new: ${created.namaLengkap} via ${me.namaLengkap}`,
    metadata: {
      kind: 'family-register-new',
      dependent: !(input.noHp || input.email),
      fromTamu: !!tamuBase,
      tipe: link.tipeRelasi.nama,
    },
  });
  res.status(201).json({ success: true, data: { jemaat: created, family: link } });
});

meRouter.patch('/family/:jemaatId', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const targetId = req.params.jemaatId;
  const input = updateFamilyRelationSchema.parse(req.body);
  if (targetId === jemaatId) throw BadRequest('Tidak bisa update diri sendiri.');

  const before = await prisma.jemaatRelasi.findFirst({
    where: { jemaatId, jemaatTerkaitId: targetId },
    include: { tipeRelasi: true },
  });
  if (!before) throw NotFound('Relasi keluarga tidak ditemukan.');

  const link = await upsertJemaatRelasi(jemaatId, targetId, input);
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat_relasi',
    resourceId: link.id,
    resourceLabel: `update ${before.tipeRelasi.nama} → ${link.tipeRelasi.nama}`,
    before,
    after: link,
  });
  res.json({ success: true, data: link });
});

// ============================================================
//  Dependent profile edit + foto (Patch 2026-05-22, M5)
// ============================================================
// Parent (primaryGuardian) bisa edit basic profile + foto dependent (anak
// balita / lansia tanpa HP). Authorization: target.primaryGuardianId ===
// current jemaatId + target.noHp IS NULL (artinya bonafide dependent, bukan
// adult yang harus self-edit).
//
// Per request mobile profile-edit-completeness.md.

/**
 * Helper: resolve target dependent + verify current user adalah primaryGuardian.
 * Throws 403 kalau bukan guardian, 400 kalau target bukan dependent (punya HP).
 */
async function assertDependentGuardian(currentJemaatId: string, targetJemaatId: string) {
  if (currentJemaatId === targetJemaatId) {
    throw BadRequest('Endpoint ini untuk edit dependent — pakai /admin/me untuk self-edit.');
  }
  const target = await prisma.jemaat.findUnique({
    where: { id: targetJemaatId },
    select: {
      id: true,
      namaLengkap: true,
      noHp: true,
      email: true,
      primaryGuardianId: true,
      fotoUrl: true,
      tanggalLahir: true,
      jenisKelamin: true,
      alamat: true,
    },
  });
  if (!target) throw NotFound('Jemaat dependent tidak ditemukan.');
  if (target.primaryGuardianId !== currentJemaatId) {
    throw Unauthorized(
      'Hanya primary guardian yang boleh edit profile dependent ini.',
    );
  }
  if (target.noHp) {
    throw BadRequest(
      'Target punya nomor HP sendiri — bukan dependent. Mereka harus self-edit via /admin/me.',
    );
  }
  return target;
}

meRouter.patch('/family/:jemaatId/profile', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const targetId = req.params.jemaatId;
  if (!targetId) throw BadRequest('Path param :jemaatId wajib.');
  const before = await assertDependentGuardian(jemaatId, targetId);
  const input = editDependentJemaatSchema.parse(buangNilaiTetap(req.body, before as unknown as Record<string, unknown>));

  // Uniqueness check untuk noHp + email (kalau di-set ke value non-null) —
  // tolak kalau sudah dipakai jemaat lain yang aktif.
  // Skip kalau value sama dengan existing (no-op update).
  if (input.noHp !== undefined && input.noHp !== null && input.noHp !== before.noHp) {
    const conflict = await prisma.jemaat.findFirst({
      where: { noHp: input.noHp, NOT: { id: targetId } },
      select: { id: true, namaLengkap: true, isTamu: true },
    });
    if (conflict?.isTamu) {
      // Catat untuk admin (Portal → Cek Duplikat) supaya data tamu disatukan.
      await prisma.duplicateCandidate
        .upsert({
          where: { newJemaatId_oldJemaatId: { newJemaatId: targetId, oldJemaatId: conflict.id } },
          create: { newJemaatId: targetId, oldJemaatId: conflict.id, score: 1, reason: 'Nomor HP yang diisi wali tercatat sebagai data tamu' },
          update: {},
        })
        .catch(() => undefined);
      throw Conflict('Nomor HP ini tercatat sebagai data tamu. Hubungi admin cabang untuk menyatukan data tamu tersebut dengan anggota keluarga Anda.');
    }
    if (conflict) {
      throw Conflict(`Nomor HP ${input.noHp} sudah terdaftar di akun jemaat lain.`);
    }
  }
  if (input.email !== undefined && input.email !== null && input.email !== before.email) {
    const conflict = await prisma.jemaat.findFirst({
      where: { email: { equals: input.email, mode: 'insensitive' }, NOT: { id: targetId } },
      select: { id: true },
    });
    if (conflict) {
      throw Conflict(`Email ${input.email} sudah terdaftar di akun jemaat lain.`);
    }
  }

  const data: Prisma.JemaatUpdateInput = {
    namaLengkap: input.namaLengkap,
    tanggalLahir: input.tanggalLahir ? new Date(input.tanggalLahir) : undefined,
    jenisKelamin: input.jenisKelamin ?? undefined,
    alamat: input.alamat ?? undefined,
  };
  // noHp / email: optional + nullable. Kirim explicit `null` untuk clear,
  // skip key (undefined) untuk tidak ubah.
  // Diisi wali (tanpa OTP) → ditandai GUARDIAN.
  if (input.noHp !== undefined) {
    data.noHp = input.noHp;
    data.noHpSource = input.noHp ? 'GUARDIAN' : null;
  }
  if (input.email !== undefined) {
    data.email = input.email;
    data.emailVerifiedAt = null;
    data.emailSource = input.email ? 'GUARDIAN' : null;
  }

  const updated = await prisma.jemaat.update({ where: { id: targetId }, data });

  // Detect promote event — dependent yang sebelumnya tidak punya noHp,
  // sekarang dapat noHp baru. Audit dengan kind khusus supaya analytics
  // bisa track conversion dependent → full member.
  const isPromote = !before.noHp && updated.noHp;
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: updated.id,
    resourceLabel: `${isPromote ? '[promote]' : 'Edit'} dependent: ${updated.namaLengkap}`,
    before,
    after: updated,
    metadata: {
      kind: isPromote ? 'dependent-promoted' : 'dependent-edit-mobile',
      guardianJemaatId: jemaatId,
    },
  });
  res.json({ success: true, data: updated });
});

meRouter.post('/family/:jemaatId/foto', flexImageUpload(), async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const targetId = req.params.jemaatId;
  if (!targetId) throw BadRequest('Path param :jemaatId wajib.');
  if (!req.file) {
    throw BadRequest(
      'File foto wajib. Kirim sebagai multipart/form-data dengan field name "foto" (atau "file" / "image").',
    );
  }
  await assertDependentGuardian(jemaatId, targetId);

  const fotoUrl = await saveProfilePhoto('jemaat', targetId, req.file.buffer);
  const updated = await prisma.jemaat.update({
    where: { id: targetId },
    data: { fotoUrl },
    select: { id: true, fotoUrl: true },
  });
  audit(req, {
    action: 'UPLOAD_PHOTO',
    resource: 'jemaat',
    resourceId: targetId,
    metadata: {
      kind: 'dependent-foto-mobile',
      guardianJemaatId: jemaatId,
      size: req.file.size,
    },
  });
  res.json({ success: true, data: updated });
});

meRouter.delete('/family/:jemaatId', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const targetId = req.params.jemaatId;
  if (targetId === jemaatId) throw BadRequest('Tidak bisa unlink diri sendiri.');

  const before = await prisma.jemaatRelasi.findFirst({
    where: { jemaatId, jemaatTerkaitId: targetId },
    include: { tipeRelasi: { select: { nama: true } } },
  });
  if (!before) throw NotFound('Relasi keluarga tidak ditemukan.');

  // Hapus kedua arah (reciprocal).
  await prisma.jemaatRelasi.deleteMany({
    where: {
      OR: [
        { jemaatId, jemaatTerkaitId: targetId },
        { jemaatId: targetId, jemaatTerkaitId: jemaatId },
      ],
    },
  });
  audit(req, {
    action: 'DELETE',
    resource: 'jemaat_relasi',
    resourceId: before.id,
    resourceLabel: `unlink family (${before.tipeRelasi.nama})`,
    before,
  });
  res.status(204).end();
});

// ============================================================
//  Branch change request (M6)
// ============================================================

meRouter.get('/branch-change-requests', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const data = await prisma.branchChangeRequest.findMany({
    where: { jemaatId },
    orderBy: { createdAt: 'desc' },
    include: {
      // Note: relation name di schema = currentCabangId tidak punya relation
      // explicit (cuma id string). Tampilkan via lookup tambahan.
    },
  });
  res.json({ success: true, data });
});

meRouter.post('/branch-change-request', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = createBranchChangeRequestSchema.parse(req.body);

  const me = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    select: { cabangId: true, namaLengkap: true },
  });
  if (!me) throw NotFound('Jemaat current tidak ditemukan');
  if (me.cabangId === input.targetCabangId) {
    throw BadRequest('Cabang tujuan sama dengan cabang saat ini.');
  }
  const target = await prisma.cabangGereja.findUnique({
    where: { id: input.targetCabangId },
    select: { isActive: true, nama: true },
  });
  if (!target?.isActive) throw BadRequest('Cabang tujuan tidak valid atau nonaktif.');

  // Cek pending sudah ada? Tolak duplicate.
  const pending = await prisma.branchChangeRequest.findFirst({
    where: { jemaatId, status: 'PENDING' },
  });
  if (pending) {
    throw Conflict('Sudah ada permohonan pindah cabang yang masih PENDING.');
  }

  const created = await prisma.branchChangeRequest.create({
    data: {
      jemaatId,
      currentCabangId: me.cabangId,
      targetCabangId: input.targetCabangId,
      reason: input.reason,
      status: 'PENDING',
    },
  });
  audit(req, {
    action: 'CREATE',
    resource: 'branch_change_request',
    resourceId: created.id,
    resourceLabel: `${me.namaLengkap} → ${target.nama}`,
    after: created,
  });
  res.status(201).json({ success: true, data: created });
});

// ============================================================
//  DELETE /admin/me — self-deactivate (soft delete)
// ============================================================
// Requirement: Apple/Google store compliance — app dengan account creation
// wajib provide delete-account flow. Implementasi soft delete:
//   1. Validate confirmText match "HAPUS AKUN SAYA" (Zod literal)
//   2. Set jemaat.isActive=false + deactivatedAt + deactivationReason
//   3. Revoke semua RefreshToken user → force logout dari semua device
//   4. Audit log
//
// Reactivation hanya via portal admin (toggle isActive=true), tidak dari
// mobile. Existing access token masih valid sampai expiry (~15 min) — tapi
// karena refresh sudah revoked, session naturally expire.
//
// Data preserved (tidak di-delete): kehadiran, event participation, visit,
// family relation, local business (hidden via isActive filter), donation.
meRouter.delete('/', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const input = deleteMyAccountSchema.parse(req.body ?? {});

  const jemaat = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    select: { id: true, namaLengkap: true, noHp: true, isActive: true, user: { select: { id: true } } },
  });
  if (!jemaat) throw NotFound('Jemaat tidak ditemukan');
  if (!jemaat.isActive) {
    throw Conflict('Akun sudah dinonaktifkan sebelumnya.');
  }

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.jemaat.update({
      where: { id: jemaat.id },
      data: {
        isActive: false,
        deactivatedAt: now,
        deactivationReason: input.reason ?? null,
      },
      select: { id: true, isActive: true, deactivatedAt: true },
    });
    // Revoke semua refresh token aktif → force logout dari semua device.
    // Access token short-lived (~15min) tetap valid sampai expiry; refresh
    // tidak bisa lagi, jadi session naturally berakhir.
    let revokedCount = 0;
    if (jemaat.user?.id) {
      const r = await tx.refreshToken.updateMany({
        where: { userId: jemaat.user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      revokedCount = r.count;
    }
    // Right-to-delete propagation — PDP Law compliance.
    // Telemetry + error events keyed by noHp di-delete supaya user yg
    // self-deactivate tidak bisa di-correlate via diagnostics data.
    // Lihat:
    //   - docs/backend-request-face-confidence-threshold-and-telemetry.md (privacy)
    //   - docs/backend-request-diagnostics-error-endpoint.md (right-to-delete)
    let telemetryDeleted = 0;
    let errorEventsDeleted = 0;
    if (jemaat.noHp) {
      const t = await tx.faceTelemetryEvent.deleteMany({ where: { noHp: jemaat.noHp } });
      telemetryDeleted = t.count;
      const e = await tx.diagnosticsErrorEvent.deleteMany({ where: { userNoHp: jemaat.noHp } });
      errorEventsDeleted = e.count;
    }
    // ECC Worship: riwayat putar/unduh dianonimkan (angka statistik tetap).
    await tx.worshipPlay.updateMany({ where: { jemaatId: jemaat.id }, data: { jemaatId: null } });
    await tx.worshipDownload.updateMany({ where: { jemaatId: jemaat.id }, data: { jemaatId: null } });
    return { updated, revokedCount, telemetryDeleted, errorEventsDeleted };
  });

  audit(req, {
    action: 'DELETE',
    resource: 'jemaat',
    resourceId: jemaat.id,
    resourceLabel: `[self-deactivate] ${jemaat.namaLengkap}`,
    metadata: {
      kind: 'self-deactivate',
      reason: input.reason ?? null,
      revokedSessions: result.revokedCount,
      telemetryEventsDeleted: result.telemetryDeleted,
      errorEventsDeleted: result.errorEventsDeleted,
    },
  });

  res.json({
    success: true,
    data: {
      jemaatId: jemaat.id,
      deactivatedAt: result.updated.deactivatedAt,
      message:
        'Akun berhasil dinonaktifkan. Anda akan ter-logout dari semua device. ' +
        'Hubungi admin cabang untuk reaktivasi.',
      revokedSessions: result.revokedCount,
    },
  });
});

// ============================================================
//  Parent-side reservasi (M41 — mobile Kids Bundle)
// ============================================================

/**
 * GET /admin/me/reservasi — Reservasi Saya (mobile).
 *
 * Cakupan (lib/my-reservasi.ts): saya, anak saya (termasuk anak pasangan),
 * tanggungan saya, tamu yang saya bawa, dan keluarga yang saya self
 * check-in-kan. Reservasi yang di-scan usher TIDAK ikut ke usher.
 *
 * Query params (opsional):
 *   - ibadahId, tanggal (YYYY-MM-DD), status (RESERVE|JOIN|CANCEL)
 *   - activeOnly (default true): ibadah hari ini & mendatang (zona cabang) atau
 *     check-in < 24 jam. `false` = riwayat (100 terbaru).
 *
 * Tiap baris diberi `relation`: SELF | ANAK | TANGGUNGAN | TAMU | KELUARGA.
 */
meRouter.get('/reservasi', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const userId = req.user!.sub;
  const ibadahId = typeof req.query.ibadahId === 'string' ? req.query.ibadahId : undefined;
  const tanggalStr = typeof req.query.tanggal === 'string' ? req.query.tanggal : undefined;
  const status =
    typeof req.query.status === 'string' &&
    ['RESERVE', 'JOIN', 'CANCEL'].includes(req.query.status)
      ? (req.query.status as 'RESERVE' | 'JOIN' | 'CANCEL')
      : undefined;
  const activeOnly = req.query.activeOnly !== 'false';

  // Orang yang reservasinya saya pegang (anak, tanggungan, tamu).
  const [childIds, dependents, tamu, keluarga] = await Promise.all([
    getMyChildrenIds(jemaatId),
    prisma.jemaat.findMany({ where: { primaryGuardianId: jemaatId }, select: { id: true } }),
    prisma.jemaatTamu.findMany({ where: { inviterId: jemaatId }, select: { tamuId: true } }),
    // Keluarga lain (pasangan, ortu, saudara, keluarga via pasangan) — sebelumnya
    // tidak ikut, sehingga reservasi untuk pasangan tidak tampil sebagai tiket
    // (sama dengan daftar tiket event & menu Keluarga).
    familyOf(jemaatId),
  ]);
  const people = new Map<string, 'ANAK' | 'TANGGUNGAN' | 'TAMU'>();
  for (const t of tamu) people.set(t.tamuId, 'TAMU');
  for (const d of dependents) people.set(d.id, 'TANGGUNGAN');
  for (const c of childIds) people.set(c, 'ANAK');
  people.delete(jemaatId);

  const and: Prisma.ReservasiWhereInput[] = [
    {
      OR: [
        { jemaatId: { in: [...new Set([jemaatId, ...people.keys(), ...keluarga.keys()])] } },
        // Keluarga yang saya self check-in-kan (bukan hasil scan usher).
        { checkedInBy: userId, checkinMethod: 'SELF' },
        { invitedByJemaatId: jemaatId },
      ],
    },
  ];
  if (ibadahId) and.push({ ibadahId });
  if (tanggalStr && /^\d{4}-\d{2}-\d{2}$/.test(tanggalStr)) and.push({ tanggalIbadah: new Date(`${tanggalStr}T00:00:00.000Z`) });
  if (status) and.push({ status });
  if (activeOnly && !tanggalStr) {
    const w = activeWindow();
    and.push({ OR: [{ tanggalIbadah: { gte: w.fromTanggal } }, { joinedAt: { gte: w.joinedSince } }] });
  }

  const rows = await prisma.reservasi.findMany({
    where: { AND: and },
    orderBy: [{ tanggalIbadah: 'desc' }, { joinedAt: { sort: 'desc', nulls: 'last' } }],
    take: 100,
    include: {
      jemaat: {
        select: { id: true, namaLengkap: true, kode: true, fotoUrl: true, isTamu: true, tamuKategori: true, noHp: true, noHpKontak: true },
      },
      ibadah: {
        select: {
          id: true,
          nama: true,
          jamMulai: true,
          jamSelesai: true,
          lokasi: true,
          isKidsIbadah: true,
          allowKidsSelfCheckin: true,
          ...CHECKIN_CFG_SELECT,
          requiresCheckout: true,
          latitude: true,
          longitude: true,
          mapsUrl: true,
          selfCheckinRadiusM: true,
          cabang: { select: { id: true, nama: true, timezone: true, latitude: true, longitude: true, mapsUrl: true } },
          kategoriIbadah: { select: { nama: true } },
        },
      },
    },
  });

  // Saring "aktif" per zona waktu cabang masing-masing ibadah.
  const now = new Date();
  const legacy = isLegacyApp(req);
  // Aktif = belum selesai (lihat isActiveRow). Riwayat (activeOnly=false, tanpa
  // filter tanggal/ibadah) = sisanya, supaya tiket tidak muncul di dua tab.
  const activeOf = (r: (typeof rows)[number]) => isActiveRow(r, tzOr(r.ibadah.cabang.timezone), now, r.ibadah);
  const visible =
    tanggalStr || ibadahId
      ? activeOnly && !tanggalStr
        ? rows.filter(activeOf)
        : rows
      : activeOnly
        ? rows.filter(activeOf)
        : rows.filter((r) => !activeOf(r));
  // Pemilik tiket bertugas sebagai pelayan di ibadah & tanggal ini (2026-12) → dicatat hadir otomatis.
  const serving = await ibadahServingKeys(visible.filter((r) => r.status !== 'CANCEL'));
  res.json({
    success: true,
    data: visible.map((r) => {
      const tz = tzOr(r.ibadah.cabang.timezone);
      const { latitude, longitude, selfCheckinRadiusM, mapsUrl, ...ibadahRest } = r.ibadah;
      const { latitude: _cl, longitude: _cg, mapsUrl: cabangMapsUrl, ...cabangRest } = r.ibadah.cabang;
      // Petunjuk arah: link Google Maps ibadah → (bila ibadah tanpa titik sendiri) link cabang.
      const directionsUrl = mapsUrl ?? (latitude == null ? cabangMapsUrl : null) ?? null;
      return {
        ...r,
        // Kategori tamu (Visitor / New Comer) untuk label tiket — app 2.5.1.
        // no HP hanya untuk tiket keluarga / tamu ("Share tiket", 2.5.1) — bukan milik sendiri.
        jemaat: (({ noHp, noHpKontak, ...j }) => ({
          ...j,
          tamuKategori: r.jemaat.isTamu ? guestKategori(r.jemaat.tamuKategori) : null,
          noHp: r.jemaatId === jemaatId ? null : (noHp ?? noHpKontak ?? null),
        }))(r.jemaat),
        // Sudah berganti hari & belum dijemput → tiket di Riwayat tanpa kode jemput.
        ...(hidePickupCode(r, tz, now) ? { pickupCode: null } : {}),
        // point: titik venue (ibadah, atau cabang) — untuk tombol Petunjuk arah di tiket.
        // Pelayan (hadir otomatis, 2026-12) tidak perlu checkout → hint "perlu checkout" disembunyikan di semua versi app.
        ibadah: {
          ...ibadahRest,
          ...(r.checkinMethod === 'PELAYAN' ? { requiresCheckout: false } : {}),
          cabang: cabangRest,
          timezone: tz,
          mapsUrl: directionsUrl,
          point: venuePoint({ latitude, longitude }, r.ibadah.cabang),
        },
        relation: relationFor(r, jemaatId, people),
        // Tiket: jendela self check-in tanggal ini + kebutuhan lokasi (radius).
        selfCheckin: {
          ...ibadahTicketCheckin(r.ibadah, r.tanggalIbadah, tz, legacy),
          venue: venueInfo(selfCheckinRadiusM, venuePoint({ latitude, longitude }, r.ibadah.cabang)),
        },
        // Reservasi (RESERVE) bisa dibatalkan sampai jam mulai ibadah (zona cabang).
        canCancel: canCancelReservasi(r, r.ibadah.jamMulai, now, tz, r.ibadah),
        // Self check-in bisa dibatalkan (salah input) sampai ibadah selesai.
        canCancelCheckin: canCancelCheckin(r, r.ibadah, { userId, jemaatId }, now, tz),
        // Pelayan yang bertugas: tanpa self check-in, dicatat hadir otomatis saat self check-in dibuka.
        // App build berikutnya menulis "Anda melayani di ibadah ini" (app ≤ 2.5.1 mengabaikan).
        melayani: serving.has(`${r.jemaatId}|${r.ibadahId}|${r.tanggalIbadah.toISOString().slice(0, 10)}`),
      };
    }),
  });
});

/**
 * POST /admin/me/reservasi/:id/cancel — batalkan reservasi (status RESERVE)
 * milik saya / keluarga / tamu saya, sampai jam mulai ibadah.
 */
meRouter.post('/reservasi/:id/cancel', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw NotFound('Reservasi tidak ditemukan');
  const r = await prisma.reservasi.findUnique({
    where: { id: req.params.id },
    include: {
      ibadah: { select: { id: true, nama: true, jamMulai: true, registrasiTutupMenit: true, cabang: { select: { timezone: true } } } },
      jemaat: { select: { namaLengkap: true } },
    },
  });
  if (!r) throw NotFound('Reservasi tidak ditemukan');
  const fam = await familyOf(jemaatId);
  if (r.jemaatId !== jemaatId && !fam.has(r.jemaatId) && r.invitedByJemaatId !== jemaatId) {
    throw NotFound('Reservasi tidak ditemukan');
  }
  if (r.status !== 'RESERVE') throw BadRequest('Hanya reservasi berstatus Terdaftar yang bisa dibatalkan.');
  if (!canCancelReservasi(r, r.ibadah.jamMulai, new Date(), tzOr(r.ibadah.cabang.timezone), r.ibadah)) {
    throw BadRequest('Reservasi tidak bisa dibatalkan karena ibadah sudah dimulai.');
  }
  const updated = await prisma.reservasi.update({
    where: { id: r.id },
    data: { status: 'CANCEL', cancelledAt: new Date(), cancelReason: 'SELF' }, // Batal Mandiri (2026-12)
  });
  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: r.id,
    resourceLabel: `Batal reservasi mandiri: ${r.jemaat.namaLengkap} → ${r.ibadah.nama}`,
    metadata: { kind: 'self-reserve-cancel' },
    before: r,
    after: updated,
  });
  // Dibatalkan keluarga / pengajak → pemilik tiket diberi tahu (lonceng + push).
  void notifyReservasiCancelledBy([r.jemaatId], jemaatId, r.ibadah, r.tanggalIbadah);
  res.json({ success: true, data: updated, message: 'Reservasi dibatalkan.' });
});

/**
 * POST /admin/me/reservasi/:id/cancel-checkin — batalkan SELF check-in yang
 * salah (mis. ikut men-check-in-kan keluarga yang tidak datang), sampai
 * ibadah selesai. Kembali ke "Terdaftar" bila sebelumnya reservasi; bila
 * check-in tanpa reservasi → "Dibatalkan". Ulasan pada tiket itu dihapus.
 */
meRouter.post('/reservasi/:id/cancel-checkin', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const userId = req.user!.sub;
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw NotFound('Reservasi tidak ditemukan');
  const r = await prisma.reservasi.findUnique({
    where: { id: req.params.id },
    include: {
      ibadah: {
        select: { nama: true, jamMulai: true, jamSelesai: true, isKidsIbadah: true, ...CHECKIN_CFG_SELECT, cabang: { select: { timezone: true } } },
      },
      jemaat: { select: { namaLengkap: true } },
    },
  });
  if (!r) throw NotFound('Reservasi tidak ditemukan');
  if (r.jemaatId !== jemaatId && r.checkedInBy !== userId) throw NotFound('Reservasi tidak ditemukan');
  if (!canCancelCheckin(r, r.ibadah, { userId, jemaatId }, new Date(), tzOr(r.ibadah.cabang.timezone))) {
    throw BadRequest(
      r.status !== 'JOIN' || r.checkinMethod !== 'SELF'
        ? 'Hanya self check-in dari aplikasi yang bisa dibatalkan. Hubungi usher / admin.'
        : 'Check-in tidak bisa dibatalkan lagi karena ibadah sudah selesai. Hubungi admin.',
    );
  }
  // Tanpa reservasi sebelumnya: baris dibuat saat check-in (reservedAt ≈ joinedAt).
  const wasReserved = !!r.joinedAt && r.joinedAt.getTime() - r.reservedAt.getTime() > 10_000;
  const [updated] = await prisma.$transaction([
    prisma.reservasi.update({
      where: { id: r.id },
      data: wasReserved
        ? { status: 'RESERVE', joinedAt: null, checkedInBy: null, checkinMethod: null }
        : { status: 'CANCEL', cancelledAt: new Date(), cancelReason: 'SELF', joinedAt: null, checkedInBy: null, checkinMethod: null },
    }),
    prisma.serviceReview.deleteMany({ where: { reservasiId: r.id } }),
  ]);
  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: r.id,
    resourceLabel: `Batal self check-in: ${r.jemaat.namaLengkap} → ${r.ibadah.nama} (${wasReserved ? 'kembali Terdaftar' : 'Dibatalkan'})`,
    metadata: { kind: 'self-checkin-cancel' },
    before: r,
    after: updated,
  });
  res.json({
    success: true,
    data: updated,
    message: wasReserved ? 'Check-in dibatalkan — reservasi kembali Terdaftar.' : 'Check-in dibatalkan.',
  });
});

// ============================================================
//  CKids parent endpoints (M42 — mobile CKids Tab)
// ============================================================

/**
 * Helper: get list anak dari JemaatRelasi (post-family-refactor).
 * Tipe anak = "Anak Laki-Laki", "Anak Perempuan", atau backward-compat
 * "Anak" (dari data legacy sebelum granular seed).
 */
const CHILD_RELASI = ['Anak Laki-Laki', 'Anak Perempuan', 'Anak'];

/**
 * Anak requester = relasi anak langsung + anak milik pasangan (spouse-transitive),
 * sama dgn definisi family set di /admin/me/family & /peserta/mine-and-family.
 * Per backend-request-ckids-spouse-children.md (2026-10-12): sebelumnya hanya
 * relasi langsung → akun pasangan yg tidak menambahkan anak dapat [] / 403.
 */
export async function getMyChildrenIds(parentJemaatId: string): Promise<string[]> {
  const direct = await prisma.jemaatRelasi.findMany({
    where: {
      jemaatId: parentJemaatId,
      tipeRelasi: { nama: { in: [...CHILD_RELASI, 'Suami', 'Istri'] } },
    },
    select: { jemaatTerkaitId: true, tipeRelasi: { select: { nama: true } } },
  });

  const childIds = new Set<string>();
  const spouseIds: string[] = [];
  for (const r of direct) {
    if (CHILD_RELASI.includes(r.tipeRelasi.nama)) childIds.add(r.jemaatTerkaitId);
    else spouseIds.push(r.jemaatTerkaitId);
  }

  if (spouseIds.length > 0) {
    const viaSpouse = await prisma.jemaatRelasi.findMany({
      where: {
        jemaatId: { in: spouseIds },
        tipeRelasi: { nama: { in: CHILD_RELASI } },
      },
      select: { jemaatTerkaitId: true },
    });
    for (const r of viaSpouse) childIds.add(r.jemaatTerkaitId);
  }

  childIds.delete(parentJemaatId);
  return [...childIds];
}

/**
 * GET /admin/me/children-points — list balance point semua anak parent
 * per cabang. Untuk CKids Tab mobile.
 *
 * Return flat list [{anak, cabang, balance, lastUpdate}], 1 row per (anak, cabang).
 * Anak tanpa balance record di cabang → skip (bukan return 0).
 */
meRouter.get('/children-points', async (req, res) => {
  const parentId = assertJemaatId(req);
  const anakIds = await getMyChildrenIds(parentId);

  if (anakIds.length === 0) {
    return res.json({ success: true, data: [] });
  }

  const balances = await prisma.jemaatPointBalance.findMany({
    where: { jemaatId: { in: anakIds } },
    orderBy: { updatedAt: 'desc' },
    include: {
      jemaat: {
        select: { id: true, namaLengkap: true, kode: true, fotoUrl: true },
      },
      cabang: { select: { id: true, nama: true } },
    },
  });

  const data = balances.map((b) => ({
    anak: b.jemaat,
    cabang: b.cabang,
    balance: b.balance,
    lastUpdate: b.updatedAt,
  }));

  // Jangan disimpan HP: saldo berubah dari check-in / tukar hadiah di HP lain (dulu max-age=60 →
  // iOS menampilkan angka lama walau app memuat ulang).
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data });
});

/**
 * GET /admin/me/children-redeem-history?jemaatId=<anakId>&limit=20
 *
 * Parent lihat redeem history salah satu anak. Guard: verify jemaatId
 * benar-benar anak requester (via JemaatRelasi).
 */
meRouter.get('/children-redeem-history', async (req, res) => {
  const parentId = assertJemaatId(req);
  const targetJemaatId =
    typeof req.query.jemaatId === 'string' ? req.query.jemaatId : undefined;
  const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
  const limit = Math.min(Math.max(limitRaw || 20, 1), 100);
  if (!targetJemaatId) throw BadRequest('jemaatId required');

  // Guard: pastikan targetJemaatId adalah anak requester
  const anakIds = await getMyChildrenIds(parentId);
  if (!anakIds.includes(targetJemaatId)) {
    throw Forbidden('jemaatId bukan anak Anda');
  }

  const rows = await prisma.hadiahRedeem.findMany({
    // Penukaran yang dibatalkan admin tidak ditampilkan (point sudah kembali).
    where: { jemaatId: targetJemaatId, cancelledAt: null },
    orderBy: { processedAt: 'desc' },
    take: limit,
    include: {
      hadiah: { select: { id: true, nama: true, fotoUrl: true } },
      cabang: { select: { id: true, nama: true } },
      processedBy: { select: { id: true, namaLengkap: true } },
    },
  });

  // Foto ditampilkan 40 px di app → kirim thumbnail 160 px (2026-12, scroll ringan di Android).
  const data = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      hadiahFotoUrl: await thumbUrl(r.hadiahFotoUrl, 160),
      hadiah: r.hadiah ? { ...r.hadiah, fotoUrl: await thumbUrl(r.hadiah.fotoUrl, 160) } : r.hadiah,
    })),
  );
  res.json({ success: true, data });
});

/**
 * GET /admin/me/children-point-history?jemaatId=<anakId>&cabangId=&before=<id>&limit=30   (Els App 2.5.2)
 *
 * Riwayat point satu anak: didapat (kehadiran ibadah / event anak), ditukar (hadiah), dikembalikan
 * (penukaran dibatalkan), dan penyesuaian admin — dengan saldo sesudah tiap transaksi per cabang.
 * Guard sama dengan riwayat penukaran (anak requester).
 */
const POINT_SOURCE_LABEL: Record<string, string> = {
  KEHADIRAN_KIDS: 'Point kehadiran',
  REDEEM: 'Tukar hadiah',
  REDEEM_CANCEL: 'Point dikembalikan',
  MANUAL_ADJUST: 'Penyesuaian admin',
};
meRouter.get('/children-point-history', async (req, res) => {
  const parentId = assertJemaatId(req);
  const anakId = typeof req.query.jemaatId === 'string' ? req.query.jemaatId : '';
  if (!anakId) throw BadRequest('jemaatId required');
  const anakIds = await getMyChildrenIds(parentId);
  if (!anakIds.includes(anakId)) throw Forbidden('jemaatId bukan anak Anda');
  const cabangId = typeof req.query.cabangId === 'string' && req.query.cabangId ? req.query.cabangId : undefined;
  const before = typeof req.query.before === 'string' && req.query.before ? req.query.before : undefined;
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);

  // Semua transaksi anak (urut terbaru) → saldo berjalan per cabang dari saldo sekarang.
  const [rows, balances] = await Promise.all([
    prisma.pointTransaction.findMany({
      where: { jemaatId: anakId, source: { not: 'STOCK_ADD' }, ...(cabangId ? { cabangId } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 3000,
      select: { id: true, type: true, amount: true, source: true, note: true, createdAt: true, cabang: { select: { id: true, nama: true } } },
    }),
    prisma.jemaatPointBalance.findMany({ where: { jemaatId: anakId }, select: { cabangId: true, balance: true } }),
  ]);
  const saldo = new Map(balances.map((b) => [b.cabangId, b.balance]));
  const all = rows.map((r) => {
    const after = saldo.get(r.cabang.id) ?? 0;
    saldo.set(r.cabang.id, after - r.amount);
    return {
      id: r.id,
      jenis: r.amount >= 0 ? 'MASUK' : 'KELUAR',
      sumber: r.source,
      judul: POINT_SOURCE_LABEL[r.source] ?? 'Point',
      keterangan: r.note,
      amount: r.amount,
      saldo: after,
      cabang: r.cabang,
      createdAt: r.createdAt.toISOString(),
    };
  });
  const start = before ? all.findIndex((x) => x.id === before) + 1 : 0;
  const page = all.slice(start, start + limit);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: page, meta: { hasMore: start + limit < all.length } });
});

/**
 * GET /admin/me/children-attendance-book?jemaatId=<anakId>&tahun=2026   (Els App 2.5.2)
 * Buku Hadir CKids: satu cap per pertemuan ibadah anak / event anak yang dihadiri, per tahun
 * (Jan–Des, buku pertama = tahun anak terdaftar). Guard sama dengan riwayat point (anak requester).
 */
meRouter.get('/children-attendance-book', async (req, res) => {
  const parentId = assertJemaatId(req);
  const anakId = typeof req.query.jemaatId === 'string' ? req.query.jemaatId : '';
  if (!anakId) throw BadRequest('jemaatId required');
  if (!(await getMyChildrenIds(parentId)).includes(anakId)) throw Forbidden('jemaatId bukan anak Anda');
  const book = await computeCkidsBook(anakId, Number(req.query.tahun) || undefined);
  if (!book) throw NotFound('Anak tidak ditemukan');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: book });
});

/** POST /admin/me/children-attendance-book/link { jemaatId, tahun, lang } → URL print view (PDF) 10 menit. */
meRouter.post('/children-attendance-book/link', async (req, res) => {
  const parentId = assertJemaatId(req);
  const body = (req.body ?? {}) as { jemaatId?: unknown; tahun?: unknown; lang?: unknown };
  const anakId = typeof body.jemaatId === 'string' ? body.jemaatId : '';
  if (!anakId) throw BadRequest('jemaatId required');
  if (!(await getMyChildrenIds(parentId)).includes(anakId)) throw Forbidden('jemaatId bukan anak Anda');
  const tahun = Number(body.tahun) || new Date().getFullYear();
  const token = createCkidsBookToken({ a: anakId, j: parentId, y: tahun, l: body.lang === 'en' ? 'en' : 'id' });
  res.json({ success: true, data: { url: `${apiBase(req)}/public/ckids-book/${token}`, expiresInSec: CKIDS_BOOK_TTL_SEC } });
});

// ============================================================
//  In-App Notifications (Modul 30) — mobile bell icon feed
// ============================================================

/**
 * GET /admin/me/notifications
 * List notifikasi user (paginated, sort by createdAt desc).
 * Query: limit (default 20, max 100), before (createdAt ISO untuk cursor).
 */
meRouter.get('/notifications', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? '20'), 10) || 20, 1), 100);
  const before = typeof req.query.before === 'string' ? new Date(req.query.before) : undefined;

  const where: { jemaatId: string; createdAt?: { lt: Date } } = { jemaatId };
  if (before && !isNaN(before.getTime())) where.createdAt = { lt: before };

  const rows = await prisma.notification.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? page[page.length - 1]?.createdAt.toISOString() : null;
  // App berbahasa English (2.5.2, header X-App-Lang) → teks bawaan diterjemahkan; announcement tetap.
  const lang = notifLang(req.get('x-app-lang'));
  const data =
    lang === 'en'
      ? page.map((n) => (n.type === 'ANNOUNCEMENT' ? n : { ...n, ...localizeNotif('en', n.title, n.body ?? '', n.type) }))
      : page;

  res.json({
    success: true,
    data,
    meta: { limit, hasMore, nextCursor },
  });
});

/**
 * GET /admin/me/notifications/unread-count
 * Cache 10s supaya polling 30s tidak hit DB tiap request.
 */
meRouter.get('/notifications/unread-count', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const count = await prisma.notification.count({
    where: { jemaatId, readAt: null },
  });
  res.setHeader('Cache-Control', 'private, max-age=10');
  res.json({ success: true, data: { count } });
});

/**
 * POST /admin/me/notifications/:id/read
 * Mark 1 notification as read. Idempotent.
 */
meRouter.post('/notifications/:id/read', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const row = await prisma.notification.findUnique({ where: { id: req.params.id } });
  if (!row) throw NotFound('Notifikasi tidak ditemukan');
  if (row.jemaatId !== jemaatId) throw Forbidden('Bukan notifikasi Anda');

  if (row.readAt) return res.json({ success: true, data: row });

  const updated = await prisma.notification.update({
    where: { id: req.params.id },
    data: { readAt: new Date() },
  });
  scheduleBadgeSync(jemaatId); // angka di ikon iPhone lain / app tertutup ikut turun
  res.json({ success: true, data: updated });
});

/**
 * POST /admin/me/notifications/mark-all-read
 * Mark semua notif user sebagai read.
 */
meRouter.post('/notifications/mark-all-read', async (req, res) => {
  const jemaatId = assertJemaatId(req);
  const result = await prisma.notification.updateMany({
    where: { jemaatId, readAt: null },
    data: { readAt: new Date() },
  });
  if (result.count) scheduleBadgeSync(jemaatId);
  res.json({ success: true, data: { markedRead: result.count } });
});

// ============================================================
//  GET /admin/me/ministry-schedule?from=&to=
// ============================================================
//
// Per backend-request-ministry-schedule-roster.md (2026-09-02).
// Cross-ministry: return semua PelayananScheduleAssignment untuk requester,
// grouped by tanggal. Include co-servants (assignment lain di schedule yg sama).
// Default window: today → +4 weeks.
meRouter.get('/ministry-schedule', async (req, res) => {
  const jemaatId = assertJemaatId(req);

  const fromRaw = req.query.from;
  const toRaw = req.query.to;
  const from =
    typeof fromRaw === 'string' && fromRaw ? new Date(fromRaw) : new Date();
  const to =
    typeof toRaw === 'string' && toRaw
      ? new Date(toRaw)
      : new Date(Date.now() + 28 * 24 * 60 * 60 * 1000);
  if (isNaN(from.getTime())) throw BadRequest('Query `from` tidak valid.');
  if (isNaN(to.getTime())) throw BadRequest('Query `to` tidak valid.');
  to.setHours(23, 59, 59, 999);

  const rows = await prisma.pelayananScheduleAssignment.findMany({
    where: {
      jemaatId,
      schedule: { tanggal: { gte: from, lte: to }, pelayanan: { isActive: true } },
    },
    include: {
      pelayananRole: { select: { id: true, nama: true, level: true } },
      schedule: {
        include: {
          pelayanan: { select: { id: true, nama: true, ikon: true, warna: true } },
          ibadah: {
            select: {
              id: true,
              nama: true,
              jamMulai: true,
              jamSelesai: true,
              lokasi: true,
              cabang: { select: { timezone: true, nama: true, kota: true } },
            },
          },
          assignments: {
            where: { jemaatId: { not: jemaatId } },
            include: {
              jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
              pelayananRole: { select: { nama: true } },
            },
          },
        },
      },
    },
    orderBy: { schedule: { tanggal: 'asc' } },
  });

  const assignments = rows.map((r) => ({
    id: r.id,
    tanggal: r.schedule.tanggal,
    ibadahId: r.schedule.ibadahId,
    ibadahNama: r.schedule.ibadah?.nama ?? null,
    ibadahJamMulai: r.schedule.ibadah?.jamMulai ?? null,
    ibadahJamSelesai: r.schedule.ibadah?.jamSelesai ?? null,
    ibadahLokasi: r.schedule.ibadah?.lokasi ?? null,
    timezone: r.schedule.ibadah?.cabang?.timezone ?? null,
    cabangNama: r.schedule.ibadah?.cabang?.nama ?? null,
    cabangKota: cabangKota(r.schedule.ibadah?.cabang),
    ministryId: r.schedule.pelayanan.id,
    ministryNama: r.schedule.pelayanan.nama,
    ministryIkon: r.schedule.pelayanan.ikon,
    ministryWarna: r.schedule.pelayanan.warna,
    posisi: r.pelayananRole.nama,
    posisiLevel: r.pelayananRole.level,
    notes: r.notes,
    tugas: [] as TugasEntry[],
    coServants: r.schedule.assignments.map((c) => ({
      jemaatId: c.jemaatId,
      namaLengkap: c.jemaat.namaLengkap,
      fotoUrl: c.jemaat.fotoUrl,
      posisi: c.pelayananRole.nama,
      tugas: [] as TugasEntry[],
    })),
    source: 'ROSTER' as const,
  }));

  // Petugas tetap ibadah (Ibadah → Pelayanan → Petugas, "pelayan default"),
  // diturunkan ke tiap tanggal occurrence. Roster (PelayananSchedule) untuk
  // pelayanan + ibadah + tanggal yang sama didahulukan (tidak dobel).
  const links = await prisma.ibadahPelayanan.findMany({
    // Pelayanan nonaktif tidak tampil di Jadwal Pelayanan Saya.
    where: { petugas: { some: { jemaatId } }, pelayanan: { isActive: true } },
    select: {
      pelayanan: { select: { id: true, nama: true, ikon: true, warna: true } },
      ibadah: {
        select: {
          id: true,
          nama: true,
          jamMulai: true,
          jamSelesai: true,
          lokasi: true,
          isActive: true,
          tipeJadwal: true,
          mingguKe: true,
          tanggalMulai: true,
          hari: true,
          cabang: { select: { timezone: true } },
        },
      },
      petugas: {
        select: {
          id: true,
          jemaatId: true,
          tanggalIbadah: true,
          catatan: true,
          tugas: true,
          pelayananRole: { select: { nama: true, level: true } },
          jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
        },
      },
    },
  });
  let teamDuties: ReturnType<typeof resolveIbadahDuties> = [];
  if (links.length) {
    const fromDay = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
    const toDay = new Date(Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()));
    const ibadahIds = links.map((l) => l.ibadah.id);
    const [cancelledRows, rosters] = await Promise.all([
      prisma.ibadahOccurrenceStatus.findMany({
        where: { ibadahId: { in: ibadahIds }, status: 'CANCELLED', tanggalIbadah: { gte: fromDay, lte: toDay } },
        select: { ibadahId: true, tanggalIbadah: true },
      }),
      prisma.pelayananSchedule.findMany({
        where: { ibadahId: { in: ibadahIds }, tanggal: { gte: fromDay, lte: toDay } },
        select: { ibadahId: true, pelayananId: true, tanggal: true },
      }),
    ]);
    const cancelled = new Set(cancelledRows.map((c) => `${c.ibadahId}:${c.tanggalIbadah.toISOString().slice(0, 10)}`));
    const rosterKey = new Set(rosters.map((r) => `${r.ibadahId}:${r.pelayananId}:${r.tanggal.toISOString().slice(0, 10)}`));
    teamDuties = resolveIbadahDuties(
      links.map((l) => ({
        ibadah: l.ibadah,
        pelayanan: l.pelayanan,
        rows: l.petugas.map((p) => ({
          id: p.id,
          jemaatId: p.jemaatId,
          tanggalIbadah: p.tanggalIbadah,
          catatan: p.catatan,
          tugas: p.tugas,
          role: p.pelayananRole,
          jemaat: p.jemaat,
        })),
      })),
      jemaatId,
      fromDay,
      toDay,
      cancelled,
    ).filter((d) => !rosterKey.has(`${d.ibadahId}:${d.ministryId}:${d.tanggal}`));
  }
  const allAssignments = [...assignments, ...teamDuties].sort((a, b) =>
    String(a.tanggal instanceof Date ? a.tanggal.toISOString() : a.tanggal).localeCompare(
      String(b.tanggal instanceof Date ? b.tanggal.toISOString() : b.tanggal),
    ),
  );

  // Petugas event (EventPelayananPetugas) yang event-nya beririsan dengan
  // jendela waktu — ditampilkan di "Jadwal Pelayanan Saya".
  const eventRows = await prisma.eventPelayananPetugas.findMany({
    where: {
      jemaatId,
      eventPelayanan: {
        pelayanan: { isActive: true },
        event: {
          isActive: true,
          tanggalMulai: { lte: to },
          OR: [{ tanggalSelesai: { gte: from } }, { tanggalSelesai: null, tanggalMulai: { gte: from } }],
        },
      },
    },
    include: {
      pelayananRole: { select: { nama: true, level: true } },
      eventPelayanan: {
        include: {
          pelayanan: { select: { id: true, nama: true, ikon: true, warna: true } },
          event: {
            select: {
              id: true,
              judul: true,
              tanggalMulai: true,
              tanggalSelesai: true,
              jamMulai: true,
              jamSelesai: true,
              lokasi: true,
              cabang: { select: { id: true, nama: true, timezone: true } },
            },
          },
        },
      },
    },
    orderBy: { eventPelayanan: { event: { tanggalMulai: 'asc' } } },
  });
  const events = eventRows.map((r) => ({
    id: r.id,
    eventId: r.eventPelayanan.event.id,
    judul: r.eventPelayanan.event.judul,
    tanggalMulai: r.eventPelayanan.event.tanggalMulai,
    tanggalSelesai: r.eventPelayanan.event.tanggalSelesai,
    jamMulai: r.eventPelayanan.event.jamMulai,
    jamSelesai: r.eventPelayanan.event.jamSelesai,
    lokasi: r.eventPelayanan.event.lokasi,
    cabang: r.eventPelayanan.event.cabang,
    ministryId: r.eventPelayanan.pelayanan.id,
    ministryNama: r.eventPelayanan.pelayanan.nama,
    ministryIkon: r.eventPelayanan.pelayanan.ikon,
    ministryWarna: r.eventPelayanan.pelayanan.warna,
    posisi: r.pelayananRole.nama,
    posisiLevel: r.pelayananRole.level,
    canScanAttendance: r.canScanAttendance,
    catatan: r.catatan,
    tugas: parseTugas(r.tugas),
  }));

  await refreshTugasNames([
    ...teamDuties.flatMap((d) => [d.tugas, ...d.coServants.map((c) => c.tugas)]),
    ...events.map((e) => e.tugas),
  ]);

  res.json({ success: true, data: { assignments: allAssignments, events } });
});
