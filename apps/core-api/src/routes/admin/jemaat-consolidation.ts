/**
 * Konsolidasi data jemaat dari spreadsheet (rekap manual Shiftsoft) — human check.
 *
 *   POST /admin/jemaat-consolidation/preview   multipart file=.xlsx, ?sheet=Data
 *        → baris sheet + hasil pencocokan ke DB + diff per field + rencana
 *          area/homecell/leader/ministry. TIDAK menulis apa pun.
 *   POST /admin/jemaat-consolidation/apply     JSON keputusan dari GUI
 *        → tulis hanya yang dipilih admin. Baris yang tidak ada di production
 *          bisa dicentang "tambahkan sebagai jemaat baru" (`create`) → jemaat
 *          dibuat di cabang sheet, lalu diproses sama (role, homecell, ministry).
 *
 * Fulltimer only. Role sheet diabaikan — semua jemaat dipastikan punya
 * role Jemaat → Jemaat Tetap.
 *
 * Kolom "Spiritual Journey" (mis. "Expand"): jemaat diberi role yang
 * disyaratkan tahap tersebut DAN semua tahap sebelumnya (yang belum dipenuhi).
 *
 * Kolom Tanggal Lahir & Jenis Kelamin: seperti field lain (isi yang kosong,
 * yang berbeda dipilih admin).
 *
 * Kolom Nama/Email/No HP Ayah, Ibu, Wali: dicocokkan ke jemaat yang ada
 * (email / no HP / nama) atau dibuat sebagai jemaat baru, lalu dihubungkan
 * dua arah di Keluarga (anak → Ayah/Ibu/Wali, orang tua → Anak). Relasi yang
 * sudah ada antara dua orang yang sama tidak diubah. Tanpa notifikasi/WA.
 */
