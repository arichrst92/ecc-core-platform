'use client';

/**
 * Tab "Recap" detail event (2026-12): gambar recap siap dibagikan (16:9 untuk
 * presentasi / grup, 9:16 untuk story) — angka hadir, tamu, petugas, rating,
 * dan ulasan terbaik; hadir dipisah daftar lebih dulu vs walk-in (tabel + baris di gambar). Digambar di browser (canvas) → unduh PNG.
 * Data: GET /admin/event/:id/recap.
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ClipboardCheck, Download, Footprints, Image as ImageIcon, Loader2, RectangleHorizontal, RectangleVertical, Users } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface Recap {
  judul: string;
  tanggal: string;
  jam: string;
  lokasi: string | null;
  tempat: string | null;
  heroImageUrl: string | null;
  butuhKehadiran: boolean;
  angka: {
    utama: number;
    utamaLabel: string;
    terdaftar: number;
    persenHadir: number | null;
    newComer: number;
    visitor: number;
    petugas: number;
    pelayanan: number;
    rating: number | null;
    ulasan: number;
  };
  kutipan: { teks: string; nama: string; rating: number } | null;
  /** Hadir: daftar lebih dulu vs walk-in (null = event tidak mencatat kehadiran). */
  rincian?: { terdaftar: Rincian; walkIn: Rincian } | null;
}
interface Rincian {
  total: number;
  jemaat: number;
  newComer: number;
  visitor: number;
}

type Fmt = 'wide' | 'story';
const SIZE: Record<Fmt, [number, number]> = { wide: [1280, 720], story: [1080, 1920] };
const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

