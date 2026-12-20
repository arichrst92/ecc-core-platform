'use client';

import { useState } from 'react';
import type React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Settings,
  RefreshCw,
  Loader2,
  Search,
  Bug,
  Languages,
  Download,
  Layers,
  Users,
  Sparkles,
  Smartphone,
} from 'lucide-react';
import { PersonaTabs } from '@/components/ui/persona-tabs';
import { AppTextsEditor } from '@/components/diagnostics/app-texts-editor';
import { apiClient } from '@/lib/api-client';
import { useDebounce } from '@/lib/use-debounce';

type Tab = 'errors' | 'config' | 'texts';

export default function DiagnosticsPage() {
  const [tab, setTab] = useState<Tab>('errors');

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between mb-6 gap-2">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white inline-flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900">Diagnostics</h1>
            <p className="text-sm text-neutral-500 mt-0.5">
              Kesehatan Els App: error yang dialami jemaat di HP & web, pengaturan laporan, dan tulisan di app.
            </p>
          </div>
        </div>
      </div>

      <PersonaTabs
        className="mb-6"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'errors', label: 'Laporan error', Icon: Bug },
          { key: 'config', label: 'Pengaturan laporan', Icon: Settings },
          { key: 'texts', label: 'Tulisan di App', Icon: Languages },
        ]}
      />

      {tab === 'errors' && <ErrorEventsTab />}
      {tab === 'config' && <AppConfigTab />}
      {tab === 'texts' && <AppTextsEditor />}
    </div>
  );
}


// ============================================================
//  Error Events Tab
// ============================================================

interface ErrorGroup {
  fingerprint: string;
  total: number;
  firstSeen: string;
  lastSeen: string;
  userCount: number;
  anonCount: number;
  sampleMessage: string;
  normMessage: string;
  sampleErrorName: string | null;
  type: 'error' | 'message';
  platforms: string[];
  releases: string[];
  isNew?: boolean;
}
interface ErrorSummary {
  events: number;
  groups: number;
  users: number;
  anonEvents: number;
  newGroups: number;
  byPlatform: { key: string; count: number }[];
  byRelease: { key: string; count: number }[];
  trend: { day: string; count: number }[];
}

const PERIODS = [
  { value: '1', label: '24 jam terakhir' },
  { value: '7', label: '7 hari terakhir' },
  { value: '30', label: '30 hari terakhir' },
] as const;
const PAGE_SIZE = 20;
const PLATFORM_LABEL: Record<string, string> = { ios: 'iPhone', android: 'Android', web: 'Web' };
const fmtDT = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const fmtDay = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
const errMsg = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ??
  (e instanceof Error ? e.message : 'Gagal memuat data');
/** "2 jam lalu" — waktu relatif singkat. */
function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} menit lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return `${Math.round(h / 24)} hari lalu`;
}

