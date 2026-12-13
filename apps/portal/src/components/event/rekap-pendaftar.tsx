'use client';

/**
 * Rekap pendaftar (2026-12) — kartu ringkasan untuk orang awam (total pendaftar,
 * kehadiran, rincian batal + cara hitung) dan pilihan kategori tamu. Dipakai di
 * detail event & Kehadiran ibadah. Data dari server (lib/event-rekap.ts).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';

/** NO_SHOW | SELF | ADMIN | TIADA | FORM_AUTO | FORM_ADMIN | null. */
export type BatalJenis = 'NO_SHOW' | 'MANDIRI' | 'ADMIN' | 'FORM_AUTO' | 'LAINNYA';
/** Rekap pendaftar dari server (lib/event-rekap.ts) — satu rumus dengan export PDF/Excel. */
export interface Rekap {
  totalPendaftar: number;
  belumHadir: number;
  hadir: number;
  hadirDaftar: number;
  hadirWalkIn: number;
  batal: Record<BatalJenis, number>;
  batalTotal: number;
  batalTidakDihitung: number;
  kuota: number | null;
  kehadiranDari: number;
  kehadiranDariLabel: 'kuota' | 'pendaftar';
  persenHadir: number | null;
  label: Record<BatalJenis, string>;
  keterangan: Record<BatalJenis, string>;
}
export const batalJenisOf = (r: string | null | undefined): BatalJenis =>
  r === 'NO_SHOW' ? 'NO_SHOW' : r === 'SELF' ? 'MANDIRI' : r === 'ADMIN' || r === 'FORM_ADMIN' || r === 'TIADA' ? 'ADMIN' : r === 'FORM_AUTO' ? 'FORM_AUTO' : 'LAINNYA';
export const BATAL_CHIP: Record<BatalJenis, { label: string; cls: string }> = {
  NO_SHOW: { label: 'Auto Ketidakhadiran', cls: 'bg-orange-100 text-orange-800' },
  MANDIRI: { label: 'Batal Mandiri', cls: 'bg-neutral-100 text-neutral-700' },
  ADMIN: { label: 'Dibatalkan Admin', cls: 'bg-red-100 text-red-700' },
  FORM_AUTO: { label: 'Otomatis (formulir)', cls: 'bg-amber-100 text-amber-800' },
  LAINNYA: { label: 'Batal (data lama)', cls: 'bg-neutral-100 text-neutral-500' },
};

// ============== Kategori tamu (Visitor / New Comer) ==============

/** Pilihan kategori tamu langsung di daftar (PATCH …/peserta/:id/tamu-kategori). */
export function TamuKategoriSelect({
  endpoint,
  nama,
  kategori,
  invalidate,
}: {
  /** PATCH { kategori } — event: /admin/event/:id/peserta/:pid/tamu-kategori; ibadah: /admin/reservasi/:id/tamu-kategori */
  endpoint: string;
  nama: string;
  kategori?: string | null;
  invalidate: unknown[];
}) {
  const qc = useQueryClient();
  const v = kategori === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR';
  const mut = useMutation({
    mutationFn: async (k: 'VISITOR' | 'NEW_COMER') =>
      apiClient.patch(endpoint, { kategori: k }),
    onSuccess: (_r, k) => {
      qc.invalidateQueries({ queryKey: invalidate });
      toast.success(`${nama}: ${k === 'NEW_COMER' ? 'New Comer' : 'Visitor'}`);
    },
    onError: (err: any) => toast.error(err.response?.data?.error?.message ?? 'Gagal mengubah kategori'),
  });
  return (
    <select
      value={v}
      disabled={mut.isPending}
      onChange={(ev) => mut.mutate(ev.target.value as 'VISITOR' | 'NEW_COMER')}
      onClick={(ev) => ev.stopPropagation()}
      title="Ubah kategori tamu"
      aria-label={`Kategori tamu ${nama}`}
      className={`shrink-0 text-[10px] leading-4 font-semibold rounded-full pl-1.5 pr-5 py-px border-0 cursor-pointer appearance-none bg-no-repeat bg-[length:10px] bg-[right_4px_center] disabled:opacity-60 ${
        v === 'NEW_COMER' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
      }`}
      style={{
        backgroundImage:
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='%23525252'%3E%3Cpath d='M5.5 7.5 10 12l4.5-4.5'/%3E%3C/svg%3E\")",
      }}
    >
      <option value="VISITOR">Visitor</option>
      <option value="NEW_COMER">New Comer</option>
    </select>
  );
}

// ============== Rekap pendaftar ==============

/**
 * Ringkasan untuk orang awam: total pendaftar, hadir & rincian batal, dengan
 * cara hitungnya. Angka sama dengan app ("N/kuota") & export PDF/Excel.
 */
