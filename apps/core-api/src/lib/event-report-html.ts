/**
 * Laporan Event — PDF format ringkasan eksekutif (2026-11), gaya sama dengan
 * Laporan Ibadah (lib/ibadah-report-html.ts). Isi lama tetap ada: ringkasan,
 * cara check-in, tabel per event, ulasan, daftar tamu. Tambahan: pembanding
 * periode lalu, keuangan, kuota, tidak datang, pelayan, perjalanan tamu, sorotan.
 */
import { ideaLogoSvg } from './idea-logo.js';
import { reportIcon } from './report-icons.js';
import { esc, fmtTgl } from './print-report.js';
import { CHECKIN_METHODS, METHOD_LABEL, type MethodCount } from './attendance-report.js';
import { REPORT_CSS, SLIDE_CSS, barRow, donut, kpi, n, pctTxt, section } from './cabang-report-html.js';
import { reviewSectionHtml } from './service-review-html.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EventReportData = any;

const METHOD_COLOR: Record<string, string> = {
  SCAN: '#7c3aed',
  SELF: '#f97316',
  WALK_IN: '#10b981',
  LATE: '#f59e0b',
  MANUAL: '#3b82f6',
  UNKNOWN: '#cbd5e1',
};
const KATEGORI_LABEL: Record<string, string> = { VISITOR: 'Visitor', NEW_COMER: 'New Comer' };
const STATUS_LABEL: Record<string, string> = { DAFTAR: 'Daftar', MENUNGGU_VERIFIKASI: 'Menunggu verifikasi', BAYAR: 'Bayar', HADIR: 'Hadir' };

export const rupiah = (v: number | null | undefined) => (v == null ? '—' : `Rp ${Math.round(v).toLocaleString('id-ID')}`);
const ymd = (d: string | Date) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

const growthBadge = (g: number | null | undefined, has: boolean) =>
  !has
    ? ''
    : g == null
      ? '<span class="gb gb-n">— vs periode lalu</span>'
      : g >= 0
        ? `<span class="gb gb-up">▲ ${pctTxt(g)} vs periode lalu</span>`
        : `<span class="gb gb-down">▼ ${pctTxt(Math.abs(g))} vs periode lalu</span>`;

