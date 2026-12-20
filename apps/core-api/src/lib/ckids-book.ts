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

export async function computeCkidsBook(anakId: string, tahunQ?: number) {
  const anak = await prisma.jemaat.findUnique({
    where: { id: anakId },
    select: { id: true, namaLengkap: true, createdAt: true, cabang: { select: { nama: true, timezone: true } } },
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
    anak: { id: anak.id, nama: anak.namaLengkap, cabang: anak.cabang?.nama ?? null, terdaftarAt: anak.createdAt.toISOString() },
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

export function renderCkidsBookHtml(opts: {
  lang: 'id' | 'en';
  isMobileUa: boolean;
  book: NonNullable<Awaited<ReturnType<typeof computeCkidsBook>>>;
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
  const months = [...byMonth.keys()]
    .sort((x, y) => x - y)
    .map((m) => {
      const list = byMonth.get(m)!;
      const cells = list
        .map(
          (s) => `<div class="st"><img src="${CKIDS_STAMP_DATA_URL}" alt="" style="transform:rotate(${stampAngle(s.id)}deg)"/>
<div class="st-d">${esc(dayLabel(s.tanggal))}${s.jam ? ` · ${esc(s.jam)}` : ''}</div><div class="st-t">${s.jenis === 'EVENT' ? `<b>Event</b> · ` : ''}${esc(s.judul)}</div></div>`,
        )
        .join('');
      return `<div class="mon"><div class="mon-h"><span>${MONTHS[lang][m]} ${b.tahun}</span><span class="mon-n">${list.length} ${L('cap', 'stamps')}</span></div><div class="grid">${cells}</div></div>`;
    })
    .join('');
  const CSS = `
  .cover { display: flex; align-items: center; gap: 14px; }
  .cover img { width: 74px; height: 74px; background: #fff; border-radius: 50%; padding: 4px; }
  .kpis3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 10px; }
  .kpi3 { background: #fff; border: 1px solid #fed7aa; border-radius: 12px; padding: 8px 10px; }
  .kpi3 .v { font-size: 20px; font-weight: 800; color: #c2410c; } .kpi3 .l { font-size: 9px; color: #64748b; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
  .mon { margin-top: 12px; break-inside: avoid; background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 10px 12px; }
  .mon-h { display: flex; justify-content: space-between; font-weight: 800; font-size: 12px; color: #0f172a; margin-bottom: 6px; }
  .mon-n { color: #c2410c; font-size: 10px; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px 6px; }
  .st { text-align: center; break-inside: avoid; }
  .st img { width: 78px; height: 78px; display: block; margin: 0 auto 2px; opacity: .92; }
  .st-d { font-size: 9px; font-weight: 700; color: #0f172a; } .st-t { font-size: 8.5px; color: #64748b; line-height: 1.25; word-break: break-word; }
  .empty { margin-top: 14px; background: #fff; border: 1px dashed #fdba74; border-radius: 14px; padding: 18px; text-align: center; color: #9a3412; font-size: 11px; }
`;
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><title>${esc(L('Buku Hadir CKids', 'CKids Attendance Book'))} — ${esc(b.anak.nama)} — ${b.tahun}</title>
<style>${REPORT_CSS}${CSS}</style></head><body>
${opts.isMobileUa ? `<div class="noprint"><button onclick="window.print()">${L('Simpan / Cetak PDF', 'Save / Print PDF')}</button><div style="margin-top:6px">${L('Bila dialog cetak tidak muncul: ketuk menu ⋮ → <b>Buka di Chrome</b> → ⋮ → <b>Bagikan</b> → <b>Cetak</b> → Simpan sebagai PDF. iPhone: tombol Bagikan → Cetak / Simpan ke File.', 'If no print dialog appears: tap ⋮ → <b>Open in Chrome</b> → ⋮ → <b>Share</b> → <b>Print</b> → Save as PDF. iPhone: Share → Print / Save to Files.')}</div></div><script>setTimeout(() => window.print(), 900);</script>` : `<div class="noprint"><strong>Print Preview — ${L('Buku Hadir CKids', 'CKids Attendance Book')}</strong> · ${L('Tekan <kbd>Ctrl/Cmd + P</kbd> lalu pilih “Save as PDF” (aktifkan “Background graphics”).', 'Press <kbd>Ctrl/Cmd + P</kbd> and choose “Save as PDF” (enable “Background graphics”).')}<button onclick="window.print()">Print / Save as PDF</button></div>`}
<div class="page">
  <div class="hero"><div class="cover"><img src="${CKIDS_STAMP_DATA_URL}" alt="CKids"/><div>
    <div class="eyebrow">${L('Buku Hadir CKids', 'CKids Attendance Book')}</div>
    <h1>${esc(b.anak.nama)}</h1>
    <div class="meta">${b.anak.cabang ? `${esc(b.anak.cabang)} · ` : ''}${L('dibuat', 'generated')} ${esc(generated)} ${L('oleh', 'by')} ${esc(opts.dicetakOleh)}</div>
    <div class="period">${L('Tahun', 'Year')} ${b.tahun}</div>
  </div></div></div>
  <div class="kpis3">
    <div class="kpi3"><div class="l">${L('Total cap', 'Total stamps')}</div><div class="v">${b.total}</div></div>
    <div class="kpi3"><div class="l">${L('Ibadah anak', 'Kids service')}</div><div class="v">${b.ibadahCount}</div></div>
    <div class="kpi3"><div class="l">${L('Event anak', 'Kids event')}</div><div class="v">${b.eventCount}</div></div>
  </div>
  ${months || `<div class="empty">${L('Belum ada cap di tahun ini. Cap muncul setiap kali anak check-in di ibadah anak atau event anak.', 'No stamps this year yet. A stamp appears every time the child checks in at a kids service or kids event.')}</div>`}
  <div class="foot"><span>Els App · CKids</span><span>${L('Satu cap untuk setiap kehadiran', 'One stamp for every attendance')}</span></div>
</div></body></html>`;
}
