/**
 * Export kehadiran SATU pertemuan ibadah (2026-12) — Portal → Kehadiran →
 * pilih ibadah & tanggal → Export PDF / Excel. Mengikuti filter halaman
 * (status, tamu, pastor, cari), dikelompokkan per pastor zona dengan rekap
 * Jemaat / New Comer / Visitor, plus pelayanan yang bertugas (peran & tugas).
 * Tampilan sama dengan export detail event (lib/event-export.ts).
 */
import type { Request, Response } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import { BadRequest, NotFound } from './errors.js';
import { esc, sendCsv } from './print-report.js';
import { CHECKIN_METHODS, METHOD_LABEL, type CheckinMethod } from './attendance-report.js';
import { jamWithZone, tzOr } from './tz.js';
import { xi, type ExportIcon } from './export-icons.js';
import { ideaLogoSvg } from './idea-logo.js';
import { contactHtml } from './event-export.js';
import { BATAL_KETERANGAN, BATAL_LABEL, batalJenis, rekapBatalText, rekapCaraHitung, rekapPendaftar } from './event-rekap.js';
import { GROUP_TABLE_CSS, NO_PASTOR, NO_PASTOR_LABEL, groupPastorFoto, homecellCellHtml, jemaatZonaSelect, pastorAvatarsHtml, pastorGroupKey, zonaPastorOf } from './zona-pastor.js';

const STATUS_LABEL: Record<string, string> = { RESERVE: 'Reservasi (belum datang)', JOIN: 'Hadir', CANCEL: 'Batal' };
const STATUS_STYLE: Record<string, [string, string]> = {
  JOIN: ['#DCFCE7', '#15803D'],
  RESERVE: ['#FEF3C7', '#B45309'],
  CANCEL: ['#FEE2E2', '#B91C1C'],
};
const STATUS_ORDER: Record<string, number> = { JOIN: 0, RESERVE: 1, CANCEL: 2 };
const KAT_TEXT = (isTamu: boolean, kat: string | null) => (!isTamu ? 'Jemaat' : kat === 'NEW_COMER' ? 'New Comer' : 'Visitor');

const tugasOf = (t: unknown) =>
  (Array.isArray(t) ? t : [])
    .filter((x): x is { kategori?: string; tugas?: string | null } => !!x && typeof x === 'object')
    .map((x) => (x.tugas ? `${x.kategori ?? ''} › ${x.tugas}` : (x.kategori ?? '')))
    .filter(Boolean)
    .join(', ');

