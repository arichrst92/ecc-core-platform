'use client';

/**
 * Tab "Live" detail event (2026-12): layar hari H — angka hadir bergerak, check-in
 * terbaru muncul satu per satu (tamu disambut), ritme check-in 60 menit terakhir.
 * Hadir dipisah: daftar lebih dulu vs walk-in (datang tanpa daftar), per kategori.
 * Bisa layar penuh untuk TV / proyektor. Data: GET /admin/event/:id/live (tiap 8 detik).
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Clock, EyeOff, Eye, Footprints, Loader2, Maximize2, Minimize2, MonitorCheck, Radio, ScanLine, Smartphone, Sparkles, UserPlus, Users } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface Live {
  event: { judul: string; jam: string; lokasi: string | null; mulai: string; selesai: string; butuhKehadiran: boolean };
  hadir: number;
  aktif: number;
  kuota: number | null;
  tamuHadir: number;
  newComerHadir: number;
  visitorHadir: number;
  rincian?: { terdaftar: Rincian; walkIn: Rincian };
  limaBelasMenit: number;
  perLimaMenit: number[];
  terbaru: { id: string; nama: string; fotoUrl: string | null; kategori: 'JEMAAT' | 'NEW_COMER' | 'VISITOR'; jam: string; metode: string | null; walkIn?: boolean }[];
  serverTime: string;
}

export interface Rincian {
  total: number;
  jemaat: number;
  newComer: number;
  visitor: number;
}

const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
/** Label & warna kategori peserta. */
const KAT: Record<string, { label: string; cls: string }> = {
  JEMAAT: { label: 'Jemaat', cls: 'bg-white/15 text-white' },
  NEW_COMER: { label: 'New Comer', cls: 'bg-emerald-400/25 text-emerald-200 ring-1 ring-emerald-300/40' },
  VISITOR: { label: 'Visitor', cls: 'bg-sky-400/25 text-sky-200 ring-1 ring-sky-300/40' },
};
/** Cara check-in (sama dengan laporan). */
const METODE: Record<string, { label: string; Icon: typeof Smartphone }> = {
  SELF: { label: 'Self check-in', Icon: Smartphone },
  SCAN: { label: 'Scan petugas', Icon: ScanLine },
  LATE: { label: 'Scan (terlambat)', Icon: Clock },
  WALK_IN: { label: 'Walk-in', Icon: Footprints },
  MANUAL: { label: 'Ditandai di Portal', Icon: MonitorCheck },
  PELAYAN: { label: 'Pelayan (otomatis)', Icon: Users },
};
const initials = (n: string) =>
  n
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