function loadImg(src: string, cors: boolean): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    const im = new Image();
    if (cors) im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxW && line) {
      out.push(line);
      line = w;
      if (out.length === maxLines) break;
    } else line = t;
  }
  if (out.length < maxLines && line) out.push(line);
  if (out.length === maxLines && words.join(' ') !== out.join(' ')) out[maxLines - 1] = out[maxLines - 1]!.replace(/\s*\S*$/, '') + '…';
  return out;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = (-90 + i * 36) * (Math.PI / 180);
    const x = cx + rad * Math.cos(a);
    const y = cy + rad * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function draw(cv: HTMLCanvasElement, d: Recap, fmt: Fmt, hero: HTMLImageElement | null, logo: HTMLImageElement | null) {
  const [W, H] = SIZE[fmt];
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const story = fmt === 'story';
  // Latar gradasi oranye ECC
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#FB923C');
  g.addColorStop(0.55, '#F97316');
  g.addColorStop(1, '#C2410C');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(W * 0.92, H * 0.1, W * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W * 0.05, H * 0.95, W * 0.18, 0, Math.PI * 2);
  ctx.fill();

  const P = story ? 80 : 64;
  let y = story ? 110 : 64;
  // Gambar event (bila boleh dimuat)
  if (hero) {
    const hw = story ? W - P * 2 : 420;
    const hh = story ? Math.round(hw * 9 / 16) : 236;
    const hx = story ? P : W - P - hw;
    const hy = story ? y + 130 : 150;
    ctx.save();
    rr(ctx, hx, hy, hw, hh, 28);
    ctx.clip();
    const s = Math.max(hw / hero.width, hh / hero.height);
    ctx.drawImage(hero, hx + (hw - hero.width * s) / 2, hy + (hh - hero.height * s) / 2, hero.width * s, hero.height * s);
    ctx.restore();
  }
  // Label + logo
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.font = `700 ${story ? 30 : 20}px ${FONT}`;
  const lab = 'RECAP EVENT';
  const lw = ctx.measureText(lab).width + 36;
  rr(ctx, P, y, lw, story ? 54 : 38, 30);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(lab, P + 18, y + (story ? 38 : 26));
  if (logo) {
    const lh = story ? 70 : 46;
    const lwid = (logo.width / logo.height) * lh;
    ctx.fillStyle = '#fff';
    rr(ctx, W - P - lwid - 20, y - 6, lwid + 20, lh + 12, 14);
    ctx.fill();
    ctx.drawImage(logo, W - P - lwid - 10, y, lwid, lh);
  }
  y += story ? 100 : 72;
  if (story && hero) y += Math.round((W - P * 2) * 9 / 16) + 60;
  // Judul
  ctx.fillStyle = '#fff';
  ctx.font = `800 ${story ? 76 : 50}px ${FONT}`;
  const tw = story ? W - P * 2 : hero ? W - P * 2 - 460 : W - P * 2;
  for (const l of wrap(ctx, d.judul, tw, 2)) {
    y += story ? 84 : 56;
    ctx.fillText(l, P, y);
  }
  ctx.font = `500 ${story ? 32 : 22}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  y += story ? 66 : 42;
  ctx.fillText(`${d.tanggal} · ${d.jam}`, P, y);
  const loc = [d.lokasi, d.tempat].filter(Boolean).join(' · ');
  if (loc) {
    y += story ? 44 : 30;
    ctx.fillText(loc, P, y);
  }
  // Angka besar
  y += story ? 210 : 136;
  ctx.fillStyle = '#fff';
  ctx.font = `900 ${story ? 190 : 120}px ${FONT}`;
  const big = d.angka.utama.toLocaleString('id-ID');
  ctx.fillText(big, P, y);
  const bw = ctx.measureText(big).width;
  ctx.font = `700 ${story ? 40 : 28}px ${FONT}`;
  ctx.fillText(d.angka.utamaLabel, P + bw + 20, y - (story ? 30 : 18));
  if (d.angka.persenHadir != null) {
    ctx.font = `500 ${story ? 30 : 20}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(`${d.angka.persenHadir}% dari ${d.angka.terdaftar.toLocaleString('id-ID')} terdaftar`, P + bw + 20, y + 6);
  }
  if (d.rincian) {
    y += story ? 64 : 38;
    ctx.font = `600 ${story ? 32 : 21}px ${FONT}`;
    ctx.fillStyle = '#fff';
    const f = (n: number) => n.toLocaleString('id-ID');
    ctx.fillText(`${f(d.rincian.terdaftar.total)} daftar lebih dulu  ·  ${f(d.rincian.walkIn.total)} walk-in (datang tanpa daftar)`, P, y);
  }
  // Kartu angka
  const tiles = [
    { v: d.angka.newComer, l: 'New Comer' },
    { v: d.angka.visitor, l: 'Visitor' },
    { v: d.angka.petugas, l: `petugas · ${d.angka.pelayanan} pelayanan` },
    ...(d.angka.rating != null ? [{ v: d.angka.rating, l: `rating · ${d.angka.ulasan} ulasan`, star: true }] : []),
  ];
  const cols = story ? 2 : tiles.length;
  const gap = story ? 24 : 16;
  const tWidth = ((story ? W : hero ? W - 460 : W) - P * 2 - gap * (cols - 1)) / cols;
  const tH = story ? 170 : 112;
  y += story ? 60 : 36;
  tiles.forEach((t, i) => {
    const cx = P + (i % cols) * (tWidth + gap);
    const cy = y + Math.floor(i / cols) * (tH + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    rr(ctx, cx, cy, tWidth, tH, 22);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${story ? 64 : 42}px ${FONT}`;
    const txt = typeof t.v === 'number' && !('star' in t) ? t.v.toLocaleString('id-ID') : String(t.v);
    ctx.fillText(txt, cx + 22, cy + (story ? 82 : 54));
    if ('star' in t) star(ctx, cx + 22 + ctx.measureText(txt).width + (story ? 34 : 24), cy + (story ? 60 : 40), story ? 24 : 16, '#FDE047');
    ctx.font = `500 ${story ? 28 : 18}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(t.l, cx + 22, cy + (story ? 130 : 88));
  });
  y += Math.ceil(tiles.length / cols) * (tH + gap);
  // Kutipan
  if (d.kutipan) {
    const qh = story ? 300 : 0;
    if (story || H - y > 120) {
      const qx = P;
      const qw = (story ? W : hero ? W - 460 : W) - P * 2;
      const qy = y + (story ? 30 : 12);
      ctx.font = `italic 500 ${story ? 36 : 22}px ${FONT}`;
      const lines = wrap(ctx, `“${d.kutipan.teks}”`, qw - 48, story ? 4 : 2);
      const boxH = Math.max(qh, lines.length * (story ? 48 : 30) + (story ? 90 : 56));
      ctx.fillStyle = '#fff';
      rr(ctx, qx, qy, qw, boxH, 24);
      ctx.fill();
      ctx.fillStyle = '#9A3412';
      lines.forEach((l, i) => ctx.fillText(l, qx + 24, qy + (story ? 60 : 38) + i * (story ? 48 : 30)));
      ctx.font = `700 ${story ? 28 : 17}px ${FONT}`;
      ctx.fillStyle = '#C2410C';
      ctx.fillText(`— ${d.kutipan.nama}`, qx + 24, qy + boxH - (story ? 30 : 16));
    }
  }
  // Kaki
  ctx.font = `600 ${story ? 28 : 16}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText('Els App · ECC Church', P, H - (story ? 70 : 28));
}

export function EventRecapTab({ eventId }: { eventId: string }) {
  const [fmt, setFmt] = useState<Fmt>('wide');
  const [withHero, setWithHero] = useState(true);
  const [heroBlocked, setHeroBlocked] = useState(false);
  const cv = useRef<HTMLCanvasElement>(null);
  const q = useQuery({
    queryKey: ['event', eventId, 'recap'],
    queryFn: async () => (await apiClient.get<{ data: Recap }>(`/admin/event/${eventId}/recap`)).data.data,
    staleTime: 60_000,
  });
  const [imgs, setImgs] = useState<{ hero: HTMLImageElement | null; logo: HTMLImageElement | null }>({ hero: null, logo: null });

  useEffect(() => {
    if (!q.data) return;
    let off = false;
    void (async () => {
      const logo = await loadImg('/logo-ecc-church.webp', false);
      const h = q.data!.heroImageUrl;
      const hero = h ? await loadImg(/^https?:/.test(h) ? h : `${apiBase}${h}`, true) : null;
      if (!off) setImgs({ hero, logo });
    })();
    return () => {
      off = true;
    };
  }, [q.data]);

  const useHero = withHero && !heroBlocked ? imgs.hero : null;
  useEffect(() => {
    if (q.data && cv.current) draw(cv.current, q.data, fmt, useHero, imgs.logo);
  }, [q.data, fmt, useHero, imgs.logo]);

  const download = () => {
    const c = cv.current;
    if (!c || !q.data) return;
    try {
      c.toBlob((b) => {
        if (!b) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `recap-${q.data!.judul.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${fmt === 'wide' ? '16x9' : '9x16'}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      }, 'image/png');
    } catch {
      // Gambar event dari domain lain tidak boleh diekspor → gambar ulang tanpa gambar event.
      setHeroBlocked(true);
      setTimeout(download, 300);
    }
  };

  if (q.isLoading) return <Loader2 className="w-5 h-5 animate-spin text-neutral-400 mx-auto my-10" />;
  if (q.isError || !q.data) return <p className="text-sm text-red-600 py-6 text-center">Recap belum bisa dimuat.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-neutral-200 bg-white p-1">
          {(
            [
              ['wide', 'Lebar 16:9', RectangleHorizontal],
              ['story', 'Story 9:16', RectangleVertical],
            ] as const
          ).map(([k, l, I]) => (
            <button
              key={k}
              onClick={() => setFmt(k)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium ${fmt === k ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white' : 'text-neutral-600 hover:bg-neutral-50'}`}
            >
              <I className="w-4 h-4" /> {l}
            </button>
          ))}
        </div>
        {q.data.heroImageUrl ? (
          <label className="inline-flex items-center gap-1.5 text-sm text-neutral-700 cursor-pointer">
            <input type="checkbox" checked={withHero && !heroBlocked} disabled={heroBlocked} onChange={(e) => setWithHero(e.target.checked)} className="accent-brand-500" />
            <ImageIcon className="w-4 h-4 text-neutral-500" /> Pakai gambar event
          </label>
        ) : null}
        <span className="flex-1" />
        <button onClick={download} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-brand-500 hover:bg-brand-600">
          <Download className="w-4 h-4" /> Unduh PNG
        </button>
      </div>
      {q.data.rincian ? <RincianTable r={q.data.rincian} /> : null}
      {heroBlocked ? <p className="text-xs text-amber-700">Gambar event tidak bisa ikut diunduh dari server ini, jadi recap dibuat tanpa gambar event.</p> : null}
      <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-3 flex justify-center">
        <canvas ref={cv} className="rounded-xl shadow-sm" style={{ width: fmt === 'wide' ? '100%' : 'min(360px, 100%)', maxWidth: fmt === 'wide' ? 960 : 360, height: 'auto' }} />
      </div>
      <p className="text-[11px] text-neutral-400">
        Angka & ulasan diambil otomatis dari data event. Ulasan yang ditampilkan: penilaian tertinggi dengan komentar singkat (anonim tetap anonim).
      </p>
    </div>
  );
}

