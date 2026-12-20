'use client';

/** Tab "Halaman": halaman paling sering dibuka, durasi, dan retensi per halaman. */
import { useMemo, useState } from 'react';
import { ArrowDown, ChevronDown, ChevronRight, Clock, Eye, Layers, PieChart, RotateCcw, Users } from 'lucide-react';
import { DonutChart, LineChart } from '@/components/charts/simple-charts';
import { usePageDetail, usePageSummary, usePages } from '@/lib/analytics/use-analytics';
import type { AnalyticsFilter, PageRow } from '@/lib/analytics/types';
import { pageGroup, pageLabel } from '@/lib/analytics/labels';
import { Card, Kpi, Loading, PlatformBar, fmtDur, fmtNum, pctOrDash, retentionClass } from './ui';
import { PrimeHourCard } from './prime-hour';
import { PageHourModal } from './page-hour-modal';

type SortKey = 'route' | 'views' | 'visitors' | 'avgDurationSec' | 'peakHour' | 'return7' | 'return30' | 'activeNow';

const COLS: { k: SortKey; label: string; title?: string }[] = [
  { k: 'views', label: 'Dibuka' },
  { k: 'visitors', label: 'Pengunjung', title: 'Perangkat unik (ID anonim)' },
  { k: 'avgDurationSec', label: 'Durasi', title: 'Rata-rata lama di halaman' },
  { k: 'peakHour', label: 'Sering dibuka', title: 'Jam (WIB) halaman ini paling sering dibuka di periode ini, dan porsinya' },
  { k: 'return7', label: 'Kembali 7h', title: '% pengunjung yang membuka halaman ini lagi dalam 7 hari' },
  { k: 'return30', label: 'Kembali 30h', title: '% pengunjung yang membuka halaman ini lagi dalam 30 hari' },
  { k: 'activeNow', label: 'Aktif', title: 'Sedang membuka halaman ini sekarang' },
];

