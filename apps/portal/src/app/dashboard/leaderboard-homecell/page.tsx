'use client';

/**
 * Leaderboard homecell / zona (2026-12): top 10 track record terbaik (nilai 0–100)
 * dari kehadiran homecell, kehadiran ibadah/event, keaktifan Els App, jumlah &
 * pertumbuhan anggota, dan tamu. Juara 1–3 tampil sebagai podium. Semua nama
 * (homecell / zona, leader, pastor) bisa diklik. Bagikan sebagai PDF.
 */
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Crown, House, Loader2, Map as MapIcon, Medal, Trophy, Users } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { ExportButtons, useCabangOptions } from '@/components/report/report-ui';
import { PersonaTabs } from '@/components/ui/persona-tabs';

type Person = { id: string; nama: string; fotoUrl: string | null };
type Row = {
  rank: number;
  id: string;
  nama: string;
  cabang: string | null;
  kategori: string | null;
  zona: { id: string; nama: string } | null;
  leader: Person | null;
  pastors: Person[];
  homecellCount: number;
  skor: number;
  komponen: { hc: number; ibadah: number; event: number; app: number; sj: number; anggota: number; tamu: number };
  angka: {
    anggota: number;
    anggotaBaru: number;
    pertemuan: number;
    hadirHcPersen: number;
    ibadahPerMinggu: number;
    eventPersen: number;
    appPersen: number;
    sjPersen: number;
    sjNaik: number;
    tamu: number;
    tamuIbadah: number;
  };
};
interface LB {
  type: 'homecell' | 'zona';
  bulan: number;
  dari: string;
  sampai: string;
  cabang: string | null;
  kategori: string | null;
  dinilai: number;
  rataRata: number;
  bobot: { hc: number; ibadah: number; event: number; app: number; sj: number; anggota: number; tamu: number };
  rows: Row[];
}

const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
const KAT: Record<string, string> = { SINGLE: 'Single', COUPLE: 'Couple', ANAK: 'Anak' };
const MEDAL = [
  { ring: '#F59E0B', card: 'border-amber-400 bg-gradient-to-b from-amber-50 to-white shadow-lg shadow-amber-200/60', badge: 'from-amber-300 to-amber-500 text-amber-950', label: 'Juara 1' },
  { ring: '#94A3B8', card: 'border-slate-300 bg-gradient-to-b from-slate-50 to-white', badge: 'from-slate-200 to-slate-400 text-slate-900', label: 'Juara 2' },
  { ring: '#C2410C', card: 'border-orange-300 bg-gradient-to-b from-orange-50 to-white', badge: 'from-orange-300 to-orange-700 text-orange-950', label: 'Juara 3' },
];
const fmtTgl = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function Avatar({ p, size = 24 }: { p: Person; size?: number }) {
  const ini = p.nama
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return p.fotoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={/^https?:/.test(p.fotoUrl) ? p.fotoUrl : `${apiBase}${p.fotoUrl}`} alt="" className="rounded-full object-cover ring-2 ring-white shrink-0" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded-full bg-brand-100 text-brand-700 font-bold flex items-center justify-center ring-2 ring-white shrink-0" style={{ width: size, height: size, fontSize: size / 2.6 }}>
      {ini}
    </span>
  );
}