async function ibadahExportData(req: Request, where: Prisma.ReservasiWhereInput) {
  const ibadahId = typeof req.query.ibadahId === 'string' ? req.query.ibadahId : '';
  const tanggal = typeof req.query.tanggal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.tanggal) ? req.query.tanggal : '';
  if (!/^[0-9a-f-]{36}$/i.test(ibadahId) || !tanggal) throw BadRequest('Pilih ibadah & tanggal dulu untuk export.');
  const ib = await prisma.ibadah.findUnique({
    where: { id: ibadahId },
    select: {
      id: true,
      nama: true,
      jamMulai: true,
      jamSelesai: true,
      lokasi: true,
      isKidsIbadah: true,
      kapasitasSeat: true,
      cabang: { select: { nama: true, kota: true, timezone: true } },
    },
  });
  if (!ib) throw NotFound('Ibadah tidak ditemukan');
  const tz = tzOr(ib.cabang?.timezone);
  const tglDate = new Date(`${tanggal}T00:00:00.000Z`);

  const status = typeof req.query.status === 'string' && ['RESERVE', 'JOIN', 'CANCEL'].includes(req.query.status) ? req.query.status : '';
  const rowsDb = await prisma.reservasi.findMany({
    where: { AND: [where, ...(status ? [{ status: status as 'RESERVE' | 'JOIN' | 'CANCEL' }] : [])] },
    select: {
      status: true,
      cancelReason: true,
      cancelledAt: true,
      reservedAt: true,
      joinedAt: true,
      checkinMethod: true,
      checkedInBy: true,
      checkedOutAt: true,
      pickedUpAt: true,
      guestSource: true,
      invitedByJemaatId: true,
      catatan: true,
      jemaat: {
        select: {
          namaLengkap: true,
          kode: true,
          noHp: true,
          noHpKontak: true,
          email: true,
          isTamu: true,
          tamuKategori: true,
          cabang: { select: { nama: true } },
          ...jemaatZonaSelect,
        },
      },
    },
    take: 5000,
  });
  const totalSemua = await prisma.reservasi.count({ where: { ibadahId: ib.id, tanggalIbadah: tglDate } });

  const userIds = [...new Set(rowsDb.map((r) => r.checkedInBy).filter((x): x is string => !!x))];
  const inviterIds = [...new Set(rowsDb.map((r) => r.invitedByJemaatId).filter((x): x is string => !!x))];
  const [users, inviters] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, jemaat: { select: { namaLengkap: true } } } }) : [],
    inviterIds.length
      ? prisma.jemaat.findMany({ where: { id: { in: inviterIds } }, select: { id: true, namaLengkap: true, ...jemaatZonaSelect } })
      : [],
  ]);
  const petugasBy = new Map(users.map((u) => [u.id, u.jemaat?.namaLengkap ?? null]));
  const inviterBy = new Map(inviters.map((j) => [j.id, j.namaLengkap]));
  // Pengajak tamu: homecell, leader, zona, pastor zona (2026-12).
  const pengajakBy = new Map(
    inviters.map((j) => {
      const zp = zonaPastorOf(j);
      return [j.id, { nama: j.namaLengkap, homecell: zp.homecell, leader: zp.leader, zona: zp.zona, pastors: zp.pastors }];
    }),
  );

  const rows = rowsDb
    .map((r) => {
      const zp = zonaPastorOf(r.jemaat);
      const isTamu = r.jemaat.isTamu || !!r.guestSource;
      const tamuKat = isTamu ? (r.jemaat.tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR') : null;
      const method = (r.status === 'JOIN' ? (r.checkinMethod ?? 'UNKNOWN') : null) as CheckinMethod | null;
      return {
        nama: r.jemaat.namaLengkap,
        kode: r.jemaat.kode ?? '',
        noHp: r.jemaat.noHp ?? r.jemaat.noHpKontak ?? '',
        email: r.jemaat.email ?? '',
        cabang: r.jemaat.cabang?.nama ?? '',
        isTamu,
        tamuKat,
        kategori: KAT_TEXT(isTamu, tamuKat),
        keterangan: isTamu
          ? `Tamu · ${tamuKat === 'NEW_COMER' ? 'New Comer' : 'Visitor'}${r.guestSource === 'WALK_IN' ? ' · walk-in' : r.invitedByJemaatId ? ` · dibawa ${inviterBy.get(r.invitedByJemaatId) ?? '—'}` : ''}`
          : '',
        pastors: zp.pastors,
        zona: zp.zona,
        pengajak: r.invitedByJemaatId ? (pengajakBy.get(r.invitedByJemaatId) ?? null) : null,
        homecell: zp.homecell,
        leader: zp.leader,
        pastorFoto: zp.pastorFoto,
        status: r.status,
        // Batal dirinci: Auto Ketidakhadiran / Batal Mandiri / Dibatalkan Admin (2026-12).
        statusLabel: r.status === 'CANCEL' ? `Batal · ${BATAL_LABEL[batalJenis(r.cancelReason)]}` : (STATUS_LABEL[r.status] ?? r.status),
        cancelReason: r.cancelReason,
        // Rincian batal (2026-12): jenis + waktu batal.
        batalJenis: r.status === 'CANCEL' ? BATAL_LABEL[batalJenis(r.cancelReason)] : '',
        batalAt: r.status === 'CANCEL' ? r.cancelledAt : null,
        reservedAt: r.reservedAt,
        hadirAt: r.status === 'JOIN' ? r.joinedAt : null,
        metode: method ? (METHOD_LABEL[method] ?? method) : '',
        methodKey: method,
        petugas: r.checkedInBy ? (petugasBy.get(r.checkedInBy) ?? '') : '',
        keluar: r.pickedUpAt ? 'Dijemput' : r.checkedOutAt ? 'Checkout' : '',
        catatan: r.catatan ?? '',
      };
    })
    .sort(
      (a, b) =>
        (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
        (a.status === 'JOIN' ? (b.hadirAt?.getTime() ?? 0) - (a.hadirAt?.getTime() ?? 0) : a.nama.localeCompare(b.nama, 'id')),
    );

  const groupMap = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = pastorGroupKey(r.pastors);
    groupMap.set(k, [...(groupMap.get(k) ?? []), r]);
  }
  const groups = [...groupMap.entries()]
    .sort((a, b) => (a[0] === NO_PASTOR_LABEL ? 1 : b[0] === NO_PASTOR_LABEL ? -1 : a[0].localeCompare(b[0], 'id')))
    .map(([pastor, list]) => ({
      pastor,
      pastorNames: list[0]?.pastors ?? [],
      rows: list,
      total: list.length,
      jemaat: list.filter((r) => !r.isTamu).length,
      newComer: list.filter((r) => r.tamuKat === 'NEW_COMER').length,
      visitor: list.filter((r) => r.tamuKat === 'VISITOR').length,
      hadir: list.filter((r) => r.status === 'JOIN').length,
      batal: list.filter((r) => r.status === 'CANCEL').length,
    }));

  // Pelayanan yang bertugas di tanggal ini: susunan khusus tanggal (bila ada) menggantikan susunan tetap.
  const links = await prisma.ibadahPelayanan.findMany({
    where: { ibadahId: ib.id },
    select: {
      pelayanan: { select: { nama: true } },
      petugas: {
        where: { OR: [{ tanggalIbadah: null }, { tanggalIbadah: tglDate }] },
        select: {
          tanggalIbadah: true,
          canScanAttendance: true,
          catatan: true,
          tugas: true,
          jemaat: { select: { namaLengkap: true, noHp: true, noHpKontak: true } },
          pelayananRole: { select: { nama: true, level: true } },
        },
      },
    },
  });
  const pelayanan = links
    .map((l) => {
      const khusus = l.petugas.filter((p) => p.tanggalIbadah);
      const list = khusus.length ? khusus : l.petugas.filter((p) => !p.tanggalIbadah);
      return {
        nama: l.pelayanan.nama,
        khusus: khusus.length > 0,
        petugas: list
          .map((p) => ({
            nama: p.jemaat.namaLengkap,
            noHp: p.jemaat.noHp ?? p.jemaat.noHpKontak ?? '',
            peran: p.pelayananRole.nama,
            level: p.pelayananRole.level,
            tugas: tugasOf(p.tugas),
            scan: p.canScanAttendance,
            catatan: p.catatan ?? '',
          }))
          .sort((a, b) => b.level - a.level || a.nama.localeCompare(b.nama, 'id')),
      };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

  const hadir = rows.filter((r) => r.status === 'JOIN');
  const filterLabels = [
    status ? `Status: ${STATUS_LABEL[status]}` : '',
    typeof req.query.tamu === 'string' && req.query.tamu
      ? `Tamu: ${req.query.tamu === 'all' ? 'semua tamu' : req.query.tamu === 'NEW_COMER' ? 'New Comer' : 'Visitor'}`
      : '',
    typeof req.query.pastor === 'string' && req.query.pastor ? `Pastor: ${req.query.pastor === NO_PASTOR ? NO_PASTOR_LABEL : req.query.pastor}` : '',
    typeof req.query.search === 'string' && req.query.search.trim() ? `Cari: "${req.query.search.trim()}"` : '',
  ].filter(Boolean);

  return {
    ib,
    tz,
    tanggal,
    rows,
    groups,
    kategoriGroups: (
      [
        ['Jemaat', (r: (typeof rows)[number]) => !r.isTamu],
        ['New Comer', (r: (typeof rows)[number]) => r.tamuKat === 'NEW_COMER'],
        ['Visitor', (r: (typeof rows)[number]) => r.tamuKat === 'VISITOR'],
      ] as const
    )
      .map(([label, fn]) => {
        const list = rows.filter(fn);
        return { label, rows: list, total: list.length, hadir: list.filter((r) => r.status === 'JOIN').length, batal: list.filter((r) => r.status === 'CANCEL').length };
      })
      .filter((g) => g.total > 0),
    pelayanan,
    filterLabels,
    totalSemua,
    summary: {
      total: rows.length,
      reservasi: rows.filter((r) => r.status === 'RESERVE').length,
      hadir: hadir.length,
      batal: rows.filter((r) => r.status === 'CANCEL').length,
      hadirJemaat: hadir.filter((r) => !r.isTamu).length,
      newComer: hadir.filter((r) => r.tamuKat === 'NEW_COMER').length,
      visitor: hadir.filter((r) => r.tamuKat === 'VISITOR').length,
      methods: Object.fromEntries(CHECKIN_METHODS.map((m) => [m, hadir.filter((r) => r.methodKey === m).length])) as Record<CheckinMethod, number>,
      /** Rekap pendaftar (rumus sama dengan event) — kuota = kursi ibadah. */
      rekap: rekapPendaftar(
        rows.map((r) => ({
          status: r.status === 'JOIN' ? 'HADIR' : r.status === 'CANCEL' ? 'BATAL' : 'DAFTAR',
          cancelReason: r.cancelReason,
          checkinMethod: r.methodKey,
          registeredAt: r.reservedAt,
          attendedAt: r.hadirAt,
        })),
        ib.kapasitasSeat,
      ),
    },
  };
}

type D = Awaited<ReturnType<typeof ibadahExportData>>;

const tanggalLabel = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export async function sendIbadahExport(req: Request, res: Response, where: Prisma.ReservasiWhereInput, format: string) {
  const d = await ibadahExportData(req, where);
  const slug = `${d.ib.nama}-${d.tanggal}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'ibadah';
  const dt = (x: Date | null) => (x ? x.toLocaleString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: d.tz }) : '');
  if (format === 'csv' || format === 'excel' || format === 'xlsx') {
    const s = d.summary;
    const head = ['No', 'Nama', 'Kode', 'No HP', 'Email', 'Cabang', 'Jemaat / Tamu', 'Pastor zona', 'Zona', 'Homecell', 'Homecell leader', 'Diajak oleh', 'Homecell pengajak', 'Leader pengajak', 'Zona pengajak', 'Pastor zona pengajak', 'Keterangan', 'Status', 'Jenis batal', 'Waktu batal', 'Jam hadir', 'Cara check-in', 'Petugas', ...(d.ib.isKidsIbadah ? ['Jemput / checkout'] : []), 'Catatan'];
    const line = (r: D['rows'][number], i: number) => [
      i + 1,
      r.nama,
      r.kode,
      r.noHp,
      r.email,
      r.cabang,
      r.kategori,
      r.pastors.join(', ') || NO_PASTOR_LABEL,
      r.zona.join(', '),
      r.homecell.join(', '),
      r.leader.join(', '),
      r.pengajak?.nama ?? '',
      r.pengajak?.homecell.join(', ') ?? '',
      r.pengajak?.leader.join(', ') ?? '',
      r.pengajak?.zona.join(', ') ?? '',
      r.pengajak?.pastors.join(', ') ?? '',
      r.keterangan,
      r.statusLabel,
      r.batalJenis,
      r.batalAt ? r.batalAt.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: d.tz }) : '',
      dt(r.hadirAt),
      r.metode,
      r.petugas,
      ...(d.ib.isKidsIbadah ? [r.keluar] : []),
      r.catatan,
    ];
    const sum = (k: 'jemaat' | 'newComer' | 'visitor' | 'hadir' | 'batal') => d.groups.reduce((a, g) => a + g[k], 0);
    return sendCsv(res, `kehadiran-${slug}.csv`, [
      ['LAPORAN KEHADIRAN IBADAH', d.ib.nama, tanggalLabel(d.tanggal), jamWithZone(d.ib.jamMulai, d.ib.jamSelesai, d.tz, d.ib.cabang), d.ib.cabang ? `Cabang ${d.ib.cabang.nama}` : ''],
      [
        'Total pendaftar', s.rekap.totalPendaftar,
        'Kursi', s.rekap.kuota ?? 'tanpa batas',
        'Hadir', s.rekap.hadir,
        'Hadir (reservasi)', s.rekap.hadirDaftar,
        'Hadir (walk-in)', s.rekap.hadirWalkIn,
        '% Hadir', s.rekap.persenHadir != null ? `${s.rekap.persenHadir}% dari ${s.rekap.kuota ? 'kursi' : 'pendaftar'}` : '',
        'Reservasi belum datang', s.reservasi,
        'Hadir jemaat', s.hadirJemaat, 'Hadir New Comer', s.newComer, 'Hadir Visitor', s.visitor,
      ],
      ['Batal (total)', s.rekap.batalTotal, ...(['NO_SHOW', 'MANDIRI', 'ADMIN', 'FORM_AUTO', 'LAINNYA'] as const).flatMap((k) => [BATAL_LABEL[k], s.rekap.batal[k]])],
      ['Cara hitung', rekapCaraHitung(s.rekap, true, 'kursi')],
      ...(['NO_SHOW', 'MANDIRI', 'ADMIN'] as const).map((k) => [`Arti "${BATAL_LABEL[k]}"`, BATAL_KETERANGAN[k]]),
      ['Cara check-in', ...CHECKIN_METHODS.flatMap((m) => [METHOD_LABEL[m], s.methods[m]])],
      ...(d.filterLabels.length ? [['Filter', ...d.filterLabels, `${d.rows.length} dari ${d.totalSemua}`]] : []),
      [],
      ['REKAP PER PASTOR ZONA'],
      ['Pastor', 'Total', 'Jemaat', 'New Comer', 'Visitor', 'Hadir', 'Batal'],
      ...d.groups.map((g) => [g.pastor, g.total, g.jemaat, g.newComer, g.visitor, g.hadir, g.batal]),
      ['TOTAL', d.rows.length, sum('jemaat'), sum('newComer'), sum('visitor'), sum('hadir'), sum('batal')],
      ...d.kategoriGroups.flatMap((g) => [
        [],
        [g.label.toUpperCase(), `Total ${g.total}`, `Hadir ${g.hadir}`, `Batal ${g.batal}`],
        head,
        ...g.rows.map(line),
      ]),
      ...(d.pelayanan.length
        ? [
            [],
            ['PELAYANAN YANG BERTUGAS'],
            ['Pelayanan', 'Susunan', 'No', 'Nama', 'No HP', 'Peran', 'Tugas', 'Bisa scan check-in', 'Catatan'],
            ...d.pelayanan.flatMap((pl) =>
              pl.petugas.length
                ? pl.petugas.map((p, i) => [pl.nama, pl.khusus ? 'Khusus tanggal ini' : 'Tetap', i + 1, p.nama, p.noHp, p.peran, p.tugas || 'Belum diatur', p.scan ? 'Ya' : '', p.catatan])
                : [[pl.nama, '', '', 'Belum ada petugas', '', '', '', '', '']],
            ),
          ]
        : []),
    ]);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(renderIbadahPdf(req, d));
}

function renderIbadahPdf(req: Request, d: D): string {
  const apiBase = (process.env.PUBLIC_API_URL ?? `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const { ib, tz, summary: s } = d;
  const nf = (n: number) => n.toLocaleString('id-ID');
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  const isMobileUa = /mobi|android|iphone|ipad|ipod/.test((req.get('user-agent') ?? '').toLowerCase());
  const portalUrl = (process.env.PORTAL_URL ?? 'https://portal.eccchurch.global').replace(/\/$/, '');
  const dtf = (x: Date | null) => (x ? x.toLocaleString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: tz }) : '');
  const kpi = (icon: ExportIcon, color: string, label: string, value: string, sub: string) => `
<div class="kpi"><div class="kpi-ic" style="background:${color}1A">${xi(icon, 16, color)}</div>
<div class="kpi-b"><div class="kpi-v">${value}</div><div class="kpi-l">${esc(label)}</div>${sub ? `<div class="kpi-s">${sub}</div>` : ''}</div></div>`;
  const active = s.hadir + s.reservasi;
  void active;
  const r = s.rekap;
  const kpis = [
    kpi('users', '#EA580C', 'Total pendaftar', `${nf(r.totalPendaftar)}${r.kuota ? ` / ${nf(r.kuota)}` : ''}`, r.kuota ? `${pct(r.totalPendaftar, r.kuota)}% kursi · termasuk walk-in & tidak datang` : 'termasuk walk-in & tidak datang'),
    kpi('userCheck', '#15803D', 'Hadir', `${nf(r.hadir)} / ${nf(r.kehadiranDari)}`, `${r.persenHadir ?? 0}% dari ${r.kuota ? 'kursi' : 'pendaftar'} · ${nf(r.hadirDaftar)} reservasi + ${nf(r.hadirWalkIn)} walk-in`),
    kpi('hourglass', '#B45309', 'Reservasi belum datang', nf(s.reservasi), ''),
    kpi('x', '#DC2626', 'Batal', nf(r.batalTotal), esc(rekapBatalText(r))),
    kpi('users', '#EA580C', 'Hadir jemaat', nf(s.hadirJemaat), ''),
    kpi('userPlus', '#16A34A', 'Hadir New Comer', nf(s.newComer), ''),
    kpi('userPlus', '#0369A1', 'Hadir Visitor', nf(s.visitor), 'tamu tanpa kategori = Visitor'),
  ];
  const methodTotal = CHECKIN_METHODS.reduce((a, m) => a + s.methods[m], 0);
  const methods = CHECKIN_METHODS.filter((m) => s.methods[m] > 0)
    .map(
      (m) =>
        `<div class="mrow"><span class="ml">${esc(METHOD_LABEL[m])}</span><span class="mbar"><span style="width:${pct(s.methods[m], methodTotal)}%;background:#EA580C"></span></span><span class="mv">${nf(s.methods[m])}</span></div>`,
    )
    .join('');
  const rowsHtml = (list: D['rows']) =>
    list
      .map((r, i) => {
        const [bg, fg] = STATUS_STYLE[r.status] ?? ['#F1F5F9', '#334155'];
        return `<tr><td class="no">${i + 1}</td>
<td><div class="nm">${esc(r.nama)}</div><div class="sub">${esc(r.kode)}${r.cabang ? ` · ${esc(r.cabang)}` : ''}${r.zona.length ? ` · Zona ${esc(r.zona.join(', '))}` : ''}</div>${
          r.keterangan ? `<div class="tag tamu">${esc(r.keterangan)}</div>` : ''
        }</td>
<td>${r.isTamu && !r.homecell.length && r.pengajak ? '' : homecellCellHtml(r)}${
          r.pengajak
            ? `<div class="ajak"><b>Diajak ${esc(r.pengajak.nama)}</b>${r.pengajak.homecell.length ? `<div>HC ${esc(r.pengajak.homecell.join(', '))}</div>` : '<div>Belum ikut homecell</div>'}${
                r.pengajak.leader.length ? `<div>Leader ${esc(r.pengajak.leader.join(', '))}</div>` : ''
              }${r.pengajak.zona.length ? `<div>Zona ${esc(r.pengajak.zona.join(', '))}</div>` : ''}${r.pengajak.pastors.length ? `<div>Pastor ${esc(r.pengajak.pastors.join(', '))}</div>` : ''}</div>`
            : ''
        }</td>
<td>${contactHtml(r.noHp, r.email, r.nama)}</td>
<td><span class="bd" style="background:${bg};color:${fg}">${esc(r.statusLabel)}</span>${r.batalAt ? `<div class="sub">Dibatalkan ${esc(r.batalAt.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }))}</div>` : ''}</td>
<td>${r.hadirAt ? `<div class="ok">${xi('check', 10, '#15803D')} ${esc(dtf(r.hadirAt))}</div><div class="sub">${esc(r.metode)}${r.petugas ? ` · ${esc(r.petugas)}` : ''}</div>` : '<span class="sub">—</span>'}${
          r.keluar ? `<div class="sub">${esc(r.keluar)}</div>` : ''
        }</td>
<td class="sub">${esc(r.catatan)}</td></tr>`;
      })
      .join('');
  const sum = (k: 'jemaat' | 'newComer' | 'visitor' | 'hadir' | 'batal') => d.groups.reduce((a, g) => a + g[k], 0);
  const rekap = `<table class="rekap fx"><colgroup><col style="width:37%"/><col style="width:9%"/><col style="width:9%"/><col style="width:9%"/><col style="width:9%"/><col style="width:9%"/><col style="width:9%"/></colgroup><thead><tr><th>Pastor</th><th class="r">Total</th><th class="r">Jemaat</th><th class="r">New Comer</th><th class="r">Visitor</th><th class="r">Hadir</th><th class="r">Batal</th></tr></thead><tbody>${d.groups
    .map(
      (g) =>
        `<tr><td>${g.pastorNames.length ? `<span class="pavs">${pastorAvatarsHtml(g.pastorNames, groupPastorFoto(g.rows), apiBase)}</span>` : ''}<b>${esc(g.pastor)}</b></td><td class="r"><b>${nf(g.total)}</b></td><td class="r">${nf(g.jemaat)}</td><td class="r">${nf(g.newComer)}</td><td class="r">${nf(g.visitor)}</td><td class="r">${nf(g.hadir)}</td><td class="r">${nf(g.batal)}</td></tr>`,
    )
    .join('')}<tr class="tot"><td>Total</td><td class="r">${nf(d.rows.length)}</td><td class="r">${nf(sum('jemaat'))}</td><td class="r">${nf(sum('newComer'))}</td><td class="r">${nf(sum('visitor'))}</td><td class="r">${nf(sum('hadir'))}</td><td class="r">${nf(sum('batal'))}</td></tr></tbody></table>`;
  const groupsHtml = d.kategoriGroups.length
    ? d.kategoriGroups
        .map(
          (g) => `<div class="grp"><div class="grp-h"><span class="grp-n">${xi('users', 11, '#9A3412')} ${esc(g.label)}</span>
<span class="gc ${g.label === 'New Comer' ? 'nc' : g.label === 'Visitor' ? 'vs' : ''}">Total <b>${nf(g.total)}</b></span><span class="gc ok2">Hadir <b>${nf(g.hadir)}</b></span>${g.batal ? `<span class="gc">Batal <b>${nf(g.batal)}</b></span>` : ''}</div>
<table class="fx"><colgroup><col style="width:3.5%"/><col style="width:22%"/><col style="width:18%"/><col style="width:16%"/><col style="width:12%"/><col style="width:14%"/><col style="width:14.5%"/></colgroup><thead><tr><th>#</th><th>Jemaat</th><th>Homecell</th><th>Kontak</th><th>Status</th><th>Check-in</th><th>Catatan</th></tr></thead><tbody>${rowsHtml(g.rows)}</tbody></table></div>`,
        )
        .join('')
    : `<p class="muted">${d.filterLabels.length ? 'Tidak ada data yang cocok dengan filter.' : 'Belum ada reservasi / kehadiran.'}</p>`;
  const pelayananHtml = d.pelayanan.length
    ? `<h2>${xi('heartHandshake', 13, '#C2410C')} Pelayanan yang bertugas (${nf(d.pelayanan.length)} pelayanan · ${nf(d.pelayanan.reduce((a, p) => a + p.petugas.length, 0))} petugas)</h2>
${d.pelayanan
  .map(
    (pl) => `<div class="grp"><div class="grp-h"><span class="grp-n">${xi('heartHandshake', 11, '#9A3412')} ${esc(pl.nama)}</span><span class="gc">${nf(pl.petugas.length)} petugas</span><span class="gc">${pl.khusus ? 'Susunan khusus tanggal ini' : 'Susunan tetap'}</span>${
      pl.petugas.some((p) => p.scan) ? `<span class="gc ok2">${nf(pl.petugas.filter((p) => p.scan).length)} bisa scan</span>` : ''
    }</div>${
      pl.petugas.length
        ? `<table class="fx"><colgroup><col style="width:4%"/><col style="width:24%"/><col style="width:15%"/><col style="width:32%"/><col style="width:10%"/><col style="width:15%"/></colgroup><thead><tr><th>#</th><th>Petugas</th><th>Peran</th><th>Tugas</th><th>Scan check-in</th><th>Catatan</th></tr></thead><tbody>${pl.petugas
            .map(
              (p, i) =>
                `<tr><td class="no">${i + 1}</td><td><div class="nm">${esc(p.nama)}</div>${p.noHp ? `<div class="sub">${contactHtml(p.noHp, '', p.nama)}</div>` : ''}</td><td>${esc(p.peran)}</td><td>${
                  p.tugas ? esc(p.tugas) : '<span class="sub">Belum diatur</span>'
                }</td><td>${p.scan ? `<span class="ok">${xi('check', 10, '#15803D')} Ya</span>` : '<span class="sub">—</span>'}</td><td class="sub">${esc(p.catatan)}</td></tr>`,
            )
            .join('')}</tbody></table>`
        : '<p class="muted">Belum ada petugas.</p>'
    }</div>`,
  )
  .join('')}`
    : '';

  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><title>Kehadiran — ${esc(ib.nama)} ${esc(d.tanggal)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 9.5px; color: #171717; margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .wrap { padding: 8mm; }
  .hero { display: flex; align-items: stretch; gap: 16px; padding: 14px 16px; border-radius: 16px; background: linear-gradient(135deg, #F97316, #C2410C); color: #fff; }
  .hero-b { flex: 1; min-width: 0; }
  .eyebrow { font-size: 9px; letter-spacing: 1.2px; text-transform: uppercase; opacity: .85; font-weight: 700; }
  .hero h1 { font-size: 21px; margin: 3px 0 7px; line-height: 1.2; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px; }
  .pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; background: rgba(255,255,255,.18); font-size: 10px; }
  .logo { background: #fff; border-radius: 10px; padding: 6px 9px; display: flex; align-items: center; align-self: flex-start; }
  .filters { margin: 8px 0 0; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 9.5px; color: #9A3412; }
  .filters span.f { background: #FFF7ED; border: 1px solid #FED7AA; border-radius: 999px; padding: 1px 8px; font-weight: 600; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 8px; margin: 12px 0; }
  .kpi { display: flex; gap: 8px; align-items: flex-start; padding: 9px 10px; border: 1px solid #EDEDED; border-radius: 12px; background: #fff; }
  .kpi-ic { width: 30px; height: 30px; border-radius: 9px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .kpi-v { font-size: 15px; font-weight: 800; line-height: 1.15; } .kpi-l { font-size: 9px; color: #525252; font-weight: 600; } .kpi-s { font-size: 8.5px; color: #A3A3A3; }
  .panel { border: 1px solid #FED7AA; background: #FFF7ED; border-radius: 12px; padding: 10px 12px; margin-bottom: 12px; max-width: 420px; }
  .pt { font-size: 10px; font-weight: 800; color: #9A3412; text-transform: uppercase; letter-spacing: .4px; display: flex; align-items: center; gap: 5px; margin-bottom: 8px; }
  .mrow { display: flex; align-items: center; gap: 8px; margin: 3px 0; } .ml { width: 110px; color: #525252; } .mv { width: 34px; text-align: right; font-weight: 700; }
  .mbar { flex: 1; height: 7px; background: #fff; border-radius: 99px; overflow: hidden; } .mbar span { display: block; height: 100%; border-radius: 99px; }
  h2 { font-size: 12.5px; margin: 14px 0 7px; display: flex; align-items: center; gap: 6px; }
  table { border-collapse: separate; border-spacing: 0; width: 100%; border: 1px solid #EDEDED; border-radius: 12px; overflow: hidden; }
  thead th { background: #FFF7ED; color: #9A3412; font-size: 9px; text-transform: uppercase; letter-spacing: .3px; text-align: left; padding: 6px 7px; border-bottom: 1px solid #FED7AA; }
  thead { display: table-header-group; }
  td { padding: 5px 7px; border-bottom: 1px solid #F5F5F5; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #FAFAFA; } tbody tr { page-break-inside: avoid; }
  td.no { color: #A3A3A3; width: 22px; } .nm { font-weight: 700; font-size: 10px; } .sub { color: #737373; font-size: 8.5px; margin-top: 1px; }
  .tag { display: inline-block; margin-top: 2px; font-size: 8px; font-weight: 700; border-radius: 6px; padding: 0 5px; } .tag.tamu { color: #6D28D9; background: #EDE9FE; }
  .bd { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 8.5px; font-weight: 700; }
  .ok { display: inline-flex; align-items: center; gap: 3px; color: #15803D; font-weight: 700; }
  a.lnk { color: #171717; text-decoration: none; } a.lnk.wa { color: #15803D; font-weight: 600; }
  .muted { color: #737373; }
  table.rekap td.r, table.rekap th.r { text-align: right; } table.rekap tr.tot td { font-weight: 800; background: #FFF7ED; }
  ${GROUP_TABLE_CSS}
  .ajak { margin-top: 3px; padding: 3px 5px; border-radius: 6px; background: #F5F3FF; color: #5B21B6; font-size: 8.5px; line-height: 1.35; } .ajak b { color: #4C1D95; }
  .grp { margin-bottom: 10px; } .grp-h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 2px; page-break-after: avoid; }
  .grp-n { font-size: 11px; font-weight: 800; color: #9A3412; display: inline-flex; align-items: center; gap: 4px; margin-right: 4px; }
  .gc { font-size: 9px; padding: 1px 8px; border-radius: 999px; background: #F5F5F5; color: #404040; } .gc.nc { background: #DCFCE7; color: #166534; } .gc.vs { background: #E0F2FE; color: #075985; } .gc.ok2 { background: #ECFDF5; color: #15803D; }
  .footer-row { display: flex; align-items: center; justify-content: space-between; margin-top: 14px; padding-top: 8px; border-top: 1px solid #EDEDED; font-size: 9px; color: #A3A3A3; }
  .powered { display: flex; align-items: center; gap: 6px; color: #737373; }
  .noprint { padding: 10px; background: #fff7ed; border-bottom: 1px solid #fed7aa; font-size: 13px; }
  .noprint button { padding: 6px 12px; background: #ea580c; color: white; border: none; border-radius: 6px; font-size: 13px; cursor: pointer; margin-left: 8px; }
  @media print { .noprint { display: none !important; } .wrap { padding: 0; } }
</style></head><body>
${isMobileUa ? '<script>setTimeout(() => window.print(), 800);</script>' : `<div class="noprint"><strong>Pratinjau — Laporan Kehadiran</strong> · Tekan <kbd>Ctrl/Cmd + P</kbd> untuk simpan sebagai PDF.<button onclick="window.print()">Print / Simpan PDF</button></div>`}
<div class="wrap">
<div class="hero"><div class="hero-b">
  <div class="eyebrow">Laporan Kehadiran Ibadah${ib.isKidsIbadah ? ' · Ibadah Anak' : ''}</div>
  <h1>${esc(ib.nama)}</h1>
  <div class="meta">
    <span class="pill">${xi('calendar', 11)} ${esc(tanggalLabel(d.tanggal))}</span>
    <span class="pill">${xi('clock', 11)} ${esc(jamWithZone(ib.jamMulai, ib.jamSelesai, tz, ib.cabang))}</span>
    ${ib.lokasi && ib.lokasi.trim() !== '-' ? `<span class="pill">${xi('mapPin', 11)} ${esc(ib.lokasi)}</span>` : ''}
    ${ib.cabang ? `<span class="pill">${xi('building', 11)} ${esc(ib.cabang.nama)}</span>` : ''}
  </div>
</div>
<div class="logo"><img src="${portalUrl}/logo-ecc-church.webp" alt="ECC" onerror="this.parentElement.style.display='none'" style="height:28px;width:auto"/></div></div>
${d.filterLabels.length ? `<div class="filters">Disaring: ${d.filterLabels.map((f) => `<span class="f">${esc(f)}</span>`).join('')} <span class="muted">· ${nf(d.rows.length)} dari ${nf(d.totalSemua)} data</span></div>` : ''}
<div class="kpis">${kpis.join('')}</div>
<div class="filters" style="line-height:1.5"><b>Cara hitung:</b> ${esc(rekapCaraHitung(r, true, 'kursi'))}<br/><span class="muted">${(['NO_SHOW', 'MANDIRI', 'ADMIN'] as const).map((k) => `<b>${esc(BATAL_LABEL[k])}</b>: ${esc(BATAL_KETERANGAN[k])}`).join(' · ')}</span></div>
${methods ? `<div class="panel"><div class="pt">${xi('scan', 12, '#9A3412')} Cara check-in</div>${methods}</div>` : ''}
<h2>${xi('users', 13, '#C2410C')} Rekap per pastor zona</h2>
${rekap}
<h2>${xi('users', 13, '#C2410C')} Daftar per kategori (${nf(d.rows.length)}${d.filterLabels.length ? ` dari ${nf(d.totalSemua)}` : ''})</h2>
${groupsHtml}
${pelayananHtml}
<div class="footer-row">
  <div>© ${new Date().getFullYear()} Elshaddai Creative Community · Diekspor ${esc(new Date().toLocaleString('id-ID', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }))} · No HP → WhatsApp (klik)</div>
  <div class="powered"><span>Powered by</span>${ideaLogoSvg(16)}</div>
</div>
</div></body></html>`;
}
