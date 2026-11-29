'use client';

/**
 * Laporan Ibadah — kehadiran jemaat & tamu, tren mingguan, cara check-in,
 * per pertemuan, dan daftar tamu (untuk tindak lanjut). API: /admin/report/ibadah
 */
import { ReviewReportCard, type ReviewItem, type ReviewSummary } from '@/components/reviews/review-panel';

type ReviewReport = { overall: ReviewSummary; perItem: (ReviewSummary & { key: string; label: string })[]; comments: ReviewItem[] };
import { useState } from 'react';
import { usePersistentState } from '@/lib/use-persistent-state';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Armchair, Baby, BarChart3, Loader2, Star, Target, TrendingDown, TrendingUp, UserPlus, Church, UsersRound, LayoutDashboard, CalendarCheck, Repeat2 } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { PersonaTabs, type PersonaTab } from '@/components/ui/persona-tabs';

type IbTab = 'ringkasan' | 'kehadiran' | 'ibadah' | 'retensi' | 'tamu' | 'pelayanan' | 'ckids' | 'ulasan';
import {
  CabangCompare,
  JarangList,
  RetentionCard,
  TamuJourneyCard,
  type CabangRow,
  type Retensi,
  type TahunLalu,
  type TamuPerjalanan,
} from '@/components/report/ibadah-exec';
import {
  ExportButtons,
  Field,
  FilterCard,
  MethodBar,
  MethodInline,
  PeriodFields,
  StatCard,
  fmtTgl,
  periodParams,
  selectCls,
  useCabangOptions,
  type MethodCount,
  type PeriodState,
} from '@/components/report/report-ui';

interface IbadahLabel {
  id: string;
  nama: string;
  jamMulai: string;
  cabang: string | null;
  isKidsIbadah: boolean;
  kapasitasSeat: number | null;
}