export function renderEventReportHtml(d: EventReportData, opts: { isMobileUa: boolean }): string {
  const s = d.summary;
  const x = d.exec;
  const hasPrev = !!x?.prev;
  const generated = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
  const scope = [d.filters.cabang ? `Cabang ${d.filters.cabang}` : 'Semua cabang', d.filters.event ? `Event ${d.filters.event}` : 'Semua event'].join(' · ');
  const uang = x?.keuangan ? x.keuangan.diterima + x.keuangan.donasiTambahan : null;
  const withB = (html: string, g: number | null | undefined) => html.replace('</div></div>', `</div>${growthBadge(g, hasPrev)}</div>`);

  const kpis = `<div class="kpis">
    ${withB(kpi('🎟️', 'Event', n(s.event), x?.pelayan?.event ? `${n(x.pelayan.event)} event punya tim pelayan` : 'event di periode ini', '#f97316'), x?.growth?.event)}
    ${withB(kpi('👥', 'Peserta terdaftar', n(s.terdaftar), s.batal ? `${n(s.batal)} batal` : 'tidak termasuk yang batal', '#3b82f6'), x?.growth?.terdaftar)}
    ${withB(
      kpi('✅', 'Hadir', n(s.hadir), `${s.persenHadir == null ? '—' : `${s.persenHadir}%`} dari terdaftar${s.eventTanpaPersen ? ` · ${n(s.eventTanpaPersen)} event tanpa absensi/belum mulai tidak dihitung` : ''}`, '#10b981'),
      x?.growth?.hadir,
    )}
    ${withB(kpi('🙋', 'Tamu hadir', n(s.tamuHadir), `${n(s.tamuUnik)} tamu unik · New Comer ${n(s.tamuKategori?.NEW_COMER)} · Visitor ${n(s.tamuKategori?.VISITOR)}`, '#8b5cf6'), x?.growth?.tamuHadir)}
    ${withB(kpi('💰', 'Pemasukan diterima', rupiah(uang), x?.keuangan ? `${n(x.keuangan.pembayar)} pembayaran · menunggu ${rupiah(x.keuangan.menunggu)}` : '—', '#0ea5e9'), x?.growth?.diterima)}
    ${kpi('⭐', 'Rating', d.reviews.overall.avg != null ? `${d.reviews.overall.avg} ★` : '—', `${n(d.reviews.overall.count)} ulasan`, '#f59e0b')}
  </div>`;
  const prevLine = x?.prev
    ? `<p class="muted small">Pembanding: periode sebelumnya dengan panjang sama (${fmtTgl(x.prev.from)} – ${fmtTgl(x.prev.to)}) — ${n(x.prev.event)} event, ${n(x.prev.terdaftar)} terdaftar, ${n(x.prev.hadir)} hadir${
        x.prev.persenHadir == null ? '' : ` (${x.prev.persenHadir}%)`
      }, pemasukan ${rupiah(x.prev.diterima)}.</p>`
    : '';

  // Sorotan
  const evs = (d.events ?? []) as {
    eventId: string;
    judul: string;
    tanggalMulai: string;
    cabang: string | null;
    terdaftar: number;
    hadir: number;
    persenHadir: number | null;
    batal: number;
    tamuHadir: number;
    tamuTerdaftar: number;
    ratingAvg: number | null;
    ratingCount: number;
    methods: MethodCount;
    quotaPeserta: number | null;
    kuotaPersen: number | null;
    tidakDatang: number | null;
    pelayan: number;
    pelayanHadir: number;
    uang: { diterima: number; donasiTambahan: number; menunggu: number; pembayar: number } | null;
  }[];
  const top = (arr: typeof evs, f: (e: (typeof evs)[number]) => number | null, label: (e: (typeof evs)[number]) => string) =>
    arr
      .filter((e) => f(e) != null && f(e)! > 0)
      .sort((a, b) => f(b)! - f(a)!)
      .slice(0, 3)
      .map((e) => `<div class="hl"><b>${esc(e.judul)}</b> <span class="muted">${fmtTgl(ymd(e.tanggalMulai))}</span><span class="hl-v">${label(e)}</span></div>`)
      .join('') || '<p class="muted">—</p>';
  const sorotan = `<div class="two">
    <div><div class="sub-t">Kehadiran terbanyak</div>${top(evs, (e) => e.hadir, (e) => n(e.hadir))}</div>
    <div><div class="sub-t">Tamu terbanyak</div>${top(evs, (e) => e.tamuHadir, (e) => n(e.tamuHadir))}</div>
    <div><div class="sub-t">Pemasukan terbesar</div>${top(evs, (e) => (e.uang ? e.uang.diterima + e.uang.donasiTambahan : null), (e) => rupiah(e.uang!.diterima + e.uang!.donasiTambahan))}</div>
    <div><div class="sub-t">Paling banyak tidak datang</div>${top(evs, (e) => e.tidakDatang, (e) => `${n(e.tidakDatang)} orang`)}</div>
  </div>`;

  // Keuangan & kehadiran
  const k = x?.keuangan;
  const keuangan = k
    ? `<div class="big"><div class="big-v" style="color:#0369a1">${rupiah(k.diterima + k.donasiTambahan)}</div><div class="big-s">pemasukan diterima</div></div>
      ${barRow('Pembayaran peserta', rupiah(k.diterima), uang ? (k.diterima / Math.max(1, uang)) * 100 : 0, '#0ea5e9')}
      ${barRow('Donasi tambahan', rupiah(k.donasiTambahan), uang ? (k.donasiTambahan / Math.max(1, uang)) * 100 : 0, '#38bdf8')}
      ${barRow('Menunggu verifikasi', `${rupiah(k.menunggu)} · ${n(k.menungguOrang)} pembayaran`, uang ? Math.min(100, (k.menunggu / Math.max(1, uang)) * 100) : k.menunggu ? 100 : 0, '#f59e0b')}
      <p class="muted small">${n(k.pembayar)} pembayaran terverifikasi.</p>`
    : '<p class="muted">—</p>';
  const ns = x?.noShow;
  const ku = x?.kuota;
  const kehadiran = `
    ${barRow('Hadir dari terdaftar', s.persenHadir == null ? '—' : `${s.persenHadir}%`, s.persenHadir ?? 0, '#10b981')}
    ${ns ? barRow('Tidak datang (event selesai)', `${n(ns.jumlah)} orang${ns.persen == null ? '' : ` · ${pctTxt(ns.persen)}`}`, ns.persen ?? 0, '#ef4444') : ''}
    ${ku && ku.kuota ? barRow('Kuota terisi', `${n(ku.terisi)}/${n(ku.kuota)} · ${pctTxt(ku.persen)}`, ku.persen ?? 0, '#f97316', ` <span class="muted">(${n(ku.event)} event berkuota)</span>`) : ''}
    ${x?.pelayan ? `<div class="sub-t" style="margin-top:8px">Pelayan: <b>${n(x.pelayan.total)}</b> orang di ${n(x.pelayan.event)} event</div>` : ''}
    <p class="muted small">Tidak datang = masih terdaftar tetapi tidak hadir + dibatalkan otomatis karena tidak check-in (hanya event yang mencatat kehadiran & sudah selesai).</p>`;

  const tp = x?.tamuPerjalanan;
  const tamuJourney =
    tp && tp.tamu
      ? `<div class="big"><div class="big-v" style="color:#7c3aed">${pctTxt(tp.persenJadiJemaat ?? 0)}</div><div class="big-s">tamu event sudah jadi jemaat</div></div>
      ${[
        ['Tamu hadir di event', tp.tamu],
        ['Pernah hadir ibadah', tp.hadirIbadah],
        ['Dihubungi / masuk homecell', tp.dihubungi],
        ['Jadi jemaat', tp.jadiJemaat],
        ['Aktif di Els App', tp.aktifApp],
      ]
        .map(([l, v]) => barRow(String(l), n(Number(v)), (Number(v) / tp.tamu) * 100, '#8b5cf6'))
        .join('')}
      <p class="muted small">Status sekarang dari tamu yang hadir di event periode ini.</p>`
      : '<p class="muted">Tidak ada tamu hadir.</p>';

  const methods = donut(
    CHECKIN_METHODS.map((m) => ({ label: METHOD_LABEL[m], value: (s.methods as MethodCount)[m], color: METHOD_COLOR[m] ?? '#cbd5e1' })),
    n(s.hadir),
    'hadir',
  );

  const maxT = Math.max(1, ...evs.map((e) => e.terdaftar));
  const perEvent = evs.length
    ? `<table><thead><tr><th>Tanggal</th><th style="width:24%">Event</th><th class="r">Terdaftar</th><th style="width:9%"></th><th class="r">Hadir</th><th class="r">%</th><th class="r">Batal</th><th class="r">Tidak datang</th><th class="r">Kuota</th><th class="r">Tamu</th><th class="r">Pelayan</th><th class="r">Diterima</th><th class="r">Rating</th></tr></thead><tbody>${evs
        .map(
          (e) =>
            `<tr><td style="white-space:nowrap">${fmtTgl(ymd(e.tanggalMulai))}</td><td><b>${esc(e.judul)}</b><div class="muted" style="font-size:8px">${esc(e.cabang ?? 'Global')}${
              CHECKIN_METHODS.some((m) => e.methods[m] > 0)
                ? ` · ${CHECKIN_METHODS.filter((m) => e.methods[m] > 0)
                    .map((m) => `${METHOD_LABEL[m]} ${e.methods[m]}`)
                    .join(' · ')}`
                : ''
            }</div></td><td class="r b">${n(e.terdaftar)}</td><td><div class="br-t"><div class="br-f" style="width:${(e.terdaftar / maxT) * 100}%;background:#cbd5e1"><div style="height:100%;width:${
              e.terdaftar ? (e.hadir / e.terdaftar) * 100 : 0
            }%;background:#f97316;border-radius:99px"></div></div></div></td><td class="r b">${n(e.hadir)}</td><td class="r">${e.persenHadir == null ? '—' : `${e.persenHadir}%`}</td><td class="r">${
              e.batal || ''
            }</td><td class="r" style="color:#dc2626">${e.tidakDatang == null ? '' : e.tidakDatang || ''}</td><td class="r">${e.quotaPeserta ? `${pctTxt(e.kuotaPersen)}` : ''}</td><td class="r" style="color:#7c3aed">${e.tamuHadir}/${
              e.tamuTerdaftar
            }</td><td class="r" style="color:#0f766e">${e.pelayan ? `${e.pelayan}` : ''}</td><td class="r" style="white-space:nowrap">${e.uang && e.uang.diterima + e.uang.donasiTambahan ? rupiah(e.uang.diterima + e.uang.donasiTambahan) : ''}${
              e.uang?.menunggu ? `<div style="font-size:8px;color:#b45309">+${rupiah(e.uang.menunggu)} menunggu</div>` : ''
            }</td><td class="r">${e.ratingAvg != null ? `${String(e.ratingAvg).replace('.', ',')}★ <span class="muted">(${e.ratingCount})</span>` : '—'}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="muted">Tidak ada event di periode ini.</p>';

  const guests = d.guests.length
    ? `<table><thead><tr><th>Event</th><th>Nama</th><th>No HP</th><th>Kategori</th><th>Status</th><th>Dibawa oleh</th></tr></thead><tbody>${d.guests
        .map(
          (g: { eventJudul: string; namaLengkap: string; noHp: string | null; kategori: string; status: string; walkIn: boolean; inviter: string | null }) =>
            `<tr><td>${esc(g.eventJudul)}</td><td><b>${esc(g.namaLengkap)}</b></td><td>${esc(g.noHp ?? '')}</td><td>${esc(KATEGORI_LABEL[g.kategori] ?? '')}</td><td>${esc(
              STATUS_LABEL[g.status] ?? g.status,
            )}</td><td>${esc(g.walkIn ? 'Walk-in' : (g.inviter ?? ''))}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="muted">Tidak ada tamu.</p>';

  const periodTxt = d.period ? `${d.period.label ? `${esc(d.period.label)} · ` : ''}${fmtTgl(d.period.from)} – ${fmtTgl(d.period.to)}` : 'Satu event';

  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>Laporan Event — ${d.period ? `${d.period.from} s.d. ${d.period.to}` : 'event'}</title>
