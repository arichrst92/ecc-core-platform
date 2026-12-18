import { ideaLogoSvg } from '../../lib/idea-logo.js';
import { xi, type ExportIcon } from '../../lib/export-icons.js';
import { peranFromLegacyName, resolvePenggembalaan } from '../../lib/penggembalaan.js';
import { purgeJemaatPersonalData } from '../../lib/data-purge.js';
import { Router } from 'express';
import multer from 'multer';
import { prisma, type Prisma } from '@ecc/database';
import {
  createJemaatSchema,
  updateJemaatSchema,
  paginationQuerySchema,
} from '@ecc/shared-types';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../lib/errors.js';
import { createOtp, maskEmail, otpTtlSeconds } from '../../lib/otp-store.js';
import { hasMenuAccessFor, requireMenu } from '../../middleware/require-menu.js';
import { requireMasterAccess } from '../../middleware/require-master-access.js';
import { z } from 'zod';
import { phoneSearchTerms } from '../../lib/phone-search.js';
import { JUNK_LABEL, invalidateJunkCache, junkMap, junkSummary } from '../../lib/junk-data.js';
import { canSeeGiving, isSukarela } from '../../lib/giving-privacy.js';
import { FOLLOWUP_LABEL, followupMap, followupSummary, type FollowupInfo } from '../../lib/jemaat-followup.js';
import { audit } from '../../lib/audit.js';
import { grantRegisterRoles } from '../../lib/onboarding-roles.js';
import { flexImageUpload } from '../../lib/image-upload.js';
import { deleteProfilePhoto, saveProfilePhoto } from '../../lib/storage.js';
import {
  parseCsv,
  validateRows,
  generateTemplateCsv,
  type RowValidation,
} from '../../lib/import-csv.js';
import { generateUniqueKode } from '../../lib/kode-reservasi.js';
import { logger } from '../../lib/logger.js';
import { jemaatWhereForStage, journeyProgress, journeyStage, journeyStageLabel } from '../../lib/spiritual-journey.js';
import { reportIcon } from '../../lib/report-icons.js';

// Helper: generate kode jemaat unik (mirip pattern reservasi).
async function generateUniqueKodeJemaat(): Promise<string> {
  return generateUniqueKode(
    async (kode) => !!(await prisma.jemaat.findUnique({ where: { kode } })),
  );
}

export const jemaatRouter = Router();

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 }, // 10 MB
  fileFilter: (_req, file, cb) => {
    const ok = ['text/csv', 'application/vnd.ms-excel', 'application/csv', 'text/plain'].includes(
      file.mimetype,
    ) || file.originalname.toLowerCase().endsWith('.csv');
    if (!ok) return cb(new Error(`File harus CSV (got: ${file.mimetype})`));
    cb(null, true);
  },
});

// Whitelist sortBy untuk jemaat list. Hanya field yang aman & masuk akal
// di-sort yang diizinkan. Default = namaLengkap.
const JEMAAT_SORT_FIELDS = new Set([
  'namaLengkap',
  'tanggalLahir',
  'tanggalBergabung',
  'cabang',
  'createdAt',
]);

function getQueryString(req: { query: Record<string, unknown> }, key: string): string | undefined {
  const v = req.query[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Where Prisma daftar jemaat (GET /admin/jemaat) dari query — dipakai juga oleh aksi
 * massal (pilih semua sesuai saringan) supaya hasilnya persis sama dengan daftar.
 */
async function buildListWhere(req: any) {
  const q = paginationQuerySchema.parse(req.query);
  const cabangId = getQueryString(req, 'cabangId');
  const sinodeId = getQueryString(req, 'sinodeId');
  const isActiveStr = getQueryString(req, 'isActive');
  const jenisKelamin = getQueryString(req, 'jenisKelamin');
  const roleId = getQueryString(req, 'roleId');
  const umurMinStr = getQueryString(req, 'umurMin');
  const umurMaxStr = getQueryString(req, 'umurMax');
  // Filter baru per request 2026-10-03
  const homecellId = getQueryString(req, 'homecellId');
  const homecellAreaId = getQueryString(req, 'homecellAreaId');
  const pelayananId = getQueryString(req, 'pelayananId');

  const where: any = {};
  applyJenisFilter(req, where);
  if (q.search) {
    where.OR = [
      { namaLengkap: { contains: q.search, mode: 'insensitive' } },
      { email: { contains: q.search, mode: 'insensitive' } },
      { noHp: { contains: q.search } },
      ...phoneSearchTerms(q.search).map((t) => ({ noHp: { contains: t } })),
      ...phoneSearchTerms(q.search).map((t) => ({ noHpKontak: { contains: t } })),
      { kode: { startsWith: q.search.trim().toUpperCase() } },
    ];
  }
  if (cabangId) where.cabangId = cabangId;
  if (sinodeId) where.cabang = { sinodeId };

  // Filter Status (Aktif/Nonaktif). "true" / "false" string dari query.
  if (isActiveStr === 'true') where.isActive = true;
  else if (isActiveStr === 'false') where.isActive = false;

  // Filter Jenis Kelamin (L/P)
  if (jenisKelamin === 'L' || jenisKelamin === 'P') {
    where.jenisKelamin = jenisKelamin;
  }

  // Filter Role: ada active JemaatRole dengan roleId tertentu
  if (roleId) {
    where.jemaatRoles = { some: { isActive: true, roleId } };
  }

  // Filter Homecell / Homecell Area: ada active HomecellMember
  if (homecellId) {
    where.homecellMembership = { some: { isActive: true, homecellId } };
  } else if (homecellAreaId) {
    where.homecellMembership = {
      some: { isActive: true, homecell: { areaId: homecellAreaId } },
    };
  }

  // Filter Ministry (Pelayanan): ada active JemaatPelayanan
  if (pelayananId) {
    where.jemaatPelayanan = { some: { isActive: true, pelayananId } };
  }
  applyProfileFilters(req, where);
  await applyLeaderAppFilters(req, where);
  applyMultiStructureFilters(req, where);
  const journeySteps = await loadJourneySteps();
  applyJourneyFilter(req, where, journeySteps);
  const junk = await applySumberJunkFilter(req, where);
  const followup = await applyFollowupFilter(req, where);

  // Filter usia: tanggalLahir antara (now - umurMax) .. (now - umurMin)
  // Mis. umurMin=20 umurMax=30 → tanggalLahir between (today-30y) and (today-20y).
  const umurMin = umurMinStr ? Number.parseInt(umurMinStr, 10) : undefined;
  const umurMax = umurMaxStr ? Number.parseInt(umurMaxStr, 10) : undefined;
  if (
    (umurMin !== undefined && Number.isFinite(umurMin)) ||
    (umurMax !== undefined && Number.isFinite(umurMax))
  ) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tanggalLahirFilter: { gte?: Date; lte?: Date } = {};
    if (umurMax !== undefined && Number.isFinite(umurMax) && umurMax >= 0) {
      const min = new Date(today);
      min.setFullYear(min.getFullYear() - umurMax - 1);
      // Lahir > today - (umurMax+1) tahun → usia ≤ umurMax (inclusive)
      tanggalLahirFilter.gte = new Date(min.getTime() + 24 * 60 * 60 * 1000);
    }
    if (umurMin !== undefined && Number.isFinite(umurMin) && umurMin >= 0) {
      const max = new Date(today);
      max.setFullYear(max.getFullYear() - umurMin);
      // Lahir ≤ today - umurMin tahun → usia ≥ umurMin
      tanggalLahirFilter.lte = max;
    }
    where.tanggalLahir = tanggalLahirFilter;
  }

  return { q, where, journeySteps, junk, followup };
}

jemaatRouter.get('/', async (req, res) => {
  const { q, where, journeySteps, junk, followup } = await buildListWhere(req);
  // Resolve sort: whitelist field, default namaLengkap, default order asc.
  const sortBy =
    q.sortBy && JEMAAT_SORT_FIELDS.has(q.sortBy) ? q.sortBy : 'namaLengkap';
  const sortOrder = q.sortOrder === 'desc' ? 'desc' : 'asc';
  // "cabang" disorted lewat nested relation cabang.nama
  const orderBy: any =
    sortBy === 'cabang'
      ? [{ cabang: { nama: sortOrder } }, { namaLengkap: 'asc' }]
      : { [sortBy]: sortOrder };

  const [data, total] = await Promise.all([
    prisma.jemaat.findMany({
      where,
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      orderBy,
      include: {
        cabang: { select: { id: true, nama: true } },
        // Aktif roles untuk tampil di kolom "Role" (compact format Role:SubRole)
        jemaatRoles: {
          where: { isActive: true },
          select: {
            roleId: true,
            subRoleId: true,
            subRoleStatusId: true,
            role: { select: { nama: true } },
            subRole: { select: { nama: true } },
            subRoleStatus: { select: { nama: true } },
          },
        },
        // Homecell Area aktif (via HomecellMember.homecell.homecellArea)
        homecellMembership: {
          where: { isActive: true },
          select: {
            homecell: {
              select: {
                id: true,
                nama: true,
                area: { select: { id: true, nama: true } },
              },
            },
          },
          take: 3,
        },
        // Pelayanan (Ministry) aktif
        jemaatPelayanan: {
          where: { isActive: true },
          select: {
            pelayanan: { select: { id: true, nama: true } },
            pelayananRole: { select: { nama: true } },
          },
          take: 3,
        },
        // User.lastLoginAt — null kalau belum pernah login / belum ada user record.
        user: { select: { lastLoginAt: true } },
      },
    }),
    prisma.jemaat.count({ where }),
  ]);
  res.json({
    success: true,
    data: data.map((d) => ({
      ...d,
      spiritualJourney: journeySteps.length ? stageOf(journeySteps, d.jemaatRoles) : null,
      // Potensial junk data: kode + label alasan (kosong = tidak ditandai).
      junk: (junk.get(d.id) ?? []).map((k) => ({ kode: k, label: JUNK_LABEL[k] ?? k })),
      // Butuh followup (sebelumnya rutin, sekarang tidak terlihat di ibadah). null = tidak.
      followup: followup.get(d.id) ?? null,
      sumber: d.legacyShiftsoftId != null ? 'SHIFTSOFT' : d.primaryGuardianId || d.registeredViaJemaatId ? 'KELUARGA' : 'APP_PORTAL',
    })),
    meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
  });
});

// ============================================================
//  Export Jemaat — CSV (Excel-compat) + HTML Print View (PDF via browser)
//  Per request 2026-10-03. Reuse where-clause builder dari list endpoint
//  supaya filter konsisten (cabang, homecell, pelayanan, usia, dst).
// ============================================================

/**
 * Filter ?sumber=SHIFTSOFT|KELUARGA|APP_PORTAL dan ?junk=1 (potensial junk data).
 * Mengembalikan peta alasan junk (dipakai untuk kolom / CSV).
 */
async function applySumberJunkFilter(req: any, where: any): Promise<Map<string, string[]>> {
  const and: any[] = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
  const sumber = getQueryString(req, 'sumber');
  if (sumber === 'SHIFTSOFT') and.push({ legacyShiftsoftId: { not: null } });
  else if (sumber === 'KELUARGA')
    and.push({ legacyShiftsoftId: null, OR: [{ primaryGuardianId: { not: null } }, { registeredViaJemaatId: { not: null } }] });
  else if (sumber === 'APP_PORTAL') and.push({ legacyShiftsoftId: null, primaryGuardianId: null, registeredViaJemaatId: null });
  const map = await junkMap();
  const junk = getQueryString(req, 'junk');
  const alasan = getQueryString(req, 'junkAlasan');
  if (junk === '1') {
    const ids = [...map.entries()].filter(([, rs]) => !alasan || rs.includes(alasan)).map(([id]) => id);
    and.push({ id: { in: ids.length ? ids : ['00000000-0000-0000-0000-000000000000'] } });
  }
  if (and.length) where.AND = and;
  return map;
}

/**
 * Filter ?followup=ya|MULAI_JARANG|LAMA (Butuh Followup, lib/jemaat-followup.ts).
 * Mengembalikan peta info followup (dipakai untuk kolom / export).
 */
async function applyFollowupFilter(req: any, where: any): Promise<Map<string, FollowupInfo>> {
  const map = await followupMap();
  const f = getQueryString(req, 'followup');
  if (f === 'ya' || f === 'MULAI_JARANG' || f === 'LAMA') {
    const ids = [...map.entries()].filter(([, v]) => f === 'ya' || v.level === f).map(([id]) => id);
    const and: any[] = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    and.push({ id: { in: ids.length ? ids : ['00000000-0000-0000-0000-000000000000'] } });
    where.AND = and;
  } else if (f === 'tidak') {
    const and: any[] = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    and.push({ id: { notIn: [...map.keys()] } });
    where.AND = and;
  }
  return map;
}

/**
 * Filter jenis: `jenis=tamu` → tamu; `jenis=semua` → keduanya; tanpa jenis → anggota saja
 * (dipakai pemilih jemaat di banyak tempat — jangan diubah).
 * `jenis=jemaat` (halaman Jemaat Portal, 2026-12): anggota + tamu yang sudah punya akun
 * Els App; saat MENCARI (nama / no HP / kode) semua tamu ikut ditemukan supaya bisa
 * dibuka & dijadikan jemaat.
 */
function applyJenisFilter(req: any, where: any) {
  const jenis = getQueryString(req, 'jenis');
  if (jenis === 'tamu') where.isTamu = true;
  else if (jenis === 'semua') return;
  else if (jenis === 'jemaat') {
    if ((getQueryString(req, 'search') ?? '').trim()) return;
    const and: any[] = Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : [];
    and.push({ OR: [{ isTamu: false }, { user: { isNot: null } }] });
    where.AND = and;
  } else where.isTamu = false;
}

/** Tahap Spiritual Journey aktif, berurutan. */
function loadJourneySteps() {
  return prisma.spiritualJourneyStep.findMany({
    where: { isActive: true },
    orderBy: [{ urutan: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, judul: true, ikon: true, roleId: true, subRoleId: true, subRoleStatusId: true },
  });
}
type JourneySteps = Awaited<ReturnType<typeof loadJourneySteps>>;

/** Filter ?journeyStage=N (tahap saat ini; 0 = belum mulai). */
function applyJourneyFilter(req: any, where: any, steps: JourneySteps) {
  const raw = getQueryString(req, 'journeyStage');
  if (raw === undefined || raw === null || raw === '') return;
  const stage = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(stage) || stage < 0 || stage > steps.length || steps.length === 0) return;
  where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), jemaatWhereForStage(steps, stage)];
}

/** Ringkasan tahap per jemaat dari role aktifnya. */
function stageOf(steps: JourneySteps, roles: { roleId: string; subRoleId: string; subRoleStatusId: string | null }[]) {
  const st = journeyStage(steps, roles);
  return { ...st, label: journeyStageLabel(st) };
}

/** Nilai khusus filter: data belum diisi. */
const KOSONG = '__kosong';

/** Filter pekerjaan & status pernikahan (?statusPekerjaan= / ?statusPernikahan=, '__kosong' = belum diisi). */
/**
 * Filter Portal 2026-11 (daftar & export):
 *   terlibatPelayanan=ya|tidak  (+ pelayananMinLevel=N → role level ≥ N; pelayanan & role aktif)
 *   homecellLeader=ya|tidak     PIC homecell aktif ATAU role PIC homecell di pelayanan penggembalaan
 *   zoneLeader=ya|tidak         PIC zona aktif ATAU role PIC zona di pelayanan penggembalaan
 *   elsApp=sudah|belum          sudah onboarding di Els App (sama dengan penerima Announcement)
 */
