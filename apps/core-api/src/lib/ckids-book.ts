/**
 * Buku Hadir CKids (Els App 2.5.2) — satu cap "HADIR" berlogo CKids per pertemuan:
 *   - ibadah anak (`ibadah.isKidsIbadah`) yang sudah check-in (reservasi JOIN),
 *   - event anak (`event.isKidsEvent`) yang sudah HADIR.
 * Kehadiran pelayan otomatis (`checkinMethod` PELAYAN) tidak dihitung.
 * Satu buku = satu tahun kalender (Jan–Des), buku pertama mulai tahun anak terdaftar di Els App.
 *
 * Unduh: POST /admin/me/children-attendance-book/link → GET /public/ckids-book/:token
 * (print view HTML → Simpan sebagai PDF), token HMAC 10 menit, hubungan orang tua/wali dicek ulang.
 */
import crypto from 'node:crypto';
import { prisma } from '@ecc/database';
import { esc } from './print-report.js';
import { REPORT_CSS } from './cabang-report-html.js';
import { CKIDS_STAMP_DATA_URL } from './ckids-stamp.js';
import { tzOr } from './tz.js';

export type CkidsStamp = {
  id: string;
  jenis: 'IBADAH' | 'EVENT';
  judul: string;
  cabang: string | null;
  /** YYYY-MM-DD (tanggal pertemuan, zona cabang). */
  tanggal: string;
  /** HH:mm check-in (zona cabang), null bila tidak tercatat. */
  jam: string | null;
};

const ymd = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const hm = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.');
const NOT_PELAYAN = { OR: [{ checkinMethod: null }, { checkinMethod: { not: 'PELAYAN' } }] };

/** Usia (tahun penuh) hari ini di zona cabang; null bila tanggal lahir kosong. */
function usiaTahun(lahir: Date | null, tz: string): number | null {
  if (!lahir) return null;
  const [y, m, d] = ymd(new Date(), tz).split('-').map(Number) as [number, number, number];
  const ly = lahir.getUTCFullYear();
  const lm = lahir.getUTCMonth() + 1;
  const ld = lahir.getUTCDate();
  const age = y - ly - (m < lm || (m === lm && d < ld) ? 1 : 0);
  return age >= 0 && age < 150 ? age : null;
}

export async function computeCkidsBook(anakId: string, tahunQ?: number) {
  const anak = await prisma.jemaat.findUnique({
    where: { id: anakId },
    select: { id: true, namaLengkap: true, fotoUrl: true, tanggalLahir: true, createdAt: true, cabang: { select: { nama: true, timezone: true } } },
  });
  if (!anak) return null;
  const tzAnak = tzOr(anak.cabang?.timezone);
  const nowYear = Number(ymd(new Date(), tzAnak).slice(0, 4));
  const startYear = Math.min(nowYear, Number(ymd(anak.createdAt, tzAnak).slice(0, 4)));
  const tahun = Math.min(nowYear, Math.max(startYear, Number(tahunQ) || nowYear));
  const tahunList = Array.from({ length: nowYear - startYear + 1 }, (_, i) => nowYear - i);
  const from = new Date(Date.UTC(tahun, 0, 1));
  const to = new Date(Date.UTC(tahun + 1, 0, 1));
  // Rentang lebar untuk waktu instan (zona cabang bisa ±1 hari dari UTC) — disaring ulang per tanggal lokal.
  const fromWide = new Date(from.getTime() - 86_400_000);
  const toWide = new Date(to.getTime() + 86_400_000);

  const [resv, parts] = await Promise.all([
    prisma.reservasi.findMany({
      where: { jemaatId: anakId, status: 'JOIN', tanggalIbadah: { gte: from, lt: to }, ibadah: { isKidsIbadah: true }, ...NOT_PELAYAN },
      orderBy: [{ tanggalIbadah: 'asc' }, { joinedAt: 'asc' }],
      take: 1000,
      select: { id: true, tanggalIbadah: true, joinedAt: true, ibadah: { select: { nama: true, cabang: { select: { nama: true, timezone: true } } } } },
    }),
    prisma.eventParticipation.findMany({
      where: {
        jemaatId: anakId,
        status: 'HADIR',
        event: { isKidsEvent: true },
        OR: [{ attendedAt: { gte: fromWide, lt: toWide } }, { attendedAt: null, event: { tanggalMulai: { gte: fromWide, lt: toWide } } }],
        AND: [NOT_PELAYAN],
      },
      take: 500,
      select: { id: true, attendedAt: true, event: { select: { judul: true, tanggalMulai: true, cabang: { select: { nama: true, timezone: true } } } } },
    }),
  ]);

  const stamps: CkidsStamp[] = [];
  for (const r of resv) {
    const tz = tzOr(r.ibadah.cabang?.timezone);
    stamps.push({
      id: r.id,
      jenis: 'IBADAH',
      judul: r.ibadah.nama,
      cabang: r.ibadah.cabang?.nama ?? null,
      tanggal: r.tanggalIbadah.toISOString().slice(0, 10),
      jam: r.joinedAt ? hm(r.joinedAt, tz) : null,
    });
  }
  for (const p of parts) {
    const tz = tzOr(p.event.cabang?.timezone ?? anak.cabang?.timezone);
    const at = p.attendedAt ?? p.event.tanggalMulai;
    const tanggal = ymd(at, tz);
    if (!tanggal.startsWith(String(tahun))) continue;
    stamps.push({
      id: p.id,
      jenis: 'EVENT',
      judul: p.event.judul,
      cabang: p.event.cabang?.nama ?? null,
      tanggal,
      jam: p.attendedAt ? hm(p.attendedAt, tz) : null,
    });
  }
  stamps.sort((a, b) => (a.tanggal + (a.jam ?? '')).localeCompare(b.tanggal + (b.jam ?? '')));

  return {
    anak: {
      id: anak.id,
      nama: anak.namaLengkap,
      cabang: anak.cabang?.nama ?? null,
      terdaftarAt: anak.createdAt.toISOString(),
      fotoUrl: anak.fotoUrl,
      usia: usiaTahun(anak.tanggalLahir, tzAnak),
    },
    tahun,
    tahunList,
    total: stamps.length,
    ibadahCount: stamps.filter((s) => s.jenis === 'IBADAH').length,
    eventCount: stamps.filter((s) => s.jenis === 'EVENT').length,
    stamps,
  };
}

