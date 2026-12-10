'use client';

/**
 * Tab "Dampak" detail event (2026-12): apakah event ini berbuah?
 * Tamu event → hadir ibadah → ikut homecell → jadi jemaat (30/60/90 hari),
 * dan jemaat yang kembali beribadah. Data: GET /admin/event/:id/dampak.
 */
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Church, House, Loader2, RotateCcw, Sprout, UserCheck, Users, type LucideIcon } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface Tamu {
  id: string;
  nama: string;
  fotoUrl: string | null;
  kategori: 'NEW_COMER' | 'VISITOR';
  pengajak: string | null;
  ibadah: number;
  ibadahPertamaHari: number | null;
  homecell: string | null;
  homecellHari: number | null;
  jadiJemaat: boolean;
  punyaAkun: boolean;
}
interface Dampak {
  event: { judul: string; tanggal: string; sejakHari: number; sudahLewat: boolean };
  dasar: 'hadir' | 'terdaftar';
  corong: { tamu: number; ibadah: number; ibadah2: number; homecell: number; jemaat: number };
  jendela: { hari: number; berjalan: boolean; ibadah: number; homecell: number }[];
  tamu: Tamu[];
  kembali: { total: number; lanjutIbadah: number; daftar: { id: string; nama: string; fotoUrl: string | null; ibadah: number }[] };
}

const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

function Avatar({ nama, fotoUrl, size = 32 }: { nama: string; fotoUrl: string | null; size?: number }) {
  const ini = nama
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return fotoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={/^https?:/.test(fotoUrl) ? fotoUrl : `${apiBase}${fotoUrl}`} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded-full bg-brand-100 text-brand-700 font-semibold flex items-center justify-center shrink-0 text-xs" style={{ width: size, height: size }}>
      {ini}
    </span>
  );
}

function Step({ icon: Icon, label, value, of, tone }: { icon: LucideIcon; label: string; value: number; of: number; tone: string }) {
  const w = of ? Math.max(6, pct(value, of)) : 0;
  return (
    <div className="flex items-center gap-3">
      <span className={`w-9 h-9 rounded-xl bg-gradient-to-br ${tone} text-white flex items-center justify-center shrink-0 shadow-sm`}>
        <Icon className="w-4 h-4" />
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-neutral-800">{label}</span>
          <span className="text-sm">
            <b className="text-neutral-900">{value.toLocaleString('id-ID')}</b>
            {of ? <span className="text-neutral-400 text-xs"> · {pct(value, of)}%</span> : null}
          </span>
        </div>
        <div className="h-2.5 rounded-full bg-neutral-100 mt-1 overflow-hidden">
          <div className={`h-full rounded-full bg-gradient-to-r ${tone}`} style={{ width: `${w}%` }} />
        </div>
      </div>
    </div>
  );
}

