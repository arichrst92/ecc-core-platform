'use client';

/**
 * Konsolidasi data jemaat dari spreadsheet (rekap manual Shiftsoft).
 * Alur: upload .xlsx → preview (pencocokan ke DB + diff) → human check per
 * baris / field / keluarga (ayah, ibu, wali) / homecell / ministry / Spiritual Journey
 * → Apply → laporan hasil.
 * Backend: /admin/jemaat-consolidation/{preview,apply} (Fulltimer only).
 */
import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import Link from 'next/link';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, Loader2, Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, RotateCcw, UserPlus, Users, Home, HeartHandshake, Route } from 'lucide-react';
import { PersonaTabs } from '@/components/ui/persona-tabs';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';
import { HomecellStructureImport } from '@/components/jemaat/homecell-structure-import';

// ---------- Tipe respons ----------
type MatchStatus = 'MATCHED' | 'CONFLICT' | 'NAME_ONLY' | 'NOT_FOUND';
const FIELDS = ['noHp', 'email', 'alamat', 'tanggalLahir', 'jenisKelamin', 'statusPernikahan', 'tanggalBergabungGereja'] as const;
type Field = (typeof FIELDS)[number];
const FIELD_LABEL: Record<Field, string> = {
  noHp: 'No HP',
  email: 'Email',
  alamat: 'Alamat',
  tanggalLahir: 'Tanggal Lahir',
  jenisKelamin: 'Jenis Kelamin',
  statusPernikahan: 'Status Nikah',
  tanggalBergabungGereja: 'Bergabung Sejak',
};
type Peran = 'ayah' | 'ibu' | 'wali';
const PERAN: Peran[] = ['ayah', 'ibu', 'wali'];
const PERAN_LABEL: Record<Peran, string> = { ayah: 'Ayah', ibu: 'Ibu', wali: 'Wali' };

interface Candidate {
  id: string;
  kode: string | null;
  namaLengkap: string;
  email: string | null;
  noHp: string | null;
  alamat: string | null;
  statusPernikahan: string | null;
  tanggalBergabungGereja: string | null;
  tanggalLahir: string | null;
  jenisKelamin: string | null;
  cabang: string;
  cabangSama: boolean;
  via?: string[];
}
interface FamilyPlan {
  nama: string;
  email: string | null;
  noHp: string | null;
  match: { status: MatchStatus; jemaatId: string | null; candidates: Candidate[] };
  /** Orang tua juga ada sebagai baris lain di sheet (belum ada di DB). */
  inSheetRowNo: number | null;
  existingRelasi: string | null;
  sharesContact: boolean;
}
interface Row {
  rowNo: number;
  kode: string | null;
  nama: string;
  noHp: string | null;
  email: string | null;
  alamat: string | null;
  area: string | null;
  homecell: string | null;
  ministry: string | null;
  peran?: string | null;
  penugasan?: string | null;
  spiritualJourney?: string | null;
  statusPernikahan: string | null;
  tanggalBergabungGereja: string | null;
  tanggalLahir: string | null;
  jenisKelamin: string | null;
  match: { status: MatchStatus; jemaatId: string | null; candidates: Candidate[] };
  family?: Partial<Record<Peran, FamilyPlan | null>>;
}
interface LeaderPlan {
  nama: string;
  existingId: string | null;
  existingPicJemaatId: string | null;
  leaderNama: string | null;
  leaderCandidates: Candidate[];
  /** Nama tidak ada yang persis → jemaat dengan nama mirip (score 0..1). */
  leaderSimilar?: (Candidate & { score: number })[];
  memberCount: number;
}

/**
 * Kandidat kemiripan yang cukup meyakinkan untuk dipilih otomatis:
 * skor ≥ 0.9 dan jelas unggul dari kandidat berikutnya.
 */
function autoSimilar(l: LeaderPlan): string | null {
  const [a, b] = l.leaderSimilar ?? [];
  if (!a || a.score < 0.9) return null;
  if (b && b.score > a.score - 0.05) return null;
  return a.id;
}
interface Preview {
  sheetNames: string[];
  sheet: string;
  missingColumns: string[];
  /** Sheet struktur homecell (Area/Zona/Homecell + leader) — bukan daftar jemaat. */
  structureDetected?: boolean;
  cabang: { id: string; nama: string } | null;
  rows: Row[];
  areas: LeaderPlan[];
  homecells: (LeaderPlan & { areaNama: string | null })[];
  ministries: { sheetNama: string; suggestedPelayananId: string | null; memberCount: number }[];
  pelayananOptions: { id: string; nama: string; roles?: { id: string; nama: string; level: number }[] }[];
  /** Nilai kolom Role / Peran di sheet + usulan peran per pelayanan tujuan (pelayananId | "__new"). */
  peranList?: { sheetNama: string; memberCount: number; suggestedLevel: number; suggested: Record<string, string | null> }[];
  /** Nilai kolom Penugasan + usulan ministry sheet tempat dicatat. */
  penugasanList?: { sheetNama: string; memberCount: number; suggestedMinistry: string | null }[];
  journeys?: { sheetNama: string; suggestedStepId: string | null; memberCount: number }[];
  journeySteps?: JourneyStep[];
}
interface JourneyStep {
  id: string;
  judul: string;
  urutan: number;
  roleNama: string;
  subRoleId: string | null;
  subRoleNama: string | null;
  subRoleStatusNama: string | null;
  subRoleOptions: { id: string; nama: string }[];
}
const stepRoleLabel = (st: JourneyStep, subNama?: string | null) =>
  [st.roleNama, st.subRoleNama ?? subNama ?? null, st.subRoleStatusNama].filter(Boolean).join(' → ');
interface ApplyResult {
  summary: Record<string, number>;
  results: { rowNo: number; jemaatId: string | null; ok: boolean; created?: boolean; changes: string[]; error?: string }[];
}

// ---------- Diff di client (kandidat bisa diganti admin) ----------
const norm = (f: Field, v: string | null) => {
  if (!v) return null;
  if (f === 'noHp') {
    let d = v.replace(/\D/g, '');
    if (d.startsWith('0')) d = '62' + d.slice(1);
    return d || null;
  }
  if (f === 'tanggalBergabungGereja' || f === 'tanggalLahir') return v.slice(0, 10);
  return v.trim().toLowerCase().replace(/\s+/g, ' ') || null;
};
type DiffState = 'same' | 'fill' | 'differ' | 'none';
function diff(f: Field, sheet: string | null, cur: string | null): DiffState {
  const a = norm(f, sheet);
  const b = norm(f, cur);
  if (!a) return 'none';
  if (!b) return 'fill';
  return a === b ? 'same' : 'differ';
}
const validSheetValue = (f: Field, v: string | null) =>
  !!v &&
  (f !== 'email' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) &&
  (f !== 'noHp' || v.length >= 8) &&
  (f !== 'tanggalLahir' || /^\d{4}-\d{2}-\d{2}$/.test(v)) &&
  (f !== 'jenisKelamin' || v === 'L' || v === 'P');
const fieldText = (f: Field, v: string | null) =>
  f === 'jenisKelamin' && v ? (v === 'L' ? 'Laki-laki' : v === 'P' ? 'Perempuan' : v) : v;

type EditableKey = 'nama' | 'noHp' | 'email' | 'tanggalLahir' | 'jenisKelamin';

interface RowChoice {
  jemaatId: string | null; // null = skip baris (kecuali create)
  fields: Field[]; // field yang diambil dari sheet
  /** Tambahkan sebagai jemaat baru (baris tidak ada di production). */
  create: boolean;
  /** Orang tua / wali: '' = lewati, 'create' = jemaat baru, selain itu jemaatId. */
  family: Partial<Record<Peran, string>>;
}

/** Default pilihan orang tua/wali. */
function defaultFamilyChoice(p: FamilyPlan | null | undefined): string {
  if (!p) return '';
  if (p.match.status === 'MATCHED') return p.match.jemaatId ?? '';
  if (p.match.status === 'NAME_ONLY') {
    const same = p.match.candidates.filter((c) => c.cabangSama);
    return same.length === 1 ? same[0]!.id : ''; // ragu → admin pilih
  }
  if (p.match.status === 'NOT_FOUND') return 'create';
  return ''; // CONFLICT
}
const familyNeedsReview = (r: Row, c: RowChoice | undefined) =>
  PERAN.some((g) => {
    const p = r.family?.[g];
    return !!p && (p.match.status === 'CONFLICT' || p.match.status === 'NAME_ONLY') && !c?.family[g];
  });

