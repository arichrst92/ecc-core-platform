/**
 * PDF (tampilan cetak) & Excel leaderboard homecell / zona (2026-12).
 * Juara 1–3 tampil sebagai podium emas / perak / perunggu; nama, leader, dan
 * pastor bisa diklik (membuka Portal).
 */
import type { Request, Response } from 'express';
import { esc, sendCsv } from './print-report.js';
import { ideaLogoSvg } from './idea-logo.js';
import { LB_WEIGHTS, type Leaderboard, type LbRow } from './homecell-leaderboard.js';

const KAT: Record<string, string> = { SINGLE: 'Single', COUPLE: 'Couple', ANAK: 'Anak' };
const MEDAL = [
  { bg: 'linear-gradient(135deg,#FDE68A,#F59E0B)', ring: '#F59E0B', fg: '#78350F', label: 'Juara 1' },
  { bg: 'linear-gradient(135deg,#F1F5F9,#94A3B8)', ring: '#94A3B8', fg: '#1E293B', label: 'Juara 2' },
  { bg: 'linear-gradient(135deg,#FED7AA,#C2410C)', ring: '#C2410C', fg: '#431407', label: 'Juara 3' },
];
const tgl = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function sendLeaderboardExport(req: Request, res: Response, d: Leaderboard, format: string) {
  const unit = d.type === 'zona' ? 'Zona' : 'Homecell';
  if (format === 'csv' || format === 'excel' || format === 'xlsx') {
    return sendCsv(res, `leaderboard-${d.type}-${d.sampai}.csv`, [
      [`LEADERBOARD ${unit.toUpperCase()}`, `${tgl(d.dari)} – ${tgl(d.sampai)}`, d.cabang ? `Cabang ${d.cabang}` : 'Semua cabang', d.kategori ? `Kategori ${KAT[d.kategori]}` : 'Semua kategori'],
      ['Bobot', `Kehadiran homecell ${LB_WEIGHTS.hc}`, `Ibadah ${LB_WEIGHTS.ibadah}`, `Event ${LB_WEIGHTS.event}`, `Els App ${LB_WEIGHTS.app}`, `Spiritual journey ${LB_WEIGHTS.sj}`, `Anggota ${LB_WEIGHTS.anggota}`, `Tamu ${LB_WEIGHTS.tamu}`],
      [],
      ['Peringkat', unit, 'Nilai', ...(d.type === 'zona' ? ['Jumlah homecell'] : ['Zona', 'Kategori']), 'Leader', 'Pastor', 'Cabang', 'Anggota', 'Anggota baru', 'Pertemuan tercatat', '% hadir homecell', 'Ibadah per anggota per minggu', '% anggota hadir event', '% aktif Els App', '% punya tahap spiritual journey', 'Naik tahap (periode)', 'Tamu', 'Tamu diajak ke ibadah', 'Nilai kehadiran HC', 'Nilai ibadah', 'Nilai event', 'Nilai Els App', 'Nilai spiritual journey', 'Nilai anggota', 'Nilai tamu'],
      ...d.rows.map((r) => [
        r.rank,
        r.nama,
        r.skor,
        ...(d.type === 'zona' ? [r.homecellCount] : [r.zona?.nama ?? '', r.kategori ? KAT[r.kategori] : '']),
        r.leader?.nama ?? '',
        r.pastors.map((p) => p.nama).join(', '),
        r.cabang ?? '',
        r.angka.anggota,
        r.angka.anggotaBaru,
        r.angka.pertemuan,
        r.angka.hadirHcPersen,
        r.angka.ibadahPerMinggu,
        r.angka.eventPersen,
        r.angka.appPersen,
        r.angka.sjPersen,
        r.angka.sjNaik,
        r.angka.tamu,
        r.angka.tamuIbadah,
        r.komponen.hc,
        r.komponen.ibadah,
        r.komponen.event,
        r.komponen.app,
        r.komponen.sj,
        r.komponen.anggota,
        r.komponen.tamu,
      ]),
    ]);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderLeaderboardPdf(req, d));
}

