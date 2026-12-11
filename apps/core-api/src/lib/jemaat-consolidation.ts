/**
 * Konsolidasi data jemaat dari spreadsheet (rekap manual Shiftsoft) ke DB.
 * Fungsi murni (tanpa DB) — parsing baris sheet, normalisasi, pencocokan, diff.
 * Dipakai routes/admin/jemaat-consolidation.ts. Lihat test di sebelahnya.
 */
import { excelSerialToDate, type CellValue } from './xlsx-lite.js';
import { meetsStep, type HeldRole, type StepRequirement } from './spiritual-journey.js';

// ------------------------------------------------------------
//  Normalisasi
// ------------------------------------------------------------

/** No HP → E.164 Indonesia (+62…). Null kalau kosong / terlalu pendek. */
export function normalizePhone(v: CellValue | undefined): string | null {
  if (v === null || v === undefined || v === '') return null;
  let d = String(typeof v === 'number' ? Math.round(v) : v).replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  if (d.length < 9) return null;
  return '+' + d;
}

export function normalizeEmail(v: CellValue | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  // Email @shiftsoft.org = email palsu bawaan migrasi Shiftsoft → dianggap kosong.
  if (/@([a-z0-9-]+\.)*shiftsoft\.org$/.test(s)) return null;
  return s.includes('@') ? s : null;
}

/** Nama untuk pencocokan: lowercase, spasi tunggal, tanpa gelar "Ps." / "Pdt.". */
export function normalizeName(v: CellValue | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v)
    .toLowerCase()
    .replace(/^\s*(ps|pdt|pastor)\.?\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s === '(vacant)' || s === 'vacant') return null;
  return s;
}

function text(v: CellValue | undefined): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s : null;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
function validYmd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // mis. 31/02
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * Tanggal → YYYY-MM-DD. Menerima serial Excel, "YYYY-MM-DD", "YYYY/MM/DD",
 * dan format Indonesia "DD/MM/YYYY" / "DD-MM-YYYY" / "DD.MM.YYYY".
 */
export function dateOnly(v: CellValue | undefined): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return excelSerialToDate(v).toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return validYmd(Number(m[3]), Number(m[2]), Number(m[1]));
  return null;
}

/** Tanggal lahir: seperti dateOnly, tapi tidak boleh di masa depan. */
export function birthDate(v: CellValue | undefined, today = new Date()): string | null {
  const d = dateOnly(v);
  if (!d) return null;
  return d > today.toISOString().slice(0, 10) ? null : d;
}

/** "L" / "P" dari L, P, Laki-laki, Perempuan, Pria, Wanita, Male, Female, M, F. */
export function normalizeGender(v: CellValue | undefined): 'L' | 'P' | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  if (['l', 'lk', 'laki', 'laki-laki', 'laki laki', 'pria', 'male', 'm'].includes(s)) return 'L';
  if (['p', 'pr', 'perempuan', 'wanita', 'female', 'f', 'w'].includes(s)) return 'P';
  return null;
}

const MARITAL = new Set(['single', 'sudah menikah', 'menikah', 'janda/duda', 'janda', 'duda']);

// ------------------------------------------------------------
//  Parsing baris sheet
// ------------------------------------------------------------

export interface SheetRow {
  rowNo: number; // nomor baris di Excel (header = 1)
  kode: string | null;
  nama: string;
  noHp: string | null;
  email: string | null;
  alamat: string | null;
  cabang: string | null;
  area: string | null;
  zoneLeader: string | null;
  homecell: string | null;
  homeLeader: string | null;
  ministry: string | null;
  /** Peran di pelayanan (kolom "Role" / "Peran", mis. "Head Departement", "Member"). */
  peran: string | null;
  /** Penugasan / tugas di pelayanan (mis. "EO; Usher"), dipisah "; ". */
  penugasan: string | null;
  statusPernikahan: string | null;
  tanggalBergabungGereja: string | null; // YYYY-MM-DD
  username: string | null;
  /** Tahap Spiritual Journey (teks bebas dari sheet, mis. "Expand"). */
  spiritualJourney: string | null;
  tanggalLahir: string | null; // YYYY-MM-DD
  jenisKelamin: 'L' | 'P' | null;
  /** Orang tua / wali (relasi keluarga). Null kalau nama kosong. */
  ayah: GuardianSheet | null;
  ibu: GuardianSheet | null;
  wali: GuardianSheet | null;
}