const fmtPct = (p: number) => `${p.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;

/**
 * Bar okupansi. Lebar dibatasi 100%; kalau melebihi seat (overflow) bar merah
 * penuh + label "+N di atas seat". Hanya pendataan — check-in tidak dibatasi.
 */
function OccupancyBar({ pct, hadir, seat }: { pct: number | null; hadir?: number; seat: number | null }) {
  if (pct == null || !seat) return <span className="text-xs text-neutral-400">— (seat belum diisi)</span>;
  const over = pct > 100;
  const color = over ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="min-w-[140px]">
      <div className="flex flex-wrap items-center justify-between text-xs mb-1 gap-2">
        <span className={`font-semibold ${over ? 'text-red-600' : 'text-neutral-800'}`}>{fmtPct(pct)}</span>
        {hadir != null ? (
          <span className="text-neutral-500">
            {hadir.toLocaleString('id-ID')} / {seat.toLocaleString('id-ID')}
          </span>
        ) : null}
      </div>
      <div className="h-2 bg-neutral-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      {over && hadir != null ? (
        <div className="text-[10px] text-red-600 mt-0.5">+{(hadir - seat).toLocaleString('id-ID')} di atas seat</div>
      ) : null}
    </div>
  );
}

interface KidsData {
  ibadah: string[];
  kehadiran: number;
  anakHadirUnik: number;
  anakTerdaftar: number;
  jangkauanPct: number;
  pertemuan: number;
  rataRataPerPertemuan: number;
  tamuAnak: number;
  gender: { L: number; P: number; tanpa: number };
  usia: { label: string; count: number }[];
  tanpaUsia: number;
  checkout: { wajib: number; sudahCheckout: number; dijemput: number; belum: number };
  poinDiberikan: number;
  perIbadah: { nama: string; jamMulai: string; kehadiran: number; anakUnik: number; pertemuan: number; rataRata: number; wajibCheckout: boolean }[];
}

/** Bagian khusus ibadah anak (CKids). */
interface TeamData {
  tim: number;
  petugas: number;
  tugas: number;
  pertemuan: number;
  perPertemuan: number | null;
  hadir: number;
  persenHadir: number | null;
  kehadiranPetugas: number;
  jemaatPerPetugas: number | null;
  perPelayanan: {
    pelayananId: string;
    nama: string;
    petugas: number;
    tugas: number;
    pertemuan: number;
    perPertemuan: number | null;
    hadir: number;
    persenHadir: number | null;
    kosong: number;
  }[];
  perIbadah: Record<string, { tugas: number; pertemuan: number; perPertemuan: number | null }>;
  /** Server lama tidak mengirim field di bawah ini. */
  perPertemuanMap?: Record<string, { pelayan: number; hadir: number }>;
  perMinggu?: {
    weeks: string[];
    rows: { ibadahId: string; cells: Record<string, { pelayan: number; hadir: number }>; total: number }[];
    totalPerWeek: Record<string, number>;
  };
}

/** Pelayan (orang berbeda) per ibadah per pekan — label = tanggal hari Minggu. */
function TeamWeekly({ t, labels }: { t: TeamData; labels: Map<string, IbadahLabel> }) {
  const pm = t.perMinggu;
  if (!pm || !pm.weeks.length) return null;
  const wl = (w: string) => new Date(`${w}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  const max = Math.max(1, ...pm.rows.flatMap((r) => Object.values(r.cells).map((c) => c.pelayan)));
  return (
    <div>
      <div className="text-sm font-semibold text-neutral-800 mb-1">Pelayan per ibadah per minggu</div>
      <p className="text-[11px] text-neutral-500 mb-2">
        Jumlah orang berbeda yang melayani · kolom = tanggal hari Minggu (pekan Senin–Minggu) · angka kecil = tercatat hadir.
      </p>
      <div className="overflow-x-auto border border-neutral-100 rounded-lg">
        <table className="text-sm min-w-full">
          <thead className="bg-neutral-50 text-[11px] text-neutral-500 uppercase">
            <tr>
              <th className="text-left px-3 py-2 font-medium sticky left-0 bg-neutral-50 min-w-[180px]">Ibadah</th>
              {pm.weeks.map((w) => (
                <th key={w} className="text-right px-2.5 py-2 font-medium whitespace-nowrap">
                  {wl(w)}
                </th>
              ))}
              <th className="text-right px-3 py-2 font-medium">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {pm.rows.map((r) => {
              const l = labels.get(r.ibadahId);
              return (
                <tr key={r.ibadahId}>
                  <td className="px-3 py-1.5 sticky left-0 bg-white">
                    <span className="font-medium">{l?.nama ?? '—'}</span> <span className="text-xs text-neutral-400">{l?.jamMulai ?? ''}</span>
                  </td>
                  {pm.weeks.map((w) => {
                    const c = r.cells[w];
                    return (
                      <td key={w} className="px-2.5 py-1.5 text-right tabular-nums">
                        {c ? (
                          <span
                            className="inline-flex flex-col items-end rounded-md px-1.5 py-0.5"
                            style={{ background: `rgba(20,184,166,${0.08 + (c.pelayan / max) * 0.3})` }}
                            title={`${c.pelayan} pelayan · ${c.hadir} tercatat hadir`}
                          >
                            <span className="font-semibold text-teal-900">{c.pelayan}</span>
                            <span className="text-[10px] text-teal-700">{c.hadir}</span>
                          </span>
                        ) : (
                          <span className="text-neutral-300">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{r.total.toLocaleString('id-ID')}</td>
                </tr>
              );
            })}
            <tr className="bg-neutral-50 font-semibold">
              <td className="px-3 py-1.5 sticky left-0 bg-neutral-50">Total</td>
              {pm.weeks.map((w) => (
                <td key={w} className="px-2.5 py-1.5 text-right tabular-nums">
                  {(pm.totalPerWeek[w] ?? 0).toLocaleString('id-ID')}
                </td>
              ))}
              <td className="px-3 py-1.5 text-right tabular-nums">{pm.rows.reduce((a, r) => a + r.total, 0).toLocaleString('id-ID')}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TeamSection({ t, totalHadir, labels }: { t: TeamData; totalHadir: number; labels: Map<string, IbadahLabel> }) {
  const maxT = Math.max(1, ...t.perPelayanan.map((p) => p.tugas));
  const nf = (v: number | null) => (v == null ? '—' : v.toLocaleString('id-ID'));
  const kpis: [string, string][] = [
    [nf(t.tim), 'tim pelayanan terlibat'],
    [nf(t.petugas), 'petugas (orang berbeda)'],
    [nf(t.tugas), `tugas · ${nf(t.perPertemuan)} per pertemuan`],
    [t.persenHadir == null ? '—' : `${t.persenHadir}%`, 'tercatat hadir'],
  ];
  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
        <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
          <UsersRound className="w-4 h-4 text-teal-600" /> Tim pelayanan
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Petugas dari penugasan ibadah (pelayanan aktif) · tugas = 1 orang bertugas di 1 pertemuan · tercatat hadir = petugas yang check-in di ibadah hari itu
          (lupa check-in belum tentu tidak datang).
        </p>
      </div>
      <div className="p-3 sm:p-5 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {kpis.map(([v, l]) => (
            <div key={l} className="rounded-xl bg-teal-50 px-3 py-2">
              <div className="text-xl font-bold text-teal-800 tabular-nums">{v}</div>
              <div className="text-[11px] text-neutral-600">{l}</div>
            </div>
          ))}
        </div>
        <p className="text-xs text-neutral-500">
          {t.jemaatPerPetugas != null ? `1 petugas melayani ±${nf(t.jemaatPerPetugas)} jemaat & tamu · ` : ''}total hadir {nf(totalHadir)} termasuk{' '}
          {nf(t.kehadiranPetugas)} kehadiran petugas.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Pelayanan</th>
                <th className="text-right px-3 py-2 font-medium">Petugas</th>
                <th className="text-right px-3 py-2 font-medium">Tugas</th>
                <th className="px-3 py-2 w-[22%]" />
                <th className="text-right px-3 py-2 font-medium">Per pertemuan</th>
                <th className="text-right px-3 py-2 font-medium">Tercatat hadir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {t.perPelayanan.map((p) => (
                <tr key={p.pelayananId}>
                  <td className="px-3 py-2">
                    <Link href={`/dashboard/pelayanan/${p.pelayananId}`} className="font-medium hover:text-brand-600 hover:underline">
                      {p.nama}
                    </Link>
                    {p.kosong ? <span className="ml-1.5 text-[11px] text-red-600">· {p.kosong} pertemuan tanpa petugas</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right">{nf(p.petugas)}</td>
                  <td className="px-3 py-2 text-right font-semibold">{nf(p.tugas)}</td>
                  <td className="px-3 py-2">
                    <div className="h-1.5 rounded-full bg-neutral-100 overflow-hidden">
                      <div className="h-full bg-gradient-to-r from-teal-400 to-teal-600" style={{ width: `${(p.tugas / maxT) * 100}%` }} />
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right">{nf(p.perPertemuan)}</td>
                  <td
                    className={`px-3 py-2 text-right font-semibold ${
                      p.persenHadir == null ? 'text-neutral-400' : p.persenHadir < 75 ? 'text-amber-700' : 'text-teal-700'
                    }`}
                  >
                    {p.persenHadir == null ? '—' : `${p.persenHadir}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TeamWeekly t={t} labels={labels} />
      </div>
    </div>
  );
}

function KidsSection({ k }: { k: KidsData }) {
  const usiaMax = Math.max(1, ...k.usia.map((u) => u.count));
  const pct = (a: number, b: number) => (b ? Math.round((a * 1000) / b) / 10 : 0);
  return (
    <div className="bg-white border border-violet-200 rounded-xl overflow-hidden">
      <div className="px-3 sm:px-5 py-3 bg-violet-50 border-b border-violet-100">
        <h2 className="font-semibold text-violet-900 flex items-center gap-2">
          <Baby className="w-4 h-4" /> Ibadah Anak (CKids)
        </h2>
        <p className="text-xs text-violet-700/80 mt-0.5">
          {k.ibadah.join(', ')} · {k.kehadiran.toLocaleString('id-ID')} kehadiran · {k.pertemuan} pertemuan
        </p>
      </div>
      <div className="p-3 sm:p-5 grid lg:grid-cols-3 gap-5">
        <div className="grid grid-cols-2 gap-2 content-start">
          {[
            { v: k.anakHadirUnik, l: `Anak hadir · ${fmtPct(k.jangkauanPct)}` },
            { v: k.anakTerdaftar, l: 'Anak terdaftar (≤13 th)' },
            { v: k.rataRataPerPertemuan, l: 'Rata-rata / pertemuan' },
            { v: k.poinDiberikan, l: 'Poin kehadiran diberikan' },
            { v: k.tamuAnak, l: 'Anak tamu' },
            { v: k.gender.L, l: `Laki-laki · ${k.gender.P} perempuan` },
          ].map((x) => (
            <div key={x.l} className="bg-violet-50/60 rounded-lg p-2.5">
              <div className="text-lg font-bold text-violet-900 tabular-nums">{x.v.toLocaleString('id-ID')}</div>
              <div className="text-[10px] text-violet-700/80">{x.l}</div>
            </div>
          ))}
        </div>
        <div>
          <div className="text-xs font-semibold text-neutral-500 uppercase mb-2">Kelompok usia</div>
          <div className="space-y-1.5">
            {k.usia.map((u) => (
              <div key={u.label} className="flex items-center gap-2 text-xs">
                <span className="w-28 text-neutral-600 shrink-0">{u.label}</span>
                <div className="flex-1 h-2 bg-neutral-100 rounded-full overflow-hidden">
                  <div className="h-full bg-violet-500 rounded-full" style={{ width: `${(u.count / usiaMax) * 100}%` }} />
                </div>
                <b className="w-8 text-right">{u.count}</b>
              </div>
            ))}
          </div>
          {k.tanpaUsia ? <p className="text-[11px] text-neutral-400 mt-2">{k.tanpaUsia} anak belum ada tanggal lahir.</p> : null}
        </div>
        <div>
          <div className="text-xs font-semibold text-neutral-500 uppercase mb-2">Keamanan (checkout & jemput)</div>
          {k.checkout.wajib ? (
            <div className="space-y-2 text-xs">
              {[
                { l: 'Sudah checkout', v: k.checkout.sudahCheckout, c: 'bg-green-500' },
                { l: 'Dijemput dengan kode', v: k.checkout.dijemput, c: 'bg-emerald-500' },
                { l: 'Belum checkout / dijemput', v: k.checkout.belum, c: k.checkout.belum ? 'bg-red-500' : 'bg-neutral-300' },
              ].map((x) => (
                <div key={x.l}>
                  <div className="flex flex-wrap justify-between mb-0.5 gap-2">
                    <span className="text-neutral-600">{x.l}</span>
                    <b>
                      {x.v} <span className="text-neutral-400 font-normal">· {fmtPct(pct(x.v, k.checkout.wajib))}</span>
                    </b>
                  </div>
                  <div className="h-2 bg-neutral-100 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${x.c}`} style={{ width: `${pct(x.v, k.checkout.wajib)}%` }} />
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-neutral-400">Dari {k.checkout.wajib} kehadiran di ibadah wajib checkout.</p>
            </div>
          ) : (
            <p className="text-xs text-neutral-400">Tidak ada ibadah anak yang wajib checkout.</p>
          )}
          <div className="text-xs font-semibold text-neutral-500 uppercase mt-4 mb-1.5">Per ibadah anak</div>
          {k.perIbadah.map((p) => (
            <div key={p.nama + p.jamMulai} className="flex flex-wrap justify-between text-xs py-0.5 gap-2">
              <span className="truncate">
                {p.nama} <span className="text-neutral-400">{p.jamMulai}</span>
              </span>
              <span className="whitespace-nowrap">
                <b>{p.kehadiran}</b> <span className="text-neutral-400">· {p.anakUnik} anak · rata² {p.rataRata}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface IbadahInsights {
  prev: { from: string; to: string; totalHadir: number; uniqueJemaat: number; uniqueTamu: number; pertemuan: number; rataRata: number };
  growth: { totalHadir: number | null; uniqueJemaat: number | null; uniqueTamu: number | null; rataRata: number | null };
  jangkauan: { jemaatAktif: number; hadirUnik: number; pct: number; belumHadir: number };
  frekuensi: { label: string; count: number }[];
  tamu: { baru: number; berulang: number; total: number };
  perIbadah: {
    ibadah: IbadahLabel;
    terjadwal: number;
    pertemuan: number;
    total: number;
    jemaat: number;
    tamu: number;
    tamuBaru: number;
    puncak: number;
    rataRata: number;
    seat: number | null;
    okupansi: number | null;
    growth: number | null;
  }[];
  tertinggi: { ibadah: string; jam: string; tanggal: string; total: number }[];
  terendah: { ibadah: string; jam: string; tanggal: string; total: number }[];
  pertemuanTanpaKehadiran: number;
}

/** Badge perubahan vs periode sebelumnya. */
function Growth({ g, label = 'vs periode lalu' }: { g: number | null; label?: string }) {
  if (g == null) return <span className="text-[11px] text-neutral-400">— {label}</span>;
  const up = g >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded-full ${
        up ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
      }`}
    >
      {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {fmtPct(Math.abs(g))} {label}
    </span>
  );
}

interface IbadahReport {
  insights: IbadahInsights;
  kids: KidsData | null;
  filters: { cabang: string | null; ibadah: string | null; kategori: string | null; kidsOnly: boolean };
  period: { from: string; to: string; label: string };
  summary: {
    totalHadir: number;
    jemaatHadir: number;
    tamuHadir: number;
    uniqueJemaat: number;
    uniqueTamu: number;
    tamuBaru: number;
    tamuKategori?: { VISITOR: number; NEW_COMER: number; BELUM?: number };
    pertemuan: number;
    pertemuanAdaKehadiran: number;
    rataRata: number;
    methods: MethodCount;
    okupansi: { rataOkupansi: number | null; melebihi: number; pertemuanDenganSeat: number };
  };
  trend: { week: string; jemaat: number; tamu: number }[];
  occurrences: {
    ibadahId: string;
    tanggal: string;
    total: number;
    jemaat: number;
    tamu: number;
    tamuBaru: number;
    methods: MethodCount;
    seat: number | null;
    okupansi: number | null;
    ibadah: IbadahLabel;
  }[];
  occupancy: {
    ibadahId: string;
    seat: number | null;
    pertemuan: number;
    rataHadir: number;
    rataOkupansi: number | null;
    puncakHadir: number;
    puncakOkupansi: number | null;
    melebihi: number;
    ibadah: IbadahLabel;
  }[];
  reviews?: ReviewReport;
  /** Tim pelayanan (penugasan ibadah). Opsional: server lama tidak mengirim. */
  tim?: TeamData | null;
  /** Informasi eksekutif (server baru; opsional). */
  retensi?: Retensi | null;
  tamuPerjalanan?: TamuPerjalanan | null;
  tahunLalu?: TahunLalu | null;
  perCabang?: CabangRow[];
  guests: {
    id: string;
    namaLengkap: string;
    noHp: string | null;
    kunjungan: number;
    kunjunganPertama: string | null;
    kunjunganTerakhir: string;
    isBaru: boolean;
    ibadah: string[];
    inviters: string[];
    walkIn: boolean;
    kategori?: 'VISITOR' | 'NEW_COMER';
  }[];
}

const KATEGORI_TAMU: Record<string, { label: string; cls: string }> = {
  NEW_COMER: { label: 'New Comer', cls: 'bg-emerald-100 text-emerald-800' },
  VISITOR: { label: 'Visitor', cls: 'bg-sky-100 text-sky-800' },
};

export default function LaporanIbadahPage() {
  const [cabangId, setCabangId] = usePersistentState('laporan-ibadah:cabangId', '');
  const [ibadahId, setIbadahId] = usePersistentState('laporan-ibadah:ibadahId', '');
  const [kategoriId, setKategoriId] = usePersistentState('laporan-ibadah:kategoriId', '');
  const kategoriQ = useQuery({
    queryKey: ['kategori-ibadah', 'options'],
    queryFn: async () =>
      ((await apiClient.get('/admin/ibadah/kategori', { params: { limit: 200 } })).data as { data: { id: string; nama: string }[] }).data,
    staleTime: 5 * 60_000,
  });
  const [period, setPeriod] = usePersistentState<PeriodState>('laporan-ibadah:period', { periode: 'last_30d', from: '', to: '' });
  const [hideEmpty, setHideEmpty] = usePersistentState('laporan-ibadah:hideEmpty', false);
  const [tab, setTab] = usePersistentState<IbTab>('laporan-ibadah:tab', 'ringkasan');
  const cabangQ = useCabangOptions();
  const ibadahQ = useQuery({
    queryKey: ['ibadah', 'options', cabangId],
    queryFn: async () =>
      (
        (await apiClient.get('/admin/ibadah', { params: { limit: 500 } })).data as {
          data: { id: string; nama: string; isKidsIbadah?: boolean; kategoriIbadahId?: string; cabang?: { id: string } }[];
        }
      ).data,
    staleTime: 5 * 60_000,
  });
  const ibadahOptions = (ibadahQ.data ?? []).filter(
    (i) => (!cabangId || i.cabang?.id === cabangId) && (!kategoriId || i.kategoriIbadahId === kategoriId),
  );

  const params = {
    cabangId: cabangId || undefined,
    kategoriIbadahId: kategoriId || undefined,
    ibadahId: ibadahId || undefined,
    ...periodParams(period),
  };
  const q = useQuery({
    queryKey: ['report', 'ibadah', params],
    queryFn: async () => (await apiClient.get<{ data: IbadahReport }>('/admin/report/ibadah', { params })).data.data,
    placeholderData: (p) => p,
  });
  const d = q.data;
  const occ = (d?.occurrences ?? []).filter((o) => !hideEmpty || o.total > 0);
  const maxWeek = Math.max(1, ...(d?.trend ?? []).map((t) => t.jemaat + t.tamu));
  const hasTim = !!d?.tim && d.tim.tugas > 0;
  const ibTabs: PersonaTab<IbTab>[] = [
    { key: 'ringkasan', label: 'Ringkasan', Icon: LayoutDashboard },
    { key: 'kehadiran', label: 'Kehadiran', Icon: CalendarCheck },
    { key: 'ibadah', label: 'Per Ibadah', Icon: Church },
    { key: 'retensi', label: 'Retensi Jemaat', Icon: Repeat2, badge: d?.retensi?.mulaiJarang ?? null },
    { key: 'tamu', label: 'Tamu', Icon: UserPlus, badge: d?.guests.length ?? null },
    ...(hasTim ? [{ key: 'pelayanan' as const, label: 'Pelayanan', Icon: UsersRound }] : []),
    ...(d?.kids ? [{ key: 'ckids' as const, label: 'CKids', Icon: Baby }] : []),
    { key: 'ulasan', label: 'Ulasan', Icon: Star, badge: d?.reviews?.overall.count ?? null },
  ];
  const curTab: IbTab = ibTabs.some((t) => t.key === tab) ? tab : 'ringkasan';

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-bold text-neutral-900 flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-brand-500" /> Laporan Ibadah
          </h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Kehadiran jemaat & tamu, tren, dan cara check-in.{' '}
            {d ? `${d.period.label ? `${d.period.label} · ` : ''}${fmtTgl(d.period.from)} – ${fmtTgl(d.period.to)}` : ''}
          </p>
        </div>
        <ExportButtons endpoint="/admin/report/ibadah/export" params={params} filename={`laporan-ibadah-${d?.period.from ?? ''}`} />
      </div>

      <FilterCard>
        <Field label="Cabang">
          <select
            value={cabangId}
            onChange={(e) => {
              setCabangId(e.target.value);
              setIbadahId('');
            }}
            className={selectCls}
          >
            <option value="">Semua cabang</option>
            {(cabangQ.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nama}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kategori">
          <select
            value={kategoriId}
            onChange={(e) => {
              setKategoriId(e.target.value);
              setIbadahId('');
            }}
            className={selectCls}
          >
            <option value="">Semua kategori</option>
            {(kategoriQ.data ?? []).map((k) => (
              <option key={k.id} value={k.id}>
                {k.nama}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Ibadah">
          <select value={ibadahId} onChange={(e) => setIbadahId(e.target.value)} className={selectCls}>
            <option value="">Semua ibadah</option>
            {ibadahOptions.map((i) => (
              <option key={i.id} value={i.id}>
                {i.nama}
                {i.isKidsIbadah ? ' · Anak' : ''}
              </option>
            ))}
          </select>
        </Field>
        <PeriodFields value={period} onChange={setPeriod} />
      </FilterCard>

      {q.isLoading || !d ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-neutral-400" />
        </div>
      ) : (
        <>
          <PersonaTabs sticky items={ibTabs} value={curTab} onChange={setTab} />

          {tab === 'ringkasan' ? (
            <div className="space-y-4">
              {/* ===== Ringkasan eksekutif: perubahan vs periode lalu ===== */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: 'Total kehadiran', value: d.summary.totalHadir, prev: d.insights.prev.totalHadir, g: d.insights.growth.totalHadir, ly: d.tahunLalu?.totalHadir, lyg: d.tahunLalu?.growth.totalHadir },
                  { label: 'Jemaat hadir (unik)', value: d.summary.uniqueJemaat, prev: d.insights.prev.uniqueJemaat, g: d.insights.growth.uniqueJemaat, ly: d.tahunLalu?.uniqueJemaat, lyg: d.tahunLalu?.growth.uniqueJemaat },
                  { label: 'Rata-rata / pertemuan', value: d.summary.rataRata, prev: d.insights.prev.rataRata, g: d.insights.growth.rataRata, ly: d.tahunLalu?.rataRata, lyg: d.tahunLalu?.growth.rataRata },
                  { label: 'Tamu (unik)', value: d.summary.uniqueTamu, prev: d.insights.prev.uniqueTamu, g: d.insights.growth.uniqueTamu, ly: d.tahunLalu?.uniqueTamu, lyg: d.tahunLalu?.growth.uniqueTamu },
                ].map((k) => (
                  <div key={k.label} className="bg-gradient-to-br from-brand-50 to-white border border-brand-100 rounded-xl p-4">
                    <div className="text-xs font-semibold text-brand-700 uppercase tracking-wide">{k.label}</div>
                    <div className="text-3xl font-bold text-neutral-900 mt-1 tabular-nums">{k.value.toLocaleString('id-ID')}</div>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <Growth g={k.g} />
                      <span className="text-[11px] text-neutral-400">lalu {k.prev.toLocaleString('id-ID')}</span>
                    </div>
                    {d.tahunLalu?.ada ? (
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        <Growth g={k.lyg ?? null} label="vs tahun lalu" />
                        <span className="text-[11px] text-neutral-400">{(k.ly ?? 0).toLocaleString('id-ID')}</span>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-neutral-500 -mt-2">
                Pembanding: periode sebelumnya dengan panjang sama ({fmtTgl(d.insights.prev.from)} – {fmtTgl(d.insights.prev.to)})
                {d.tahunLalu
                  ? d.tahunLalu.ada
                    ? ` · tahun lalu (${fmtTgl(d.tahunLalu.from)} – ${fmtTgl(d.tahunLalu.to)})`
                    : ` · tahun lalu (${fmtTgl(d.tahunLalu.from)} – ${fmtTgl(d.tahunLalu.to)}) belum ada data`
                  : ''}
                .
              </p>

              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
                <StatCard label="Total kehadiran" value={d.summary.totalHadir} hint={`${d.summary.jemaatHadir} jemaat + ${d.summary.tamuHadir} tamu`} />
                <StatCard label="Jemaat hadir (unik)" value={d.summary.uniqueJemaat} />
                <StatCard
                  label="Tamu (unik)"
                  value={d.summary.uniqueTamu}
                  accent="tamu"
                  hint={d.summary.tamuKategori ? `New Comer ${d.summary.tamuKategori.NEW_COMER} · Visitor ${d.summary.tamuKategori.VISITOR}` : undefined}
                />
                <StatCard label="Tamu baru" value={d.summary.tamuBaru} hint="Pertama kali datang di periode ini" accent="tamu" />
                <StatCard label="Pertemuan" value={`${d.summary.pertemuanAdaKehadiran}/${d.summary.pertemuan}`} hint="ada kehadiran / terjadwal" />
                <StatCard label="Rata-rata hadir" value={d.summary.rataRata} hint="per pertemuan" />
                <StatCard
                  label="Okupansi rata-rata"
                  value={d.summary.okupansi.rataOkupansi != null ? fmtPct(d.summary.okupansi.rataOkupansi) : '—'}
                  hint={
                    d.summary.okupansi.pertemuanDenganSeat
                      ? d.summary.okupansi.melebihi
                        ? `${d.summary.okupansi.melebihi} pertemuan melebihi seat`
                        : 'hadir ÷ jumlah seat'
                      : 'Isi jumlah seat di menu Ibadah'
                  }
                />
              </div>

              <div className="grid lg:grid-cols-3 gap-4">
                {/* Jangkauan */}
                <div className="bg-white border border-neutral-200 rounded-xl p-4">
                  <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-2">
                    <Target className="w-4 h-4 text-blue-600" /> {d.filters.kidsOnly ? 'Jangkauan anak' : 'Jangkauan jemaat'}
                  </h2>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-bold text-blue-700">{fmtPct(d.insights.jangkauan.pct)}</span>
                    <span className="text-xs text-neutral-500">{d.filters.kidsOnly ? 'anak (≤13 th)' : 'jemaat aktif'} hadir minimal sekali</span>
                  </div>
                  <div className="h-2.5 bg-neutral-100 rounded-full overflow-hidden mt-2">
                    <div className="h-full bg-blue-500 rounded-full" style={{ width: `${Math.min(100, d.insights.jangkauan.pct)}%` }} />
                  </div>
                  <div className="flex flex-wrap justify-between text-xs mt-1.5 text-neutral-600 gap-2">
                    <span>
                      Hadir <b>{d.insights.jangkauan.hadirUnik.toLocaleString('id-ID')}</b>
                    </span>
                    <span>
                      Belum hadir <b className="text-red-600">{d.insights.jangkauan.belumHadir.toLocaleString('id-ID')}</b>
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-2">
                    Dari {d.insights.jangkauan.jemaatAktif.toLocaleString('id-ID')} {d.filters.kidsOnly ? 'anak terdaftar' : 'jemaat aktif'} {d.filters.cabang ? `cabang ${d.filters.cabang}` : 'semua cabang'}.
                  </p>
                </div>

                {/* Frekuensi */}
                <div className="bg-white border border-neutral-200 rounded-xl p-4">
                  <h2 className="font-semibold text-neutral-900 mb-3">Frekuensi hadir jemaat</h2>
                  <div className="space-y-2">
                    {d.insights.frekuensi.map((f) => {
                      const max = Math.max(1, ...d.insights.frekuensi.map((z) => z.count));
                      return (
                        <div key={f.label}>
                          <div className="flex flex-wrap justify-between text-xs mb-0.5 gap-2">
                            <span className="text-neutral-600">{f.label}</span>
                            <b>{f.count.toLocaleString('id-ID')} jemaat</b>
                          </div>
                          <div className="h-2 bg-neutral-100 rounded-full overflow-hidden">
                            <div className="h-full bg-brand-500 rounded-full" style={{ width: `${(f.count / max) * 100}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-2">
                    Tamu: {d.insights.tamu.baru} baru · {d.insights.tamu.berulang} berulang
                  </p>
                </div>

                {/* Sorotan */}
                <div className="bg-white border border-neutral-200 rounded-xl p-4">
                  <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-3">
                    <Star className="w-4 h-4 text-amber-500" /> Sorotan pertemuan
                  </h2>
                  <div className="text-[11px] font-semibold text-neutral-500 uppercase mb-1">Tertinggi</div>
                  {d.insights.tertinggi.map((o) => (
                    <div key={`t-${o.ibadah}-${o.tanggal}`} className="flex flex-wrap justify-between text-xs py-0.5 gap-2">
                      <span className="truncate">
                        {o.ibadah} <span className="text-neutral-400">{o.jam} · {fmtTgl(o.tanggal)}</span>
                      </span>
                      <b className="text-green-700">{o.total}</b>
                    </div>
                  ))}
                  <div className="text-[11px] font-semibold text-neutral-500 uppercase mt-3 mb-1">Terendah</div>
                  {d.insights.terendah.map((o) => (
                    <div key={`r-${o.ibadah}-${o.tanggal}`} className="flex flex-wrap justify-between text-xs py-0.5 gap-2">
                      <span className="truncate">
                        {o.ibadah} <span className="text-neutral-400">{o.jam} · {fmtTgl(o.tanggal)}</span>
                      </span>
                      <b className="text-red-600">{o.total}</b>
                    </div>
                  ))}
                  {d.insights.tertinggi.length === 0 ? <p className="text-xs text-neutral-400">Belum ada kehadiran.</p> : null}
                  {d.insights.pertemuanTanpaKehadiran ? (
                    <p className="text-[11px] text-neutral-400 mt-2">{d.insights.pertemuanTanpaKehadiran} pertemuan terjadwal tanpa data kehadiran.</p>
                  ) : null}
                </div>
              </div>

              {d.perCabang?.length ? <CabangCompare rows={d.perCabang} /> : null}
            </div>
          ) : null}

          {tab === 'kehadiran' ? (
            <div className="space-y-4">
              <div className="grid lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-xl p-4">
                  <div className="flex flex-wrap items-center justify-between mb-3 gap-2">
                    <h2 className="font-semibold text-neutral-900">
                      Tren mingguan <span className="text-xs font-normal text-neutral-400">· tanggal hari Minggu</span>
                    </h2>
                    <div className="flex gap-3 text-xs text-neutral-500">
                      <span className="flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-brand-500" /> Jemaat
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-violet-500" /> Tamu
                      </span>
                    </div>
                  </div>
                  {d.trend.length === 0 ? (
                    <p className="text-sm text-neutral-400 py-8 text-center">Belum ada kehadiran di periode ini.</p>
                  ) : (
                    <div className="flex items-end gap-2 h-48 overflow-x-auto pb-1">
                      {d.trend.map((t) => {
                        const total = t.jemaat + t.tamu;
                        return (
                          <div key={t.week} className="flex flex-col items-center justify-end h-full min-w-[44px] flex-1" title={`Minggu ${fmtTgl(t.week)}: ${t.jemaat} jemaat, ${t.tamu} tamu`}>
                            <span className="text-[11px] font-semibold text-neutral-700 mb-1">{total}</span>
                            <div className="w-full max-w-[36px] flex flex-col justify-end rounded-t overflow-hidden" style={{ height: `${(total / maxWeek) * 100}%` }}>
                              <div className="bg-violet-500" style={{ height: `${total ? (t.tamu / total) * 100 : 0}%` }} />
                              <div className="bg-brand-500 flex-1" />
                            </div>
                            <span className="text-[10px] text-neutral-500 mt-1 whitespace-nowrap">
                              {new Date(`${t.week}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="bg-white border border-neutral-200 rounded-xl p-4">
                  <h2 className="font-semibold text-neutral-900 mb-3">Cara check-in</h2>
                  <MethodBar methods={d.summary.methods} />
                  <p className="text-[11px] text-neutral-400 mt-3">
                    "Tidak tercatat" = kehadiran sebelum pencatatan cara check-in diaktifkan.
                  </p>
                </div>
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-3 sm:px-5 py-3 border-b border-neutral-100 flex items-center justify-between gap-2 flex-wrap">
                  <h2 className="font-semibold text-neutral-900">Per pertemuan ({occ.length})</h2>
                  <label className="flex items-center gap-2 text-xs text-neutral-600">
                    <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} /> Sembunyikan yang tanpa kehadiran
                  </label>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="text-left px-4 py-2 font-medium">Tanggal</th>
                        <th className="text-left px-4 py-2 font-medium">Ibadah</th>
                        <th className="text-left px-4 py-2 font-medium">Cabang</th>
                        <th className="text-right px-4 py-2 font-medium">Hadir</th>
                        <th className="text-left px-4 py-2 font-medium">Okupansi</th>
                        <th className="text-right px-4 py-2 font-medium">Jemaat</th>
                        <th className="text-right px-4 py-2 font-medium">Tamu</th>
                        <th className="text-right px-4 py-2 font-medium">Tamu baru</th>
                        {hasTim ? <th className="text-right px-4 py-2 font-medium">Pelayan</th> : null}
                        <th className="text-left px-4 py-2 font-medium">Cara check-in</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {occ.map((o) => (
                        <tr key={`${o.ibadahId}-${o.tanggal}`} className={o.total === 0 ? 'text-neutral-400' : ''}>
                          <td className="px-4 py-2 whitespace-nowrap">{fmtTgl(o.tanggal)}</td>
                          <td className="px-4 py-2">
                            <Link href={`/dashboard/ibadah/${o.ibadahId}`} className="hover:text-brand-600 hover:underline">
                              {o.ibadah.nama}
                            </Link>{' '}
                            <span className="text-xs text-neutral-400">{o.ibadah.jamMulai}</span>
                          </td>
                          <td className="px-4 py-2 text-neutral-600">{o.ibadah.cabang ?? '—'}</td>
                          <td className="px-4 py-2 text-right font-semibold">{o.total}</td>
                          <td className="px-4 py-2">
                            {o.total > 0 ? <OccupancyBar pct={o.okupansi} hadir={o.total} seat={o.seat} /> : <span className="text-xs">—</span>}
                          </td>
                          <td className="px-4 py-2 text-right">{o.jemaat}</td>
                          <td className="px-4 py-2 text-right text-violet-700">{o.tamu}</td>
                          <td className="px-4 py-2 text-right text-violet-700">{o.tamuBaru || ''}</td>
                          {hasTim ? (
                            <td className="px-4 py-2 text-right text-teal-700" title="Pelayan (orang berbeda) · tercatat hadir">
                              {(() => {
                                const c = d.tim!.perPertemuanMap?.[`${o.ibadahId}|${o.tanggal}`];
                                return c ? `${c.pelayan}` : '—';
                              })()}
                            </td>
                          ) : null}
                          <td className="px-4 py-2">
                            <MethodInline methods={o.methods} />
                          </td>
                        </tr>
                      ))}
                      {occ.length === 0 ? (
                        <tr>
                          <td colSpan={hasTim ? 10 : 9} className="text-center text-neutral-400 py-8">
                            Tidak ada pertemuan di periode ini.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {tab === 'ibadah' ? (
            <div className="space-y-4">
              {/* Ringkasan per ibadah */}
              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
                  <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
                    <Church className="w-4 h-4 text-brand-600" /> Ringkasan per ibadah
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">Diurutkan dari total kehadiran terbanyak · vs lalu = total dibanding periode sebelumnya.</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="text-left px-4 py-2 font-medium">Ibadah</th>
                        <th className="text-right px-4 py-2 font-medium">Pertemuan</th>
                        <th className="text-right px-4 py-2 font-medium">Total</th>
                        <th className="text-right px-4 py-2 font-medium">Rata²</th>
                        <th className="text-right px-4 py-2 font-medium">Puncak</th>
                        <th className="text-right px-4 py-2 font-medium">Tamu</th>
                        {hasTim ? <th className="text-right px-4 py-2 font-medium">Petugas</th> : null}
                        <th className="text-right px-4 py-2 font-medium">Okupansi</th>
                        <th className="text-right px-4 py-2 font-medium">vs lalu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {d.insights.perIbadah.map((p) => (
                        <tr key={p.ibadah.id}>
                          <td className="px-4 py-2">
                            <Link href={`/dashboard/ibadah/${p.ibadah.id}`} className="font-medium hover:text-brand-600 hover:underline">
                              {p.ibadah.nama}
                            </Link>{' '}
                            <span className="text-xs text-neutral-400">
                              {p.ibadah.jamMulai}
                              {p.ibadah.isKidsIbadah ? ' · Anak' : ''}
                              {!d.filters.cabang && p.ibadah.cabang ? ` · ${p.ibadah.cabang}` : ''}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-right text-neutral-600">
                            {p.pertemuan}/{p.terjadwal}
                          </td>
                          <td className="px-4 py-2 text-right font-semibold">{p.total.toLocaleString('id-ID')}</td>
                          <td className="px-4 py-2 text-right">{p.rataRata.toLocaleString('id-ID')}</td>
                          <td className="px-4 py-2 text-right">{p.puncak}</td>
                          <td className="px-4 py-2 text-right text-violet-700">{p.tamu}</td>
                          {hasTim ? (
                            <td className="px-4 py-2 text-right text-teal-700" title="Rata-rata petugas per pertemuan">
                              {d.tim!.perIbadah[p.ibadah.id]?.perPertemuan?.toLocaleString('id-ID') ?? '—'}
                            </td>
                          ) : null}
                          <td
                            className={`px-4 py-2 text-right font-semibold ${
                              p.okupansi == null ? 'text-neutral-400' : p.okupansi > 100 ? 'text-red-600' : p.okupansi >= 80 ? 'text-amber-700' : 'text-teal-700'
                            }`}
                          >
                            {p.okupansi == null ? '—' : fmtPct(p.okupansi)}
                          </td>
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            {p.growth == null ? (
                              <span className="text-neutral-400">—</span>
                            ) : (
                              <span className={p.growth >= 0 ? 'text-green-700' : 'text-red-600'}>
                                {p.growth >= 0 ? '▲' : '▼'} {fmtPct(Math.abs(p.growth))}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {d.insights.perIbadah.length === 0 ? (
                        <tr>
                          <td colSpan={hasTim ? 9 : 8} className="text-center text-neutral-400 py-8">
                            Belum ada kehadiran di periode ini.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
                  <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
                    <Armchair className="w-4 h-4 text-emerald-600" /> Okupansi per ibadah
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Rata-rata hadir ÷ jumlah seat, dari pertemuan yang ada kehadirannya. Hanya pendataan — check-in tidak dibatasi, jadi bisa
                    lebih dari 100%.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="text-left px-4 py-2 font-medium">Ibadah</th>
                        <th className="text-left px-4 py-2 font-medium">Cabang</th>
                        <th className="text-right px-4 py-2 font-medium">Seat</th>
                        <th className="text-right px-4 py-2 font-medium">Pertemuan</th>
                        <th className="text-right px-4 py-2 font-medium">Rata-rata hadir</th>
                        <th className="text-left px-4 py-2 font-medium w-56">Okupansi rata-rata</th>
                        <th className="text-right px-4 py-2 font-medium">Puncak</th>
                        <th className="text-right px-4 py-2 font-medium">Melebihi seat</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {d.occupancy.map((x) => (
                        <tr key={x.ibadahId}>
                          <td className="px-4 py-2">
                            <Link href={`/dashboard/ibadah/${x.ibadahId}`} className="hover:text-brand-600 hover:underline">
                              {x.ibadah.nama}
                            </Link>{' '}
                            <span className="text-xs text-neutral-400">{x.ibadah.jamMulai}</span>
                          </td>
                          <td className="px-4 py-2 text-neutral-600">{x.ibadah.cabang ?? '—'}</td>
                          <td className="px-4 py-2 text-right">{x.seat?.toLocaleString('id-ID') ?? '—'}</td>
                          <td className="px-4 py-2 text-right">{x.pertemuan}</td>
                          <td className="px-4 py-2 text-right">{x.rataHadir.toLocaleString('id-ID')}</td>
                          <td className="px-4 py-2">
                            <OccupancyBar pct={x.rataOkupansi} seat={x.seat} />
                          </td>
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            {x.puncakHadir}
                            {x.puncakOkupansi != null ? (
                              <span className={`text-xs ml-1 ${x.puncakOkupansi > 100 ? 'text-red-600 font-semibold' : 'text-neutral-400'}`}>
                                ({fmtPct(x.puncakOkupansi)})
                              </span>
                            ) : null}
                          </td>
                          <td className={`px-4 py-2 text-right ${x.melebihi ? 'text-red-600 font-semibold' : 'text-neutral-400'}`}>
                            {x.melebihi ? `${x.melebihi}×` : '—'}
                          </td>
                        </tr>
                      ))}
                      {d.occupancy.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="text-center text-neutral-400 py-8">
                            Belum ada kehadiran di periode ini.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {tab === 'retensi' ? (
            <div className="space-y-4">
              {d.retensi ? <RetentionCard r={d.retensi} /> : <p className="text-sm text-neutral-400">Data retensi belum tersedia.</p>}
              {d.retensi?.daftar.length ? <JarangList r={d.retensi} /> : null}
            </div>
          ) : null}

          {tab === 'tamu' ? (
            <div className="space-y-4">
              {d.tamuPerjalanan ? <TamuJourneyCard t={d.tamuPerjalanan} /> : null}

              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
                  <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-violet-600" /> Daftar tamu ({d.guests.length})
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">Untuk tindak lanjut tim penyambutan. Tamu baru = pertama kali datang di periode ini.</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="text-left px-4 py-2 font-medium">Nama</th>
                        <th className="text-left px-4 py-2 font-medium">No HP</th>
                        <th className="text-left px-4 py-2 font-medium">Kategori</th>
                        <th className="text-left px-4 py-2 font-medium">Status</th>
                        <th className="text-right px-4 py-2 font-medium">Kunjungan</th>
                        <th className="text-left px-4 py-2 font-medium">Terakhir</th>
                        <th className="text-left px-4 py-2 font-medium">Ibadah</th>
                        <th className="text-left px-4 py-2 font-medium">Dibawa oleh</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {d.guests.map((g) => (
                        <tr key={g.id}>
                          <td className="px-4 py-2">
                            <Link href={`/dashboard/jemaat/${g.id}`} className="font-medium hover:text-brand-600 hover:underline">
                              {g.namaLengkap}
                            </Link>
                          </td>
                          <td className="px-4 py-2 text-neutral-600">{g.noHp ?? '—'}</td>
                          <td className="px-4 py-2">
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${KATEGORI_TAMU[g.kategori ?? 'VISITOR']!.cls}`}>
                              {KATEGORI_TAMU[g.kategori ?? 'VISITOR']!.label}
                            </span>
                          </td>
                          <td className="px-4 py-2">
                            {g.isBaru ? (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-700">Baru</span>
                            ) : (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600">Berulang</span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-right">{g.kunjungan}</td>
                          <td className="px-4 py-2 whitespace-nowrap text-neutral-600">{fmtTgl(g.kunjunganTerakhir)}</td>
                          <td className="px-4 py-2 text-neutral-600">{g.ibadah.join(', ')}</td>
                          <td className="px-4 py-2 text-neutral-600">{g.inviters.length ? g.inviters.join(', ') : g.walkIn ? 'Walk-in' : '—'}</td>
                        </tr>
                      ))}
                      {d.guests.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="text-center text-neutral-400 py-8">
                            Tidak ada tamu di periode ini.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {tab === 'pelayanan' ? (
            <div className="space-y-4">
              {hasTim ? <TeamSection
                  t={d.tim!}
                  totalHadir={d.summary.totalHadir}
                  labels={new Map([...d.occurrences.map((o) => [o.ibadahId, o.ibadah] as const), ...d.insights.perIbadah.map((p) => [p.ibadah.id, p.ibadah] as const)])}
                /> : null}

            </div>
          ) : null}

          {tab === 'ckids' ? (
            <div className="space-y-4">
              {d.kids ? <KidsSection k={d.kids} /> : null}
            </div>
          ) : null}

          {tab === 'ulasan' ? (
            <div className="space-y-4">
              {/* Ulasan jemaat */}
              <ReviewReportCard data={d.reviews} itemHeader="Ibadah" />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
