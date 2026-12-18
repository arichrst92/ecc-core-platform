'use client';

/**
 * Aksi massal di daftar Jemaat (Portal): Aktifkan / Nonaktifkan / Hapus permanen.
 *
 * Alur: centang baris (atau "pilih semua sesuai filter" di header tabel) →
 * tombol aksi → popup daftar jemaat terpilih (POST /admin/jemaat/bulk/preview)
 * → konfirmasi + peringatan + master password (sama dengan Credential) →
 * POST /admin/jemaat/bulk/apply (header X-Credential-Master).
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Power,
  PowerOff,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '@/lib/api-client';
import { useMenuAccess } from '@/lib/use-menu-access';
import type { BulkContext, BulkSelection } from '@/components/crud/crud-page';

type Action = 'AKTIF' | 'NONAKTIF' | 'HAPUS';

interface PreviewRow {
  id: string;
  kode: string | null;
  namaLengkap: string;
  isActive: boolean;
  isTamu: boolean;
  cabang: string | null;
  punyaAkun: boolean;
  dilewati: string | null;
}

interface ApplyResult {
  action: Action;
  berhasil: number;
  gagal: { id: string; nama: string; alasan: string }[];
  dilewati: { id: string; alasan: string }[];
}

const errMsg = (e: unknown, fb = 'Gagal') =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fb;

const ACTION_META: Record<Action, { label: string; verb: string; icon: typeof Power; btn: string }> = {
  AKTIF: { label: 'Aktifkan', verb: 'diaktifkan', icon: Power, btn: 'bg-emerald-600 hover:bg-emerald-700' },
  NONAKTIF: { label: 'Nonaktifkan', verb: 'dinonaktifkan', icon: PowerOff, btn: 'bg-amber-600 hover:bg-amber-700' },
  HAPUS: { label: 'Hapus permanen', verb: 'dihapus permanen', icon: Trash2, btn: 'bg-red-600 hover:bg-red-700' },
};

export function JemaatBulkBar({ ctx }: { ctx: BulkContext }) {
  const canWrite = useMenuAccess('jemaat', 'write');
  const canDelete = useMenuAccess('jemaat', 'delete');
  const [action, setAction] = useState<Action | null>(null);

  return (
    <>
      <div className="sticky top-0 z-40 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 text-sm shadow-sm">
        <span className="font-medium text-brand-800">
          {ctx.count.toLocaleString('id-ID')} jemaat dipilih
          {ctx.selection.mode === 'all' ? <span className="font-normal text-brand-700"> (semua sesuai filter)</span> : null}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {canWrite ? (
            <>
              <BarButton action="AKTIF" onClick={() => setAction('AKTIF')} />
              <BarButton action="NONAKTIF" onClick={() => setAction('NONAKTIF')} />
            </>
          ) : null}
          {canDelete ? <BarButton action="HAPUS" onClick={() => setAction('HAPUS')} /> : null}
          <button
            onClick={ctx.clear}
            className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-neutral-600 hover:bg-white"
          >
            <X className="h-3.5 w-3.5" /> Batal pilih
          </button>
        </div>
        {!canWrite && !canDelete ? (
          <p className="w-full text-xs text-neutral-500">Anda tidak punya akses ubah / hapus di menu Jemaat.</p>
        ) : null}
      </div>
      {action ? (
        <BulkModal
          action={action}
          selection={ctx.selection}
          query={ctx.query}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            ctx.clear();
          }}
        />
      ) : null}
    </>
  );
}

function BarButton({ action, onClick }: { action: Action; onClick: () => void }) {
  const m = ACTION_META[action];
  const Icon = m.icon;
  return (
    <button
      onClick={onClick}
      className={clsx(
        'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium',
        action === 'HAPUS'
          ? 'border border-red-200 bg-white text-red-700 hover:bg-red-50'
          : action === 'NONAKTIF'
            ? 'border border-amber-200 bg-white text-amber-700 hover:bg-amber-50'
            : 'border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50',
      )}
    >
      <Icon className="h-3.5 w-3.5" /> {m.label}
    </button>
  );
}

function BulkModal({
  action,
  selection,
  query,
  onClose,
  onDone,
}: {
  action: Action;
  selection: BulkSelection;
  query: Record<string, string>;
  onClose: () => void;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const meta = ACTION_META[action];
  const [checked, setChecked] = useState(false);
  const [typed, setTyped] = useState('');
  const [master, setMaster] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [result, setResult] = useState<ApplyResult | null>(null);

  const preview = useQuery({
    queryKey: ['jemaat-bulk-preview', selection, query],
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const body =
        selection.mode === 'all'
          ? { all: true, query, exclude: selection.exclude }
          : { ids: selection.ids };
      const res = await apiClient.post<{ data: { total: number; max: number; rows: PreviewRow[] } }>(
        '/admin/jemaat/bulk/preview',
        body,
      );
      return res.data.data;
    },
    retry: false,
  });

  const rows = preview.data?.rows ?? [];
  const { proses, dilewati, tidakBerubah } = useMemo(() => {
    const proses: PreviewRow[] = [];
    const dilewati: PreviewRow[] = [];
    let tidakBerubah = 0;
    for (const r of rows) {
      if (r.dilewati) dilewati.push(r);
      else {
        proses.push(r);
        if ((action === 'AKTIF' && r.isActive) || (action === 'NONAKTIF' && !r.isActive)) tidakBerubah++;
      }
    }
    return { proses, dilewati, tidakBerubah };
  }, [rows, action]);
  const punyaAkun = proses.filter((r) => r.punyaAkun).length;

  const apply = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{ data: ApplyResult }>(
        '/admin/jemaat/bulk/apply',
        { action, ids: proses.map((r) => r.id) },
        { headers: { 'X-Credential-Master': master } },
      );
      return res.data.data;
    },
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ['jemaat'] });
      toast.success(`${r.berhasil} jemaat ${meta.verb}`);
    },
    onError: (e) => {
      const code = (e as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code;
      if (code === 'MASTER_ACCESS_REQUIRED') toast.error('Master password salah');
      else toast.error(errMsg(e));
    },
  });

  const needTyped = action === 'HAPUS' ? 'HAPUS' : null;
  const ready =
    !preview.isLoading &&
    proses.length > 0 &&
    checked &&
    master.length >= 8 &&
    (!needTyped || typed.trim().toUpperCase() === needTyped);

  const busy = apply.isPending;
  const close = () => {
    if (busy) return;
    if (result) onDone();
    else onClose();
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" onClick={close} />
      <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
        <div className="pointer-events-auto flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
          {/* Header */}
          <div
            className={clsx(
              'flex items-start gap-3 border-b p-4 sm:p-5',
              action === 'HAPUS' ? 'border-red-100 bg-red-50' : action === 'NONAKTIF' ? 'border-amber-100 bg-amber-50' : 'border-emerald-100 bg-emerald-50',
            )}
          >
            <div
              className={clsx(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white',
                action === 'HAPUS' ? 'bg-red-600' : action === 'NONAKTIF' ? 'bg-amber-500' : 'bg-emerald-600',
              )}
            >
              {action === 'HAPUS' ? <ShieldAlert className="h-5 w-5" /> : <meta.icon className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-lg font-semibold text-neutral-900">{meta.label} jemaat</h3>
              <p className="mt-0.5 text-sm text-neutral-600">
                {preview.isLoading
                  ? 'Memuat daftar jemaat terpilih…'
                  : `${proses.length.toLocaleString('id-ID')} jemaat akan ${meta.verb}.`}
              </p>
            </div>
            <button onClick={close} disabled={busy} className="rounded p-1 hover:bg-white/60 disabled:opacity-40">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            {result ? (
              <ResultView result={result} action={action} rows={rows} />
            ) : preview.isLoading ? (
              <div className="flex justify-center py-12 text-neutral-400">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : preview.isError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {errMsg(preview.error, 'Gagal memuat daftar jemaat.')}
              </div>
            ) : (
              <>
                {/* Peringatan */}
                <Warning action={action} punyaAkun={punyaAkun} tidakBerubah={tidakBerubah} />

                {/* Daftar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-xs text-neutral-500">
                    <span>Jemaat terpilih ({rows.length.toLocaleString('id-ID')})</span>
                    {dilewati.length ? (
                      <span className="text-neutral-600">{dilewati.length} dilewati (dilindungi)</span>
                    ) : null}
                  </div>
                  <div className="max-h-64 overflow-y-auto rounded-lg border border-neutral-200 divide-y divide-neutral-100">
                    {rows.map((r) => (
                      <div
                        key={r.id}
                        className={clsx('flex items-center gap-2 px-3 py-2 text-sm', r.dilewati && 'bg-neutral-50 text-neutral-400')}
                      >
                        <div className="min-w-0 flex-1">
                          <div className={clsx('truncate font-medium', r.dilewati ? 'line-through' : 'text-neutral-900')}>
                            {r.namaLengkap}
                          </div>
                          <div className="truncate text-xs text-neutral-500">
                            {[r.kode, r.cabang, r.isTamu ? 'Tamu' : null, r.punyaAkun ? 'Punya akun login' : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        {r.dilewati ? (
                          <span className="shrink-0 rounded-full bg-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600">
                            {r.dilewati}
                          </span>
                        ) : (
                          <span
                            className={clsx(
                              'shrink-0 rounded-full px-2 py-0.5 text-[11px]',
                              r.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-600',
                            )}
                          >
                            {r.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Konfirmasi */}
                {proses.length ? (
                  <div className="mt-4 space-y-3">
                    <label className="flex items-start gap-2 text-sm text-neutral-700">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setChecked(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-brand-600"
                      />
                      <span>
                        Saya sudah memeriksa daftar di atas dan yakin {proses.length.toLocaleString('id-ID')} jemaat ini akan{' '}
                        {meta.verb}.
                      </span>
                    </label>
                    {needTyped ? (
                      <div>
                        <label className="text-xs font-medium text-neutral-700">
                          Ketik <span className="font-mono font-bold text-red-700">{needTyped}</span> untuk konfirmasi
                        </label>
                        <input
                          value={typed}
                          onChange={(e) => setTyped(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-mono outline-none focus:ring-2 focus:ring-red-500"
                          placeholder={needTyped}
                          autoComplete="off"
                        />
                      </div>
                    ) : null}
                    <div>
                      <label className="flex items-center gap-1 text-xs font-medium text-neutral-700">
                        <KeyRound className="h-3.5 w-3.5" /> Master password
                      </label>
                      <div className="mt-1 flex items-center rounded-lg border border-neutral-300 focus-within:ring-2 focus-within:ring-brand-500">
                        <input
                          type={showPwd ? 'text' : 'password'}
                          value={master}
                          onChange={(e) => setMaster(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && ready && !busy) apply.mutate();
                          }}
                          className="flex-1 rounded-lg px-3 py-2 text-sm outline-none"
                          placeholder="Master password (sama dengan Credential)"
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPwd((v) => !v)}
                          className="px-3 text-neutral-500 hover:text-neutral-700"
                          title={showPwd ? 'Sembunyikan' : 'Tampilkan'}
                        >
                          {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-neutral-500">Tidak ada jemaat yang bisa diproses.</p>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap justify-end gap-2 border-t border-neutral-100 p-3 sm:p-4">
            {result ? (
              <button onClick={onDone} className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600">
                Selesai
              </button>
            ) : (
              <>
                <button
                  onClick={onClose}
                  disabled={busy}
                  className="rounded-lg border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-50 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  onClick={() => apply.mutate()}
                  disabled={!ready || busy}
                  className={clsx(
                    'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50',
                    meta.btn,
                  )}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <meta.icon className="h-4 w-4" />}
                  {meta.label} {proses.length ? proses.length.toLocaleString('id-ID') : ''} jemaat
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function Warning({ action, punyaAkun, tidakBerubah }: { action: Action; punyaAkun: number; tidakBerubah: number }) {
  if (action === 'HAPUS') {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        <div className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="h-4 w-4" /> Hapus permanen tidak bisa dibatalkan
        </div>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs">
          <li>Data jemaat dihapus dari database, termasuk akun login Els App / Portal{punyaAkun ? ` (${punyaAkun} punya akun)` : ''} dan data yang melekat padanya.</li>
          <li>Jemaat yang masih dipakai di data lain (mis. transaksi, jadwal) <b>gagal dihapus</b> dan dilaporkan — nonaktifkan saja.</li>
          <li>Bila ragu, pilih <b>Nonaktifkan</b> (bisa diaktifkan lagi) atau Export Excel dulu sebagai cadangan.</li>
        </ul>
      </div>
    );
  }
  if (action === 'NONAKTIF') {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        <div className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="h-4 w-4" /> Jemaat nonaktif tidak bisa memakai Els App
        </div>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs">
          <li>Yang sedang login{punyaAkun ? ` (${punyaAkun} punya akun)` : ''} akan dikeluarkan otomatis.</li>
          <li>Data tetap tersimpan dan bisa diaktifkan lagi kapan saja.</li>
          {tidakBerubah ? <li>{tidakBerubah} jemaat sudah nonaktif — tidak berubah.</li> : null}
        </ul>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
      <div className="flex items-center gap-2 font-semibold">
        <CheckCircle2 className="h-4 w-4" /> Jemaat bisa memakai Els App lagi
      </div>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs">
        <li>Jemaat yang diaktifkan bisa login dan muncul lagi di daftar aktif.</li>
        {tidakBerubah ? <li>{tidakBerubah} jemaat sudah aktif — tidak berubah.</li> : null}
      </ul>
    </div>
  );
}

function ResultView({ result, action, rows }: { result: ApplyResult; action: Action; rows: PreviewRow[] }) {
  const nama = (id: string) => rows.find((r) => r.id === id)?.namaLengkap ?? id;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">
        <CheckCircle2 className="h-5 w-5" />
        <span>
          <b>{result.berhasil.toLocaleString('id-ID')}</b> jemaat berhasil {ACTION_META[action].verb}.
        </span>
      </div>
      {result.gagal.length ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3">
          <div className="font-semibold text-red-800">{result.gagal.length} gagal</div>
          <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto text-xs text-red-700">
            {result.gagal.map((g) => (
              <li key={g.id}>
                <b>{g.nama}</b> — {g.alasan}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result.dilewati.length ? (
        <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
          <div className="font-semibold text-neutral-700">{result.dilewati.length} dilewati</div>
          <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto text-xs text-neutral-600">
            {result.dilewati.map((d) => (
              <li key={d.id}>
                {nama(d.id)} — {d.alasan}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