export function EventDampakTab({ eventId }: { eventId: string }) {
  const q = useQuery({
    queryKey: ['event', eventId, 'dampak'],
    queryFn: async () => (await apiClient.get<{ data: Dampak }>(`/admin/event/${eventId}/dampak`)).data.data,
    staleTime: 60_000,
  });
  if (q.isLoading) return <Loader2 className="w-5 h-5 animate-spin text-neutral-400 mx-auto my-10" />;
  if (q.isError || !q.data) return <p className="text-sm text-red-600 py-6 text-center">Data dampak belum bisa dimuat.</p>;
  const d = q.data;
  const c = d.corong;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-sm">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
            <Sprout className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-white/80">Apakah event ini berbuah?</div>
            <p className="text-base sm:text-lg font-semibold leading-snug mt-0.5">
              {c.tamu === 0
                ? 'Belum ada tamu di event ini, jadi dampak ke jiwa baru belum bisa diukur.'
                : `${c.tamu} tamu ${d.dasar === 'hadir' ? 'hadir' : 'terdaftar'} → ${c.ibadah} sudah ikut ibadah, ${c.homecell} ikut homecell, ${c.jemaat} kini terdaftar sebagai jemaat.`}
            </p>
            <p className="text-xs text-white/85 mt-1">
              {d.event.sudahLewat
                ? `Dihitung sejak event selesai (${d.event.sejakHari} hari lalu). Angka akan terus bertambah selama jemaat baru bertumbuh.`
                : 'Event belum selesai — angka dampak mulai terlihat setelah event berlangsung.'}
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="bg-white border border-neutral-200 rounded-2xl p-4 space-y-3">
          <h3 className="font-semibold text-neutral-900">Perjalanan tamu</h3>
          <Step icon={Users} label={`Tamu ${d.dasar === 'hadir' ? 'hadir' : 'terdaftar'} di event`} value={c.tamu} of={c.tamu} tone="from-brand-500 to-brand-700" />
          <Step icon={Church} label="Hadir ibadah setelahnya" value={c.ibadah} of={c.tamu} tone="from-sky-500 to-sky-700" />
          <Step icon={Church} label="Hadir ibadah 2× atau lebih" value={c.ibadah2} of={c.tamu} tone="from-indigo-500 to-indigo-700" />
          <Step icon={House} label="Bergabung ke homecell" value={c.homecell} of={c.tamu} tone="from-violet-500 to-violet-700" />
          <Step icon={UserCheck} label="Kini terdaftar sebagai jemaat" value={c.jemaat} of={c.tamu} tone="from-emerald-500 to-emerald-700" />
        </section>

        <section className="bg-white border border-neutral-200 rounded-2xl p-4">
          <h3 className="font-semibold text-neutral-900">Dalam berapa lama?</h3>
          <p className="text-xs text-neutral-500 mb-3">Jumlah tamu yang pertama kali ikut ibadah / homecell dalam N hari setelah event.</p>
          <div className="grid grid-cols-3 gap-2">
            {d.jendela.map((j) => (
              <div key={j.hari} className="rounded-xl border border-neutral-100 bg-neutral-50 p-3">
                <div className="text-xs font-semibold text-neutral-500">{j.hari} hari</div>
                <div className="mt-1 text-sm">
                  <b className="text-lg text-sky-700">{j.ibadah}</b> <span className="text-neutral-500 text-xs">ibadah</span>
                </div>
                <div className="text-sm">
                  <b className="text-lg text-violet-700">{j.homecell}</b> <span className="text-neutral-500 text-xs">homecell</span>
                </div>
                {j.berjalan ? <div className="text-[10px] text-amber-700 mt-1">masih berjalan</div> : null}
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl bg-amber-50 border border-amber-100 p-3 flex gap-3">
            <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-white flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4" />
            </span>
            <div className="text-sm">
              <div className="font-semibold text-neutral-900">{d.kembali.total} jemaat “kembali”</div>
              <div className="text-neutral-600">
                Tidak hadir ibadah 4 minggu sebelum event, lalu datang ke event ini. {d.kembali.lanjutIbadah} di antaranya sudah ibadah lagi setelahnya.
              </div>
            </div>
          </div>
        </section>
      </div>

      {d.tamu.length ? (
        <section className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-100">
            <h3 className="font-semibold text-neutral-900">Tamu & langkah selanjutnya ({d.tamu.length})</h3>
            <p className="text-xs text-neutral-500">Klik nama untuk membuka profil — yang belum ibadah / homecell bisa langsung di-follow-up.</p>
          </div>
          <ul className="divide-y divide-neutral-100">
            {d.tamu.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <Avatar nama={t.nama} fotoUrl={t.fotoUrl} />
                <div className="min-w-0 flex-1">
                  <Link href={`/dashboard/jemaat/${t.id}`} className="font-medium text-neutral-900 hover:text-brand-600 hover:underline">
                    {t.nama}
                  </Link>
                  <div className="text-xs text-neutral-500">
                    {t.kategori === 'NEW_COMER' ? 'New Comer' : 'Visitor'}
                    {t.pengajak ? ` · diajak ${t.pengajak}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${t.ibadah ? 'bg-sky-50 text-sky-700' : 'bg-neutral-100 text-neutral-500'}`}>
                    {t.ibadah ? `Ibadah ${t.ibadah}×` : 'Belum ibadah'}
                  </span>
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${t.homecell ? 'bg-violet-50 text-violet-700' : 'bg-neutral-100 text-neutral-500'}`}>
                    {t.homecell ? `Homecell ${t.homecell}` : 'Belum homecell'}
                  </span>
                  {t.jadiJemaat ? <span className="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-emerald-50 text-emerald-700">Jemaat</span> : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {d.kembali.daftar.length ? (
        <section className="bg-white border border-neutral-200 rounded-2xl p-4">
          <h3 className="font-semibold text-neutral-900 mb-2">Jemaat yang kembali</h3>
          <div className="flex flex-wrap gap-2">
            {d.kembali.daftar.map((k) => (
              <Link
                key={k.id}
                href={`/dashboard/jemaat/${k.id}`}
                className="inline-flex items-center gap-2 pl-1 pr-3 py-1 rounded-full border border-neutral-200 hover:border-brand-300 hover:bg-brand-50"
              >
                <Avatar nama={k.nama} fotoUrl={k.fotoUrl} size={24} />
                <span className="text-sm text-neutral-800">{k.nama}</span>
                {k.ibadah ? <span className="text-[10px] font-semibold text-sky-700">ibadah {k.ibadah}×</span> : null}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