/** Data jemaat baru dari baris sheet — hanya nilai yang valid. */
function createPayload(r: Row) {
  const out: Record<string, string> = { namaLengkap: r.nama.trim() };
  for (const f of FIELDS) if (validSheetValue(f, r[f])) out[f] = r[f]!;
  // No HP / email yang sama dengan orang tua/wali dianggap milik orang tua.
  for (const g of PERAN) {
    const p = r.family?.[g];
    if (p?.noHp && p.noHp === out.noHp) delete out.noHp;
    if (p?.email && p.email === out.email) delete out.email;
  }
  return out;
}
type FamilyLinkPayload = { peran: Peran; jemaatId?: string; create?: { namaLengkap: string; noHp?: string; email?: string } };
function familyPayload(r: Row, c: RowChoice): FamilyLinkPayload[] {
  return PERAN.flatMap((g): FamilyLinkPayload[] => {
    const p = r.family?.[g];
    const v = c.family[g];
    if (!p || !v) return [];
    if (v !== 'create') return [{ peran: g, jemaatId: v }];
    const create: { namaLengkap: string; noHp?: string; email?: string } = { namaLengkap: p.nama.trim() };
    if (p.noHp && p.noHp.length >= 8) create.noHp = p.noHp;
    if (p.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) create.email = p.email;
    return create.namaLengkap.length >= 2 ? [{ peran: g, create }] : [];
  });
}
const canCreate = (r: Row) => r.match.status !== 'MATCHED' && r.nama.trim().length >= 2;
const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

const STATUS_STYLE: Record<MatchStatus, string> = {
  MATCHED: 'bg-green-100 text-green-700',
  CONFLICT: 'bg-red-100 text-red-700',
  NAME_ONLY: 'bg-amber-100 text-amber-700',
  NOT_FOUND: 'bg-neutral-200 text-neutral-600',
};