function ErrorEventsTab() {
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounce(searchInput.trim(), 400);
  const [platform, setPlatform] = useState<'all' | 'ios' | 'android' | 'web'>('all');
  const [type, setType] = useState<'all' | 'error' | 'message'>('error');
  const [days, setDays] = useState<'1' | '7' | '30'>('7');
  const [releaseInput, setReleaseInput] = useState('');
  const release = useDebounce(releaseInput.trim(), 400);
  const [page, setPage] = useState(1);
  const [selectedFp, setSelectedFp] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<'md' | 'csv' | null>(null);

  // Rentang dihitung saat memuat (bukan saat halaman dibuka) → tombol Muat ulang memakai jam sekarang.
  const params = () => ({
    search: search || undefined,
    platform,
    type: type === 'all' ? undefined : type,
    release: release || undefined,
    from: new Date(Date.now() - Number(days) * 86_400_000).toISOString(),
  });
  const filterKey = [search, platform, type, days, release];

  const summary = useQuery({
    queryKey: ['diagnostics', 'error-summary', ...filterKey],
    queryFn: async () => (await apiClient.get<{ data: ErrorSummary }>('/admin/diagnostics/error-events/summary', { params: params() })).data.data,
    placeholderData: (p) => p,
  });
  const list = useQuery({
    queryKey: ['diagnostics', 'error-events', ...filterKey, page],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { pagination: { totalGroups: number; page: number; limit: number }; groups: ErrorGroup[] } }>(
          '/admin/diagnostics/error-events',
          { params: { ...params(), page, limit: PAGE_SIZE } },
        )
      ).data.data,
    placeholderData: (p) => p,
  });
  const data = list.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.pagination.totalGroups / PAGE_SIZE)) : 1;
  const reset = () => setPage(1);
  const refresh = () => {
    void summary.refetch();
    void list.refetch();
  };

  const download = async (format: 'md' | 'csv') => {
    setDownloading(format);
    try {
      const res = await apiClient.get('/admin/diagnostics/error-events/export', { params: { ...params(), format }, responseType: 'blob', timeout: 120_000 });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `els-app-error-${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      alert(errMsg(e));
    } finally {
      setDownloading(null);
    }
  };

  const sm = summary.data;
  const maxTrend = Math.max(1, ...(sm?.trend ?? []).map((t) => t.count));
  const topPlatform = sm?.byPlatform[0];

  return (
    <div className="space-y-4">
      {/* Saringan */}
      <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                reset();
              }}
              placeholder="Cari isi / nama error…"
              className="w-full pl-9 pr-3 py-2 text-sm border border-neutral-200 rounded-lg focus:outline-none focus:border-brand-500"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={refresh}
              disabled={summary.isFetching || list.isFetching}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm border border-neutral-200 rounded-lg hover:bg-neutral-50"
            >
              {summary.isFetching || list.isFetching ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Muat ulang
            </button>
            <DownloadMenu busy={downloading} onPick={download} disabled={!sm?.groups} />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Select label="Periode" value={days} onChange={(v) => { setDays(v as typeof days); reset(); }}>
            {PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
          <Select label="Platform" value={platform} onChange={(v) => { setPlatform(v as typeof platform); reset(); }}>
            <option value="all">Semua</option>
            <option value="android">Android</option>
            <option value="ios">iPhone</option>
            <option value="web">Web</option>
          </Select>
          <Select label="Jenis" value={type} onChange={(v) => { setType(v as typeof type); reset(); }}>
            <option value="error">Error (crash / gagal)</option>
            <option value="message">Peringatan</option>
            <option value="all">Semua</option>
          </Select>
          <label className="block text-xs">
            <span className="text-neutral-500">Versi app</span>
            <input
              type="text"
              value={releaseInput}
              onChange={(e) => {
                setReleaseInput(e.target.value);
                reset();
              }}
              placeholder="mis. 2.5.2+120"
              className="mt-1 w-full px-2.5 py-1.5 text-sm border border-neutral-200 rounded-lg focus:outline-none focus:border-brand-500"
            />
          </label>
        </div>
      </div>

      {/* Ringkasan */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
        <StatCard Icon={Bug} tone="red" label="Kejadian" value={sm?.events} sub={PERIODS.find((p) => p.value === days)?.label} />
        <StatCard Icon={Layers} tone="brand" label="Jenis error" value={sm?.groups} sub="kejadian serupa digabung" />
        <StatCard Icon={Users} tone="violet" label="Pengguna terdampak" value={sm?.users} sub={sm?.anonEvents ? `+ ${sm.anonEvents.toLocaleString('id-ID')} kejadian tanpa login` : 'yang sedang login'} />
        <StatCard Icon={Sparkles} tone="amber" label="Error baru" value={sm?.newGroups} sub="belum pernah muncul sebelumnya" />
        <StatCard
          Icon={Smartphone}
          tone="sky"
          label="Paling banyak di"
          value={topPlatform ? PLATFORM_LABEL[topPlatform.key] ?? topPlatform.key : '—'}
          sub={topPlatform && sm?.events ? `${Math.round((topPlatform.count / sm.events) * 100)}% kejadian` : undefined}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      {/* Tren + sebaran */}
      {sm && sm.events > 0 ? (
        <div className="grid lg:grid-cols-3 gap-3">
          <div className="lg:col-span-2 bg-white border border-neutral-200 rounded-xl p-3 sm:p-4">
            <div className="text-sm font-semibold text-neutral-900">Kejadian per hari</div>
            <div className="text-xs text-neutral-500 mb-3">Lonjakan setelah rilis biasanya tanda bug di versi baru.</div>
            <div className="flex items-end gap-[3px] h-28">
              {sm.trend.map((t) => (
                <div key={t.day} className="flex-1 h-full flex flex-col justify-end group relative" title={`${fmtDay(t.day)}: ${t.count}×`}>
                  <div className={`rounded-t ${t.count ? 'bg-gradient-to-t from-red-500 to-red-400' : 'bg-neutral-100'}`} style={{ height: `${t.count ? Math.max(4, (t.count / maxTrend) * 100) : 3}%` }} />
                </div>
              ))}
            </div>
            <div className="flex justify-between text-[10px] text-neutral-400 mt-1">
              <span>{sm.trend[0] ? fmtDay(sm.trend[0].day) : ''}</span>
              <span>{sm.trend.length ? fmtDay(sm.trend[sm.trend.length - 1]!.day) : ''}</span>
            </div>
          </div>
          <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-3">
            <MiniTable title="Platform" rows={sm.byPlatform.map((r) => ({ k: PLATFORM_LABEL[r.key] ?? r.key, n: r.count }))} total={sm.events} />
            <MiniTable title="Versi app terbanyak" rows={sm.byRelease.map((r) => ({ k: r.key, n: r.count, mono: true }))} total={sm.events} />
          </div>
        </div>
      ) : null}

      {list.isLoading && <LoadingBlock />}
      {list.isError && !data ? (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {errMsg(list.error)}
        </div>
      ) : null}
      {!list.isLoading && data && (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
          <div className="px-3 sm:px-5 py-3 border-b border-neutral-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-neutral-900">Daftar error</div>
              <div className="text-xs text-neutral-500">
                {data.pagination.totalGroups.toLocaleString('id-ID')} jenis · diurutkan dari yang paling sering · klik untuk detail
              </div>
            </div>
          </div>
          {/* Kepala tabel (layar lebar) */}
          <div className="hidden md:grid grid-cols-[1fr_90px_100px_160px_120px] gap-3 px-5 py-2 bg-neutral-50 text-[11px] font-semibold text-neutral-500 uppercase tracking-wide">
            <span>Error</span>
            <span className="text-right">Kejadian</span>
            <span className="text-right">Pengguna</span>
            <span>Platform · versi</span>
            <span className="text-right">Terakhir</span>
          </div>
          {data.groups.length === 0 && <div className="p-8 text-center text-neutral-400">Tidak ada laporan di periode ini. Aplikasi sehat.</div>}
          {data.groups.map((g) => (
            <button
              key={g.fingerprint}
              type="button"
              onClick={() => setSelectedFp(g.fingerprint)}
              className="w-full text-left px-3 sm:px-5 py-3 border-b border-neutral-100 hover:bg-neutral-50 transition md:grid md:grid-cols-[1fr_90px_100px_160px_120px] md:gap-3 md:items-center"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                  {g.isNew ? <span className="px-2 py-0.5 bg-gradient-to-r from-amber-500 to-amber-600 text-white text-[10px] font-bold rounded-full">BARU</span> : null}
                  {g.type === 'message' ? <span className="px-2 py-0.5 bg-sky-50 text-sky-700 text-[11px] font-medium rounded">peringatan</span> : null}
                  {g.sampleErrorName ? <span className="px-2 py-0.5 bg-red-50 text-red-700 text-[11px] font-medium rounded">{g.sampleErrorName}</span> : null}
                </div>
                <div className="text-sm text-neutral-900 line-clamp-2 break-words">{g.sampleMessage}</div>
              </div>
              {/* HP: baris info ringkas */}
              <div className="md:hidden text-xs text-neutral-500 mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
                <span className="font-semibold text-neutral-800">{g.total.toLocaleString('id-ID')}×</span>
                <span>{g.userCount} pengguna</span>
                <span>{g.platforms.map((p) => PLATFORM_LABEL[p] ?? p).join(', ')}</span>
                <span>{ago(g.lastSeen)}</span>
              </div>
              <div className="hidden md:block text-right text-sm font-bold text-neutral-900">{g.total.toLocaleString('id-ID')}×</div>
              <div className="hidden md:block text-right text-sm text-neutral-700">
                {g.userCount}
                {g.anonCount ? <div className="text-[10px] text-neutral-400">+ tanpa login</div> : null}
              </div>
              <div className="hidden md:block min-w-0 text-xs text-neutral-600">
                <div>{g.platforms.map((p) => PLATFORM_LABEL[p] ?? p).join(', ')}</div>
                <div className="font-mono text-[11px] text-neutral-400 truncate">
                  {g.releases.slice(0, 2).join(', ')}
                  {g.releases.length > 2 ? ` +${g.releases.length - 2}` : ''}
                </div>
              </div>
              <div className="hidden md:block text-right text-xs text-neutral-500" title={fmtDT(g.lastSeen)}>
                {ago(g.lastSeen)}
              </div>
            </button>
          ))}
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between px-3 sm:px-5 py-3 text-xs text-neutral-500 gap-2">
              <span>
                Halaman {page} dari {totalPages}
              </span>
              <div className="flex gap-1">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 border rounded disabled:opacity-40">
                  ←
                </button>
                <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 border rounded disabled:opacity-40">
                  →
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {selectedFp && <ErrorDetailModal fingerprint={selectedFp} onClose={() => setSelectedFp(null)} />}
    </div>
  );
}

function DownloadMenu({ busy, onPick, disabled }: { busy: 'md' | 'csv' | null; onPick: (f: 'md' | 'csv') => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex-1 sm:flex-none">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || !!busy}
        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-semibold text-white rounded-lg bg-gradient-to-r from-brand-500 to-brand-700 disabled:opacity-50"
        title="Unduh ringkasan error sesuai saringan (kejadian serupa digabung)"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Unduh
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-1 z-20 w-64 bg-white border border-neutral-200 rounded-xl shadow-lg overflow-hidden">
            {(
              [
                ['md', 'Ringkasan lengkap (.md)', 'Per jenis error: jumlah, versi, contoh pesan, stack & langkah terakhir — cocok dikirim ke developer.'],
                ['csv', 'Tabel (.csv)', 'Satu baris per jenis error — buka di Excel / Google Sheets.'],
              ] as const
            ).map(([f, t, d]) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onPick(f);
                }}
                className="w-full text-left px-3 py-2.5 hover:bg-neutral-50 border-b last:border-b-0 border-neutral-100"
              >
                <div className="text-sm font-semibold text-neutral-900">{t}</div>
                <div className="text-[11px] text-neutral-500">{d}</div>
              </button>
            ))}
            <div className="px-3 py-2 text-[10px] text-neutral-400 bg-neutral-50">Maks 200 jenis error teratas. Nomor HP pengguna tidak ikut diunduh.</div>
          </div>
        </>
      ) : null}
    </div>
  );
}

const TONES: Record<string, string> = {
  red: 'from-red-500 to-red-700',
  brand: 'from-brand-500 to-brand-700',
  violet: 'from-violet-500 to-violet-700',
  amber: 'from-amber-500 to-amber-600',
  sky: 'from-sky-500 to-sky-700',
};
function StatCard({ Icon, tone, label, value, sub, className = '' }: { Icon: typeof Bug; tone: keyof typeof TONES; label: string; value: number | string | undefined; sub?: string; className?: string }) {
  return (
    <div className={`bg-white border border-neutral-200 rounded-xl p-3 flex items-start gap-2.5 min-w-0 ${className}`}>
      <span className={`w-9 h-9 rounded-lg bg-gradient-to-br ${TONES[tone]} text-white inline-flex items-center justify-center shrink-0`}>
        <Icon className="w-4 h-4" />
      </span>
      <div className="min-w-0">
        <div className="text-[11px] text-neutral-500">{label}</div>
        <div className="text-lg font-bold text-neutral-900 leading-tight truncate">{value == null ? '…' : typeof value === 'number' ? value.toLocaleString('id-ID') : value}</div>
        {sub ? <div className="text-[10px] text-neutral-400 leading-tight">{sub}</div> : null}
      </div>
    </div>
  );
}

function MiniTable({ title, rows, total }: { title: string; rows: { k: string; n: number; mono?: boolean }[]; total: number }) {
  return (
    <div>
      <div className="text-xs font-semibold text-neutral-700 mb-1.5">{title}</div>
      <div className="space-y-1">
        {rows.length === 0 ? <div className="text-xs text-neutral-400">—</div> : null}
        {rows.map((r) => (
          <div key={r.k} className="flex items-center gap-2 text-xs">
            <span className={`flex-1 min-w-0 truncate ${r.mono ? 'font-mono text-[11px]' : ''}`}>{r.k}</span>
            <div className="w-16 h-1.5 bg-neutral-100 rounded-full overflow-hidden">
              <div className="h-full bg-brand-500" style={{ width: `${total ? (r.n / total) * 100 : 0}%` }} />
            </div>
            <span className="w-12 text-right text-neutral-500 tabular-nums">{r.n.toLocaleString('id-ID')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface ErrorEvent {
  id: string;
  timestamp: string;
  receivedAt: string;
  type: string;
  release: string;
  platform: string;
  osVersion: string | null;
  appVersion: string | null;
  userNoHp: string | null;
  message: string;
  stack: string | null;
  errorName: string | null;
  context: Record<string, unknown> | null;
  breadcrumbs: unknown[] | null;
}
interface ErrorDetail {
  fingerprint: string;
  total: number;
  shown: number;
  users: number;
  recent: ErrorEvent[];
  trend: { day: string; count: number }[];
  breakdown: { platform: string; release: string; count: number }[];
}

function ErrorDetailModal({ fingerprint, onClose }: { fingerprint: string; onClose: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['diagnostics', 'error-detail', fingerprint],
    queryFn: async () => (await apiClient.get<{ data: ErrorDetail }>(`/admin/diagnostics/error-events/${fingerprint}`)).data.data,
  });
  const maxTrend = Math.max(1, ...(data?.trend ?? []).map((t) => t.count));
  const events = data ? (showAll ? data.recent : data.recent.slice(0, 10)) : [];
  const first = data?.recent[0];

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div className="bg-white rounded-t-2xl sm:rounded-xl max-w-3xl w-full max-h-[92vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b border-neutral-200 px-4 sm:px-6 py-3 flex items-start justify-between gap-3 z-10">
          <div className="min-w-0">
            <h3 className="font-semibold text-neutral-900">Detail error</h3>
            {first ? <p className="text-xs text-neutral-500 line-clamp-2 break-words">{first.errorName ? `${first.errorName}: ` : ''}{first.message}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-full hover:bg-neutral-100 text-neutral-500 shrink-0" aria-label="Tutup">
            ✕
          </button>
        </div>
        <div className="p-4 sm:p-6 space-y-5">
          {isLoading && <LoadingBlock />}
          {isError ? <div className="text-sm text-red-600">{errMsg(error)}</div> : null}
          {data && (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="border border-neutral-200 rounded-lg p-3">
                  <div className="text-xl font-bold text-neutral-900">{data.total.toLocaleString('id-ID')}×</div>
                  <div className="text-[11px] text-neutral-500">kejadian (30 hari)</div>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <div className="text-xl font-bold text-neutral-900">{data.users}</div>
                  <div className="text-[11px] text-neutral-500">pengguna (dari {data.shown} terbaru)</div>
                </div>
                <div className="border border-neutral-200 rounded-lg p-3">
                  <div className="text-sm font-bold text-neutral-900">{first ? ago(first.receivedAt) : '—'}</div>
                  <div className="text-[11px] text-neutral-500">terakhir terjadi</div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-neutral-700 mb-1">Kejadian per hari (30 hari)</div>
                <div className="flex items-end gap-[2px] h-16">
                  {data.trend.map((t) => (
                    <div key={t.day} className="flex-1 h-full flex flex-col justify-end" title={`${fmtDay(t.day)}: ${t.count}×`}>
                      <div className={`rounded-t ${t.count ? 'bg-red-400' : 'bg-neutral-100'}`} style={{ height: `${t.count ? Math.max(6, (t.count / maxTrend) * 100) : 4}%` }} />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-neutral-700 mb-1">Platform & versi app</div>
                <div className="border border-neutral-200 rounded-lg divide-y divide-neutral-100">
                  {data.breakdown.slice(0, 8).map((b) => (
                    <div key={`${b.platform}-${b.release}`} className="flex items-center justify-between px-3 py-1.5 text-xs">
                      <span>
                        {PLATFORM_LABEL[b.platform] ?? b.platform} · <span className="font-mono">{b.release}</span>
                      </span>
                      <span className="font-semibold">{b.count}×</span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-neutral-700 mb-1">
                  Kejadian terbaru ({events.length} dari {data.shown})
                </div>
                <div className="space-y-2">
                  {events.map((e) => (
                    <div key={e.id} className="border border-neutral-200 rounded-lg p-3 text-sm">
                      <div className="flex items-center gap-x-2 gap-y-0.5 text-xs text-neutral-500 mb-1.5 flex-wrap">
                        <span>{fmtDT(e.receivedAt)}</span>
                        <span>•</span>
                        <span>
                          {PLATFORM_LABEL[e.platform] ?? e.platform}
                          {e.osVersion ? ` ${e.osVersion}` : ''}
                        </span>
                        <span>•</span>
                        <span className="font-mono">{e.release}</span>
                        <span>•</span>
                        <span>{e.userNoHp ?? 'tanpa login'}</span>
                      </div>
                      <div className="font-medium text-neutral-900 break-words">{e.message}</div>
                      {e.context && Object.keys(e.context).length > 0 ? (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-700">Konteks</summary>
                          <pre className="mt-1 p-2 bg-neutral-50 text-[10px] overflow-x-auto rounded">{JSON.stringify(e.context, null, 2)}</pre>
                        </details>
                      ) : null}
                      {e.stack && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-700">Stack trace</summary>
                          <pre className="mt-1 p-2 bg-neutral-50 text-[10px] overflow-x-auto rounded">{e.stack}</pre>
                        </details>
                      )}
                      {Array.isArray(e.breadcrumbs) && e.breadcrumbs.length > 0 && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-xs text-neutral-500 hover:text-neutral-700">Langkah sebelum error ({e.breadcrumbs.length})</summary>
                          <pre className="mt-1 p-2 bg-neutral-50 text-[10px] overflow-x-auto rounded">{JSON.stringify(e.breadcrumbs, null, 2)}</pre>
                        </details>
                      )}
                    </div>
                  ))}
                </div>
                {data.recent.length > 10 && !showAll ? (
                  <button onClick={() => setShowAll(true)} className="mt-2 text-xs text-brand-600 hover:underline">
                    Tampilkan semua ({data.recent.length})
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
//  App Config Tab
// ============================================================

interface AppConfig {
  faceMatchThreshold: number;
  lowConfidenceWarnThreshold: number;
  telemetrySamplingRate: number;
  errorReportingEnabled: boolean;
  updatedAt?: string;
}
// Face threshold tidak ditampilkan — login wajah sudah tidak dipakai di app.
const CONFIG_KEYS = ['errorReportingEnabled', 'telemetrySamplingRate'] as const;

function AppConfigTab() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['diagnostics', 'app-config'],
    queryFn: async () => (await apiClient.get<{ data: AppConfig }>('/admin/diagnostics/app-config')).data.data,
  });

  const [form, setForm] = useState<AppConfig | null>(null);
  const formData = form ?? data ?? null;

  const update = useMutation({
    mutationFn: async (patch: Partial<AppConfig>) => (await apiClient.patch('/admin/diagnostics/app-config', patch)).data.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diagnostics', 'app-config'] });
      setForm(null);
    },
  });

  if (isError) return <div className="text-sm text-red-600">{errMsg(error)}</div>;
  if (isLoading || !formData) return <LoadingBlock />;

  const changed = form && data ? CONFIG_KEYS.filter((k) => form[k] !== data[k]) : [];
  const isDirty = changed.length > 0;
  const valid = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;
  const allValid = valid(formData.telemetrySamplingRate);

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-800">
        Pengaturan ini dibaca Els App saat dibuka (disimpan di HP ±1 jam), jadi perubahan tidak langsung berlaku di semua HP.
        {data?.updatedAt ? <div className="text-xs mt-1">Terakhir diubah: {fmtDT(data.updatedAt)}</div> : null}
      </div>

      <ConfigField
        label="Terima laporan error dari app"
        hint="Matikan hanya saat darurat (mis. laporan membanjiri server). Selama mati, laporan error dari app dibuang tanpa disimpan."
        type="boolean"
        value={formData.errorReportingEnabled}
        onChange={(v) => setForm({ ...formData, errorReportingEnabled: v as boolean })}
      />
      <ConfigField
        label="Porsi sesi yang mengirim data teknis"
        hint="0–1. 1 = semua sesi app mengirim data teknis, 0.1 = 10% sesi saja (hemat kuota & server)."
        type="number"
        min={0}
        max={1}
        step={0.05}
        value={formData.telemetrySamplingRate}
        onChange={(v) => setForm({ ...formData, telemetrySamplingRate: v as number })}
      />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            if (!form) return;
            const patch: Partial<AppConfig> = {};
            for (const k of changed) (patch as Record<string, unknown>)[k] = form[k];
            update.mutate(patch);
          }}
          disabled={!isDirty || !allValid || update.isPending}
          className="px-4 py-2 bg-gradient-to-r from-brand-500 to-brand-700 text-white rounded-lg font-medium disabled:opacity-50 transition"
        >
          {update.isPending ? 'Menyimpan…' : 'Simpan perubahan'}
        </button>
        {isDirty && (
          <button type="button" onClick={() => setForm(null)} className="px-4 py-2 text-neutral-500 hover:text-neutral-700">
            Batal
          </button>
        )}
        {!allValid ? <span className="text-sm text-red-600">Nilai harus antara 0 dan 1.</span> : null}
        {update.isError ? <span className="text-sm text-red-600">{errMsg(update.error)}</span> : null}
        {update.isSuccess && !isDirty && <span className="text-sm text-green-600">Tersimpan ✓</span>}
      </div>

    </div>
  );
}

function ConfigField({
  label,
  hint,
  type,
  value,
  onChange,
  min,
  max,
  step,
}: {
  label: string;
  hint?: string;
  type: 'number' | 'boolean';
  value: number | boolean;
  onChange: (v: number | boolean) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <div className="bg-white border border-neutral-200 rounded-lg p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <label className="block text-sm font-medium text-neutral-900">{label}</label>
          {hint && <p className="text-xs text-neutral-500 mt-1">{hint}</p>}
        </div>
        <div>
          {type === 'number' && (
            <input
              type="number"
              value={value as number}
              onChange={(e) => onChange(parseFloat(e.target.value))}
              min={min}
              max={max}
              step={step}
              className="w-24 px-3 py-1.5 text-sm border border-neutral-200 rounded text-right focus:outline-none focus:border-brand-500"
            />
          )}
          {type === 'boolean' && (
            <button
              type="button"
              onClick={() => onChange(!value)}
              className={`w-11 h-6 rounded-full transition ${value ? 'bg-brand-500' : 'bg-neutral-300'}`}
            >
              <span
                className={`block w-5 h-5 bg-white rounded-full transition transform ${
                  value ? 'translate-x-5' : 'translate-x-0.5'
                }`}
              />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
//  Shared utility components
// ============================================================

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-xs min-w-0">
      <span className="text-neutral-500">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full px-2.5 py-1.5 text-sm border border-neutral-200 rounded-lg bg-white focus:outline-none focus:border-brand-500"
      >
        {children}
      </select>
    </label>
  );
}

function LoadingBlock() {
  return (
    <div className="flex items-center justify-center py-12 text-neutral-400">
      <Loader2 className="w-6 h-6 animate-spin" />
    </div>
  );
}
