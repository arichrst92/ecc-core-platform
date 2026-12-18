/**
 * Catatan Keuangan — laporan (data JSON untuk app) & PDF (print view HTML).
 *
 * PDF dibuka lewat link bertanda tangan (HMAC) berumur 10 menit yang hanya
 * dibuat untuk anggota AKTIF dompet (POST /admin/me/keuangan/dompet/:id/laporan/link).
 * Saat dibuka, keanggotaan diperiksa ulang. Halaman bertanda "Dokumen pribadi".
 */
import crypto from 'node:crypto';
import { prisma, type Prisma } from '@ecc/database';
import { decryptText } from './crypto-at-rest.js';
import { esc } from './print-report.js';
import { REPORT_CSS } from './cabang-report-html.js';
import { addMonths, monthRange, ymOf } from './keuangan.js';

// ------------------------------------------------------------------ hitung

export type LaporanQuery = { periode: 'BULAN' | 'TAHUN'; bulan?: string; tahun?: number; oleh?: string };
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const thisYm = () => ymOf(new Date());

export async function computeLaporan(d: { id: string; mataUang: string }, q: LaporanQuery) {
  const bulan = q.bulan ?? thisYm();
  const tahun = q.tahun ?? Number(thisYm().slice(0, 4));
  const [from, to] = q.periode === 'BULAN' ? monthRange(bulan) : [new Date(Date.UTC(tahun, 0, 1)), new Date(Date.UTC(tahun + 1, 0, 1))];
  const [pFrom, pTo] =
    q.periode === 'BULAN' ? monthRange(addMonths(bulan, -1)) : [new Date(Date.UTC(tahun - 1, 0, 1)), new Date(Date.UTC(tahun, 0, 1))];
  const trenMonths =
    q.periode === 'BULAN'
      ? Array.from({ length: 6 }, (_, i) => addMonths(bulan, i - 5))
      : Array.from({ length: 12 }, (_, i) => `${tahun}-${String(i + 1).padStart(2, '0')}`);
  const [tFrom] = monthRange(trenMonths[0]!);
  const [, tTo] = monthRange(trenMonths[trenMonths.length - 1]!);
  const base: Prisma.KeuTransaksiWhereInput = { dompetId: d.id, ...(q.oleh ? { dicatatOlehId: q.oleh } : {}) };

  const [kini, lalu, trenRows, kategori] = await Promise.all([
    prisma.keuTransaksi.groupBy({ by: ['kategoriId', 'jenis'], where: { ...base, tanggal: { gte: from, lt: to } }, _sum: { nominal: true }, _count: { _all: true } }),
    prisma.keuTransaksi.groupBy({ by: ['kategoriId', 'jenis'], where: { ...base, tanggal: { gte: pFrom, lt: pTo } }, _sum: { nominal: true } }),
    prisma.keuTransaksi.findMany({ where: { ...base, tanggal: { gte: tFrom, lt: tTo } }, select: { tanggal: true, jenis: true, nominal: true } }),
    prisma.keuKategori.findMany({ where: { dompetId: d.id }, select: { id: true, nama: true, ikon: true } }),
  ]);
  const km = new Map(kategori.map((k) => [k.id, k]));
  const perKategori = (jenis: 'MASUK' | 'KELUAR') =>
    kini
      .filter((r) => r.jenis === jenis)
      .map((r) => ({
        kategoriId: r.kategoriId,
        nama: km.get(r.kategoriId)?.nama ?? '—',
        ikon: km.get(r.kategoriId)?.ikon ?? 'more',
        total: num(r._sum.nominal),
        jumlah: r._count._all,
      }))
      .sort((a, b) => b.total - a.total);
  const keluar = perKategori('KELUAR');
  const masukK = perKategori('MASUK');
  const totalKeluar = keluar.reduce((s, x) => s + x.total, 0);
  const totalMasuk = masukK.reduce((s, x) => s + x.total, 0);

  const tren = trenMonths.map((ym) => ({ bulan: ym, masuk: 0, keluar: 0 }));
  const ti = new Map(tren.map((t, i) => [t.bulan, i]));
  for (const r of trenRows) {
    const i = ti.get(ymOf(r.tanggal));
    if (i == null) continue;
    if (r.jenis === 'MASUK') tren[i]!.masuk += num(r.nominal);
    else tren[i]!.keluar += num(r.nominal);
  }

  const laluMap = new Map(lalu.filter((r) => r.jenis === 'KELUAR').map((r) => [r.kategoriId, num(r._sum.nominal)]));
  const ids = new Set([...keluar.map((k) => k.kategoriId), ...laluMap.keys()]);
  const banding = [...ids]
    .map((id) => {
      const k = keluar.find((x) => x.kategoriId === id)?.total ?? 0;
      const l = laluMap.get(id) ?? 0;
      return { kategoriId: id, nama: km.get(id)?.nama ?? '—', kini: k, lalu: l, selisih: k - l, persen: l > 0 ? Math.round(((k - l) / l) * 100) : null };
    })
    .filter((b) => b.selisih !== 0)
    .sort((a, b) => Math.abs(b.selisih) - Math.abs(a.selisih))
    .slice(0, 5);

  return {
    range: { from, to },
    data: {
      mataUang: d.mataUang,
      periode: q.periode,
      bulan: q.periode === 'BULAN' ? bulan : null,
      tahun: q.periode === 'TAHUN' ? tahun : null,
      totalMasuk,
      totalKeluar,
      selisih: totalMasuk - totalKeluar,
      pengeluaranPerKategori: keluar,
      pemasukanPerKategori: masukK,
      tren,
      banding,
    },
  };
}

