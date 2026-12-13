'use client';

/**
 * Laporan Event — terdaftar vs hadir per event, cara check-in, tamu.
 * API: /admin/report/event
 */
import { ReviewReportCard, type ReviewItem, type ReviewSummary } from '@/components/reviews/review-panel';

type ReviewReport = { overall: ReviewSummary; perItem: (ReviewSummary & { key: string; label: string })[]; comments: ReviewItem[] };
import { useState } from 'react';
import { usePersistentState } from '@/lib/use-persistent-state';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Loader2, UserPlus, LayoutDashboard, CalendarDays, CalendarCheck, Wallet, Star } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { PersonaTabs, type PersonaTab } from '@/components/ui/persona-tabs';
import { EventAttendanceCard, EventCompare, EventExecCards, EventGuestJourneyCard, EventMoneyCard, rupiah, type EventExec, type EventMoney } from '@/components/report/event-exec';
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

type EvTab = 'ringkasan' | 'event' | 'kehadiran' | 'keuangan' | 'tamu' | 'ulasan';

interface EventReport {
  period: { from: string; to: string; label: string } | null;
  summary: {
    event: number;
    terdaftar: number;
    hadir: number;
    batal: number;
    /** 2026-12: rincian batal & walk-in; % hadir dibanding kuota (tanpa kuota: total pendaftar). */
    batalRincian?: { NO_SHOW: number; MANDIRI: number; ADMIN: number; FORM_AUTO: number; LAINNYA: number };
    hadirWalkIn?: number;
    basisHadir?: number;
    persenHadir: number | null;
    /** Server baru: event tanpa absensi / belum mulai (tidak dihitung di % hadir). */
    eventTanpaPersen?: number;
    tamuTerdaftar: number;
    tamuHadir: number;
    tamuUnik: number;
    tamuKategori?: { VISITOR: number; NEW_COMER: number; BELUM?: number };
    methods: MethodCount;
  };
  events: {
    eventId: string;
    judul: string;
    tanggalMulai: string;
    cabang: string | null;
    butuhKehadiran: boolean;
    allowSelfCheckin: boolean;
    quotaPeserta: number | null;
    terdaftar: number;
    batal: number;
    batalRincian?: { NO_SHOW: number; MANDIRI: number; ADMIN: number; FORM_AUTO: number; LAINNYA: number };
    hadir: number;
    hadirWalkIn?: number;
    persenHadir: number | null;
    tamuTerdaftar: number;
    tamuHadir: number;
    ratingAvg?: number | null;
    ratingCount?: number;
    methods: MethodCount;
    /** Server baru (opsional). */
    kuotaPersen?: number | null;
    tidakDatang?: number | null;
    batalOtomatis?: number;
    pelayan?: number;
    pelayanHadir?: number;
    /** Hadir (check-in) + pelayan yang tidak check-in. */
    totalDiLokasi?: number;
    uang?: EventMoney | null;
  }[];
  exec?: EventExec;
  reviews?: ReviewReport;
  guests: {
    eventId: string;
    eventJudul: string;
    id: string;
    namaLengkap: string;
    noHp: string | null;
    status: string;
    inviter: string | null;
    walkIn: boolean;
    kategori?: 'VISITOR' | 'NEW_COMER';
  }[];
}

const KATEGORI_TAMU: Record<string, { label: string; cls: string }> = {
  NEW_COMER: { label: 'New Comer', cls: 'bg-emerald-100 text-emerald-800' },
  VISITOR: { label: 'Visitor', cls: 'bg-sky-100 text-sky-800' },
};

const STATUS_LABEL: Record<string, string> = {
  DAFTAR: 'Daftar',
  MENUNGGU_VERIFIKASI: 'Menunggu verifikasi',
  BAYAR: 'Bayar',
  HADIR: 'Hadir',
};