/** Angka yang "berjalan" naik ke nilai baru. */
function Count({ value }: { value: number }) {
  const [v, setV] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 900);
      setV(Math.round(start + (value - start) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{v.toLocaleString('id-ID')}</>;
}

export function EventLiveTab({ eventId }: { eventId: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // iPhone/iPad Safari tidak mendukung layar penuh untuk elemen biasa → mode "layar penuh" CSS.
  const [pseudo, setPseudo] = useState(false);
  const [hideNames, setHideNames] = useState(false);
  const seen = useRef<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const q = useQuery({
    queryKey: ['event', eventId, 'live'],
    queryFn: async () => (await apiClient.get<{ data: Live }>(`/admin/event/${eventId}/live`)).data.data,
    refetchInterval: 8_000,
    refetchIntervalInBackground: true,
  });
  useEffect(() => {
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  // Tandai check-in baru (sorot sebentar).
  useEffect(() => {
    const list = q.data?.terbaru ?? [];
    const keyOf = (x: Live['terbaru'][number]) => `${x.id}:${x.jam}`;
    if (seen.current.size === 0) {
      list.forEach((x) => seen.current.add(keyOf(x)));
      return;
    }
    const baru = list.filter((x) => !seen.current.has(keyOf(x))).map(keyOf);
    if (!baru.length) return;
    baru.forEach((k) => seen.current.add(k));
    setFresh(new Set(baru));
    const t = setTimeout(() => setFresh(new Set()), 6000);
    return () => clearTimeout(t);
  }, [q.data]);

  if (q.isLoading) return <Loader2 className="w-5 h-5 animate-spin text-neutral-400 mx-auto my-10" />;
  if (q.isError || !q.data) return <p className="text-sm text-red-600 py-6 text-center">Data live belum bisa dimuat.</p>;
  const d = q.data;
  const target = d.kuota ?? d.aktif;
  const persen = target ? Math.min(100, Math.round((d.hadir / target) * 100)) : 0;
  const max = Math.max(1, ...d.perLimaMenit);
  const now = Date.parse(d.serverTime);
  const status = now < Date.parse(d.event.mulai) ? 'Belum mulai' : now > Date.parse(d.event.selesai) ? 'Sudah selesai' : 'Sedang berlangsung';
  const tamuBaru = d.terbaru.find((x) => x.kategori !== 'JEMAAT' && fresh.has(`${x.id}:${x.jam}`));
  const R = 54;
  const C = 2 * Math.PI * R;

  const toggleFull = () => {
    if (pseudo) return setPseudo(false);
    if (document.fullscreenElement) return void document.exitFullscreen();
    const el = box.current;
    if (el && document.fullscreenEnabled && el.requestFullscreen) void el.requestFullscreen().catch(() => setPseudo(true));
    else setPseudo(true);
  };
  const isFull = full || pseudo;

  return (
    <div
      ref={box}
      className={`bg-gradient-to-br from-neutral-900 via-neutral-900 to-brand-900 text-white p-4 sm:p-6 ${
        pseudo ? 'fixed inset-0 z-[60] overflow-auto flex flex-col' : full ? 'h-screen overflow-auto flex flex-col' : 'rounded-2xl'
      }`}
    >
      {/* Judul & lokasi boleh membungkus (tidak dipotong di HP); tombol turun ke baris sendiri bila sempit. */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-start gap-3">
        <div className="min-w-0 flex-1 sm:basis-72">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full bg-red-500/20 text-red-300">
            <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" /> LIVE · {status}
          </span>
          <div className={`mt-2 font-bold leading-tight break-words [overflow-wrap:anywhere] ${isFull ? 'text-3xl' : 'text-lg'}`}>{d.event.judul}</div>
          <div className={`mt-1 text-white/60 break-words [overflow-wrap:anywhere] ${isFull ? 'text-sm' : 'text-xs'}`}>
            {d.event.jam}
            {d.event.lokasi ? ` · ${d.event.lokasi}` : ''}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2 sm:shrink-0">
          <button onClick={() => setHideNames((x) => !x)} className="inline-flex items-center justify-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
            {hideNames ? <Eye className="w-3.5 h-3.5 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 shrink-0" />} {hideNames ? 'Tampilkan nama' : 'Sembunyikan nama'}
          </button>
          <button onClick={toggleFull} className="inline-flex items-center justify-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 font-semibold">
            {isFull ? <Minimize2 className="w-3.5 h-3.5 shrink-0" /> : <Maximize2 className="w-3.5 h-3.5 shrink-0" />} {isFull ? 'Keluar layar penuh' : 'Layar penuh (TV)'}
          </button>
        </div>
      </div>

      {tamuBaru ? (
        <div className="mt-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 px-4 py-3 flex items-center gap-3 animate-pulse">
          <Sparkles className="w-6 h-6" />
          <div className={`font-bold ${isFull ? 'text-2xl' : 'text-base'}`}>
            Selamat datang{hideNames ? '' : `, ${tamuBaru.nama.split(' ')[0]}`}! {tamuBaru.kategori === 'NEW_COMER' ? 'Senang Anda pertama kali bersama kami 🎉'.replace(' 🎉', '') : 'Terima kasih sudah datang'}
          </div>
        </div>
      ) : null}

      <div className={`mt-5 grid gap-4 ${isFull ? 'lg:grid-cols-[auto_1fr] flex-1' : 'lg:grid-cols-[auto_1fr]'}`}>
        {/* Ring kehadiran */}
        <div className="flex flex-col items-center justify-center rounded-2xl bg-white/5 p-5">
          <svg width={isFull ? 260 : 180} height={isFull ? 260 : 180} viewBox="0 0 140 140">
            <circle cx="70" cy="70" r={R} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="12" />
            <circle
              cx="70"
              cy="70"
              r={R}
              fill="none"
              stroke="url(#lg)"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={`${(persen / 100) * C} ${C}`}
              transform="rotate(-90 70 70)"
              style={{ transition: 'stroke-dasharray 1s ease' }}
            />
            <defs>
              <linearGradient id="lg" x1="0" x2="1">
                <stop offset="0" stopColor="#FB923C" />
                <stop offset="1" stopColor="#F97316" />
              </linearGradient>
            </defs>
            <text x="70" y="70" textAnchor="middle" fill="#fff" fontSize="30" fontWeight="800">
              <Count value={d.hadir} />
            </text>
            <text x="70" y="90" textAnchor="middle" fill="rgba(255,255,255,.65)" fontSize="10">
              hadir dari {target.toLocaleString('id-ID')}
            </text>
          </svg>
          <div className="mt-2 text-xs text-white/60">{d.kuota ? 'dari kuota' : 'dari yang terdaftar'} · {persen}%</div>
        </div>

        <div className="space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { l: 'Hadir', v: d.hadir, i: Users, c: 'from-brand-500 to-brand-700' },
              { l: 'New Comer', v: d.newComerHadir, i: Sparkles, c: 'from-emerald-500 to-emerald-700' },
              { l: 'Visitor', v: d.visitorHadir, i: UserPlus, c: 'from-sky-500 to-sky-700' },
              { l: '15 menit terakhir', v: d.limaBelasMenit, i: Radio, c: 'from-violet-500 to-violet-700' },
            ].map((x) => (
              <div key={x.l} className="rounded-2xl bg-white/5 p-3">
                <span className={`w-8 h-8 rounded-lg bg-gradient-to-br ${x.c} flex items-center justify-center`}>
                  <x.i className="w-4 h-4" />
                </span>
                <div className={`font-extrabold mt-2 ${isFull ? 'text-4xl' : 'text-2xl'}`}>
                  <Count value={x.v} />
                </div>
                <div className="text-xs text-white/60">{x.l}</div>
              </div>
            ))}
          </div>

          {d.rincian ? (
            <div className="rounded-2xl bg-white/5 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                <div className="text-xs text-white/60">Peserta hadir · daftar lebih dulu & walk-in</div>
                <div className="text-xs text-white/80">
                  Total <b className="text-white">{d.rincian.terdaftar.total.toLocaleString('id-ID')}</b> +{' '}
                  <b className="text-white">{d.rincian.walkIn.total.toLocaleString('id-ID')}</b> ={' '}
                  <b className="text-white">{(d.rincian.terdaftar.total + d.rincian.walkIn.total).toLocaleString('id-ID')}</b> hadir
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {[
                  { l: 'Daftar lebih dulu', sub: 'mendaftar sebelum datang', r: d.rincian.terdaftar, i: ClipboardCheck, c: 'from-brand-500 to-brand-700' },
                  { l: 'Walk-in', sub: 'datang langsung tanpa daftar', r: d.rincian.walkIn, i: Footprints, c: 'from-amber-500 to-amber-700' },
                ].map((x) => (
                  <div key={x.l} className="rounded-xl bg-white/5 p-3">
                    <div className="flex items-center gap-2">
                      <span className={`w-8 h-8 rounded-lg bg-gradient-to-br ${x.c} flex items-center justify-center shrink-0`}>
                        <x.i className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold">{x.l}</div>
                        <div className="text-[10px] text-white/50">{x.sub}</div>
                      </div>
                      <div className={`font-extrabold ${isFull ? 'text-4xl' : 'text-2xl'}`}>
                        <Count value={x.r.total} />
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
                      {[
                        { k: 'Jemaat', v: x.r.jemaat, cls: 'bg-white/10' },
                        { k: 'New Comer', v: x.r.newComer, cls: 'bg-emerald-400/20 text-emerald-100' },
                        { k: 'Visitor', v: x.r.visitor, cls: 'bg-sky-400/20 text-sky-100' },
                      ].map((y) => (
                        <div key={y.k} className={`rounded-lg px-1 py-1.5 ${y.cls}`}>
                          <div className={`font-bold ${isFull ? 'text-xl' : 'text-base'}`}>
                            <Count value={y.v} />
                          </div>
                          <div className="text-[10px] opacity-80">{y.k}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-2xl bg-white/5 p-3">
            <div className="text-xs text-white/60 mb-2">Ritme check-in · 60 menit terakhir (per 5 menit)</div>
            <div className="flex items-end gap-1 h-20">
              {d.perLimaMenit.map((n, i) => (
                <div key={i} className="flex-1 flex flex-col items-center justify-end h-full">
                  <div
                    className="w-full rounded-t-md bg-gradient-to-t from-brand-600 to-brand-400"
                    style={{ height: `${Math.max(4, (n / max) * 100)}%`, opacity: n ? 1 : 0.25, transition: 'height .6s ease' }}
                    title={`${n} check-in`}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white/5 p-3">
            <div className="text-xs text-white/60 mb-2">Baru saja check-in</div>
            {d.terbaru.length ? (
              <ul className={`grid gap-2 ${isFull ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                {d.terbaru.slice(0, isFull ? 18 : 10).map((x) => {
                  const isNew = fresh.has(`${x.id}:${x.jam}`);
                  return (
                    <li
                      key={`${x.id}:${x.jam}`}
                      className={`flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors ${isNew ? 'bg-brand-500/30 ring-1 ring-brand-400' : 'bg-white/5'}`}
                    >
                      {x.fotoUrl && !hideNames ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={/^https?:/.test(x.fotoUrl) ? x.fotoUrl : `${apiBase}${x.fotoUrl}`} alt="" className="w-8 h-8 rounded-full object-cover" />
                      ) : (
                        <span className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center text-[11px] font-bold">{initials(x.nama)}</span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold truncate">{hideNames ? initials(x.nama) : x.nama}</span>
                          <span className={`shrink-0 text-[10px] font-bold px-1.5 py-px rounded-full ${KAT[x.kategori]?.cls ?? KAT.JEMAAT!.cls}`}>
                            {KAT[x.kategori]?.label ?? 'Jemaat'}
                          </span>
                          {x.walkIn && x.metode !== 'WALK_IN' ? (
                            <span className="shrink-0 text-[10px] font-bold px-1.5 py-px rounded-full bg-amber-400/25 text-amber-200 ring-1 ring-amber-300/40">
                              Walk-in
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10px] text-white/60 flex items-center gap-1">
                          {new Date(x.jam).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                          {(() => {
                            const m = METODE[x.metode ?? ''];
                            return m ? (
                              <>
                                <span>·</span>
                                <m.Icon className="w-3 h-3" />
                                <span>{m.label}</span>
                              </>
                            ) : null;
                          })()}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-white/50">{d.event.butuhKehadiran ? 'Belum ada yang check-in.' : 'Event ini tidak mencatat kehadiran.'}</p>
            )}
          </div>
        </div>
      </div>
      <p className="mt-3 text-[10px] text-white/40">Diperbarui otomatis tiap 8 detik.</p>
    </div>
  );
}
