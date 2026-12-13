/**
 * Detail event (Portal, 2026-12) — tiga tab baru:
 *   Dampak : tamu event → hadir ibadah → ikut homecell → jadi jemaat (30/60/90 hari),
 *            dan jemaat yang "kembali" (tidak ibadah 4 minggu sebelum event).
 *   Live   : angka & check-in terbaru untuk layar hari H (polling).
 *   Recap  : angka ringkas + ulasan terbaik untuk gambar recap yang bisa dibagikan.
 */
import { prisma } from '@ecc/database';
import { NotFound } from './errors.js';
import { calendarDateOf, eventDateLabel, jamWithZone, tzOr } from './tz.js';
import { eventEndsAt, eventStartsAt } from './event-time.js';
import { eventReviews, toItem } from './service-review.js';
import { rekapPendaftar } from './event-rekap.js';
import { thumbDataUri } from './image-thumb.js';
import { eventServants } from './event-exec.js';

const DAY = 86_400_000;
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

async function loadEvent(eventId: string) {
  if (!isUuid(eventId)) throw NotFound('Event tidak ditemukan');
  const ev = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      judul: true,
      tanggalMulai: true,
      tanggalSelesai: true,
      jamMulai: true,
      jamSelesai: true,
      lokasi: true,
      heroImageUrl: true,
      quotaPeserta: true,
      butuhKehadiran: true,
      ringkasan: true,
      tags: true,
      tipeBayar: true,
      nominal: true,
      isKidsEvent: true,
      cabang: { select: { nama: true, kota: true, timezone: true } },
      sinode: { select: { nama: true } },
    },
  });
  if (!ev) throw NotFound('Event tidak ditemukan');
  return { ev, tz: tzOr(ev.cabang?.timezone) };
}

const kategoriOf = (j: { isTamu: boolean; tamuKategori: string | null }, tamuDiEvent: boolean) =>
  !tamuDiEvent ? 'JEMAAT' : j.tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR';

/**
 * Walk-in = hadir TANPA mendaftar lebih dulu: dicatat usher sebagai walk-in
 * (checkinMethod WALK_IN), atau datanya baru dibuat saat check-in (event tanpa
 * wajib daftar / ditambahkan di Portal saat hari H: selisih daftar & hadir ≤ 2 menit).
 */
const WALKIN_GAP_MS = 2 * 60_000;
export function isWalkIn(p: { checkinMethod: string | null; registeredAt: Date | null; attendedAt: Date | null }): boolean {
  if (p.checkinMethod === 'WALK_IN') return true;
  if (p.checkinMethod === 'PELAYAN') return false; // pelayan bertugas, bukan datang tanpa daftar
  return !!p.registeredAt && !!p.attendedAt && Math.abs(p.attendedAt.getTime() - p.registeredAt.getTime()) <= WALKIN_GAP_MS;
}

type Rincian = { total: number; jemaat: number; newComer: number; visitor: number };
const emptyRincian = (): Rincian => ({ total: 0, jemaat: 0, newComer: 0, visitor: 0 });

/** Peserta HADIR dipisah: terdaftar lebih dulu vs walk-in, masing-masing per kategori. */
async function hadirRincian(eventId: string): Promise<{ terdaftar: Rincian; walkIn: Rincian }> {
  const rows = await prisma.eventParticipation.findMany({
    where: { eventId, status: 'HADIR' },
    select: {
      checkinMethod: true,
      registeredAt: true,
      attendedAt: true,
      guestSource: true,
      invitedByJemaatId: true,
      jemaat: { select: { isTamu: true, tamuKategori: true } },
    },
  });
  const out = { terdaftar: emptyRincian(), walkIn: emptyRincian() };
  for (const p of rows) {
    const r = isWalkIn(p) ? out.walkIn : out.terdaftar;
    const k = kategoriOf(p.jemaat, p.jemaat.isTamu || !!p.guestSource || !!p.invitedByJemaatId);
    r.total += 1;
    if (k === 'JEMAAT') r.jemaat += 1;
    else if (k === 'NEW_COMER') r.newComer += 1;
    else r.visitor += 1;
  }
  return out;
}