export type GuardianRole = 'ayah' | 'ibu' | 'wali';
export const GUARDIAN_ROLES: GuardianRole[] = ['ayah', 'ibu', 'wali'];
export interface GuardianSheet {
  nama: string;
  email: string | null;
  noHp: string | null;
}

const guardianAliases = (who: string) => ({
  nama: [`nama ${who}`, `nama lengkap ${who}`, `${who}`],
  email: [`email ${who}`, `e-mail ${who}`],
  noHp: [`no hp ${who}`, `no. hp ${who}`, `hp ${who}`, `nomor hp ${who}`, `no telp ${who}`, `telepon ${who}`, `phone ${who}`],
});
const GUARDIAN_ALIASES: Record<GuardianRole, ReturnType<typeof guardianAliases>> = {
  ayah: guardianAliases('ayah'),
  ibu: guardianAliases('ibu'),
  wali: guardianAliases('wali'),
};

type ScalarKey = Exclude<keyof SheetRow, 'rowNo' | GuardianRole>;
const HEADER_ALIASES: Record<ScalarKey, string[]> = {
  kode: ['kode'],
  nama: ['nama lengkap', 'nama', 'name'],
  noHp: ['no hp', 'main phone', 'phone', 'no. hp'],
  email: ['email', 'e-mail'],
  alamat: ['alamat', 'address'],
  cabang: ['cabang'],
  area: ['zona', 'homecell area'],
  zoneLeader: ['zone leader', 'nama zone leader'],
  homecell: ['homecell', 'nama homecell'],
  homeLeader: ['home leader', 'nama home leader'],
  ministry: ['ministry', 'pelayanan'],
  peran: ['peran', 'peran pelayanan', 'role pelayanan', 'jabatan pelayanan', 'jabatan', 'ministry role', 'role ministry', 'role'],
  penugasan: ['penugasan', 'tugas', 'tugas pelayanan', 'penugasan pelayanan'],
  statusPernikahan: ['status'],
  tanggalBergabungGereja: ['tanggal bergabung', 'berjemaat di ecc sejak'],
  username: ['username els 1', 'username'],
  spiritualJourney: [
    'spiritual journey',
    'tahap spiritual journey',
    'fase spiritual journey',
    'spiritual growth',
    'journey',
    'fase',
    'tahap',
  ],
  tanggalLahir: ['tanggal lahir', 'tgl lahir', 'tgl. lahir', 'tanggal_lahir', 'date of birth', 'birth date', 'birthdate', 'dob'],
  jenisKelamin: ['jenis kelamin', 'gender', 'l/p', 'sex', 'jk'],
};

/**
 * Satu sel ministry bisa berisi lebih dari satu pelayanan, dipisah koma,
 * titik koma, garis miring, garis tegak, atau baris baru dalam sel — mis.
 * "Worship, Multimedia", "Usher / CKids", "Worship; Doa". Hasil: nama unik, huruf besar.
 */