/** Tabel peserta hadir: daftar lebih dulu vs walk-in, per kategori + total. */
function RincianTable({ r }: { r: { terdaftar: Rincian; walkIn: Rincian } }) {
  const total: Rincian = {
    total: r.terdaftar.total + r.walkIn.total,
    jemaat: r.terdaftar.jemaat + r.walkIn.jemaat,
    newComer: r.terdaftar.newComer + r.walkIn.newComer,
    visitor: r.terdaftar.visitor + r.walkIn.visitor,
  };
  const rows: { l: string; sub: string; v: Rincian; Icon: typeof ClipboardCheck; strong?: boolean }[] = [
    { l: 'Daftar lebih dulu', sub: 'mendaftar sebelum datang', v: r.terdaftar, Icon: ClipboardCheck },
    { l: 'Walk-in', sub: 'datang langsung tanpa daftar', v: r.walkIn, Icon: Footprints },
    { l: 'Total hadir', sub: '', v: total, Icon: Users, strong: true },
  ];
  const f = (n: number) => n.toLocaleString('id-ID');
  return (
    <div className="rounded-2xl border border-neutral-200 bg-white overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-neutral-50 text-neutral-500 text-xs">
          <tr>
            <th className="px-3 py-2 text-left font-semibold">Peserta hadir</th>
            <th className="px-3 py-2 text-right font-semibold">Jemaat</th>
            <th className="px-3 py-2 text-right font-semibold">New Comer</th>
            <th className="px-3 py-2 text-right font-semibold">Visitor</th>
            <th className="px-3 py-2 text-right font-semibold">Jumlah</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {rows.map((x) => (
            <tr key={x.l} className={x.strong ? 'bg-brand-50/60 font-semibold' : ''}>
              <td className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shrink-0">
                    <x.Icon className="w-3.5 h-3.5" />
                  </span>
                  <div>
                    <div className="text-neutral-900">{x.l}</div>
                    {x.sub ? <div className="text-[11px] text-neutral-500 font-normal">{x.sub}</div> : null}
                  </div>
                </div>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{f(x.v.jemaat)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{f(x.v.newComer)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{f(x.v.visitor)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-bold text-neutral-900">{f(x.v.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