// ------------------------------------------------------------------ tautan unduh

const SECRET = process.env.REPORT_LINK_SECRET ?? process.env.JWT_SECRET ?? 'dev-report-secret';
export const CKIDS_BOOK_TTL_SEC = 10 * 60;
export type CkidsBookPayload = { a: string; j: string; y: number; l: 'id' | 'en'; exp: number };
const sign = (body: string) => crypto.createHmac('sha256', SECRET).update(`ckids-book:${body}`).digest('base64url');

export function createCkidsBookToken(p: Omit<CkidsBookPayload, 'exp'>): string {
  const body = Buffer.from(JSON.stringify({ ...p, exp: Math.floor(Date.now() / 1000) + CKIDS_BOOK_TTL_SEC })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function verifyCkidsBookToken(token: string): CkidsBookPayload | null {
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CkidsBookPayload;
    if (!p?.a || !p?.j || !Number.isFinite(p.y)) return null;
    if (!Number.isFinite(p.exp) || p.exp < Math.floor(Date.now() / 1000)) return null;
    return p;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ print view

const MONTHS = {
  id: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
/** Kemiringan cap tetap per id (seperti dicap tangan, tidak berubah tiap dibuka). */
export function stampAngle(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (Math.abs(h) % 17) - 8;
}

/** Warna cap & halaman bulan bergantian — sama dengan app (`AttendanceBook.tsx` KID_COLORS). */
const KID_COLORS = [
  { ink: '#F97316', page: '#FFF7ED', edge: '#FDBA74', title: '#C2410C' },
  { ink: '#EC4899', page: '#FDF2F8', edge: '#F9A8D4', title: '#BE185D' },
  { ink: '#0EA5E9', page: '#F0F9FF', edge: '#7DD3FC', title: '#0369A1' },
  { ink: '#22C55E', page: '#F0FDF4', edge: '#86EFAC', title: '#15803D' },
  { ink: '#8B5CF6', page: '#F5F3FF', edge: '#C4B5FD', title: '#6D28D9' },
  { ink: '#EAB308', page: '#FEFCE8', edge: '#FDE047', title: '#A16207' },
];

export function renderCkidsBookHtml(opts: {
  lang: 'id' | 'en';
  isMobileUa: boolean;
  book: NonNullable<Awaited<ReturnType<typeof computeCkidsBook>>>;
  /** URL foto anak (absolut, https) atau null → inisial. */
  fotoAbs: string | null;
  dicetakOleh: string;
}) {
  const { lang, book: b } = opts;
  const L = (id: string, en: string) => (lang === 'en' ? en : id);
  const generated = new Date().toLocaleString(lang === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
  const byMonth = new Map<number, CkidsStamp[]>();
  for (const s of b.stamps) {
    const m = Number(s.tanggal.slice(5, 7)) - 1;
    byMonth.set(m, [...(byMonth.get(m) ?? []), s]);
  }
  const dayLabel = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : 'id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  let stampNo = 0;
  const months = [...byMonth.keys()]
    .sort((x, y) => x - y)
    .map((m) => {
      const col = KID_COLORS[m % KID_COLORS.length]!;
      const list = byMonth.get(m)!;
      const cells = list
        .map((s) => {
          const ink = KID_COLORS[stampNo++ % KID_COLORS.length]!.ink;
          return `<div class="st"><i class="stamp" style="background:${ink};transform:rotate(${stampAngle(s.id)}deg)"></i>
<div class="st-d">${esc(dayLabel(s.tanggal))}</div><div class="st-t">${s.jenis === 'EVENT' ? `<b>Event</b> · ` : ''}${esc(s.judul)}</div></div>`;
        })
        .join('');
      return `<div class="mon" style="background:${col.page};border-color:${col.edge}"><div class="mon-h"><span style="color:${col.title}">✦ ${MONTHS[lang][m]}</span><span class="mon-n" style="background:${col.ink}">${list.length} ${L('cap', 'stamps')}</span></div><div class="grid">${cells}</div></div>`;
    })
    .join('');
  const initials = b.anak.nama
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  const foto = opts.fotoAbs
    ? `<img class="ava" src="${esc(opts.fotoAbs)}" alt=""/>`
    : `<div class="ava ava-i">${esc(initials)}</div>`;
  const dots = [
    [44, 8, 10, '#FDE047'], [30, 3, 6, '#F9A8D4'], [62, 5, 6, '#86EFAC'], [76, 14, 9, '#7DD3FC'],
    [92, 40, 12, '#FDE047'], [86, 82, 8, '#F9A8D4'], [3, 80, 8, '#86EFAC'], [48, 88, 6, '#7DD3FC'],
  ]
    .map(([l, t, z, c]) => `<i class="dot" style="left:${l}%;top:${t}%;width:${z}px;height:${z}px;background:${c}"></i>`)
    .join('');
  const CSS = `
  body { background: #fffaf3; }
  .cover { position: relative; overflow: hidden; border-radius: 26px; padding: 18px 20px; color: #fff; background: linear-gradient(135deg, #f97316, #c2410c); }
  .cover .dot { position: absolute; border-radius: 50%; opacity: .95; }
  .cover:after { content: ''; position: absolute; right: -40px; bottom: -50px; width: 170px; height: 170px; border-radius: 50%; background: rgba(255,255,255,.12); }
  .tag { display: inline-block; background: rgba(255,255,255,.22); border-radius: 999px; padding: 3px 10px; font-size: 9.5px; font-weight: 800; letter-spacing: .12em; }
  .who { display: flex; align-items: center; gap: 16px; margin-top: 12px; position: relative; z-index: 1; }
  .ava-wrap { position: relative; background: #fff; border-radius: 50%; padding: 4px; transform: rotate(-4deg); }
  .ava { width: 84px; height: 84px; border-radius: 50%; object-fit: cover; display: block; }
  .ava-i { background: linear-gradient(135deg, #fb923c, #c2410c); color: #fff; font-size: 30px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .ava-star { position: absolute; right: -4px; bottom: -2px; width: 26px; height: 26px; border-radius: 50%; background: #fde047; border: 2px solid #fff; color: #a16207; font-size: 14px; display: flex; align-items: center; justify-content: center; }
  .who h1 { font-size: 26px; margin: 0; font-weight: 900; line-height: 1.1; }
  .age { display: inline-block; margin-top: 6px; background: #fde047; color: #713f12; font-weight: 800; border-radius: 999px; padding: 2px 11px; font-size: 11px; }
  .meta2 { font-size: 9.5px; opacity: .9; margin-top: 6px; }
  .count { display: flex; gap: 10px; align-items: center; margin-top: 14px; position: relative; z-index: 1; }
  .big { background: #fff; color: #ea580c; border-radius: 16px; padding: 6px 14px; text-align: center; transform: rotate(-2deg); }
  .big b { display: block; font-size: 28px; font-weight: 900; line-height: 1; } .big span { font-size: 8.5px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: #c2410c; }
  .pill { background: rgba(255,255,255,.22); border-radius: 999px; padding: 4px 11px; font-size: 10.5px; font-weight: 700; }
  .mon { margin-top: 12px; break-inside: avoid; border: 2px dashed; border-radius: 22px; padding: 10px 12px 8px; }
  .mon-h { display: flex; justify-content: space-between; align-items: center; font-weight: 900; font-size: 14px; margin-bottom: 4px; }
  .mon-n { color: #fff; font-size: 9.5px; font-weight: 800; border-radius: 999px; padding: 2px 9px; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px 6px; }
  .st { text-align: center; break-inside: avoid; }
  .stamp { display: block; width: 76px; height: 76px; margin: 2px auto 3px; -webkit-mask: url(${CKIDS_STAMP_DATA_URL}) center / contain no-repeat; mask: url(${CKIDS_STAMP_DATA_URL}) center / contain no-repeat; }
  .st-d { font-size: 9px; font-weight: 800; color: #262626; } .st-t { font-size: 8.5px; color: #737373; line-height: 1.25; word-break: break-word; }
  .empty { margin-top: 14px; background: #fff7ed; border: 2px dashed #fdba74; border-radius: 22px; padding: 22px; text-align: center; color: #9a3412; font-size: 11.5px; font-weight: 600; }
`;
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><title>${esc(L('Buku Hadir CKids', 'CKids Attendance Book'))} — ${esc(b.anak.nama)} — ${b.tahun}</title>
<style>${REPORT_CSS}${CSS}</style></head><body>
${opts.isMobileUa ? `<div class="noprint"><button onclick="window.print()">${L('Simpan / Cetak PDF', 'Save / Print PDF')}</button><div style="margin-top:6px">${L('Bila dialog cetak tidak muncul: ketuk menu ⋮ → <b>Buka di Chrome</b> → ⋮ → <b>Bagikan</b> → <b>Cetak</b> → Simpan sebagai PDF. iPhone: tombol Bagikan → Cetak / Simpan ke File.', 'If no print dialog appears: tap ⋮ → <b>Open in Chrome</b> → ⋮ → <b>Share</b> → <b>Print</b> → Save as PDF. iPhone: Share → Print / Save to Files.')}</div></div><script>setTimeout(() => window.print(), 1200);</script>` : `<div class="noprint"><strong>Print Preview — ${L('Buku Hadir CKids', 'CKids Attendance Book')}</strong> · ${L('Tekan <kbd>Ctrl/Cmd + P</kbd> lalu pilih “Save as PDF” (aktifkan “Background graphics”).', 'Press <kbd>Ctrl/Cmd + P</kbd> and choose “Save as PDF” (enable “Background graphics”).')}<button onclick="window.print()">Print / Save as PDF</button></div>`}
<div class="page">
  <div class="cover">${dots}
    <span class="tag">★ ${L('BUKU HADIR CKIDS', 'CKIDS ATTENDANCE BOOK')} ${b.tahun}</span>
    <div class="who"><div class="ava-wrap">${foto}<span class="ava-star">★</span></div><div>
      <h1>${esc(b.anak.nama)}</h1>
      ${b.anak.usia != null ? `<span class="age">${b.anak.usia} ${L('tahun', b.anak.usia === 1 ? 'year old' : 'years old')}</span>` : ''}
      <div class="meta2">${b.anak.cabang ? `${esc(b.anak.cabang)} · ` : ''}${L('dibuat', 'generated')} ${esc(generated)} ${L('oleh', 'by')} ${esc(opts.dicetakOleh)}</div>
    </div></div>
    <div class="count"><div class="big"><b>${b.total}</b><span>${L('cap', 'stamps')}</span></div>
      <span class="pill">${b.ibadahCount}× ${L('ibadah anak', 'kids service')}</span><span class="pill">${b.eventCount}× ${L('event anak', 'kids event')}</span></div>
  </div>
  ${months || `<div class="empty">${L('Bukunya masih kosong. Cap muncul setiap kali anak check-in di ibadah anak atau event anak.', 'The book is still empty. A stamp appears every time the child checks in at a kids service or kids event.')}</div>`}
  <div class="foot"><span>Els App · CKids</span><span>${L('Satu cap untuk setiap kehadiran', 'One stamp for every attendance')}</span></div>
</div></body></html>`;
}
