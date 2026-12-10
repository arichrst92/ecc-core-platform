'use client';

/**
 * Tab "Analisa" detail event (2026-12): temuan & saran berbahasa sederhana dari
 * semua data event (pendaftaran, kehadiran, tamu, penggembalaan, pelayanan,
 * pembayaran, ulasan). Data: GET /admin/event/:id/analisa (berbasis aturan).
 */
import { useQuery } from '@tanstack/react-query';
import {
  AlarmClock,
  CalendarDays,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock,
  Footprints,
  Gauge,
  HandHeart,
  Handshake,
  House,
  Info,
  Lightbulb,
  Loader2,
  MessageSquare,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sprout,
  Star,
  Ticket,
  TrendingDown,
  TrendingUp,
  UserPlus,
  UserRoundCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';

type Tone = 'good' | 'info' | 'warn' | 'bad';
type Temuan = { icon: string; tone: Tone; judul: string; isi: string; saran?: string };
type Bagian = { key: string; judul: string; icon: string; temuan: Temuan[] };
interface Analisa {
  event: { judul: string; selesai: boolean; mulai: boolean };
  kesimpulan: string;
  perhatian: number;
  angka: { label: string; nilai: number }[];
  bagian: Bagian[];
}

const ICON: Record<string, LucideIcon> = {
  users: Users,
  ticket: Ticket,
  gauge: Gauge,
  calendar: CalendarDays,
  trendUp: TrendingUp,
  trendDown: TrendingDown,
  clock: Clock,
  alarm: AlarmClock,
  scan: ScanLine,
  phone: Smartphone,
  walk: Footprints,
  userPlus: UserPlus,
  sprout: Sprout,
  handshake: Handshake,
  shepherd: UserRoundCheck,
  home: House,
  service: HandHeart,
  clipboard: ClipboardList,
  shield: ShieldCheck,
  wallet: Wallet,
  star: Star,
  message: MessageSquare,
  xCircle: CircleX,
  check: CircleCheck,
  info: Info,
};

const TONE: Record<Tone, { tile: string; ring: string; label: string; chip: string }> = {
  good: { tile: 'from-emerald-500 to-emerald-700', ring: 'border-emerald-100', label: 'Bagus', chip: 'bg-emerald-50 text-emerald-700' },
  info: { tile: 'from-sky-500 to-sky-700', ring: 'border-neutral-100', label: 'Info', chip: 'bg-sky-50 text-sky-700' },
  warn: { tile: 'from-amber-400 to-amber-600', ring: 'border-amber-100', label: 'Perlu perhatian', chip: 'bg-amber-50 text-amber-800' },
  bad: { tile: 'from-red-500 to-red-700', ring: 'border-red-100', label: 'Penting', chip: 'bg-red-50 text-red-700' },
};

export function EventAnalisaTab({ eventId }: { eventId: string }) {
  const q = useQuery({
    queryKey: ['event', eventId, 'analisa'],
    queryFn: async () => (await apiClient.get<{ data: Analisa }>(`/admin/event/${eventId}/analisa`)).data.data,
    staleTime: 60_000,
  });
  if (q.isLoading) return <Loader2 className="w-5 h-5 animate-spin text-neutral-400 mx-auto my-10" />;
  if (q.isError || !q.data) return <p className="text-sm text-red-600 py-6 text-center">Analisa belum bisa dimuat. Coba muat ulang halaman.</p>;
  const a = q.data;
  return (
    <div className="space-y-4">
      {/* Kesimpulan */}
      <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-white/80">Kesimpulan singkat</div>
            <p className="text-base sm:text-lg font-semibold leading-snug mt-0.5">{a.kesimpulan}</p>
            <p className="text-xs text-white/85 mt-1">
              {a.perhatian ? `${a.perhatian} hal perlu perhatian — lihat kartu berwarna kuning / merah di bawah.` : 'Tidak ada hal yang perlu dikhawatirkan saat ini.'}
            </p>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2">
          {a.angka.map((x) => (
            <div key={x.label} className="rounded-xl bg-white/15 px-3 py-2">
              <div className="text-lg font-bold leading-6">{x.nilai.toLocaleString('id-ID')}</div>
              <div className="text-[11px] text-white/85">{x.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Bagian */}
      <div className="grid gap-4 lg:grid-cols-2">
        {a.bagian.map((b) => {
          const BI = ICON[b.icon] ?? Info;
          return (
            <section key={b.key} className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-3 border-b border-neutral-100">
                <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-sm">
                  <BI className="w-4 h-4" />
                </span>
                <h3 className="font-semibold text-neutral-900">{b.judul}</h3>
              </div>
              <ul className="p-3 space-y-2">
                {b.temuan.map((t, i) => {
                  const TI = ICON[t.icon] ?? Info;
                  const tone = TONE[t.tone];
                  return (
                    <li key={i} className={`flex gap-3 rounded-xl border ${tone.ring} p-3`}>
                      <span className={`w-9 h-9 rounded-xl bg-gradient-to-br ${tone.tile} text-white flex items-center justify-center shrink-0 shadow-sm`}>
                        <TI className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-semibold text-sm text-neutral-900">{t.judul}</span>
                          {t.tone !== 'info' ? <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${tone.chip}`}>{tone.label}</span> : null}
                        </div>
                        <p className="text-sm text-neutral-600 mt-0.5">{t.isi}</p>
                        {t.saran ? (
                          <p className="mt-1.5 text-xs text-brand-800 bg-brand-50 border border-brand-100 rounded-lg px-2 py-1.5 flex gap-1.5">
                            <Lightbulb className="w-3.5 h-3.5 shrink-0 mt-px text-brand-600" />
                            <span>{t.saran}</span>
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="text-[11px] text-neutral-400">
        Analisa dihitung otomatis dari data event ini (peserta, kehadiran, tamu, pelayanan, pembayaran, ulasan). Nominal pemberian tidak ditampilkan.
      </p>
    </div>
  );
}