export default function JemaatConsolidationPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<Preview | null>(null);
  const [tab, setTab] = useState<'data' | 'homecell' | 'ministry' | 'journey' | 'apply'>('data');
  const [filter, setFilter] = useState<'all' | 'review' | 'changes'>('review');
  const [q, setQ] = useState('');
  const [choices, setChoices] = useState<Record<number, RowChoice>>({});
  const [areaPic, setAreaPic] = useState<Record<string, string | null>>({});
  const [hcPic, setHcPic] = useState<Record<string, string | null>>({});
  const [ministry, setMinistry] = useState<Record<string, string>>({}); // 'skip' | 'create:<nama>' | pelayananId
  const [peranPick, setPeranPick] = useState<Record<string, string>>({}); // `${target}|${peran}` → 'default' | 'id:<roleId>' | 'new:<level>:<nama>'
  const [peranScope, setPeranScope] = useState<'first' | 'all'>('first');
  const [updatePeran, setUpdatePeran] = useState(true);
  const [penugasanPick, setPenugasanPick] = useState<Record<string, string>>({}); // penugasan → ministry sheet | 'skip'
  const [journey, setJourney] = useState<Record<string, string>>({}); // sheet value → stepId | 'skip'
  const [journeySub, setJourneySub] = useState<Record<string, string>>({}); // stepId → subRoleId
  const [result, setResult] = useState<ApplyResult | null>(null);
  /** Baris yang dipisah dari jemaat yang sama (No HP/email dipakai baris lain) → boleh dibuat baru. */
  const [split, setSplit] = useState<Set<number>>(new Set());

  const candById = useMemo(() => {
    const m = new Map<string, Candidate>();
    data?.rows.forEach((r) => r.match.candidates.forEach((c) => m.set(c.id, c)));
    return m;
  }, [data]);

  const hcKey = (area: string | null, nama: string) => `${area ?? ''}|${nama}`;

  function initDecisions(p: Preview) {
    setSplit(new Set());
    const ch: Record<number, RowChoice> = {};
    for (const r of p.rows) {
      const target = r.match.status === 'MATCHED' ? r.match.candidates[0] : undefined;
      ch[r.rowNo] = {
        create: false,
        family: Object.fromEntries(PERAN.map((g) => [g, defaultFamilyChoice(r.family?.[g])])),
        jemaatId: target?.id ?? null,
        // Default: isi field yang kosong di production; yang beda tetap production.
        fields: target ? FIELDS.filter((f) => diff(f, r[f], target[f]) === 'fill' && validSheetValue(f, r[f])) : [],
      };
    }
    setChoices(ch);
    const pick = (l: LeaderPlan) =>
      l.existingPicJemaatId ?? l.leaderCandidates.find((c) => c.cabangSama)?.id ?? l.leaderCandidates[0]?.id ?? autoSimilar(l);
    setAreaPic(Object.fromEntries(p.areas.map((a) => [a.nama, pick(a)])));
    setHcPic(Object.fromEntries(p.homecells.map((h) => [hcKey(h.areaNama, h.nama), pick(h)])));
    setMinistry(
      Object.fromEntries(
        p.ministries.map((m) => [m.sheetNama, m.suggestedPelayananId ?? `create:${titleCase(m.sheetNama)}`]),
      ),
    );
    setPeranPick({});
    setPeranScope('first');
    setUpdatePeran(true);
    setPenugasanPick(Object.fromEntries((p.penugasanList ?? []).map((x) => [x.sheetNama, x.suggestedMinistry ?? 'skip'])));
    setJourney(Object.fromEntries((p.journeys ?? []).map((j) => [j.sheetNama, j.suggestedStepId ?? 'skip'])));
    setJourneySub(
      Object.fromEntries(
        (p.journeySteps ?? []).filter((st) => !st.subRoleId && st.subRoleOptions[0]).map((st) => [st.id, st.subRoleOptions[0]!.id]),
      ),
    );
  }

  const previewMut = useMutation({
    mutationFn: async ({ f, sheet }: { f: File; sheet?: string }) => {
      const fd = new FormData();
      fd.append('file', f);
      const res = await apiClient.post<{ data: Preview }>('/admin/jemaat-consolidation/preview', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        params: sheet ? { sheet } : undefined,
        timeout: 120_000,
      });
      return res.data.data;
    },
    onSuccess: (p) => {
      setData(p);
      setResult(null);
      setTab('data');
      if (p.missingColumns.length && !p.structureDetected) toast.error(`Kolom wajib tidak ada: ${p.missingColumns.join(', ')}`);
      else if (p.missingColumns.length) return; // struktur homecell → panel khusus
      else initDecisions(p);
    },
    onError: (err: any) => toast.error(err.response?.data?.error?.message ?? 'Gagal membaca file'),
  });

  const applyMut = useMutation({
    mutationFn: async () => {
      if (!data?.cabang) throw new Error('Cabang tidak diketahui');
      const rows = data.rows
        .filter((r) => choices[r.rowNo]?.jemaatId || choices[r.rowNo]?.create)
        .map((r) => {
          const c = choices[r.rowNo]!;
          if (!c.jemaatId && c.create) {
            return { rowNo: r.rowNo, create: createPayload(r), area: r.area, homecell: r.homecell, ministry: r.ministry, peran: r.peran ?? null, penugasan: r.penugasan ?? null, spiritualJourney: r.spiritualJourney ?? null, family: familyPayload(r, c) };
          }
          const updates: Record<string, string> = {};
          for (const f of c.fields) if (r[f]) updates[f] = r[f]!;
          return { rowNo: r.rowNo, jemaatId: c.jemaatId!, updates, area: r.area, homecell: r.homecell, ministry: r.ministry, peran: r.peran ?? null, penugasan: r.penugasan ?? null, spiritualJourney: r.spiritualJourney ?? null, family: familyPayload(r, c) };
        });
      const ministryMap: Record<string, { pelayananId: string } | { createNama: string } | null> = {};
      for (const [k, v] of Object.entries(ministry)) {
        ministryMap[k] = v === 'skip' ? null : v.startsWith('create:') ? { createNama: v.slice(7).trim() } : { pelayananId: v };
      }
      const res = await apiClient.post<{ data: ApplyResult }>(
        '/admin/jemaat-consolidation/apply',
        {
          cabangId: data.cabang.id,
          rows,
          areas: data.areas.map((a) => ({ nama: a.nama, picJemaatId: areaPic[a.nama] ?? null })),
          homecells: data.homecells
            .filter((h) => h.areaNama)
            .map((h) => ({ nama: h.nama, areaNama: h.areaNama!, picJemaatId: hcPic[hcKey(h.areaNama, h.nama)] ?? null })),
          ministryMap,
          peranMap: peranPairs(data, ministry, peranScope).map((pp) => {
            const v = peranPick[pp.key] ?? defaultPeranPick(data, pp);
            const decision = v.startsWith('id:')
              ? { roleId: v.slice(3) }
              : v.startsWith('new:')
                ? { level: Number(v.split(':')[1]) || 0, roleNama: v.split(':').slice(2).join(':').trim() }
                : null;
            return { target: pp.target, peran: pp.peran, decision: decision && 'roleNama' in decision && !decision.roleNama ? null : decision };
          }),
          peranScope,
          updateExistingPeran: updatePeran,
          penugasanMap: Object.fromEntries(Object.entries(penugasanPick).map(([k, v]) => [k, v === 'skip' ? null : v])),
          journeyMap: Object.fromEntries(Object.entries(journey).map(([k, v]) => [k, v === 'skip' ? null : v])),
          journeySubRole: journeySub,
        },
        { timeout: 300_000 },
      );
      return res.data.data;
    },
    onSuccess: (r) => {
      setResult(r);
      const failed = r.results.filter((x) => !x.ok).length;
      if (failed) toast.error(`${failed} baris gagal — lihat laporan`);
      else toast.success('Konsolidasi selesai');
    },
    onError: (err: any) => toast.error(err.response?.data?.error?.message ?? err.message ?? 'Gagal apply'),
  });

  // ---------- Ringkasan ----------
  const stats = useMemo(() => {
    const s = { total: 0, MATCHED: 0, CONFLICT: 0, NAME_ONLY: 0, NOT_FOUND: 0, included: 0, fieldChanges: 0, created: 0, relasi: 0, keluargaBaru: 0 };
    if (!data) return s;
    for (const r of data.rows) {
      s.total++;
      s[r.match.status]++;
      const c = choices[r.rowNo];
      if (c?.jemaatId) {
        s.included++;
        s.fieldChanges += c.fields.length;
      } else if (c?.create) {
        s.included++;
        s.created++;
      }
      if (c && (c.jemaatId || c.create)) {
        for (const g of PERAN) {
          const p = r.family?.[g];
          const v = c.family[g];
          if (!p || !v || p.existingRelasi) continue;
          s.relasi++;
          if (v === 'create' && !p.inSheetRowNo) s.keluargaBaru++;
        }
      }
    }
    return s;
  }, [data, choices]);

  const dupTargets = useMemo(() => {
    const seen = new Map<string, number>();
    Object.values(choices).forEach((c) => c.jemaatId && seen.set(c.jemaatId, (seen.get(c.jemaatId) ?? 0) + 1));
    return new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id));
  }, [choices]);

  const visibleRows = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.rows.filter((r) => {
      if (needle && !`${r.nama} ${r.email ?? ''} ${r.noHp ?? ''}`.toLowerCase().includes(needle)) return false;
      if (filter === 'review') {
        const c = choices[r.rowNo];
        const target = c?.jemaatId ? candById.get(c.jemaatId) : undefined;
        return (
          r.match.status !== 'MATCHED' ||
          (target && !target.cabangSama) ||
          (target && FIELDS.some((f) => diff(f, r[f], target[f]) === 'differ')) ||
          (!!c?.jemaatId && dupTargets.has(c.jemaatId)) ||
          familyNeedsReview(r, c)
        );
      }
      if (filter === 'changes') return (choices[r.rowNo]?.fields.length ?? 0) > 0 || !!choices[r.rowNo]?.create;
      return true;
    });
  }, [data, filter, q, choices, candById, dupTargets]);

  function setRow(rowNo: number, patch: Partial<RowChoice>) {
    setChoices((p) => ({ ...p, [rowNo]: { ...p[rowNo]!, ...patch } }));
  }
  function pickCandidate(r: Row, id: string | null) {
    const t = id ? candById.get(id) : undefined;
    setRow(r.rowNo, {
      jemaatId: id,
      create: false,
      fields: t ? FIELDS.filter((f) => diff(f, r[f], t[f]) === 'fill' && validSheetValue(f, r[f])) : [],
    });
  }
  function setCreate(r: Row, on: boolean) {
    setRow(r.rowNo, on ? { create: true, jemaatId: null, fields: [] } : { create: false });
  }
  /** Centang / batalkan "jemaat baru" untuk semua baris yang tidak ditemukan. */
  const notFoundRows = useMemo(() => data?.rows.filter((r) => r.match.status === 'NOT_FOUND' && canCreate(r)) ?? [], [data]);
  const allNotFoundChecked = notFoundRows.length > 0 && notFoundRows.every((r) => choices[r.rowNo]?.create);
  function setCreateAll(on: boolean) {
    setChoices((p) => {
      const next = { ...p };
      for (const r of notFoundRows) {
        const cur = next[r.rowNo]!;
        if (cur.jemaatId) continue;
        next[r.rowNo] = { ...cur, create: on, fields: [] };
      }
      return next;
    });
  }

  /** Ubah data sheet satu baris (mis. No HP yang terpakai baris lain). */
  function editRow(rowNo: number, patch: Partial<Pick<Row, EditableKey>>) {
    setData((d) => (d ? { ...d, rows: d.rows.map((x) => (x.rowNo === rowNo ? { ...x, ...patch } : x)) } : d));
    // Field yang sebelumnya dipilih tapi kini tidak valid → lepas.
    setChoices((p) => {
      const c = p[rowNo];
      if (!c) return p;
      const fields = c.fields.filter((f) => !(f in patch) || validSheetValue(f, (patch as Record<string, string | null>)[f] ?? null));
      return { ...p, [rowNo]: { ...c, fields } };
    });
  }
  /** Lepas baris dari jemaat yang dipakai bersama → jadikan jemaat baru. */
  function splitRow(rowNo: number) {
    setSplit((p) => new Set(p).add(rowNo));
    setRow(rowNo, { jemaatId: null, create: true, fields: [] });
  }
  /** Baris-baris yang memilih jemaat yang sama dengan baris ini. */
  function rowsSharing(r: Row): Row[] {
    const id = choices[r.rowNo]?.jemaatId;
    if (!id || !data) return [];
    return data.rows.filter((x) => x.rowNo !== r.rowNo && choices[x.rowNo]?.jemaatId === id);
  }

  function toggleField(rowNo: number, f: Field, useSheet: boolean) {
    const c = choices[rowNo]!;
    setRow(rowNo, { fields: useSheet ? [...new Set([...c.fields, f])] : c.fields.filter((x) => x !== f) });
  }

  // ====================================================================
  return (
    <div>
      <Link href="/dashboard/jemaat" className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-900 mb-3">
        <ArrowLeft className="w-3 h-3" /> Kembali ke daftar jemaat
      </Link>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-neutral-900">Konsolidasi Data Jemaat</h1>
        <p className="text-neutral-500 mt-1 text-sm">
          Cocokkan rekap spreadsheet dengan data production, cek perbedaan, lalu terapkan yang dipilih saja. Kolom Role
          diabaikan — semua jemaat yang di-apply dijadikan <b>Jemaat Tetap</b>.
        </p>
      </div>

      {/* Upload */}
      <div className="bg-white border border-neutral-200 rounded-xl p-4 mb-4 flex flex-wrap items-center gap-3">
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setFile(f);
            previewMut.mutate({ f });
          }}
        />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={previewMut.isPending || applyMut.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-sm font-semibold rounded-lg"
        >
          {previewMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {file ? 'Ganti File' : 'Pilih File .xlsx'}
        </button>
        {file && (
          <span className="inline-flex items-center gap-1 text-sm text-neutral-700">
            <FileSpreadsheet className="w-4 h-4 text-green-600" /> {file.name}
          </span>
        )}
        {data && (
          <label className="text-sm text-neutral-600 flex items-center gap-2">
            Sheet
            <select
              value={data.sheet}
              onChange={(e) => file && previewMut.mutate({ f: file, sheet: e.target.value })}
              className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
            >
              {data.sheetNames.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        {data?.cabang && <span className="text-sm text-neutral-600">Cabang: <b>{data.cabang.nama}</b></span>}
      </div>

      {data && file && data.missingColumns.length > 0 && data.structureDetected && (
        <HomecellStructureImport file={file} sheet={data.sheet} />
      )}

      {data && !data.missingColumns.length && !result && (
        <>
          {/* Ringkasan */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 mb-4">
            <Stat label="Baris sheet" value={stats.total} />
            <Stat label="Cocok" value={stats.MATCHED} tone="green" />
            <Stat label="Konflik" value={stats.CONFLICT} tone="red" />
            <Stat label="Nama saja / tidak ada" value={stats.NAME_ONLY + stats.NOT_FOUND} tone="amber" />
            <Stat label="Jemaat baru" value={stats.created} tone="brand" />
            <Stat label="Akan di-apply" value={stats.included} tone="brand" />
          </div>

          {/* Tabs */}
          <PersonaTabs
            className="mb-4"
            value={tab}
            onChange={setTab}
            items={[
              { key: 'data', label: 'Data Pribadi', Icon: Users },
              { key: 'homecell', label: `Homecell (${data.areas.length} area, ${data.homecells.length})`, Icon: Home },
              { key: 'ministry', label: `Ministry (${data.ministries.length})`, Icon: HeartHandshake },
              { key: 'journey', label: `Spiritual Journey (${data.journeys?.length ?? 0})`, Icon: Route },
              { key: 'apply', label: 'Ringkasan & Apply', Icon: CheckCircle2 },
            ]}
          />

          {tab === 'data' && (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-3">
                {(
                  [
                    ['review', 'Perlu dicek'],
                    ['changes', 'Ada perubahan'],
                    ['all', 'Semua'],
                  ] as const
                ).map(([k, l]) => (
                  <button
                    key={k}
                    onClick={() => setFilter(k)}
                    className={`px-3 py-1 text-xs rounded-full border ${
                      filter === k ? 'bg-brand-500 text-white border-brand-500' : 'border-neutral-300 text-neutral-600'
                    }`}
                  >
                    {l}
                  </button>
                ))}
                {notFoundRows.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1 text-xs rounded-full border border-blue-300 bg-blue-50 text-blue-800 cursor-pointer">
                    <input type="checkbox" checked={allNotFoundChecked} onChange={(e) => setCreateAll(e.target.checked)} />
                    Tambahkan semua yang tidak ditemukan sebagai jemaat baru ({notFoundRows.length})
                  </label>
                )}
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Cari nama / email / HP"
                  className="ml-auto border border-neutral-300 rounded-lg px-3 py-1.5 text-sm w-full sm:w-64"
                />
              </div>
              <p className="text-xs text-neutral-500 mb-3">
                Default: field yang <span className="text-blue-700 font-medium">kosong di production</span> diisi dari sheet;
                field yang <span className="text-amber-700 font-medium">berbeda</span> tetap production — centang untuk
                menimpa. Baris yang tidak cocok otomatis di-skip sampai kandidat dipilih — atau centang{' '}
                <span className="text-blue-700 font-medium">Tambahkan sebagai jemaat baru</span>. Kolom Nama/Email/No HP{' '}
                <b>Ayah, Ibu, Wali</b> dicocokkan ke jemaat yang ada (atau dibuat baru) lalu dihubungkan di Keluarga.
              </p>
              <div className="space-y-3">
                {visibleRows.length === 0 && <div className="text-sm text-neutral-500 p-4 sm:p-6 text-center">Tidak ada baris.</div>}
                {visibleRows.map((r) => (
                  <RowCard
                    key={r.rowNo}
                    row={r}
                    choice={choices[r.rowNo]!}
                    target={choices[r.rowNo]?.jemaatId ? candById.get(choices[r.rowNo]!.jemaatId!) : undefined}
                    duplicate={!!choices[r.rowNo]?.jemaatId && dupTargets.has(choices[r.rowNo]!.jemaatId!)}
                    sharing={rowsSharing(r)}
                    allowCreate={canCreate(r) || split.has(r.rowNo)}
                    onEditRow={editRow}
                    onSplit={splitRow}
                    onSkipRow={(rowNo) => setRow(rowNo, { jemaatId: null, create: false, fields: [] })}
                    onPick={(id) => pickCandidate(r, id)}
                    onCreate={(on) => setCreate(r, on)}
                    onToggle={(f, v) => toggleField(r.rowNo, f, v)}
                    onFamily={(g, v) => setRow(r.rowNo, { family: { ...choices[r.rowNo]!.family, [g]: v } })}
                  />
                ))}
              </div>
            </>
          )}

          {tab === 'homecell' && (
            <div className="space-y-4">
              <p className="text-xs text-neutral-500">
                Area & homecell yang belum ada akan dibuat di cabang {data.cabang?.nama}. PIC dipilih dari jemaat
                ber-nama sama dengan Zone/Home Leader di sheet; bila tidak ada yang sama persis, pilihan PIC menampilkan
                jemaat dengan nama mirip (sapaan seperti Ko/Ci/Pak/Bu/Ps diabaikan). PIC otomatis ditambahkan ke pelayanan
                Penggembalaan.
              </p>
              <LeaderTable
                title="Zona"
                items={data.areas.map((a) => ({ key: a.nama, label: a.nama, sub: null, plan: a }))}
                value={areaPic}
                onChange={(k, v) => setAreaPic((p) => ({ ...p, [k]: v }))}
              />
              <LeaderTable
                title="Homecell"
                items={data.homecells.map((h) => ({ key: hcKey(h.areaNama, h.nama), label: h.nama, sub: h.areaNama, plan: h }))}
                value={hcPic}
                onChange={(k, v) => setHcPic((p) => ({ ...p, [k]: v }))}
              />
            </div>
          )}

          {tab === 'ministry' && (
            <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">Ministry di sheet</th>
                    <th className="px-3 py-2 text-left">Anggota</th>
                    <th className="px-3 py-2 text-left">Pelayanan tujuan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {data.ministries.map((m) => {
                    const v = ministry[m.sheetNama] ?? 'skip';
                    const isCreate = v.startsWith('create:');
                    return (
                      <tr key={m.sheetNama}>
                        <td className="px-3 py-2 font-medium">{m.sheetNama}</td>
                        <td className="px-3 py-2">{m.memberCount}</td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-2">
                            <select
                              value={isCreate ? '__create' : v}
                              onChange={(e) =>
                                setMinistry((p) => ({
                                  ...p,
                                  [m.sheetNama]: e.target.value === '__create' ? `create:${titleCase(m.sheetNama)}` : e.target.value,
                                }))
                              }
                              className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
                            >
                              <option value="skip">— Lewati —</option>
                              <option value="__create">+ Buat pelayanan baru</option>
                              {data.pelayananOptions.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.nama}
                                </option>
                              ))}
                            </select>
                            {isCreate && (
                              <input
                                value={v.slice(7)}
                                onChange={(e) => setMinistry((p) => ({ ...p, [m.sheetNama]: `create:${e.target.value}` }))}
                                className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
                                placeholder="Nama pelayanan baru"
                              />
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-xs text-neutral-500 p-3 border-t border-neutral-100">
                {(data.peranList?.length ?? 0) > 0
                  ? 'Peran anggota mengikuti kolom Role di sheet (atur di bawah); tanpa Role = peran level terendah.'
                  : 'Anggota ditambahkan dengan peran level terendah (sheet tidak punya kolom Role / Peran).'}{' '}
                Pelayanan baru dibuat dengan peran Leader & Anggota.
              </p>
            </div>
          )}

          {tab === 'ministry' && ((data.peranList?.length ?? 0) > 0 || (data.penugasanList?.length ?? 0) > 0) && (
            <MinistryPeranSection
              data={data}
              ministry={ministry}
              peranPick={peranPick}
              setPeranPick={setPeranPick}
              peranScope={peranScope}
              setPeranScope={setPeranScope}
              updatePeran={updatePeran}
              setUpdatePeran={setUpdatePeran}
              penugasanPick={penugasanPick}
              setPenugasanPick={setPenugasanPick}
            />
          )}

          {tab === 'journey' && (
            <JourneyTab
              data={data}
              journey={journey}
              setJourney={setJourney}
              journeySub={journeySub}
              setJourneySub={setJourneySub}
            />
          )}

          {tab === 'apply' && (
            <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3 text-sm">
              <h2 className="font-semibold text-neutral-900">Yang akan dilakukan</h2>
              <ul className="list-disc pl-5 space-y-1 text-neutral-700">
                <li>{stats.included} jemaat diproses ({stats.total - stats.included} baris di-skip).</li>
                {stats.created > 0 && (
                  <li>
                    <b>{stats.created} jemaat baru</b> ditambahkan ke cabang {data.cabang?.nama} (kode jemaat dibuat otomatis).
                  </li>
                )}
                <li>{stats.fieldChanges} field data pribadi diperbarui dari sheet (termasuk tanggal lahir & jenis kelamin).</li>
                {stats.relasi > 0 && (
                  <li>
                    <b>{stats.relasi} relasi keluarga</b> (ayah / ibu / wali) dihubungkan dua arah
                    {stats.keluargaBaru > 0 ? `, ±${stats.keluargaBaru} orang tua/wali dibuat sebagai jemaat baru` : ''}. Relasi
                    yang sudah ada tidak diubah; tidak ada notifikasi ke jemaat.
                  </li>
                )}
                <li>Role jemaat dipastikan Jemaat → Jemaat Tetap (role lain tidak diubah).</li>
                <li>
                  Area baru: {data.areas.filter((a) => !a.existingId).length}, homecell baru:{' '}
                  {data.homecells.filter((h) => !h.existingId).length}; anggota homecell ditambahkan sesuai sheet.
                </li>
                <li>
                  Ministry: {Object.values(ministry).filter((v) => v.startsWith('create:')).length} pelayanan baru,{' '}
                  {Object.values(ministry).filter((v) => v === 'skip').length} dilewati.
                  {(data.peranList?.length ?? 0) > 0 && (
                    <>
                      {' '}
                      Peran dari kolom Role diberikan untuk {peranScope === 'all' ? 'semua pelayanan' : 'pelayanan pertama'} tiap
                      jemaat
                      {updatePeran ? '; anggota yang sudah ada ikut diubah perannya' : '; anggota yang sudah ada tidak diubah'}.
                    </>
                  )}
                  {Object.values(penugasanPick).some((v) => v !== 'skip') && ' Penugasan dicatat di catatan anggota pelayanan.'}
                </li>
                {(data.journeys?.length ?? 0) > 0 && (
                  <li>
                    Spiritual Journey: {Object.values(journey).filter((v) => v !== 'skip').length} nilai dipetakan ke tahap,{' '}
                    {Object.values(journey).filter((v) => v === 'skip').length} dilewati. Jemaat diberi role tahap tersebut dan
                    semua tahap sebelumnya (yang belum dimiliki).
                  </li>
                )}
              </ul>
              {dupTargets.size > 0 && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 text-amber-800">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  {dupTargets.size} jemaat dipilih oleh lebih dari satu baris sheet. Cek di tab Data Pribadi (ditandai
                  “dipakai baris lain”).
                </div>
              )}
              <button
                onClick={() => {
                  if (
                  confirm(
                    `Terapkan konsolidasi untuk ${stats.included} jemaat ke production?${
                      stats.created ? `\n${stats.created} di antaranya jemaat baru.` : ''
                    }`,
                  )
                )
                  applyMut.mutate();
                }}
                disabled={applyMut.isPending || stats.included === 0}
                className="inline-flex items-center gap-2 px-3 sm:px-5 py-2.5 bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white font-semibold rounded-lg"
              >
                {applyMut.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {applyMut.isPending ? 'Menerapkan…' : 'Apply ke Database'}
              </button>
            </div>
          )}
        </>
      )}

      {result && data && (
        <div className="bg-white border border-neutral-200 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between mb-3 gap-2">
            <h2 className="font-semibold text-neutral-900">Hasil Konsolidasi</h2>
            <button
              onClick={() => file && previewMut.mutate({ f: file, sheet: data.sheet })}
              className="inline-flex items-center gap-1 text-sm text-brand-600"
            >
              <RotateCcw className="w-4 h-4" /> Preview ulang
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">
            {Object.entries(result.summary).map(([k, v]) => (
              <Stat key={k} label={k} value={v} />
            ))}
          </div>
          {result.results.some((x) => !x.ok) && (
            <>
              <h3 className="text-sm font-semibold text-red-700 mb-2">Baris gagal</h3>
              <ul className="text-sm space-y-1 mb-4">
                {result.results
                  .filter((x) => !x.ok)
                  .map((x) => (
                    <li key={x.rowNo}>
                      Baris {x.rowNo} ({data.rows.find((r) => r.rowNo === x.rowNo)?.nama}): {x.error}
                    </li>
                  ))}
              </ul>
            </>
          )}
          <p className="text-sm text-neutral-600">
            {result.results.filter((x) => x.ok).length} baris berhasil,{' '}
            {result.results.filter((x) => x.ok && x.changes.length).length} ada perubahan
            {result.results.some((x) => x.ok && x.created)
              ? `, ${result.results.filter((x) => x.ok && x.created).length} jemaat baru dibuat`
              : ''}
            .
          </p>
        </div>
      )}
    </div>
  );
}

// ====================================================================

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'green' | 'red' | 'amber' | 'brand' }) {
  const c =
    tone === 'green' ? 'text-green-700' : tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : tone === 'brand' ? 'text-brand-600' : 'text-neutral-900';
  return (
    <div className="bg-white border border-neutral-200 rounded-xl px-3 py-2">
      <div className={`text-xl font-bold ${c}`}>{value}</div>
      <div className="text-xs text-neutral-500">{label}</div>
    </div>
  );
}

function candLabel(c: Candidate) {
  // Kandidat leader (tab Homecell) tidak punya `via` — jangan asumsikan ada.
  const via = c.via ?? [];
  return `${c.namaLengkap}${c.kode ? ` · ${c.kode}` : ''} · ${c.cabang}${via.length ? ` (via ${via.join(', ')})` : ''}`;
}

function RowCard({
  row,
  choice,
  target,
  duplicate,
  sharing,
  allowCreate,
  onEditRow,
  onSplit,
  onSkipRow,
  onPick,
  onCreate,
  onToggle,
  onFamily,
}: {
  row: Row;
  choice: RowChoice;
  target: Candidate | undefined;
  duplicate: boolean;
  sharing: Row[];
  allowCreate: boolean;
  onEditRow: (rowNo: number, patch: Partial<Pick<Row, EditableKey>>) => void;
  onSplit: (rowNo: number) => void;
  onSkipRow: (rowNo: number) => void;
  onPick: (id: string | null) => void;
  onCreate: (on: boolean) => void;
  onToggle: (f: Field, useSheet: boolean) => void;
  onFamily: (g: Peran, v: string) => void;
}) {
  const creating = !choice.jemaatId && choice.create;
  const skipped = !choice.jemaatId && !creating;
  return (
    <div
      className={`bg-white border rounded-xl p-3 ${
        creating ? 'border-blue-300 bg-blue-50/30' : skipped ? 'border-neutral-200 opacity-75' : 'border-neutral-300'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-xs text-neutral-400">#{row.rowNo}</span>
        <span className="font-semibold text-neutral-900">{row.nama}</span>
        <span className={`text-[11px] px-2 py-0.5 rounded-full ${STATUS_STYLE[row.match.status]}`}>{row.match.status}</span>
        {target && !target.cabangSama && (
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">cabang: {target.cabang}</span>
        )}
        {duplicate && <span className="text-[11px] px-2 py-0.5 rounded-full bg-red-100 text-red-700">dipakai baris lain</span>}
        {creating && (
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 inline-flex items-center gap-1">
            <UserPlus className="w-3 h-3" /> jemaat baru
          </span>
        )}
        <span className="text-xs text-neutral-500 ml-auto">
          {[row.area, row.homecell, row.ministry, row.spiritualJourney ? `SJ: ${row.spiritualJourney}` : null].filter(Boolean).join(' · ')}
        </span>
      </div>

      <select
        value={choice.jemaatId ?? ''}
        onChange={(e) => onPick(e.target.value || null)}
        className="w-full sm:w-auto max-w-full border border-neutral-300 rounded-lg px-2 py-1 text-sm mb-2"
      >
        <option value="">{creating ? '— Bukan jemaat yang ada —' : '— Skip baris ini —'}</option>
        {row.match.candidates.map((c) => (
          <option key={c.id} value={c.id}>
            {candLabel(c)}
          </option>
        ))}
      </select>
      {duplicate && target && sharing.length > 0 && (
        <DuplicatePanel
          target={target}
          rows={[row, ...sharing]}
          currentRowNo={row.rowNo}
          onEditRow={onEditRow}
          onSplit={onSplit}
          onSkipRow={onSkipRow}
        />
      )}
      {!choice.jemaatId && allowCreate && (
        <label className="flex items-center gap-2 text-sm text-neutral-800 cursor-pointer mb-1">
          <input type="checkbox" checked={choice.create} onChange={(e) => onCreate(e.target.checked)} />
          <span>
            <b>Tambahkan sebagai jemaat baru</b>
            <span className="text-xs text-neutral-500">
              {row.match.status === 'NOT_FOUND'
                ? ' — tidak ditemukan di production'
                : ' — pastikan bukan salah satu kandidat di atas'}
            </span>
          </span>
        </label>
      )}
      {creating && (
        <div className="overflow-x-auto mt-1">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="text-neutral-500">
              <tr>
                <th className="text-left font-medium py-1 pr-2 w-28">Field</th>
                <th className="text-left font-medium py-1">Akan disimpan</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-neutral-100">
                <td className="py-1 pr-2 text-neutral-600">Nama</td>
                <td className="py-1 text-blue-700">{row.nama}</td>
              </tr>
              {FIELDS.map((f) =>
                row[f] ? (
                  <tr key={f} className="border-t border-neutral-100 align-top">
                    <td className="py-1 pr-2 text-neutral-600">{FIELD_LABEL[f]}</td>
                    <td className="py-1 break-words">
                      {validSheetValue(f, row[f]) ? (
                        <span className="text-blue-700">{fieldText(f, row[f])}</span>
                      ) : (
                        <span className="text-red-600">{row[f]} — tidak valid, dikosongkan</span>
                      )}
                    </td>
                  </tr>
                ) : null,
              )}
              {[row.area, row.homecell, row.ministry].some(Boolean) && (
                <tr className="border-t border-neutral-100">
                  <td className="py-1 pr-2 text-neutral-600">Homecell / Ministry</td>
                  <td className="py-1 text-neutral-700">{[row.area, row.homecell, row.ministry].filter(Boolean).join(' · ')}</td>
                </tr>
              )}
            </tbody>
          </table>
          {!row.noHp && !row.email && (
            <p className="text-[11px] text-amber-700 mt-1">
              Tanpa No HP / email — jemaat ini belum bisa login app sampai datanya dilengkapi.
            </p>
          )}
        </div>
      )}

      {target && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="text-neutral-500">
              <tr>
                <th className="text-left font-medium py-1 pr-2 w-28">Field</th>
                <th className="text-left font-medium py-1 pr-2">Production</th>
                <th className="text-left font-medium py-1 pr-2">Sheet</th>
                <th className="text-left font-medium py-1 w-24">Pakai sheet</th>
              </tr>
            </thead>
            <tbody>
              {FIELDS.map((f) => {
                const st = diff(f, row[f], target[f]);
                if (st === 'none') return null;
                const color = st === 'same' ? 'text-neutral-400' : st === 'fill' ? 'text-blue-700' : 'text-amber-700';
                const ok = validSheetValue(f, row[f]);
                return (
                  <tr key={f} className="border-t border-neutral-100 align-top">
                    <td className="py-1 pr-2 text-neutral-600">{FIELD_LABEL[f]}</td>
                    <td className="py-1 pr-2 text-neutral-800 break-words">{fieldText(f, target[f]) ?? <i className="text-neutral-400">kosong</i>}</td>
                    <td className={`py-1 pr-2 break-words ${color}`}>{fieldText(f, row[f])}</td>
                    <td className="py-1">
                      {st === 'same' ? (
                        <span className="text-neutral-400">sama</span>
                      ) : ok ? (
                        <input
                          type="checkbox"
                          checked={choice.fields.includes(f)}
                          onChange={(e) => onToggle(f, e.target.checked)}
                        />
                      ) : (
                        <span className="text-red-600">tidak valid</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!skipped && PERAN.some((g) => row.family?.[g]) && (
        <FamilySection row={row} choice={choice} onFamily={onFamily} />
      )}
    </div>
  );
}

/**
 * Beberapa baris sheet menunjuk jemaat yang sama (biasanya karena No HP / email
 * sama — mis. anak memakai nomor orang tua). Tampilkan semuanya berdampingan
 * dan izinkan mengedit / memisahkan salah satunya.
 */
function DuplicatePanel({
  target,
  rows,
  currentRowNo,
  onEditRow,
  onSplit,
  onSkipRow,
}: {
  target: Candidate;
  rows: Row[];
  currentRowNo: number;
  onEditRow: (rowNo: number, patch: Partial<Pick<Row, EditableKey>>) => void;
  onSplit: (rowNo: number) => void;
  onSkipRow: (rowNo: number) => void;
}) {
  const [editing, setEditing] = useState<number | null>(null);
  const same = (a: string | null, b: string | null, f: Field) => !!a && !!b && norm(f, a) === norm(f, b);
  const cols: { k: EditableKey; label: string }[] = [
    { k: 'nama', label: 'Nama' },
    { k: 'noHp', label: 'No HP' },
    { k: 'email', label: 'Email' },
    { k: 'tanggalLahir', label: 'Tgl lahir' },
    { k: 'jenisKelamin', label: 'L/P' },
  ];
  return (
    <div className="mb-2 rounded-lg border border-red-200 bg-red-50/50 p-2.5">
      <div className="flex items-start gap-1.5 text-xs text-red-800 mb-2">
        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <span>
          {rows.length} baris menunjuk jemaat yang sama: <b>{target.namaLengkap}</b>
          {target.kode ? ` · ${target.kode}` : ''} ({[target.noHp, target.email].filter(Boolean).join(' · ') || 'tanpa kontak'}). Kalau
          ini orang yang berbeda (mis. anak memakai No HP orang tua), edit data barisnya lalu <b>Jadikan jemaat baru</b>, atau skip.
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-xs bg-white rounded border border-red-100">
          <thead className="text-neutral-500">
            <tr>
              <th className="text-left font-medium px-2 py-1 w-10">Baris</th>
              {cols.map((c) => (
                <th key={c.k} className="text-left font-medium px-2 py-1">
                  {c.label}
                </th>
              ))}
              <th className="text-right font-medium px-2 py-1">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) =>
              editing === r.rowNo ? (
                <DupEditRow key={r.rowNo} row={r} cols={cols} onCancel={() => setEditing(null)} onSave={(patch) => { onEditRow(r.rowNo, patch); setEditing(null); }} />
              ) : (
                <tr key={r.rowNo} className={`border-t border-neutral-100 align-top ${r.rowNo === currentRowNo ? 'bg-amber-50/60' : ''}`}>
                  <td className="px-2 py-1 text-neutral-400">#{r.rowNo}</td>
                  {cols.map((c) => {
                    const v = r[c.k];
                    const hit =
                      (c.k === 'noHp' && same(v, target.noHp, 'noHp')) || (c.k === 'email' && same(v, target.email, 'email'));
                    return (
                      <td key={c.k} className={`px-2 py-1 break-words ${hit ? 'text-red-700 font-semibold' : 'text-neutral-800'}`}>
                        {c.k === 'jenisKelamin' ? fieldText('jenisKelamin', v) ?? '—' : v || <i className="text-neutral-300">kosong</i>}
                      </td>
                    );
                  })}
                  <td className="px-2 py-1 text-right whitespace-nowrap">
                    <button onClick={() => setEditing(r.rowNo)} className="text-brand-700 hover:underline mr-2">
                      Edit
                    </button>
                    <button onClick={() => onSplit(r.rowNo)} className="text-blue-700 hover:underline mr-2" title="Lepas dari jemaat ini dan buat jemaat baru dari baris ini">
                      Jadikan jemaat baru
                    </button>
                    <button onClick={() => onSkipRow(r.rowNo)} className="text-neutral-500 hover:underline">
                      Skip
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-neutral-500 mt-1.5">
        No HP / email yang sudah dipakai jemaat lain tidak disimpan ke jemaat baru (kolom unik) — kosongkan atau ganti di Edit.
      </p>
    </div>
  );
}

function DupEditRow({
  row,
  cols,
  onSave,
  onCancel,
}: {
  row: Row;
  cols: { k: EditableKey; label: string }[];
  onSave: (patch: Partial<Pick<Row, EditableKey>>) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState<Record<EditableKey, string>>({
    nama: row.nama ?? '',
    noHp: row.noHp ?? '',
    email: row.email ?? '',
    tanggalLahir: row.tanggalLahir ?? '',
    jenisKelamin: row.jenisKelamin ?? '',
  });
  const inp = 'w-full border border-neutral-300 rounded px-1.5 py-0.5 text-xs';
  return (
    <tr className="border-t border-neutral-100 bg-brand-50/40 align-top">
      <td className="px-2 py-1 text-neutral-400">#{row.rowNo}</td>
      {cols.map((c) => (
        <td key={c.k} className="px-1 py-1">
          {c.k === 'jenisKelamin' ? (
            <select value={v.jenisKelamin} onChange={(e) => setV({ ...v, jenisKelamin: e.target.value })} className={inp}>
              <option value="">—</option>
              <option value="L">L</option>
              <option value="P">P</option>
            </select>
          ) : (
            <input
              type={c.k === 'tanggalLahir' ? 'date' : 'text'}
              value={v[c.k]}
              onChange={(e) => setV({ ...v, [c.k]: e.target.value })}
              className={inp}
              placeholder={c.k === 'noHp' ? 'kosongkan bila tidak punya' : ''}
            />
          )}
        </td>
      ))}
      <td className="px-2 py-1 text-right whitespace-nowrap">
        <button
          onClick={() =>
            onSave({
              nama: v.nama.trim() || row.nama,
              noHp: v.noHp.trim() || null,
              email: v.email.trim() || null,
              tanggalLahir: v.tanggalLahir || null,
              jenisKelamin: v.jenisKelamin || null,
            })
          }
          className="text-green-700 font-semibold hover:underline mr-2"
        >
          Simpan
        </button>
        <button onClick={onCancel} className="text-neutral-500 hover:underline">
          Batal
        </button>
      </td>
    </tr>
  );
}

function FamilySection({ row, choice, onFamily }: { row: Row; choice: RowChoice; onFamily: (g: Peran, v: string) => void }) {
  return (
    <div className="mt-3 pt-2 border-t border-neutral-100">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700 mb-1.5">
        <Users className="w-3.5 h-3.5" /> Keluarga
      </div>
      <div className="space-y-1.5">
        {PERAN.map((g) => {
          const p = row.family?.[g];
          if (!p) return null;
          const v = choice.family[g] ?? '';
          return (
            <div key={g} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="w-12 text-neutral-500">{PERAN_LABEL[g]}</span>
              <span className="font-medium text-neutral-900">{p.nama}</span>
              <span className="text-neutral-500">{[p.noHp, p.email].filter(Boolean).join(' · ')}</span>
              <span className={`px-1.5 py-0.5 rounded-full ${STATUS_STYLE[p.match.status]}`}>{p.match.status}</span>
              <select
                value={v}
                onChange={(e) => onFamily(g, e.target.value)}
                className="border border-neutral-300 rounded-lg px-2 py-1 text-xs max-w-full"
              >
                <option value="">— Lewati —</option>
                {p.match.candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {candLabel(c)}
                  </option>
                ))}
                <option value="create">
                  {p.inSheetRowNo ? `Pakai jemaat dari baris #${p.inSheetRowNo}` : '+ Buat sebagai jemaat baru'}
                </option>
              </select>
              {p.existingRelasi && v && v !== 'create' && v === p.match.jemaatId && (
                <span className="text-neutral-400">sudah terhubung ({p.existingRelasi})</span>
              )}
              {p.sharesContact && (
                <span className="text-amber-700">No HP/email sama dengan baris ini — dianggap milik {PERAN_LABEL[g].toLowerCase()}</span>
              )}
              {!v && (p.match.status === 'NAME_ONLY' || p.match.status === 'CONFLICT') && (
                <span className="text-amber-700">pilih orangnya</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LeaderTable({
  title,
  items,
  value,
  onChange,
}: {
  title: string;
  items: { key: string; label: string; sub: string | null; plan: LeaderPlan }[];
  value: Record<string, string | null>;
  onChange: (key: string, v: string | null) => void;
}) {
  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-3 py-2 bg-neutral-50 text-sm font-semibold">{title}</div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-xs text-neutral-500 uppercase">
            <tr>
              <th className="px-3 py-2 text-left">Nama</th>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-left">Anggota</th>
              <th className="px-3 py-2 text-left">Leader di sheet</th>
              <th className="px-3 py-2 text-left">PIC</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {items.map(({ key, label, sub, plan }) => (
              <tr key={key}>
                <td className="px-3 py-2">
                  <div className="font-medium">{label}</div>
                  {sub && <div className="text-xs text-neutral-500">{sub}</div>}
                </td>
                <td className="px-3 py-2">
                  {plan.existingId ? (
                    <span className="text-xs text-neutral-600">sudah ada</span>
                  ) : (
                    <span className="text-xs text-blue-700">baru</span>
                  )}
                </td>
                <td className="px-3 py-2">{plan.memberCount}</td>
                <td className="px-3 py-2 text-neutral-700">{plan.leaderNama ?? <i className="text-neutral-400">(Vacant)</i>}</td>
                <td className="px-3 py-2">
                  <select
                    value={value[key] ?? ''}
                    onChange={(e) => onChange(key, e.target.value || null)}
                    className="border border-neutral-300 rounded-lg px-2 py-1 text-sm max-w-xs"
                  >
                    <option value="">— Kosong —</option>
                    {plan.existingPicJemaatId && !plan.leaderCandidates.some((c) => c.id === plan.existingPicJemaatId) && (
                      <option value={plan.existingPicJemaatId}>(PIC saat ini)</option>
                    )}
                    {plan.leaderCandidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {candLabel(c)}
                      </option>
                    ))}
                    {plan.leaderCandidates.length === 0 && (plan.leaderSimilar?.length ?? 0) > 0 && (
                      <optgroup label={`Kemiripan dengan “${plan.leaderNama}”`}>
                        {plan.leaderSimilar!.map((c) => (
                          <option key={c.id} value={c.id}>
                            {Math.round(c.score * 100)}% · {candLabel(c)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  {plan.leaderNama && plan.leaderCandidates.length === 0 && (() => {
                    const sim = plan.leaderSimilar ?? [];
                    const chosen = sim.find((c) => c.id === value[key]);
                    if (chosen)
                      return (
                        <div className="text-xs text-amber-700 mt-1">
                          Dipilih dari kemiripan dengan “{plan.leaderNama}” ({Math.round(chosen.score * 100)}%) — pastikan orangnya benar
                        </div>
                      );
                    return (
                      <div className="text-xs text-amber-700 mt-1">
                        “{plan.leaderNama}” tidak ditemukan persis di database
                        {sim.length ? ` — ${sim.length} nama mirip tersedia di pilihan PIC` : ' dan tidak ada nama yang mirip'}
                      </div>
                    );
                  })()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ====================================================================
//  Tab Spiritual Journey — petakan nilai sheet → tahap
// ====================================================================

function JourneyTab({
  data,
  journey,
  setJourney,
  journeySub,
  setJourneySub,
}: {
  data: Preview;
  journey: Record<string, string>;
  setJourney: Dispatch<SetStateAction<Record<string, string>>>;
  journeySub: Record<string, string>;
  setJourneySub: Dispatch<SetStateAction<Record<string, string>>>;
}) {
  const steps = data.journeySteps ?? [];
  const journeys = data.journeys ?? [];
  if (journeys.length === 0) {
    return (
      <div className="bg-white border border-neutral-200 rounded-xl p-4 sm:p-6 text-sm text-neutral-500">
        Sheet tidak punya kolom <b>Spiritual Journey</b> (atau semua kosong). Tambahkan kolom bernama &quot;Spiritual Journey&quot;
        berisi nama tahap, mis. &quot;Expand&quot;.
      </div>
    );
  }
  const idxOf = (id: string) => steps.findIndex((st) => st.id === id);
  const maxIdx = Math.max(-1, ...Object.values(journey).filter((v) => v !== 'skip').map(idxOf));
  const needSub = steps.slice(0, maxIdx + 1).filter((st) => !st.subRoleId);
  const subNama = (st: JourneyStep) => st.subRoleOptions.find((o) => o.id === journeySub[st.id])?.nama ?? null;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase">
            <tr>
              <th className="px-3 py-2 text-left">Nilai di sheet</th>
              <th className="px-3 py-2 text-left">Jemaat</th>
              <th className="px-3 py-2 text-left">Tahap tujuan</th>
              <th className="px-3 py-2 text-left">Role yang diberikan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {journeys.map((j) => {
              const v = journey[j.sheetNama] ?? 'skip';
              const idx = v === 'skip' ? -1 : idxOf(v);
              return (
                <tr key={j.sheetNama} className="align-top">
                  <td className="px-3 py-2 font-medium">{j.sheetNama}</td>
                  <td className="px-3 py-2">{j.memberCount}</td>
                  <td className="px-3 py-2">
                    <select
                      value={v}
                      onChange={(e) => setJourney((p) => ({ ...p, [j.sheetNama]: e.target.value }))}
                      className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
                    >
                      <option value="skip">— Lewati —</option>
                      {steps.map((st, i) => (
                        <option key={st.id} value={st.id}>
                          {i + 1}. {st.judul}
                        </option>
                      ))}
                    </select>
                    {!j.suggestedStepId && v === 'skip' && (
                      <div className="text-[11px] text-amber-700 mt-1">Tidak cocok otomatis — pilih tahapnya.</div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-neutral-600">
                    {idx < 0 ? (
                      <span className="text-neutral-400">—</span>
                    ) : (
                      <ol className="space-y-0.5">
                        {steps.slice(0, idx + 1).map((st, i) => (
                          <li key={st.id}>
                            <span className="text-neutral-400">{i + 1}.</span> {st.judul}:{' '}
                            <span className="text-neutral-800">{stepRoleLabel(st, subNama(st))}</span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-neutral-500 p-3 border-t border-neutral-100">
          Jemaat diberi role yang disyaratkan tahap tujuan <b>dan semua tahap sebelumnya</b>. Role yang sudah dimiliki tidak
          ditambahkan lagi, role lain tidak diubah.
        </p>
      </div>

      {needSub.length > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-neutral-900 mb-1">Sub role untuk tahap tanpa sub role</h3>
          <p className="text-xs text-neutral-500 mb-3">Tahap berikut hanya mensyaratkan role — pilih sub role yang diberikan.</p>
          <div className="space-y-2">
            {needSub.map((st) => (
              <div key={st.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-48 text-neutral-700">
                  {st.judul} <span className="text-neutral-400">({st.roleNama})</span>
                </span>
                {st.subRoleOptions.length === 0 ? (
                  <span className="text-xs text-red-600">Role ini belum punya sub role — tambahkan di Role Jemaat.</span>
                ) : (
                  <select
                    value={journeySub[st.id] ?? ''}
                    onChange={(e) => setJourneySub((p) => ({ ...p, [st.id]: e.target.value }))}
                    className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
                  >
                    {st.subRoleOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.nama}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Peran pelayanan (kolom Role) & Penugasan ----------

interface PeranPair {
  key: string;
  /** pelayananId, atau "create:<nama pelayanan baru>". */
  target: string;
  targetNama: string;
  isNew: boolean;
  peran: string;
  count: number;
}

/** Pasangan (pelayanan tujuan × peran sheet) sesuai pemetaan ministry saat ini. */
function peranPairs(data: Preview, ministry: Record<string, string>, scope: 'first' | 'all'): PeranPair[] {
  const out = new Map<string, PeranPair>();
  const split = (v: string | null) =>
    [...new Set((v ?? '').split(/[,;\/\n|]+/).map((x) => x.trim().toUpperCase()).filter(Boolean))];
  for (const r of data.rows) {
    if (!r.peran) continue;
    const mapped = split(r.ministry).filter((n) => (ministry[n] ?? 'skip') !== 'skip');
    for (const n of scope === 'all' ? mapped : mapped.slice(0, 1)) {
      const v = ministry[n]!;
      const isNew = v.startsWith('create:');
      const target = isNew ? `create:${v.slice(7).trim()}` : v;
      const targetNama = isNew ? v.slice(7).trim() : (data.pelayananOptions.find((p) => p.id === v)?.nama ?? v);
      const key = `${target.toLowerCase()}|${r.peran}`;
      const ex = out.get(key);
      if (ex) ex.count += 1;
      else out.set(key, { key, target, targetNama, isNew, peran: r.peran, count: 1 });
    }
  }
  const lvl = (p: string) => data.peranList?.find((x) => x.sheetNama === p)?.suggestedLevel ?? 0;
  return [...out.values()].sort((a, b) => a.targetNama.localeCompare(b.targetNama) || lvl(b.peran) - lvl(a.peran));
}

const NEW_PELAYANAN_ROLES = [
  { nama: 'Leader', level: 10 },
  { nama: 'Anggota', level: 0 },
];

function defaultPeranPick(data: Preview, pp: PeranPair): string {
  const info = data.peranList?.find((x) => x.sheetNama === pp.peran);
  const level = info?.suggestedLevel ?? 0;
  if (pp.isNew) {
    const r = NEW_PELAYANAN_ROLES.find((x) => x.nama === info?.suggested.__new);
    return r ? `new:${r.level}:${r.nama}` : `new:${level}:${pp.peran}`;
  }
  const id = info?.suggested[pp.target];
  return id ? `id:${id}` : `new:${level}:${pp.peran}`;
}

function MinistryPeranSection({
  data,
  ministry,
  peranPick,
  setPeranPick,
  peranScope,
  setPeranScope,
  updatePeran,
  setUpdatePeran,
  penugasanPick,
  setPenugasanPick,
}: {
  data: Preview;
  ministry: Record<string, string>;
  peranPick: Record<string, string>;
  setPeranPick: Dispatch<SetStateAction<Record<string, string>>>;
  peranScope: 'first' | 'all';
  setPeranScope: (v: 'first' | 'all') => void;
  updatePeran: boolean;
  setUpdatePeran: (v: boolean) => void;
  penugasanPick: Record<string, string>;
  setPenugasanPick: Dispatch<SetStateAction<Record<string, string>>>;
}) {
  const pairs = peranPairs(data, ministry, peranScope);
  const ministryNames = data.ministries.filter((m) => (ministry[m.sheetNama] ?? 'skip') !== 'skip').map((m) => m.sheetNama);
  const labelOf = (sheetNama: string) => {
    const v = ministry[sheetNama] ?? 'skip';
    return v.startsWith('create:') ? `${v.slice(7)} (baru)` : (data.pelayananOptions.find((p) => p.id === v)?.nama ?? sheetNama);
  };
  return (
    <div className="space-y-4 mt-4">
      {(data.peranList?.length ?? 0) > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-neutral-100 space-y-3">
            <div>
              <h3 className="font-semibold text-neutral-900">Peran pelayanan</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Kolom Role di sheet dipasangkan ke peran di tiap pelayanan. Peran yang belum ada bisa dibuat langsung —
                makin besar level, makin senior (Leader bawaan = 10, Anggota = 0).
              </p>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-neutral-600">Role berlaku untuk:</span>
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={peranScope === 'first'} onChange={() => setPeranScope('first')} />
                  Pelayanan pertama saja
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={peranScope === 'all'} onChange={() => setPeranScope('all')} />
                  Semua pelayanan jemaat itu
                </label>
              </div>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={updatePeran} onChange={(e) => setUpdatePeran(e.target.checked)} />
                Ubah peran anggota yang sudah ada di pelayanan itu
              </label>
            </div>
            <p className="text-xs text-neutral-500">
              {peranScope === 'first'
                ? 'Contoh “Service Management; Worship” + Head Departement → Head Departement di Service Management, pelayanan berikutnya memakai peran level terendah.'
                : 'Contoh “Service Management; Worship” + Head Departement → Head Departement di Service Management dan Worship.'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 text-left">Pelayanan</th>
                  <th className="px-3 py-2 text-left">Role di sheet</th>
                  <th className="px-3 py-2 text-left">Jemaat</th>
                  <th className="px-3 py-2 text-left">Peran di Portal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {pairs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-4 text-center text-neutral-500">
                      Belum ada pelayanan tujuan — atur pemetaan ministry di atas.
                    </td>
                  </tr>
                )}
                {pairs.map((pp) => {
                  const v = peranPick[pp.key] ?? defaultPeranPick(data, pp);
                  const roles = pp.isNew
                    ? NEW_PELAYANAN_ROLES.map((r) => ({ value: `new:${r.level}:${r.nama}`, label: `${r.nama} (level ${r.level})` }))
                    : (data.pelayananOptions.find((p) => p.id === pp.target)?.roles ?? []).map((r) => ({
                        value: `id:${r.id}`,
                        label: `${r.nama} (level ${r.level})`,
                      }));
                  const isExisting = v === 'default' || roles.some((r) => r.value === v);
                  const [, lvl = '0', ...rest] = v.split(':');
                  const newNama = rest.join(':');
                  return (
                    <tr key={pp.key}>
                      <td className="px-3 py-2 font-medium">
                        {pp.targetNama}
                        {pp.isNew && <span className="ml-1 text-xs text-brand-600">(baru)</span>}
                      </td>
                      <td className="px-3 py-2">{pp.peran}</td>
                      <td className="px-3 py-2">{pp.count}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={isExisting ? v : '__create'}
                            onChange={(e) =>
                              setPeranPick((p) => ({
                                ...p,
                                [pp.key]:
                                  e.target.value === '__create'
                                    ? `new:${data.peranList?.find((x) => x.sheetNama === pp.peran)?.suggestedLevel ?? 0}:${pp.peran}`
                                    : e.target.value,
                              }))
                            }
                            className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
                          >
                            <option value="default">— Peran level terendah —</option>
                            {roles.map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                            <option value="__create">+ Buat peran baru</option>
                          </select>
                          {!isExisting && (
                            <>
                              <input
                                value={newNama}
                                onChange={(e) => setPeranPick((p) => ({ ...p, [pp.key]: `new:${lvl}:${e.target.value}` }))}
                                className="border border-neutral-300 rounded-lg px-2 py-1 text-sm w-44"
                                placeholder="Nama peran baru"
                              />
                              <label className="inline-flex items-center gap-1 text-xs text-neutral-600">
                                Level
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  value={lvl}
                                  onChange={(e) => setPeranPick((p) => ({ ...p, [pp.key]: `new:${e.target.value}:${newNama}` }))}
                                  className="border border-neutral-300 rounded-lg px-2 py-1 text-sm w-16"
                                />
                              </label>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {(data.penugasanList?.length ?? 0) > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-neutral-100">
            <h3 className="font-semibold text-neutral-900">Penugasan</h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Penugasan (mis. EO, Usher, Sound) dicatat di catatan anggota pada pelayanan yang dipilih, contoh
              “Penugasan: EO, Usher”. Bila jemaat tidak ikut pelayanan itu, dicatat di pelayanan pertamanya.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-neutral-50 text-neutral-600 text-xs uppercase">
                <tr>
                  <th className="px-3 py-2 text-left">Penugasan di sheet</th>
                  <th className="px-3 py-2 text-left">Jemaat</th>
                  <th className="px-3 py-2 text-left">Dicatat di pelayanan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {data.penugasanList!.map((x) => (
                  <tr key={x.sheetNama}>
                    <td className="px-3 py-2 font-medium">{x.sheetNama}</td>
                    <td className="px-3 py-2">{x.memberCount}</td>
                    <td className="px-3 py-2">
                      <select
                        value={penugasanPick[x.sheetNama] ?? 'skip'}
                        onChange={(e) => setPenugasanPick((p) => ({ ...p, [x.sheetNama]: e.target.value }))}
                        className="border border-neutral-300 rounded-lg px-2 py-1 text-sm"
                      >
                        <option value="skip">— Lewati —</option>
                        {ministryNames.map((n) => (
                          <option key={n} value={n}>
                            {labelOf(n)}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