export function splitMinistries(v: string | null | undefined): string[] {
  if (!v) return [];
  return [
    ...new Set(
      v
        // "&" dan "dan" TIDAK dipakai sebagai pemisah — bisa bagian nama (mis. "Praise & Worship", "Doa dan Syafaat").
        .split(/[,;\/\n|]+/)
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
}

/** Penugasan: dipisah koma / titik koma / garis miring / baris baru; huruf asli dipertahankan, unik (abaikan besar-kecil). */
export function splitPenugasan(v: string | null | undefined): string[] {
  if (!v) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v.split(/[,;\/\n|]+/)) {
    const t = x.replace(/\s+/g, ' ').trim();
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

/** Nilai peran dari sheet. Null kalau kosong / berbentuk "Role:SubRole" (kolom Role export jemaat). */
export function normalizePeran(v: CellValue | undefined): string | null {
  const t = text(v)?.replace(/\s+/g, ' ');
  if (!t || t === '-' || t.includes(':')) return null;
  return t;
}

const peranKey = (v: string) =>
  v
    .toLowerCase()
    .replace(/departement|departemen|dept\b/g, 'department')
    .replace(/divisi\b/g, 'division')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const PERAN_SYNONYMS: string[][] = [
  ['member', 'anggota', 'members', 'tim', 'team member'],
  ['leader', 'ketua', 'pemimpin'],
  ['supervisor', 'spv', 'koordinator', 'coordinator'],
  ['head department', 'kepala department', 'hod'],
  ['head division', 'kepala division'],
];

/** Cocokkan nilai peran sheet ke peran pelayanan (nama persis / sinonim). Null kalau tidak ada. */
export function suggestPelayananRole(sheetPeran: string, roles: { id: string; nama: string }[]): string | null {
  const k = peranKey(sheetPeran);
  if (!k) return null;
  const exact = roles.find((r) => peranKey(r.nama) === k);
  if (exact) return exact.id;
  const group = PERAN_SYNONYMS.find((g) => g.includes(k));
  if (!group) return null;
  return roles.find((r) => group.includes(peranKey(r.nama)))?.id ?? null;
}

/** Level usulan untuk peran baru (makin tinggi = makin senior; Leader bawaan = 10, Anggota = 0). */
export function guessPeranLevel(sheetPeran: string): number {
  const k = peranKey(sheetPeran);
  if (/head division|kepala division|director|direktur/.test(k)) return 30;
  if (/head department|kepala department|hod|^head/.test(k)) return 20;
  if (/supervisor|spv|koordinator|coordinator|leader|ketua/.test(k)) return 10;
  if (/member|anggota|tim/.test(k)) return 0;
  return 5;
}

/**
 * Gabungkan penugasan ke catatan anggota pelayanan: baris "Penugasan: …" diganti
 * (isi lama + baru, unik), baris catatan lain dipertahankan.
 */
export function mergePenugasanCatatan(old: string | null | undefined, items: string[]): string | null {
  const lines = (old ?? '').split('\n');
  const prev = lines.find((l) => /^penugasan\s*:/i.test(l.trim()));
  const merged = splitPenugasan([prev?.replace(/^\s*penugasan\s*:/i, '') ?? '', ...items].join(';'));
  const rest = lines.filter((l) => l !== prev && l.trim());
  const out = [...(merged.length ? [`Penugasan: ${merged.join(', ')}`] : []), ...rest].join('\n').trim();
  return out || null;
}

/**
 * Usulan pelayanan (nama ministry sheet, huruf besar) untuk satu penugasan:
 * pelayanan yang punya kategori / tugas bernama sama, selain itu ministry yang
 * paling sering muncul bersama penugasan itu di sheet (seri → yang lebih sering di posisi pertama).
 */
export function suggestPenugasanMinistry(
  penugasan: string,
  rows: { ministry: string | null; penugasan: string | null }[],
  tugasNamesByMinistry: Map<string, string[]>,
): string | null {
  const k = penugasan.toLowerCase();
  const withIt = rows.filter((r) => splitPenugasan(r.penugasan).some((x) => x.toLowerCase() === k));
  const names = [...new Set(withIt.flatMap((r) => splitMinistries(r.ministry)))];
  const byTugas = names.find((n) => (tugasNamesByMinistry.get(n) ?? []).some((t) => t.toLowerCase() === k));
  if (byTugas) return byTugas;
  let best: string | null = null;
  let bestScore = -1;
  for (const n of names) {
    const ms = withIt.map((r) => splitMinistries(r.ministry));
    const score = ms.filter((m) => m.includes(n)).length * 1000 + ms.filter((m) => m[0] === n).length;
    if (score > bestScore) {
      best = n;
      bestScore = score;
    }
  }
  return best;
}

export function parseSheetRows(rows: CellValue[][]): { rows: SheetRow[]; missingColumns: string[] } {
  const header = (rows[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase());
  const norm = (h: string) => h.replace(/[_\s]+/g, ' ').trim();
  const find = (aliases: string[]) => header.findIndex((h) => aliases.includes(norm(h)));
  const idx = {} as Record<keyof typeof HEADER_ALIASES, number>;
  const missing: string[] = [];
  for (const [key, aliases] of Object.entries(HEADER_ALIASES) as [keyof typeof HEADER_ALIASES, string[]][]) {
    idx[key] = find(aliases);
  }
  const gIdx = Object.fromEntries(
    GUARDIAN_ROLES.map((g) => [
      g,
      { nama: find(GUARDIAN_ALIASES[g].nama), email: find(GUARDIAN_ALIASES[g].email), noHp: find(GUARDIAN_ALIASES[g].noHp) },
    ]),
  ) as Record<GuardianRole, { nama: number; email: number; noHp: number }>;
  // Ministry bisa tersebar di beberapa kolom ("Pelayanan", "Pelayanan 1", "Pelayanan 2", …) — digabung berurutan.
  const ministryCols = header
    .map((h, i) => ({ h: norm(h), i }))
    .filter(({ h, i }) => i === idx.ministry || /^(ministry|pelayanan) ?\d{1,2}$/.test(h))
    .sort((a, b) => (a.i === idx.ministry ? -1 : b.i === idx.ministry ? 1 : a.i - b.i))
    .map(({ i }) => i);
  // Kolom "Role" di export jemaat Portal = role gereja (Jemaat:Jemaat Tetap), bukan peran pelayanan.
  if (idx.peran >= 0 && norm(header[idx.peran]!) === 'role' && header.some((h) => norm(h) === 'level pelayanan tertinggi')) {
    idx.peran = -1;
  }
  if (idx.nama < 0) missing.push('Nama Lengkap');
  if (idx.email < 0 && idx.noHp < 0) missing.push('Email / No HP');

  const out: SheetRow[] = [];
  rows.slice(1).forEach((r, i) => {
    const at = (k: keyof typeof HEADER_ALIASES) => (idx[k] >= 0 ? r[idx[k]] : null);
    const cell = (i: number) => (i >= 0 ? r[i] : null);
    const guardian = (g: GuardianRole): GuardianSheet | null => {
      const n = text(cell(gIdx[g].nama));
      if (!n || !normalizeName(n) || n === '-') return null;
      return { nama: n, email: normalizeEmail(cell(gIdx[g].email)), noHp: normalizePhone(cell(gIdx[g].noHp)) };
    };
    const nama = text(at('nama'));
    if (!nama) return;
    const status = text(at('statusPernikahan'));
    out.push({
      rowNo: i + 2,
      kode: text(at('kode'))?.toUpperCase() ?? null,
      nama,
      noHp: normalizePhone(at('noHp')),
      email: normalizeEmail(at('email')),
      alamat: text(at('alamat')),
      cabang: text(at('cabang')),
      area: text(at('area'))?.toUpperCase() ?? null,
      zoneLeader: normalizeName(at('zoneLeader')) ? text(at('zoneLeader')) : null,
      homecell: text(at('homecell'))?.toUpperCase() ?? null,
      homeLeader: normalizeName(at('homeLeader')) ? text(at('homeLeader')) : null,
      ministry: [...new Set(ministryCols.flatMap((c) => splitMinistries(text(cell(c)))))].join('; ') || null,
      peran: normalizePeran(at('peran')),
      penugasan: splitPenugasan(text(at('penugasan'))).join('; ') || null,
      // Kolom "Status" bisa berarti status nikah (rekap Shiftsoft) atau
      // Aktif/Nonaktif (export portal) — ambil hanya nilai status nikah.
      statusPernikahan: status && MARITAL.has(status.toLowerCase()) ? status : null,
      tanggalBergabungGereja: dateOnly(at('tanggalBergabungGereja')),
      username: text(at('username')),
      spiritualJourney: text(at('spiritualJourney')),
      tanggalLahir: birthDate(at('tanggalLahir')),
      jenisKelamin: normalizeGender(at('jenisKelamin')),
      ayah: guardian('ayah'),
      ibu: guardian('ibu'),
      wali: guardian('wali'),
    });
  });
  return { rows: out, missingColumns: missing };
}

// ------------------------------------------------------------
//  Pencocokan
// ------------------------------------------------------------

export interface JemaatLite {
  id: string;
  kode: string | null;
  namaLengkap: string;
  email: string | null;
  noHp: string | null;
  alamat: string | null;
  statusPernikahan: string | null;
  tanggalBergabungGereja: string | null; // YYYY-MM-DD
  tanggalLahir: string | null; // YYYY-MM-DD
  jenisKelamin: string | null; // 'L' | 'P'
  cabangId: string;
  cabangNama: string;
}

export interface JemaatIndex {
  byId: Map<string, JemaatLite>;
  byKode: Map<string, string>;
  byEmail: Map<string, string[]>;
  byPhone: Map<string, string[]>;
  byName: Map<string, string[]>;
}

export function buildIndex(list: JemaatLite[]): JemaatIndex {
  const push = (m: Map<string, string[]>, k: string | null, id: string) => {
    if (!k) return;
    const arr = m.get(k);
    if (arr) arr.push(id);
    else m.set(k, [id]);
  };
  const ix: JemaatIndex = {
    byId: new Map(),
    byKode: new Map(),
    byEmail: new Map(),
    byPhone: new Map(),
    byName: new Map(),
  };
  for (const j of list) {
    ix.byId.set(j.id, j);
    if (j.kode) ix.byKode.set(j.kode.toUpperCase(), j.id);
    push(ix.byEmail, normalizeEmail(j.email), j.id);
    push(ix.byPhone, normalizePhone(j.noHp), j.id);
    push(ix.byName, normalizeName(j.namaLengkap), j.id);
  }
  return ix;
}

// ------------------------------------------------------------
//  Kemiripan nama (PIC / leader homecell yang tidak sama persis)
// ------------------------------------------------------------

/** Sapaan / gelar yang sering ditulis di sheet tapi tidak ada di nama database. */
const HONORIFICS = new Set([
  'ps', 'pdt', 'pastor', 'pak', 'bpk', 'bapak', 'bu', 'ibu', 'ko', 'koh', 'ci', 'cik', 'kak', 'ka',
  'sdr', 'sdri', 'mas', 'mbak', 'mba', 'bang', 'om', 'tante', 'opa', 'oma', 'dr', 'ir', 'pnt', 'ev', 'gembala',
]);

/** Token nama: huruf kecil, tanpa tanda baca & sapaan/gelar. */
export function nameTokens(v: string | null | undefined): string[] {
  if (!v) return [];
  return v
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !HONORIFICS.has(t));
}

function bigrams(s: string): string[] {
  if (s.length < 2) return [s];
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** Dice coefficient bigram (0..1) — toleran salah ketik kecil. */
export function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = bigrams(a);
  const B = new Map<string, number>();
  for (const g of bigrams(b)) B.set(g, (B.get(g) ?? 0) + 1);
  let hit = 0;
  for (const g of A) {
    const n = B.get(g) ?? 0;
    if (n > 0) {
      hit++;
      B.set(g, n - 1);
    }
  }
  return (2 * hit) / (A.length + bigrams(b).length);
}

/**
 * Skor kemiripan nama sheet vs nama database (0..1).
 * Tiap kata di sheet dicari padanan terbaiknya di nama database:
 *   sama persis = 1 · inisial / awalan ("A." / "Andi" → "Andika") = 0.85 · selain itu Dice bigram.
 * Rata-rata kata sheet, dikurangi sedikit bila nama database punya banyak kata lain,
 * lalu diambil maksimum dengan Dice nama utuh (menangkap spasi yang hilang, mis. "Mariaelena").
 */
export function nameSimilarity(sheetName: string, dbName: string): number {
  const a = nameTokens(sheetName);
  const b = nameTokens(dbName);
  if (!a.length || !b.length) return 0;
  const used = new Set<number>();
  let total = 0;
  for (const t of a) {
    let best = 0;
    let bestIdx = -1;
    b.forEach((u, i) => {
      if (used.has(i)) return;
      let sc: number;
      if (t === u) sc = 1;
      else if ((t.length === 1 && u.startsWith(t)) || (t.length >= 3 && u.startsWith(t)) || (u.length >= 3 && t.startsWith(u))) sc = 0.85;
      else sc = diceSimilarity(t, u);
      if (sc > best) {
        best = sc;
        bestIdx = i;
      }
    });
    if (bestIdx >= 0 && best >= 0.5) used.add(bestIdx);
    total += best;
  }
  const tokenScore = (total / a.length) * (1 - Math.min(0.15, Math.max(0, b.length - a.length) * 0.05));
  const whole = diceSimilarity(a.join(''), b.join(''));
  return Math.round(Math.max(tokenScore, whole) * 100) / 100;
}

/**
 * Kandidat jemaat yang namanya mirip `name` (skor ≥ minScore), terbaik dulu.
 * Dipakai bila nama leader di sheet tidak ditemukan persis di database.
 */
export function similarNames(
  ix: Pick<JemaatIndex, 'byName'>,
  name: string | null,
  opts: { limit?: number; minScore?: number } = {},
): { id: string; score: number }[] {
  const { limit = 5, minScore = 0.6 } = opts;
  if (!nameTokens(name).length) return [];
  const out: { id: string; score: number }[] = [];
  for (const [key, ids] of ix.byName) {
    const score = nameSimilarity(name!, key);
    if (score >= minScore) for (const id of ids) out.push({ id, score });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, limit * 3);
}

export type MatchStatus = 'MATCHED' | 'CONFLICT' | 'NAME_ONLY' | 'NOT_FOUND';
export type MatchVia = 'kode' | 'email' | 'hp' | 'nama';

export interface MatchResult {
  status: MatchStatus;
  jemaatId: string | null;
  candidates: { id: string; via: MatchVia[] }[];
}

export function matchRow(
  row: Pick<SheetRow, 'kode' | 'email' | 'noHp' | 'nama'>,
  ix: JemaatIndex,
  preferCabangId?: string,
  /** Jemaat yang tidak boleh jadi hasil (mis. anak sendiri saat mencari orang tua). */
  exclude?: Set<string>,
): MatchResult {
  const via = new Map<string, Set<MatchVia>>();
  const add = (ids: string[] | undefined, v: MatchVia) => {
    for (const id of ids ?? []) {
      if (exclude?.has(id)) continue;
      if (!via.has(id)) via.set(id, new Set());
      via.get(id)!.add(v);
    }
  };
  if (row.kode) add(ix.byKode.has(row.kode) ? [ix.byKode.get(row.kode)!] : [], 'kode');
  if (row.email) add(ix.byEmail.get(row.email), 'email');
  if (row.noHp) add(ix.byPhone.get(row.noHp), 'hp');

  const toList = () =>
    [...via.entries()].map(([id, v]) => ({ id, via: [...v] }));

  if (via.size === 1) {
    const [id] = via.keys();
    return { status: 'MATCHED', jemaatId: id!, candidates: toList() };
  }
  if (via.size > 1) return { status: 'CONFLICT', jemaatId: null, candidates: toList() };

  const byName = ix.byName.get(normalizeName(row.nama) ?? '') ?? [];
  if (byName.length) {
    add(byName, 'nama');
    const list = toList().sort((a, b) => {
      const ca = ix.byId.get(a.id)?.cabangId === preferCabangId ? 0 : 1;
      const cb = ix.byId.get(b.id)?.cabangId === preferCabangId ? 0 : 1;
      return ca - cb;
    });
    return { status: 'NAME_ONLY', jemaatId: null, candidates: list };
  }
  return { status: 'NOT_FOUND', jemaatId: null, candidates: [] };
}

// ------------------------------------------------------------
//  Diff field
// ------------------------------------------------------------

export const DIFF_FIELDS = [
  'noHp',
  'email',
  'alamat',
  'tanggalLahir',
  'jenisKelamin',
  'statusPernikahan',
  'tanggalBergabungGereja',
] as const;
export type DiffField = (typeof DIFF_FIELDS)[number];
export type DiffState = 'same' | 'fill' | 'differ' | 'none';

const cmp = (f: DiffField, v: string | null): string | null => {
  if (v === null) return null;
  if (f === 'noHp') return normalizePhone(v);
  if (f === 'email') return normalizeEmail(v);
  if (f === 'tanggalBergabungGereja' || f === 'tanggalLahir') return v.slice(0, 10);
  if (f === 'jenisKelamin') return normalizeGender(v);
  return v.trim().toLowerCase().replace(/\s+/g, ' ');
};

export function diffField(f: DiffField, sheet: string | null, current: string | null): DiffState {
  const a = cmp(f, sheet);
  const b = cmp(f, current);
  if (!a) return 'none';
  if (!b) return 'fill';
  return a === b ? 'same' : 'differ';
}

// ------------------------------------------------------------
//  Rencana struktur (area / homecell / ministry)
// ------------------------------------------------------------

/** Ambil nilai terbanyak (mis. Zone Leader per area) — abaikan null. */
export function majority(values: (string | null)[]): string | null {
  const c = new Map<string, number>();
  for (const v of values) if (v) c.set(v, (c.get(v) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of c) if (v > n) [best, n] = [k, v];
  return best;
}

/** Sinonim ministry sheet → nama pelayanan existing. */
const MINISTRY_SYNONYMS: Record<string, string> = {
  WORSHIP: 'worship',
  'CKIDS MINSITER': 'children ministry',
  'CKIDS MINISTER': 'children ministry',
  CKIDS: 'children ministry',
};

export function suggestPelayanan(
  sheetNama: string,
  pelayanan: { id: string; nama: string }[],
): string | null {
  const target = MINISTRY_SYNONYMS[sheetNama.toUpperCase()] ?? sheetNama.toLowerCase();
  return pelayanan.find((p) => p.nama.toLowerCase() === target)?.id ?? null;
}

// ------------------------------------------------------------
//  Spiritual Journey
// ------------------------------------------------------------

const journeyKey = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Cocokkan nilai sheet ke tahap Spiritual Journey (steps urut):
 * judul persis (abaikan huruf besar & tanda baca) → nomor tahap ("3",
 * "Tahap 3") → judul mengandung / dikandung nilai sheet. Null kalau tidak ada.
 */
export function suggestJourneyStep(sheetVal: string, steps: { id: string; judul: string }[]): string | null {
  const k = journeyKey(sheetVal);
  if (!k) return null;
  const exact = steps.find((s) => journeyKey(s.judul) === k);
  if (exact) return exact.id;
  const num = k.match(/^(?:tahap |fase |step )?(\d{1,2})$/);
  if (num) return steps[Number(num[1]) - 1]?.id ?? null;
  const partial = steps.filter((s) => {
    const j = journeyKey(s.judul);
    return j.includes(k) || k.includes(j);
  });
  return partial.length === 1 ? partial[0]!.id : null;
}

/**
 * Tahap yang perlu diberikan role-nya agar jemaat mencapai `targetIndex`
 * (tahap target + semua tahap sebelumnya). Tahap yang syaratnya sudah
 * dipenuhi role yang dimiliki dilewati. `steps` harus sudah urut.
 */
export function journeyStepsToGrant<S extends StepRequirement>(steps: S[], targetIndex: number, held: HeldRole[]): S[] {
  if (targetIndex < 0) return [];
  return steps.slice(0, targetIndex + 1).filter((s) => !meetsStep(s, held));
}

// ------------------------------------------------------------
//  Relasi keluarga (orang tua / wali)
// ------------------------------------------------------------

/** Nama tipe relasi dari sisi ANAK: "orang ini adalah Ayah/Ibu/Wali saya". */
export const GUARDIAN_TIPE: Record<GuardianRole, 'Ayah' | 'Ibu' | 'Wali'> = { ayah: 'Ayah', ibu: 'Ibu', wali: 'Wali' };

/** Jenis kelamin yang tersirat dari peran (wali tidak diketahui). */
export const GUARDIAN_GENDER: Record<GuardianRole, 'L' | 'P' | null> = { ayah: 'L', ibu: 'P', wali: null };

/** Kunci pencocokan orang yang dibuat dalam satu kali apply (hindari jemaat ganda). */
export function personKeys(p: { namaLengkap: string; noHp?: string | null; email?: string | null }): string[] {
  const keys: string[] = [];
  const hp = p.noHp ? normalizePhone(p.noHp) : null;
  const em = p.email ? normalizeEmail(p.email) : null;
  if (hp) keys.push(`hp:${hp}`);
  if (em) keys.push(`em:${em}`);
  if (!hp && !em) {
    const nm = normalizeName(p.namaLengkap);
    if (nm) keys.push(`nm:${nm}`);
  }
  return keys;
}

// ------------------------------------------------------------
//  Sheet struktur homecell (mis. "leaders bridge 2026.xlsx")
// ------------------------------------------------------------
//  Satu baris = satu homecell (bukan jemaat):
//    AREA · NAMA AREA PASTOR · ZONA · NAMA ZONE LEADER · HC Code · NAMA HOMECELL ·
//    NAMA HOME LEADER · NAMA ZONE PASTOR · JADWAL · JENIS HOMECELL ("3-10 tahun")
//  Pemetaan ke Els (2 tingkat): ZONA → Area (PIC = Zone Leader, Pastor = Area/Zone
//  Pastor); NAMA HOMECELL → Homecell (PIC = Home Leader). Nama AREA sheet → deskripsi area.

export interface StructureRow {
  rowNo: number;
  areaSheet: string | null;
  areaPastor: string | null;
  zona: string;
  zoneLeader: string | null;
  zonePastor: string | null;
  hcCode: string | null;
  homecell: string;
  homeLeader: string | null;
  usiaMin: number | null;
  usiaMax: number | null;
}

const STRUCT_ALIASES = {
  areaSheet: ['area'],
  areaPastor: ['nama area pastor', 'area pastor'],
  zona: ['zona', 'zone'],
  zoneLeader: ['nama zone leader', 'zone leader'],
  zonePastor: ['nama zone pastor', 'zone pastor'],
  hcCode: ['hc code', 'kode homecell', 'kode hc'],
  homecell: ['nama homecell', 'homecell'],
  homeLeader: ['nama home leader', 'home leader'],
  usia: ['jenis homecell', 'usia', 'rentang usia'],
} as const;

/** "3-10 tahun" / "3 – 10" / "13+" → usia min/max. */
export function parseUsiaRange(v: string | null): { usiaMin: number | null; usiaMax: number | null } {
  if (!v) return { usiaMin: null, usiaMax: null };
  const m = /(\d{1,2})\s*(?:-|–|—|s\/d|sampai|to)\s*(\d{1,2})/i.exec(v);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return { usiaMin: Math.min(a, b), usiaMax: Math.max(a, b) };
  }
  const plus = /(\d{1,2})\s*\+/.exec(v);
  if (plus) return { usiaMin: Number(plus[1]), usiaMax: null };
  return { usiaMin: null, usiaMax: null };
}

/** Kenali sheet struktur homecell; `ok=false` bila kolom ZONA / NAMA HOMECELL tidak ada. */
export function parseStructureSheet(rows: CellValue[][]): { ok: boolean; rows: StructureRow[] } {
  const header = (rows[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase().replace(/[_\s]+/g, ' '));
  // Alias pertama yang ketemu menang (mis. "nama homecell" didahulukan dari kolom "homecell" pendek).
  const find = (aliases: readonly string[]) => {
    for (const a of aliases) {
      const i = header.indexOf(a);
      if (i >= 0) return i;
    }
    return -1;
  };
  const idx = Object.fromEntries(Object.entries(STRUCT_ALIASES).map(([k, a]) => [k, find(a)])) as Record<
    keyof typeof STRUCT_ALIASES,
    number
  >;
  if (idx.zona < 0 || idx.homecell < 0) return { ok: false, rows: [] };
  const out: StructureRow[] = [];
  rows.slice(1).forEach((r, i) => {
    const at = (k: keyof typeof STRUCT_ALIASES) => (idx[k] >= 0 ? text(r[idx[k]]) : null);
    const person = (k: keyof typeof STRUCT_ALIASES) => {
      const v = at(k);
      return v && normalizeName(v) && v !== '-' ? v.replace(/\s+/g, ' ') : null;
    };
    const zona = at('zona');
    const homecell = at('homecell');
    if (!zona || !homecell) return;
    out.push({
      rowNo: i + 2,
      areaSheet: at('areaSheet'),
      areaPastor: person('areaPastor'),
      zona: zona.replace(/\s+/g, ' '),
      zoneLeader: person('zoneLeader'),
      zonePastor: person('zonePastor'),
      hcCode: at('hcCode'),
      homecell: homecell.replace(/\s+/g, ' '),
      homeLeader: person('homeLeader'),
      ...parseUsiaRange(at('usia')),
    });
  });
  return { ok: true, rows: out };
}
