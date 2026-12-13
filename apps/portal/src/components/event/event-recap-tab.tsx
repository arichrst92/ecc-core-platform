'use client';

/**
 * Tab "Recap" detail event (2026-12): gambar recap untuk jemaat (16:9 untuk
 * presentasi / grup, 9:16 untuk story) — info esensial saja: gambar event, judul,
 * waktu, lokasi, hadir, New Comer, Visitor, pelayan & top 3 pembawa jiwa baru. Rincian
 * pendaftar (daftar lebih dulu vs walk-in) tampil sebagai tabel di bawah gambar. Digambar di browser (canvas) → unduh PNG.
 * Data: GET /admin/event/:id/recap.
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ClipboardCheck,
  Download,
  Footprints,
  Image as ImageIcon,
  Loader2,
  RectangleHorizontal,
  RectangleVertical,
  Users,
} from 'lucide-react';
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
    totalDiLokasi?: number | null;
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
  /** Top 3 pembawa jiwa baru — foto = data URI thumbnail (null = tanpa foto). */
  pengundang?: { nama: string; jumlah: number; foto?: string | null }[];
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

/**
 * Bungkus teks ke maks `maxLines` baris selebar `maxW`. Kata yang lebih panjang
 * dari satu baris dipecah per huruf; teks yang tidak muat diakhiri "…" dan
 * baris terakhir dipastikan tetap di dalam batas.
 */
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  maxLines: number,
): string[] {
  const fits = (t: string) => ctx.measureText(t).width <= maxW;
  // Pecah kata yang terlalu panjang menjadi potongan yang muat.
  const words: string[] = [];
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    if (fits(w)) {
      words.push(w);
      continue;
    }
    let part = '';
    for (const ch of Array.from(w)) {
      if (part && !fits(part + ch)) {
        words.push(part);
        part = ch;
      } else part += ch;
    }
    if (part) words.push(part);
  }
  const out: string[] = [];
  let line = '';
  let used = 0;
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && !fits(t)) {
      out.push(line);
      if (out.length === maxLines) break;
      line = w;
    } else line = t;
    used++;
  }
  if (out.length < maxLines && line) out.push(line);
  const cut = used < words.length || out.length > maxLines;
  if (cut && out.length) {
    let last = out[maxLines - 1] ?? out[out.length - 1]!;
    while (last && !fits(`${last}…`)) last = Array.from(last).slice(0, -1).join('');
    out.length = Math.min(out.length, maxLines);
    out[out.length - 1] = `${last.replace(/\s+$/, '')}…`;
  }
  return out;
}