function Ring({ value, color, size }: { value: number; color: string; size: number }) {
  const R = 26;
  const C = 2 * Math.PI * R;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className="shrink-0">
      <circle cx="32" cy="32" r={R} fill="none" stroke="rgba(0,0,0,.08)" strokeWidth="7" />
      <circle cx="32" cy="32" r={R} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(value / 100) * C} ${C}`} transform="rotate(-90 32 32)" />
      <text x="32" y="37.5" textAnchor="middle" fontSize="17" fontWeight="800" fill="#171717">
        {value}
      </text>
    </svg>
  );
}

function People({ r }: { r: Row }) {
  return (
    <div className="space-y-1 text-xs">
      {r.leader ? (
        <div className="text-neutral-500">
          Leader:{' '}
          <Link href={`/dashboard/jemaat/${r.leader.id}`} className="font-semibold text-brand-700 hover:underline">
            {r.leader.nama}
          </Link>
        </div>
      ) : null}
      {r.pastors.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-neutral-500">Pastor:</span>
          {r.pastors.map((p) => (
            <Link key={p.id} href={`/dashboard/jemaat/${p.id}`} className="inline-flex items-center gap-1 rounded-full bg-white border border-neutral-200 pl-0.5 pr-2 py-0.5 hover:border-brand-300">
              <Avatar p={p} size={18} />
              <span className="font-semibold text-neutral-800">{p.nama}</span>
            </Link>
          ))}
        </div>
      ) : (
        <div className="text-neutral-400">Belum ada pastor</div>
      )}
    </div>
  );
}

function Bars({ r }: { r: Row }) {
  const items: [string, number, string][] = [
    ['Kehadiran homecell', r.komponen.hc, `${r.angka.hadirHcPersen}% · ${r.angka.pertemuan} pertemuan`],
    ['Ibadah', r.komponen.ibadah, `${r.angka.ibadahPerMinggu}× / anggota / minggu`],
    ['Event', r.komponen.event, `${r.angka.eventPersen}% anggota hadir event`],
    ['Aktif Els App', r.komponen.app, `${r.angka.appPersen}% anggota`],
    ['Spiritual journey', r.komponen.sj, `${r.angka.sjPersen}% punya tahap · ${r.angka.sjNaik} naik tahap`],
    ['Anggota', r.komponen.anggota, `${r.angka.anggota} anggota · +${r.angka.anggotaBaru} baru`],
    ['Tamu', r.komponen.tamu, `${r.angka.tamu} tamu · ${r.angka.tamuIbadah} diajak ke ibadah`],
  ];
  return (
    <div className="space-y-1">
      {items.map(([l, v, hint]) => (
        <div key={l} className="flex items-center gap-2 text-[11px]" title={hint}>
          <span className="w-28 shrink-0 text-neutral-500 truncate">{l}</span>
          <span className="flex-1 h-1.5 rounded-full bg-neutral-100 overflow-hidden">
            <span className="block h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-600" style={{ width: `${v}%` }} />
          </span>
          <span className="w-7 text-right font-semibold text-neutral-700">{v}</span>
        </div>
      ))}
    </div>
  );
}

function LeaderboardInner() {
  const sp = useSearchParams();
  const [type, setType] = useState<'homecell' | 'zona'>(sp.get('type') === 'zona' ? 'zona' : 'homecell');
  const [cabangId, setCabangId] = useState('');
  const [kategori, setKategori] = useState('');
  const [bulan, setBulan] = useState('3');
  const cabangQ = useCabangOptions();
  const params = { type, cabangId: cabangId || undefined, kategori: kategori || undefined, bulan };
  const q = useQuery({
    queryKey: ['homecell-leaderboard', params],
    queryFn: async () => (await apiClient.get<{ data: LB }>('/admin/homecell-leaderboard', { params })).data.data,
    placeholderData: (p) => p,
  });
  const d = q.data;
  const unitHref = (r: Row) => `/dashboard/${type === 'zona' ? 'homecell-area' : 'homecell'}/${r.id}`;
  const top = d?.rows.slice(0, 3) ?? [];
  const podium = [top[1], top[0], top[2]].filter(Boolean) as Row[];
  const sel = 'px-3 py-1.5 border border-neutral-300 rounded-lg text-sm bg-white';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <Link href={type === 'zona' ? '/dashboard/homecell-area' : '/dashboard/homecell'} className="p-2 rounded-lg hover:bg-neutral-100 shrink-0">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 flex items-center gap-2">
              <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-sm">
                <Trophy className="w-5 h-5" />
              </span>
              Leaderboard {type === 'zona' ? 'Zona' : 'Homecell'}
            </h1>
            <p className="text-sm text-neutral-500 mt-1">Top 10 dengan track record terbaik — nilai 0–100 dari kehadiran, keaktifan, dan pertumbuhan.</p>
          </div>
        </div>
        <ExportButtons endpoint="/admin/homecell-leaderboard" params={params} filename={`leaderboard-${type}`} />
      </div>

      <PersonaTabs
        value={type}
        onChange={setType}
        items={[
          { key: 'homecell', label: 'Homecell', Icon: House },
          { key: 'zona', label: 'Zona', Icon: MapIcon },
        ]}
      />

      <div className="flex flex-wrap items-end gap-2">
        <select value={cabangId} onChange={(e) => setCabangId(e.target.value)} className={sel}>
          <option value="">Semua cabang</option>
          {(cabangQ.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.nama}
            </option>
          ))}
        </select>
        <select value={kategori} onChange={(e) => setKategori(e.target.value)} className={sel} title="Kategori homecell">
          <option value="">Semua kategori</option>
          <option value="SINGLE">Single</option>
          <option value="COUPLE">Couple</option>
          <option value="ANAK">Anak</option>
        </select>
        <select value={bulan} onChange={(e) => setBulan(e.target.value)} className={sel}>
          <option value="1">1 bulan terakhir</option>
          <option value="3">3 bulan terakhir</option>
          <option value="6">6 bulan terakhir</option>
          <option value="12">12 bulan terakhir</option>
        </select>
        {d ? (
          <span className="text-xs text-neutral-500 ml-auto">
            {fmtTgl(d.dari)} – {fmtTgl(d.sampai)} · {d.dinilai} {type === 'zona' ? 'zona' : 'homecell'} dinilai · rata-rata {d.rataRata}
          </span>
        ) : null}
      </div>

      {q.isLoading ? (
        <Loader2 className="w-6 h-6 animate-spin text-neutral-400 mx-auto my-10" />
      ) : !d || !d.rows.length ? (
        <p className="text-sm text-neutral-500 text-center py-10">Belum ada data untuk saringan ini.</p>
      ) : (
        <>
          {/* Podium 2 – 1 – 3 */}
          <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
            {podium.map((r) => {
              const m = MEDAL[r.rank - 1]!;
              return (
                <Link
                  key={r.id}
                  href={unitHref(r)}
                  className={`relative block rounded-2xl border-2 p-4 pt-7 text-center transition hover:-translate-y-0.5 ${m.card} ${
                    r.rank === 1 ? 'order-first sm:order-none sm:pb-6' : 'sm:mt-6'
                  }`}
                >
                  <span className={`absolute -top-4 left-1/2 -translate-x-1/2 w-9 h-9 rounded-full bg-gradient-to-br ${m.badge} flex items-center justify-center font-black shadow`}>
                    {r.rank === 1 ? <Crown className="w-4 h-4" /> : r.rank}
                  </span>
                  <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: m.ring }}>
                    {m.label}
                  </div>
                  <div className="flex justify-center my-2">
                    <Ring value={r.skor} color={m.ring} size={r.rank === 1 ? 104 : 86} />
                  </div>
                  <div className={`font-extrabold text-neutral-900 ${r.rank === 1 ? 'text-lg' : 'text-base'}`}>{r.nama}</div>
                  <div className="text-xs text-neutral-500">
                    {type === 'zona' ? `${r.homecellCount} homecell` : r.zona?.nama}
                    {r.kategori ? ` · ${KAT[r.kategori]}` : ''} · {r.angka.anggota} anggota
                  </div>
                  {r.pastors.length ? (
                    <div className="flex justify-center -space-x-1.5 mt-2">
                      {r.pastors.map((p) => (
                        <Avatar key={p.id} p={p} size={28} />
                      ))}
                    </div>
                  ) : null}
                  <div className="text-[11px] text-neutral-500 mt-1">{r.pastors.length ? r.pastors.map((p) => p.nama).join(', ') : 'Belum ada pastor'}</div>
                </Link>
              );
            })}
          </div>

          {/* Rincian semua peringkat */}
          <div className="bg-white border border-neutral-200 rounded-2xl divide-y divide-neutral-100 overflow-hidden">
            {d.rows.map((r) => {
              const m = MEDAL[r.rank - 1];
              return (
                <div key={r.id} className={`grid gap-3 p-3 sm:p-4 sm:grid-cols-[3rem_1.2fr_1fr_auto] items-center ${m ? 'bg-gradient-to-r from-brand-50/40 to-transparent' : ''}`}>
                  <div className="flex items-center gap-2 sm:block">
                    {m ? (
                      <span className={`w-9 h-9 rounded-full bg-gradient-to-br ${m.badge} flex items-center justify-center font-black shadow-sm`}>
                        <Medal className="w-4 h-4" />
                      </span>
                    ) : (
                      <span className="text-2xl font-black text-brand-600 w-9 text-center">{r.rank}</span>
                    )}
                    <span className="sm:hidden font-semibold text-neutral-500 text-sm">#{r.rank}</span>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Link href={unitHref(r)} className="font-bold text-neutral-900 hover:text-brand-600 hover:underline">
                      {r.nama}
                    </Link>
                    <div className="text-xs text-neutral-500 flex flex-wrap gap-x-2">
                      {type === 'zona' ? (
                        <span>{r.homecellCount} homecell</span>
                      ) : r.zona ? (
                        <Link href={`/dashboard/homecell-area/${r.zona.id}`} className="hover:underline">
                          {r.zona.nama}
                        </Link>
                      ) : null}
                      {r.kategori ? <span>{KAT[r.kategori]}</span> : null}
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3 h-3" /> {r.angka.anggota}
                      </span>
                      {r.cabang ? <span>{r.cabang}</span> : null}
                    </div>
                    <People r={r} />
                  </div>
                  <Bars r={r} />
                  <div className="flex justify-end">
                    <Ring value={r.skor} color={m?.ring ?? '#EA580C'} size={64} />
                  </div>
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-neutral-400">
            Nilai 0–100: kehadiran homecell {d.bobot.hc}% · kehadiran ibadah {d.bobot.ibadah}% · kehadiran event {d.bobot.event}% · keaktifan Els App {d.bobot.app}% ·
            spiritual journey {d.bobot.sj}% · jumlah & pertumbuhan anggota {d.bobot.anggota}% · tamu / jiwa baru (diajak ke homecell, ibadah, atau event){' '}
            {d.bobot.tamu}%.{type === 'zona' ? ' Zona dibandingkan per homecell supaya zona besar tidak otomatis unggul.' : ''} Kehadiran
            homecell dihitung dari pertemuan yang absennya tercatat. Arahkan kursor ke batang untuk melihat angkanya.
          </p>
        </>
      )}
    </div>
  );
}

export default function LeaderboardPage() {
  return (
    <Suspense fallback={null}>
      <LeaderboardInner />
    </Suspense>
  );
}