// ============================================================ Dampak
export async function buildEventDampak(eventId: string) {
  const { ev, tz } = await loadEvent(eventId);
  const day = calendarDateOf(ev.tanggalMulai, tz); // UTC tengah malam tanggal lokal
  const lastDay = calendarDateOf(ev.tanggalSelesai ?? ev.tanggalMulai, tz);
  const now = Date.now();
  const sejak = Math.max(0, Math.floor((now - lastDay.getTime()) / DAY));

  const parts = await prisma.eventParticipation.findMany({
    where: { eventId, status: ev.butuhKehadiran ? 'HADIR' : { not: 'BATAL' } },
    select: {
      guestSource: true,
      invitedByJemaatId: true,
      jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, isTamu: true, tamuKategori: true, user: { select: { id: true } } } },
    },
  });
  const ids = parts.map((p) => p.jemaat.id);
  const inviterIds = [...new Set(parts.map((p) => p.invitedByJemaatId).filter((x): x is string => !!x))];
  const after = new Date(lastDay.getTime() + DAY);
  const before28 = new Date(day.getTime() - 28 * DAY);
  const [ibadahAfter, ibadahBefore, hcAfter, inviters] = ids.length
    ? await Promise.all([
        prisma.reservasi.findMany({
          where: { jemaatId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: after } },
          select: { jemaatId: true, tanggalIbadah: true },
          orderBy: { tanggalIbadah: 'asc' },
        }),
        prisma.reservasi.findMany({
          where: { jemaatId: { in: ids }, status: 'JOIN', tanggalIbadah: { gte: before28, lt: day } },
          select: { jemaatId: true },
          distinct: ['jemaatId'],
        }),
        prisma.homecellMember.findMany({
          where: { jemaatId: { in: ids }, tanggalBergabung: { gte: day } },
          select: { jemaatId: true, tanggalBergabung: true, homecell: { select: { nama: true } } },
          orderBy: { tanggalBergabung: 'asc' },
        }),
        inviterIds.length ? prisma.jemaat.findMany({ where: { id: { in: inviterIds } }, select: { id: true, namaLengkap: true } }) : [],
      ])
    : [[], [], [], []];
  const inviterBy = new Map(inviters.map((j) => [j.id, j.namaLengkap]));
  const firstIbadah = new Map<string, Date>();
  const ibadahCount = new Map<string, number>();
  for (const r of ibadahAfter) {
    if (!firstIbadah.has(r.jemaatId)) firstIbadah.set(r.jemaatId, r.tanggalIbadah);
    ibadahCount.set(r.jemaatId, (ibadahCount.get(r.jemaatId) ?? 0) + 1);
  }
  const ibadahSebelum = new Set(ibadahBefore.map((r) => r.jemaatId));
  const hcBy = new Map<string, { tanggal: Date; nama: string }>();
  for (const h of hcAfter) if (!hcBy.has(h.jemaatId)) hcBy.set(h.jemaatId, { tanggal: h.tanggalBergabung, nama: h.homecell.nama });

  const daysAfter = (d: Date | undefined) => (d ? Math.floor((d.getTime() - lastDay.getTime()) / DAY) : null);
  const tamu = parts
    .filter((p) => p.jemaat.isTamu || !!p.guestSource || !!p.invitedByJemaatId)
    .map((p) => {
      const j = p.jemaat;
      const hc = hcBy.get(j.id);
      return {
        id: j.id,
        nama: j.namaLengkap,
        fotoUrl: j.fotoUrl,
        kategori: kategoriOf(j, true) as 'NEW_COMER' | 'VISITOR',
        pengajak: p.invitedByJemaatId ? (inviterBy.get(p.invitedByJemaatId) ?? null) : null,
        ibadah: ibadahCount.get(j.id) ?? 0,
        ibadahPertamaHari: daysAfter(firstIbadah.get(j.id)),
        homecell: hc?.nama ?? null,
        homecellHari: hc ? daysAfter(hc.tanggal) : null,
        jadiJemaat: !j.isTamu,
        punyaAkun: !!j.user,
      };
    })
    .sort((a, b) => b.ibadah - a.ibadah || a.nama.localeCompare(b.nama, 'id'));

  const within = (n: number | null, max: number) => n != null && n <= max;
  const jendela = [30, 60, 90].map((h) => ({
    hari: h,
    berjalan: sejak < h, // jendela belum lewat → angka masih bisa bertambah
    ibadah: tamu.filter((t) => within(t.ibadahPertamaHari, h)).length,
    homecell: tamu.filter((t) => within(t.homecellHari, h)).length,
  }));

  // Jemaat yang "kembali": tidak hadir ibadah 4 minggu sebelum event, lalu hadir event.
  const kembali = parts
    .filter((p) => !(p.jemaat.isTamu || p.guestSource || p.invitedByJemaatId) && !ibadahSebelum.has(p.jemaat.id))
    .map((p) => ({
      id: p.jemaat.id,
      nama: p.jemaat.namaLengkap,
      fotoUrl: p.jemaat.fotoUrl,
      ibadah: ibadahCount.get(p.jemaat.id) ?? 0,
    }))
    .sort((a, b) => b.ibadah - a.ibadah || a.nama.localeCompare(b.nama, 'id'));

  return {
    event: { judul: ev.judul, tanggal: eventDateLabel(ev.tanggalMulai, tz), sejakHari: sejak, sudahLewat: now > eventEndsAt(ev, tz).getTime() },
    dasar: ev.butuhKehadiran ? 'hadir' : 'terdaftar',
    corong: {
      tamu: tamu.length,
      ibadah: tamu.filter((t) => t.ibadah > 0).length,
      ibadah2: tamu.filter((t) => t.ibadah >= 2).length,
      homecell: tamu.filter((t) => t.homecell).length,
      jemaat: tamu.filter((t) => t.jadiJemaat).length,
    },
    jendela,
    tamu,
    kembali: {
      total: kembali.length,
      lanjutIbadah: kembali.filter((k) => k.ibadah > 0).length,
      daftar: kembali.slice(0, 60),
    },
  };
}