async function applyLeaderAppFilters(req: any, where: any) {
  const and: any[] = [];
  const terlibat = getQueryString(req, 'terlibatPelayanan');
  const minLevelStr = getQueryString(req, 'pelayananMinLevel');
  const minLevel = minLevelStr && /^\d+$/.test(minLevelStr) ? Number(minLevelStr) : null;
  const activeJp = (extra: any = {}) => ({
    isActive: true,
    pelayanan: { isActive: true },
    pelayananRole: { isActive: true, ...(minLevel !== null ? { level: { gte: minLevel } } : {}) },
    ...extra,
  });
  // Pelayanan terpilih (multi) + level → satu keanggotaan yang memenuhi keduanya.
  const pelIds = idList(req, 'pelayananIds');
  if (terlibat === 'ya') and.push({ jemaatPelayanan: { some: activeJp(pelIds.length ? { pelayananId: { in: pelIds } } : {}) } });
  else if (terlibat === 'tidak') and.push({ jemaatPelayanan: { none: { isActive: true, pelayanan: { isActive: true } } } });

  const hl = getQueryString(req, 'homecellLeader');
  const zl = getQueryString(req, 'zoneLeader');
  if (hl === 'ya' || hl === 'tidak' || zl === 'ya' || zl === 'tidak') {
    const pg = await resolvePenggembalaan();
    const NONE = '00000000-0000-0000-0000-000000000000';
    const leaderWhere = (kind: 'HOMECELL_LEADER' | 'ZONE_LEADER') => ({
      OR: [
        kind === 'HOMECELL_LEADER' ? { homecellPic: { some: { isActive: true } } } : { areaPic: { some: { isActive: true } } },
        { jemaatPelayanan: { some: { isActive: true, pelayananId: pg.pelayananId ?? NONE, pelayananRoleId: pg.roleId[kind] ?? NONE } } },
      ],
    });
    if (hl === 'ya') and.push(leaderWhere('HOMECELL_LEADER'));
    else if (hl === 'tidak') and.push({ NOT: leaderWhere('HOMECELL_LEADER') });
    if (zl === 'ya') and.push(leaderWhere('ZONE_LEADER'));
    else if (zl === 'tidak') and.push({ NOT: leaderWhere('ZONE_LEADER') });
  }

  const elsApp = getQueryString(req, 'elsApp');
  if (elsApp === 'sudah') and.push({ onboardedAt: { not: null } });
  else if (elsApp === 'belum') and.push({ onboardedAt: null });

  if (and.length) where.AND = [...(where.AND ? (Array.isArray(where.AND) ? where.AND : [where.AND]) : []), ...and];
}

/** Daftar UUID dari query "a,b,c" (multi-select Portal). */
function idList(req: any, key: string): string[] {
  const raw = getQueryString(req, key);
  if (!raw) return [];
  return raw.split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200);
}

/**
 * Multi-select Portal 2026-11: ?cabangIds=a,b (cabang jemaat), ?homecellAreaIds=a,b
 * (anggota aktif homecell di zona tsb), ?homecellIds=a,b (anggota aktif homecell tsb) &
 * ?pelayananIds=a,b (anggota aktif salah satu pelayanan tsb).
 * Dipakai bersama cabangId/homecellAreaId/homecellId lama.
 */
function applyMultiStructureFilters(req: any, where: any) {
  const cabangIds = idList(req, 'cabangIds');
  const areaIds = idList(req, 'homecellAreaIds');
  const homecellIds = idList(req, 'homecellIds');
  const pelayananIds = idList(req, 'pelayananIds');
  const and: any[] = [];
  if (pelayananIds.length) and.push({ jemaatPelayanan: { some: { isActive: true, pelayananId: { in: pelayananIds } } } });
  if (cabangIds.length) and.push({ cabangId: { in: cabangIds } });
  if (areaIds.length) and.push({ homecellMembership: { some: { isActive: true, homecell: { areaId: { in: areaIds } } } } });
  if (homecellIds.length) and.push({ homecellMembership: { some: { isActive: true, homecellId: { in: homecellIds } } } });
  if (and.length) where.AND = [...(where.AND ? (Array.isArray(where.AND) ? where.AND : [where.AND]) : []), ...and];
}

function applyProfileFilters(req: any, where: any) {
  const pekerjaan = getQueryString(req, 'statusPekerjaan');
  const nikah = getQueryString(req, 'statusPernikahan');
  if (pekerjaan) where.statusPekerjaan = pekerjaan === KOSONG ? null : pekerjaan;
  if (nikah) where.statusPernikahan = nikah === KOSONG ? null : nikah;
}

function buildJemaatWhereFromQuery(req: any): any {
  const cabangId = getQueryString(req, 'cabangId');
  const sinodeId = getQueryString(req, 'sinodeId');
  const isActiveStr = getQueryString(req, 'isActive');
  const jenisKelamin = getQueryString(req, 'jenisKelamin');
  const roleId = getQueryString(req, 'roleId');
  const umurMinStr = getQueryString(req, 'umurMin');
  const umurMaxStr = getQueryString(req, 'umurMax');
  const homecellId = getQueryString(req, 'homecellId');
  const homecellAreaId = getQueryString(req, 'homecellAreaId');
  const pelayananId = getQueryString(req, 'pelayananId');
  const search = getQueryString(req, 'search');

  const where: any = {};
  applyJenisFilter(req, where);
  if (search) {
    where.OR = [
      { namaLengkap: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { noHp: { contains: search } },
      ...phoneSearchTerms(search).map((t) => ({ noHp: { contains: t } })),
      ...phoneSearchTerms(search).map((t) => ({ noHpKontak: { contains: t } })),
      { kode: { startsWith: search.trim().toUpperCase() } },
    ];
  }
  if (cabangId) where.cabangId = cabangId;
  if (sinodeId) where.cabang = { sinodeId };
  if (isActiveStr === 'true') where.isActive = true;
  else if (isActiveStr === 'false') where.isActive = false;
  if (jenisKelamin === 'L' || jenisKelamin === 'P') where.jenisKelamin = jenisKelamin;
  if (roleId) where.jemaatRoles = { some: { isActive: true, roleId } };
  if (homecellId) where.homecellMembership = { some: { isActive: true, homecellId } };
  else if (homecellAreaId)
    where.homecellMembership = { some: { isActive: true, homecell: { areaId: homecellAreaId } } };
  if (pelayananId) where.jemaatPelayanan = { some: { isActive: true, pelayananId } };
  applyProfileFilters(req, where);

  const umurMin = umurMinStr ? Number.parseInt(umurMinStr, 10) : undefined;
  const umurMax = umurMaxStr ? Number.parseInt(umurMaxStr, 10) : undefined;
  if (
    (umurMin !== undefined && Number.isFinite(umurMin)) ||
    (umurMax !== undefined && Number.isFinite(umurMax))
  ) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const t: { gte?: Date; lte?: Date } = {};
    if (umurMax !== undefined && Number.isFinite(umurMax) && umurMax >= 0) {
      const min = new Date(today);
      min.setFullYear(min.getFullYear() - umurMax - 1);
      t.gte = new Date(min.getTime() + 24 * 60 * 60 * 1000);
    }
    if (umurMin !== undefined && Number.isFinite(umurMin) && umurMin >= 0) {
      const max = new Date(today);
      max.setFullYear(max.getFullYear() - umurMin);
      t.lte = max;
    }
    where.tanggalLahir = t;
  }
  return where;
}

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function calcAge(tanggalLahir: Date | null): number | null {
  if (!tanggalLahir) return null;
  const today = new Date();
  let age = today.getFullYear() - tanggalLahir.getFullYear();
  const m = today.getMonth() - tanggalLahir.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < tanggalLahir.getDate())) age -= 1;
  return age;
}

async function fetchJemaatForExport(where: any) {
  return prisma.jemaat.findMany({
    where,
    orderBy: { namaLengkap: 'asc' },
    include: {
      cabang: { select: { nama: true } },
      jemaatRoles: {
        where: { isActive: true },
        select: {
          roleId: true,
          subRoleId: true,
          subRoleStatusId: true,
          role: { select: { nama: true } },
          subRole: { select: { nama: true } },
          subRoleStatus: { select: { nama: true } },
        },
      },
      homecellMembership: {
        where: { isActive: true },
        select: {
          homecell: {
            select: {
              nama: true,
              // Penanggung jawab (export 2026-11): HC Leader, Zone Leader & pastor zona.
              picJemaat: { select: { namaLengkap: true, noHp: true, isActive: true } },
              area: {
                select: {
                  nama: true,
                  picJemaat: { select: { namaLengkap: true, noHp: true, isActive: true } },
                  pastors: { select: { jemaat: { select: { namaLengkap: true, noHp: true, isActive: true } } }, orderBy: { createdAt: 'asc' } },
                },
              },
            },
          },
        },
        take: 3,
      },
      jemaatPelayanan: {
        where: { isActive: true },
        select: {
          pelayananId: true,
          pelayananRoleId: true,
          pelayanan: { select: { nama: true, isActive: true } },
          pelayananRole: { select: { nama: true, level: true, isActive: true } },
        },
      },
      user: { select: { lastLoginAt: true } },
      // Kolom export 2026-11: pemimpin homecell/zona & level pelayanan tertinggi.
      homecellPic: { where: { isActive: true }, select: { id: true } },
      areaPic: { where: { isActive: true }, select: { id: true } },
      consents: {
        orderBy: { acceptedAt: 'desc' },
        take: 1,
        select: { termsVersion: true, privacyVersion: true, ageGroup: true, source: true, platform: true, acceptedAt: true },
      },
    },
  });
}

// ============================================================
//  GET /admin/jemaat/duplicates
//  Scan 3 strategi: noHp, email, nama+tanggalLahir.
//  Return array of groups, each dgn 2+ jemaat yg match + lastLoginAt.
// ============================================================
jemaatRouter.get('/duplicates', async (_req, res) => {
  const include = {
    cabang: { select: { id: true, nama: true } },
    user: { select: { lastLoginAt: true } },
  };

  // Strategy 1: duplicate noHp (ignore null + empty)
  const noHpGroups = await prisma.jemaat.groupBy({
    by: ['noHp'],
    where: { noHp: { not: null } },
    _count: { _all: true },
    having: { noHp: { _count: { gt: 1 } } },
  });
  const noHpDup = await Promise.all(
    noHpGroups.map(async (g) => {
      if (!g.noHp) return null;
      const jemaats = await prisma.jemaat.findMany({
        where: { noHp: g.noHp },
        orderBy: { createdAt: 'asc' },
        include,
      });
      return { strategy: 'noHp' as const, value: g.noHp, jemaats };
    }),
  );

  // Strategy 2: duplicate email (ignore null + empty)
  const emailGroups = await prisma.jemaat.groupBy({
    by: ['email'],
    where: { email: { not: null } },
    _count: { _all: true },
    having: { email: { _count: { gt: 1 } } },
  });
  const emailDup = await Promise.all(
    emailGroups.map(async (g) => {
      if (!g.email) return null;
      const jemaats = await prisma.jemaat.findMany({
        where: { email: g.email },
        orderBy: { createdAt: 'asc' },
        include,
      });
      return { strategy: 'email' as const, value: g.email, jemaats };
    }),
  );

  // Strategy 3: duplicate namaLengkap + tanggalLahir (require both non-null)
  const nameGroups = await prisma.jemaat.groupBy({
    by: ['namaLengkap', 'tanggalLahir'],
    where: { tanggalLahir: { not: null } },
    _count: { _all: true },
    having: { namaLengkap: { _count: { gt: 1 } } },
  });
  const nameDup = await Promise.all(
    nameGroups.map(async (g) => {
      if (!g.tanggalLahir) return null;
      const jemaats = await prisma.jemaat.findMany({
        where: { namaLengkap: g.namaLengkap, tanggalLahir: g.tanggalLahir },
        orderBy: { createdAt: 'asc' },
        include,
      });
      return {
        strategy: 'nameAndDob' as const,
        value: `${g.namaLengkap} / ${g.tanggalLahir.toISOString().slice(0, 10)}`,
        jemaats,
      };
    }),
  );

  const groups = [
    ...noHpDup.filter((g): g is NonNullable<typeof g> => g !== null),
    ...emailDup.filter((g): g is NonNullable<typeof g> => g !== null),
    ...nameDup.filter((g): g is NonNullable<typeof g> => g !== null),
  ];

  res.json({
    success: true,
    data: {
      groups,
      summary: {
        total: groups.length,
        byNoHp: noHpDup.filter(Boolean).length,
        byEmail: emailDup.filter(Boolean).length,
        byNameAndDob: nameDup.filter(Boolean).length,
      },
    },
  });
});