export function RekapPendaftarCard({
  r,
  butuhKehadiran,
  kuotaLabel = 'kuota',
  daftarLabel = 'pendaftar',
}: {
  r: Rekap;
  butuhKehadiran: boolean;
  /** Event: 'kuota'; ibadah: 'kursi'. */
  kuotaLabel?: string;
  /** Event: 'pendaftar'; ibadah: 'reservasi'. */
  daftarLabel?: string;
}) {
  const f = (n: number) => n.toLocaleString('id-ID');
  const pct = (n: number, d: number) => (d > 0 ? Math.min(100, Math.round((n / d) * 100)) : 0);
  const pembanding = r.kuota ?? r.totalPendaftar;
  const batalRows = (['NO_SHOW', 'MANDIRI', 'ADMIN', 'FORM_AUTO', 'LAINNYA'] as const).filter(
    (k) => k === 'NO_SHOW' || k === 'MANDIRI' || k === 'ADMIN' || r.batal[k] > 0,
  );
  return (
    <div className="px-3 sm:px-6 py-4 border-b border-neutral-100 bg-gradient-to-br from-brand-50/60 to-white">
      <div className="grid gap-3 md:grid-cols-3">
        {/* Total pendaftar */}
        <div className="rounded-xl bg-white border border-neutral-200 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Total pendaftar</div>
          <div className="mt-0.5 text-2xl font-extrabold text-neutral-900 tabular-nums">
            {f(r.totalPendaftar)}
            {r.kuota ? <span className="text-sm font-semibold text-neutral-400"> / {f(r.kuota)} {kuotaLabel}</span> : null}
          </div>
          {r.kuota ? (
            <div className="h-1.5 mt-1.5 rounded-full bg-neutral-100 overflow-hidden">
              <div
                className={`h-full rounded-full ${r.totalPendaftar > r.kuota ? 'bg-red-500' : 'bg-gradient-to-r from-brand-500 to-brand-700'}`}
                style={{ width: `${pct(r.totalPendaftar, r.kuota)}%` }}
              />
            </div>
          ) : null}
          <p className="mt-1.5 text-[11px] leading-4 text-neutral-500">
            Angka yang tampil di app. Termasuk walk-in dan yang tidak datang (Auto Ketidakhadiran).
          </p>
        </div>
        {/* Hadir */}
        {butuhKehadiran ? (
          <div className="rounded-xl bg-white border border-neutral-200 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Kehadiran</div>
            <div className="mt-0.5 text-2xl font-extrabold text-green-700 tabular-nums">
              {f(r.hadir)}
              <span className="text-sm font-semibold text-neutral-400">
                {' '}
                / {f(pembanding)} {r.kuota ? kuotaLabel : 'pendaftar'}
              </span>
              {r.persenHadir != null ? <span className="ml-1 text-sm font-bold text-green-600">{r.persenHadir}%</span> : null}
            </div>
            <div className="h-1.5 mt-1.5 rounded-full bg-neutral-100 overflow-hidden">
              <div className="h-full rounded-full bg-green-500" style={{ width: `${pct(r.hadir, pembanding)}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-neutral-500">
              {f(r.hadirDaftar)} {daftarLabel} + {f(r.hadirWalkIn)} walk-in yang sudah check-in
              {r.belumHadir ? ` · ${f(r.belumHadir)} terdaftar belum hadir` : ''}.
            </p>
          </div>
        ) : null}
        {/* Batal */}
        <div className="rounded-xl bg-white border border-neutral-200 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Batal ({f(r.batalTotal)})</div>
          <ul className="mt-1 space-y-1">
            {batalRows.map((k) => (
              <li key={k} className="flex items-center justify-between gap-2 text-xs" title={r.keterangan[k]}>
                <span className={`px-1.5 py-px rounded-full font-semibold ${BATAL_CHIP[k].cls}`}>{r.label[k]}</span>
                <span className="font-bold tabular-nums text-neutral-800">
                  {f(r.batal[k])}
                  <span className="ml-1 text-[10px] font-medium text-neutral-400">{k === 'NO_SHOW' ? 'dihitung' : 'tidak dihitung'}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {/* Cara hitung — kalimat sederhana */}
      <p className="mt-3 text-xs leading-5 text-neutral-600">
        <span className="font-semibold text-neutral-800">Cara hitung: </span>
        Total pendaftar <b>{f(r.totalPendaftar)}</b> ={' '}
        {butuhKehadiran ? (
          <>
            {f(r.hadir)} hadir ({f(r.hadirDaftar)} {daftarLabel} + {f(r.hadirWalkIn)} walk-in) + {f(r.belumHadir)} belum hadir
          </>
        ) : (
          <>{f(r.belumHadir + r.hadir)} terdaftar</>
        )}{' '}
        + {f(r.batal.NO_SHOW)} tidak datang (Auto Ketidakhadiran).{' '}
        {r.batalTidakDihitung > 0
          ? `${f(r.batalTidakDihitung)} yang membatalkan sebelum acara (Batal Mandiri / Dibatalkan Admin) tidak dihitung.`
          : 'Batal Mandiri & Dibatalkan Admin tidak dihitung.'}
        {butuhKehadiran ? (
          <>
            {' '}
            Kehadiran {f(r.hadir)} dibanding {r.kuota ? `${kuotaLabel} ${f(r.kuota)}` : `total pendaftar ${f(r.totalPendaftar)}`}.
          </>
        ) : null}
      </p>
    </div>
  );
}