function renderLeaderboardPdf(req: Request, d: Leaderboard): string {
  const apiBase = (process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const portal = (process.env.PORTAL_URL ?? 'https://portal.eccchurch.global').replace(/\/$/, '');
  const isMobileUa = /mobi|android|iphone|ipad|ipod/.test((req.get('user-agent') ?? '').toLowerCase());
  const unit = d.type === 'zona' ? 'Zona' : 'Homecell';
  const unitUrl = (r: LbRow) => `${portal}/dashboard/${d.type === 'zona' ? 'homecell-area' : 'homecell'}/${r.id}`;
  const pUrl = (id: string) => `${portal}/dashboard/jemaat/${id}`;
  const foto = (f: string | null) => (f ? (/^https?:/.test(f) ? f : `${apiBase}${f}`) : null);
  const av = (p: { nama: string; fotoUrl: string | null }, size: number) => {
    const ini = p.nama.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
    const f = foto(p.fotoUrl);
    return `<span class="av" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.6)}px">${
      f ? `<img src="${esc(f)}" alt="" onerror="this.parentElement.textContent='${esc(ini)}'"/>` : esc(ini)
    }</span>`;
  };
  const people = (r: LbRow) =>
    `${r.leader ? `<div class="pp">Leader: <a href="${pUrl(r.leader.id)}">${esc(r.leader.nama)}</a></div>` : ''}${
      r.pastors.length
        ? `<div class="pp">Pastor: ${r.pastors.map((p) => `<a href="${pUrl(p.id)}">${av(p, 14)} ${esc(p.nama)}</a>`).join(', ')}</div>`
        : '<div class="pp muted">Belum ada pastor</div>'
    }`;
  const bars = (r: LbRow) =>
    (
      [
        ['Hadir HC', r.komponen.hc],
        ['Ibadah', r.komponen.ibadah],
        ['Event', r.komponen.event],
        ['Els App', r.komponen.app],
        ['Spiritual J.', r.komponen.sj],
        ['Anggota', r.komponen.anggota],
        ['Tamu', r.komponen.tamu],
      ] as const
    )
      .map(([l, v]) => `<div class="kb"><span>${l}</span><i><b style="width:${v}%"></b></i><em>${v}</em></div>`)
      .join('');
  const ring = (score: number, color: string, size: number) => {
    const R = 26;
    const C = 2 * Math.PI * R;
    return `<svg width="${size}" height="${size}" viewBox="0 0 64 64"><circle cx="32" cy="32" r="${R}" fill="none" stroke="rgba(0,0,0,.08)" stroke-width="7"/><circle cx="32" cy="32" r="${R}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(score / 100) * C} ${C}" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle" font-size="16" font-weight="800" fill="#171717">${score}</text></svg>`;
  };
  const top = d.rows.slice(0, 3);
  // Urutan podium: 2 – 1 – 3
  const podiumOrder = [top[1], top[0], top[2]].filter(Boolean) as LbRow[];
  const podium = podiumOrder
    .map((r) => {
      const m = MEDAL[r.rank - 1]!;
      return `<a class="pod pod${r.rank}" href="${unitUrl(r)}" style="--ring:${m.ring}">
  <div class="medal" style="background:${m.bg};color:${m.fg}">${r.rank}</div>
  <div class="pod-l" style="color:${m.fg}">${m.label}</div>
  ${ring(r.skor, m.ring, r.rank === 1 ? 92 : 78)}
  <div class="pod-n">${esc(r.nama)}</div>
  <div class="sub">${d.type === 'zona' ? `${r.homecellCount} homecell` : esc(r.zona?.nama ?? '')}${r.kategori ? ` · ${KAT[r.kategori]}` : ''} · ${r.angka.anggota} anggota</div>
  ${r.pastors.length ? `<div class="pods">${r.pastors.map((p) => av(p, 22)).join('')}</div><div class="sub">${esc(r.pastors.map((p) => p.nama).join(', '))}</div>` : ''}
</a>`;
    })
    .join('');
  const rest = d.rows
    .slice(3)
    .map(
      (r) => `<tr><td class="rk">${r.rank}</td><td><a class="nm" href="${unitUrl(r)}">${esc(r.nama)}</a><div class="sub">${
        d.type === 'zona' ? `${r.homecellCount} homecell` : `${esc(r.zona?.nama ?? '')}${r.kategori ? ` · ${KAT[r.kategori]}` : ''}`
      } · ${r.angka.anggota} anggota${r.cabang ? ` · ${esc(r.cabang)}` : ''}</div>${people(r)}</td><td>${bars(r)}</td><td class="sc">${ring(r.skor, '#EA580C', 54)}</td></tr>`,
    )
    .join('');
  const detailTop = top
    .map(
      (r) => `<tr><td class="rk">${r.rank}</td><td><a class="nm" href="${unitUrl(r)}">${esc(r.nama)}</a>${people(r)}</td><td>${bars(r)}</td><td class="sc">${ring(r.skor, MEDAL[r.rank - 1]!.ring, 54)}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Leaderboard ${unit}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 10px; color: #171717; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  a { color: inherit; text-decoration: none; }
  .wrap { padding: 8mm; }
  .hero { padding: 16px 18px; border-radius: 16px; background: linear-gradient(135deg,#F97316,#C2410C); color: #fff; display: flex; justify-content: space-between; gap: 12px; }
  .eyebrow { font-size: 9px; letter-spacing: 1.2px; text-transform: uppercase; opacity: .85; font-weight: 700; }
  h1 { font-size: 22px; margin: 3px 0 6px; }
  .pill { display: inline-block; padding: 2px 9px; border-radius: 999px; background: rgba(255,255,255,.2); font-size: 9.5px; margin-right: 4px; }
  .logo { background: #fff; border-radius: 10px; padding: 6px 9px; align-self: flex-start; }
  .podium { display: grid; grid-template-columns: 1fr 1.15fr 1fr; gap: 10px; align-items: end; margin: 16px 0 6px; }
  .pod { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 4px; padding: 12px 10px 14px; border-radius: 18px; border: 2px solid var(--ring); background: #fff; position: relative; }
  .pod { padding-top: 22px; } .pod1 { padding-top: 24px; box-shadow: 0 6px 18px rgba(245,158,11,.25); } .pod2, .pod3 { margin-top: 22px; }
  .medal { width: 30px; height: 30px; border-radius: 999px; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 14px; position: absolute; top: -15px; box-shadow: 0 2px 6px rgba(0,0,0,.15); }
  .pod-l { font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: .6px; }
  .pod-n { font-size: 13px; font-weight: 800; } .pod1 .pod-n { font-size: 15px; }
  .pods { display: flex; justify-content: center; margin-top: 2px; }
  .av { border-radius: 999px; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: #FED7AA; color: #9A3412; font-weight: 800; border: 1.5px solid #fff; vertical-align: middle; margin-right: -3px; }
  .av img { width: 100%; height: 100%; object-fit: cover; display: block; }
  h2 { font-size: 12px; margin: 14px 0 6px; color: #9A3412; text-transform: uppercase; letter-spacing: .5px; }
  table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; border: 1px solid #EDEDED; border-radius: 12px; overflow: hidden; }
  td { padding: 7px 8px; border-bottom: 1px solid #F5F5F5; vertical-align: middle; }
  tr { page-break-inside: avoid; } tbody tr:nth-child(even) td { background: #FAFAFA; }
  td.rk { width: 34px; font-size: 16px; font-weight: 900; color: #C2410C; text-align: center; } td.sc { width: 70px; text-align: center; }
  .nm { font-size: 11.5px; font-weight: 800; } .sub { color: #737373; font-size: 8.5px; } .pp { font-size: 8.5px; color: #404040; margin-top: 2px; } .pp a { color: #9A3412; font-weight: 600; } .muted { color: #A3A3A3; }
  .kb { display: flex; align-items: center; gap: 5px; font-size: 8px; color: #525252; margin: 1px 0; } .kb span { width: 50px; } .kb i { flex: 1; height: 5px; background: #F1F5F9; border-radius: 99px; overflow: hidden; } .kb i b { display: block; height: 100%; background: linear-gradient(90deg,#FB923C,#EA580C); border-radius: 99px; } .kb em { width: 20px; text-align: right; font-style: normal; font-weight: 700; }
  .note { margin-top: 10px; font-size: 8.5px; color: #737373; line-height: 1.5; }
  .footer { display: flex; justify-content: space-between; align-items: center; margin-top: 12px; padding-top: 8px; border-top: 1px solid #EDEDED; font-size: 8.5px; color: #A3A3A3; }
  .noprint { padding: 10px; background: #fff7ed; border-bottom: 1px solid #fed7aa; font-size: 13px; } .noprint button { padding: 6px 12px; background: #ea580c; color: #fff; border: 0; border-radius: 6px; margin-left: 8px; cursor: pointer; }
  @media print { .noprint { display: none !important; } .wrap { padding: 0; } }
</style></head><body>
${isMobileUa ? '<script>setTimeout(() => window.print(), 800);</script>' : `<div class="noprint"><strong>Pratinjau — Leaderboard ${unit}</strong> · Tekan <kbd>Ctrl/Cmd + P</kbd> untuk simpan sebagai PDF.<button onclick="window.print()">Print / Simpan PDF</button></div>`}
<div class="wrap">
<div class="hero"><div>
  <div class="eyebrow">Leaderboard ${unit}</div>
  <h1>Top 10 ${unit} — Track Record Terbaik</h1>
  <span class="pill">${tgl(d.dari)} – ${tgl(d.sampai)} (${d.bulan} bulan)</span><span class="pill">${esc(d.cabang ?? 'Semua cabang')}</span><span class="pill">${d.kategori ? `Kategori ${KAT[d.kategori]}` : 'Semua kategori'}</span><span class="pill">${d.dinilai} ${unit.toLowerCase()} dinilai · rata-rata ${d.rataRata}</span>
</div><div class="logo"><img src="${portal}/logo-ecc-church.webp" alt="ECC" style="height:26px" onerror="this.parentElement.style.display='none'"/></div></div>
${d.rows.length ? `<div class="podium">${podium}</div>` : '<p class="muted">Belum ada data untuk periode & saringan ini.</p>'}
${top.length ? `<h2>Rincian juara</h2><table><tbody>${detailTop}</tbody></table>` : ''}
${rest ? `<h2>Peringkat 4 – 10</h2><table><tbody>${rest}</tbody></table>` : ''}
<div class="note"><b>Cara penilaian (0–100):</b> Kehadiran homecell ${LB_WEIGHTS.hc}% · Kehadiran ibadah ${LB_WEIGHTS.ibadah}% · Kehadiran event ${LB_WEIGHTS.event}% · Keaktifan Els App ${LB_WEIGHTS.app}% · Spiritual journey ${LB_WEIGHTS.sj}% · Jumlah & pertumbuhan anggota ${LB_WEIGHTS.anggota}% · Tamu / jiwa baru (diajak ke homecell, ibadah, atau event) ${LB_WEIGHTS.tamu}%.${d.type === 'zona' ? ' Zona dibandingkan per homecell supaya zona besar tidak otomatis unggul.' : ''} Kehadiran homecell dihitung dari pertemuan yang absennya tercatat. Nama ${unit.toLowerCase()}, leader, dan pastor bisa diklik.</div>
<div class="footer"><div>© ${new Date().getFullYear()} Elshaddai Creative Community · Diekspor ${esc(new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }))}</div><div style="display:flex;align-items:center;gap:6px">Powered by ${ideaLogoSvg(14)}</div></div>
</div></body></html>`;
}