export function PagesTab({ filter }: { filter: AnalyticsFilter }) {
  const summary = usePageSummary(filter);
  const pages = usePages(filter);
  const [sort, setSort] = useState<SortKey>('views');
  const [selected, setSelected] = useState<string | null>(null);
  // Klik baris → jendela detail jam ramai/sepi halaman itu.
  const [openRoute, setOpenRoute] = useState<string | null>(null);

  const rows = useMemo(() => {
    const r = [...(pages.data ?? [])];
    r.sort((a, b) =>
      sort === 'route'
        ? pageLabel(a.route).localeCompare(pageLabel(b.route))
        : sort === 'peakHour'
          ? (a.peakHour?.jam ?? 99) - (b.peakHour?.jam ?? 99)
          : ((b[sort] as number | null) ?? -1) - ((a[sort] as number | null) ?? -1),
    );
    return r;
  }, [pages.data, sort]);
  const route = selected ?? rows[0]?.route ?? null;
  const opened = openRoute ? (rows.find((r) => r.route === openRoute) ?? null) : null;
  // Grup per fitur (2026-12): baris grup = gabungan halaman-halamannya; klik untuk membuka rinciannya.
  const groups = useMemo(() => groupRows(rows, sort), [rows, sort]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setExpanded((cur) => {
      const n = new Set(cur);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const allOpen = groups.filter((g) => g.children.length > 1).every((g) => expanded.has(g.key));

  const s = summary.data;
  return (
    <div className="space-y-4">
      {!s ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi
              icon={Users}
              color="#2563eb"
              label="Pengunjung aktif"
              value={fmtNum(s.activeUsers)}
              sub={
                s.activeUsersDeltaPct == null ? (
                  'perangkat unik di periode'
                ) : (
                  <span className={s.activeUsersDeltaPct >= 0 ? 'text-green-700' : 'text-red-600'}>
                    {s.activeUsersDeltaPct >= 0 ? '+' : ''}
                    {s.activeUsersDeltaPct}% vs periode lalu
                  </span>
                )
              }
            />
            <Kpi icon={Eye} color="#f97316" label="Halaman dibuka" value={fmtNum(s.views)} sub={`rata-rata ${Math.round(s.views / Math.max(1, s.activeUsers))} per orang`} />
            <Kpi icon={RotateCcw} color="#16a34a" label="Kembali dalam 7 hari" value={pctOrDash(s.return7, 0)} valueClass={retentionClass(s.return7)} sub={s.return7 == null ? 'butuh data ≥ 7 hari' : 'seluruh app'} />
            <Kpi icon={Clock} color="#8b5cf6" label="Rata-rata waktu per hari" value={fmtDur(s.avgSessionSec)} sub={`login ${fmtDur(s.avgSessionLoginSec)} · tamu ${fmtDur(s.avgSessionTamuSec)}`} />
          </div>
          <div className="bg-white border border-neutral-200 rounded-xl p-4">
            <div className="text-xs text-neutral-500 mb-2">Platform</div>
            <PlatformBar {...s.platform} />
          </div>
        </>
      )}

      {/* Proporsi halaman yang sering dibuka (selain Beranda) */}
      {rows.length ? <ProporsiCard groups={groups} /> : null}

      <Card
        title="Halaman"
        sub="Dikelompokkan per fitur — klik grup untuk melihat halamannya · klik judul kolom untuk mengurutkan · klik halaman untuk melihat kapan ramai / sepi"
        right={
          groups.some((g) => g.children.length > 1) ? (
            <button
              type="button"
              onClick={() => setExpanded(allOpen ? new Set() : new Set(groups.filter((g) => g.children.length > 1).map((g) => g.key)))}
              className="text-xs font-medium text-brand-600 hover:underline whitespace-nowrap"
            >
              {allOpen ? 'Tutup semua' : 'Buka semua'}
            </button>
          ) : undefined
        }
      >
        {pages.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <p className="text-sm text-neutral-500 py-8 text-center">
            Belum ada data kunjungan. Data mulai masuk setelah jemaat memakai Els App versi 2.4.4 atau Els App web terbaru.
          </p>
        ) : (
          <div className="overflow-x-auto -mx-4">
            <table className="w-full text-sm min-w-[820px]">
              <thead className="text-xs text-neutral-500 bg-neutral-50">
                <tr>
                  <Th active={sort === 'route'} onClick={() => setSort('route')} left>
                    Halaman
                  </Th>
                  {COLS.map((c) => (
                    <Th key={c.k} active={sort === c.k} onClick={() => setSort(c.k)} title={c.title}>
                      {c.label}
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((g) =>
                  g.children.length === 1 ? (
                    <PageTr
                      key={g.key}
                      r={g.children[0]!}
                      active={g.children[0]!.route === route}
                      onClick={() => {
                        setSelected(g.children[0]!.route);
                        setOpenRoute(g.children[0]!.route);
                      }}
                    />
                  ) : (
                    <GroupRows
                      key={g.key}
                      g={g}
                      open={expanded.has(g.key)}
                      onToggle={() => toggle(g.key)}
                      activeRoute={route}
                      onOpen={(rt) => {
                        setSelected(rt);
                        setOpenRoute(rt);
                      }}
                    />
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[11px] text-neutral-400 mt-2">
          Retensi: <span className="text-green-700">hijau ≥ 50%</span> · <span className="text-amber-700">kuning 30–49%</span> ·{' '}
          <span className="text-red-600">merah &lt; 30%</span> · “—” = belum cukup data (butuh ≥ 7 / 30 hari). Halaman dengan ID (mis. detail
          event) digabung jadi satu baris. Baris grup: Dibuka & Aktif = jumlah; Pengunjung = halaman dengan pengunjung terbanyak (satu orang bisa membuka beberapa halaman); Durasi & Kembali = rata-rata tertimbang.
        </p>
      </Card>

      {/* Jam ramai seluruh app */}
      <PrimeHourCard filter={filter} />

      {opened ? (
        <PageHourModal row={opened} filter={filter} onClose={() => setOpenRoute(null)} detail={<PageDetailCard row={opened} filter={filter} />} />
      ) : null}
    </div>
  );
}

function Th({
  children,
  active,
  onClick,
  left,
  title,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
  left?: boolean;
  title?: string;
}) {
  return (
    <th
      onClick={onClick}
      title={title}
      className={`px-4 py-2 font-medium cursor-pointer select-none whitespace-nowrap ${left ? 'text-left' : 'text-right'} ${active ? 'text-neutral-900' : ''}`}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        {active ? <ArrowDown className="w-3 h-3" /> : null}
      </span>
    </th>
  );
}

function PageTr({ r, active, onClick, indent, share }: { r: PageRow; active: boolean; onClick: () => void; indent?: boolean; share?: number | null }) {
  return (
    <tr onClick={onClick} title="Lihat jam ramai / sepi halaman ini" className={`group border-t border-neutral-100 cursor-pointer ${active ? 'bg-brand-50' : 'hover:bg-neutral-50'}`}>
      <td className={`py-2 ${indent ? 'pl-11 pr-4' : 'px-4'}`}>
        <div className={`${indent ? 'font-normal text-neutral-800' : 'font-medium text-neutral-900'} inline-flex items-center gap-1 group-hover:text-brand-700`}>
          {pageLabel(r.route)}
          {share != null ? <span className="text-[10px] text-neutral-400 tabular-nums">· {Math.round(share * 100)}%</span> : null}
          <ChevronRight className="w-3.5 h-3.5 text-neutral-300 group-hover:text-brand-600" />
        </div>
        <div className="text-[11px] text-neutral-400 font-mono">{r.route}</div>
      </td>
      <td className="px-4 py-2 text-right tabular-nums">{fmtNum(r.views)}</td>
      <td className="px-4 py-2 text-right tabular-nums">{fmtNum(r.visitors)}</td>
      <td className="px-4 py-2 text-right tabular-nums">{fmtDur(r.avgDurationSec)}</td>
      <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap" title={r.peakHour ? `${r.peakHour.persen}% kunjungan halaman ini terjadi pada jam ini` : 'Belum ada data per jam'}>
        {r.peakHour ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="font-semibold text-neutral-900">
              {String(r.peakHour.jam).padStart(2, '0')}.00–{String((r.peakHour.jam + 1) % 24).padStart(2, '0')}.00
            </span>
            <span className="text-[10px] text-neutral-400">{r.peakHour.persen}%</span>
          </span>
        ) : (
          <span className="text-neutral-300">—</span>
        )}
      </td>
      <td className={`px-4 py-2 text-right tabular-nums font-semibold ${retentionClass(r.return7)}`}>{pctOrDash(r.return7, 0)}</td>
      <td className={`px-4 py-2 text-right tabular-nums font-semibold ${retentionClass(r.return30)}`}>{pctOrDash(r.return30, 0)}</td>
      <td className="px-4 py-2 text-right tabular-nums">
        <span className="inline-flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
          {r.activeNow}
        </span>
      </td>
    </tr>
  );
}

const shortDate = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

function PageDetailCard({ row, filter }: { row: PageRow; filter: AnalyticsFilter }) {
  const q = usePageDetail(row.route, filter);
  const d = q.data;
  return (
    <Card
      title={pageLabel(row.route)}
      sub={`${row.route} · ${fmtNum(row.visitors)} pengunjung · durasi ${fmtDur(row.avgDurationSec)} · kembali 7 hari ${pctOrDash(row.return7, 0)}`}
    >
      {!d ? (
        <Loading />
      ) : (
        <div className="space-y-5">
          <div>
            <div className="text-xs text-neutral-500 mb-1">Pengunjung per hari</div>
            <LineChart
              xLabels={d.daily.map((x) => shortDate(x.date))}
              series={[{ label: 'Pengunjung', color: '#2563eb', data: d.daily.map((x) => x.visitors) }]}
              height={180}
            />
          </div>
          <div>
            <div className="text-xs text-neutral-500 mb-2">Retensi kohort mingguan — % yang membuka halaman ini lagi</div>
            <div className="overflow-x-auto">
              <table className="text-xs border-separate" style={{ borderSpacing: 3 }}>
                <thead>
                  <tr className="text-neutral-500">
                    <th className="text-left font-medium pr-3">Minggu pertama</th>
                    <th className="text-right font-medium pr-3">Orang</th>
                    {d.cohorts[0]?.pct.map((_, k) => (
                      <th key={k} className="font-medium w-14 text-center">
                        {k === 0 ? 'M0' : `M+${k}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.cohorts.map((c) => (
                    <tr key={c.week}>
                      <td className="pr-3 text-neutral-700 whitespace-nowrap">{shortDate(c.week)}</td>
                      <td className="pr-3 text-right tabular-nums text-neutral-700">{fmtNum(c.size)}</td>
                      {c.pct.map((v, k) => (
                        <td
                          key={k}
                          className="h-7 w-14 text-center rounded tabular-nums"
                          style={
                            v == null
                              ? undefined
                              : { background: `rgba(37,99,235,${0.08 + (v / 100) * 0.82})`, color: v > 50 ? '#fff' : '#1e3a8a' }
                          }
                        >
                          {v == null ? '' : `${v}%`}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-neutral-400 mt-1.5">
              Baris = minggu pertama membuka halaman ini · kolom = minggu ke-n setelahnya · M0 selalu 100%.
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ grup halaman

type Group = { key: string; label: string; children: PageRow[]; agg: PageRow };

function groupRows(rows: PageRow[], sort: SortKey): Group[] {
  const map = new Map<string, Group>();
  for (const r of rows) {
    const { key, label } = pageGroup(r.route);
    const g = map.get(key) ?? { key, label, children: [], agg: r };
    g.children.push(r);
    map.set(key, g);
  }
  const list = [...map.values()].map((g) => {
    const views = g.children.reduce((a, c) => a + c.views, 0);
    const vis = g.children.reduce((a, c) => a + c.visitors, 0);
    const w = (pick: (c: PageRow) => number | null, by: (c: PageRow) => number) => {
      let num = 0;
      let den = 0;
      for (const c of g.children) {
        const v = pick(c);
        if (v == null) continue;
        num += v * by(c);
        den += by(c);
      }
      return den ? num / den : null;
    };
    const top = [...g.children].sort((a, b) => b.views - a.views)[0]!;
    const agg: PageRow = {
      route: `grup:${g.key}`,
      views,
      visitors: Math.max(...g.children.map((c) => c.visitors)),
      avgDurationSec: Math.round(w((c) => c.avgDurationSec, (c) => c.views) ?? 0),
      return7: w((c) => c.return7, (c) => c.visitors) == null ? null : Math.round(w((c) => c.return7, (c) => c.visitors)! * 10) / 10,
      return30: w((c) => c.return30, (c) => c.visitors) == null ? null : Math.round(w((c) => c.return30, (c) => c.visitors)! * 10) / 10,
      activeNow: g.children.reduce((a, c) => a + c.activeNow, 0),
      peakHour: top.peakHour ?? null,
    };
    void vis;
    return { ...g, agg };
  });
  // Urutan grup mengikuti kolom yang dipilih (halaman di dalamnya sudah terurut).
  list.sort((a, b) =>
    sort === 'route'
      ? a.label.localeCompare(b.label)
      : sort === 'peakHour'
        ? (a.agg.peakHour?.jam ?? 99) - (b.agg.peakHour?.jam ?? 99)
        : ((b.agg[sort] as number | null) ?? -1) - ((a.agg[sort] as number | null) ?? -1),
  );
  return list;
}

function GroupRows({
  g,
  open,
  onToggle,
  activeRoute,
  onOpen,
}: {
  g: Group;
  open: boolean;
  onToggle: () => void;
  activeRoute: string | null;
  onOpen: (route: string) => void;
}) {
  const r = g.agg;
  return (
    <>
      <tr onClick={onToggle} className={`border-t border-neutral-100 cursor-pointer ${open ? 'bg-neutral-50' : 'hover:bg-neutral-50'}`}>
        <td className="px-4 py-2">
          <div className="font-semibold text-neutral-900 inline-flex items-center gap-1.5">
            {open ? <ChevronDown className="w-4 h-4 text-brand-600" /> : <ChevronRight className="w-4 h-4 text-neutral-400" />}
            {g.label}
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-neutral-100 text-neutral-600">
              <Layers className="w-3 h-3" /> {g.children.length} halaman
            </span>
          </div>
        </td>
        <td className="px-4 py-2 text-right tabular-nums font-semibold">{fmtNum(r.views)}</td>
        <td className="px-4 py-2 text-right tabular-nums" title="Pengunjung halaman terbanyak di grup ini (minimal)">
          ≥ {fmtNum(r.visitors)}
        </td>
        <td className="px-4 py-2 text-right tabular-nums">{fmtDur(r.avgDurationSec)}</td>
        <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap text-neutral-600" title="Jam ramai halaman terbanyak di grup ini">
          {r.peakHour ? `${String(r.peakHour.jam).padStart(2, '0')}.00–${String((r.peakHour.jam + 1) % 24).padStart(2, '0')}.00` : '—'}
        </td>
        <td className={`px-4 py-2 text-right tabular-nums font-semibold ${retentionClass(r.return7)}`}>{pctOrDash(r.return7, 0)}</td>
        <td className={`px-4 py-2 text-right tabular-nums font-semibold ${retentionClass(r.return30)}`}>{pctOrDash(r.return30, 0)}</td>
        <td className="px-4 py-2 text-right tabular-nums">
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
            {r.activeNow}
          </span>
        </td>
      </tr>
      {open
        ? g.children.map((c) => (
            <PageTr key={c.route} r={c} active={c.route === activeRoute} onClick={() => onOpen(c.route)} indent share={g.agg.views ? c.views / g.agg.views : null} />
          ))
        : null}
    </>
  );
}

// ------------------------------------------------------------------ proporsi halaman

const PALETTE = ['#f97316', '#2563eb', '#16a34a', '#8b5cf6', '#e11d48', '#0891b2', '#ca8a04', '#db2777', '#4f46e5'];

function ProporsiCard({ groups }: { groups: Group[] }) {
  const list = groups.filter((g) => g.key !== '/' && g.agg.views > 0).sort((a, b) => b.agg.views - a.agg.views);
  const total = list.reduce((a, g) => a + g.agg.views, 0);
  const beranda = groups.find((g) => g.key === '/')?.agg.views ?? 0;
  if (!total) return null;
  const TOP = 8;
  const top = list.slice(0, TOP);
  const sisa = list.slice(TOP);
  const sisaViews = sisa.reduce((a, g) => a + g.agg.views, 0);
  const donut = [
    ...top.map((g, i) => ({ label: g.label, value: g.agg.views, color: PALETTE[i % PALETTE.length]! })),
    ...(sisaViews ? [{ label: `Lainnya (${sisa.length} fitur)`, value: sisaViews, color: '#a3a3a3' }] : []),
  ];
  const pct = (v: number) => `${((v / total) * 100).toFixed(v / total < 0.1 ? 1 : 0).replace('.', ',')}%`;
  return (
    <Card
      title="Proporsi halaman yang sering dibuka"
      sub={`Selain Beranda (${fmtNum(beranda)} kali dibuka) · per fitur, dari ${fmtNum(total)} kunjungan halaman`}
      right={<PieChart className="w-4 h-4 text-neutral-400" />}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-start">
        <DonutChart data={donut} size={170} thickness={26} centerLabel={fmtNum(total)} centerSublabel="dibuka" />
        <div className="space-y-2.5">
          {top.map((g, i) => {
            const best = [...g.children].sort((a, b) => b.views - a.views)[0]!;
            const share = g.agg.views / total;
            return (
              <div key={g.key} className="min-w-0">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium text-neutral-800 truncate">
                    <span className="text-neutral-400 tabular-nums mr-1.5">{i + 1}.</span>
                    {g.label}
                  </span>
                  <span className="tabular-nums text-neutral-900 font-semibold shrink-0">
                    {pct(g.agg.views)} <span className="text-neutral-400 font-normal text-xs">· {fmtNum(g.agg.views)}</span>
                  </span>
                </div>
                <div className="h-2 rounded-full bg-neutral-100 overflow-hidden mt-1">
                  <div className="h-full rounded-full" style={{ width: `${Math.max(2, share * 100)}%`, background: PALETTE[i % PALETTE.length] }} />
                </div>
                {g.children.length > 1 ? (
                  <div className="text-[11px] text-neutral-500 mt-0.5 truncate">
                    Paling sering: {pageLabel(best.route)} ({Math.round((best.views / g.agg.views) * 100)}% dari {g.label})
                  </div>
                ) : null}
              </div>
            );
          })}
          {sisa.length ? (
            <p className="text-[11px] text-neutral-500">
              + {sisa.length} fitur lain ({pct(sisaViews)}): {sisa.slice(0, 6).map((g) => g.label).join(', ')}
              {sisa.length > 6 ? ', …' : ''}
            </p>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