jemaatRouter.get('/export', async (req, res) => {
  const format = (getQueryString(req, 'format') ?? 'csv').toLowerCase();
  const where = buildJemaatWhereFromQuery(req);
  await applyLeaderAppFilters(req, where);
  applyMultiStructureFilters(req, where);
  const pg = await resolvePenggembalaan();
  const journeySteps = await loadJourneySteps();
  applyJourneyFilter(req, where, journeySteps);
  const junk = await applySumberJunkFilter(req, where);
  const followup = await applyFollowupFilter(req, where);
  const rows = await fetchJemaatForExport(where);

  const dataRows = rows.map((r: any) => {
    const roles = (r.jemaatRoles ?? [])
      .map((jr: any) =>
        jr.subRoleStatus
          ? `${jr.role.nama} → ${jr.subRole.nama} → ${jr.subRoleStatus.nama}`
          : `${jr.role.nama} → ${jr.subRole.nama}`,
      )
      .join('; ');
    const homecells = (r.homecellMembership ?? [])
      .map((hm: any) => hm.homecell.nama)
      .join('; ');
    const areas = Array.from(
      new Set(
        (r.homecellMembership ?? [])
          .map((hm: any) => hm.homecell.area?.nama)
          .filter(Boolean),
      ),
    ).join('; ');
    const ministries = (r.jemaatPelayanan ?? [])
      .slice(0, 3)
      .map((jp: any) => `${jp.pelayanan.nama} (${jp.pelayananRole.nama})`)
      .join('; ');
    const activeJp = (r.jemaatPelayanan ?? []).filter((jp: any) => jp.pelayanan.isActive && jp.pelayananRole.isActive);
    // Penanggung jawab dari homecell (beberapa homecell → digabung tanpa duplikat).
    type P = { namaLengkap: string; noHp: string | null; isActive: boolean } | null | undefined;
    const uniq = (ps: P[]) => {
      const m = new Map<string, { nama: string; noHp: string }>();
      for (const p of ps) if (p && p.isActive) m.set(`${p.namaLengkap}|${p.noHp ?? ''}`, { nama: p.namaLengkap, noHp: p.noHp ?? '' });
      return [...m.values()];
    };
    const hms = (r.homecellMembership ?? []) as any[];
    const pjHc = uniq(hms.map((hm) => hm.homecell.picJemaat));
    const pjZona = uniq(hms.map((hm) => hm.homecell.area?.picJemaat));
    const pjPastor = uniq(hms.flatMap((hm) => (hm.homecell.area?.pastors ?? []).map((x: any) => x.jemaat)));
    const fmt = (l: { nama: string; noHp: string }[]) => l.map((x) => (x.noHp ? `${x.nama} (${x.noHp})` : x.nama)).join('; ');
    return {
      pjHc,
      pjZona,
      pjPastor,
      pastorInCharge: fmt(pjPastor),
      zoneLeaderInCharge: fmt(pjZona),
      homecellLeaderInCharge: fmt(pjHc),
      kode: r.kode ?? '',
      namaLengkap: r.namaLengkap ?? '',
      jenisKelamin: r.jenisKelamin ?? '',
      usia: calcAge(r.tanggalLahir) ?? '',
      noHp: r.noHp ?? '',
      email: r.email ?? '',
      alamat: r.alamat ?? '',
      tanggalLahir: r.tanggalLahir ? new Date(r.tanggalLahir).toISOString().slice(0, 10) : '',
      pekerjaan: r.statusPekerjaan ?? '',
      namaKantor: r.namaKantor ?? '',
      statusPernikahan: r.statusPernikahan ?? '',
      tanggalPernikahan: r.tanggalPernikahan ? new Date(r.tanggalPernikahan).toISOString().slice(0, 10) : '',
      cabang: r.cabang?.nama ?? '',
      roles,
      homecellArea: areas,
      homecell: homecells,
      ministry: ministries,
      spiritualJourney: journeySteps.length ? stageOf(journeySteps, r.jemaatRoles ?? []).label : '',
      status: r.isActive ? 'Aktif' : 'Nonaktif',
      elsApp: r.onboardedAt ? 'Sudah' : 'Belum',
      homecellLeader:
        (r.homecellPic?.length ?? 0) > 0 ||
        activeJp.some((jp: any) => jp.pelayananId === pg.pelayananId && jp.pelayananRoleId === pg.roleId.HOMECELL_LEADER)
          ? 'Ya'
          : 'Tidak',
      zoneLeader:
        (r.areaPic?.length ?? 0) > 0 ||
        activeJp.some((jp: any) => jp.pelayananId === pg.pelayananId && jp.pelayananRoleId === pg.roleId.ZONE_LEADER)
          ? 'Ya'
          : 'Tidak',
      levelPelayanan: activeJp.length ? String(Math.max(...activeJp.map((jp: any) => jp.pelayananRole.level))) : '',
      tanggalBergabung: r.tanggalBergabung
        ? new Date(r.tanggalBergabung).toISOString().slice(0, 10)
        : '',
      sumber: r.legacyShiftsoftId != null ? 'Shiftsoft' : r.primaryGuardianId || r.registeredViaJemaatId ? 'Didaftarkan keluarga' : 'App / Portal',
      potensialJunk: (junk.get(r.id) ?? []).map((k: string) => JUNK_LABEL[k] ?? k).join('; '),
      followupInfo: followup.get(r.id),
      butuhFollowup: followup.get(r.id)?.label ?? '',
      followupMinggu: followup.get(r.id)?.mingguAbsen ?? '',
      followupTerakhir: followup.get(r.id) ? `${followup.get(r.id)!.terakhir}${followup.get(r.id)!.ibadahTerakhir ? ` (${followup.get(r.id)!.ibadahTerakhir})` : ''}` : '',
      followupSebelumnya: followup.get(r.id)?.kaliSebelumnya ?? '',
      followupHomecell: followup.get(r.id) ? (followup.get(r.id)!.masihHomecell ? 'Ya' : 'Tidak') : '',
      followupApp: followup.get(r.id) ? (followup.get(r.id)!.masihApp ? 'Ya' : 'Tidak') : '',
      lastLogin: r.user?.lastLoginAt
        ? new Date(r.user.lastLoginAt).toISOString().slice(0, 19).replace('T', ' ')
        : 'Belum pernah login',
    };
  });

  const HEADERS = [
    'Kode',
    'Nama Lengkap',
    'L/P',
    'Usia',
    'No HP',
    'Email',
    'Alamat',
    'Tanggal Lahir',
    'Pekerjaan',
    'Nama Kantor / Usaha',
    'Status Pernikahan',
    'Tanggal Pernikahan',
    'Cabang',
    'Role',
    'Zona',
    'Homecell',
    'Pastor In Charge',
    'Zone Leader In Charge',
    'Homecell Leader In Charge',
    'Ministry',
    'Spiritual Journey',
    'Status',
    'Els App',
    'Homecell Leader',
    'Zone Leader',
    'Level Pelayanan Tertinggi',
    'Tanggal Bergabung',
    'Last Login',
    'Sumber Data',
    'Potensial Junk',
    'Butuh Followup',
    'Minggu Tidak Hadir',
    'Terakhir Hadir Ibadah',
    'Hadir Sebelumnya (12 minggu)',
    'Masih Hadir Homecell',
    'Masih Buka Els App',
  ];
  const KEYS: (keyof (typeof dataRows)[number])[] = [
    'kode',
    'namaLengkap',
    'jenisKelamin',
    'usia',
    'noHp',
    'email',
    'alamat',
    'tanggalLahir',
    'pekerjaan',
    'namaKantor',
    'statusPernikahan',
    'tanggalPernikahan',
    'cabang',
    'roles',
    'homecellArea',
    'homecell',
    'pastorInCharge',
    'zoneLeaderInCharge',
    'homecellLeaderInCharge',
    'ministry',
    'spiritualJourney',
    'status',
    'elsApp',
    'homecellLeader',
    'zoneLeader',
    'levelPelayanan',
    'tanggalBergabung',
    'lastLogin',
    'sumber',
    'potensialJunk',
    'butuhFollowup',
    'followupMinggu',
    'followupTerakhir',
    'followupSebelumnya',
    'followupHomecell',
    'followupApp',
  ];
  const timestamp = new Date().toISOString().slice(0, 10);

  if (format === 'csv' || format === 'excel' || format === 'xlsx') {
    // UTF-8 BOM supaya Excel auto-detect encoding
    const bom = '﻿';
    const lines = [
      HEADERS.map(csvEscape).join(','),
      ...dataRows.map((row) => KEYS.map((k) => csvEscape(row[k])).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="jemaat-${timestamp}.csv"`);
    return res.send(bom + lines.join('\n'));
  }

  if (format === 'pdf' || format === 'html' || format === 'print') {
    // Server-side HTML print-view — user Ctrl+P → save as PDF.
    // Mobile: tanpa bar pratinjau + print otomatis (lihat catatan lama).
    const uaStr = (req.get('user-agent') ?? '').toLowerCase();
    const isMobileUa = /mobi|android|iphone|ipad|ipod/.test(uaStr);
    const chips = await exportFilterChips(req, journeySteps);
    const n = dataRows.length;
    const cnt = (f: (r: (typeof dataRows)[number]) => boolean) => dataRows.filter(f).length;
    const pct = (x: number) => (n ? `${Math.round((x / n) * 100)}%` : '0%');
    const laki = cnt((r) => r.jenisKelamin === 'L');
    const perempuan = cnt((r) => r.jenisKelamin === 'P');
    const app = cnt((r) => r.elsApp === 'Sudah');
    const pel = cnt((r) => r.levelPelayanan !== '');
    const hcl = cnt((r) => r.homecellLeader === 'Ya');
    const zl = cnt((r) => r.zoneLeader === 'Ya');
    const kpi = (icon: ExportIcon, color: string, label: string, value: string, sub: string) => `
<div class="kpi"><div class="kpi-ic" style="background:${color}1A;color:${color}">${xi(icon, 16, color)}</div>
<div><div class="kpi-v">${value}</div><div class="kpi-l">${label}</div><div class="kpi-s">${sub}</div></div></div>`;
    const badge = (txt: string, bg: string, fg: string, icon?: ExportIcon) =>
      txt ? `<span class="bd" style="background:${bg};color:${fg}">${icon ? xi(icon, 9, fg) : ''}${escapeHtml(txt)}</span>` : '';
    const tableBody = dataRows
      .map(
        (row, idx) => `
<tr>
  <td class="no">${idx + 1}</td>
  <td><div class="nm">${escapeHtml(row.namaLengkap)}</div><div class="sub">${escapeHtml(row.kode)}${row.jenisKelamin ? ` · ${escapeHtml(String(row.jenisKelamin))}` : ''}${row.usia !== '' ? ` · ${escapeHtml(String(row.usia))} th` : ''}</div></td>
  <td>${contactLinks(row.noHp, row.email, row.namaLengkap)}</td>
  <td><div>${escapeHtml(row.cabang)}</div><div class="sub">${escapeHtml([row.homecellArea, row.homecell].filter(Boolean).join(' › '))}</div></td>
  <td class="pj">${pjBlock('Pastor', row.pjPastor)}${pjBlock('Zone Leader', row.pjZona)}${pjBlock('HC Leader', row.pjHc)}${row.pjPastor.length || row.pjZona.length || row.pjHc.length ? '' : '<span class="sub">—</span>'}</td>
  <td>${escapeHtml(row.ministry)}${row.levelPelayanan ? `<div class="sub">Level tertinggi ${escapeHtml(row.levelPelayanan)}</div>` : ''}</td>
  <td>${escapeHtml([row.pekerjaan, row.statusPernikahan].filter(Boolean).join(' · '))}</td>
  <td>${escapeHtml(row.spiritualJourney)}</td>
  <td class="bds">${badge(row.status, row.status === 'Aktif' ? '#DCFCE7' : '#F5F5F5', row.status === 'Aktif' ? '#15803D' : '#737373')}${badge(row.elsApp === 'Sudah' ? 'Els App' : '', '#FFEDD5', '#C2410C', 'smartphone')}${badge(row.homecellLeader === 'Ya' ? 'HC Leader' : '', '#EDE9FE', '#6D28D9', 'home')}${badge(row.zoneLeader === 'Ya' ? 'Zone Leader' : '', '#E0F2FE', '#0369A1', 'mapPinned')}${
    row.followupInfo
      ? `${badge(`${row.followupInfo.label} · ${row.followupInfo.mingguAbsen} mgg`, row.followupInfo.level === 'LAMA' ? '#FEE2E2' : '#FEF3C7', row.followupInfo.level === 'LAMA' ? '#B91C1C' : '#B45309')}<div class="sub">Terakhir ${escapeHtml(row.followupInfo.terakhir)} · sebelumnya ${row.followupInfo.kaliSebelumnya}×${row.followupInfo.masihHomecell ? ' · masih homecell' : ''}${row.followupInfo.masihApp ? ' · masih buka app' : ''}</div>`
      : ''
  }</td>
</tr>`,
      )
      .join('');
    const portalUrl = (process.env.PORTAL_URL ?? 'https://portal.eccchurch.global').replace(/\/$/, '');
    const html = `<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<title>Daftar Jemaat — ${timestamp}</title>
<style>
  @page { size: 338.67mm 190.5mm; margin: 8mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 9.5px; color: #171717; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .wrap { padding: 8mm; }
  .hero { display: flex; align-items: center; gap: 14px; padding: 14px 18px; border-radius: 14px; background: linear-gradient(135deg, #F97316, #C2410C); color: #fff; }
  .hero-ic { width: 42px; height: 42px; border-radius: 12px; background: rgba(255,255,255,.18); display: flex; align-items: center; justify-content: center; }
  .hero h1 { font-size: 19px; margin: 0; }
  .hero .meta { font-size: 10.5px; opacity: .9; margin-top: 3px; display: flex; gap: 12px; flex-wrap: wrap; }
  .hero .meta span { display: inline-flex; align-items: center; gap: 4px; }
  .filters { margin-top: 10px; padding: 10px 12px; border: 1px solid #FED7AA; background: #FFF7ED; border-radius: 12px; }
  .filters .t { font-size: 10px; font-weight: 700; color: #9A3412; display: flex; align-items: center; gap: 5px; margin-bottom: 6px; text-transform: uppercase; letter-spacing: .4px; }
  .chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px; background: #fff; border: 1px solid #FDBA74; color: #7C2D12; font-size: 9.5px; }
  .chip b { font-weight: 700; }
  .none { color: #9A3412; font-size: 10px; }
  .kpis { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin: 10px 0 12px; }
  .kpi { display: flex; gap: 8px; align-items: center; padding: 8px 10px; border: 1px solid #EDEDED; border-radius: 12px; background: #fff; }
  .kpi-ic { width: 30px; height: 30px; border-radius: 9px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .kpi-v { font-size: 15px; font-weight: 800; line-height: 1.1; }
  .kpi-l { font-size: 9px; color: #525252; font-weight: 600; }
  .kpi-s { font-size: 8.5px; color: #A3A3A3; }
  table { border-collapse: separate; border-spacing: 0; width: 100%; border: 1px solid #EDEDED; border-radius: 12px; overflow: hidden; }
  thead th { background: #FFF7ED; color: #9A3412; font-size: 9px; text-transform: uppercase; letter-spacing: .3px; text-align: left; padding: 6px 7px; border-bottom: 1px solid #FED7AA; }
  td { padding: 5px 7px; border-bottom: 1px solid #F5F5F5; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #FAFAFA; }
  tbody tr { page-break-inside: avoid; }
  td.no { color: #A3A3A3; width: 22px; }
  .nm { font-weight: 700; font-size: 10px; }
  .sub { color: #737373; font-size: 8.5px; margin-top: 1px; }
  .email { word-break: break-all; }
  .ph { white-space: nowrap; }
  td.pj { min-width: 150px; }
  .pj-row { margin-bottom: 3px; }
  .pj-row:last-child { margin-bottom: 0; }
  .pj-l { display: block; font-size: 7.5px; font-weight: 700; color: #A3A3A3; text-transform: uppercase; letter-spacing: .3px; }
  .pj-p { line-height: 1.25; }
  .pj-n { font-weight: 600; font-size: 9px; }
  .pj-hp { display: inline-flex; margin-left: 4px; font-size: 8.5px; white-space: nowrap; }
  a.lnk { text-decoration: none; display: inline-flex; align-items: center; gap: 3px; }
  a.wa { color: #15803D; font-weight: 600; }
  a.email { color: #C2410C; }
  a.lnk:hover { text-decoration: underline; }
  .nm { min-width: 90px; }
  .bds { white-space: nowrap; }
  .bd { display: inline-flex; align-items: center; gap: 3px; padding: 1px 6px; border-radius: 999px; font-size: 8.5px; font-weight: 700; margin: 0 3px 3px 0; }
  thead { display: table-header-group; }
  .footer-row { display: flex; align-items: center; justify-content: space-between; margin-top: 12px; padding-top: 8px; border-top: 1px solid #EDEDED; font-size: 9px; color: #A3A3A3; }
  .powered { display: flex; align-items: center; gap: 6px; color: #737373; }
  @media print { .noprint, .noprint * { display: none !important; } .wrap { padding: 0; } }
  .noprint { padding: 10px; background: #fff7ed; border-bottom: 1px solid #fed7aa; font-size: 13px; }
  .noprint button { padding: 6px 12px; background: #ea580c; color: white; border: none; border-radius: 6px; font-size: 13px; cursor: pointer; margin-left: 8px; }
</style>
</head><body>
${
  isMobileUa
    ? ''
    : `<div class="noprint"><strong>Pratinjau — Daftar Jemaat</strong> · Tekan <kbd>Ctrl/Cmd + P</kbd> untuk simpan sebagai PDF.<button onclick="doPrint()">Print / Simpan PDF</button></div>`
}
<script>
  function doPrint() { document.querySelectorAll('.noprint').forEach(el => el.remove()); setTimeout(() => window.print(), 50); }
  window.addEventListener('beforeprint', () => { document.querySelectorAll('.noprint').forEach(el => el.style.display = 'none'); });
  ${isMobileUa ? 'setTimeout(() => window.print(), 600);' : ''}
</script>
<div class="wrap">
<div class="hero">
  <div class="hero-ic">${xi('users', 22, '#fff')}</div>
  <div style="flex:1">
    <h1>Daftar Jemaat ECC</h1>
    <div class="meta"><span>${xi('users', 11, '#fff')} ${n.toLocaleString('id-ID')} jemaat</span>${
      cnt((r) => !!r.followupInfo) ? `<span>${xi('userCheck', 11, '#fff')} ${cnt((r) => !!r.followupInfo).toLocaleString('id-ID')} butuh followup</span>` : ''
    }<span>${xi('calendar', 11, '#fff')} Diekspor ${escapeHtml(new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }))} WIB</span></div>
  </div>
  <div style="background:#fff;border-radius:10px;padding:5px 9px;display:flex"><img src="${portalUrl}/logo-ecc-church.webp" alt="ECC" onerror="this.parentElement.style.display='none'" style="height:28px;width:auto"/></div>
</div>
<div class="filters">
  <div class="t">${xi('filter', 11, '#9A3412')} Hasil filter</div>
  ${chips.length ? `<div class="chips">${chips.map((c) => `<span class="chip">${xi(c.icon, 10, '#C2410C')}<b>${escapeHtml(c.label)}:</b> ${escapeHtml(c.value)}</span>`).join('')}</div>` : '<div class="none">Tanpa filter — semua jemaat.</div>'}
</div>
<div class="kpis">
  ${kpi('users', '#EA580C', 'Total jemaat', n.toLocaleString('id-ID'), `${laki} L · ${perempuan} P`)}
  ${kpi('smartphone', '#C2410C', 'Pakai Els App', app.toLocaleString('id-ID'), `${pct(app)} dari hasil`)}
  ${kpi('heartHandshake', '#7C3AED', 'Terlibat pelayanan', pel.toLocaleString('id-ID'), pct(pel))}
  ${kpi('home', '#6D28D9', 'Homecell Leader', hcl.toLocaleString('id-ID'), pct(hcl))}
  ${kpi('mapPinned', '#0369A1', 'Zone Leader', zl.toLocaleString('id-ID'), pct(zl))}
  ${kpi('userCheck', '#15803D', 'Aktif', cnt((r) => r.status === 'Aktif').toLocaleString('id-ID'), pct(cnt((r) => r.status === 'Aktif')))}
</div>
<table>
<thead><tr><th>#</th><th>Jemaat</th><th>Kontak</th><th>Cabang › Zona › Homecell</th><th>Penanggung jawab</th><th>Pelayanan</th><th>Pekerjaan · Pernikahan</th><th>Spiritual Journey</th><th>Status</th></tr></thead>
<tbody>${tableBody || '<tr><td colspan="9" style="text-align:center;color:#A3A3A3;padding:16px">Tidak ada jemaat yang cocok dengan filter.</td></tr>'}</tbody>
</table>
<div class="footer-row">
  <div>© ${new Date().getFullYear()} Elshaddai Creative Community · Data pribadi — gunakan sesuai kebijakan privasi ECC</div>
  <div class="powered"><span>Powered by</span>${ideaLogoSvg(16)}</div>
</div>
</div>
</body></html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  }

  throw BadRequest('Format tidak dikenali. Pakai format=csv atau format=pdf.');
});


/** Satu baris penanggung jawab: label + nama (no HP → WhatsApp "Hi, <nama>"). */
function pjBlock(label: string, list: { nama: string; noHp: string }[]): string {
  if (!list.length) return '';
  const people = list
    .map((p) => {
      let d = p.noHp.replace(/\D/g, '');
      if (d.startsWith('0')) d = `62${d.slice(1)}`;
      else if (d.startsWith('8')) d = `62${d}`;
      const wa = d.length >= 8 ? `https://wa.me/${d}?text=${encodeURIComponent(`Hi, ${p.nama.trim()} `)}` : null;
      return `<div class="pj-p"><span class="pj-n">${escapeHtml(p.nama)}</span>${
        p.noHp
          ? wa
            ? `<a class="lnk wa pj-hp" href="${wa}" target="_blank" rel="noopener">${xi('whatsapp', 8, '#15803D')}${escapeHtml(p.noHp)}</a>`
            : `<span class="pj-hp">${escapeHtml(p.noHp)}</span>`
          : ''
      }</div>`;
    })
    .join('');
  return `<div class="pj-row"><span class="pj-l">${escapeHtml(label)}</span>${people}</div>`;
}

/** No HP → WhatsApp & email → mailto, dengan sapaan "Hi, <nama>" (follow-up dari PDF). */
function contactLinks(noHp: string, email: string, nama: string): string {
  const hi = `Hi, ${nama.trim()}`;
  let d = (noHp ?? '').replace(/\D/g, '');
  if (d.startsWith('0')) d = `62${d.slice(1)}`;
  else if (d.startsWith('8')) d = `62${d}`;
  const wa = d.length >= 8 ? `https://wa.me/${d}?text=${encodeURIComponent(`${hi} `)}` : null;
  const phone = noHp
    ? wa
      ? `<a class="ph lnk wa" href="${wa}" target="_blank" rel="noopener">${xi('whatsapp', 9, '#15803D')}${escapeHtml(noHp)}</a>`
      : `<div class="ph">${escapeHtml(noHp)}</div>`
    : '';
  const mail = email
    ? `<a class="sub email lnk" href="mailto:${escapeHtml(email)}?body=${encodeURIComponent(`${hi},\n\n`)}">${xi('mail', 9, '#C2410C')}${escapeHtml(email)}</a>`
    : '';
  return `${phone}${mail ? `<div>${mail}</div>` : ''}`;
}

/** Ringkasan filter aktif (label manusiawi) untuk kepala PDF daftar jemaat. */
async function exportFilterChips(req: any, steps: JourneySteps): Promise<{ icon: ExportIcon; label: string; value: string }[]> {
  const q = (k: string) => getQueryString(req, k);
  const multi = (k: string, single: string) => [...new Set([...idList(req, k), ...(q(single) && /^[0-9a-f-]{36}$/i.test(q(single)!) ? [q(single)!] : [])])];
  const cabIds = multi('cabangIds', 'cabangId');
  const zonaIds = multi('homecellAreaIds', 'homecellAreaId');
  const hcIds = multi('homecellIds', 'homecellId');
  const pelIds = multi('pelayananIds', 'pelayananId');
  const sinodeId = q('sinodeId');
  const roleId = q('roleId');
  const [cab, zona, hc, pel, sinode, role] = await Promise.all([
    cabIds.length ? prisma.cabangGereja.findMany({ where: { id: { in: cabIds } }, select: { nama: true } }) : [],
    zonaIds.length ? prisma.homecellArea.findMany({ where: { id: { in: zonaIds } }, select: { nama: true } }) : [],
    hcIds.length ? prisma.homecell.findMany({ where: { id: { in: hcIds } }, select: { nama: true } }) : [],
    pelIds.length ? prisma.pelayanan.findMany({ where: { id: { in: pelIds } }, select: { nama: true } }) : [],
    sinodeId ? prisma.sinode.findUnique({ where: { id: sinodeId }, select: { nama: true } }).catch(() => null) : null,
    roleId ? prisma.role.findUnique({ where: { id: roleId }, select: { nama: true } }).catch(() => null) : null,
  ]);
  const list = (rows: { nama: string }[]) => rows.map((r) => r.nama).join(', ');
  const out: { icon: ExportIcon; label: string; value: string }[] = [];
  const add = (icon: ExportIcon, label: string, value: string | null | undefined | false) => {
    if (value) out.push({ icon, label, value });
  };
  const yt = (v: string | undefined, ya: string, tidak: string) => (v === 'ya' ? ya : v === 'tidak' ? tidak : null);
  add('search', 'Cari', q('search'));
  add('users', 'Jenis', q('jenis') === 'tamu' ? 'Tamu (non-anggota)' : q('jenis') === 'semua' ? 'Semua (anggota & tamu)' : null);
  add('building', 'Sinode', sinode?.nama);
  add('building', 'Cabang', list(cab));
  add('mapPinned', 'Zona', list(zona));
  add('home', 'Homecell', list(hc));
  add('heartHandshake', 'Pelayanan', list(pel));
  const minLv = q('pelayananMinLevel');
  add('heartHandshake', 'Terlibat pelayanan', q('terlibatPelayanan') === 'ya' ? `Ya${minLv ? ` · level ${minLv} ke atas` : ''}` : q('terlibatPelayanan') === 'tidak' ? 'Tidak' : null);
  add('home', 'Homecell Leader', yt(q('homecellLeader'), 'Ya', 'Bukan'));
  add('mapPinned', 'Zone Leader', yt(q('zoneLeader'), 'Ya', 'Bukan'));
  add('smartphone', 'Els App', q('elsApp') === 'sudah' ? 'Sudah memakai' : q('elsApp') === 'belum' ? 'Belum memakai' : null);
  add('userCheck', 'Status', q('isActive') === 'true' ? 'Aktif' : q('isActive') === 'false' ? 'Nonaktif' : null);
  add('users', 'Jenis kelamin', q('jenisKelamin') === 'L' ? 'Laki-laki' : q('jenisKelamin') === 'P' ? 'Perempuan' : null);
  const uMin = q('umurMin');
  const uMax = q('umurMax');
  add('calendar', 'Usia', uMin || uMax ? (uMin && uMax ? `${uMin}–${uMax} th` : uMin ? `≥ ${uMin} th` : `≤ ${uMax} th`) : null);
  add('shield', 'Role', role?.nama);
  const js = q('journeyStage');
  if (js !== undefined && js !== null && js !== '') {
    const n = Number(js);
    add('route', 'Spiritual Journey', n === 0 ? 'Belum mulai' : `Tahap ${n}${steps[n - 1]?.judul ? ` · ${steps[n - 1]!.judul}` : ''}`);
  }
  const kos = (v: string | undefined) => (v === KOSONG ? 'Belum diisi' : v);
  add('briefcase', 'Pekerjaan', kos(q('statusPekerjaan')));
  add('users', 'Pernikahan', kos(q('statusPernikahan')));
  const sumber = q('sumber');
  add('database', 'Sumber data', sumber === 'SHIFTSOFT' ? 'Shiftsoft (impor)' : sumber === 'KELUARGA' ? 'Didaftarkan keluarga' : sumber === 'APP_PORTAL' ? 'App / Portal' : null);
  const fu = q('followup');
  add('userCheck', 'Butuh followup', fu === 'ya' ? 'Semua tingkat' : fu === 'MULAI_JARANG' || fu === 'LAMA' ? FOLLOWUP_LABEL[fu] : fu === 'tidak' ? 'Tidak' : null);
  add('database', 'Potensial junk', q('junk') === '1' ? (q('junkAlasan') ? JUNK_LABEL[q('junkAlasan')!] ?? q('junkAlasan')! : 'Semua alasan') : null);
  return out;
}

function escapeHtml(s: unknown): string {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * GET /admin/jemaat/by-pelayanan?pelayanan=Penggembalaan&role=Zone%20Leader&cabangId=...
 *
 * Return jemaat dengan ACTIVE JemaatPelayanan(pelayanan=X, role=Y).
 * Dipakai oleh dropdown PIC HomecellArea / Homecell untuk filter eligible jemaat.
 *
 * Filter opsional `cabangId` membatasi hasil hanya jemaat dari cabang tertentu.
 */
// GET /admin/jemaat/profile-options — nilai pekerjaan & status pernikahan yang
// ada di data (termasuk nilai lama Shiftsoft) + jumlahnya, untuk filter.
jemaatRouter.get('/profile-options', async (_req, res) => {
  const [pekerjaan, pernikahan] = await Promise.all([
    prisma.jemaat.groupBy({ by: ['statusPekerjaan'], where: { isTamu: false }, _count: { _all: true } }),
    prisma.jemaat.groupBy({ by: ['statusPernikahan'], where: { isTamu: false }, _count: { _all: true } }),
  ]);
  const shape = (rows: { value: string | null; count: number }[]) =>
    rows
      .filter((r) => r.value)
      .sort((a, b) => b.count - a.count)
      .map((r) => ({ value: r.value as string, count: r.count }));
  const steps = await loadJourneySteps();
  const journeyStages = steps.length
    ? await Promise.all(
        Array.from({ length: steps.length + 1 }, async (_x, stage) => ({
          stage,
          label: stage === 0 ? 'Belum mulai' : `Tahap ${stage} · ${steps[stage - 1]!.judul}`,
          count: await prisma.jemaat.count({ where: { isTamu: false, isActive: true, ...jemaatWhereForStage(steps, stage) } }),
        })),
      )
    : [];
  res.json({
    success: true,
    data: {
      journeyStages,
      statusPekerjaan: shape(pekerjaan.map((r) => ({ value: r.statusPekerjaan, count: r._count._all }))),
      statusPernikahan: shape(pernikahan.map((r) => ({ value: r.statusPernikahan, count: r._count._all }))),
    },
  });
});

jemaatRouter.get('/by-pelayanan', async (req, res) => {
  const pelayananNama = typeof req.query.pelayanan === 'string' ? req.query.pelayanan : undefined;
  const roleNama = typeof req.query.role === 'string' ? req.query.role : undefined;
  const cabangId = typeof req.query.cabangId === 'string' ? req.query.cabangId : undefined;
  // ?peran=ZONE_LEADER|HOMECELL_LEADER|PASTOR → pelayanan penggembalaan dari pengaturan
  // (ID, aman di-rename). Bentuk lama ?pelayanan=Penggembalaan&role=Zone Leader
  // dipetakan ke pengaturan yang sama (Portal versi lama tetap jalan).
  const peranQ = typeof req.query.peran === 'string' ? req.query.peran : undefined;
  const peran =
    peranQ === 'ZONE_LEADER' || peranQ === 'HOMECELL_LEADER' || peranQ === 'PASTOR'
      ? peranQ
      : pelayananNama?.trim().toLowerCase() === 'penggembalaan'
        ? peranFromLegacyName(roleNama)
        : null;
  if (!pelayananNama && !peran) throw BadRequest('Query "pelayanan" atau "peran" wajib');

  let membership: Prisma.JemaatPelayananWhereInput;
  if (peran) {
    const pg = await resolvePenggembalaan();
    const NONE = '00000000-0000-0000-0000-000000000000';
    membership = { isActive: true, pelayananId: pg.pelayananId ?? NONE, pelayananRoleId: pg.roleId[peran] ?? NONE };
  } else if (pelayananNama?.trim().toLowerCase() === 'penggembalaan' && !roleNama) {
    const pg = await resolvePenggembalaan();
    membership = { isActive: true, pelayananId: pg.pelayananId ?? '00000000-0000-0000-0000-000000000000' };
  } else {
    membership = {
      isActive: true,
      pelayanan: { nama: pelayananNama },
      ...(roleNama ? { pelayananRole: { nama: roleNama } } : {}),
    };
  }

  const where: any = {
    isActive: true,
    jemaatPelayanan: { some: membership },
  };
  if (cabangId) where.cabangId = cabangId;

  const data = await prisma.jemaat.findMany({
    where,
    orderBy: { namaLengkap: 'asc' },
    select: {
      id: true,
      namaLengkap: true,
      noHp: true,
      fotoUrl: true,
      cabang: { select: { id: true, nama: true } },
    },
    take: 500,
  });
  res.json({ success: true, data });
});

// Lookup by kode (untuk scan QR). Kode di-uppercase agar tahan typo case.
jemaatRouter.get('/by-kode/:kode', async (req, res) => {
  const kode = req.params.kode?.toUpperCase().trim();
  if (!kode) throw BadRequest('Kode wajib');
  const item = await prisma.jemaat.findUnique({
    where: { kode },
    select: {
      id: true,
      kode: true,
      namaLengkap: true,
      noHp: true,
      fotoUrl: true,
      isActive: true,
      cabang: { select: { id: true, nama: true } },
    },
  });
  if (!item) throw NotFound('Kode jemaat tidak ditemukan');
  res.json({ success: true, data: item });
});

// ===== Potensial junk data =====
// GET /admin/jemaat/followup-summary → { total, mulaiJarang, lama }
jemaatRouter.get('/followup-summary', async (_req, res) => {
  res.json({ success: true, data: await followupSummary() });
});

// GET /admin/jemaat/junk-summary → { total, perAlasan: { KODE: n }, label }
jemaatRouter.get('/junk-summary', async (_req, res) => {
  res.json({ success: true, data: { ...(await junkSummary()), label: JUNK_LABEL } });
});

// ===================================================================
//  Aksi massal (Portal → Jemaat): Aktifkan / Nonaktifkan / Hapus permanen
// ===================================================================
//
// Alur: Portal memilih jemaat (centang satu per satu atau "semua sesuai
// filter") → POST /bulk/preview menampilkan daftar → admin konfirmasi +
// master password → POST /bulk/apply (header X-Credential-Master).
// Jemaat yang sedang login (diri sendiri) & pengaman darurat Role Access
// (ROLE_ACCESS_ADMIN_JEMAAT_IDS) selalu dilewati.

const BULK_MAX = 2000;

const bulkSelectSchema = z.object({
  ids: z.array(z.string().uuid()).max(BULK_MAX).optional(),
  all: z.boolean().optional(),
  query: z.record(z.string()).optional(),
  exclude: z.array(z.string().uuid()).max(20000).optional(),
});

function breakGlassIds(): Set<string> {
  return new Set(
    (process.env.ROLE_ACCESS_ADMIN_JEMAAT_IDS ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );
}

function protectedReason(id: string, selfId: string | undefined): string | null {
  if (selfId && id === selfId) return 'Akun Anda sendiri';
  if (breakGlassIds().has(id)) return 'Admin pengaman Role Access';
  return null;
}

// POST /admin/jemaat/bulk/preview → daftar jemaat yang akan diproses
jemaatRouter.post('/bulk/preview', requireMenu('jemaat', 'write'), async (req, res) => {
  const body = bulkSelectSchema.parse(req.body ?? {});
  let where: Prisma.JemaatWhereInput;
  if (body.all) {
    // Pakai saringan yang sama persis dengan daftar jemaat.
    const query: Record<string, string> = { ...(body.query ?? {}) };
    delete query.page;
    delete query.limit;
    delete query.cursor;
    const built = await buildListWhere({ query });
    where = built.where;
    if (body.exclude?.length) where = { AND: [where, { id: { notIn: body.exclude } }] };
  } else {
    if (!body.ids?.length) throw BadRequest('Belum ada jemaat yang dipilih.');
    where = { id: { in: body.ids } };
  }
  const total = await prisma.jemaat.count({ where });
  if (total > BULK_MAX) {
    throw BadRequest(`Terpilih ${total} jemaat. Maksimal ${BULK_MAX} sekali proses — persempit saringan.`);
  }
  const rows = await prisma.jemaat.findMany({
    where,
    orderBy: { namaLengkap: 'asc' },
    select: {
      id: true,
      kode: true,
      namaLengkap: true,
      isActive: true,
      isTamu: true,
      cabang: { select: { nama: true } },
      user: { select: { id: true } },
    },
  });
  const selfId = req.user?.jemaatId;
  res.json({
    success: true,
    data: {
      total,
      max: BULK_MAX,
      rows: rows.map((r) => ({
        id: r.id,
        kode: r.kode,
        namaLengkap: r.namaLengkap,
        isActive: r.isActive,
        isTamu: r.isTamu,
        cabang: r.cabang?.nama ?? null,
        punyaAkun: !!r.user,
        dilewati: protectedReason(r.id, selfId),
      })),
    },
  });
});

const bulkApplySchema = z.object({
  action: z.enum(['AKTIF', 'NONAKTIF', 'HAPUS']),
  ids: z.array(z.string().uuid()).min(1).max(BULK_MAX),
});

// POST /admin/jemaat/bulk/apply (header X-Credential-Master)
jemaatRouter.post('/bulk/apply', requireMenu('jemaat', 'write'), requireMasterAccess, async (req, res) => {
  const { action, ids: rawIds } = bulkApplySchema.parse(req.body ?? {});
  if (action === 'HAPUS' && !(await hasMenuAccessFor(req.user, 'jemaat', 'delete'))) {
    throw Forbidden('Anda tidak punya akses hapus di menu Jemaat.');
  }
  const selfId = req.user?.jemaatId;
  const uniq = [...new Set(rawIds)];
  const dilewati: { id: string; alasan: string }[] = [];
  const ids: string[] = [];
  for (const id of uniq) {
    const why = protectedReason(id, selfId);
    if (why) dilewati.push({ id, alasan: why });
    else ids.push(id);
  }
  const targets = await prisma.jemaat.findMany({
    where: { id: { in: ids } },
    select: { id: true, namaLengkap: true, isActive: true, user: { select: { id: true } } },
  });
  const now = new Date();
  let berhasil = 0;
  const gagal: { id: string; nama: string; alasan: string }[] = [];

  if (action === 'AKTIF' || action === 'NONAKTIF') {
    const aktif = action === 'AKTIF';
    const ubah = targets.filter((t) => t.isActive !== aktif);
    const ubahIds = ubah.map((t) => t.id);
    await prisma.$transaction(async (tx) => {
      await tx.jemaat.updateMany({
        where: { id: { in: ubahIds } },
        data: aktif
          ? { isActive: true, deactivatedAt: null, deactivationReason: null }
          : { isActive: false, deactivatedAt: now, deactivationReason: 'Dinonaktifkan admin (Portal, aksi massal)' },
      });
      if (!aktif) {
        // Paksa keluar dari Els App / Portal: refresh token dicabut.
        const userIds = ubah.map((t) => t.user?.id).filter((x): x is string => !!x);
        if (userIds.length) {
          await tx.refreshToken.updateMany({ where: { userId: { in: userIds }, revokedAt: null }, data: { revokedAt: now } });
        }
      }
    });
    berhasil = ubah.length;
    for (const t of targets) {
      if (t.isActive === aktif) dilewati.push({ id: t.id, alasan: aktif ? 'Sudah aktif' : 'Sudah nonaktif' });
    }
  } else {
    for (const t of targets) {
      try {
        const before = await prisma.jemaat.findUnique({ where: { id: t.id } });
        if (!before) continue;
        await prisma.jemaat.delete({ where: { id: t.id } });
        berhasil++;
        audit(req, {
          action: 'DELETE',
          resource: 'jemaat',
          resourceId: before.id,
          resourceLabel: before.namaLengkap,
          before,
          metadata: { kind: 'bulk-delete' },
        });
      } catch (err: any) {
        const fk = err?.code === 'P2003' || err?.code === 'P2014';
        gagal.push({
          id: t.id,
          nama: t.namaLengkap,
          alasan: fk
            ? 'Masih dipakai di data lain (mis. transaksi / jadwal). Nonaktifkan saja.'
            : 'Gagal dihapus',
        });
        if (!fk) logger.warn({ err, jemaatId: t.id }, 'bulk delete jemaat gagal');
      }
    }
  }
  const tidakAda = ids.filter((id) => !targets.some((t) => t.id === id));
  for (const id of tidakAda) dilewati.push({ id, alasan: 'Tidak ditemukan' });

  invalidateJunkCache();
  const label = action === 'AKTIF' ? 'Aktifkan' : action === 'NONAKTIF' ? 'Nonaktifkan' : 'Hapus permanen';
  audit(req, {
    action: action === 'HAPUS' ? 'DELETE' : 'UPDATE',
    resource: 'jemaat',
    resourceLabel: `Aksi massal: ${label} ${berhasil} jemaat`,
    metadata: {
      kind: 'bulk-jemaat',
      action,
      berhasil,
      ids: action === 'HAPUS' ? undefined : targets.map((t) => t.id),
      gagal: gagal.length,
      dilewati: dilewati.length,
    },
  });
  res.json({ success: true, data: { action, berhasil, gagal, dilewati } });
});

// POST /admin/jemaat/:id/bukan-junk → tidak ditandai lagi (dan dilewati sync Shiftsoft)
jemaatRouter.post('/:id/bukan-junk', requireMenu('jemaat', 'write'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const j = await prisma.jemaat.findUnique({ where: { id }, select: { id: true, namaLengkap: true } });
  if (!j) throw NotFound('Jemaat tidak ditemukan');
  await prisma.jemaat.update({ where: { id }, data: { junkDismissedAt: new Date(), junkDismissedById: req.user?.jemaatId ?? null } });
  invalidateJunkCache();
  audit(req, { action: 'UPDATE', resource: 'jemaat', resourceId: id, resourceLabel: `${j.namaLengkap} ditandai "Bukan junk"`, metadata: { kind: 'junk-dismiss' } });
  res.json({ success: true, data: { id } });
});

jemaatRouter.get('/:id', async (req, res) => {
  const item = await prisma.jemaat.findUnique({
    where: { id: req.params.id },
    include: {
      cabang: true,
      jemaatRoles: {
        include: { role: true, subRole: true, subRoleStatus: true },
        orderBy: { tanggalMulai: 'desc' },
      },
      relasiAsal: { include: { jemaatTerkait: true, tipeRelasi: true } },
      user: { select: { lastLoginAt: true } },
    },
  });
  if (!item) throw NotFound('Jemaat tidak ditemukan');
  const steps = await loadJourneySteps();
  const active = item.jemaatRoles.filter((r) => r.isActive);
  const p = journeyProgress(steps, active);
  res.json({
    success: true,
    data: {
      ...item,
      spiritualJourney: steps.length
        ? {
            ...stageOf(steps, active),
            achievedCount: p.achievedCount,
            steps: p.steps.map((st, i) => ({ id: st.id, urutan: i + 1, judul: st.judul, ikon: st.ikon, achieved: st.achieved, isNext: st.isNext })),
          }
        : null,
    },
  });
});

// ============================================================
//  GET /admin/jemaat/:id/profile — aggregated detail (homecell + event +
//  ibadah + group + business). Dipakai halaman detail jemaat untuk render
//  semua history dalam satu request.
// ============================================================
jemaatRouter.get('/:id/profile', async (req, res) => {
  const jemaatId = req.params.id;

  const jemaat = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    select: { id: true, namaLengkap: true },
  });
  if (!jemaat) throw NotFound('Jemaat tidak ditemukan');

  // Threshold 3 bulan terakhir untuk activity indicator
  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

  const [
    homecells,
    events,
    reservasi,
    groups,
    businesses,
    visits,
    relasi,
    activityHomecell3m,
    activityEvent3m,
    activityIbadah3m,
    activityVisit3m,
  ] = await Promise.all([
    // Homecell memberships + aggregate attendance summary
    prisma.homecellMember.findMany({
      where: { jemaatId },
      orderBy: { tanggalBergabung: 'desc' },
      include: {
        homecell: {
          select: {
            id: true,
            nama: true,
            area: { select: { id: true, nama: true } },
          },
        },
      },
    }),
    // Event history
    prisma.eventParticipation.findMany({
      where: { jemaatId },
      orderBy: { registeredAt: 'desc' },
      take: 100,
      select: {
        id: true,
        status: true,
        registeredAt: true,
        attendedAt: true,
        paidAt: true,
        cancelledAt: true,
        nominalBayar: true,
        event: {
          select: {
            id: true,
            slug: true,
            judul: true,
            tanggalMulai: true,
            tanggalSelesai: true,
            lokasi: true,
            tipeBayar: true,
          },
        },
      },
    }),
    // Ibadah history (via Reservasi)
    prisma.reservasi.findMany({
      where: { jemaatId },
      orderBy: { tanggalIbadah: 'desc' },
      take: 100,
      select: {
        id: true,
        status: true,
        tanggalIbadah: true,
        reservedAt: true,
        joinedAt: true,
        cancelledAt: true,
        ibadah: {
          select: { id: true, nama: true, jamMulai: true, lokasi: true },
        },
      },
    }),
    // Group memberships
    prisma.groupMember.findMany({
      where: { jemaatId },
      orderBy: { tanggalBergabung: 'desc' },
      include: {
        group: {
          select: {
            id: true,
            nama: true,
            jenis: true,
            cabang: { select: { nama: true } },
          },
        },
      },
    }),
    // Local businesses
    prisma.localBusiness.findMany({
      where: { ownerJemaatId: jemaatId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        nama: true,
        industri: true,
        tipeBisnis: true,
        isActive: true,
        createdAt: true,
      },
    }),
    // Visit history — baik sebagai initiator maupun target
    prisma.visit.findMany({
      where: {
        OR: [{ initiatorJemaatId: jemaatId }, { targetJemaatId: jemaatId }],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        initiator: { select: { id: true, namaLengkap: true, fotoUrl: true } },
        target: { select: { id: true, namaLengkap: true, fotoUrl: true } },
      },
    }),
    // Relasi keluarga dgn foto
    prisma.jemaatRelasi.findMany({
      where: { jemaatId },
      orderBy: { createdAt: 'desc' },
      include: {
        tipeRelasi: { select: { nama: true } },
        jemaatTerkait: {
          select: {
            id: true,
            namaLengkap: true,
            fotoUrl: true,
            noHp: true,
            email: true,
            jenisKelamin: true,
            tanggalLahir: true,
          },
        },
      },
    }),
    // Activity count 3 bulan terakhir
    prisma.homecellAttendance.count({
      where: { jemaatId, scannedAt: { gte: threeMonthsAgo } },
    }),
    prisma.eventParticipation.count({
      where: {
        jemaatId,
        status: { not: 'BATAL' },
        registeredAt: { gte: threeMonthsAgo },
      },
    }),
    prisma.reservasi.count({
      where: {
        jemaatId,
        status: { not: 'CANCEL' },
        tanggalIbadah: { gte: threeMonthsAgo },
      },
    }),
    prisma.visit.count({
      where: {
        OR: [{ initiatorJemaatId: jemaatId }, { targetJemaatId: jemaatId }],
        tanggalVisit: { gte: threeMonthsAgo },
      },
    }),
  ]);

  // Activity score + tier
  const activityScore =
    activityHomecell3m + activityEvent3m + activityIbadah3m + activityVisit3m;
  let activityTier: 'PASIF' | 'KURANG_AKTIF' | 'CUKUP_AKTIF' | 'AKTIF' | 'SANGAT_AKTIF';
  if (activityScore <= 2) activityTier = 'PASIF';
  else if (activityScore <= 5) activityTier = 'KURANG_AKTIF';
  else if (activityScore <= 10) activityTier = 'CUKUP_AKTIF';
  else if (activityScore <= 20) activityTier = 'AKTIF';
  else activityTier = 'SANGAT_AKTIF';

  // Attendance per homecell — HomecellAttendance records = present only.
  // Count total scans + last attended per homecell (termasuk homecell yang
  // dipimpin sebagai PIC, jadi query selalu dijalankan).
  const attendanceRows = await prisma.homecellAttendance.findMany({
    where: { jemaatId },
    orderBy: { scannedAt: 'desc' },
    select: {
      id: true,
      scannedAt: true,
      source: true,
      scheduleId: true,
      schedule: {
        select: {
          id: true,
          homecellId: true,
          tanggal: true,
        },
      },
    },
    take: 500,
  });

  const attendanceByHomecell = new Map<
    string,
    { total: number; last: string | null; history: typeof attendanceRows }
  >();
  for (const row of attendanceRows) {
    const hcId = row.schedule?.homecellId;
    if (!hcId) continue;
    const cur = attendanceByHomecell.get(hcId) ?? {
      total: 0,
      last: null,
      history: [],
    };
    cur.total += 1;
    if (!cur.last) cur.last = row.scannedAt.toISOString();
    cur.history.push(row);
    attendanceByHomecell.set(hcId, cur);
  }

  // Homecell yang dipimpin (PIC) juga dihitung "tergabung", walau PIC tidak
  // tercatat sebagai baris anggota di homecell_member.
  const picHomecells = await prisma.homecell.findMany({
    where: { picJemaatId: jemaatId },
    select: {
      id: true,
      nama: true,
      isActive: true,
      createdAt: true,
      area: { select: { id: true, nama: true } },
    },
  });
  const picIds = new Set(picHomecells.map((h) => h.id));
  const memberIds = new Set(homecells.map((h) => h.homecellId));
  const allHomecells = [
    ...homecells.map((hm) => ({ ...hm, peran: picIds.has(hm.homecellId) ? 'PIC' : 'ANGGOTA' })),
    ...picHomecells
      .filter((h) => !memberIds.has(h.id))
      .map((h) => ({
        id: `pic-${h.id}`,
        homecellId: h.id,
        jemaatId,
        tanggalBergabung: h.createdAt,
        tanggalKeluar: null,
        isActive: h.isActive,
        peran: 'PIC',
        homecell: { id: h.id, nama: h.nama, area: h.area },
      })),
  ];

  const homecellsWithAttendance = allHomecells.map((hm) => {
    const att = attendanceByHomecell.get(hm.homecellId);
    return {
      ...hm,
      attendance: {
        totalHadir: att?.total ?? 0,
        lastAttended: att?.last ?? null,
        recentHistory: (att?.history ?? []).slice(0, 10),
      },
    };
  });

  // Zona yang dipimpin (Zone Leader / Pastor) — sering bukan anggota homecell
  // mana pun, jadi tidak terlihat di kartu Homecell.
  const zonaRows = await prisma.homecellArea.findMany({
    where: { OR: [{ picJemaatId: jemaatId }, { pastors: { some: { jemaatId } } }] },
    select: {
      id: true,
      nama: true,
      isActive: true,
      picJemaatId: true,
      cabang: { select: { nama: true } },
      pastors: { where: { jemaatId }, select: { id: true } },
      _count: { select: { homecells: { where: { isActive: true } } } },
    },
    orderBy: { nama: 'asc' },
  });
  const zonas = zonaRows.map((z) => ({
    id: z.id,
    nama: z.nama,
    cabang: z.cabang.nama,
    isActive: z.isActive,
    peran: [z.picJemaatId === jemaatId ? 'ZONE_LEADER' : null, z.pastors.length ? 'PASTOR' : null].filter(Boolean) as ('ZONE_LEADER' | 'PASTOR')[],
    homecellAktif: z._count.homecells,
  }));

  // Event sukarela: nominal pemberian hanya untuk Role Access "Lihat Nominal Pemberian Sukarela".
  const canGiving = await canSeeGiving(req.user);
  res.json({
    success: true,
    data: {
      zonas,
      homecells: homecellsWithAttendance,
      events: canGiving ? events : events.map((e) => (isSukarela(e.event.tipeBayar) ? { ...e, nominalBayar: null } : e)),
      ibadah: reservasi,
      groups,
      businesses,
      visits,
      relasi,
      activity: {
        windowDays: 90,
        score: activityScore,
        tier: activityTier,
        breakdown: {
          homecellAttendance: activityHomecell3m,
          eventParticipation: activityEvent3m,
          ibadahReservasi: activityIbadah3m,
          visit: activityVisit3m,
        },
      },
    },
  });
});

// ============================================================
//  GET /admin/jemaat/:id/export?format=pdf
//  Print-view HTML — user Ctrl+P → save as PDF.
// ============================================================
/**
 * Bagian tambahan untuk salinan milik jemaat sendiri ("Unduh data saya" —
 * hak akses/portabilitas): persetujuan, pengaturan pesan, prayer request,
 * Bible 365 dan ringkasan hak.
 */
async function selfCopyExtras(jemaatId: string): Promise<{ html: string }> {
  const [consents, privacy, prayers, plans, kontak] = await Promise.all([
    prisma.userConsent.findMany({ where: { jemaatId }, orderBy: { acceptedAt: 'desc' }, take: 10 }),
    prisma.jemaatPrivacy.findUnique({ where: { jemaatId }, select: { discoverableByPhone: true, waReminders: true, waGreetings: true, waUpdates: true } }),
    prisma.prayerRequest.findMany({ where: { jemaatId }, orderBy: { createdAt: 'desc' }, take: 50, select: { createdAt: true, kategori: true, isi: true, status: true, isAnonim: true } }),
    prisma.bible365Plan.findMany({ where: { jemaatId }, orderBy: { startDate: 'desc' }, select: { putaran: true, startDate: true, status: true, _count: { select: { readings: true, notes: true } } } }),
    prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { noHp: true, email: true, emailVerifiedAt: true, noHpSource: true, emailSource: true } }),
  ]);
  const sumber = (s: string | null | undefined) =>
    s === 'GUARDIAN' ? 'diinput wali' : s === 'ADMIN' ? 'diinput admin' : s === 'SELF_VERIFIED' ? 'terverifikasi dengan kode' : s === 'SELF' ? 'diisi sendiri, belum terverifikasi' : 'data lama';
  const t = (d: Date) => d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  const yn = (b: boolean | undefined) => (b === false ? 'Mati' : 'Aktif');
  const html = `
      <section>
        <h3>Persetujuan & Pengaturan Privasi</h3>
        ${
          consents.length
            ? `<table><thead><tr><th>Tanggal</th><th>S&amp;K</th><th>Privasi</th><th>Data sensitif</th><th>Usia</th><th>Lewat</th></tr></thead><tbody>
          ${consents.map((c) => `<tr><td>${t(c.acceptedAt)}</td><td>${escapeHtml(c.termsVersion)}</td><td>${escapeHtml(c.privacyVersion)}</td><td>${c.sensitiveData ? 'Setuju' : '-'}</td><td>${c.ageGroup === 'MINOR_WITH_GUARDIAN' ? '13–17 (izin orang tua)' : '18+'}</td><td>${escapeHtml(c.platform ?? c.source)}</td></tr>`).join('')}
          </tbody></table>`
            : '<p class="empty">Belum ada persetujuan tercatat.</p>'
        }
        <div class="info-row" style="margin-top:6px"><div class="lbl">Pesan WhatsApp &amp; email</div><div class="val">Pengingat: ${yn(privacy?.waReminders)} · Ucapan ulang tahun: ${yn(privacy?.waGreetings)} · Info aktivitas: ${yn(privacy?.waUpdates)}</div></div>
        <div class="info-row"><div class="lbl">Status kontak</div><div class="val">Nomor HP: ${kontak?.noHp ? escapeHtml(sumber(kontak.noHpSource)) : 'tidak ada'} · Email: ${kontak?.email ? (kontak.emailVerifiedAt ? 'terverifikasi' : escapeHtml(sumber(kontak.emailSource))) : 'tidak ada'}</div></div>
        <div class="info-row"><div class="lbl">Bisa dicari lewat no HP / email</div><div class="val">${privacy?.discoverableByPhone === false ? 'Tidak' : 'Ya'}</div></div>
      </section>

      <section>
        <h3>Prayer Request <span class="count">${prayers.length}</span></h3>
        ${
          prayers.length
            ? `<table><thead><tr><th>Tanggal</th><th>Kategori</th><th>Isi</th><th>Status</th></tr></thead><tbody>
          ${prayers.map((p) => `<tr><td>${t(p.createdAt)}</td><td>${escapeHtml(p.kategori)}${p.isAnonim ? ' (anonim)' : ''}</td><td>${escapeHtml(p.isi.length > 300 ? p.isi.slice(0, 300) + '…' : p.isi)}</td><td>${escapeHtml(p.status)}</td></tr>`).join('')}
          </tbody></table>`
            : '<p class="empty">Tidak ada.</p>'
        }
      </section>

      ${
        plans.length
          ? `<section>
        <h3>Bible 365</h3>
        <table><thead><tr><th>Putaran</th><th>Mulai</th><th>Status</th><th>Pasal dibaca</th><th>Catatan</th></tr></thead><tbody>
        ${plans.map((p) => `<tr><td>${p.putaran}</td><td>${t(p.startDate)}</td><td>${escapeHtml(p.status)}</td><td>${p._count.readings}</td><td>${p._count.notes}</td></tr>`).join('')}
        </tbody></table>
      </section>`
          : ''
      }

      <section style="background:#fff7ed;border-color:#fed7aa">
        <h3>Hak Anda atas data ini</h3>
        <div style="font-size:9.5px;line-height:1.5">
          Dokumen ini adalah salinan data pribadi Anda di Els App (UU PDP Indonesia, PDPA Malaysia, Privacy Act Australia).
          Ubah data di <b>Profil → Ubah Profil</b>; atur siapa yang bisa melihat & pesan WhatsApp/email di <b>Pengaturan → Privasi</b>;
          minta koreksi, salinan lengkap, atau <b>penghapusan permanen</b> ke <b>privacy@eccchurch.global</b> (dijawab paling lambat 3×24 jam).
          Simpan dokumen ini dengan aman — berisi data pribadi.
        </div>
      </section>`;
  return { html };
}

/**
 * Profil jemaat (print view → "Save as PDF"). Dipakai Portal → detail jemaat
 * (Export PDF) dan oleh jemaat sendiri lewat "Unduh data saya" (selfCopy).
 */
export async function renderJemaatProfileHtml(
  jemaatId: string,
  ctx: { apiBase: string; isMobileUa: boolean; selfCopy?: boolean },
): Promise<string> {

  const j = await prisma.jemaat.findUnique({
    where: { id: jemaatId },
    include: {
      cabang: true,
      jemaatRoles: {
        where: { isActive: true },
        include: { role: true, subRole: true, subRoleStatus: true },
      },
      jemaatPelayanan: {
        where: { isActive: true },
        include: { pelayanan: true, pelayananRole: true },
      },
      homecellMembership: {
        include: { homecell: { include: { area: true } } },
      },
      user: { select: { lastLoginAt: true } },
    },
  });
  if (!j) throw NotFound('Jemaat tidak ditemukan');

  const threeMonthsAgo = new Date();
  threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

  const [
    events,
    reservasi,
    groups,
    businesses,
    visits,
    relasi,
    actHc3m,
    actEv3m,
    actIb3m,
    actVi3m,
  ] = await Promise.all([
    prisma.eventParticipation.findMany({
      where: { jemaatId },
      orderBy: { registeredAt: 'desc' },
      take: 50,
      include: { event: { select: { judul: true, tanggalMulai: true, lokasi: true } } },
    }),
    prisma.reservasi.findMany({
      where: { jemaatId },
      orderBy: { tanggalIbadah: 'desc' },
      take: 50,
      include: { ibadah: { select: { nama: true, jamMulai: true, lokasi: true } } },
    }),
    prisma.groupMember.findMany({
      where: { jemaatId },
      include: { group: { select: { nama: true, jenis: true } } },
    }),
    prisma.localBusiness.findMany({
      where: { ownerJemaatId: jemaatId },
      select: { nama: true, industri: true, tipeBisnis: true, isActive: true, createdAt: true },
    }),
    prisma.visit.findMany({
      where: { OR: [{ initiatorJemaatId: jemaatId }, { targetJemaatId: jemaatId }] },
      orderBy: { tanggalVisit: 'desc' },
      take: 50,
      include: {
        initiator: { select: { id: true, namaLengkap: true } },
        target: { select: { id: true, namaLengkap: true } },
      },
    }),
    prisma.jemaatRelasi.findMany({
      where: { jemaatId },
      include: {
        tipeRelasi: { select: { nama: true } },
        jemaatTerkait: {
          select: {
            id: true,
            namaLengkap: true,
            fotoUrl: true,
            noHp: true,
            email: true,
            tanggalLahir: true,
            jenisKelamin: true,
          },
        },
      },
    }),
    prisma.homecellAttendance.count({
      where: { jemaatId, scannedAt: { gte: threeMonthsAgo } },
    }),
    prisma.eventParticipation.count({
      where: { jemaatId, status: { not: 'BATAL' }, registeredAt: { gte: threeMonthsAgo } },
    }),
    prisma.reservasi.count({
      where: { jemaatId, status: { not: 'CANCEL' }, tanggalIbadah: { gte: threeMonthsAgo } },
    }),
    prisma.visit.count({
      where: {
        OR: [{ initiatorJemaatId: jemaatId }, { targetJemaatId: jemaatId }],
        tanggalVisit: { gte: threeMonthsAgo },
      },
    }),
  ]);

  const expActScore = actHc3m + actEv3m + actIb3m + actVi3m;
  const expActTier =
    expActScore <= 2
      ? { label: 'Pasif', color: '#dc2626', bar: '#ef4444', emoji: '😴', pct: 10 }
      : expActScore <= 5
        ? { label: 'Kurang Aktif', color: '#c2410c', bar: '#f97316', emoji: '🙂', pct: 30 }
        : expActScore <= 10
          ? { label: 'Cukup Aktif', color: '#b45309', bar: '#f59e0b', emoji: '😊', pct: 55 }
          : expActScore <= 20
            ? { label: 'Aktif', color: '#4d7c0f', bar: '#84cc16', emoji: '🙌', pct: 80 }
            : { label: 'Sangat Aktif', color: '#047857', bar: '#10b981', emoji: '🔥', pct: 100 };


  const fmtDate = (d: Date | null | undefined) =>
    d ? new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

  // Spiritual Journey (tahap aktif berurutan, dari role aktif jemaat).
  const jSteps = await loadJourneySteps();
  const journeyDetail = jSteps.length
    ? {
        label: stageOf(jSteps, j.jemaatRoles).label,
        steps: journeyProgress(jSteps, j.jemaatRoles).steps.map((st, i) => ({
          urutan: i + 1,
          judul: st.judul,
          achieved: st.achieved,
          isNext: st.isNext,
        })),
      }
    : null;

  const calcUsia = (d: Date | null | undefined): string => {
    if (!d) return '';
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '';
    const today = new Date();
    let age = today.getFullYear() - dt.getFullYear();
    const m = today.getMonth() - dt.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < dt.getDate())) age -= 1;
    return `${age} th`;
  };

  // Base URL untuk uploads — kalau fotoUrl relative, prepend. Pakai env atau
  // request host sebagai fallback.
  const apiBase =
    process.env.PUBLIC_API_URL ?? ctx.apiBase;
  const resolveImg = (url: string | null | undefined): string => {
    if (!url) return '';
    if (/^https?:/i.test(url)) return url;
    return apiBase.replace(/\/$/, '') + url;
  };
  const qrUrl = j.kode
    ? `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=5&data=${encodeURIComponent(j.kode)}`
    : '';

  // IDEA logo — pakai file real dari portal public (sama dgn login page).
  // Portal URL dari env, default production.
  const portalBase = process.env.PORTAL_URL ?? 'https://portal.eccchurch.global';

  // === Professional CV-style layout ===
  // Sidebar (foto + QR + kontak + activity + role) | Main (anggota keluarga + histories)
  const relasiCards = relasi
    .map((r: any) => {
      const usia = calcUsia(r.jemaatTerkait.tanggalLahir);
      const sexBadge =
        r.jemaatTerkait.jenisKelamin === 'L'
          ? '<span class="chip" style="background:#dbeafe;color:#1e40af;">L</span>'
          : r.jemaatTerkait.jenisKelamin === 'P'
            ? '<span class="chip" style="background:#fce7f3;color:#be185d;">P</span>'
            : '';
      return `<div class="family-card">
      ${
        r.jemaatTerkait.fotoUrl
          ? `<img src="${resolveImg(r.jemaatTerkait.fotoUrl)}" alt="" class="family-avatar"/>`
          : `<div class="family-avatar placeholder">${escapeHtml(r.jemaatTerkait.namaLengkap.charAt(0))}</div>`
      }
      <div class="family-info">
        <div class="family-name">${escapeHtml(r.jemaatTerkait.namaLengkap)} ${sexBadge}</div>
        <div class="family-role">${escapeHtml(r.tipeRelasi.nama)}${usia ? ` · ${usia}` : ''}</div>
        ${!ctx.selfCopy && r.jemaatTerkait.noHp ? `<div class="family-contact">${reportIcon('phone', 11)} ${escapeHtml(r.jemaatTerkait.noHp)}</div>` : ''}
        ${!ctx.selfCopy && r.jemaatTerkait.email ? `<div class="family-contact">${reportIcon('mail', 11)} ${escapeHtml(r.jemaatTerkait.email)}</div>` : ''}
        ${!ctx.selfCopy && r.jemaatTerkait.tanggalLahir ? `<div class="family-contact">${reportIcon('cake', 11)} ${fmtDate(r.jemaatTerkait.tanggalLahir)}</div>` : ''}
      </div>
    </div>`;
    })
    .join('');

  const isMobileUaDetail = ctx.isMobileUa;
  const self = ctx.selfCopy ? await selfCopyExtras(jemaatId) : null;

  const html = `<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<title>${self ? 'Salinan Data Pribadi' : 'Profil Jemaat'} — ${escapeHtml(j.namaLengkap)}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif; font-size: 10.5px; color: #0f172a; margin: 0; padding: 0; line-height: 1.45; }
  .page { padding: 8mm; }

  /* Hero header */
  .hero { background: linear-gradient(135deg, #ea580c 0%, #f59e0b 100%); color: white; padding: 16px 20px; border-radius: 10px; display: flex; align-items: center; gap: 18px; margin-bottom: 16px; }
  .hero .avatar { width: 90px; height: 90px; border-radius: 50%; border: 3px solid white; object-fit: cover; flex-shrink: 0; box-shadow: 0 4px 10px rgba(0,0,0,0.15); }
  .hero .avatar.placeholder { background: white; color: #ea580c; display: flex; align-items: center; justify-content: center; font-size: 38px; font-weight: 800; }
  .hero-info { flex: 1; min-width: 0; }
  .hero h1 { font-size: 24px; margin: 0 0 4px; font-weight: 800; letter-spacing: -0.3px; }
  .hero-sub { font-size: 11px; opacity: 0.92; display: flex; gap: 8px; flex-wrap: wrap; }
  .hero-sub .pill { background: rgba(255,255,255,0.22); padding: 2px 8px; border-radius: 10px; font-weight: 600; }
  .hero-sub .pill.danger { background: rgba(220,38,38,0.9); }
  .hero .qr-box { background: white; padding: 6px; border-radius: 6px; text-align: center; flex-shrink: 0; }
  .hero .qr-box img { width: 72px; height: 72px; display: block; }
  .hero .qr-code { font-family: monospace; font-size: 9px; color: #0f172a; margin-top: 3px; letter-spacing: 0.5px; font-weight: 700; }

  /* Grid layout */
  .layout { display: grid; grid-template-columns: 220px 1fr; gap: 14px; }
  .sidebar section, .main section { background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
  .sidebar section h3, .main section h3 { font-size: 10px; margin: 0 0 8px; color: #ea580c; text-transform: uppercase; letter-spacing: 1px; font-weight: 700; padding-bottom: 4px; border-bottom: 1.5px solid #fed7aa; }

  /* Sidebar details */
  .info-row { font-size: 10px; margin-bottom: 5px; }
  .info-row .lbl { color: #64748b; font-size: 8.5px; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600; }
  .info-row .val { color: #0f172a; font-weight: 500; }
  .info-row .val.strong { font-weight: 700; }
  .info-row .val.muted { color: #94a3b8; font-style: italic; }

  /* Activity indicator */
  .activity-score { font-size: 24px; font-weight: 800; line-height: 1; }
  .activity-tier { font-size: 11px; font-weight: 700; margin-top: 2px; }
  .activity-bar-wrap { height: 8px; background: #f1f5f9; border-radius: 4px; margin: 8px 0 4px; overflow: hidden; }
  .activity-bar { height: 100%; border-radius: 4px; }
  .activity-ticks { display: flex; justify-content: space-between; font-size: 7px; color: #94a3b8; }
  .activity-breakdown { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-top: 8px; }
  .activity-breakdown .bd { padding: 4px 6px; border-radius: 4px; text-align: center; font-size: 9px; }
  .activity-breakdown .bd b { display: block; font-size: 14px; }

  /* Role chips */
  .chip { display: inline-block; padding: 2px 6px; border-radius: 10px; font-size: 9px; font-weight: 600; margin: 1px 2px 1px 0; }
  .chip.orange { background: #fed7aa; color: #9a3412; }
  .chip.green { background: #d1fae5; color: #065f46; }

  /* Family grid */
  .family-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .family-card { display: flex; gap: 6px; padding: 6px; border: 1px solid #e2e8f0; border-radius: 6px; background: #fafafa; }
  .family-avatar { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; flex-shrink: 0; border: 1.5px solid #fff; box-shadow: 0 0 0 1px #e2e8f0; }
  .family-avatar.placeholder { background: #fed7aa; color: #9a3412; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13px; }
  .family-info { min-width: 0; flex: 1; font-size: 9px; }
  .family-name { font-weight: 700; color: #0f172a; font-size: 10px; line-height: 1.2; margin-bottom: 1px; }
  .family-role { color: #ea580c; font-weight: 600; font-size: 9px; margin-bottom: 2px; }
  .family-contact { color: #64748b; font-size: 8.5px; line-height: 1.3; }

  /* Tables */
  table { border-collapse: collapse; width: 100%; margin-top: 2px; font-size: 9.5px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 4px 6px; text-align: left; vertical-align: top; }
  thead th { background: #fff7ed; color: #9a3412; font-weight: 700; font-size: 9px; text-transform: uppercase; letter-spacing: 0.3px; border-bottom: 2px solid #fed7aa; }
  tbody tr:nth-child(even) { background: #fafafa; }
  .empty { color: #94a3b8; font-style: italic; font-size: 9.5px; }

  /* Section count badge */
  .count { background: #ea580c; color: white; font-size: 8px; padding: 1px 6px; border-radius: 8px; margin-left: 4px; vertical-align: middle; font-weight: 700; }

  /* Footer */
  .footer { margin-top: 16px; padding-top: 10px; border-top: 1px solid #e2e8f0; display: flex; align-items: center; justify-content: space-between; }
  .footer .meta-txt { color: #94a3b8; font-size: 8.5px; }
  .footer .powered { display: flex; align-items: center; gap: 6px; color: #64748b; font-size: 9px; }
  .footer .powered img { height: 28px; width: auto; display: block; }

  @media print {
    .noprint, .noprint * { display: none !important; visibility: hidden !important; height: 0 !important; padding: 0 !important; margin: 0 !important; border: 0 !important; }
    .page { padding: 0 !important; } body { background: white !important; }
  }
  .noprint { padding: 12px 16px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 6px; margin: 10px; font-size: 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .noprint button { padding: 6px 14px; background: #ea580c; color: white; border: none; border-radius: 4px; font-size: 13px; cursor: pointer; font-weight: 600; }
</style></head><body>

${
  isMobileUaDetail
    ? ''
    : `<div class="noprint">
  <span><strong>Print Preview</strong> — ${self ? 'Salinan data pribadi' : 'Profil'} ${escapeHtml(j.namaLengkap)}. Tekan <kbd>Ctrl/Cmd + P</kbd> → Save as PDF.</span>
  <button onclick="doPrint()">Print / Save as PDF</button>
</div>`
}
<script>
  function doPrint() {
    document.querySelectorAll('.noprint').forEach(el => el.remove());
    setTimeout(() => window.print(), 50);
  }
  window.addEventListener('beforeprint', () => {
    document.querySelectorAll('.noprint').forEach(el => el.style.display = 'none');
  });
  ${isMobileUaDetail ? '// Mobile: auto-trigger print on load\nsetTimeout(() => window.print(), 600);' : ''}
</script>

<div class="page">
  <!-- HERO -->
  <div class="hero">
    ${
      j.fotoUrl
        ? `<img src="${resolveImg(j.fotoUrl)}" alt="${escapeHtml(j.namaLengkap)}" class="avatar"/>`
        : `<div class="avatar placeholder">${escapeHtml(j.namaLengkap.charAt(0))}</div>`
    }
    <div class="hero-info">
      <h1>${escapeHtml(j.namaLengkap)}</h1>
      <div class="hero-sub">
        ${j.kode ? `<span class="pill">#${escapeHtml(j.kode)}</span>` : ''}
        ${j.cabang?.nama ? `<span class="pill">${escapeHtml(j.cabang.nama)}</span>` : ''}
        ${j.tanggalLahir ? `<span class="pill">${calcUsia(j.tanggalLahir)}</span>` : ''}
        ${j.jenisKelamin ? `<span class="pill">${j.jenisKelamin === 'L' ? 'Laki-laki' : 'Perempuan'}</span>` : ''}
        <span class="pill ${j.isActive ? '' : 'danger'}">${j.isActive ? 'Aktif' : 'Nonaktif'}</span>
      </div>
    </div>
    ${
      qrUrl
        ? `<div class="qr-box">
            <img src="${qrUrl}" alt="QR"/>
            <div class="qr-code">${escapeHtml(j.kode ?? '')}</div>
          </div>`
        : ''
    }
  </div>

  <div class="layout">
    <!-- SIDEBAR -->
    <div class="sidebar">

      <section>
        <h3>Kontak</h3>
        <div class="info-row"><div class="lbl">No HP</div><div class="val strong">${escapeHtml(j.noHp ?? '-')}</div></div>
        <div class="info-row"><div class="lbl">Email</div><div class="val">${escapeHtml(j.email ?? '-')}</div></div>
        <div class="info-row"><div class="lbl">Alamat</div><div class="val">${escapeHtml(j.alamat ?? '-')}</div></div>
      </section>

      <section>
        <h3>Data Pribadi</h3>
        <div class="info-row"><div class="lbl">Tanggal Lahir</div><div class="val">${fmtDate(j.tanggalLahir)}${j.tanggalLahir ? ` (${calcUsia(j.tanggalLahir)})` : ''}</div></div>
        <div class="info-row"><div class="lbl">Jenis Kelamin</div><div class="val">${j.jenisKelamin === 'L' ? 'Laki-laki' : j.jenisKelamin === 'P' ? 'Perempuan' : '-'}</div></div>
        <div class="info-row"><div class="lbl">Pekerjaan</div><div class="val">${escapeHtml([j.statusPekerjaan, j.namaKantor].filter(Boolean).join(' · ') || '-')}</div></div>
        <div class="info-row"><div class="lbl">Pernikahan</div><div class="val">${escapeHtml(j.statusPernikahan ?? '-')}${j.tanggalPernikahan ? ` (${fmtDate(j.tanggalPernikahan)})` : ''}</div></div>
        <div class="info-row"><div class="lbl">Bergabung</div><div class="val">${fmtDate(j.tanggalBergabung)}</div></div>
        <div class="info-row"><div class="lbl">Last Login</div><div class="val ${j.user?.lastLoginAt ? '' : 'muted'}">${j.user?.lastLoginAt ? new Date(j.user.lastLoginAt).toLocaleString('id-ID') : 'Belum pernah'}</div></div>
      </section>

      <section>
        <h3>Keaktifan 3 Bulan ${reportIcon(expActTier.emoji, 14, expActTier.color)}</h3>
        <div class="activity-score" style="color:${expActTier.color};">${expActScore}</div>
        <div class="activity-tier" style="color:${expActTier.color};">${expActTier.label}</div>
        <div class="activity-bar-wrap">
          <div class="activity-bar" style="width:${expActTier.pct}%;background:${expActTier.bar};"></div>
        </div>
        <div class="activity-ticks">
          <span>Pasif</span><span>Kurang</span><span>Cukup</span><span>Aktif</span><span>Sangat</span>
        </div>
        <div class="activity-breakdown">
          <div class="bd" style="background:#dbeafe;color:#1e40af;"><b>${actHc3m}</b>Homecell</div>
          <div class="bd" style="background:#fed7aa;color:#9a3412;"><b>${actEv3m}</b>Event</div>
          <div class="bd" style="background:#e0e7ff;color:#3730a3;"><b>${actIb3m}</b>Ibadah</div>
          <div class="bd" style="background:#fce7f3;color:#9d174d;"><b>${actVi3m}</b>Visit</div>
        </div>
      </section>

      ${
        journeyDetail
          ? `<section>
        <h3>Spiritual Journey</h3>
        <div class="info-row"><div class="lbl">Tahap saat ini</div><div class="val strong">${escapeHtml(journeyDetail.label)}</div></div>
        ${journeyDetail.steps
          .map(
            (st) =>
              `<div style="font-size:10.5px;margin:2px 0;color:${st.achieved ? '#047857' : st.isNext ? '#b45309' : '#94a3b8'}">${
                st.achieved ? '✔' : st.isNext ? '➜' : '○'
              } ${st.urutan}. ${escapeHtml(st.judul)}</div>`,
          )
          .join('')}
      </section>`
          : ''
      }

      <section>
        <h3>Role & Pelayanan</h3>
        ${
          j.jemaatRoles.length === 0 && j.jemaatPelayanan.length === 0
            ? '<p class="empty">-</p>'
            : `${j.jemaatRoles.map((r: any) => `<span class="chip orange">${escapeHtml(r.subRoleStatus?.nama ?? r.subRole.nama)}</span>`).join(' ')}
               ${j.jemaatPelayanan.map((p: any) => `<span class="chip green">${escapeHtml(p.pelayanan.nama)}</span>`).join(' ')}`
        }
      </section>

    </div>

    <!-- MAIN -->
    <div class="main">

      <section>
        <h3>Anggota Keluarga <span class="count">${relasi.length}</span></h3>
        ${relasi.length === 0 ? '<p class="empty">Belum ada relasi keluarga.</p>' : `<div class="family-grid">${relasiCards}</div>`}
      </section>

      <section>
        <h3>Homecell <span class="count">${j.homecellMembership.length}</span></h3>
        ${
          j.homecellMembership.length === 0
            ? '<p class="empty">Belum tergabung di homecell.</p>'
            : `<table><thead><tr><th>Homecell</th><th>Area</th><th>Bergabung</th><th>Status</th></tr></thead><tbody>
              ${j.homecellMembership.map((h: any) => `<tr><td><strong>${escapeHtml(h.homecell.nama)}</strong></td><td>${escapeHtml(h.homecell.area?.nama ?? '-')}</td><td>${fmtDate(h.tanggalBergabung)}</td><td>${h.isActive ? '✓ Aktif' : 'Nonaktif'}</td></tr>`).join('')}
              </tbody></table>`
        }
      </section>

      <section>
        <h3>Riwayat Event <span class="count">${events.length}</span></h3>
        ${
          events.length === 0
            ? '<p class="empty">Belum pernah daftar event.</p>'
            : `<table><thead><tr><th>Event</th><th>Tanggal</th><th>Lokasi</th><th>Status</th></tr></thead><tbody>
              ${events.map((e: any) => `<tr><td><strong>${escapeHtml(e.event.judul)}</strong></td><td>${fmtDate(e.event.tanggalMulai)}</td><td>${escapeHtml(e.event.lokasi ?? '-')}</td><td>${escapeHtml(e.status)}</td></tr>`).join('')}
              </tbody></table>`
        }
      </section>

      <section>
        <h3>Riwayat Ibadah <span class="count">${reservasi.length}</span></h3>
        ${
          reservasi.length === 0
            ? '<p class="empty">Belum pernah reservasi ibadah.</p>'
            : `<table><thead><tr><th>Ibadah</th><th>Tanggal</th><th>Jam</th><th>Status</th></tr></thead><tbody>
              ${reservasi.map((r: any) => `<tr><td><strong>${escapeHtml(r.ibadah.nama)}</strong></td><td>${fmtDate(r.tanggalIbadah)}</td><td>${escapeHtml(r.ibadah.jamMulai ?? '-')}</td><td>${escapeHtml(r.status)}</td></tr>`).join('')}
              </tbody></table>`
        }
      </section>

      <section>
        <h3>Riwayat Visit <span class="count">${visits.length}</span></h3>
        ${
          visits.length === 0
            ? '<p class="empty">Belum ada riwayat visit.</p>'
            : `<table><thead><tr><th>Judul</th><th>Dengan</th><th>Peran</th><th>Lokasi</th><th>Tanggal</th></tr></thead><tbody>
              ${visits.map((v: any) => {
                const isInit = v.initiatorJemaatId === jemaatId;
                const other = isInit ? v.target : v.initiator;
                return `<tr><td><strong>${escapeHtml(v.judul)}</strong></td><td>${escapeHtml(other.namaLengkap)}</td><td>${isInit ? 'Mengunjungi' : 'Dikunjungi'}</td><td>${escapeHtml(v.lokasi ?? '-')}</td><td>${fmtDate(v.tanggalVisit)}</td></tr>`;
              }).join('')}
              </tbody></table>`
        }
      </section>

      <section>
        <h3>Group / Komunitas <span class="count">${groups.length}</span></h3>
        ${
          groups.length === 0
            ? '<p class="empty">Belum tergabung di group.</p>'
            : `<table><thead><tr><th>Group</th><th>Jenis</th><th>Bergabung</th><th>Status</th></tr></thead><tbody>
              ${groups.map((g: any) => `<tr><td><strong>${escapeHtml(g.group.nama)}</strong></td><td>${escapeHtml(g.group.jenis ?? '-')}</td><td>${fmtDate(g.tanggalBergabung)}</td><td>${g.isActive ? '✓ Aktif' : 'Nonaktif'}</td></tr>`).join('')}
              </tbody></table>`
        }
      </section>

      <section>
        <h3>Local Market <span class="count">${businesses.length}</span></h3>
        ${
          businesses.length === 0
            ? '<p class="empty">Belum terdaftar sebagai pemilik bisnis.</p>'
            : `<table><thead><tr><th>Bisnis</th><th>Tipe</th><th>Industri</th><th>Terdaftar</th><th>Status</th></tr></thead><tbody>
              ${businesses.map((b: any) => `<tr><td><strong>${escapeHtml(b.nama)}</strong></td><td>${escapeHtml(b.tipeBisnis)}</td><td>${escapeHtml(b.industri ?? '-')}</td><td>${fmtDate(b.createdAt)}</td><td>${b.isActive ? '✓ Aktif' : 'Nonaktif'}</td></tr>`).join('')}
              </tbody></table>`
        }
      </section>

      ${self ? self.html : ''}
    </div>
  </div>

  <div class="footer">
    <div class="meta-txt">
      © ${new Date().getFullYear()} Elshaddai Creative Community · ${self ? 'Salinan data pribadi, dibuat' : 'Export'} ${new Date().toLocaleDateString('id-ID')}${self ? ' · Pertanyaan/koreksi/hapus data: privacy@eccchurch.global' : ''}
    </div>
    <div class="powered">
      <span>Powered by</span>
      ${ideaLogoSvg(18)}
    </div>
  </div>
</div>
</body></html>`;

  return html;
}

jemaatRouter.get('/:id/export', async (req, res) => {
  const format = (getQueryString(req, 'format') ?? 'pdf').toLowerCase();
  if (format === 'csv') {
    throw BadRequest('CSV export belum didukung untuk detail jemaat. Pakai format=pdf.');
  }
  const html = await renderJemaatProfileHtml(req.params.id!, {
    apiBase: `${req.protocol}://${req.get('host')}`,
    isMobileUa: /mobi|android|iphone|ipad|ipod/.test((req.get('user-agent') ?? '').toLowerCase()),
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

jemaatRouter.post('/', requireMenu('jemaat', 'write'), async (req, res) => {
  const input = createJemaatSchema.parse(req.body);
  const kode = await generateUniqueKodeJemaat();
  const data = {
    ...input,
    kode,
    email: input.email || null,
    // Diisi admin Portal (tanpa OTP) → ditandai ADMIN.
    emailSource: input.email ? 'ADMIN' : null,
    noHpSource: input.noHp ? 'ADMIN' : null,
    tanggalLahir: input.tanggalLahir ? new Date(input.tanggalLahir) : undefined,
    tanggalBergabung: input.tanggalBergabung ? new Date(input.tanggalBergabung) : undefined,
    tanggalPernikahan: input.tanggalPernikahan ? new Date(input.tanggalPernikahan) : null,
  };
  const created = await prisma.jemaat.create({ data });
  audit(req, { action: 'CREATE', resource: 'jemaat', resourceId: created.id, resourceLabel: created.namaLengkap, after: created });
  res.status(201).json({ success: true, data: created });
});

/**
 * POST /admin/jemaat/:id/login-code — "Kode masuk sementara" dari admin cabang.
 * Jalan terakhir saat WhatsApp & email gangguan: 6 digit, 10 menit, sekali
 * pakai. Jemaat memasukkannya di layar OTP biasa (nomor HP / email miliknya).
 * Kode lama yang belum dipakai dibatalkan. Tercatat di audit log.
 */
// ============================================================
//  POST /admin/jemaat/:id/jadikan-jemaat { jenis?: JEMAAT_TETAP | NEW_COMER }
//  Tamu → jemaat (anggota) oleh admin Portal (2026-12). Data & riwayat tamu
//  tetap (ID sama); role diberikan sesuai Portal → Onboarding Config
//  (bawaan: New Comer bila kategori tamu New Comer, selain itu Jemaat Tetap).
// ============================================================
jemaatRouter.post('/:id/jadikan-jemaat', requireMenu('jemaat', 'write'), async (req, res) => {
  const { jenis } = z.object({ jenis: z.enum(['JEMAAT_TETAP', 'NEW_COMER']).optional() }).parse(req.body ?? {});
  const before = await prisma.jemaat.findUnique({
    where: { id: req.params.id },
    select: { id: true, namaLengkap: true, isTamu: true, isActive: true, tamuKategori: true, dataPurgedAt: true },
  });
  if (!before) throw NotFound('Jemaat tidak ditemukan');
  if (before.dataPurgedAt) throw BadRequest('Data pribadi orang ini sudah dihapus.');
  if (!before.isTamu) throw BadRequest(`${before.namaLengkap} sudah berstatus jemaat.`);
  const pilih = jenis ?? (before.tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'JEMAAT_TETAP');
  await prisma.jemaat.update({
    where: { id: before.id },
    data: { isTamu: false, isActive: true, tamuStatus: 'TERDAFTAR', tamuStatusUpdatedAt: new Date(), tamuStatusUpdatedById: req.user?.jemaatId ?? null },
  });
  let roles = 0;
  try {
    roles = await grantRegisterRoles(before.id, pilih);
  } catch {
    // Role gagal diberikan → status tetap berubah; admin bisa menambah role manual.
  }
  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat',
    resourceId: before.id,
    resourceLabel: `Tamu dijadikan jemaat: ${before.namaLengkap}`,
    before: { isTamu: true, isActive: before.isActive },
    after: { isTamu: false, isActive: true },
    metadata: { kind: 'tamu-jadi-jemaat', jenis: pilih, roleDiberikan: roles },
  });
  res.json({ success: true, data: { id: before.id, isTamu: false, jenis: pilih, roleDiberikan: roles } });
});

jemaatRouter.post('/:id/login-code', requireMenu('jemaat', 'write'), async (req, res) => {
  if (req.pat) throw Forbidden('Token API tidak boleh membuat kode masuk.');
  const j = await prisma.jemaat.findUnique({
    where: { id: req.params.id },
    select: { id: true, namaLengkap: true, noHp: true, email: true, isActive: true, isTamu: true, cabang: { select: { nama: true } } },
  });
  if (!j) throw NotFound('Jemaat tidak ditemukan');
  if (!j.isActive || j.isTamu) throw BadRequest('Kode masuk hanya untuk anggota aktif.');
  if (!j.noHp && !j.email) {
    throw BadRequest('Jemaat ini belum punya nomor HP maupun email. Lengkapi salah satu dulu (dipakai untuk masuk).');
  }
  const now = new Date();
  await prisma.otpVerification.updateMany({
    where: { jemaatId: j.id, purpose: 'ADMIN_CODE', usedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: now },
  });
  const ttl = otpTtlSeconds('admin');
  const { row, otp } = await createOtp(j.noHp ? { noHp: j.noHp } : { email: j.email! }, 'ADMIN_CODE', {
    ttlSeconds: ttl,
    req,
    jemaatId: j.id,
    createdByUserId: req.user?.sub ?? null,
    provider: 'admin',
  });
  audit(req, {
    action: 'CREATE',
    resource: 'login_code',
    resourceId: j.id,
    resourceLabel: `Kode masuk sementara untuk ${j.namaLengkap}`,
    metadata: { kind: 'admin-login-code', otpId: row.id, expiresAt: row.expiresAt },
  });
  res.status(201).json({
    success: true,
    data: {
      kode: otp,
      expiresAt: row.expiresAt,
      expiresInMinutes: Math.round(ttl / 60),
      namaLengkap: j.namaLengkap,
      // Jemaat masuk dengan pilihan ini di app, lalu memasukkan kode di layar OTP.
      loginWith: j.noHp
        ? { channel: 'whatsapp', label: `${j.noHp.slice(0, 5)}••••${j.noHp.slice(-3)}` }
        : { channel: 'email', label: maskEmail(j.email!) },
      alsoEmail: j.noHp && j.email ? maskEmail(j.email) : null,
    },
  });
});

jemaatRouter.patch('/:id', requireMenu('jemaat', 'write'), async (req, res) => {
  const input = updateJemaatSchema.parse(req.body);
  const data = {
    ...input,
    tanggalLahir: input.tanggalLahir ? new Date(input.tanggalLahir) : undefined,
    tanggalBergabung: input.tanggalBergabung ? new Date(input.tanggalBergabung) : undefined,
    tanggalPernikahan:
      input.tanggalPernikahan === undefined ? undefined : input.tanggalPernikahan ? new Date(input.tanggalPernikahan) : null,
  };
  const before = await prisma.jemaat.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Jemaat tidak ditemukan');
  // Kontak yang diubah admin (tanpa OTP) → ditandai ADMIN; email jadi belum terverifikasi.
  const contactMeta: Record<string, unknown> = {};
  if (input.email !== undefined && (input.email || null) !== (before.email ?? null)) {
    Object.assign(contactMeta, { emailSource: input.email ? 'ADMIN' : null, emailVerifiedAt: null });
  }
  if (input.noHp !== undefined && (input.noHp || null) !== (before.noHp ?? null)) {
    contactMeta.noHpSource = input.noHp ? 'ADMIN' : null;
  }
  // portalEditedAt → sync Shiftsoft tidak lagi menimpa data pribadi jemaat ini.
  const updated = await prisma.jemaat.update({ where: { id: req.params.id }, data: { ...data, ...contactMeta, portalEditedAt: new Date() } });
  invalidateJunkCache();
  audit(req, { action: 'UPDATE', resource: 'jemaat', resourceId: updated.id, resourceLabel: updated.namaLengkap, before, after: updated });
  res.json({ success: true, data: updated });
});

/**
 * Foto profil jemaat dari Portal (Edit profil → Ganti foto). Portal memotong
 * 1:1 di browser; server mengonversi ke WebP (maks 800 px) — sama dengan foto
 * yang diunggah jemaat sendiri dari app, jadi langsung tampil di Els App.
 */
jemaatRouter.post('/:id/foto', requireMenu('jemaat', 'write'), flexImageUpload(), async (req, res) => {
  if (!req.file) throw BadRequest('File foto wajib (multipart/form-data, field "foto").');
  const j = await prisma.jemaat.findUnique({ where: { id: req.params.id }, select: { id: true, namaLengkap: true, fotoUrl: true, dataPurgedAt: true } });
  if (!j) throw NotFound('Jemaat tidak ditemukan');
  if (j.dataPurgedAt) throw BadRequest('Data pribadi jemaat ini sudah dihapus permanen.');
  const fotoUrl = await saveProfilePhoto('jemaat', j.id, req.file.buffer);
  const updated = await prisma.jemaat.update({ where: { id: j.id }, data: { fotoUrl }, select: { id: true, fotoUrl: true } });
  audit(req, {
    action: 'UPLOAD_PHOTO',
    resource: 'jemaat',
    resourceId: j.id,
    resourceLabel: j.namaLengkap,
    metadata: { kind: 'admin-foto-portal', size: req.file.size, replaced: !!j.fotoUrl },
  });
  res.json({ success: true, data: updated });
});

jemaatRouter.delete('/:id/foto', requireMenu('jemaat', 'write'), async (req, res) => {
  const j = await prisma.jemaat.findUnique({ where: { id: req.params.id }, select: { id: true, namaLengkap: true } });
  if (!j) throw NotFound('Jemaat tidak ditemukan');
  await deleteProfilePhoto('jemaat', j.id);
  await prisma.jemaat.update({ where: { id: j.id }, data: { fotoUrl: null } });
  audit(req, { action: 'UPLOAD_PHOTO', resource: 'jemaat', resourceId: j.id, resourceLabel: j.namaLengkap, metadata: { kind: 'admin-foto-portal-delete' } });
  res.json({ success: true, data: { id: j.id, fotoUrl: null } });
});

// Kepatuhan no. 5 — hapus/samarkan data pribadi permanen atas permintaan
// jemaat (Kebijakan Privasi Bag. 10). Baris tetap ada supaya statistik
// kehadiran historis tidak berubah; nama/kontak/foto/catatan dihapus.
jemaatRouter.post('/:id/purge', requireMenu('jemaat', 'delete'), async (req, res) => {
  const body = z.object({ confirmText: z.literal('HAPUS PERMANEN'), reason: z.string().trim().min(3).max(300) }).parse(req.body ?? {});
  const before = await prisma.jemaat.findUnique({ where: { id: req.params.id }, select: { id: true, namaLengkap: true, kode: true, dataPurgedAt: true } });
  if (!before) throw NotFound('Jemaat tidak ditemukan');
  if (before.dataPurgedAt) throw Conflict('Data jemaat ini sudah dihapus permanen.');
  await purgeJemaatPersonalData(before.id, `Permintaan jemaat: ${body.reason}`);
  audit(req, {
    action: 'DELETE',
    resource: 'jemaat_personal_data',
    resourceId: before.id,
    resourceLabel: `Hapus data permanen: ${before.kode ?? before.id}`,
    metadata: { reason: body.reason },
  });
  res.json({ success: true, data: { purged: true } });
});

jemaatRouter.delete('/:id', requireMenu('jemaat', 'delete'), async (req, res) => {
  const before = await prisma.jemaat.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Jemaat tidak ditemukan');
  await prisma.jemaat.delete({ where: { id: req.params.id } });
  audit(req, { action: 'DELETE', resource: 'jemaat', resourceId: before.id, resourceLabel: before.namaLengkap, before });
  res.status(204).end();
});

// ===================================================================
//  CSV Bulk Import
// ===================================================================

/**
 * GET /admin/jemaat/import/template — download template CSV dengan contoh.
 */
jemaatRouter.get('/import/template', (_req, res) => {
  const csv = generateTemplateCsv();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="template-import-jemaat.csv"');
  res.send(csv);
});

/**
 * POST /admin/jemaat/import/preview — parse + validate CSV, return per-row report.
 * Tidak insert apapun ke DB. Frontend bisa display preview table dan biarkan user
 * fix/turunkan errors sebelum commit.
 */
jemaatRouter.post('/import/preview', requireMenu('jemaat', 'write'), csvUpload.single('file'), async (req, res) => {
  if (!req.file) throw BadRequest('File CSV wajib (field name: file)');

  let parseResult;
  try {
    parseResult = parseCsv(req.file.buffer);
  } catch (err: any) {
    throw BadRequest(err.message);
  }

  const validations = validateRows(parseResult.rows);
  const enriched = await enrichWithDbChecks(validations);

  const summary = summarize(enriched);
  res.json({ success: true, data: { rows: enriched, summary } });
});

/**
 * POST /admin/jemaat/import/commit — actually insert. Hanya row yang valid yang diinsert.
 * Wrapped dalam transaction supaya atomik (semua-or-nothing).
 * Body opsional: `skipErrors=true` (default true) untuk insert hanya yang valid;
 * jika `false`, satu error apa pun rollback semuanya.
 */
jemaatRouter.post('/import/commit', requireMenu('jemaat', 'write'), csvUpload.single('file'), async (req, res) => {
  if (!req.file) throw BadRequest('File CSV wajib (field name: file)');
  const skipErrors = req.body.skipErrors !== 'false';

  let parseResult;
  try {
    parseResult = parseCsv(req.file.buffer);
  } catch (err: any) {
    throw BadRequest(err.message);
  }

  const validations = validateRows(parseResult.rows);
  const enriched = await enrichWithDbChecks(validations);
  const validRows = enriched.filter((r) => r.errors.length === 0 && r.parsed && r.cabangId);
  const errorRows = enriched.filter((r) => r.errors.length > 0);

  if (!skipErrors && errorRows.length > 0) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'IMPORT_HAS_ERRORS',
        message: `${errorRows.length} row error. Set skipErrors=true untuk lewati & insert yang valid.`,
        details: { summary: summarize(enriched) },
      },
    });
  }

  // Pre-generate kode untuk semua row (di luar transaction supaya bisa retry
  // collision per kode tanpa rollback besar).
  const kodeList: string[] = [];
  for (let i = 0; i < validRows.length; i++) {
    kodeList.push(await generateUniqueKodeJemaat());
  }

  // Batch insert dalam transaction
  const inserted = await prisma.$transaction(async (tx) => {
    const created: { id: string; namaLengkap: string }[] = [];
    for (let i = 0; i < validRows.length; i++) {
      const row = validRows[i]!;
      const r = row.parsed!;
      const c = await tx.jemaat.create({
        data: {
          cabangId: row.cabangId!,
          namaLengkap: r.namaLengkap,
          kode: kodeList[i]!,
          email: r.email,
          noHp: r.noHp,
          jenisKelamin: r.jenisKelamin ?? undefined,
          tanggalLahir: r.tanggalLahir ?? undefined,
          alamat: r.alamat,
          tanggalBergabung: r.tanggalBergabung ?? undefined,
        },
        select: { id: true, namaLengkap: true },
      });
      created.push(c);
    }
    return created;
  });

  // Audit di luar transaction (fire-and-forget)
  audit(req, {
    action: 'CREATE',
    resource: 'jemaat',
    resourceLabel: `Bulk import ${inserted.length} jemaat`,
    metadata: {
      totalRows: parseResult.totalRows,
      insertedCount: inserted.length,
      errorCount: errorRows.length,
      skipErrors,
    },
  });

  logger.info(
    { inserted: inserted.length, errors: errorRows.length, total: parseResult.totalRows },
    'CSV jemaat import committed',
  );

  res.json({
    success: true,
    data: {
      insertedCount: inserted.length,
      errorCount: errorRows.length,
      totalRows: parseResult.totalRows,
      inserted,
      summary: summarize(enriched),
    },
  });
});

// ----------------- helpers -----------------

interface EnrichedRow extends RowValidation {
  cabangId: string | null;
  cabangName: string | null;
  duplicateNoHp: boolean;
  duplicateEmail: boolean;
}

/** Tambah info dari DB: lookup kode_cabang → cabangId, cek duplicate noHp/email. */
async function enrichWithDbChecks(validations: RowValidation[]): Promise<EnrichedRow[]> {
  const codes = new Set(validations.map((v) => v.parsed?.kodeCabang).filter(Boolean) as string[]);
  const noHps = new Set(validations.map((v) => v.parsed?.noHp).filter(Boolean) as string[]);
  const emails = new Set(validations.map((v) => v.parsed?.email).filter(Boolean) as string[]);

  const [cabangs, existingNoHps, existingEmails] = await Promise.all([
    codes.size > 0
      ? prisma.cabangGereja.findMany({ where: { kode: { in: [...codes] } }, select: { id: true, nama: true, kode: true } })
      : Promise.resolve([]),
    noHps.size > 0
      ? prisma.jemaat.findMany({ where: { noHp: { in: [...noHps] } }, select: { noHp: true } })
      : Promise.resolve([]),
    emails.size > 0
      ? prisma.jemaat.findMany({ where: { email: { in: [...emails] } }, select: { email: true } })
      : Promise.resolve([]),
  ]);

  const cabangMap = new Map(cabangs.map((c) => [c.kode, c]));
  const dupNoHp = new Set(existingNoHps.map((j) => j.noHp));
  const dupEmail = new Set(existingEmails.map((j) => j.email));

  return validations.map((v) => {
    const cabang = v.parsed ? cabangMap.get(v.parsed.kodeCabang) : null;
    const duplicateNoHp = !!(v.parsed?.noHp && dupNoHp.has(v.parsed.noHp));
    const duplicateEmail = !!(v.parsed?.email && dupEmail.has(v.parsed.email));

    const extraErrors: string[] = [...v.errors];
    if (v.parsed && !cabang) extraErrors.push(`kode_cabang: "${v.parsed.kodeCabang}" tidak ditemukan`);
    if (duplicateNoHp) extraErrors.push(`no_hp: sudah terdaftar di sistem`);
    if (duplicateEmail) extraErrors.push(`email: sudah terdaftar di sistem`);

    return {
      ...v,
      errors: extraErrors,
      cabangId: cabang?.id ?? null,
      cabangName: cabang?.nama ?? null,
      duplicateNoHp,
      duplicateEmail,
    };
  });
}

function summarize(rows: EnrichedRow[]) {
  return {
    total: rows.length,
    valid: rows.filter((r) => r.errors.length === 0).length,
    invalid: rows.filter((r) => r.errors.length > 0).length,
  };
}
