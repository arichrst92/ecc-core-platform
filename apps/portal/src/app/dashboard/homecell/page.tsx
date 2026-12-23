'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { Trophy } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, FileText } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { LOKASI_CODE_LABEL, type LokasiIssueCode } from '@/components/homecell/lokasi-issue';
import { CrudPage } from '@/components/crud/crud-page';
import { MyPendingChanges } from '@/components/homecell/change-request-bits';
import { ATTENDANCE_TIER_CLASS, homecellResource } from '@/lib/resources/homecell-config';
import { apiClient } from '@/lib/api-client';
import { usePersistentState } from '@/lib/use-persistent-state';
import {
  HomecellFilterBar,
  defaultHomecellFilter,
  toHomecellQueryParams,
  type HomecellFilterState,
} from '@/components/homecell/homecell-filter-bar';

function HomecellInner() {
  const sp = useSearchParams();
  // Link dari halaman cabang / area (?cabangId= / ?areaId=) jadi nilai awal filter.
  // Filter disimpan per tab → tetap terisi saat kembali dari detail homecell.
  const [filter, setFilter] = usePersistentState<HomecellFilterState>(
    'homecell:filter',
    () => ({
      ...defaultHomecellFilter,
      cabangId: sp.get('cabangId') ?? '',
      areaId: sp.get('areaId') ?? '',
      lokasi: sp.get('lokasi') === 'bermasalah' || sp.get('lokasi') === 'belum' ? (sp.get('lokasi') as 'bermasalah' | 'belum') : '',
    }),
    { skipRestore: sp.has('cabangId') || sp.has('areaId') || sp.has('lokasi') },
  );
  const extraParams = toHomecellQueryParams(filter);
  // Ringkasan titik lokasi bermasalah (mengikuti filter cabang/zona/status, tanpa filter lokasi).
  const { lokasi: _lokasi, ...summaryParams } = extraParams;
  const lokasiQ = useQuery({
    queryKey: ['homecell', 'lokasi-summary', summaryParams],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { serius: number; belum: number; byCode: Partial<Record<LokasiIssueCode, number>> } }>(
          '/admin/homecell/lokasi-summary',
          { params: summaryParams },
        )
      ).data.data,
    staleTime: 60_000,
  });
  const lokasiSum = lokasiQ.data;

  async function exportPdf() {
    const qs = new URLSearchParams({ format: 'pdf' });
    Object.entries(extraParams).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    // Buka tab dulu (sync) supaya tidak diblok popup blocker, lalu isi URL.
    const win = window.open('', '_blank');
    try {
      const res = await apiClient.get(`/admin/homecell/export?${qs.toString()}`, {
        responseType: 'blob',
        timeout: 120_000,
      });
      const url = URL.createObjectURL(res.data as Blob);
      if (win) win.location.href = url;
      else window.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 20_000);
    } catch (e) {
      if (win) win.close();
      // eslint-disable-next-line no-console
      console.error('[homecell export] failed', e);
      alert('Gagal export. Cek console untuk detail.');
    }
  }

  return (
    <div>
      <div className="flex flex-wrap justify-stretch sm:justify-end mb-3 -mt-2 gap-2">
        <button
          onClick={exportPdf}
          className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-3 py-1.5 text-sm font-medium text-rose-700 hover:bg-rose-50 rounded-lg border border-rose-200"
          title="Laporan homecell + anggota & kehadiran terakhir (sesuai filter). Ctrl/Cmd+P untuk simpan PDF."
        >
          <FileText className="w-4 h-4" />
          Export PDF
        </button>
      </div>
      <HomecellFilterBar value={filter} onChange={setFilter} />
      {lokasiSum && (lokasiSum.serius > 0 || lokasiSum.belum > 0) ? (
        <div
          className={`mb-3 rounded-lg border px-3 py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1 ${
            lokasiSum.serius > 0 ? 'bg-red-50 border-red-200 text-red-900' : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-0 basis-60">
            {lokasiSum.serius > 0 ? (
              <>
                <b>{lokasiSum.serius} homecell</b> titik lokasinya salah tampil di peta (
                {(['TITIK_BAWAAN', 'LINTANG_TERBALIK', 'JAUH_DARI_CABANG'] as const)
                  .filter((c) => lokasiSum.byCode[c])
                  .map((c) => `${lokasiSum.byCode[c]} ${LOKASI_CODE_LABEL[c]}`)
                  .join(', ')}
                ).{' '}
              </>
            ) : null}
            {lokasiSum.belum > 0 ? (
              <>
                <b>{lokasiSum.belum} homecell</b> belum punya titik (
                {(['BELUM_ADA_LOKASI', 'LINK_TIDAK_TERBACA'] as const)
                  .filter((c) => lokasiSum.byCode[c])
                  .map((c) => `${lokasiSum.byCode[c]} ${LOKASI_CODE_LABEL[c]}`)
                  .join(', ')}
                ) — tidak tampil di peta & "Homecell terdekat".
              </>
            ) : null}
          </span>
          {lokasiSum.serius > 0 && filter.lokasi !== 'bermasalah' && (
            <button
              type="button"
              onClick={() => setFilter({ ...filter, lokasi: 'bermasalah' })}
              className="px-2.5 py-1 rounded-md bg-white border border-red-300 text-red-700 text-xs font-semibold hover:bg-red-100"
            >
              Tampilkan yang bermasalah
            </button>
          )}
          {lokasiSum.belum > 0 && filter.lokasi !== 'belum' && (
            <button
              type="button"
              onClick={() => setFilter({ ...filter, lokasi: 'belum' })}
              className="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-800 text-xs font-semibold hover:bg-amber-100"
            >
              Tampilkan yang belum ada titik
            </button>
          )}
          {filter.lokasi ? (
            <button type="button" onClick={() => setFilter({ ...filter, lokasi: '' })} className="text-xs underline">
              Tampilkan semua
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500 mb-3">
        <span className="font-medium">Indikator rata² hadir:</span>
        <span className={`px-2 py-0.5 rounded-full font-semibold ${ATTENDANCE_TIER_CLASS.merah}`}>0–25%</span>
        <span className={`px-2 py-0.5 rounded-full font-semibold ${ATTENDANCE_TIER_CLASS.oranye}`}>26–50%</span>
        <span className={`px-2 py-0.5 rounded-full font-semibold ${ATTENDANCE_TIER_CLASS.kuning}`}>51–75%</span>
        <span className={`px-2 py-0.5 rounded-full font-semibold ${ATTENDANCE_TIER_CLASS.hijau}`}>76–100%</span>
      </div>
      <div className="flex justify-end mb-3">
        <Link
          href="/dashboard/leaderboard-homecell?type=homecell"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-gradient-to-br from-brand-500 to-brand-700 shadow-sm hover:opacity-95"
        >
          <Trophy className="w-4 h-4" /> Leaderboard Homecell
        </Link>
      </div>
      <MyPendingChanges entity="HOMECELL" />
      <CrudPage config={homecellResource} extraParams={extraParams} />
    </div>
  );
}

export default function HomecellPage() {
  return (
    <Suspense fallback={null}>
      <HomecellInner />
    </Suspense>
  );
}