/** Perkecil font sampai teks muat satu baris (min `minPx`), lalu potong dengan "…". */
function fitLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  weight: number,
  px: number,
  minPx: number,
): string {
  let size = px;
  ctx.font = `${weight} ${size}px ${FONT}`;
  while (ctx.measureText(text).width > maxW && size > minPx) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${FONT}`;
  }
  return wrap(ctx, text, maxW, 1)[0] ?? '';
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

/**
 * Gambar recap untuk dibagikan ke jemaat — hanya info esensial (2026-12):
 * gambar event (rasio asli, hero 3:2 = 1600×1067), judul, waktu, lokasi,
 * maks 4 angka (hadir, New Comer, Visitor, pelayan) dan top 3 pembawa jiwa baru
 * (foto + nama + jumlah). Angka internal (kuota, batal, walk-in, pengundang) serta ulasan &
 * rating tidak ditampilkan di sini.
 */
/** Tiga warna gradasi latar (terang → gelap). Bawaan = oranye ECC. */
type Theme = [string, string, string];
const ORANGE: Theme = ['#FB923C', '#F97316', '#C2410C'];

function hsl(h: number, s: number, l: number) {
  return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

/**
 * Warna dominan gambar event → gradasi latar recap (2026-12). Piksel dikelompokkan
 * per rona (hue); kelompok dengan bobot terbesar (warna cukup jenuh) dipakai.
 * Kecerahan dijaga gelap-sedang supaya tulisan putih tetap terbaca.
 */
function themeFromImage(img: HTMLImageElement | null): Theme {
  if (!img) return ORANGE;
  try {
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 48;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, 48, 48);
    const px = x.getImageData(0, 0, 48, 48).data;
    const bins = Array.from({ length: 24 }, () => ({ w: 0, h: 0, s: 0, l: 0 }));
    let grey = { w: 0, l: 0 };
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i]! / 255;
      const g = px[i + 1]! / 255;
      const b = px[i + 2]! / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const l = (max + min) / 2;
      const dlt = max - min;
      const sat = dlt === 0 ? 0 : dlt / (1 - Math.abs(2 * l - 1));
      if (sat < 0.18 || l < 0.08 || l > 0.94) {
        grey = { w: grey.w + 1, l: grey.l + l };
        continue;
      }
      let h = 0;
      if (max === r) h = ((g - b) / dlt) % 6;
      else if (max === g) h = (b - r) / dlt + 2;
      else h = (r - g) / dlt + 4;
      h = (h * 60 + 360) % 360;
      const bin = bins[Math.floor(h / 15) % 24]!;
      const w = sat * (1 - Math.abs(l - 0.5)); // warna jenuh & tidak terlalu gelap/terang lebih berbobot
      bin.w += w;
      bin.h += h * w;
      bin.s += sat * w;
      bin.l += l * w;
    }
    const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
    if (best.w < 2) {
      // Gambar hampir tanpa warna → abu-abu gelap netral.
      return ['#525252', '#3f3f46', '#18181b'];
    }
    const h = best.h / best.w;
    const sat = Math.min(0.75, Math.max(0.4, best.s / best.w));
    return [hsl(h, sat, 0.46), hsl(h, sat, 0.36), hsl(h, sat * 0.95, 0.22)];
  } catch {
    return ORANGE;
  }
}

function draw(
  cv: HTMLCanvasElement,
  d: Recap,
  fmt: Fmt,
  hero: HTMLImageElement | null,
  logo: HTMLImageElement | null,
  fotos: (HTMLImageElement | null)[] = [],
  brand: { eccWhite: HTMLImageElement | null; elsIcon: HTMLImageElement | null } = {
    eccWhite: null,
    elsIcon: null,
  },
) {
  const [W, H] = SIZE[fmt];
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const story = fmt === 'story';
  const nf = (n: number) => n.toLocaleString('id-ID');
  // Latar gradasi mengikuti warna dominan gambar event (tanpa gambar: oranye ECC).
  const theme = themeFromImage(hero);
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, theme[0]);
  g.addColorStop(0.55, theme[1]);
  g.addColorStop(1, theme[2]);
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
  // ---- Label + logo
  const topY = story ? 70 : 60;
  ctx.font = `800 ${story ? 28 : 26}px ${FONT}`;
  const lab = d.eventAnak ? 'RECAP EVENT ANAK' : 'RECAP EVENT';
  const lw = ctx.measureText(lab).width + 40;
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  rr(ctx, P, topY, lw, story ? 52 : 50, 26);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(lab, P + 20, topY + (story ? 36 : 35));
  if (logo) {
    const lh = story ? 64 : 60;
    const lgw = (logo.width / logo.height) * lh;
    ctx.fillStyle = '#fff';
    rr(ctx, W - P - lgw - 24, topY - 6, lgw + 24, lh + 12, 16);
    ctx.fill();
    ctx.drawImage(logo, W - P - lgw - 12, topY, lgw, lh);
  }

  // ---- Gambar event: rasio asli (hero standar 3:2, 1600×1067), tidak dipotong.
  const contentY = topY + (story ? 96 : 100);
  const ratio = hero ? hero.width / hero.height : 3 / 2;
  const boxW = story ? W - P * 2 : 880;
  const boxH = story ? 640 : 600;
  let hw = boxW;
  let hh = Math.round(hw / ratio);
  if (hh > boxH) {
    hh = boxH;
    hw = Math.round(hh * ratio);
  }
  if (story) {
    // Story: teks panjang (judul/waktu/lokasi 2 baris) → gambar dikecilkan supaya
    // angka & pembawa jiwa baru / logo tetap muat di atas kaki.
    const tw0 = W - P * 2;
    const nLines = (text: string, font: string, max: number) => {
      ctx.font = font;
      return wrap(ctx, text, tw0, max).length;
    };
    const loc0 = d.lokasi || d.tempat;
    const nTiles =
      1 + (d.angka.newComer ? 1 : 0) + (d.angka.visitor ? 1 : 0) + (d.angka.petugas ? 1 : 0);
    const textH =
      30 +
      nLines(d.judul, `800 70px ${FONT}`, 2) * 80 +
      16 +
      nLines(`${d.tanggal} · ${d.jam}`, `600 32px ${FONT}`, 2) * 42 +
      (loc0 ? nLines(loc0, `500 30px ${FONT}`, 2) * 40 : 0) +
      40 +
      Math.ceil(nTiles / 2) * (176 + 20);
    const bawah = 20 + 248 + 64 + 70; // section pembawa / logo + kaki
    const maxHero = H - contentY - textH - bawah;
    if (hh > maxHero) {
      hh = Math.max(360, maxHero);
      hw = Math.round(hh * ratio);
    }
  }
  const hx = story ? P + Math.round((boxW - hw) / 2) : P;
  const hy = contentY;
  if (hero) {
    ctx.save();
    ctx.shadowColor = 'rgba(124,45,18,0.35)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    rr(ctx, hx, hy, hw, hh, 28);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
    ctx.save();
    rr(ctx, hx, hy, hw, hh, 28);
    ctx.clip();
    ctx.drawImage(hero, hx, hy, hw, hh);
    ctx.restore();
  }

  // ---- Kolom teks: wide + gambar → kanan gambar; selainnya di bawah gambar / penuh.
  const tx = !story && hero ? hx + hw + 64 : P;
  const tw = !story && hero ? W - P - tx : W - P * 2;
  let y = story ? (hero ? hy + hh + 30 : contentY) : contentY - 10;
  const lines = (text: string, font: string, color: string, maxLines: number, lh: number) => {
    ctx.font = font;
    ctx.fillStyle = color;
    for (const l of wrap(ctx, text, tw, maxLines)) {
      y += lh;
      ctx.fillText(l, tx, y);
    }
  };
  lines(d.judul, `800 ${story ? 70 : 64}px ${FONT}`, '#fff', 2, story ? 80 : 74);
  y += story ? 16 : 14;
  lines(
    `${d.tanggal} · ${d.jam}`,
    `600 ${story ? 32 : 30}px ${FONT}`,
    'rgba(255,255,255,0.95)',
    2,
    story ? 42 : 40,
  );
  const loc = d.lokasi || d.tempat;
  if (loc)
    lines(loc, `500 ${story ? 30 : 28}px ${FONT}`, 'rgba(255,255,255,0.85)', 2, story ? 40 : 38);

  // ---- Angka utama (maks 4): hadir, New Comer, Visitor, pelayan. (Ulasan & rating tidak ditampilkan.)
  const tiles: { v: string; l: string; s?: string; star?: boolean }[] = [
    {
      v: nf(d.angka.utama),
      l: d.butuhKehadiran ? 'Hadir' : 'Peserta',
      // Pelayan dihitung hadir (2026-12): tampilkan total di lokasi bila lebih besar.
      s: d.butuhKehadiran
        ? d.angka.totalDiLokasi && d.angka.totalDiLokasi > d.angka.utama
          ? `jemaat & tamu (${nf(d.angka.totalDiLokasi)} dengan pelayan)`
          : d.angka.petugas
            ? 'jemaat, tamu & pelayan'
            : 'jemaat & tamu'
        : '',
    },
    ...(d.angka.newComer ? [{ v: nf(d.angka.newComer), l: 'New Comer', s: 'jiwa baru' }] : []),
    ...(d.angka.visitor ? [{ v: nf(d.angka.visitor), l: 'Visitor', s: 'tamu berkunjung' }] : []),
    ...(d.angka.petugas
      ? [
          {
            // "36 Pelayan · 5 pelayanan" membingungkan → jelaskan: orang yang bertugas, dari berapa tim.
            v: nf(d.angka.petugas),
            l: 'Pelayan bertugas',
            s: d.angka.pelayanan ? `dari ${nf(d.angka.pelayanan)} tim pelayanan` : 'orang melayani',
          },
        ]
      : []),
  ];
  const cols = story || (!story && hero) ? 2 : tiles.length;
  const gap = 20;
  const tWidth = (tw - gap * (cols - 1)) / cols;
  const tH = 176;
  y += story ? 40 : 36;
  tiles.forEach((t, k) => {
    const cx = tx + (k % cols) * (tWidth + gap);
    const cy = y + Math.floor(k / cols) * (tH + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    rr(ctx, cx, cy, tWidth, tH, 26);
    ctx.fill();
    ctx.fillStyle = '#fff';
    let size = story ? 72 : 66;
    ctx.font = `900 ${size}px ${FONT}`;
    while (ctx.measureText(t.v).width > tWidth - 48 - (t.star ? 44 : 0) && size > 30) {
      size -= 2;
      ctx.font = `900 ${size}px ${FONT}`;
    }
    ctx.fillText(t.v, cx + 24, cy + 78);
    if (t.star) star(ctx, cx + 24 + ctx.measureText(t.v).width + 30, cy + 56, 20, '#FDE047');
    ctx.fillStyle = '#fff';
    ctx.fillText(fitLine(ctx, t.l, tWidth - 48, 700, story ? 30 : 28, 20), cx + 24, cy + 120);
    if (t.s) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(fitLine(ctx, t.s, tWidth - 48, 500, story ? 22 : 21, 16), cx + 24, cy + 154);
    }
  });
  y += Math.ceil(tiles.length / cols) * (tH + gap);

  // ---- Top 3 pembawa jiwa baru: foto + nama + jumlah jiwa baru yang dibawa (bila ada & muat)
  const footerY = H - (story ? 70 : 44);
  const top = (d.pengundang ?? []).filter((x) => x.jumlah > 0).slice(0, 3);
  // Wide + gambar: di bawah gambar (kolom kiri); selainnya di bawah angka.
  const underHero = !story && !!hero;
  const qy = (underHero ? hy + hh : y) + (story ? 20 : 26);
  const qx = P;
  const qw = underHero ? hw : W - P * 2;
  const room = footerY - (story ? 64 : 40) - qy;
  const showBrand = !top.length && room >= 120;
  if (showBrand) {
    // Belum ada pembawa jiwa baru → logo ECC Church & Els App.
    const lh = Math.min(story ? 150 : 140, room - 20);
    const items: { img: HTMLImageElement | null; text: string; ratio: number; rounded: boolean }[] =
      [
        { img: brand.eccWhite, text: 'ECC Church', ratio: 3870.7 / 5217.7, rounded: false },
        { img: brand.elsIcon, text: 'Els App', ratio: 1, rounded: true },
      ];
    ctx.font = `800 ${story ? 40 : 36}px ${FONT}`;
    const widths = items.map(
      (it) => (it.img ? lh * it.ratio + 22 : 0) + ctx.measureText(it.text).width,
    );
    const gapX = story ? 70 : 80;
    let lx = qx + Math.max(0, (qw - widths.reduce((a, b) => a + b, 0) - gapX) / 2);
    const ly = qy + Math.max(0, (Math.min(room, 220) - lh) / 2);
    items.forEach((it) => {
      if (it.img) {
        const iw = lh * it.ratio;
        if (it.rounded) {
          ctx.save();
          rr(ctx, lx, ly, iw, lh, lh * 0.22);
          ctx.clip();
          ctx.drawImage(it.img, lx, ly, iw, lh);
          ctx.restore();
        } else ctx.drawImage(it.img, lx, ly, iw, lh);
        lx += iw + 22;
      }
      ctx.fillStyle = '#fff';
      ctx.fillText(it.text, lx, ly + lh / 2 + (story ? 14 : 12));
      lx += ctx.measureText(it.text).width + gapX;
    });
  }
  if (top.length) {
    // Jarak lega antara judul section dan foto.
    const boxH = story ? 248 : 216;
    if (room >= boxH) {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      rr(ctx, qx, qy, qw, boxH, 26);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(
        fitLine(
          ctx,
          top.length >= 3 ? 'TOP 3 PEMBAWA JIWA BARU' : 'PEMBAWA JIWA BARU',
          qw - 56,
          800,
          story ? 24 : 21,
          16,
        ),
        qx + 28,
        qy + (story ? 46 : 40),
      );
      // Lebar kolom tetap sepertiga; 1–2 orang diletakkan di tengah kotak.
      const colW = (qw - 56) / 3;
      const startX = qx + 28 + ((3 - top.length) * colW) / 2;
      const av = story ? 84 : 72;
      top.forEach((p, k) => {
        const cx = startX + k * colW + colW / 2;
        const ay = qy + (story ? 72 : 60);
        // Foto bulat (atau inisial)
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, ay + av / 2, av / 2, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        const img = fotos[d.pengundang!.indexOf(p)] ?? null;
        if (img) {
          const sc = Math.max(av / img.width, av / img.height);
          ctx.drawImage(
            img,
            cx - (img.width * sc) / 2,
            ay + av / 2 - (img.height * sc) / 2,
            img.width * sc,
            img.height * sc,
          );
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.fillRect(cx - av / 2, ay, av, av);
          ctx.fillStyle = '#fff';
          ctx.font = `800 ${Math.round(av * 0.38)}px ${FONT}`;
          const ini = p.nama
            .split(/\s+/)
            .slice(0, 2)
            .map((w) => w[0]?.toUpperCase() ?? '')
            .join('');
          ctx.textAlign = 'center';
          ctx.fillText(ini, cx, ay + av / 2 + av * 0.13);
          ctx.textAlign = 'left';
        }
        ctx.restore();
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, ay + av / 2, av / 2, 0, Math.PI * 2);
        ctx.stroke();
        // Nama (1 baris) + jumlah
        ctx.textAlign = 'center';
        // Nama panjang: font diperkecil dulu, baru dipotong "…".
        ctx.fillStyle = '#fff';
        ctx.fillText(
          fitLine(ctx, p.nama, colW - 20, 700, story ? 26 : 22, story ? 19 : 17),
          cx,
          ay + av + (story ? 38 : 32),
        );
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillText(
          fitLine(ctx, `${nf(p.jumlah)} jiwa baru`, colW - 20, 600, story ? 22 : 19, 15),
          cx,
          ay + av + (story ? 68 : 60),
        );
        ctx.textAlign = 'left';
      });
    }
  }
  // Kaki
  // Logo sudah tampil → teks kaki tidak perlu diulang.
  if (!showBrand) {
    ctx.font = `600 ${story ? 28 : 24}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('Els App · ECC Church', P, footerY);
  }
}