<style>${REPORT_CSS}${SLIDE_CSS}
  .gb { display: inline-block; margin-top: 4px; font-size: 8.5px; font-weight: 700; padding: 1px 6px; border-radius: 999px; }
  .gb-up { background: #dcfce7; color: #15803d; } .gb-down { background: #fee2e2; color: #b91c1c; } .gb-n { background: #f1f5f9; color: #94a3b8; }
  .hl { display: flex; gap: 6px; align-items: baseline; font-size: 9px; padding: 3px 0; border-bottom: 1px solid #f1f5f9; } .hl-v { margin-left: auto; font-weight: 800; color: #0f172a; white-space: nowrap; }
  .two { row-gap: 10px; }
</style></head><body>
${opts.isMobileUa ? '<script>setTimeout(() => window.print(), 800);</script>' : '<div class="noprint"><strong>Print Preview — Laporan Event</strong> · Tekan <kbd>Ctrl/Cmd + P</kbd> lalu pilih “Save as PDF” (aktifkan “Background graphics”).<button onclick="window.print()">Print / Save as PDF</button></div>'}
<div class="page">
  <div class="hero">
    <div class="eyebrow">Laporan Event · Ringkasan Eksekutif</div>
    <h1>Event &amp; Kehadiran</h1>
    <div class="meta">${esc(scope)}</div>
    <div class="period">${reportIcon('calendar', 11)} ${periodTxt}</div>
  </div>

  <h2 class="sec">Ringkasan</h2>
  ${kpis}
  ${prevLine}

  ${section('Sorotan Event', '⭐', '#f59e0b', sorotan)}

  <div class="grid2">
    ${section('Keuangan', '💰', '#0ea5e9', keuangan, 'Pembayaran & donasi event di periode ini')}
    ${section('Kehadiran & Kuota', '✅', '#10b981', kehadiran, 'Seberapa penuh & seberapa banyak yang benar-benar datang')}
  </div>
  <div class="grid2">
    ${section('Perjalanan Tamu Event', '🙋', '#8b5cf6', tamuJourney, 'Dari hadir di event sampai jadi jemaat')}
    ${section('Cara Check-in', '📲', '#10b981', methods, 'Distribusi metode check-in')}
  </div>

  ${section(`Per Event (${n(evs.length)})`, '🎟️', '#f97316', perEvent, 'Batang abu-abu = terdaftar, oranye = hadir · tidak datang hanya untuk event yang sudah selesai')}
  ${section('Ulasan Jemaat', '💬', '#f59e0b', reviewSectionHtml(d.reviews, 'Event'), d.reviews.overall.count ? `Rating 1–5 · ${d.reviews.overall.count} ulasan` : 'Rating 1–5')}
  ${section(`Daftar Tamu (${n(d.guests.length)})`, '🙋', '#8b5cf6', guests, 'Untuk tindak lanjut tim penyambutan')}

  <div class="foot">
    <div>Dibuat ${esc(generated)} WIB.</div>
    <div style="display:flex;align-items:center;gap:6px">Powered by ${ideaLogoSvg(16)}</div>
  </div>
</div></body></html>`;
}