// ============================================================ Live
export async function buildEventLive(eventId: string) {
  const { ev, tz } = await loadEvent(eventId);
  const [grouped, last, tamuHadir, ncHadir, rincian] = await Promise.all([
    prisma.eventParticipation.groupBy({ by: ['status'], where: { eventId }, _count: { _all: true } }),
    prisma.eventParticipation.findMany({
      where: { eventId, status: 'HADIR', attendedAt: { not: null } },
      orderBy: { attendedAt: 'desc' },
      take: 40,
      select: {
        attendedAt: true,
        registeredAt: true,
        checkinMethod: true,
        guestSource: true,
        invitedByJemaatId: true,
        jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, isTamu: true, tamuKategori: true } },
      },
    }),
    prisma.eventParticipation.count({
      where: { eventId, status: 'HADIR', OR: [{ jemaat: { isTamu: true } }, { guestSource: { not: null } }, { invitedByJemaatId: { not: null } }] },
    }),
    prisma.eventParticipation.count({ where: { eventId, status: 'HADIR', jemaat: { isTamu: true, tamuKategori: 'NEW_COMER' } } }),
    hadirRincian(eventId),
  ]);
  const n = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
  const hadir = n('HADIR');
  const aktif = hadir + n('DAFTAR') + n('MENUNGGU_VERIFIKASI') + n('BAYAR');
  // Check-in per 5 menit, 60 menit terakhir.
  const now = Date.now();
  const since = new Date(now - 60 * 60_000);
  const recent = await prisma.eventParticipation.findMany({
    where: { eventId, status: 'HADIR', attendedAt: { gte: since } },
    select: { attendedAt: true },
  });
  const bucket = Array.from({ length: 12 }, () => 0);
  for (const r of recent) {
    const i = Math.min(11, Math.floor((r.attendedAt!.getTime() - since.getTime()) / (5 * 60_000)));
    bucket[i]!++;
  }
  return {
    event: {
      judul: ev.judul,
      jam: jamWithZone(ev.jamMulai, ev.jamSelesai, tz, ev.cabang),
      lokasi: ev.lokasi,
      mulai: eventStartsAt(ev, tz).toISOString(),
      selesai: eventEndsAt(ev, tz).toISOString(),
      butuhKehadiran: ev.butuhKehadiran,
    },
    hadir,
    aktif,
    kuota: ev.quotaPeserta,
    tamuHadir,
    newComerHadir: ncHadir,
    visitorHadir: tamuHadir - ncHadir,
    // Hadir dipisah: sudah daftar lebih dulu vs walk-in (datang tanpa daftar).
    rincian,
    limaBelasMenit: bucket.slice(-3).reduce((a, b) => a + b, 0),
    perLimaMenit: bucket,
    terbaru: last.map((p) => {
      const tamu = p.jemaat.isTamu || !!p.guestSource || !!p.invitedByJemaatId;
      return {
        id: p.jemaat.id,
        nama: p.jemaat.namaLengkap,
        fotoUrl: p.jemaat.fotoUrl,
        kategori: kategoriOf(p.jemaat, tamu),
        jam: p.attendedAt!.toISOString(),
        metode: p.checkinMethod,
        walkIn: isWalkIn(p),
      };
    }),
    serverTime: new Date(now).toISOString(),
  };
}