export function EventRecapTab({ eventId }: { eventId: string }) {
  const [fmt, setFmt] = useState<Fmt>('wide');
  const [withHero, setWithHero] = useState(true);
  const [heroBlocked, setHeroBlocked] = useState(false);
  const cv = useRef<HTMLCanvasElement>(null);
  const q = useQuery({
    queryKey: ['event', eventId, 'recap'],
    queryFn: async () =>
      (await apiClient.get<{ data: Recap }>(`/admin/event/${eventId}/recap`)).data.data,
    staleTime: 60_000,
  });
  const [imgs, setImgs] = useState<{
    hero: HTMLImageElement | null;
    logo: HTMLImageElement | null;
    fotos: (HTMLImageElement | null)[];
    eccWhite: HTMLImageElement | null;
    elsIcon: HTMLImageElement | null;
  }>({ hero: null, logo: null, fotos: [], eccWhite: null, elsIcon: null });

  useEffect(() => {
    if (!q.data) return;
    let off = false;
    void (async () => {
      const [logo, eccWhite, elsIcon] = await Promise.all([
        loadImg('/logo-ecc-church.webp', false),
        loadImg('/logo-ecc-white.svg', false),
        loadImg('/els-app-icon.png', false),
      ]);
      // Gambar event diambil lewat API (blob) — bukan langsung dari /uploads — supaya
      // canvas tetap boleh diunduh sebagai PNG (2026-12).
      let hero: HTMLImageElement | null = null;
      if (q.data!.heroImageUrl) {
        try {
          const blob = (
            await apiClient.get(`/admin/event/${eventId}/recap/hero`, { responseType: 'blob' })
          ).data as Blob;
          const url = URL.createObjectURL(blob);
          hero = await loadImg(url, false);
        } catch {
          hero = null;
        }
      }
      const fotos = await Promise.all(
        (q.data!.pengundang ?? []).map((p) =>
          p.foto ? loadImg(p.foto, false) : Promise.resolve(null),
        ),
      );
      if (!off) {
        setImgs({ hero, logo, fotos, eccWhite, elsIcon });
        setHeroBlocked(!!q.data!.heroImageUrl && !hero);
      }
    })();
    return () => {
      off = true;
    };
  }, [q.data, eventId]);

  const useHero = withHero && !heroBlocked ? imgs.hero : null;
  useEffect(() => {
    if (q.data && cv.current)
      draw(cv.current, q.data, fmt, useHero, imgs.logo, imgs.fotos, {
        eccWhite: imgs.eccWhite,
        elsIcon: imgs.elsIcon,
      });
  }, [q.data, fmt, useHero, imgs]);

  const download = () => {
    const c = cv.current;
    if (!c || !q.data) return;
    try {
      c.toBlob((b) => {
        if (!b) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `recap-${q
          .data!.judul.toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 40)}-${fmt === 'wide' ? '16x9' : '9x16'}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      }, 'image/png');
    } catch {
      // Gambar event dari domain lain tidak boleh diekspor → gambar ulang tanpa gambar event.
      setHeroBlocked(true);
      setTimeout(download, 300);
    }
  };

  if (q.isLoading)
    return <Loader2 className="w-5 h-5 animate-spin text-neutral-400 mx-auto my-10" />;
  if (q.isError || !q.data)
    return <p className="text-sm text-red-600 py-6 text-center">Recap belum bisa dimuat.</p>;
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
            <input
              type="checkbox"
              checked={withHero && !heroBlocked}
              disabled={heroBlocked}
              onChange={(e) => setWithHero(e.target.checked)}
              className="accent-brand-500"
            />
            <ImageIcon className="w-4 h-4 text-neutral-500" /> Pakai gambar event
          </label>
        ) : null}
        <span className="flex-1" />
        <button
          onClick={download}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-brand-500 hover:bg-brand-600"
        >
          <Download className="w-4 h-4" /> Unduh PNG
        </button>
      </div>
      {q.data.rincian ? <RincianTable r={q.data.rincian} /> : null}
      {heroBlocked ? (
        <p className="text-xs text-amber-700">
          Gambar event tidak bisa dimuat, jadi recap dibuat tanpa gambar event.
        </p>
      ) : null}
      <div className="rounded-2xl border border-neutral-200 bg-neutral-50 p-3 flex justify-center">
        <canvas
          ref={cv}
          className="rounded-xl shadow-sm"
          style={{
            width: fmt === 'wide' ? '100%' : 'min(360px, 100%)',
            maxWidth: fmt === 'wide' ? 960 : 360,
            height: 'auto',
          }}
        />
      </div>
      <p className="text-[11px] text-neutral-400">
        Angka diambil otomatis dari data event. Gambar recap untuk jemaat hanya memuat info esensial
        (tanpa ulasan &amp; rating).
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
  const rows: {
    l: string;
    sub: string;
    v: Rincian;
    Icon: typeof ClipboardCheck;
    strong?: boolean;
  }[] = [
    {
      l: 'Daftar lebih dulu',
      sub: 'mendaftar sebelum datang',
      v: r.terdaftar,
      Icon: ClipboardCheck,
    },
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
                    {x.sub ? (
                      <div className="text-[11px] text-neutral-500 font-normal">{x.sub}</div>
                    ) : null}
                  </div>
                </div>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{f(x.v.jemaat)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{f(x.v.newComer)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{f(x.v.visitor)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-bold text-neutral-900">
                {f(x.v.total)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