export default function LaporanEventPage() {
  const [cabangId, setCabangId] = usePersistentState('laporan-event:cabangId', '');
  const [period, setPeriod] = usePersistentState<PeriodState>('laporan-event:period', { periode: 'last_30d', from: '', to: '' });
  // Satu event (opsional) — laporan & export lengkap event itu (daftar peserta, pembayaran).
  const [eventId, setEventId] = useState('');
  const [tab, setTab] = usePersistentState<EvTab>('laporan-event:tab', 'ringkasan');
  const cabangQ = useCabangOptions();
  const baseParams = { cabangId: cabangId || undefined, ...periodParams(period) };
  const params = { ...baseParams, eventId: eventId || undefined };
  // Pilihan event = event di cabang & periode terpilih (query tanpa eventId).
  const optsQ = useQuery({
    queryKey: ['report', 'event', baseParams],
    queryFn: async () => (await apiClient.get<{ data: EventReport }>('/admin/report/event', { params: baseParams })).data.data,
    placeholderData: (p) => p,
  });
  const eventOpts = optsQ.data?.events ?? [];
  const q = useQuery({
    queryKey: ['report', 'event', params],
    queryFn: async () => (await apiClient.get<{ data: EventReport }>('/admin/report/event', { params })).data.data,
    placeholderData: (p) => p,
  });
  const d = q.data;
  const evTabs: PersonaTab<EvTab>[] = [
    { key: 'ringkasan', label: 'Ringkasan', Icon: LayoutDashboard },
    { key: 'event', label: 'Per Event', Icon: CalendarDays, badge: d?.events.length ?? null },
    { key: 'kehadiran', label: 'Kehadiran', Icon: CalendarCheck },
    { key: 'keuangan', label: 'Keuangan', Icon: Wallet },
    { key: 'tamu', label: 'Tamu', Icon: UserPlus, badge: d?.guests.length ?? null },
    { key: 'ulasan', label: 'Ulasan', Icon: Star, badge: d?.reviews?.overall.count ?? null },
  ];
  const curTab: EvTab = evTabs.some((t) => t.key === tab) ? tab : 'ringkasan';

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-2xl font-bold text-neutral-900 flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-brand-500" /> Laporan Event
          </h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Peserta terdaftar vs hadir, tamu, dan cara check-in.{' '}
            {d?.period ? `${d.period.label ? `${d.period.label} · ` : ''}${fmtTgl(d.period.from)} – ${fmtTgl(d.period.to)}` : ''}
          </p>
        </div>
        <ExportButtons
          endpoint="/admin/report/event/export"
          params={params}
          filename={eventId ? `laporan-event-${(eventOpts.find((x) => x.eventId === eventId)?.judul ?? 'event').toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : `laporan-event-${d?.period?.from ?? ''}`}
        />
      </div>

      <FilterCard>
        <Field label="Cabang">
          <select
            value={cabangId}
            onChange={(e) => {
              setCabangId(e.target.value);
              setEventId('');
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
        <PeriodFields
          value={period}
          onChange={(v) => {
            setPeriod(v);
            setEventId('');
          }}
        />
        <Field label="Event">
          <select value={eventId} onChange={(e) => setEventId(e.target.value)} className={`${selectCls} max-w-full sm:max-w-xs`}>
            <option value="">Semua event di periode ini</option>
            {eventOpts.map((ev) => (
              <option key={ev.eventId} value={ev.eventId}>
                {fmtTgl(String(ev.tanggalMulai).slice(0, 10))} · {ev.judul}
              </option>
            ))}
          </select>
        </Field>
      </FilterCard>
      {eventId ? (
        <p className="text-xs text-neutral-500 -mt-2">
          Export untuk satu event berisi daftar lengkap peserta (kontak, status, jam hadir, cara check-in, pembayaran) & ulasan.
        </p>
      ) : null}

      {q.isLoading || !d ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-neutral-400" />
        </div>
      ) : (
        <>
          <PersonaTabs sticky items={evTabs} value={curTab} onChange={setTab} />

          {curTab === 'ringkasan' ? (
            <div className="space-y-4">
              {d.exec ? <EventCompare x={d.exec} s={d.summary} /> : null}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                <StatCard label="Event" value={d.summary.event} />
                <StatCard
                  label="Total pendaftar"
                  value={d.summary.terdaftar}
                  hint={
                    d.summary.batalRincian
                      ? `termasuk walk-in & ${d.summary.batalRincian.NO_SHOW} tidak datang · ${d.summary.batal - d.summary.batalRincian.NO_SHOW} batal mandiri/admin tidak dihitung`
                      : d.summary.batal
                        ? `${d.summary.batal} batal`
                        : undefined
                  }
                />
                <StatCard
                  label="Hadir"
                  value={d.summary.hadir}
                  hint={d.summary.hadirWalkIn != null ? `${d.summary.hadir - d.summary.hadirWalkIn} pendaftar + ${d.summary.hadirWalkIn} walk-in` : undefined}
                />
                <StatCard
                  label="Tingkat kehadiran"
                  value={d.summary.persenHadir != null ? `${d.summary.persenHadir}%` : '—'}
                  hint={[
                    d.summary.basisHadir != null ? `${d.summary.hadir} hadir dibanding ${d.summary.basisHadir} kuota (event tanpa kuota: pendaftar)` : null,
                    d.summary.eventTanpaPersen ? `${d.summary.eventTanpaPersen} event tanpa absensi / belum mulai tidak dihitung` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined}
                />
                <StatCard label="Tamu hadir" value={d.summary.tamuHadir} hint={`${d.summary.tamuTerdaftar} tamu terdaftar`} accent="tamu" />
                <StatCard
                  label="Tamu unik"
                  value={d.summary.tamuUnik}
                  accent="tamu"
                  hint={d.summary.tamuKategori ? `New Comer ${d.summary.tamuKategori.NEW_COMER} · Visitor ${d.summary.tamuKategori.VISITOR}` : undefined}
                />
              </div>
              {d.exec ? <EventExecCards x={d.exec} persenHadir={d.summary.persenHadir} batal={d.summary.batalRincian} /> : null}
            </div>
          ) : null}

          {curTab === 'event' ? (
            <div className="space-y-4">
              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
                  <h2 className="font-semibold text-neutral-900">Per event ({d.events.length})</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="text-left px-4 py-2 font-medium">Tanggal</th>
                        <th className="text-left px-4 py-2 font-medium">Event</th>
                        <th className="text-left px-4 py-2 font-medium w-56">Hadir / kuota</th>
                        <th className="text-right px-4 py-2 font-medium">%</th>
                        <th className="text-right px-4 py-2 font-medium">Tamu</th>
                        <th className="text-right px-4 py-2 font-medium">Batal</th>
                        {d.exec ? (
                          <>
                            <th className="text-right px-4 py-2 font-medium">Tidak datang</th>
                            <th className="text-right px-4 py-2 font-medium">Kuota</th>
                            <th className="text-right px-4 py-2 font-medium">Pelayan</th>
                            <th className="text-right px-4 py-2 font-medium">Diterima</th>
                          </>
                        ) : null}
                        <th className="text-right px-4 py-2 font-medium">Rating</th>
                        <th className="text-left px-4 py-2 font-medium">Cara check-in</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {d.events.map((e) => (
                        <tr key={e.eventId}>
                          <td className="px-4 py-2 whitespace-nowrap">{fmtTgl(e.tanggalMulai.slice(0, 10))}</td>
                          <td className="px-4 py-2">
                            <Link href={`/dashboard/event/${e.eventId}`} className="font-medium hover:text-brand-600 hover:underline">
                              {e.judul}
                            </Link>
                            <div className="text-[11px] text-neutral-400">
                              {[e.cabang ?? 'Global', e.butuhKehadiran ? null : 'tanpa absensi', e.allowSelfCheckin ? 'self check-in' : null]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </td>
                          <td className="px-4 py-2">
                            {/* Bar dibanding kuota (tanpa kuota: total pendaftar). Abu-abu = pendaftar, oranye = hadir. */}
                            {(() => {
                              const basis = e.quotaPeserta || e.terdaftar;
                              const w = (n: number) => (basis ? Math.min(100, (n / basis) * 100) : 0);
                              return (
                                <div className="relative h-2.5 bg-neutral-100 rounded-full overflow-hidden" title={`${e.hadir} hadir · ${e.terdaftar} pendaftar${e.quotaPeserta ? ` · kuota ${e.quotaPeserta}` : ''}`}>
                                  <div className="absolute inset-y-0 left-0 bg-neutral-300 rounded-full" style={{ width: `${w(e.terdaftar)}%` }} />
                                  <div className="absolute inset-y-0 left-0 bg-brand-500 rounded-full" style={{ width: `${w(e.hadir)}%` }} />
                                </div>
                              );
                            })()}
                            <div className="text-[11px] text-neutral-500 mt-0.5">
                              {e.hadir} hadir{e.hadirWalkIn ? ` (${e.hadirWalkIn} walk-in)` : ''} · {e.terdaftar} pendaftar
                              {e.quotaPeserta ? ` · kuota ${e.quotaPeserta}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-2 text-right font-semibold">{e.persenHadir != null ? `${e.persenHadir}%` : '—'}</td>
                          <td className="px-4 py-2 text-right text-violet-700">
                            {e.tamuHadir}/{e.tamuTerdaftar}
                          </td>
                          <td
                            className="px-4 py-2 text-right text-neutral-500"
                            title={e.batalRincian ? `Auto Ketidakhadiran ${e.batalRincian.NO_SHOW} · Batal Mandiri ${e.batalRincian.MANDIRI} · Dibatalkan Admin ${e.batalRincian.ADMIN}` : undefined}
                          >
                            {e.batal || ''}
                            {e.batal && e.batalRincian ? (
                              <div className="text-[10px] leading-3 text-neutral-400 whitespace-nowrap">
                                {e.batalRincian.NO_SHOW} tdk hadir · {e.batalRincian.MANDIRI} mandiri · {e.batalRincian.ADMIN} admin
                              </div>
                            ) : null}
                          </td>
                          {d.exec ? (
                            <>
                              <td className="px-4 py-2 text-right text-red-600" title={e.batalOtomatis ? `${e.batalOtomatis} dibatalkan otomatis karena tidak check-in` : undefined}>
                                {e.tidakDatang ? e.tidakDatang : ''}
                              </td>
                              <td className="px-4 py-2 text-right">{e.kuotaPersen != null ? `${e.kuotaPersen.toLocaleString('id-ID')}%` : ''}</td>
                              <td className="px-4 py-2 text-right text-teal-700" title={e.pelayan ? `${e.pelayan} pelayan (dihitung hadir) · total di lokasi ${e.totalDiLokasi ?? e.hadir}` : undefined}>
                                {e.pelayan || ''}
                              </td>
                              <td className="px-4 py-2 text-right whitespace-nowrap">
                                {e.uang && e.uang.diterima + e.uang.donasiTambahan ? rupiah(e.uang.diterima + e.uang.donasiTambahan) : ''}
                                {e.uang?.menunggu ? <div className="text-[10px] text-amber-700">+{rupiah(e.uang.menunggu)} menunggu</div> : null}
                              </td>
                            </>
                          ) : null}
                          <td className="px-4 py-2 text-right whitespace-nowrap">
                            {e.ratingAvg != null ? (
                              <span className="font-semibold text-amber-600">{e.ratingAvg}★ <span className="text-[11px] text-neutral-400 font-normal">({e.ratingCount})</span></span>
                            ) : (
                              <span className="text-neutral-300">—</span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <MethodInline methods={e.methods} />
                          </td>
                        </tr>
                      ))}
                      {d.events.length === 0 ? (
                        <tr>
                          <td colSpan={d.exec ? 12 : 8} className="text-center text-neutral-400 py-8">
                            Tidak ada event di periode ini.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {curTab === 'kehadiran' ? (
            <div className="space-y-4">
              {d.exec ? <EventAttendanceCard x={d.exec} persenHadir={d.summary.persenHadir} batal={d.summary.batalRincian} /> : null}
              <div className="bg-white border border-neutral-200 rounded-xl p-4">
                <h2 className="font-semibold text-neutral-900 mb-3">Cara check-in</h2>
                <MethodBar methods={d.summary.methods} />
              </div>
            </div>
          ) : null}

          {curTab === 'keuangan' ? (
            <div className="space-y-4">
              {d.exec ? <EventMoneyCard x={d.exec} /> : <p className="text-sm text-neutral-400">Data keuangan belum tersedia.</p>}
            </div>
          ) : null}

          {curTab === 'tamu' ? (
            <div className="space-y-4">
              {d.exec ? <EventGuestJourneyCard x={d.exec} /> : null}
              <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
                  <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-violet-600" /> Daftar tamu ({d.guests.length})
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="text-left px-4 py-2 font-medium">Event</th>
                        <th className="text-left px-4 py-2 font-medium">Nama</th>
                        <th className="text-left px-4 py-2 font-medium">No HP</th>
                        <th className="text-left px-4 py-2 font-medium">Kategori</th>
                        <th className="text-left px-4 py-2 font-medium">Status</th>
                        <th className="text-left px-4 py-2 font-medium">Dibawa oleh</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {d.guests.map((g) => (
                        <tr key={`${g.eventId}-${g.id}`}>
                          <td className="px-4 py-2 text-neutral-600">{g.eventJudul}</td>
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
                          <td className="px-4 py-2">{STATUS_LABEL[g.status] ?? g.status}</td>
                          <td className="px-4 py-2 text-neutral-600">{g.walkIn ? 'Walk-in' : (g.inviter ?? '—')}</td>
                        </tr>
                      ))}
                      {d.guests.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="text-center text-neutral-400 py-8">
                            Tidak ada tamu.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {curTab === 'ulasan' ? (
            <div className="space-y-4">
              {/* Ulasan jemaat */}
              <ReviewReportCard data={d.reviews} itemHeader="Event" />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