// ------------------------------------------------------------------ token

const SECRET = process.env.REPORT_LINK_SECRET ?? process.env.JWT_SECRET ?? 'dev-report-secret';
export const KEU_REPORT_TTL_SEC = 10 * 60;
export type KeuReportPayload = { d: string; j: string; p: 'BULAN' | 'TAHUN'; b?: string; y?: number; o?: string; l: 'id' | 'en'; exp: number };
const sign = (body: string) => crypto.createHmac('sha256', SECRET).update(`keuangan:${body}`).digest('base64url');

export function createKeuReportToken(p: Omit<KeuReportPayload, 'exp'>): string {
  const body = Buffer.from(JSON.stringify({ ...p, exp: Math.floor(Date.now() / 1000) + KEU_REPORT_TTL_SEC })).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function verifyKeuReportToken(token: string): KeuReportPayload | null {
  const [body, sig] = String(token).split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as KeuReportPayload;
    if (!p?.d || !p?.j || (p.p !== 'BULAN' && p.p !== 'TAHUN')) return null;
    if (!Number.isFinite(p.exp) || p.exp < Math.floor(Date.now() / 1000)) return null;
    return p;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ HTML

const NO_DEC = new Set(['IDR', 'JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF', 'TWD']);
const SYM: Record<string, string> = { IDR: 'Rp', USD: 'US$', SGD: 'S$', AUD: 'A$', EUR: '€', GBP: '£', JPY: '¥', MYR: 'RM', HKD: 'HK$', CNY: 'CN¥', KRW: '₩', NZD: 'NZ$', CAD: 'C$', TWD: 'NT$', THB: '฿', PHP: '₱' };
function money(v: number, cur: string, sign = false) {
  const dec = NO_DEC.has(cur) ? 0 : 2;
  const [i, f] = Math.abs(v).toFixed(dec).split('.');
  const s = `${SYM[cur] ?? cur} ${i!.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${f && Number(f) ? `,${f}` : ''}`;
  if (sign) return `${v < 0 ? '−' : v > 0 ? '+' : ''}${s}`;
  return v < 0 ? `−${s}` : s;
}
const pctTxtFor = (lang: 'id' | 'en') => (v: number) => (lang === 'en' ? String(v) : String(v).replace('.', ','));
const COLORS = ['#C2410C', '#EA580C', '#F97316', '#FB923C', '#FDBA74', '#FED7AA'];

function monthName(ym: string, lang: 'id' | 'en', short = false) {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(lang === 'en' ? 'en-GB' : 'id-ID', { timeZone: 'UTC', ...(short ? { month: 'short' } : { month: 'long', year: 'numeric' }) });
}
function dayName(d: Date, lang: 'id' | 'en') {
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'id-ID', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function donutSvg(parts: { value: number; color: string }[]) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 46;
  const c = 2 * Math.PI * r;
  let off = 0;
  const arcs = total
    ? parts
        .map((p) => {
          const len = (p.value / total) * c;
          const el = `<circle r="${r}" cx="60" cy="60" fill="none" stroke="${p.color}" stroke-width="18" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 60 60)"/>`;
          off += len;
          return el;
        })
        .join('')
    : `<circle r="${r}" cx="60" cy="60" fill="none" stroke="#e2e8f0" stroke-width="18"/>`;
  return `<svg viewBox="0 0 120 120" width="118" height="118">${arcs}</svg>`;
}

function trendSvg(tren: { bulan: string; masuk: number; keluar: number }[], lang: 'id' | 'en') {
  const w = 520;
  const h = 130;
  const pad = { l: 6, r: 6, t: 8, b: 18 };
  const max = Math.max(1, ...tren.flatMap((t) => [t.masuk, t.keluar]));
  const gw = (w - pad.l - pad.r) / tren.length;
  const ih = h - pad.t - pad.b;
  const bw = Math.min(14, gw / 3);
  const bars = tren
    .map((t, i) => {
      const x = pad.l + i * gw + gw / 2;
      const hm = (t.masuk / max) * ih;
      const hk = (t.keluar / max) * ih;
      return `<rect x="${x - bw - 1}" y="${pad.t + ih - hm}" width="${bw}" height="${Math.max(1, hm)}" rx="2" fill="#FDBA74"/>
<rect x="${x + 1}" y="${pad.t + ih - hk}" width="${bw}" height="${Math.max(1, hk)}" rx="2" fill="#C2410C"/>
<text x="${x}" y="${h - 5}" text-anchor="middle" font-size="8" fill="#64748b">${esc(monthName(t.bulan, lang, true))}</text>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${bars}</svg>`;
}

export type KeuReportTx = { tanggal: Date; jenis: string; nominal: number; kategori: string; catatan: string | null; oleh: string | null };

export function renderKeuanganReportHtml(opts: {
  lang: 'id' | 'en';
  isMobileUa: boolean;
  dompet: { nama: string; jenis: string; mataUang: string };
  periodLabel: string;
  olehLabel: string | null;
  laporan: Awaited<ReturnType<typeof computeLaporan>>['data'];
  transaksi: KeuReportTx[];
  dicetakOleh: string;
}) {
  const { lang, laporan: r, dompet: d } = opts;
  const L = (id: string, en: string) => (lang === 'en' ? en : id);
  const cur = d.mataUang;
  const pctTxt = pctTxtFor(lang);
  const generated = new Date().toLocaleString(lang === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });

  const katTable = (list: typeof r.pengeluaranPerKategori, total: number, title: string, tone: string) => {
    if (!list.length) return `<div class="card"><div class="card-t">${esc(title)}</div><p class="muted">${L('Belum ada data di periode ini.', 'No data for this period.')}</p></div>`;
    const top = list.slice(0, 5);
    const rest = list.slice(5).reduce((s, x) => s + x.total, 0);
    const parts = [...top.map((x, i) => ({ value: x.total, color: COLORS[i]! })), ...(rest > 0 ? [{ value: rest, color: COLORS[5]! }] : [])];
    const rows = list
      .map(
        (x, i) =>
          `<tr><td><i class="sw" style="background:${i < 5 ? COLORS[i] : COLORS[5]}"></i>${esc(x.nama)}</td><td class="r">${x.jumlah}</td><td class="r">${pctTxt(total ? Math.round((x.total / total) * 1000) / 10 : 0)}%</td><td class="r b">${esc(money(x.total, cur))}</td></tr>`,
      )
      .join('');
    return `<div class="card"><div class="card-h"><div class="card-t">${esc(title)}</div><div class="card-s" style="margin-left:auto;color:${tone};font-weight:700">${esc(money(total, cur))}</div></div>
<div class="kd">${donutSvg(parts)}<table class="kt"><thead><tr><th>${L('Kategori', 'Category')}</th><th class="r">${L('Trx', 'Txn')}</th><th class="r">%</th><th class="r">${L('Jumlah', 'Amount')}</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  };

  const banding = r.banding.length
    ? `<table><thead><tr><th>${L('Kategori', 'Category')}</th><th class="r">${L('Periode lalu', 'Previous')}</th><th class="r">${L('Periode ini', 'This period')}</th><th class="r">${L('Perubahan', 'Change')}</th></tr></thead><tbody>${r.banding
        .map(
          (b) =>
            `<tr><td>${esc(b.nama)}</td><td class="r">${esc(money(b.lalu, cur))}</td><td class="r">${esc(money(b.kini, cur))}</td><td class="r b" style="color:${b.selisih > 0 ? '#b91c1c' : '#047857'}">${b.persen == null ? L('Baru', 'New') : `${b.selisih > 0 ? '▲' : '▼'} ${Math.abs(b.persen)}%`}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : `<p class="muted">${L('Tidak ada perubahan pengeluaran dibanding periode sebelumnya.', 'No spending changes compared with the previous period.')}</p>`;

  const showOleh = d.jenis === 'KELUARGA';
  const txRows = opts.transaksi.length
    ? opts.transaksi
        .map(
          (t) =>
            `<tr><td class="nw">${esc(dayName(t.tanggal, lang))}</td><td>${esc(t.kategori)}</td><td class="note">${esc(t.catatan ?? '')}</td>${showOleh ? `<td>${esc(t.oleh ?? '—')}</td>` : ''}<td class="r b nw" style="color:${t.jenis === 'MASUK' ? '#047857' : '#b91c1c'}">${esc(money(t.jenis === 'MASUK' ? t.nominal : -t.nominal, cur, true))}</td></tr>`,
        )
        .join('')
    : `<tr><td colspan="${showOleh ? 5 : 4}" class="muted">${L('Belum ada transaksi di periode ini.', 'No transactions in this period.')}</td></tr>`;

  const CSS = `
  .priv { margin-top: 8px; background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; border-radius: 10px; padding: 7px 10px; font-size: 9.5px; font-weight: 600; }
  .kd { display: flex; gap: 12px; align-items: center; } .kt { flex: 1; }
  .sw { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; vertical-align: 0; }
  .nw { white-space: nowrap; } .note { word-break: break-word; color: #334155; }
  .tx td { vertical-align: top; } .tx tr { break-inside: avoid; }
  .lg2 { display: flex; gap: 12px; font-size: 9px; color: #475569; margin-top: 2px; } .lg2 i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
`;

  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><title>${esc(L('Laporan Keuangan', 'Finance Report'))} — ${esc(d.nama)} — ${esc(opts.periodLabel)}</title>
<style>${REPORT_CSS}${CSS}</style></head><body>
${opts.isMobileUa ? `<div class="noprint"><button onclick="window.print()">${L('Simpan / Cetak PDF', 'Save / Print PDF')}</button><div style="margin-top:6px">${L('Bila dialog cetak tidak muncul: ketuk menu ⋮ → <b>Buka di Chrome</b> → ⋮ → <b>Bagikan</b> → <b>Cetak</b> → Simpan sebagai PDF. iPhone: tombol Bagikan → Cetak / Simpan ke File.', 'If no print dialog appears: tap ⋮ → <b>Open in Chrome</b> → ⋮ → <b>Share</b> → <b>Print</b> → Save as PDF. iPhone: Share → Print / Save to Files.')}</div></div><script>setTimeout(() => window.print(), 800);</script>` : `<div class="noprint"><strong>Print Preview — ${L('Laporan Keuangan', 'Finance Report')}</strong> · ${L('Tekan <kbd>Ctrl/Cmd + P</kbd> lalu pilih “Save as PDF” (aktifkan “Background graphics”).', 'Press <kbd>Ctrl/Cmd + P</kbd> and choose “Save as PDF” (enable “Background graphics”).')}<button onclick="window.print()">Print / Save as PDF</button></div>`}
<div class="page">
  <div class="hero">
    <div class="eyebrow">${L('Catatan Keuangan', 'Finance Notes')} · ${d.jenis === 'KELUARGA' ? L('Dompet Keluarga', 'Family wallet') : L('Dompet Pribadi', 'Personal wallet')}</div>
    <h1>${esc(d.nama)}</h1>
    <div class="meta">${esc(cur)}${opts.olehLabel ? ` · ${L('dicatat oleh', 'recorded by')} ${esc(opts.olehLabel)}` : ''} · ${L('dibuat', 'generated')} ${esc(generated)} ${L('oleh', 'by')} ${esc(opts.dicetakOleh)}</div>
    <div class="period">${esc(opts.periodLabel)}</div>
  </div>
  <div class="priv">${L('Dokumen pribadi — catatan keuangan ini tidak terlihat oleh gereja maupun orang lain. Simpan dengan aman.', 'Private document — these finance notes are not visible to the church or anyone else. Keep it safe.')}</div>

  <h2 class="sec">${L('Ringkasan', 'Summary')}</h2>
  <div class="kpis">
    <div class="kpi"><div class="kpi-label">${L('Pemasukan', 'Income')}</div><div class="kpi-v" style="color:#047857">${esc(money(r.totalMasuk, cur))}</div></div>
    <div class="kpi"><div class="kpi-label">${L('Pengeluaran', 'Expense')}</div><div class="kpi-v" style="color:#b91c1c">${esc(money(r.totalKeluar, cur))}</div></div>
    <div class="kpi"><div class="kpi-label">${L('Selisih', 'Balance')}</div><div class="kpi-v">${esc(money(r.selisih, cur, true))}</div><div class="kpi-s">${opts.transaksi.length} ${L('transaksi', 'transactions')}</div></div>
  </div>

  <h2 class="sec">${L('Per kategori', 'By category')}</h2>
  ${katTable(r.pengeluaranPerKategori, r.totalKeluar, L('Pengeluaran', 'Expense'), '#b91c1c')}
  ${katTable(r.pemasukanPerKategori, r.totalMasuk, L('Pemasukan', 'Income'), '#047857')}

  <h2 class="sec">${r.periode === 'BULAN' ? L('Tren 6 bulan', '6-month trend') : L('Tren 12 bulan', '12-month trend')}</h2>
  <div class="card">${trendSvg(r.tren, lang)}<div class="lg2"><span><i style="background:#FDBA74"></i>${L('Masuk', 'In')}</span><span><i style="background:#C2410C"></i>${L('Keluar', 'Out')}</span></div>
  <table style="margin-top:6px"><thead><tr><th>${L('Bulan', 'Month')}</th><th class="r">${L('Masuk', 'In')}</th><th class="r">${L('Keluar', 'Out')}</th><th class="r">${L('Selisih', 'Balance')}</th></tr></thead><tbody>${r.tren
    .map((t) => `<tr><td>${esc(monthName(t.bulan, lang))}</td><td class="r">${esc(money(t.masuk, cur))}</td><td class="r">${esc(money(t.keluar, cur))}</td><td class="r b">${esc(money(t.masuk - t.keluar, cur, true))}</td></tr>`)
    .join('')}</tbody></table></div>

  <h2 class="sec">${L('Dibanding periode sebelumnya (pengeluaran)', 'Compared with previous period (expense)')}</h2>
  <div class="card">${banding}</div>

  <h2 class="sec">${L('Daftar transaksi', 'Transactions')}</h2>
  <div class="card"><table class="tx"><thead><tr><th>${L('Tanggal', 'Date')}</th><th>${L('Kategori', 'Category')}</th><th>${L('Catatan', 'Note')}</th>${showOleh ? `<th>${L('Dicatat oleh', 'Recorded by')}</th>` : ''}<th class="r">${L('Nominal', 'Amount')}</th></tr></thead><tbody>${txRows}</tbody></table></div>

  <div class="foot"><span>Els App · ${L('Catatan Keuangan', 'Finance Notes')}</span><span>${L('Dokumen pribadi', 'Private document')}</span></div>
</div></body></html>`;
}

/** Transaksi periode laporan (lengkap, catatan dibuka) untuk PDF. Maks 5.000 baris. */
export async function reportTransactions(dompetId: string, from: Date, to: Date, oleh?: string): Promise<KeuReportTx[]> {
  const rows = await prisma.keuTransaksi.findMany({
    where: { dompetId, tanggal: { gte: from, lt: to }, ...(oleh ? { dicatatOlehId: oleh } : {}) },
    orderBy: [{ tanggal: 'asc' }, { createdAt: 'asc' }],
    take: 5000,
    select: { tanggal: true, jenis: true, nominal: true, catatan: true, dicatatOlehId: true, kategori: { select: { nama: true } } },
  });
  const ids = [...new Set(rows.map((r) => r.dicatatOlehId).filter((x): x is string => !!x))];
  const people = ids.length ? await prisma.jemaat.findMany({ where: { id: { in: ids } }, select: { id: true, namaLengkap: true } }) : [];
  const pm = new Map(people.map((p) => [p.id, p.namaLengkap]));
  return rows.map((r) => {
    let catatan: string | null = null;
    try {
      catatan = (decryptText(r.catatan) as string | null) ?? null;
    } catch {
      catatan = null;
    }
    return {
      tanggal: r.tanggal,
      jenis: r.jenis,
      nominal: num(r.nominal),
      kategori: r.kategori.nama,
      catatan,
      oleh: r.dicatatOlehId ? pm.get(r.dicatatOlehId) ?? null : null,
    };
  });
}

export { monthName as keuMonthName };
