/**
 * Laporan Ibadah (PDF via print browser) — visual untuk rapat eksekutif:
 * ringkasan + perbandingan periode sebelumnya, jangkauan jemaat, frekuensi
 * hadir, tren mingguan, cara check-in, ringkasan & okupansi per ibadah,
 * pertemuan tertinggi/terendah, dan tamu.
 */
import { ideaLogoSvg } from './idea-logo.js';
import { reportIcon } from './report-icons.js';
import { esc, fmtTgl } from './print-report.js';
import { CHECKIN_METHODS, METHOD_LABEL, type MethodCount } from './attendance-report.js';
import { VISUAL_CSS } from './visual-svg.js';
import { REPORT_CSS, barRow, columnChart, donut, kpi, n, pctTxt, section } from './cabang-report-html.js';
import { reviewSectionHtml } from './service-review-html.js';

/** Bentuk data dari routes/admin/report.ts → ibadahReportData(). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type IbadahReportData = any;

const growthBadge = (g: number | null | undefined) =>
  g == null
    ? '<span class="gb gb-n">— vs periode lalu</span>'
    : g >= 0
      ? `<span class="gb gb-up">▲ ${pctTxt(g)} vs periode lalu</span>`
      : `<span class="gb gb-down">▼ ${pctTxt(Math.abs(g))} vs periode lalu</span>`;

const METHOD_COLOR: Record<string, string> = {
  SCAN: '#f97316',
  SELF: '#10b981',
  WALK_IN: '#8b5cf6',
  LATE: '#f59e0b',
  MANUAL: '#3b82f6',
  UNKNOWN: '#cbd5e1',
};

export function renderIbadahReportHtml(d: IbadahReportData, opts: { isMobileUa: boolean; visualHtml?: string }): string {
  const s = d.summary;
  const ins = d.insights;
  const generated = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
  const scope = [
    d.filters.cabang ? `Cabang ${d.filters.cabang}` : 'Semua cabang',
    d.filters.kategori ? `Kategori ${d.filters.kategori}` : null,
    d.filters.ibadah ? `Ibadah ${d.filters.ibadah}` : 'Semua ibadah',
  ]
    .filter(Boolean)
    .join(' · ');
  const k = d.kids;
  const kidsSection = k
    ? section(
        'Ibadah Anak (CKids)',
        '🧒',
        '#a855f7',
        `<div class="mini4">
      <div><b>${n(k.anakHadirUnik)}</b><span>Anak hadir · ${pctTxt(k.jangkauanPct)}</span></div>
      <div><b>${n(k.anakTerdaftar)}</b><span>Anak terdaftar (≤13)</span></div>
      <div><b>${n(k.rataRataPerPertemuan)}</b><span>Rata² / pertemuan</span></div>
      <div><b>${n(k.poinDiberikan)}</b><span>Poin diberikan</span></div>
    </div>
    <div class="two"><div>
      <div class="sub-t">Kelompok usia</div>
      ${k.usia.map((u: { label: string; count: number }) => barRow(u.label, n(u.count), (u.count / Math.max(1, ...k.usia.map((z: { count: number }) => z.count))) * 100, '#a855f7')).join('')}
      ${k.tanpaUsia ? `<p class="muted small">${n(k.tanpaUsia)} anak belum ada tanggal lahir.</p>` : ''}
      <div class="gender" style="margin-top:8px"><div class="gbar"><div style="width:${k.anakHadirUnik ? (k.gender.L / k.anakHadirUnik) * 100 : 0}%;background:#0ea5e9"></div><div style="width:${
          k.anakHadirUnik ? (k.gender.P / k.anakHadirUnik) * 100 : 0
        }%;background:#f472b6"></div></div><div class="gl"><span style="color:#0369a1">♂ ${n(k.gender.L)}</span><span style="color:#be185d">♀ ${n(k.gender.P)}</span></div></div>
    </div><div>
      <div class="sub-t">Keamanan (checkout & jemput)</div>
      ${
        k.checkout.wajib
          ? `${barRow('Sudah checkout', n(k.checkout.sudahCheckout), (k.checkout.sudahCheckout / k.checkout.wajib) * 100, '#22c55e')}
      ${barRow('Dijemput dengan kode', n(k.checkout.dijemput), (k.checkout.dijemput / k.checkout.wajib) * 100, '#10b981')}
      ${barRow('Belum checkout / dijemput', n(k.checkout.belum), (k.checkout.belum / k.checkout.wajib) * 100, k.checkout.belum ? '#ef4444' : '#cbd5e1')}
      <p class="muted small">Dari ${n(k.checkout.wajib)} kehadiran di ibadah wajib checkout.</p>`
          : '<p class="muted">Tidak ada ibadah anak yang wajib checkout.</p>'
      }
      <div class="sub-t" style="margin-top:8px">Per ibadah anak</div>
      ${k.perIbadah
        .map((p: { nama: string; jamMulai: string; kehadiran: number; anakUnik: number; rataRata: number }) =>
          barRow(`${p.nama} ${p.jamMulai}`, `${n(p.kehadiran)}`, (p.kehadiran / Math.max(1, k.perIbadah[0]?.kehadiran ?? 1)) * 100, '#c084fc', ` <span class="muted">· ${n(p.anakUnik)} anak · rata² ${n(p.rataRata)}</span>`),
        )
        .join('')}
      ${k.tamuAnak ? `<p class="muted small">${n(k.tamuAnak)} anak tamu.</p>` : ''}
    </div></div>`,
        `${k.ibadah.length} ibadah anak · ${n(k.kehadiran)} kehadiran · ${n(k.pertemuan)} pertemuan`,
      )
    : '';

  const kpis = `
  <div class="kpis">
    ${kpi('🙌', 'Total kehadiran', n(s.totalHadir), `${n(s.jemaatHadir)} jemaat + ${n(s.tamuHadir)} tamu`, '#f97316').replace('</div></div>', `</div>${growthBadge(ins.growth.totalHadir)}</div>`)}
    ${kpi('✅', d.filters.kidsOnly ? 'Anak hadir (unik)' : 'Jemaat hadir (unik)', n(s.uniqueJemaat), `${pctTxt(ins.jangkauan.pct)} dari ${n(ins.jangkauan.jemaatAktif)} ${d.filters.kidsOnly ? 'anak terdaftar' : 'jemaat aktif'}`, '#3b82f6').replace('</div></div>', `</div>${growthBadge(ins.growth.uniqueJemaat)}</div>`)}
    ${kpi('📊', 'Rata-rata / pertemuan', n(s.rataRata), `${n(s.pertemuanAdaKehadiran)} dari ${n(s.pertemuan)} pertemuan ada kehadiran`, '#0ea5e9').replace('</div></div>', `</div>${growthBadge(ins.growth.rataRata)}</div>`)}
    ${kpi('🙋', 'Tamu (unik)', n(s.uniqueTamu), `${n(ins.tamu.baru)} baru · ${n(ins.tamu.berulang)} berulang${s.tamuKategori ? ` · New Comer ${n(s.tamuKategori.NEW_COMER)} · Visitor ${n(s.tamuKategori.VISITOR)}` : ''}`, '#8b5cf6').replace('</div></div>', `</div>${growthBadge(ins.growth.uniqueTamu)}</div>`)}
    ${kpi('🪑', 'Okupansi rata-rata', pctTxt(s.okupansi.rataOkupansi), s.okupansi.melebihi ? `${s.okupansi.melebihi}× melebihi seat` : 'hadir ÷ jumlah seat', '#14b8a6')}
    ${kpi('🫥', 'Belum hadir', n(ins.jangkauan.belumHadir), 'jemaat aktif tanpa kehadiran di periode', '#94a3b8')}
  </div>`;

  const freqMax = Math.max(1, ...ins.frekuensi.map((f: { count: number }) => f.count));
  const frekuensi = ins.frekuensi
    .map((f: { label: string; count: number }) => barRow(f.label, `${n(f.count)} jemaat`, (f.count / freqMax) * 100, '#3b82f6'))
    .join('');
  const jangkauan = `
    <div class="big"><div class="big-v" style="color:#1d4ed8">${pctTxt(ins.jangkauan.pct)}</div><div class="big-s">jemaat aktif hadir minimal sekali</div></div>
    ${barRow('Hadir', n(ins.jangkauan.hadirUnik), ins.jangkauan.pct, '#3b82f6')}
    ${barRow('Belum hadir', n(ins.jangkauan.belumHadir), 100 - ins.jangkauan.pct, '#cbd5e1')}
    <div class="sub-t" style="margin-top:10px">Frekuensi hadir</div>${frekuensi}`;

  const trend = columnChart(
    d.trend.map((t: { week: string; jemaat: number; tamu: number }) => ({ label: fmtTgl(t.week).replace(/ \d{4}$/, ''), value: t.jemaat + t.tamu })),
    '#f97316',
    720,
    150,
  );

  const methods = donut(
    CHECKIN_METHODS.map((m) => ({ label: METHOD_LABEL[m], value: (s.methods as MethodCount)[m], color: METHOD_COLOR[m] ?? '#cbd5e1' })),
    n(s.totalHadir),
    'check-in',
  );

  const perMax = Math.max(1, ...ins.perIbadah.map((p: { total: number }) => p.total));
  // Tim pelayanan (penugasan ibadah) — kolom "Petugas" di Ringkasan per Ibadah + bagian sendiri.
  const tim = d.tim as import('./ibadah-team-report.js').TeamReport | null | undefined;
  const hasTim = !!tim && tim.tugas > 0;
  const petugasCell = (ibadahId: string) => {
    if (!hasTim) return '';
    const x = tim!.perIbadah[ibadahId];
    return `<td class="r" style="color:#0f766e">${x?.perPertemuan == null ? '—' : n(x.perPertemuan)}</td>`;
  };
  const perIbadahTable = ins.perIbadah.length
    ? `<table><thead><tr><th>Ibadah</th><th class="r">Pertemuan</th><th class="r">Total</th><th style="width:22%"></th><th class="r">Rata²</th><th class="r">Tamu</th>${hasTim ? '<th class="r">Petugas</th>' : ''}<th class="r">Okupansi</th><th class="r">vs lalu</th></tr></thead><tbody>${ins.perIbadah
        .map(
          (p: {
            ibadah: { id: string; nama: string; jamMulai: string; cabang: string | null; isKidsIbadah: boolean };
            pertemuan: number;
            terjadwal: number;
            total: number;
            rataRata: number;
            tamu: number;
            okupansi: number | null;
            growth: number | null;
          }) =>
            `<tr><td><b>${esc(p.ibadah.nama)}</b> <span class="muted">${esc(p.ibadah.jamMulai)}${p.ibadah.isKidsIbadah ? ' · Anak' : ''}${
              d.filters.cabang ? '' : p.ibadah.cabang ? ` · ${esc(p.ibadah.cabang)}` : ''
            }</span></td><td class="r">${p.pertemuan}/${p.terjadwal}</td><td class="r b">${n(p.total)}</td><td><div class="br-t"><div class="br-f" style="width:${
              (p.total / perMax) * 100
            }%;background:#f97316"></div></div></td><td class="r">${n(p.rataRata)}</td><td class="r" style="color:#7c3aed">${n(p.tamu)}</td>${petugasCell(p.ibadah.id)}<td class="r b" style="color:${
              p.okupansi == null ? '#94a3b8' : p.okupansi > 100 ? '#dc2626' : p.okupansi >= 80 ? '#b45309' : '#0f766e'
            }">${pctTxt(p.okupansi)}</td><td class="r" style="white-space:nowrap;color:${p.growth == null ? '#94a3b8' : p.growth >= 0 ? '#15803d' : '#dc2626'}">${
              p.growth == null ? '—' : `${p.growth >= 0 ? '▲' : '▼'} ${pctTxt(Math.abs(p.growth))}`
            }</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '<p class="muted">Belum ada kehadiran di periode ini.</p>';

  const timSection = hasTim
    ? (() => {
        const t = tim!;
        const maxT = Math.max(1, ...t.perPelayanan.map((p) => p.tugas));
        const cells = [
          [n(t.tim), 'tim pelayanan terlibat'],
          [n(t.petugas), 'petugas (orang berbeda)'],
          [n(t.tugas), `tugas · ${t.perPertemuan == null ? '—' : n(t.perPertemuan)} per pertemuan`],
          [pctTxt(t.persenHadir), 'tercatat hadir (check-in)'],
        ]
          .map(([v, l]) => `<div class="tm-k"><div class="tm-v">${v}</div><div class="tm-l">${esc(l!)}</div></div>`)
          .join('');
        const rows = t.perPelayanan
          .map(
            (p) =>
              `<tr><td><b>${esc(p.nama)}</b>${p.kosong ? ` <span style="color:#dc2626;font-size:8.5px">· ${n(p.kosong)} pertemuan tanpa petugas</span>` : ''}</td><td class="r">${n(p.petugas)}</td><td class="r b">${n(p.tugas)}</td><td><div class="br-t"><div class="br-f" style="width:${
                (p.tugas / maxT) * 100
              }%;background:#14b8a6"></div></div></td><td class="r">${p.perPertemuan == null ? '—' : n(p.perPertemuan)}</td><td class="r b" style="color:${
                p.persenHadir == null ? '#94a3b8' : p.persenHadir < 75 ? '#b45309' : '#0f766e'
              }">${pctTxt(p.persenHadir)}</td></tr>`,
          )
          .join('');
        return `<div class="tm-g">${cells}</div>
          <p class="muted small" style="margin:6px 0 8px">${
            t.jemaatPerPetugas == null ? '' : `1 petugas melayani ±${n(t.jemaatPerPetugas)} jemaat &amp; tamu · `
          }total hadir ${n(s.totalHadir)} termasuk ${n(t.kehadiranPetugas)} kehadiran petugas</p>
          <table><thead><tr><th>Pelayanan</th><th class="r">Petugas</th><th class="r">Tugas</th><th style="width:20%"></th><th class="r">Per pertemuan</th><th class="r">Tercatat hadir</th></tr></thead><tbody>${rows}</tbody></table>__TIMWEEKLY__`;
      })()
    : '';

  // ---- Informasi eksekutif (2026-11): tahun lalu, retensi, perjalanan tamu, per cabang
  const gTxt = (v: number | null) =>
    v == null ? '<span class="muted">—</span>' : `<span style="color:${v >= 0 ? '#15803d' : '#dc2626'};font-weight:700">${v >= 0 ? '▲' : '▼'} ${pctTxt(Math.abs(v))}</span>`;
  const ty = d.tahunLalu as
    | { from: string; to: string; ada: boolean; totalHadir: number; uniqueJemaat: number; uniqueTamu: number; rataRata: number; growth: Record<string, number | null> }
    | null
    | undefined;
  const tahunLaluLine = ty
    ? `<p class="muted small">Tahun lalu (${fmtTgl(ty.from)} – ${fmtTgl(ty.to)}): ${
        ty.ada
          ? `total ${n(ty.totalHadir)} (${gTxt(ty.growth.totalHadir!)}), jemaat unik ${n(ty.uniqueJemaat)} (${gTxt(ty.growth.uniqueJemaat!)}), tamu unik ${n(ty.uniqueTamu)} (${gTxt(
              ty.growth.uniqueTamu!,
            )}), rata-rata ${n(ty.rataRata)} (${gTxt(ty.growth.rataRata!)}).`
          : 'belum ada data kehadiran.'
      }</p>`
    : '';
  const rt = d.retensi as
    | {
        rutin: number;
        tetapHadir: number;
        mulaiJarang: number;
        persenMulaiJarang: number | null;
        pertamaKali: number;
        minHadir: number;
        jendelaBaru: { from: string; to: string };
        jendelaDasar: { from: string; to: string };
        daftar: { nama: string; cabang: string | null; kaliHadir: number; terakhir: string; ibadahTerakhir: string | null }[];
      }
    | null
    | undefined;
  const retensiHtml = rt
    ? `<div class="big"><div class="big-v" style="color:${rt.mulaiJarang ? '#b45309' : '#0f766e'}">${n(rt.mulaiJarang)}</div><div class="big-s">jemaat rutin mulai jarang hadir${
        rt.persenMulaiJarang == null ? '' : ` · ${pctTxt(rt.persenMulaiJarang)} dari jemaat rutin`
      }</div></div>
      ${barRow('Jemaat rutin', n(rt.rutin), 100, '#94a3b8')}
      ${barRow('Masih hadir 4 minggu terakhir', n(rt.tetapHadir), rt.rutin ? (rt.tetapHadir / rt.rutin) * 100 : 0, '#14b8a6')}
      ${barRow('Mulai jarang hadir', n(rt.mulaiJarang), rt.rutin ? (rt.mulaiJarang / rt.rutin) * 100 : 0, '#f59e0b')}
      <div class="sub-t" style="margin-top:8px">Pertama kali hadir di periode ini: <b>${n(rt.pertamaKali)}</b> jemaat</div>
      <p class="muted small" style="margin-top:4px">Rutin = hadir ≥ ${rt.minHadir}× pada ${fmtTgl(rt.jendelaDasar.from)} – ${fmtTgl(rt.jendelaDasar.to)}; mulai jarang = tidak hadir ${fmtTgl(
        rt.jendelaBaru.from,
      )} – ${fmtTgl(rt.jendelaBaru.to)}.</p>`
    : '<p class="muted">—</p>';
  const tp = d.tamuPerjalanan as
    | { tamu: number; datangLagi: number; dihubungi: number; jadiJemaat: number; aktifApp: number; persenJadiJemaat: number | null }
    | null
    | undefined;
  const tamuHtml =
    tp && tp.tamu
      ? `<div class="big"><div class="big-v" style="color:#7c3aed">${pctTxt(tp.persenJadiJemaat ?? 0)}</div><div class="big-s">tamu periode ini sudah jadi jemaat</div></div>
      ${[
        ['Tamu hadir', tp.tamu],
        ['Datang lagi (≥ 2 kali)', tp.datangLagi],
        ['Dihubungi / masuk homecell', tp.dihubungi],
        ['Jadi jemaat', tp.jadiJemaat],
        ['Aktif di Els App', tp.aktifApp],
      ]
        .map(([l, v]) => barRow(String(l), n(Number(v)), (Number(v) / tp.tamu) * 100, '#8b5cf6'))
        .join('')}
      <p class="muted small" style="margin-top:4px">Status sekarang dari tamu yang hadir di periode ini.</p>`
      : '<p class="muted">Tidak ada tamu di periode ini.</p>';
  const pc = (d.perCabang ?? []) as {
    nama: string;
    totalHadir: number;
    growth: number | null;
    uniqueJemaat: number;
    jemaatAktif: number;
    jangkauan: number | null;
    uniqueTamu: number;
    pertemuan: number;
    rataRata: number;
    okupansi: number | null;
  }[];
  const pcMax = Math.max(1, ...pc.map((c) => c.totalHadir));
  const cabangHtml = pc.length
    ? `<table><thead><tr><th>Cabang</th><th class="r">Total</th><th style="width:18%"></th><th class="r">vs lalu</th><th class="r">Jemaat unik</th><th class="r">Jangkauan</th><th class="r">Tamu</th><th class="r">Rata²</th><th class="r">Okupansi</th></tr></thead><tbody>${pc
        .map(
          (c) =>
            `<tr><td><b>${esc(c.nama)}</b></td><td class="r b">${n(c.totalHadir)}</td><td><div class="br-t"><div class="br-f" style="width:${(c.totalHadir / pcMax) * 100}%;background:#f97316"></div></div></td><td class="r" style="white-space:nowrap">${gTxt(
              c.growth,
            )}</td><td class="r">${n(c.uniqueJemaat)}</td><td class="r">${c.jangkauan == null ? '—' : pctTxt(c.jangkauan)} <span class="muted">/ ${n(c.jemaatAktif)}</span></td><td class="r" style="color:#7c3aed">${n(
              c.uniqueTamu,
            )}</td><td class="r">${n(c.rataRata)}</td><td class="r">${c.okupansi == null ? '—' : pctTxt(c.okupansi)}</td></tr>`,
        )
        .join('')}</tbody></table>`
    : '';
  const jarangHtml =
    rt && rt.daftar.length
      ? `<table><thead><tr><th>Nama</th><th>Cabang</th><th class="r">Hadir sebelumnya</th><th>Terakhir hadir</th><th>Ibadah terakhir</th></tr></thead><tbody>${rt.daftar
          .slice(0, 40)
          .map(
            (x) =>
              `<tr><td><b>${esc(x.nama)}</b></td><td>${esc(x.cabang ?? '—')}</td><td class="r">${n(x.kaliHadir)}×</td><td>${fmtTgl(x.terakhir)}</td><td class="muted">${esc(x.ibadahTerakhir ?? '—')}</td></tr>`,
          )
          .join('')}</tbody></table>${rt.daftar.length > 40 ? `<p class="muted small">+${n(rt.daftar.length - 40)} lainnya — daftar lengkap (dengan no HP) di Excel.</p>` : ''}`
      : '';

  // Pelayan per ibadah per minggu (PDF).
  const timWeekly =
    hasTim && tim!.perMinggu && tim!.perMinggu.weeks.length
      ? (() => {
          const pm = tim!.perMinggu;
          const weeks = pm.weeks.slice(-12);
          const label = (id: string) => {
            const p = ins.perIbadah.find((x: { ibadah: { id: string } }) => x.ibadah.id === id);
            return p ? `${p.ibadah.nama} ${p.ibadah.jamMulai}` : '—';
          };
          return `<div class="sub-t" style="margin:10px 0 4px">Pelayan per ibadah per minggu${pm.weeks.length > 12 ? ' (12 minggu terakhir; lengkap di Excel)' : ''}</div>
          <table><thead><tr><th>Ibadah</th>${weeks.map((w) => `<th class="r">${fmtTgl(w).replace(/ \d{4}$/, '')}</th>`).join('')}</tr></thead><tbody>${pm.rows
            .map(
              (r) =>
                `<tr><td>${esc(label(r.ibadahId))}</td>${weeks.map((w) => `<td class="r">${r.cells[w] ? `<b>${r.cells[w]!.pelayan}</b> <span class="muted">${r.cells[w]!.hadir}</span>` : '<span class="muted">—</span>'}</td>`).join('')}</tr>`,
            )
            .join('')}<tr><td><b>Total</b></td>${weeks.map((w) => `<td class="r b">${n(pm.totalPerWeek[w] ?? 0)}</td>`).join('')}</tr></tbody></table>
          <p class="muted small">Angka tebal = pelayan (orang berbeda), abu-abu = tercatat hadir.</p>`;
        })()
      : '';

  const occList = (list: { ibadah: string; jam: string; tanggal: string; total: number }[], color: string) =>
    list.length
      ? list
          .map(
            (o) =>
              `<div class="dl" style="grid-template-columns:1fr auto"><span><b>${esc(o.ibadah)}</b> <span class="muted">${esc(o.jam)} · ${fmtTgl(o.tanggal)}</span></span><b style="color:${color}">${n(o.total)}</b></div>`,
          )
          .join('')
      : '<p class="muted">—</p>';
  const highlights = `<div class="two"><div><div class="sub-t">Kehadiran tertinggi</div>${occList(ins.tertinggi, '#15803d')}</div><div><div class="sub-t">Kehadiran terendah</div>${occList(
    ins.terendah,
    '#dc2626',
  )}${ins.pertemuanTanpaKehadiran ? `<p class="muted small">${ins.pertemuanTanpaKehadiran} pertemuan terjadwal tanpa data kehadiran.</p>` : ''}</div></div>`;

  const guests = d.guests.length
    ? `<table><thead><tr><th>Nama</th><th>No HP</th><th>Kategori</th><th>Status</th><th class="r">Kunjungan</th><th>Terakhir</th><th>Dibawa oleh</th></tr></thead><tbody>${d.guests
        .slice(0, 40)
        .map(
          (g: { namaLengkap: string; noHp: string | null; isBaru: boolean; kunjungan: number; kunjunganTerakhir: string; inviters: string[]; walkIn: boolean; kategori?: string }) =>
            `<tr><td>${esc(g.namaLengkap)}</td><td>${esc(g.noHp ?? '')}</td><td>${esc(g.kategori === 'NEW_COMER' ? 'New Comer' : 'Visitor')}</td><td>${g.isBaru ? '<b style="color:#15803d">Baru</b>' : 'Berulang'}</td><td class="r">${g.kunjungan}</td><td>${fmtTgl(
              g.kunjunganTerakhir,
            )}</td><td>${esc(g.walkIn && !g.inviters.length ? 'Walk-in' : g.inviters.join(', '))}</td></tr>`,
        )
        .join('')}</tbody></table>${d.guests.length > 40 ? `<p class="muted small">+${d.guests.length - 40} tamu lainnya — lihat export Excel.</p>` : ''}`
    : '<p class="muted">Tidak ada tamu di periode ini.</p>';

  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>Laporan Ibadah — ${d.period.from} s.d. ${d.period.to}</title>
<style>${REPORT_CSS}${VISUAL_CSS}
  .gb { display: inline-block; margin-top: 4px; font-size: 8.5px; font-weight: 700; padding: 1px 6px; border-radius: 999px; }
  .tm-g { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .tm-k { background: #f0fdfa; border-radius: 10px; padding: 7px 10px; } .tm-v { font-size: 16px; font-weight: 800; color: #0f766e; } .tm-l { font-size: 8.5px; color: #475569; }
  .gb-up { background: #dcfce7; color: #15803d; } .gb-down { background: #fee2e2; color: #b91c1c; } .gb-n { background: #f1f5f9; color: #94a3b8; }
</style></head><body>
${opts.isMobileUa ? '<script>setTimeout(() => window.print(), 800);</script>' : '<div class="noprint"><strong>Print Preview — Laporan Ibadah</strong> · Tekan <kbd>Ctrl/Cmd + P</kbd> lalu pilih “Save as PDF” (aktifkan “Background graphics”).<button onclick="window.print()">Print / Save as PDF</button></div>'}
<div class="page">
  <div class="hero">
    <div class="eyebrow">Laporan Ibadah · Ringkasan Eksekutif</div>
    <h1>${d.filters.kidsOnly ? 'Kehadiran Ibadah Anak' : 'Kehadiran Ibadah'}</h1>
    <div class="meta">${esc(scope)}</div>
    <div class="period">${reportIcon('calendar', 11)} ${d.period.label ? `${esc(d.period.label)} · ` : ''}${fmtTgl(d.period.from)} – ${fmtTgl(d.period.to)}</div>
  </div>

  <h2 class="sec">Ringkasan</h2>
  ${kpis}
  <p class="muted small">Pembanding: periode sebelumnya dengan panjang sama (${fmtTgl(ins.prev.from)} – ${fmtTgl(ins.prev.to)}) — total ${n(ins.prev.totalHadir)}, jemaat unik ${n(ins.prev.uniqueJemaat)}, rata-rata ${n(ins.prev.rataRata)}.</p>

  ${tahunLaluLine}

  ${section('Tren Mingguan', '📈', '#f97316', trend, 'Total kehadiran (jemaat + tamu) per pekan · tanggal = hari Minggu (Sabtu & Minggu digabung)')}
  ${opts.visualHtml ? section('Visualisasi Daftar & Absen', 'chart', '#f97316', opts.visualHtml, 'Kapan jemaat reservasi, kapan datang, dan bagaimana tercatat hadir') : ''}

  <div class="grid2">
    ${section(d.filters.kidsOnly ? 'Jangkauan Anak' : 'Jangkauan Jemaat', '🎯', '#3b82f6', jangkauan, `${d.filters.kidsOnly ? 'Anak ≤13 th' : 'Jemaat aktif'} ${d.filters.cabang ? `cabang ${d.filters.cabang}` : 'semua cabang'}`)}
    ${section('Cara Check-in', '📲', '#10b981', methods, 'Distribusi metode check-in')}
  </div>

  ${pc.length ? section('Perbandingan Cabang', '⛪', '#f97316', cabangHtml, 'Total hadir per cabang · vs lalu = dibanding periode sebelumnya · jangkauan = jemaat hadir ÷ jemaat aktif cabang') : ''}
  <div class="grid2">
    ${section('Retensi Jemaat', '🎯', '#f59e0b', retensiHtml, 'Jemaat (bukan tamu) di ibadah dalam laporan ini')}
    ${section('Perjalanan Tamu', '🙋', '#8b5cf6', tamuHtml, 'Dari datang sampai jadi jemaat')}
  </div>
  ${jarangHtml ? section(`Jemaat Mulai Jarang Hadir (${n(rt!.mulaiJarang)})`, '🎯', '#f59e0b', jarangHtml, 'Untuk tindak lanjut gembala / homecell — diurutkan dari yang paling rutin sebelumnya') : ''}

  ${kidsSection}
  ${section('Ringkasan per Ibadah', '⛪', '#f97316', perIbadahTable, 'Pertemuan ada kehadiran / terjadwal · okupansi = rata-rata hadir ÷ seat · vs lalu = total dibanding periode sebelumnya')}
  ${hasTim ? section('Tim Pelayanan', '👥', '#14b8a6', timSection.replace('__TIMWEEKLY__', timWeekly), 'Petugas dari penugasan ibadah (pelayanan aktif) · tugas = 1 orang bertugas di 1 pertemuan · tercatat hadir = petugas yang check-in di ibadah hari itu (lupa check-in ≠ tidak datang)') : ''}
  ${section('Sorotan Pertemuan', '⭐', '#f59e0b', highlights)}
  ${section('Ulasan Jemaat', '💬', '#f59e0b', reviewSectionHtml(d.reviews, 'Ibadah'), d.reviews.overall.count ? `Rating 1–5 dari tiket reservasi · ${d.reviews.overall.count} ulasan` : 'Rating 1–5 dari tiket reservasi')}
  ${section(`Tamu (${n(d.guests.length)})`, '🙋', '#8b5cf6', guests, 'Untuk tindak lanjut tim penyambutan')}

  <div class="foot">
    <div>Dibuat ${esc(generated)} WIB · Okupansi hanya pendataan (check-in tidak dibatasi).</div>
    <div style="display:flex;align-items:center;gap:6px">Powered by ${ideaLogoSvg(16)}</div>
  </div>
</div></body></html>`;
}