import { peranFromLegacyName, resolvePenggembalaan } from '../../lib/penggembalaan.js';
import { Router } from 'express';
import multer from 'multer';
import { prisma, type Prisma } from '@ecc/database';
import { z } from 'zod';
import { requireFulltimer } from '../../middleware/require-auth.js';
import { BadRequest, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { readXlsx } from '../../lib/xlsx-lite.js';
import { generateUniqueKode } from '../../lib/kode-reservasi.js';
import {
  DIFF_FIELDS,
  GUARDIAN_GENDER,
  GUARDIAN_ROLES,
  GUARDIAN_TIPE,
  buildIndex,
  normalizeEmail,
  normalizePhone,
  personKeys,
  diffField,
  majority,
  matchRow,
  journeyStepsToGrant,
  normalizeName,
  similarNames,
  parseSheetRows,
  parseStructureSheet,
  suggestJourneyStep,
  suggestPelayanan,
  suggestPelayananRole,
  suggestPenugasanMinistry,
  guessPeranLevel,
  mergePenugasanCatatan,
  splitMinistries,
  splitPenugasan,
  type GuardianRole,
  type JemaatLite,
} from '../../lib/jemaat-consolidation.js';
import { reciprocalTipeNama } from '../../lib/family-relation.js';

export const jemaatConsolidationRouter = Router();
jemaatConsolidationRouter.use(requireFulltimer);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

async function loadAllJemaat(): Promise<JemaatLite[]> {
  const rows = await prisma.jemaat.findMany({
    select: {
      id: true,
      kode: true,
      namaLengkap: true,
      email: true,
      noHp: true,
      alamat: true,
      statusPernikahan: true,
      tanggalBergabungGereja: true,
      tanggalLahir: true,
      jenisKelamin: true,
      cabangId: true,
      cabang: { select: { nama: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    kode: r.kode,
    namaLengkap: r.namaLengkap,
    email: r.email,
    noHp: r.noHp,
    alamat: r.alamat,
    statusPernikahan: r.statusPernikahan,
    tanggalBergabungGereja: r.tanggalBergabungGereja
      ? r.tanggalBergabungGereja.toISOString().slice(0, 10)
      : null,
    tanggalLahir: r.tanggalLahir ? r.tanggalLahir.toISOString().slice(0, 10) : null,
    jenisKelamin: r.jenisKelamin,
    cabangId: r.cabangId,
    cabangNama: r.cabang.nama,
  }));
}

/** Tahap Spiritual Journey aktif, urut. */
async function loadJourneySteps() {
  return prisma.spiritualJourneyStep.findMany({
    where: { isActive: true },
    orderBy: [{ urutan: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      judul: true,
      urutan: true,
      roleId: true,
      subRoleId: true,
      subRoleStatusId: true,
      role: {
        select: {
          nama: true,
          subRoles: { where: { isActive: true }, orderBy: { nama: 'asc' }, select: { id: true, nama: true } },
        },
      },
      subRole: { select: { nama: true } },
      subRoleStatus: { select: { nama: true } },
    },
  });
}

// ============================================================
//  PREVIEW
// ============================================================

jemaatConsolidationRouter.post('/preview', upload.single('file'), async (req, res) => {
  if (!req.file) throw BadRequest('File .xlsx wajib di-upload (field "file").');
  let wb;
  try {
    wb = readXlsx(req.file.buffer);
  } catch (e) {
    throw BadRequest((e as Error).message);
  }
  const requested = typeof req.query.sheet === 'string' ? req.query.sheet : undefined;
  const sheet = requested ?? (wb.sheetNames.includes('Data') ? 'Data' : wb.sheetNames[0]);
  if (!sheet || !wb.sheetNames.includes(sheet)) {
    throw BadRequest(`Sheet "${requested}" tidak ada. Pilihan: ${wb.sheetNames.join(', ')}`);
  }

  const cells = wb.readSheet(sheet);
  const { rows, missingColumns } = parseSheetRows(cells);
  if (missingColumns.length) {
    // Sheet struktur homecell (Area/Zona/Homecell + leader, tanpa daftar jemaat)
    // → Portal beralih ke POST /structure-preview.
    const structureDetected = parseStructureSheet(cells).ok;
    return res.json({
      success: true,
      data: { sheetNames: wb.sheetNames, sheet, missingColumns, structureDetected, rows: [], cabang: null },
    });
  }

  // Cabang: nilai terbanyak di kolom Cabang.
  const cabangNama = majority(rows.map((r) => r.cabang));
  const cabang = cabangNama
    ? await prisma.cabangGereja.findFirst({
        where: { nama: { equals: cabangNama, mode: 'insensitive' } },
        select: { id: true, nama: true },
      })
    : null;
  if (!cabang) throw BadRequest(`Cabang "${cabangNama ?? '-'}" tidak ditemukan di database.`);

  const all = await loadAllJemaat();
  const ix = buildIndex(all);
  const jemaatOut = (id: string) => {
    const j = ix.byId.get(id)!;
    return {
      id: j.id,
      kode: j.kode,
      namaLengkap: j.namaLengkap,
      email: j.email,
      noHp: j.noHp,
      alamat: j.alamat,
      statusPernikahan: j.statusPernikahan,
      tanggalBergabungGereja: j.tanggalBergabungGereja,
      tanggalLahir: j.tanggalLahir,
      jenisKelamin: j.jenisKelamin,
      cabang: j.cabangNama,
      cabangSama: j.cabangId === cabang.id,
    };
  };

  // Orang tua/wali yang belum ada di DB tapi ada sebagai baris lain di sheet
  // → saat apply memakai jemaat dari baris itu (dibuat sekali).
  const sheetRowByKey = new Map<string, number>();
  for (const r of rows) for (const k of personKeys({ namaLengkap: r.nama, noHp: r.noHp, email: r.email })) {
    if (!sheetRowByKey.has(k)) sheetRowByKey.set(k, r.rowNo);
  }

  const matches = new Map(rows.map((r) => [r.rowNo, matchRow(r, ix, cabang.id)]));
  // Relasi keluarga yang sudah ada (untuk menandai "sudah terhubung").
  const matchedIds = [...new Set([...matches.values()].map((m) => m.jemaatId).filter((x): x is string => !!x))];
  const existingRel = matchedIds.length
    ? await prisma.jemaatRelasi.findMany({
        where: { jemaatId: { in: matchedIds } },
        select: { jemaatId: true, jemaatTerkaitId: true, tipeRelasi: { select: { nama: true } } },
      })
    : [];
  const relKey = (a: string, b: string) => `${a}|${b}`;
  const relMap = new Map(existingRel.map((x) => [relKey(x.jemaatId, x.jemaatTerkaitId), x.tipeRelasi.nama]));

  const outRows = rows.map((r) => {
    const m = matches.get(r.rowNo)!;
    const target = m.jemaatId ? ix.byId.get(m.jemaatId)! : null;
    const diff = target
      ? Object.fromEntries(
          DIFF_FIELDS.map((f) => [f, diffField(f, r[f], target[f])]),
        )
      : null;
    return {
      ...r,
      match: {
        status: m.status,
        jemaatId: m.jemaatId,
        candidates: m.candidates.map((c) => ({ ...jemaatOut(c.id), via: c.via })),
      },
      diff,
      family: Object.fromEntries(
        GUARDIAN_ROLES.map((g) => {
          const p = r[g];
          if (!p) return [g, null];
          const exclude = new Set<string>(m.jemaatId ? [m.jemaatId] : []);
          const gm = matchRow({ kode: null, nama: p.nama, email: p.email, noHp: p.noHp }, ix, cabang.id, exclude);
          const inSheet = personKeys({ namaLengkap: p.nama, noHp: p.noHp, email: p.email })
            .map((k) => sheetRowByKey.get(k))
            .find((n) => n !== undefined && n !== r.rowNo);
          return [
            g,
            {
              ...p,
              match: {
                status: gm.status,
                jemaatId: gm.jemaatId,
                candidates: gm.candidates.map((c) => ({ ...jemaatOut(c.id), via: c.via })),
              },
              inSheetRowNo: inSheet ?? null,
              existingRelasi: m.jemaatId && gm.jemaatId ? (relMap.get(relKey(m.jemaatId, gm.jemaatId)) ?? null) : null,
              // No HP / email baris anak sama dengan orang tua → kemungkinan milik orang tua.
              sharesContact: (!!p.noHp && p.noHp === r.noHp) || (!!p.email && p.email === r.email),
            },
          ];
        }),
      ),
    };
  });

  // ---- Struktur homecell ----
  const existingAreas = await prisma.homecellArea.findMany({
    where: { cabangId: cabang.id },
    select: { id: true, nama: true, picJemaatId: true, homecells: { select: { id: true, nama: true, picJemaatId: true } } },
  });
  const leaderCandidates = (name: string | null) => {
    const key = normalizeName(name);
    if (!key) return [];
    return (ix.byName.get(key) ?? [])
      .map((id) => ({ ...jemaatOut(id), via: ['nama'] }))
      .sort((a, b) => Number(b.cabangSama) - Number(a.cabangSama));
  };
  // Nama leader tidak ada yang persis → tawarkan jemaat dengan nama mirip
  // (skor 0..1; cabang sama didahulukan bila skornya setara).
  const leaderSimilar = (name: string | null) => {
    const key = normalizeName(name);
    if (!key || ix.byName.has(key)) return [];
    return similarNames(ix, name)
      .map(({ id, score }) => ({ ...jemaatOut(id), score }))
      .sort((a, b) => b.score - a.score || Number(b.cabangSama) - Number(a.cabangSama))
      .slice(0, 5);
  };

  const areaNames = [...new Set(rows.map((r) => r.area).filter((x): x is string => !!x))].sort();
  const areas = areaNames.map((nama) => {
    const ex = existingAreas.find((a) => a.nama.toLowerCase() === nama.toLowerCase());
    const leader = majority(rows.filter((r) => r.area === nama).map((r) => r.zoneLeader));
    return {
      nama,
      existingId: ex?.id ?? null,
      existingPicJemaatId: ex?.picJemaatId ?? null,
      leaderNama: leader,
      leaderCandidates: leaderCandidates(leader),
      leaderSimilar: leaderSimilar(leader),
      memberCount: rows.filter((r) => r.area === nama).length,
    };
  });

  const hcKeys = [
    ...new Map(
      rows.filter((r) => r.homecell).map((r) => [`${r.area ?? ''}|${r.homecell}`, { area: r.area, nama: r.homecell! }]),
    ).values(),
  ].sort((a, b) => `${a.area}${a.nama}`.localeCompare(`${b.area}${b.nama}`));
  const homecells = hcKeys.map(({ area, nama }) => {
    const exArea = existingAreas.find((a) => a.nama.toLowerCase() === (area ?? '').toLowerCase());
    const ex = exArea?.homecells.find((h) => h.nama.toLowerCase() === nama.toLowerCase());
    const members = rows.filter((r) => r.homecell === nama && r.area === area);
    const leader = majority(members.map((r) => r.homeLeader));
    return {
      nama,
      areaNama: area,
      existingId: ex?.id ?? null,
      existingPicJemaatId: ex?.picJemaatId ?? null,
      leaderNama: leader,
      leaderCandidates: leaderCandidates(leader),
      leaderSimilar: leaderSimilar(leader),
      memberCount: members.length,
    };
  });

  // ---- Ministry ----
  const pelayanan = await prisma.pelayanan.findMany({
    where: { isActive: true },
    orderBy: { nama: 'asc' },
    select: {
      id: true,
      nama: true,
      roles: { where: { isActive: true }, orderBy: { level: 'desc' }, select: { id: true, nama: true, level: true } },
      tugasKategori: {
        where: { isActive: true },
        select: { nama: true, tugas: { where: { isActive: true }, select: { nama: true } } },
      },
    },
  });
  // Satu jemaat bisa punya beberapa ministry (dipisah koma / titik koma / garis miring / baris baru,
  // atau baris terpisah di sheet) — setiap nama dipetakan sendiri.
  const ministryNames = [...new Set(rows.flatMap((r) => splitMinistries(r.ministry)))].sort();
  const ministries = ministryNames.map((nama) => ({
    sheetNama: nama,
    suggestedPelayananId: suggestPelayanan(nama, pelayanan),
    memberCount: rows.filter((r) => splitMinistries(r.ministry).includes(nama)).length,
  }));

  // ---- Peran pelayanan (kolom Role / Peran) ----
  // Usulan peran per pelayanan tujuan: id peran yang cocok, atau untuk pelayanan
  // baru (dibuat dengan peran Leader & Anggota) nama perannya.
  const NEW_PELAYANAN_ROLES = [
    { id: 'Leader', nama: 'Leader' },
    { id: 'Anggota', nama: 'Anggota' },
  ];
  const peranNames = [...new Set(rows.map((r) => r.peran).filter((x): x is string => !!x))];
  const peranList = peranNames
    .map((nama) => ({
      sheetNama: nama,
      memberCount: rows.filter((r) => r.peran === nama).length,
      suggestedLevel: guessPeranLevel(nama),
      suggested: {
        ...Object.fromEntries(pelayanan.map((p) => [p.id, suggestPelayananRole(nama, p.roles)])),
        __new: suggestPelayananRole(nama, NEW_PELAYANAN_ROLES),
      } as Record<string, string | null>,
    }))
    .sort((a, b) => b.suggestedLevel - a.suggestedLevel || a.sheetNama.localeCompare(b.sheetNama));

  // ---- Penugasan (kolom Penugasan / Tugas) → pelayanan ----
  const tugasNamesByMinistry = new Map(
    ministries.map((m) => {
      const p = pelayanan.find((x) => x.id === m.suggestedPelayananId);
      return [m.sheetNama, p ? p.tugasKategori.flatMap((k) => [k.nama, ...k.tugas.map((t) => t.nama)]) : []];
    }),
  );
  const penugasanNames = [
    ...new Map(rows.flatMap((r) => splitPenugasan(r.penugasan)).map((x) => [x.toLowerCase(), x])).values(),
  ].sort((a, b) => a.localeCompare(b));
  const penugasanList = penugasanNames.map((nama) => ({
    sheetNama: nama,
    memberCount: rows.filter((r) => splitPenugasan(r.penugasan).some((x) => x.toLowerCase() === nama.toLowerCase())).length,
    suggestedMinistry: suggestPenugasanMinistry(nama, rows, tugasNamesByMinistry),
  }));

  // ---- Spiritual Journey ----
  const steps = await loadJourneySteps();
  const journeyNames = [...new Set(rows.map((r) => r.spiritualJourney).filter((x): x is string => !!x))].sort();
  const journeys = journeyNames.map((nama) => ({
    sheetNama: nama,
    suggestedStepId: suggestJourneyStep(nama, steps),
    memberCount: rows.filter((r) => r.spiritualJourney === nama).length,
  }));

  res.json({
    success: true,
    data: {
      sheetNames: wb.sheetNames,
      sheet,
      missingColumns,
      cabang,
      rows: outRows,
      areas,
      homecells,
      ministries,
      pelayananOptions: pelayanan.map((p) => ({ id: p.id, nama: p.nama, roles: p.roles })),
      peranList,
      penugasanList,
      journeys,
      journeySteps: steps.map((st) => ({
        id: st.id,
        judul: st.judul,
        urutan: st.urutan,
        roleNama: st.role.nama,
        subRoleId: st.subRoleId,
        subRoleNama: st.subRole?.nama ?? null,
        subRoleStatusNama: st.subRoleStatus?.nama ?? null,
        // Tahap tanpa sub role → admin memilih sub role yang diberikan.
        subRoleOptions: st.subRoleId ? [] : st.role.subRoles,
      })),
    },
  });
});

/**
 * Pemimpin homecell (PIC area/homecell, pastor) dipastikan tercatat di pelayanan
 * Penggembalaan dengan peran bernama `roleNama` (fallback: peran level terendah).
 * Jemaat yang sudah aktif di Penggembalaan tidak diubah.
 */
async function penggembalaanEnsurer(onAdded: () => void) {
  // Pelayanan & role dari pengaturan (ID) — aman bila di-rename (lib/penggembalaan.ts).
  const pg = await resolvePenggembalaan();
  const penggembalaan = pg.pelayananId ? { id: pg.pelayananId, roles: pg.roles } : null;
  const lowest = () => [...pg.roles].sort((a, b) => a.level - b.level)[0]?.id;
  return async (jemaatId: string, roleNama: string, opts: { strict?: boolean } = {}) => {
    if (!penggembalaan) return;
    const peran = peranFromLegacyName(roleNama);
    // strict: hanya bila perannya ada (mis. Pastor — jangan jatuh ke peran terendah).
    const roleId = opts.strict ? (peran ? pg.roleId[peran] : null) : (peran ? pg.roleId[peran] : null) ?? lowest();
    if (!roleId) return;
    const exists = await prisma.jemaatPelayanan.findFirst({
      where: { jemaatId, pelayananId: penggembalaan.id, isActive: true },
      select: { id: true },
    });
    if (exists) return;
    await prisma.jemaatPelayanan.create({
      data: { jemaatId, pelayananId: penggembalaan.id, pelayananRoleId: roleId, isActive: true },
    });
    onAdded();
  };
}

// ============================================================
//  APPLY
// ============================================================

const fieldUpdates = z
  .object({
    noHp: z.string().trim().min(8).max(20).optional(),
    email: z.string().trim().email().max(255).optional(),
    alamat: z.string().trim().max(2000).optional(),
    statusPernikahan: z.string().trim().max(50).optional(),
    tanggalBergabungGereja: z.string().date().optional(),
    tanggalLahir: z.string().date().optional(),
    jenisKelamin: z.enum(['L', 'P']).optional(),
  })
  .strict();

const createJemaat = z
  .object({
    namaLengkap: z.string().trim().min(2).max(255),
    noHp: z.string().trim().min(8).max(20).optional(),
    email: z.string().trim().email().max(255).optional(),
    alamat: z.string().trim().max(2000).optional(),
    statusPernikahan: z.string().trim().max(50).optional(),
    tanggalBergabungGereja: z.string().date().optional(),
    tanggalLahir: z.string().date().optional(),
    jenisKelamin: z.enum(['L', 'P']).optional(),
  })
  .strict();

/** Orang tua / wali: pakai jemaat yang ada ATAU buat baru. */
const familyLink = z
  .object({
    peran: z.enum(['ayah', 'ibu', 'wali']),
    jemaatId: z.string().uuid().optional(),
    create: z
      .object({
        namaLengkap: z.string().trim().min(2).max(255),
        noHp: z.string().trim().min(8).max(20).optional(),
        email: z.string().trim().email().max(255).optional(),
      })
      .strict()
      .optional(),
  })
  .refine((x) => !!x.jemaatId !== !!x.create, 'Orang tua/wali: jemaatId atau create (salah satu).');

const applySchema = z.object({
  cabangId: z.string().uuid(),
  rows: z
    .array(
      z
        .object({
          rowNo: z.number().int(),
          // Salah satu: jemaatId (update jemaat yang ada) ATAU create (jemaat baru).
          jemaatId: z.string().uuid().optional(),
          create: createJemaat.optional(),
          updates: fieldUpdates.default({}),
          area: z.string().trim().max(100).nullable(),
          homecell: z.string().trim().max(150).nullable(),
          ministry: z.string().trim().max(500).nullable(),
          peran: z.string().trim().max(100).nullable().optional(),
          penugasan: z.string().trim().max(500).nullable().optional(),
          spiritualJourney: z.string().trim().max(150).nullable().optional(),
          family: z.array(familyLink).max(3).default([]),
        })
        .refine((r) => !!r.jemaatId !== !!r.create, 'Tiap baris wajib jemaatId atau create (salah satu).'),
    )
    .max(5000),
  areas: z.array(z.object({ nama: z.string().trim().min(1).max(100), picJemaatId: z.string().uuid().nullable() })),
  homecells: z.array(
    z.object({
      nama: z.string().trim().min(1).max(150),
      areaNama: z.string().trim().min(1).max(100),
      picJemaatId: z.string().uuid().nullable(),
    }),
  ),
  ministryMap: z.record(
    z.string(),
    z.union([
      z.object({ pelayananId: z.string().uuid() }),
      z.object({ createNama: z.string().trim().min(1).max(100) }),
      z.null(),
    ]),
  ),
  // Peran pelayanan: (pelayanan tujuan × nilai kolom Role) → peran. target = pelayananId
  // atau "create:<nama pelayanan baru>"; decision null = peran level terendah.
  peranMap: z
    .array(
      z.object({
        target: z.string().trim().min(1).max(120),
        peran: z.string().trim().min(1).max(100),
        decision: z.union([
          z.object({ roleId: z.string().uuid() }),
          z.object({ roleNama: z.string().trim().min(1).max(100), level: z.number().int().min(0).max(100) }),
          z.null(),
        ]),
      }),
    )
    .max(2000)
    .default([]),
  // Peran dari sheet berlaku untuk: pelayanan pertama di baris itu saja, atau semua pelayanannya.
  peranScope: z.enum(['first', 'all']).default('first'),
  // Anggota yang sudah ada di pelayanan itu dengan peran lain → ubah ke peran dari sheet.
  updateExistingPeran: z.boolean().default(true),
  // Penugasan (huruf kecil) → nama ministry sheet (huruf besar) tempat penugasan dicatat; null = lewati.
  penugasanMap: z.record(z.string(), z.string().nullable()).default({}),
  // Nilai kolom Spiritual Journey di sheet → id tahap (null = lewati).
  journeyMap: z.record(z.string(), z.string().uuid().nullable()).default({}),
  // Tahap tanpa sub role → sub role yang diberikan (stepId → subRoleId).
  journeySubRole: z.record(z.string().uuid(), z.string().uuid()).default({}),
});

type RowResult = { rowNo: number; jemaatId: string | null; ok: boolean; created?: boolean; changes: string[]; error?: string };

jemaatConsolidationRouter.post('/apply', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const input = applySchema.parse(req.body);

  const cabang = await prisma.cabangGereja.findUnique({ where: { id: input.cabangId }, select: { id: true, nama: true } });
  if (!cabang) throw NotFound('Cabang tidak ditemukan.');

  // ---- Role Jemaat → Jemaat Tetap ----
  const jemaatRole = await prisma.role.findUnique({
    where: { nama: 'Jemaat' },
    select: { id: true, subRoles: { where: { nama: 'Jemaat Tetap' }, select: { id: true } } },
  });
  const tetapId = jemaatRole?.subRoles[0]?.id;
  if (!jemaatRole || !tetapId) throw BadRequest('Role "Jemaat → Jemaat Tetap" belum ada di database.');

  const summary = {
    jemaatCreated: 0,
    areasCreated: 0,
    homecellsCreated: 0,
    picSet: 0,
    pelayananCreated: 0,
    fieldsUpdated: 0,
    rolesSet: 0,
    homecellMembers: 0,
    ministryMembers: 0,
    peranCreated: 0,
    peranUpdated: 0,
    penugasanNoted: 0,
    penggembalaanAdded: 0,
    journeyRolesAdded: 0,
    keluargaDibuat: 0,
    relasiDibuat: 0,
    relasiSudahAda: 0,
  };

  // ---- Spiritual Journey: tahap + sub role yang diberikan ----
  const journeySteps = await loadJourneySteps();
  const stepIndex = new Map(journeySteps.map((st, i) => [st.id, i]));
  const grantSubRole = new Map<string, string>();
  for (const st of journeySteps) {
    if (st.subRoleId) {
      grantSubRole.set(st.id, st.subRoleId);
      continue;
    }
    const chosen = input.journeySubRole[st.id];
    const valid = chosen && st.role.subRoles.some((x) => x.id === chosen) ? chosen : st.role.subRoles[0]?.id;
    if (valid) grantSubRole.set(st.id, valid);
  }
  const journeyTarget = new Map<string, number>();
  for (const [sheetNama, stepId] of Object.entries(input.journeyMap)) {
    if (!stepId) continue;
    const idx = stepIndex.get(stepId);
    if (idx === undefined) throw BadRequest(`Tahap Spiritual Journey untuk "${sheetNama}" tidak ditemukan / tidak aktif.`);
    journeyTarget.set(sheetNama.trim().toLowerCase(), idx);
  }
  // Sub role yang dipakai tahap journey — jangan diubah oleh normalisasi Jemaat Tetap.
  const journeySubRoleIds = new Set(grantSubRole.values());

  // ---- Ministry: map / buat pelayanan ----
  const ministryTarget = new Map<string, { pelayananId: string; roleId: string }>();
  const pelayananIdByTarget = new Map<string, string>(); // pelayananId | "create:<nama lower>" → pelayananId
  for (const [sheetNama, decision] of Object.entries(input.ministryMap)) {
    if (!decision) continue;
    let pelayananId: string;
    if ('createNama' in decision) {
      const existing = await prisma.pelayanan.findFirst({
        where: { nama: { equals: decision.createNama, mode: 'insensitive' } },
        select: { id: true },
      });
      if (existing) pelayananId = existing.id;
      else {
        const created = await prisma.pelayanan.create({
          data: {
            nama: decision.createNama,
            roles: { create: [{ nama: 'Leader', level: 10 }, { nama: 'Anggota', level: 0 }] },
          },
          select: { id: true },
        });
        pelayananId = created.id;
        summary.pelayananCreated += 1;
      }
    } else pelayananId = decision.pelayananId;
    pelayananIdByTarget.set('createNama' in decision ? `create:${decision.createNama.toLowerCase()}` : pelayananId, pelayananId);
    const role = await prisma.pelayananRole.findFirst({
      where: { pelayananId, isActive: true },
      orderBy: { level: 'asc' },
      select: { id: true },
    });
    if (!role) throw BadRequest(`Pelayanan untuk "${sheetNama}" belum punya peran.`);
    ministryTarget.set(sheetNama.toUpperCase(), { pelayananId, roleId: role.id });
  }

  // ---- Peran pelayanan dari kolom Role ----
  const peranRole = new Map<string, string>(); // `${pelayananId}|${peran lower}` → roleId
  for (const pm of input.peranMap) {
    if (!pm.decision) continue;
    const pelayananId = pelayananIdByTarget.get(pm.target.startsWith('create:') ? pm.target.toLowerCase() : pm.target);
    if (!pelayananId) continue;
    let roleId: string;
    if ('roleId' in pm.decision) {
      const r = await prisma.pelayananRole.findFirst({
        where: { id: pm.decision.roleId, pelayananId, isActive: true },
        select: { id: true },
      });
      if (!r) throw BadRequest(`Peran untuk "${pm.peran}" tidak ditemukan di pelayanan tujuan.`);
      roleId = r.id;
    } else {
      const ex = await prisma.pelayananRole.findFirst({
        where: { pelayananId, nama: { equals: pm.decision.roleNama, mode: 'insensitive' } },
        select: { id: true, isActive: true },
      });
      if (ex) {
        // Peran yang pernah diarsipkan dengan nama sama → diaktifkan lagi.
        if (!ex.isActive) await prisma.pelayananRole.update({ where: { id: ex.id }, data: { isActive: true } });
        roleId = ex.id;
      } else {
        roleId = (
          await prisma.pelayananRole.create({
            data: { pelayananId, nama: pm.decision.roleNama, level: pm.decision.level },
            select: { id: true },
          })
        ).id;
        summary.peranCreated += 1;
      }
    }
    peranRole.set(`${pelayananId}|${pm.peran.toLowerCase()}`, roleId);
  }
  const penugasanTarget = new Map(
    Object.entries(input.penugasanMap).map(([k, v]) => [k.toLowerCase(), v ? v.toUpperCase() : null]),
  );

  // ---- Penggembalaan (untuk PIC area/homecell) ----
  const ensurePenggembalaan = await penggembalaanEnsurer(() => (summary.penggembalaanAdded += 1));

  // ---- Area ----
  const areaIdByNama = new Map<string, string>();
  for (const a of input.areas) {
    const existing = await prisma.homecellArea.findFirst({
      where: { cabangId: cabang.id, nama: { equals: a.nama, mode: 'insensitive' } },
      select: { id: true, picJemaatId: true },
    });
    let id = existing?.id;
    if (!id) {
      id = (await prisma.homecellArea.create({ data: { cabangId: cabang.id, nama: a.nama }, select: { id: true } })).id;
      summary.areasCreated += 1;
    }
    if (a.picJemaatId && a.picJemaatId !== existing?.picJemaatId) {
      await prisma.homecellArea.update({ where: { id }, data: { picJemaatId: a.picJemaatId } });
      summary.picSet += 1;
    }
    if (a.picJemaatId) await ensurePenggembalaan(a.picJemaatId, 'Zone Leader');
    areaIdByNama.set(a.nama.toUpperCase(), id);
  }

  // ---- Homecell ----
  const homecellIdByKey = new Map<string, string>();
  for (const h of input.homecells) {
    const areaId = areaIdByNama.get(h.areaNama.toUpperCase());
    if (!areaId) throw BadRequest(`Area "${h.areaNama}" untuk homecell "${h.nama}" tidak ada di daftar area.`);
    const existing = await prisma.homecell.findFirst({
      where: { areaId, nama: { equals: h.nama, mode: 'insensitive' } },
      select: { id: true, picJemaatId: true },
    });
    let id = existing?.id;
    if (!id) {
      id = (await prisma.homecell.create({ data: { areaId, nama: h.nama }, select: { id: true } })).id;
      summary.homecellsCreated += 1;
    }
    if (h.picJemaatId && h.picJemaatId !== existing?.picJemaatId) {
      await prisma.homecell.update({ where: { id }, data: { picJemaatId: h.picJemaatId } });
      summary.picSet += 1;
    }
    if (h.picJemaatId) await ensurePenggembalaan(h.picJemaatId, 'Homecell Leader');
    homecellIdByKey.set(`${h.areaNama.toUpperCase()}|${h.nama.toUpperCase()}`, id);
  }

  // ---- Per jemaat ----
  const results: RowResult[] = [];
  // Relasi keluarga diproses SETELAH semua baris, supaya orang tua yang juga
  // muncul sebagai baris sheet (dibuat di atas) bisa dipakai.
  const familyQueue: { rowNo: number; childId: string; links: z.infer<typeof familyLink>[] }[] = [];
  // Orang yang sama bisa muncul di beberapa baris (mis. satu baris per ministry).
  // Jemaat baru hanya dibuat sekali; baris berikutnya memakai jemaat yang sama.
  const createdByKey = new Map<string, string>();
  const createdNama = new Map<string, string | null>(); // jemaatId → nama ternormalisasi (baris yang dibuat di sini)
  const createKeys = personKeys;
  for (const r of input.rows) {
    const changes: string[] = [];
    let jemaatId: string | null = r.jemaatId ?? null;
    try {
      // Baris lain dengan kontak sama DAN nama sama = orang yang sama. Kontak sama
      // tapi nama beda (mis. kakak-adik memakai No HP orang tua) = orang berbeda.
      const reuse = r.create
        ? createKeys(r.create)
            .map((k) => createdByKey.get(k))
            .find((id) => !!id && createdNama.get(id) === normalizeName(r.create!.namaLengkap))
        : undefined;
      if (r.create && reuse) {
        jemaatId = reuse;
        changes.push('baris tambahan (jemaat sama)');
      } else if (r.create) {
        // Jemaat baru dari baris sheet (dicentang admin).
        const c = r.create;
        // No HP / email unik — kalau sudah dipakai jemaat lain, simpan tanpa itu.
        const hp = c.noHp ? normalizePhone(c.noHp) : null;
        const em = c.email ? c.email.toLowerCase() : null;
        const takenHp = hp ? !!(await prisma.jemaat.findFirst({ where: { noHp: hp }, select: { id: true } })) : false;
        const takenEm = em ? !!(await prisma.jemaat.findFirst({ where: { email: em }, select: { id: true } })) : false;
        const created = await prisma.jemaat.create({
          data: {
            cabangId: cabang.id,
            kode: await generateUniqueKode(async (k) => !!(await prisma.jemaat.findUnique({ where: { kode: k } }))),
            namaLengkap: c.namaLengkap,
            noHp: hp && !takenHp ? hp : null,
            email: em && !takenEm ? em : null,
            alamat: c.alamat ?? null,
            statusPernikahan: c.statusPernikahan ?? null,
            tanggalBergabungGereja: c.tanggalBergabungGereja ? new Date(c.tanggalBergabungGereja) : null,
            tanggalLahir: c.tanggalLahir ? new Date(c.tanggalLahir) : null,
            jenisKelamin: c.jenisKelamin ?? null,
          },
          select: { id: true },
        });
        jemaatId = created.id;
        createdNama.set(created.id, normalizeName(c.namaLengkap));
        for (const k of createKeys(c)) if (!createdByKey.has(k)) createdByKey.set(k, created.id);
        changes.push('dibuat');
        if (takenHp) changes.push('No HP sudah dipakai jemaat lain — tidak disimpan');
        if (takenEm) changes.push('email sudah dipakai jemaat lain — tidak disimpan');
        summary.jemaatCreated += 1;
      }
      if (!jemaatId) throw new Error('Jemaat tidak ditentukan.');

      const data: Record<string, unknown> = {};
      const u = r.updates;
      if (!r.create) {
        if (u.noHp) data.noHp = u.noHp;
        if (u.email) data.email = u.email.toLowerCase();
        if (u.alamat) data.alamat = u.alamat;
        if (u.statusPernikahan) data.statusPernikahan = u.statusPernikahan;
        if (u.tanggalBergabungGereja) data.tanggalBergabungGereja = new Date(u.tanggalBergabungGereja);
        if (u.tanggalLahir) data.tanggalLahir = new Date(u.tanggalLahir);
        if (u.jenisKelamin) data.jenisKelamin = u.jenisKelamin;
      }
      if (Object.keys(data).length) {
        await prisma.jemaat.update({ where: { id: jemaatId }, data });
        changes.push(...Object.keys(data));
        summary.fieldsUpdated += 1;
      }

      // Role → Jemaat Tetap
      const roles = await prisma.jemaatRole.findMany({
        where: { jemaatId: jemaatId, roleId: jemaatRole.id, isActive: true },
        select: { id: true, subRoleId: true },
      });
      if (roles.length === 0) {
        await prisma.jemaatRole.create({
          data: { jemaatId: jemaatId, roleId: jemaatRole.id, subRoleId: tetapId },
        });
        changes.push('role');
        summary.rolesSet += 1;
      } else if (!roles.some((x) => x.subRoleId === tetapId)) {
        // Role Jemaat yang menjadi syarat tahap Spiritual Journey tidak diubah.
        const convertible = roles.find((x) => !journeySubRoleIds.has(x.subRoleId));
        if (convertible) {
          await prisma.jemaatRole.update({ where: { id: convertible.id }, data: { subRoleId: tetapId } });
        } else {
          await prisma.jemaatRole.create({ data: { jemaatId: jemaatId, roleId: jemaatRole.id, subRoleId: tetapId } });
        }
        changes.push('role');
        summary.rolesSet += 1;
      }

      // Spiritual Journey: role tahap target + semua tahap sebelumnya.
      const targetIdx = r.spiritualJourney ? journeyTarget.get(r.spiritualJourney.trim().toLowerCase()) : undefined;
      if (targetIdx !== undefined) {
        const held = await prisma.jemaatRole.findMany({
          where: { jemaatId, isActive: true },
          select: { roleId: true, subRoleId: true, subRoleStatusId: true },
        });
        const target = journeySteps[targetIdx]!;
        let added = 0;
        for (const st of journeyStepsToGrant(journeySteps, targetIdx, held)) {
          const subRoleId = grantSubRole.get(st.id);
          if (!subRoleId) throw new Error(`Role "${st.role.nama}" untuk tahap "${st.judul}" belum punya sub role.`);
          await prisma.jemaatRole.create({
            data: {
              jemaatId,
              roleId: st.roleId,
              subRoleId,
              subRoleStatusId: st.subRoleStatusId ?? null,
              catatan: `Konsolidasi: Spiritual Journey "${target.judul}" (tahap ${st.judul})`,
            },
          });
          held.push({ roleId: st.roleId, subRoleId, subRoleStatusId: st.subRoleStatusId ?? null });
          added += 1;
        }
        if (added) {
          changes.push(`spiritual-journey:${target.judul}`);
          summary.journeyRolesAdded += added;
        }
      }

      // Homecell
      if (r.homecell && r.area) {
        const hcId = homecellIdByKey.get(`${r.area.toUpperCase()}|${r.homecell.toUpperCase()}`);
        if (hcId) {
          const existing = await prisma.homecellMember.findUnique({
            where: { homecellId_jemaatId: { homecellId: hcId, jemaatId: jemaatId } },
            select: { id: true, isActive: true },
          });
          if (!existing) {
            await prisma.homecellMember.create({ data: { homecellId: hcId, jemaatId: jemaatId } });
            changes.push('homecell');
            summary.homecellMembers += 1;
          } else if (!existing.isActive) {
            await prisma.homecellMember.update({
              where: { id: existing.id },
              data: { isActive: true, tanggalKeluar: null },
            });
            changes.push('homecell');
            summary.homecellMembers += 1;
          }
        }
      }

      // Ministry — bisa lebih dari satu per jemaat (sel berisi beberapa nama
      // dan/atau beberapa baris sheet untuk orang yang sama).
      // Peran (kolom Role) berlaku untuk pelayanan pertama / semua (peranScope);
      // penugasan dicatat di catatan anggota pelayanan yang dipetakan.
      const mapped = splitMinistries(r.ministry).filter((n) => ministryTarget.has(n));
      const notes = new Map<string, string[]>(); // nama ministry → penugasan
      for (const t of splitPenugasan(r.penugasan)) {
        const want = penugasanTarget.get(t.toLowerCase());
        if (want === null) continue;
        const at = want && mapped.includes(want) ? want : mapped[0];
        if (!at) continue;
        notes.set(at, [...(notes.get(at) ?? []), t]);
      }
      const donePelayanan = new Set<string>();
      for (const [i, nama] of mapped.entries()) {
        const mt = ministryTarget.get(nama)!;
        const usePeran = !!r.peran && (input.peranScope === 'all' || i === 0);
        const sheetRole = usePeran ? peranRole.get(`${mt.pelayananId}|${r.peran!.toLowerCase()}`) : undefined;
        const roleId = sheetRole ?? mt.roleId;
        const tugas = notes.get(nama) ?? [];
        if (donePelayanan.has(mt.pelayananId) && !sheetRole && !tugas.length) continue;
        donePelayanan.add(mt.pelayananId);
        const exists = await prisma.jemaatPelayanan.findFirst({
          where: { jemaatId: jemaatId, pelayananId: mt.pelayananId, isActive: true },
          select: { id: true, pelayananRoleId: true, catatan: true },
        });
        if (!exists) {
          await prisma.jemaatPelayanan.create({
            data: {
              jemaatId: jemaatId,
              pelayananId: mt.pelayananId,
              pelayananRoleId: roleId,
              isActive: true,
              catatan: tugas.length ? mergePenugasanCatatan(null, tugas) : null,
            },
          });
          if (!changes.includes('ministry')) changes.push('ministry');
          summary.ministryMembers += 1;
          if (tugas.length) summary.penugasanNoted += 1;
          continue;
        }
        const data: Prisma.JemaatPelayananUpdateInput = {};
        if (sheetRole && input.updateExistingPeran && exists.pelayananRoleId !== sheetRole) {
          data.pelayananRole = { connect: { id: sheetRole } };
          summary.peranUpdated += 1;
          if (!changes.includes('peran pelayanan')) changes.push('peran pelayanan');
        }
        if (tugas.length) {
          const catatan = mergePenugasanCatatan(exists.catatan, tugas);
          if (catatan !== exists.catatan) {
            data.catatan = catatan;
            summary.penugasanNoted += 1;
            if (!changes.includes('penugasan')) changes.push('penugasan');
          }
        }
        if (Object.keys(data).length) await prisma.jemaatPelayanan.update({ where: { id: exists.id }, data });
      }

      results.push({ rowNo: r.rowNo, jemaatId, ok: true, created: !!r.create, changes });
      if (r.family.length) familyQueue.push({ rowNo: r.rowNo, childId: jemaatId, links: r.family });
    } catch (e) {
      const code = (e as { code?: string }).code;
      const msg =
        code === 'P2002'
          ? r.create
            ? 'Tidak bisa dibuat: Email / No HP sudah dipakai jemaat lain.'
            : 'Email / No HP sudah dipakai jemaat lain.'
          : code === 'P2025'
            ? 'Jemaat tidak ditemukan.'
            : (e as Error).message;
      results.push({ rowNo: r.rowNo, jemaatId, ok: false, created: false, changes, error: msg });
    }
  }

  // ---- Relasi keluarga (orang tua / wali) ----
  const tipeByNama = new Map(
    (await prisma.tipeRelasiKeluarga.findMany({ select: { id: true, nama: true } })).map((t) => [t.nama, t.id]),
  );
  async function resolveGuardian(link: z.infer<typeof familyLink>): Promise<{ id: string; created: boolean; note?: string }> {
    if (link.jemaatId) {
      const ex = await prisma.jemaat.findUnique({ where: { id: link.jemaatId }, select: { id: true } });
      if (!ex) throw new Error('jemaat tidak ditemukan');
      return { id: ex.id, created: false };
    }
    const c = link.create!;
    const keys = personKeys(c);
    const reuse = keys.map((k) => createdByKey.get(k)).find(Boolean);
    if (reuse) return { id: reuse, created: false };
    const hp = c.noHp ? normalizePhone(c.noHp) : null;
    const em = c.email ? normalizeEmail(c.email) : null;
    // No HP / email unik — kalau sudah dipakai jemaat lain, pakai jemaat itu.
    const byContact = hp || em
      ? await prisma.jemaat.findFirst({
          where: { OR: [...(hp ? [{ noHp: hp }] : []), ...(em ? [{ email: em }] : [])] },
          select: { id: true, namaLengkap: true },
        })
      : null;
    if (byContact && normalizeName(byContact.namaLengkap) === normalizeName(c.namaLengkap)) {
      for (const k of keys) createdByKey.set(k, byContact.id);
      createdNama.set(byContact.id, normalizeName(byContact.namaLengkap));
      return { id: byContact.id, created: false };
    }
    // Kontak dipakai orang lain (mis. nomor anak = nomor orang tua) → buat tanpa kontak itu.
    const takenHp = hp && byContact ? !!(await prisma.jemaat.findFirst({ where: { noHp: hp }, select: { id: true } })) : false;
    const takenEm = em && byContact ? !!(await prisma.jemaat.findFirst({ where: { email: em }, select: { id: true } })) : false;
    const created = await prisma.jemaat.create({
      data: {
        cabangId: cabang!.id,
        kode: await generateUniqueKode(async (k) => !!(await prisma.jemaat.findUnique({ where: { kode: k } }))),
        namaLengkap: c.namaLengkap,
        noHp: hp && !takenHp ? hp : null,
        email: em && !takenEm ? em : null,
        jenisKelamin: GUARDIAN_GENDER[link.peran],
      },
      select: { id: true },
    });
    for (const k of keys) createdByKey.set(k, created.id);
    createdNama.set(created.id, normalizeName(c.namaLengkap));
    summary.keluargaDibuat += 1;
    const dropped = [takenHp ? 'No HP' : null, takenEm ? 'email' : null].filter(Boolean);
    return {
      id: created.id,
      created: true,
      note: dropped.length ? `${dropped.join(' & ')} sudah dipakai jemaat lain, tidak disimpan` : undefined,
    };
  }

  for (const item of familyQueue) {
    const res = results.find((x) => x.rowNo === item.rowNo)!;
    const child = await prisma.jemaat.findUnique({ where: { id: item.childId }, select: { jenisKelamin: true } });
    for (const link of item.links) {
      const label = GUARDIAN_TIPE[link.peran as GuardianRole];
      try {
        const g = await resolveGuardian(link);
        if (g.id === item.childId) {
          res.changes.push(`${label}: dilewati (orang yang sama dengan jemaat ini)`);
          continue;
        }
        // Lengkapi jenis kelamin orang tua bila kosong.
        const gender = GUARDIAN_GENDER[link.peran as GuardianRole];
        if (gender) await prisma.jemaat.updateMany({ where: { id: g.id, jenisKelamin: null }, data: { jenisKelamin: gender } });

        const existing = await prisma.jemaatRelasi.findFirst({
          where: {
            OR: [
              { jemaatId: item.childId, jemaatTerkaitId: g.id },
              { jemaatId: g.id, jemaatTerkaitId: item.childId },
            ],
          },
          select: { id: true },
        });
        if (existing) {
          summary.relasiSudahAda += 1;
          res.changes.push(`${label}: sudah terhubung`);
          continue;
        }
        const tipeA = tipeByNama.get(label);
        const tipeB = tipeByNama.get(reciprocalTipeNama(label, child?.jenisKelamin ?? null));
        if (!tipeA || !tipeB) throw new Error(`tipe relasi "${label}" belum ada`);
        await prisma.jemaatRelasi.createMany({
          data: [
            { jemaatId: item.childId, jemaatTerkaitId: g.id, tipeRelasiId: tipeA, keterangan: 'Konsolidasi data' },
            { jemaatId: g.id, jemaatTerkaitId: item.childId, tipeRelasiId: tipeB, keterangan: 'Konsolidasi data' },
          ],
          skipDuplicates: true,
        });
        summary.relasiDibuat += 1;
        res.changes.push(`${label}${g.created ? ' (jemaat baru)' : ''}: terhubung${g.note ? ` — ${g.note}` : ''}`);
      } catch (e) {
        res.changes.push(`${label}: gagal — ${(e as Error).message}`);
      }
    }
  }

  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat_consolidation',
    resourceLabel: `Konsolidasi ${cabang.nama}: ${input.rows.length} baris (${summary.jemaatCreated} jemaat baru)`,
    metadata: { ...summary, failed: results.filter((x) => !x.ok).length },
  });

  res.json({ success: true, data: { summary, results } });
});

// ============================================================
//  STRUKTUR HOMECELL (sheet tanpa daftar jemaat)
// ============================================================
//  POST /structure-preview  multipart file, ?sheet=, ?cabangId=
//  POST /structure-apply    JSON keputusan admin
//  ZONA → Area Els (PIC = Zone Leader, Pastor = Area/Zone Pastor, deskripsi = nama AREA sheet)
//  NAMA HOMECELL → Homecell (PIC = Home Leader, usia dari JENIS HOMECELL).

jemaatConsolidationRouter.post('/structure-preview', upload.single('file'), async (req, res) => {
  if (!req.file) throw BadRequest('File .xlsx wajib di-upload (field "file").');
  let wb;
  try {
    wb = readXlsx(req.file.buffer);
  } catch (e) {
    throw BadRequest((e as Error).message);
  }
  const requested = typeof req.query.sheet === 'string' ? req.query.sheet : undefined;
  const sheet = requested ?? wb.sheetNames[0];
  if (!sheet || !wb.sheetNames.includes(sheet)) {
    throw BadRequest(`Sheet "${requested}" tidak ada. Pilihan: ${wb.sheetNames.join(', ')}`);
  }
  const parsed = parseStructureSheet(wb.readSheet(sheet));
  if (!parsed.ok) throw BadRequest('Sheet ini bukan struktur homecell (kolom ZONA & NAMA HOMECELL tidak ditemukan).');
  const rows = parsed.rows;

  const cabangOptions = await prisma.cabangGereja.findMany({
    where: { isActive: true },
    orderBy: { nama: 'asc' },
    select: { id: true, nama: true },
  });
  // Cabang: dari query, atau tebakan = cabang yang paling banyak punya area/homecell bernama sama.
  let cabangId = typeof req.query.cabangId === 'string' ? req.query.cabangId : undefined;
  let cabangGuessed = false;
  if (!cabangId) {
    const zonaNames = [...new Set(rows.map((r) => r.zona))];
    const hcNames = [...new Set(rows.map((r) => r.homecell))];
    const [byArea, byHc] = await Promise.all([
      prisma.homecellArea.findMany({ where: { nama: { in: zonaNames, mode: 'insensitive' } }, select: { cabangId: true } }),
      prisma.homecell.findMany({ where: { nama: { in: hcNames, mode: 'insensitive' } }, select: { area: { select: { cabangId: true } } } }),
    ]);
    cabangId = majority([...byArea.map((a) => a.cabangId), ...byHc.map((h) => h.area.cabangId)]) ?? undefined;
    cabangGuessed = !!cabangId;
  }
  const cabang = cabangId ? cabangOptions.find((c) => c.id === cabangId) ?? null : null;
  const base = { sheetNames: wb.sheetNames, sheet, cabangOptions, cabangGuessed, rowCount: rows.length };
  if (!cabang) return res.json({ success: true, data: { ...base, cabang: null, areas: [], homecells: [] } });

  const all = await loadAllJemaat();
  const ix = buildIndex(all);
  const jemaatOut = (id: string) => {
    const j = ix.byId.get(id)!;
    return {
      id: j.id,
      kode: j.kode,
      namaLengkap: j.namaLengkap,
      email: j.email,
      noHp: j.noHp,
      alamat: j.alamat,
      statusPernikahan: j.statusPernikahan,
      tanggalBergabungGereja: j.tanggalBergabungGereja,
      tanggalLahir: j.tanggalLahir,
      jenisKelamin: j.jenisKelamin,
      cabang: j.cabangNama,
      cabangSama: j.cabangId === cabang.id,
    };
  };
  const exact = (name: string | null) => {
    const key = normalizeName(name);
    if (!key) return [];
    return (ix.byName.get(key) ?? [])
      .map((id) => ({ ...jemaatOut(id), via: ['nama'] }))
      .sort((a, b) => Number(b.cabangSama) - Number(a.cabangSama));
  };
  const similar = (name: string | null) => {
    const key = normalizeName(name);
    if (!key || ix.byName.has(key)) return [];
    return similarNames(ix, name)
      .map(({ id, score }) => ({ ...jemaatOut(id), score }))
      .sort((a, b) => b.score - a.score || Number(b.cabangSama) - Number(a.cabangSama))
      .slice(0, 5);
  };

  const existingAreas = await prisma.homecellArea.findMany({
    where: { cabangId: cabang.id },
    select: {
      id: true,
      nama: true,
      deskripsi: true,
      picJemaatId: true,
      pastors: { select: { jemaatId: true } },
      homecells: { select: { id: true, nama: true, picJemaatId: true, usiaMin: true, usiaMax: true } },
    },
  });
  const findArea = (nama: string) => existingAreas.find((a) => a.nama.toLowerCase() === nama.toLowerCase());

  const zonaNames = [...new Set(rows.map((r) => r.zona))];
  const areas = zonaNames.map((nama) => {
    const zr = rows.filter((r) => r.zona === nama);
    const ex = findArea(nama);
    const leader = majority(zr.map((r) => r.zoneLeader));
    const pastorNames = [...new Set(zr.flatMap((r) => [r.zonePastor, r.areaPastor]).filter((x): x is string => !!x))];
    return {
      nama,
      areaSheet: majority(zr.map((r) => r.areaSheet)),
      existingId: ex?.id ?? null,
      existingDeskripsi: ex?.deskripsi ?? null,
      existingPicJemaatId: ex?.picJemaatId ?? null,
      existingPastorIds: ex?.pastors.map((p) => p.jemaatId) ?? [],
      leaderNama: leader,
      leaderCandidates: exact(leader),
      leaderSimilar: similar(leader),
      pastors: pastorNames.map((p) => ({ nama: p, candidates: exact(p), similar: similar(p) })),
      memberCount: zr.length, // jumlah homecell di zona ini
    };
  });

  const homecells = rows.map((r) => {
    const inZona = findArea(r.zona)?.homecells.find((h) => h.nama.toLowerCase() === r.homecell.toLowerCase());
    // Belum ada di zona ini → cari di area lain cabang yang sama (akan dipindah).
    const elsewhere = inZona
      ? null
      : existingAreas
          .map((a) => ({ a, h: a.homecells.find((h) => h.nama.toLowerCase() === r.homecell.toLowerCase()) }))
          .find((x) => x.h);
    const ex = inZona ?? elsewhere?.h ?? null;
    return {
      rowNo: r.rowNo,
      nama: r.homecell,
      areaNama: r.zona,
      hcCode: r.hcCode,
      existingId: ex?.id ?? null,
      movedFromArea: elsewhere ? elsewhere.a.nama : null,
      existingPicJemaatId: ex?.picJemaatId ?? null,
      existingUsiaMin: ex?.usiaMin ?? null,
      existingUsiaMax: ex?.usiaMax ?? null,
      usiaMin: r.usiaMin,
      usiaMax: r.usiaMax,
      leaderNama: r.homeLeader,
      leaderCandidates: exact(r.homeLeader),
      leaderSimilar: similar(r.homeLeader),
      memberCount: 0,
    };
  });

  res.json({ success: true, data: { ...base, cabang, areas, homecells } });
});

const structureApplySchema = z.object({
  cabangId: z.string().uuid(),
  areas: z
    .array(
      z.object({
        nama: z.string().trim().min(1).max(100),
        deskripsi: z.string().trim().max(500).nullable().optional(),
        picJemaatId: z.string().uuid().nullable(),
        pastorIds: z.array(z.string().uuid()).max(20).default([]),
      }),
    )
    .max(1000),
  homecells: z
    .array(
      z.object({
        nama: z.string().trim().min(1).max(150),
        areaNama: z.string().trim().min(1).max(100),
        picJemaatId: z.string().uuid().nullable(),
        usiaMin: z.number().int().min(0).max(120).nullable().optional(),
        usiaMax: z.number().int().min(0).max(120).nullable().optional(),
      }),
    )
    .max(5000),
});

jemaatConsolidationRouter.post('/structure-apply', async (req, res) => {
  if (!req.user) throw Unauthorized();
  const input = structureApplySchema.parse(req.body);
  const cabang = await prisma.cabangGereja.findUnique({ where: { id: input.cabangId }, select: { id: true, nama: true } });
  if (!cabang) throw NotFound('Cabang tidak ditemukan.');

  const summary = {
    areasCreated: 0,
    homecellsCreated: 0,
    homecellsMoved: 0,
    picSet: 0,
    pastorsAdded: 0,
    usiaSet: 0,
    penggembalaanAdded: 0,
  };
  const ensurePenggembalaan = await penggembalaanEnsurer(() => (summary.penggembalaanAdded += 1));

  // ---- Area (= ZONA sheet) ----
  const areaIdByNama = new Map<string, string>();
  for (const a of input.areas) {
    const existing = await prisma.homecellArea.findFirst({
      where: { cabangId: cabang.id, nama: { equals: a.nama, mode: 'insensitive' } },
      select: { id: true, picJemaatId: true, deskripsi: true },
    });
    let id = existing?.id;
    if (!id) {
      id = (
        await prisma.homecellArea.create({
          data: { cabangId: cabang.id, nama: a.nama, deskripsi: a.deskripsi || null },
          select: { id: true },
        })
      ).id;
      summary.areasCreated += 1;
    } else if (a.deskripsi && !existing?.deskripsi) {
      await prisma.homecellArea.update({ where: { id }, data: { deskripsi: a.deskripsi } });
    }
    if (a.picJemaatId && a.picJemaatId !== existing?.picJemaatId) {
      await prisma.homecellArea.update({ where: { id }, data: { picJemaatId: a.picJemaatId } });
      summary.picSet += 1;
    }
    if (a.picJemaatId) await ensurePenggembalaan(a.picJemaatId, 'Zone Leader');
    if (a.pastorIds.length) {
      const r = await prisma.homecellAreaPastor.createMany({
        data: [...new Set(a.pastorIds)].map((jemaatId) => ({ areaId: id!, jemaatId })),
        skipDuplicates: true,
      });
      summary.pastorsAdded += r.count;
      for (const pid of a.pastorIds) await ensurePenggembalaan(pid, 'Pastor', { strict: true });
    }
    areaIdByNama.set(a.nama.toUpperCase(), id);
  }

  // ---- Homecell ----
  for (const h of input.homecells) {
    const areaId = areaIdByNama.get(h.areaNama.toUpperCase());
    if (!areaId) throw BadRequest(`Zona "${h.areaNama}" untuk homecell "${h.nama}" tidak ada di daftar area.`);
    // Cari di seluruh cabang: homecell yang sama di area lain dipindah ke zona sheet.
    const existing =
      (await prisma.homecell.findFirst({
        where: { areaId, nama: { equals: h.nama, mode: 'insensitive' } },
        select: { id: true, areaId: true, picJemaatId: true, usiaMin: true, usiaMax: true },
      })) ??
      (await prisma.homecell.findFirst({
        where: { area: { cabangId: cabang.id }, nama: { equals: h.nama, mode: 'insensitive' } },
        select: { id: true, areaId: true, picJemaatId: true, usiaMin: true, usiaMax: true },
      }));
    const data: Prisma.HomecellUncheckedUpdateInput = {};
    if (h.usiaMin != null || h.usiaMax != null) {
      if (h.usiaMin != null && h.usiaMin !== existing?.usiaMin) data.usiaMin = h.usiaMin;
      if (h.usiaMax != null && h.usiaMax !== existing?.usiaMax) data.usiaMax = h.usiaMax;
    }
    if (!existing) {
      await prisma.homecell.create({
        data: {
          areaId,
          nama: h.nama,
          picJemaatId: h.picJemaatId,
          usiaMin: h.usiaMin ?? null,
          usiaMax: h.usiaMax ?? null,
        },
      });
      summary.homecellsCreated += 1;
      if (h.picJemaatId) summary.picSet += 1;
      if (h.usiaMin != null || h.usiaMax != null) summary.usiaSet += 1;
    } else {
      if (existing.areaId !== areaId) {
        data.areaId = areaId;
        summary.homecellsMoved += 1;
      }
      if (h.picJemaatId && h.picJemaatId !== existing.picJemaatId) {
        data.picJemaatId = h.picJemaatId;
        summary.picSet += 1;
      }
      if ('usiaMin' in data || 'usiaMax' in data) summary.usiaSet += 1;
      if (Object.keys(data).length) await prisma.homecell.update({ where: { id: existing.id }, data });
    }
    if (h.picJemaatId) await ensurePenggembalaan(h.picJemaatId, 'Homecell Leader');
  }

  audit(req, {
    action: 'UPDATE',
    resource: 'jemaat_consolidation',
    resourceLabel: `Struktur homecell ${cabang.nama}: ${input.areas.length} zona, ${input.homecells.length} homecell`,
    metadata: summary,
  });

  res.json({ success: true, data: { summary } });
});