// ============================================================ Recap
export async function buildEventRecap(eventId: string) {
  const { ev, tz } = await loadEvent(eventId);
  const [grouped, tamuAktif, ncAktif, tamuHadir, ncHadir, links, reviews, rincian] = await Promise.all([
    prisma.eventParticipation.groupBy({ by: ['status'], where: { eventId }, _count: { _all: true } }),
    prisma.eventParticipation.count({
      where: { eventId, status: { not: 'BATAL' }, OR: [{ jemaat: { isTamu: true } }, { guestSource: { not: null } }, { invitedByJemaatId: { not: null } }] },
    }),
    prisma.eventParticipation.count({ where: { eventId, status: { not: 'BATAL' }, jemaat: { isTamu: true, tamuKategori: 'NEW_COMER' } } }),
    prisma.eventParticipation.count({
      where: { eventId, status: 'HADIR', OR: [{ jemaat: { isTamu: true } }, { guestSource: { not: null } }, { invitedByJemaatId: { not: null } }] },
    }),
    prisma.eventParticipation.count({ where: { eventId, status: 'HADIR', jemaat: { isTamu: true, tamuKategori: 'NEW_COMER' } } }),
    prisma.eventPelayanan.findMany({ where: { eventId }, select: { _count: { select: { petugas: true } } } }),
    eventReviews([eventId]),
    hadirRincian(eventId),
  ]);
  // Rekap pendaftar (rumus sama dengan detail event & export) + pengundang teratas & pelayanan.
  const [allRows, pelNames, invites] = await Promise.all([
    prisma.eventParticipation.findMany({
      where: { eventId },
      select: { status: true, cancelReason: true, checkinMethod: true, registeredAt: true, attendedAt: true },
    }),
    prisma.eventPelayanan.findMany({ where: { eventId }, select: { pelayanan: { select: { nama: true } } } }),
    prisma.eventParticipation.groupBy({
      by: ['invitedByJemaatId'],
      // Jiwa baru yang dibawa = tamu yang diajak; event yang mencatat kehadiran → yang hadir saja.
      where: {
        eventId,
        invitedByJemaatId: { not: null },
        jemaat: { isTamu: true },
        ...(ev.butuhKehadiran ? { status: 'HADIR' as const } : { status: { not: 'BATAL' as const } }),
      },
      _count: { _all: true },
      orderBy: { _count: { invitedByJemaatId: 'desc' } },
      take: 3,
    }),
  ]);
  const rekap = rekapPendaftar(allRows, ev.quotaPeserta);
  const inviterNames = invites.length
    ? await prisma.jemaat.findMany({ where: { id: { in: invites.map((i) => i.invitedByJemaatId!) } }, select: { id: true, namaLengkap: true, fotoUrl: true } })
    : [];
  // Foto dikirim sebagai data URI kecil (thumbnail 160 px) supaya bisa digambar di
  // canvas recap & tetap bisa diunduh (gambar dari /uploads langsung membuat canvas "tercemar").
  const pengundang = await Promise.all(
    invites.map(async (i) => {
      const j = inviterNames.find((x) => x.id === i.invitedByJemaatId);
      return { nama: j?.namaLengkap ?? '—', jumlah: i._count._all, foto: await thumbDataUri(j?.fotoUrl, 160) };
    }),
  );
  const n = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
  const hadir = n('HADIR');
  const aktif = hadir + n('DAFTAR') + n('MENUNGGU_VERIFIKASI') + n('BAYAR');
  const ratings = reviews.map((r) => r.rating);
  const avg = ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null;
  // Kutipan terbaik: rating tertinggi, komentar 20–180 karakter, terbaru.
  const quote = reviews
    .map(toItem)
    .filter((r) => r.komentar && r.komentar.trim().length >= 20 && r.komentar.trim().length <= 180)
    .sort((a, b) => b.rating - a.rating || b.createdAt.localeCompare(a.createdAt))[0];
  const tgl =
    eventDateLabel(ev.tanggalMulai, tz) +
    (ev.tanggalSelesai && ev.tanggalSelesai.getTime() !== ev.tanggalMulai.getTime() ? ` – ${eventDateLabel(ev.tanggalSelesai, tz)}` : '');
  const ad = ev.butuhKehadiran;
  // Pelayan dihitung hadir semua (2026-12): orang berbeda + yang belum check-in → total di lokasi.
  const srv = (await eventServants([eventId])).get(eventId);
  return {
    judul: ev.judul,
    tanggal: tgl,
    jam: jamWithZone(ev.jamMulai, ev.jamSelesai, tz, ev.cabang),
    lokasi: ev.lokasi && ev.lokasi.trim() !== '-' ? ev.lokasi : null,
    tempat: ev.cabang ? ev.cabang.nama : ev.sinode ? ev.sinode.nama : null,
    heroImageUrl: ev.heroImageUrl,
    butuhKehadiran: ad,
    angka: {
      utama: ad ? hadir : aktif,
      utamaLabel: ad ? 'orang hadir' : 'orang terdaftar',
      terdaftar: aktif,
      persenHadir: ad && aktif ? Math.round((hadir / aktif) * 100) : null,
      newComer: ad ? ncHadir : ncAktif,
      visitor: ad ? tamuHadir - ncHadir : tamuAktif - ncAktif,
      petugas: srv?.pelayan ?? links.reduce((a, l) => a + l._count.petugas, 0),
      // Hadir (check-in) + pelayan yang tidak check-in.
      totalDiLokasi: ad ? hadir + (srv?.tanpaCheckin ?? 0) : null,
      pelayanan: links.length,
      rating: avg,
      ulasan: ratings.length,
    },
    // Hanya event yang mencatat kehadiran: hadir terdaftar vs walk-in.
    rincian: ad ? rincian : null,
    kutipan: quote ? { teks: quote.komentar!.trim(), nama: quote.nama, rating: quote.rating } : null,
    // Info tambahan (2026-12) — semua yang ada di kartu detail event.
    ringkasan: ev.ringkasan?.trim() || null,
    target: ev.cabang ? `Cabang ${ev.cabang.nama}` : ev.sinode ? `Sinode ${ev.sinode.nama}` : 'Semua cabang',
    biaya: ev.tipeBayar === 'GRATIS' ? 'Gratis' : ev.tipeBayar === 'NOMINAL_BEBAS' ? 'Sukarela' : `Rp ${Number(ev.nominal ?? 0).toLocaleString('id-ID')}`,
    tags: ev.tags ?? [],
    eventAnak: ev.isKidsEvent,
    rekap,
    pelayananNama: pelNames.map((p) => p.pelayanan.nama),
    pengundang,
    adaGambar: !!ev.heroImageUrl,
  };
}
