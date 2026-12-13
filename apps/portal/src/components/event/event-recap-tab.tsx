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
  // Info lengkap (server 2026-12)
  ringkasan?: string | null;
  target?: string;
  biaya?: string;
  tags?: string[];
  eventAnak?: boolean;
  rekap?: {
    totalPendaftar: number;
    hadir: number;
    hadirDaftar: number;
    hadirWalkIn: number;
    belumHadir: number;
    batal: Record<'NO_SHOW' | 'MANDIRI' | 'ADMIN' | 'FORM_AUTO' | 'LAINNYA', number>;
    batalTotal: number;
    kuota: number | null;
    kehadiranDari: number;
    persenHadir: number | null;
  };
  pelayananNama?: string[];
  pengundang?: { nama: string; jumlah: number }[];
  adaGambar?: boolean;
}
interface Rincian {
  total: number;
  jemaat: number;
  newComer: number;
  visitor: number;
}

type Fmt = 'wide' | 'story';
// Resolusi tinggi supaya semua info muat & tajam (16:9 Full HD, story 9:16).
const SIZE: Record<Fmt, [number, number]> = { wide: [1920, 1080], story: [1080, 1920] };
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
  const nf = (n: number) => n.toLocaleString('id-ID');
  // Latar gradasi oranye ECC
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#FB923C');
  g.addColorStop(0.55, '#F97316');
  g.addColorStop(1, '#C2410C');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(W * 0.92, H * 0.08, W * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W * 0.04, H * 0.96, W * 0.16, 0, Math.PI * 2);
  ctx.fill();

  const P = story ? 70 : 80;
  // ---- Baris atas: label + logo
  let y = story ? 70 : 60;
  ctx.font = `800 ${story ? 28 : 26}px ${FONT}`;
  const pill = (text: string, x: number, bg: string) => {
    const w = ctx.measureText(text).width + 40;
    ctx.fillStyle = bg;
    rr(ctx, x, y, w, story ? 52 : 50, 26);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x + 20, y + (story ? 36 : 35));
    return x + w + 12;
  };
  let px = pill('RECAP EVENT', P, 'rgba(255,255,255,0.22)');
  if (d.eventAnak) px = pill('EVENT ANAK', px, 'rgba(124,45,18,0.35)');
  if (logo) {
    const lh = story ? 64 : 60;
    const lw = (logo.width / logo.height) * lh;
    ctx.fillStyle = '#fff';
    rr(ctx, W - P - lw - 24, y - 6, lw + 24, lh + 12, 16);
    ctx.fill();
    ctx.drawImage(logo, W - P - lw - 12, y, lw, lh);
  }
  y += story ? 90 : 92;

  // ---- Gambar event: wide = kanan atas, story = selebar kartu di atas judul
  // Gambar ditampilkan UTUH sesuai rasio aslinya (tidak dipotong): muat di kotak
  // maksimum (wide 720×440, story selebar kartu × 360), lalu kotak mengikuti ukuran gambar.
  const maxW = story ? W - P * 2 : 720;
  const maxH = story ? 360 : 440;
  const ratio = hero ? hero.width / hero.height : 16 / 9;
  let heroW = maxW;
  let heroH = Math.round(heroW / ratio);
  if (heroH > maxH) {
    heroH = maxH;
    heroW = Math.round(heroH * ratio);
  }
  const heroX = story ? P + Math.round((maxW - heroW) / 2) : W - P - heroW;
  const heroY = y;
  if (hero) {
    ctx.save();
    rr(ctx, heroX, heroY, heroW, heroH, 24);
    ctx.clip();
    ctx.drawImage(hero, heroX, heroY, heroW, heroH);
    ctx.restore();
  }
  if (story && hero) y += heroH + 40;
  // Lebar kolom teks (wide + gambar → kolom kiri).
  const tw = !story && hero ? W - P * 2 - heroW - 60 : W - P * 2;

  const lines = (text: string, font: string, color: string, maxLines: number, lh: number) => {
    ctx.font = font;
    ctx.fillStyle = color;
    for (const l of wrap(ctx, text, tw, maxLines)) {
      y += lh;
      ctx.fillText(l, P, y);
    }
  };
  // ---- Judul & ringkasan
  lines(d.judul, `800 ${story ? 70 : 66}px ${FONT}`, '#fff', 2, story ? 80 : 76);
  if (d.ringkasan) {
    y += 8;
    lines(d.ringkasan, `500 ${story ? 32 : 28}px ${FONT}`, 'rgba(255,255,255,0.92)', 2, story ? 42 : 38);
  }
  // ---- Info: waktu, lokasi (dibungkus, tidak menembus batas), sasaran & biaya
  y += story ? 22 : 18;
  const info = (label: string, value: string, maxLines: number) => {
    ctx.font = `700 ${story ? 26 : 24}px ${FONT}`;
    const lw = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(label, P, y + (story ? 36 : 32));
    ctx.font = `600 ${story ? 30 : 28}px ${FONT}`;
    ctx.fillStyle = '#fff';
    const ls = wrap(ctx, value, tw - lw, maxLines);
    ls.forEach((l, k) => ctx.fillText(l, P + lw, y + (story ? 36 : 32) + k * (story ? 40 : 36)));
    y += Math.max(1, ls.length) * (story ? 40 : 36) + (story ? 10 : 8);
  };
  info('WAKTU', `${d.tanggal} · ${d.jam}`, 2);
  if (d.lokasi) info('LOKASI', d.lokasi, 2);
  info('UNTUK', [d.target ?? d.tempat, d.biaya ? `Biaya: ${d.biaya}` : null].filter(Boolean).join(' · '), 2);
  if (d.tags?.length) {
    ctx.font = `600 ${story ? 24 : 22}px ${FONT}`;
    let tx = P;
    const th = story ? 40 : 38;
    for (const t of d.tags.slice(0, 8)) {
      const w = ctx.measureText(`#${t}`).width + 26;
      if (tx + w > P + tw) break;
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      rr(ctx, tx, y + 4, w, th, 19);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(`#${t}`, tx + 13, y + 4 + th * 0.68);
      tx += w + 10;
    }
    y += th + 14;
  }
  if (!story && hero) y = Math.max(y, heroY + heroH);

  // ---- Kartu angka
  const r = d.rekap;
  const ad = d.butuhKehadiran;
  type Tile = { v: string; l: string; s?: string; star?: boolean };
  const tiles: Tile[] = r
    ? [
        { v: `${nf(r.totalPendaftar)}${r.kuota ? `/${nf(r.kuota)}` : ''}`, l: 'Total pendaftar', s: r.kuota ? 'dari kuota' : '' },
        ...(ad
          ? [
              { v: `${nf(r.hadir)}${r.persenHadir != null ? ` · ${r.persenHadir}%` : ''}`, l: 'Hadir', s: r.kuota ? `dari kuota ${nf(r.kuota)}` : 'dari pendaftar' },
              { v: nf(r.hadirWalkIn), l: 'Walk-in', s: `+ ${nf(r.hadirDaftar)} pendaftar hadir` },
            ]
          : []),
        { v: nf(d.angka.newComer), l: 'New Comer' },
        { v: nf(d.angka.visitor), l: 'Visitor' },
        { v: nf(r.batalTotal), l: 'Batal', s: `Tidak hadir ${nf(r.batal.NO_SHOW)} · Mandiri ${nf(r.batal.MANDIRI)} · Admin ${nf(r.batal.ADMIN)}` },
        { v: nf(d.angka.petugas), l: 'Petugas', s: `${nf(d.angka.pelayanan)} pelayanan` },
        ...(d.angka.rating != null ? [{ v: String(d.angka.rating), l: 'Rating', s: `${nf(d.angka.ulasan)} ulasan`, star: true }] : []),
      ]
    : [
        { v: nf(d.angka.utama), l: d.angka.utamaLabel },
        { v: nf(d.angka.newComer), l: 'New Comer' },
        { v: nf(d.angka.visitor), l: 'Visitor' },
        { v: nf(d.angka.petugas), l: 'Petugas', s: `${nf(d.angka.pelayanan)} pelayanan` },
      ];
  const cols = story ? 3 : Math.min(tiles.length, 8);
  const gap = story ? 20 : 16;
  const tWidth = (W - P * 2 - gap * (cols - 1)) / cols;
  const tH = story ? 164 : 196;
  y += story ? 34 : 30;
  tiles.forEach((t, k) => {
    const cx = P + (k % cols) * (tWidth + gap);
    const cy = y + Math.floor(k / cols) * (tH + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    rr(ctx, cx, cy, tWidth, tH, 24);
    ctx.fill();
    ctx.fillStyle = '#fff';
    let size = story ? 50 : 52;
    ctx.font = `800 ${size}px ${FONT}`;
    while (ctx.measureText(t.v).width > tWidth - 44 - (t.star ? 40 : 0) && size > 26) {
      size -= 2;
      ctx.font = `800 ${size}px ${FONT}`;
    }
    ctx.fillText(t.v, cx + 22, cy + (story ? 66 : 70));
    if (t.star) star(ctx, cx + 22 + ctx.measureText(t.v).width + 26, cy + (story ? 48 : 52), 17, '#FDE047');
    // Label diperkecil bila tidak muat (tidak dipotong "…").
    let ls = story ? 25 : 24;
    ctx.font = `700 ${ls}px ${FONT}`;
    while (ctx.measureText(t.l).width > tWidth - 44 && ls > 16) {
      ls -= 1;
      ctx.font = `700 ${ls}px ${FONT}`;
    }
    ctx.fillStyle = '#fff';
    ctx.fillText(t.l, cx + 22, cy + (story ? 102 : 108));
    if (t.s) {
      ctx.font = `500 ${story ? 19 : 18}px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      wrap(ctx, t.s, tWidth - 44, 3).forEach((l, k2) => ctx.fillText(l, cx + 22, cy + (story ? 130 : 136) + k2 * 22));
    }
  });
  y += Math.ceil(tiles.length / cols) * (tH + gap);

  // ---- Kotak bawah: pengundang teratas, pelayanan, ulasan terbaik
  let boxes: { judul: string; isi: string[]; quote?: boolean }[] = [];
  if (d.pengundang?.length) boxes.push({ judul: 'Pengundang teratas', isi: d.pengundang.map((x, k) => `${k + 1}. ${x.nama} — ${nf(x.jumlah)} tamu`) });
  if (d.pelayananNama?.length) boxes.push({ judul: 'Pelayanan bertugas', isi: [d.pelayananNama.join(' · ')] });
  if (d.kutipan) boxes.push({ judul: `Kata jemaat — ${d.kutipan.nama}`, isi: [`“${d.kutipan.teks}”`], quote: true });
  const footerY = H - (story ? 70 : 44);
  const spaceLeft = footerY - y - (story ? 40 : 30);
  if (story) {
    // Story: dua kotak berdampingan per baris, sebanyak yang muat (ulasan & pengundang didahulukan).
    const rows = Math.max(0, Math.floor((spaceLeft + 18) / (170 + 18)));
    boxes = [...boxes.filter((b) => b.quote), ...boxes.filter((b) => !b.quote)].slice(0, rows * 2);
  }
  if (boxes.length && spaceLeft > 140) {
    const bCols = story ? Math.min(2, boxes.length) : boxes.length;
    const bGap = story ? 18 : 16;
    const bW = (W - P * 2 - bGap * (bCols - 1)) / bCols;
    const bRows = Math.ceil(boxes.length / bCols);
    const bH = story ? Math.min(260, (spaceLeft - bGap * (bRows - 1)) / bRows) : Math.min(230, spaceLeft);
    boxes.forEach((b, k) => {
      const bx = P + (k % bCols) * (bW + bGap);
      const by = y + Math.floor(k / bCols) * (bH + bGap);
      ctx.fillStyle = b.quote ? '#fff' : 'rgba(255,255,255,0.16)';
      rr(ctx, bx, by, bW, bH, 24);
      ctx.fill();
      ctx.font = `800 ${story ? 24 : 21}px ${FONT}`;
      ctx.fillStyle = b.quote ? '#C2410C' : 'rgba(255,255,255,0.8)';
      ctx.fillText(wrap(ctx, b.judul.toUpperCase(), bW - 44, 1)[0] ?? '', bx + 22, by + (story ? 42 : 38));
      ctx.font = `${b.quote ? 'italic 500' : '600'} ${story ? 28 : 24}px ${FONT}`;
      ctx.fillStyle = b.quote ? '#9A3412' : '#fff';
      const lh = story ? 38 : 32;
      const maxL = Math.max(1, Math.floor((bH - (story ? 64 : 58)) / lh));
      const out = b.isi.flatMap((t) => wrap(ctx, t, bW - 44, maxL)).slice(0, maxL);
      out.forEach((l, k2) => ctx.fillText(l, bx + 22, by + (story ? 86 : 76) + k2 * lh));
    });
  }
  // Kaki
  ctx.font = `600 ${story ? 28 : 24}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText('Els App · ECC Church', P, footerY);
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
      // Gambar event diambil lewat API (blob) — bukan langsung dari /uploads — supaya
      // canvas tetap boleh diunduh sebagai PNG (2026-12).
      let hero: HTMLImageElement | null = null;
      if (q.data!.heroImageUrl) {
        try {
          const blob = (await apiClient.get(`/admin/event/${eventId}/recap/hero`, { responseType: 'blob' })).data as Blob;
          const url = URL.createObjectURL(blob);
          hero = await loadImg(url, false);
        } catch {
          hero = null;
        }
      }
      if (!off) {
        setImgs({ hero, logo });
        setHeroBlocked(!!q.data!.heroImageUrl && !hero);
      }
    })();
    return () => {
      off = true;
    };
  }, [q.data, eventId]);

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
      {heroBlocked ? <p className="text-xs text-amber-700">Gambar event tidak bisa dimuat, jadi recap dibuat tanpa gambar event.</p> : null}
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
