import { MAPS_URL_ERROR, mapsUrlToFields, radiusPointError } from '../../lib/geo.js';
import { Router } from 'express';
import { prisma, type Prisma } from '@ecc/database';
import {
  createIbadahSchema,
  updateIbadahSchema,
  createKategoriIbadahSchema,
  updateKategoriIbadahSchema,
  cancelOccurrenceSchema,
  ibadahCheckinSchema,
  paginationQuerySchema,
} from '@ecc/shared-types';
import { z } from 'zod';
import { NotFound, BadRequest, Forbidden, Conflict } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { generateOccurrences } from '../../lib/ibadah-occurrences.js';
import { generateUniqueKode } from '../../lib/kode-reservasi.js';
import { awardKidsCheckinPoint } from './reservasi.js';
import { occupancyPct } from '../../lib/attendance-report.js';
import { occurrenceStart, reservasiClosesAt } from '../../lib/reservasi-window.js';
import { cabangKota, todayInTz, tzOr } from '../../lib/tz.js';
import { createNotificationBatch, resolveGuardianJemaatIds } from '../../lib/notification.js';
import { checkinRuleInfo, selfCheckinClosesAt, selfCheckinOpensAt } from '../../lib/self-checkin.js';
import { assertWalkInOpen, ibadahScanWindow, ibadahScanWindowCached } from '../../lib/scan-window.js';
import { inviterNames, scanWindowInfo } from '../../lib/scanner-info.js';
import { assertCanScanIbadah, scanAccess } from '../../lib/scan-access.js';
import { ageYears, KIDS_MAX_AGE } from '../../lib/reservasi-window.js';
import { kategoriKey } from '../../lib/tamu.js';
import { parseTugas, refreshTugasNames, tugasVisiblePelayanan, type TugasEntry } from '../../lib/pelayanan-tugas.js';

export const ibadahRouter = Router();

// ===== Kategori Ibadah =====
ibadahRouter.get('/kategori', async (req, res) => {
  const q = paginationQuerySchema.parse(req.query);
  const where = q.search
    ? { nama: { contains: q.search, mode: 'insensitive' as const } }
    : {};
  const [data, total] = await Promise.all([
    prisma.kategoriIbadah.findMany({
      where,
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      orderBy: { [q.sortBy ?? 'nama']: q.sortOrder },
    }),
    prisma.kategoriIbadah.count({ where }),
  ]);
  res.json({
    success: true,
    data,
    meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
  });
});

ibadahRouter.post('/kategori', async (req, res) => {
  const input = createKategoriIbadahSchema.parse(req.body);
  const created = await prisma.kategoriIbadah.create({ data: input });
  audit(req, { action: 'CREATE', resource: 'kategori_ibadah', resourceId: created.id, resourceLabel: created.nama, after: created });
  res.status(201).json({ success: true, data: created });
});

ibadahRouter.patch('/kategori/:id', async (req, res) => {
  const input = updateKategoriIbadahSchema.parse(req.body);
  const before = await prisma.kategoriIbadah.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Kategori tidak ditemukan');
  const updated = await prisma.kategoriIbadah.update({ where: { id: req.params.id }, data: input });
  audit(req, { action: 'UPDATE', resource: 'kategori_ibadah', resourceId: updated.id, resourceLabel: updated.nama, before, after: updated });
  res.json({ success: true, data: updated });
});

ibadahRouter.delete('/kategori/:id', async (req, res) => {
  const before = await prisma.kategoriIbadah.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Kategori tidak ditemukan');
  await prisma.kategoriIbadah.delete({ where: { id: req.params.id } });
  audit(req, { action: 'DELETE', resource: 'kategori_ibadah', resourceId: before.id, resourceLabel: before.nama, before });
  res.status(204).end();
});

// ===== Calendar — occurrences di rentang tanggal =====
ibadahRouter.get('/calendar', async (req, res) => {
  const fromStr = typeof req.query.from === 'string' ? req.query.from : undefined;
  const toStr = typeof req.query.to === 'string' ? req.query.to : undefined;
  if (!fromStr || !toStr) throw BadRequest('Query `from` dan `to` (YYYY-MM-DD) wajib');
  const from = new Date(fromStr);
  const to = new Date(toStr);
  if (isNaN(from.getTime()) || isNaN(to.getTime())) {
    throw BadRequest('Format tanggal harus YYYY-MM-DD');
  }
  // Limit range max 366 hari supaya tidak overload
  const DAY = 1000 * 60 * 60 * 24;
  if ((to.getTime() - from.getTime()) / DAY > 366) {
    throw BadRequest('Rentang max 366 hari');
  }
  // End-of-day untuk `to` supaya inclusive — pakai UTC supaya konsisten dengan
  // tanggalMulai (UTC midnight) & generator yang sekarang full-UTC.
  to.setUTCHours(23, 59, 59, 999);

  const cabangId = typeof req.query.cabangId === 'string' ? req.query.cabangId : undefined;
  const kategoriIbadahId = typeof req.query.kategoriIbadahId === 'string' ? req.query.kategoriIbadahId : undefined;

  const where: any = { isActive: true };
  if (cabangId) where.cabangId = cabangId;
  if (kategoriIbadahId) where.kategoriIbadahId = kategoriIbadahId;

  const ibadahs = await prisma.ibadah.findMany({
    where,
    include: {
      cabang: { select: { id: true, nama: true, timezone: true } },
      kategoriIbadah: { select: { id: true, nama: true } },
    },
  });

  // Ambil semua occurrence override (CANCELLED) di rentang ini → skip dari
  // calendar. Untuk performa cukup query satu shot dengan filter ibadahId IN.
  const ibadahIds = ibadahs.map((i) => i.id);
  const cancelledRows = ibadahIds.length
    ? await prisma.ibadahOccurrenceStatus.findMany({
        where: {
          ibadahId: { in: ibadahIds },
          tanggalIbadah: { gte: from, lte: to },
          status: 'CANCELLED',
        },
      })
    : [];
  const cancelledSet = new Set(
    cancelledRows.map((r) => `${r.ibadahId}:${r.tanggalIbadah.toISOString().slice(0, 10)}`),
  );

  // Generate occurrences per ibadah, flatten ke array tanggal+ibadah
  const events: {
    ibadahId: string;
    tanggal: string; // ISO YYYY-MM-DD
    nama: string;
    jamMulai: string;
    jamSelesai: string;
    cabang: { id: string; nama: string };
    kategoriIbadah: { id: string; nama: string };
    tipeJadwal: string;
    lokasi: string | null;
    isOnline: boolean;
    /** Urutan tampil (Portal → Ibadah, kecil = atas) dalam satu tanggal. */
    urutan: number;
    // URL streaming Zoom/YouTube — null kalau ibadah offline atau belum di-set.
    // Mobile gate "Akses Online" button dengan field ini.
    linkOnline: string | null;
    /** Okupansi seat pertemuan (sama dengan detail ?tanggal=); null bila seat belum diisi. */
    okupansi: {
      tanggal: string;
      seat: number;
      hadir: number;
      persen: number | null;
      /** 2026-11: reservasi aktif (belum hadir + hadir) & saat self check-in dibuka.
       *  App baru: sebelum checkinOpensAt tulis "N reservasi dari X kursi", sesudahnya "N hadir". */
      reservasi: number;
      checkinOpensAt: string;
    } | null;
    /** Batas reservasi pertemuan ini (= jam mulai, zona cabang) — countdown di app.
     *  Ibadah anak yang SUDAH dimulai → tidak dikirim: app ≤ 2.5.0 di daftar ibadah
     *  selalu menulis "…gunakan self check-in di app" (salah untuk ibadah anak, yang
     *  check-in di meja CKids). Tanpa field ini app tidak menampilkan pesan apa pun. */
    reservasiClosesAt?: string;
    checkinClosesAt: string;
    checkinRule: ReturnType<typeof checkinRuleInfo>;
    /** Ibadah anak (check-in di meja CKids, tanpa self check-in). */
    isKidsIbadah: boolean;
  }[] = [];

  // Hadir (JOIN) per pertemuan — hanya ibadah yang punya kapasitas seat.
  const seatIds = ibadahs.filter((i) => i.kapasitasSeat).map((i) => i.id);
  const hadirRows = seatIds.length
    ? await prisma.reservasi.groupBy({
        by: ['ibadahId', 'tanggalIbadah', 'status'],
        where: { ibadahId: { in: seatIds }, tanggalIbadah: { gte: from, lte: to }, status: { in: ['JOIN', 'RESERVE'] } },
        _count: { _all: true },
      })
    : [];
  const hadirMap = new Map<string, number>();
  const resvMap = new Map<string, number>(); // JOIN + RESERVE
  for (const r of hadirRows) {
    const k = `${r.ibadahId}:${r.tanggalIbadah.toISOString().slice(0, 10)}`;
    if (r.status === 'JOIN') hadirMap.set(k, (hadirMap.get(k) ?? 0) + r._count._all);
    resvMap.set(k, (resvMap.get(k) ?? 0) + r._count._all);
  }

  for (const i of ibadahs) {
    const dates = generateOccurrences(
      { tipeJadwal: i.tipeJadwal, tanggalMulai: i.tanggalMulai, hari: i.hari, mingguKe: i.mingguKe },
      from,
      to,
    );
    for (const d of dates) {
      const iso = d.toISOString().slice(0, 10);
      // Skip kalau occurrence ini ditiadakan
      if (cancelledSet.has(`${i.id}:${iso}`)) continue;
      events.push({
        ibadahId: i.id,
        tanggal: iso,
        nama: i.nama,
        jamMulai: i.jamMulai,
        jamSelesai: i.jamSelesai,
        cabang: i.cabang!,
        kategoriIbadah: i.kategoriIbadah!,
        tipeJadwal: i.tipeJadwal,
        lokasi: i.lokasi,
        isOnline: i.isOnline,
        urutan: i.urutan,
        linkOnline: i.linkOnline,
        ...(() => {
          const tz = tzOr(i.cabang?.timezone);
          const start = occurrenceStart(iso, i.jamMulai, tz);
          const closes = reservasiClosesAt(iso, i.jamMulai, tz, i);
          return i.isKidsIbadah && Date.now() >= start.getTime() ? {} : { reservasiClosesAt: closes.toISOString() };
        })(),
        // 2.5.1: kapan self check-in pertemuan ini ditutup (kartu Beranda diburamkan
        // sesudahnya) + angka aturan ibadah ini. App ≤ 2.5.0 memakai selesai + 30 menit.
        checkinClosesAt: selfCheckinClosesAt(d, i.jamMulai, i.jamSelesai, tzOr(i.cabang?.timezone), i).toISOString(),
        checkinRule: checkinRuleInfo(i),
        isKidsIbadah: i.isKidsIbadah,
        okupansi: i.kapasitasSeat
          ? (() => {
              const hadir = hadirMap.get(`${i.id}:${iso}`) ?? 0;
              return {
                tanggal: iso,
                seat: i.kapasitasSeat,
                hadir,
                persen: occupancyPct(hadir, i.kapasitasSeat),
                reservasi: resvMap.get(`${i.id}:${iso}`) ?? 0,
                checkinOpensAt: selfCheckinOpensAt(d, i.jamMulai, tzOr(i.cabang?.timezone), i).toISOString(),
              };
            })()
          : null,
      });
    }
  }

  // Sort: tanggal → urutan (diatur di Portal) → jam mulai
  events.sort((a, b) => {
    if (a.tanggal !== b.tanggal) return a.tanggal.localeCompare(b.tanggal);
    if (a.urutan !== b.urutan) return a.urutan - b.urutan;
    return a.jamMulai.localeCompare(b.jamMulai);
  });

  res.json({ success: true, data: events, meta: { from: fromStr, to: toStr, count: events.length } });
});

// ===== Ibadah =====
const UUID_RE_IBADAH = /^[0-9a-f-]{36}$/i;

ibadahRouter.get('/', async (req, res) => {
  const q = paginationQuerySchema.parse(req.query);
  // Filter opsional: ?cabangId= & ?kids=1 (dipakai meja CKids — hanya ibadah anak).
  const where: Prisma.IbadahWhereInput = {};
  if (q.search) where.nama = { contains: q.search, mode: 'insensitive' };
  if (typeof req.query.cabangId === 'string' && UUID_RE_IBADAH.test(req.query.cabangId)) where.cabangId = req.query.cabangId;
  if (req.query.kids === '1' || req.query.kids === 'true') where.isKidsIbadah = true;
  const [rows, total] = await Promise.all([
    prisma.ibadah.findMany({
      where,
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      orderBy: [{ kategoriIbadah: { nama: 'asc' } }, { [q.sortBy ?? 'nama']: q.sortOrder }],
      include: {
        // lat/lng cabang: fallback titik self check-in (ditampilkan di list portal).
        cabang: { select: { id: true, nama: true, latitude: true, longitude: true, timezone: true } },
        kategoriIbadah: { select: { id: true, nama: true } },
        // Nested count untuk hitung total petugas: sum dari semua ibadahPelayanan link
        ibadahPelayanan: { where: { pelayanan: { isActive: true } }, select: { _count: { select: { petugas: true } } } },
      },
    }),
    prisma.ibadah.count({ where }),
  ]);
  // Flatten: petugasCount = sum petugas dari semua linked pelayanan
  const data = rows.map((i) => {
    const { ibadahPelayanan, ...rest } = i;
    const petugasCount = ibadahPelayanan.reduce((sum, ip) => sum + ip._count.petugas, 0);
    const pelayananCount = ibadahPelayanan.length;
    return { ...rest, petugasCount, pelayananCount };
  });
  res.json({
    success: true,
    data,
    meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
  });
});

ibadahRouter.get('/:id', async (req, res) => {
  const item = await prisma.ibadah.findUnique({
    where: { id: req.params.id },
    include: {
      cabang: true,
      kategoriIbadah: true,
      // Include link-pelayanan + petugas. Petugas di-resolve di bawah supaya
      // bisa support per-occurrence override via ?tanggal=.
      // Pelayanan nonaktif tidak tampil di tim pelayanan / penugasan.
      ibadahPelayanan: {
        where: { pelayanan: { isActive: true } },
        include: {
          pelayanan: { select: { id: true, nama: true, ikon: true, warna: true } },
          petugas: {
            include: {
              jemaat: {
                select: {
                  id: true,
                  namaLengkap: true,
                  fotoUrl: true,
                  isActive: true,
                },
              },
              pelayananRole: { select: { id: true, nama: true, level: true } },
            },
          },
        },
      },
    },
  });
  if (!item) throw NotFound('Ibadah tidak ditemukan');

  // Resolve petugas dengan snapshot semantics:
  //   1. Kalau caller kirim ?tanggal=YYYY-MM-DD, pakai override untuk
  //      tanggal itu (tanggalIbadah=tanggalRequest). Kalau tidak ada
  //      override → fallback ke default petugas (tanggalIbadah=null).
  //   2. Kalau tidak ada ?tanggal=, default ke petugas master (NULL).
  // Per ibadah_pelayanan link: kalau ada override untuk tanggal itu →
  // override REPLACE default (bukan merge).
  const tanggalRaw =
    typeof req.query.tanggal === 'string' ? req.query.tanggal : undefined;
  const tanggalDate = tanggalRaw ? parseTanggal(tanggalRaw) : null;

  type PetugasOut = {
    id: string;
    pelayananNama: string;
    pelayananIkon: string | null;
    pelayananWarna: string | null;
    role: string;
    jemaat: { id: string; namaLengkap: string; fotoUrl: string | null };
    /** 2.5.0 — hanya untuk petugas pelayanan itu & koordinatornya. */
    tugas?: TugasEntry[];
    isMe?: boolean;
  };
  const petugas: PetugasOut[] = [];
  const resolved: { link: (typeof item.ibadahPelayanan)[number]; rows: (typeof item.ibadahPelayanan)[number]['petugas'] }[] = [];
  for (const link of item.ibadahPelayanan) {
    let rows = link.petugas.filter((p) => p.jemaat.isActive);
    if (tanggalDate) {
      // Pisahkan override (tanggalIbadah cocok) vs default (NULL)
      const tanggalKey = tanggalDate.toISOString().slice(0, 10);
      const overrides = rows.filter(
        (p) =>
          p.tanggalIbadah &&
          p.tanggalIbadah.toISOString().slice(0, 10) === tanggalKey,
      );
      if (overrides.length > 0) {
        rows = overrides; // override REPLACE default
      } else {
        rows = rows.filter((p) => p.tanggalIbadah === null);
      }
    } else {
      rows = rows.filter((p) => p.tanggalIbadah === null);
    }
    resolved.push({ link, rows });
  }
  const viewer = req.user?.jemaatId ?? null;
  const tugasFor = await tugasVisiblePelayanan(
    viewer,
    resolved.map((r) => ({ pelayananId: r.link.pelayanan.id, jemaatIds: r.rows.map((p) => p.jemaatId) })),
    item.cabangId,
  );
  for (const { link, rows } of resolved) {
    const showTugas = tugasFor.has(link.pelayanan.id);
    for (const p of rows) {
      petugas.push({
        id: p.id,
        pelayananNama: link.pelayanan.nama,
        pelayananIkon: link.pelayanan.ikon,
        pelayananWarna: link.pelayanan.warna,
        role: p.pelayananRole.nama,
        jemaat: {
          id: p.jemaat.id,
          namaLengkap: p.jemaat.namaLengkap,
          fotoUrl: p.jemaat.fotoUrl,
        },
        ...(showTugas ? { tugas: parseTugas(p.tugas) } : {}),
        ...(viewer && p.jemaatId === viewer ? { isMe: true } : {}),
      });
    }
  }
  await refreshTugasNames(petugas.flatMap((p) => (p.tugas ? [p.tugas] : [])));

  // Sort: by pelayanan nama (alphabetical) lalu role level DESC (Leader dulu),
  // lalu nama jemaat. Lebih natural untuk display.
  // 2026-11: pelayanan tempat VIEWER bertugas tampil paling atas & dirinya
  // paling depan — app (termasuk 2.5.0) meringkas tim besar ("Lihat semua"),
  // dulu petugas tidak menemukan dirinya & tugasnya.
  const myPel = new Set(petugas.filter((p) => p.isMe).map((p) => p.pelayananNama));
  petugas.sort((a, b) => {
    const ma = myPel.has(a.pelayananNama) ? 0 : 1;
    const mb = myPel.has(b.pelayananNama) ? 0 : 1;
    if (ma !== mb) return ma - mb;
    if (a.pelayananNama !== b.pelayananNama)
      return a.pelayananNama.localeCompare(b.pelayananNama);
    if (!!a.isMe !== !!b.isMe) return a.isMe ? -1 : 1;
    if (a.role !== b.role) return a.role.localeCompare(b.role);
    return a.jemaat.namaLengkap.localeCompare(b.jemaat.namaLengkap);
  });

  // Strip ibadahPelayanan dari output (avoid duplicate data — petugas
  // sudah di-flatten + kita tidak mau expose internal junction structure).
  const { ibadahPelayanan: _strip, ...rest } = item;

  // Okupansi seat pertemuan ?tanggal= (pendataan saja — check-in tidak dibatasi).
  let okupansi: {
    tanggal: string;
    seat: number | null;
    hadir: number;
    persen: number | null;
    reservasi: number;
    checkinOpensAt: string;
  } | null = null;
  if (tanggalDate) {
    const [hadir, reservasi] = await Promise.all([
      prisma.reservasi.count({ where: { ibadahId: item.id, tanggalIbadah: tanggalDate, status: 'JOIN' } }),
      prisma.reservasi.count({ where: { ibadahId: item.id, tanggalIbadah: tanggalDate, status: { in: ['JOIN', 'RESERVE'] } } }),
    ]);
    okupansi = {
      tanggal: tanggalDate.toISOString().slice(0, 10),
      seat: item.kapasitasSeat,
      hadir,
      persen: occupancyPct(hadir, item.kapasitasSeat),
      reservasi,
      checkinOpensAt: selfCheckinOpensAt(tanggalDate, item.jamMulai, tzOr(item.cabang?.timezone), item).toISOString(),
    };
  }
  // Batas reservasi pertemuan ?tanggal= (= jam mulai, atau registrasiTutupMenit; zona cabang).
  const resvClosesAt = tanggalDate
    ? reservasiClosesAt(tanggalDate.toISOString().slice(0, 10), item.jamMulai, tzOr(item.cabang?.timezone), item).toISOString()
    : null;
  const checkinClosesAt = tanggalDate
    ? selfCheckinClosesAt(tanggalDate, item.jamMulai, item.jamSelesai, tzOr(item.cabang?.timezone), item).toISOString()
    : null;
  res.json({
    success: true,
    data: { ...rest, petugas, okupansi, reservasiClosesAt: resvClosesAt, checkinClosesAt, checkinRule: checkinRuleInfo(item) },
  });
});

/**
 * Atur urutan tampil ibadah satu cabang (Portal → Ibadah). Urutan ini dipakai
 * app untuk mengurutkan ibadah pada tanggal yang sama.
 *   POST /admin/ibadah/reorder { cabangId, ids: string[] }  (ids = urutan baru, atas → bawah)
 */
ibadahRouter.post('/reorder', async (req, res) => {
  const { cabangId, ids } = z
    .object({ cabangId: z.string().uuid(), ids: z.array(z.string().uuid()).min(1).max(500) })
    .parse(req.body ?? {});
  const owned = await prisma.ibadah.findMany({ where: { cabangId, id: { in: ids } }, select: { id: true, nama: true } });
  if (owned.length !== new Set(ids).size) throw BadRequest('Daftar ibadah tidak sesuai dengan cabang.');
  await prisma.$transaction(ids.map((id, idx) => prisma.ibadah.update({ where: { id }, data: { urutan: idx + 1 } })));
  const cabang = await prisma.cabangGereja.findUnique({ where: { id: cabangId }, select: { nama: true } });
  audit(req, {
    action: 'UPDATE',
    resource: 'ibadah',
    resourceLabel: `Urutan ibadah ${cabang?.nama ?? ''} diubah`.trim(),
    metadata: { kind: 'ibadah-reorder', urutan: ids.map((id) => owned.find((o) => o.id === id)?.nama ?? id) },
  });
  res.json({ success: true });
});

ibadahRouter.post('/', async (req, res) => {
  const input = createIbadahSchema.parse(req.body);
  const loc = await mapsUrlToFields(input.mapsUrl);
  if (loc === null) throw BadRequest(MAPS_URL_ERROR);
  const data = {
    ...input,
    ...(loc ?? {}),
    tanggalMulai: new Date(input.tanggalMulai),
    // minggu ke-N hanya berarti untuk jadwal Bulanan
    mingguKe: input.tipeJadwal === 'MONTHLY' ? (input.mingguKe ?? null) : null,
  };
  const pointErr = await radiusPointError({
    radiusM: input.selfCheckinRadiusM,
    latitude: loc?.latitude,
    longitude: loc?.longitude,
    cabangId: input.cabangId,
  });
  if (pointErr) throw BadRequest(pointErr);
  // Ibadah baru → paling bawah di urutan cabangnya.
  const last = await prisma.ibadah.aggregate({ where: { cabangId: input.cabangId }, _max: { urutan: true } });
  (data as Record<string, unknown>).urutan = (last._max.urutan ?? 0) + 1;
  const created = await prisma.ibadah.create({ data });
  audit(req, { action: 'CREATE', resource: 'ibadah', resourceId: created.id, resourceLabel: created.nama, after: created });
  res.status(201).json({ success: true, data: created });
});

ibadahRouter.patch('/:id', async (req, res) => {
  const input = updateIbadahSchema.parse(req.body);
  const loc = await mapsUrlToFields(input.mapsUrl);
  if (loc === null) throw BadRequest(MAPS_URL_ERROR);
  const data = {
    ...input,
    ...(loc ?? {}),
    tanggalMulai: input.tanggalMulai ? new Date(input.tanggalMulai) : undefined,
  };
  const before = await prisma.ibadah.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Ibadah tidak ditemukan');
  // Validasi lokasi/jadwal hanya bila field terkait ikut diubah — ubah sebagian
  // (mis. centang Rating dari daftar) tidak boleh gagal karena data lama.
  const touchesLoc = input.selfCheckinRadiusM !== undefined || input.mapsUrl !== undefined || input.cabangId !== undefined;
  const touchesJadwal = input.tipeJadwal !== undefined || input.hari !== undefined || input.mingguKe !== undefined;
  const pointErr = touchesLoc
    ? await radiusPointError({
        radiusM: input.selfCheckinRadiusM !== undefined ? input.selfCheckinRadiusM : before.selfCheckinRadiusM,
        latitude: loc ? loc.latitude : before.latitude,
        longitude: loc ? loc.longitude : before.longitude,
        cabangId: input.cabangId ?? before.cabangId,
      })
    : null;
  if (pointErr) throw BadRequest(pointErr);
  // Validasi jadwal hasil gabungan (nilai baru + nilai lama).
  const tipe = input.tipeJadwal ?? before.tipeJadwal;
  const hari = input.hari !== undefined ? input.hari : before.hari;
  const mingguKe = tipe === 'MONTHLY' ? (input.mingguKe !== undefined ? input.mingguKe : before.mingguKe) : null;
  if (touchesJadwal && tipe !== 'ONCE' && !hari) throw BadRequest('Pilih hari ibadah.');
  if (tipe === 'MONTHLY' && input.tipeJadwal === 'MONTHLY' && before.tipeJadwal !== 'MONTHLY' && mingguKe == null) {
    throw BadRequest('Pilih minggu ke-berapa (pertama–keempat) untuk jadwal Bulanan.');
  }
  const updated = await prisma.ibadah.update({ where: { id: req.params.id }, data: { ...data, mingguKe } });
  audit(req, { action: 'UPDATE', resource: 'ibadah', resourceId: updated.id, resourceLabel: updated.nama, before, after: updated });
  res.json({ success: true, data: updated });
});

ibadahRouter.delete('/:id', async (req, res) => {
  const before = await prisma.ibadah.findUnique({ where: { id: req.params.id } });
  if (!before) throw NotFound('Ibadah tidak ditemukan');
  await prisma.ibadah.delete({ where: { id: req.params.id } });
  audit(req, { action: 'DELETE', resource: 'ibadah', resourceId: before.id, resourceLabel: before.nama, before });
  res.status(204).end();
});

// ============================================================
// Occurrence cancel / restore
// ============================================================
// Skenario: ibadah recurring (mis. Minggu Pagi) tetap diaktifkan, tapi satu
// tanggal tertentu ingin di-skip (mis. minggu yang bertepatan dengan Natal).
//
// Endpoint:
//   GET    /admin/ibadah/:id/occurrence/cancelled
//   POST   /admin/ibadah/:id/occurrence/:tanggal/cancel   (idempotent)
//   DELETE /admin/ibadah/:id/occurrence/:tanggal/cancel   (restore)
//
// Side effect saat cancel: semua reservasi dengan status RESERVE/JOIN pada
// (ibadahId, tanggal) di-set ke CANCEL dengan catatan alasan.
// ============================================================

function parseTanggal(input: string): Date {
  // Strict YYYY-MM-DD — return UTC midnight supaya konsisten dengan
  // @db.Date Prisma & generator occurrence.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    throw BadRequest('Format tanggal harus YYYY-MM-DD');
  }
  const d = new Date(input);
  if (isNaN(d.getTime())) throw BadRequest('Tanggal tidak valid');
  return d;
}

/**
 * "Today" sebagai calendar-date di TZ server (proses Node), di-construct
 * sebagai UTC midnight. Server ECC jalan di WIB → ini adalah hari ini-nya
 * jemaat. Tanpa konversi via Date.UTC, `setHours(0,0,0,0)` pada Date baru
 * akan return LOCAL midnight (UTC 17:00 hari sebelumnya di WIB), yang tidak
 * cocok dgn `tanggalIbadah` di DB (UTC midnight). Lihat ibadah-occurrences.ts.
 */
function todayAsUtcMidnight(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

ibadahRouter.get('/:id/occurrence/cancelled', async (req, res) => {
  const ibadah = await prisma.ibadah.findUnique({ where: { id: req.params.id } });
  if (!ibadah) throw NotFound('Ibadah tidak ditemukan');
  const data = await prisma.ibadahOccurrenceStatus.findMany({
    where: { ibadahId: req.params.id, status: 'CANCELLED' },
    orderBy: { tanggalIbadah: 'asc' },
  });
  res.json({ success: true, data });
});

ibadahRouter.post('/:id/occurrence/:tanggal/cancel', async (req, res) => {
  const ibadah = await prisma.ibadah.findUnique({ where: { id: req.params.id } });
  if (!ibadah) throw NotFound('Ibadah tidak ditemukan');
  const tanggalDate = parseTanggal(req.params.tanggal);
  const input = cancelOccurrenceSchema.parse(req.body ?? {});

  // Validasi: pastikan tanggal benar-benar adalah occurrence dari ibadah ini
  // (mencegah cancel tanggal sembarangan yang bahkan tidak terjadwal).
  const occurrences = generateOccurrences(
    { tipeJadwal: ibadah.tipeJadwal, tanggalMulai: ibadah.tanggalMulai, hari: ibadah.hari, mingguKe: ibadah.mingguKe },
    tanggalDate,
    tanggalDate,
  );
  if (occurrences.length === 0) {
    throw BadRequest(
      `Tanggal ${req.params.tanggal} bukan jadwal ibadah "${ibadah.nama}".`,
    );
  }

  const reasonNote = input.catatan ?? 'Ibadah ditiadakan oleh admin';
  const userId = (req as any).user?.id as string | undefined;

  // Transaction: upsert occurrence status + auto-cancel reservasi aktif
  let affectedRows: { id: string; jemaatId: string; invitedByJemaatId: string | null; jemaat: { onboardedAt: Date | null } }[] = [];
  const { occurrence, cancelledReservations } = await prisma.$transaction(async (tx) => {
    const occurrence = await tx.ibadahOccurrenceStatus.upsert({
      where: {
        ibadahId_tanggalIbadah: { ibadahId: ibadah.id, tanggalIbadah: tanggalDate },
      },
      create: {
        ibadahId: ibadah.id,
        tanggalIbadah: tanggalDate,
        status: 'CANCELLED',
        catatan: input.catatan,
        createdBy: userId,
      },
      update: {
        status: 'CANCELLED',
        catatan: input.catatan,
      },
    });

    // Auto-cancel reservasi yang masih RESERVE / JOIN pada tanggal ini.
    // Catatan tetap mencantumkan alasan supaya jemaat tahu kalau dikomunikasikan.
    const affected = await tx.reservasi.findMany({
      where: { ibadahId: ibadah.id, tanggalIbadah: tanggalDate, status: { in: ['RESERVE', 'JOIN'] } },
      select: { id: true, jemaatId: true, invitedByJemaatId: true, jemaat: { select: { onboardedAt: true } } },
    });
    affectedRows = affected;
    const updated = await tx.reservasi.updateMany({
      where: {
        id: { in: affected.map((r) => r.id) },
      },
      data: {
        status: 'CANCEL',
        cancelledAt: new Date(),
        cancelReason: 'TIADA', // ibadah ditiadakan admin → Dibatalkan Admin (2026-12)
        catatan: `[Ibadah ditiadakan] ${reasonNote}`,
      },
    });

    return { occurrence, cancelledReservations: updated.count };
  });

  audit(req, {
    action: 'CREATE',
    resource: 'ibadah_occurrence_status',
    resourceId: occurrence.id,
    resourceLabel: `${ibadah.nama} @ ${req.params.tanggal} — CANCELLED (${cancelledReservations} reservasi dibatalkan)`,
    after: occurrence,
  });

  // Beri tahu (lonceng + push, 2.5.2): pemilik reservasi, pengajak tamu, dan orang tua / wali
  // untuk anak / anggota tanpa akun. Satu notifikasi per orang walau mereservasi beberapa anggota.
  void (async () => {
    const to = new Set<string>();
    for (const r of affectedRows) {
      to.add(r.jemaatId);
      if (r.invitedByJemaatId) to.add(r.invitedByJemaatId);
      if (!r.jemaat.onboardedAt) for (const g of await resolveGuardianJemaatIds(r.jemaatId)) to.add(g);
    }
    if (!to.size) return;
    const tgl = tanggalDate.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    await createNotificationBatch([...to], {
      type: 'IBADAH_CANCELLED',
      title: `Ibadah ditiadakan: ${ibadah.nama}`,
      body: `${ibadah.nama} ${tgl} ditiadakan${input.catatan ? ` — ${input.catatan}` : ''}. Reservasi Anda untuk tanggal ini otomatis dibatalkan.`,
      actionUrl: '/my-reservasi',
      metadata: { ibadahId: ibadah.id, tanggal: req.params.tanggal },
    });
  })().catch(() => {});
  res.json({
    success: true,
    data: occurrence,
    meta: { cancelledReservations },
  });
});

ibadahRouter.delete('/:id/occurrence/:tanggal/cancel', async (req, res) => {
  const ibadah = await prisma.ibadah.findUnique({ where: { id: req.params.id } });
  if (!ibadah) throw NotFound('Ibadah tidak ditemukan');
  const tanggalDate = parseTanggal(req.params.tanggal);

  const existing = await prisma.ibadahOccurrenceStatus.findUnique({
    where: {
      ibadahId_tanggalIbadah: { ibadahId: ibadah.id, tanggalIbadah: tanggalDate },
    },
  });
  if (!existing) throw NotFound('Occurrence tersebut tidak ditandai dibatalkan');

  await prisma.ibadahOccurrenceStatus.delete({ where: { id: existing.id } });
  audit(req, {
    action: 'DELETE',
    resource: 'ibadah_occurrence_status',
    resourceId: existing.id,
    resourceLabel: `${ibadah.nama} @ ${req.params.tanggal} — restore`,
    before: existing,
  });
  // NOTE: Reservasi yang sudah di-cancel TIDAK auto-restore. Admin harus
  // menambahkan reservasi baru kalau perlu.
  res.status(204).end();
});

// ============================================================
// Check-in kehadiran ibadah via scan QR kode jemaat.
// ============================================================
// Berbeda dengan flow lama (kode reservasi per row), flow ini menggunakan
// `kode` STATIS milik jemaat — sama dengan event check-in. Jemaat cukup
// menunjukkan kartu QR mereka di setiap kehadiran.
//
// Workflow:
//   1. Authorization: user (fulltimer) harus terdaftar di IbadahPelayananPetugas
//      tied ke ibadah ini dengan canScanAttendance=true (permissive: tidak
//      peduli tanggalIbadah row petugas).
//   2. Tanggal default = hari ini, atau override via body.tanggalIbadah.
//      Validate tanggal harus jadwal valid occurrence ibadah ini (skip kalau
//      occurrence sudah CANCELLED).
//   3. Lookup jemaat by kode → cari Reservasi(ibadah, jemaat, tanggal).
//   4. Kalau ada reservasi: update status ke JOIN, joinedAt=now.
//      Kalau tidak ada: auto-create reservasi dengan status JOIN (walk-in
//      attendance). Tetap audit-friendly karena ada row di tabel reservasi.
//   5. Idempotent: kalau sudah JOIN, return alreadyCheckedIn=true.
// ============================================================

ibadahRouter.post('/:id/checkin', async (req, res) => {
  const ibadah = await prisma.ibadah.findUnique({ where: { id: req.params.id } });
  if (!ibadah) throw NotFound('Ibadah tidak ditemukan');

  // Authorization
  if (!req.user) throw Forbidden('User tidak terautentikasi');
  const callerUser = await prisma.user.findUnique({
    where: { id: req.user.sub },
    select: { jemaatId: true, jemaat: { select: { namaLengkap: true } } },
  });
  if (!callerUser) throw Forbidden('User tidak terkait jemaat');
  const isAuthorized = await prisma.ibadahPelayananPetugas.findFirst({
    where: {
      jemaatId: callerUser.jemaatId,
      canScanAttendance: true,
      ibadahPelayanan: { ibadahId: ibadah.id },
    },
    select: { id: true },
  });
  if (!isAuthorized) {
    throw Forbidden(
      `${callerUser.jemaat.namaLengkap} tidak berwenang scan check-in ibadah "${ibadah.nama}". ` +
        'Hubungi admin untuk minta akses sebagai authorized scanner.',
    );
  }

  const input = ibadahCheckinSchema.parse(req.body);

  // Resolve tanggal — default hari ini (UTC midnight, biar match @db.Date)
  // Tanggal = tanggal SERVER di zona cabang (2026-11). Petugas tidak bisa
  // memilih tanggal lain; admin Kehadiran/Fulltimer boleh (koreksi).
  const isAdmin = (await scanAccess(req)).admin;
  const win = await ibadahScanWindow(ibadah.id);
  let tanggalDate: Date;
  if (input.tanggalIbadah && isAdmin) {
    tanggalDate = parseTanggal(input.tanggalIbadah);
  } else {
    tanggalDate = win?.tanggal ?? todayAsUtcMidnight();
    // Petugas: dibuka 30 menit sebelum ibadah s.d. akhir hari ibadah
    // (lewat 30 menit setelah mulai = terlambat, tetap dicatat sebagai walk-in).
    assertWalkInOpen(win, isAdmin);
  }
  const tanggalIso = tanggalDate.toISOString().slice(0, 10);

  // Validate tanggal harus occurrence valid (sesuai jadwal recurring/ONCE)
  const occurrences = generateOccurrences(
    { tipeJadwal: ibadah.tipeJadwal, tanggalMulai: ibadah.tanggalMulai, hari: ibadah.hari, mingguKe: ibadah.mingguKe },
    tanggalDate,
    tanggalDate,
  );
  if (occurrences.length === 0) {
    throw BadRequest(
      `Tanggal ${tanggalIso} bukan jadwal ibadah "${ibadah.nama}".`,
    );
  }

  // Cek apakah occurrence sudah ditiadakan
  const cancelled = await prisma.ibadahOccurrenceStatus.findUnique({
    where: {
      ibadahId_tanggalIbadah: { ibadahId: ibadah.id, tanggalIbadah: tanggalDate },
    },
  });
  if (cancelled && !input.force) {
    throw Conflict(
      `Ibadah "${ibadah.nama}" pada ${tanggalIso} sudah ditiadakan. ` +
        'Kirim ulang dengan force=true untuk tetap check-in.',
    );
  }

  // Lookup jemaat by kode
  const jemaatRow = await prisma.jemaat.findUnique({
    where: { kode: input.kode },
    select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true, isActive: true, tanggalLahir: true },
  });
  if (!jemaatRow) {
    throw NotFound(`Kode jemaat "${input.kode}" tidak ditemukan.`);
  }
  const { tanggalLahir, ...jemaat } = jemaatRow;
  if (!jemaat.isActive) {
    throw BadRequest(`Jemaat "${jemaat.namaLengkap}" sudah nonaktif — tidak bisa check-in.`);
  }
  // Ibadah anak: tolak bila usia (tanggal lahir terisi) di atas batas.
  if (ibadah.isKidsIbadah) {
    const age = ageYears(tanggalLahir, new Date(), win?.tz);
    if (age !== null && age > KIDS_MAX_AGE) {
      throw BadRequest(`${jemaat.namaLengkap} berusia ${age} tahun — ibadah anak hanya untuk usia ${KIDS_MAX_AGE} tahun ke bawah.`);
    }
  }

  // Cari reservasi existing
  const existing = await prisma.reservasi.findUnique({
    where: {
      jemaatId_ibadahId_tanggalIbadah: {
        jemaatId: jemaat.id,
        ibadahId: ibadah.id,
        tanggalIbadah: tanggalDate,
      },
    },
  });

  // Idempotent: sudah JOIN → return data tanpa update
  if (existing && existing.status === 'JOIN') {
    // Ibadah anak (self check-in lalu discan petugas) → point sesuai konfigurasi.
    const autoPoint = ibadah.isKidsIbadah ? await awardKidsCheckinPoint(existing.id, callerUser.jemaatId, 'SCAN').catch(() => null) : null;
    return res.json({
      success: true,
      data: { ...existing, jemaat, autoPoint },
      meta: { alreadyCheckedIn: true, walkIn: false },
    });
  }

  const now = new Date();
  let updated;
  if (existing) {
    // Update status existing (mungkin RESERVE atau CANCEL → JOIN)
    updated = await prisma.reservasi.update({
      where: { id: existing.id },
      data: {
        status: 'JOIN',
        joinedAt: now,
        cancelledAt: existing.status === 'CANCEL' ? null : existing.cancelledAt,
        checkedInBy: req.user.sub,
        checkinMethod: 'SCAN',
      },
      include: { jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true } } },
    });
  } else {
    // Walk-in: auto-create reservasi dengan status JOIN
    const kodeReservasi = await generateUniqueKode(
      async (k) => !!(await prisma.reservasi.findUnique({ where: { kode: k } })),
    );
    updated = await prisma.reservasi.create({
      data: {
        jemaatId: jemaat.id,
        ibadahId: ibadah.id,
        tanggalIbadah: tanggalDate,
        kode: kodeReservasi,
        status: 'JOIN',
        joinedAt: now,
        checkedInBy: req.user.sub,
        checkinMethod: 'SCAN',
      },
      include: { jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true } } },
    });
  }

  audit(req, {
    action: 'UPDATE',
    resource: 'reservasi',
    resourceId: updated.id,
    resourceLabel: `checkin ${jemaat.namaLengkap} @ ${ibadah.nama} (${tanggalIso})`,
    before: existing ?? null,
    after: updated,
    metadata: {
      kind: 'ibadah-checkin',
      kode: input.kode,
      walkIn: !existing,
      force: input.force,
    },
  });

  const autoPoint = ibadah.isKidsIbadah ? await awardKidsCheckinPoint(updated.id, callerUser.jemaatId, 'SCAN').catch(() => null) : null;
  res.json({
    success: true,
    data: { ...updated, autoPoint },
    meta: { alreadyCheckedIn: false, walkIn: !existing },
  });
});

// ============================================================
// Stats kehadiran ibadah per tanggal occurrence.
// ============================================================
// Polling-friendly untuk scanner mode mobile.
//   GET /admin/ibadah/:id/checkin/stats?tanggalIbadah=2026-05-19
//     → { reserved, joined, cancelled, walkIn, total, lastUpdated }
// ============================================================
ibadahRouter.get('/:id/checkin/stats', async (req, res) => {
  const ibadah = await prisma.ibadah.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      nama: true,
      jamMulai: true,
      jamSelesai: true,
      lokasi: true,
      isKidsIbadah: true,
      requiresCheckout: true,
      cabang: { select: { nama: true, kota: true, timezone: true } },
    },
  });
  if (!ibadah) throw NotFound('Ibadah tidak ditemukan');
  // 2026-11: hanya petugas scan ibadah ini / admin kehadiran (dulu semua user login).
  await assertCanScanIbadah(req, ibadah.id, ibadah.nama);

  // Tanggal default = hari ini menurut ZONA CABANG (sama dengan tanggal yang
  // dipakai server saat mencatat scan), bukan tanggal UTC / tanggal HP.
  const tanggalStr = typeof req.query.tanggalIbadah === 'string' ? req.query.tanggalIbadah : undefined;
  const tanggalDate = tanggalStr ? parseTanggal(tanggalStr) : todayInTz(tzOr(ibadah.cabang?.timezone));
  const tanggalIso = tanggalDate.toISOString().slice(0, 10);
  const where = { ibadahId: ibadah.id, tanggalIbadah: tanggalDate };
  const me = req.user?.sub ?? null;

  const [grouped, byMethod, byMe, checkedOut, pickedUp, win, tamuHadir, newComerHadir] = await Promise.all([
    prisma.reservasi.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.reservasi.groupBy({ by: ['checkinMethod'], where: { ...where, status: 'JOIN' }, _count: { _all: true } }),
    me ? prisma.reservasi.count({ where: { ...where, status: 'JOIN', checkedInBy: me } }) : Promise.resolve(0),
    ibadah.requiresCheckout ? prisma.reservasi.count({ where: { ...where, status: 'JOIN', checkedOutAt: { not: null } } }) : Promise.resolve(0),
    ibadah.isKidsIbadah ? prisma.reservasi.count({ where: { ...where, status: 'JOIN', pickedUpAt: { not: null } } }) : Promise.resolve(0),
    ibadahScanWindowCached(ibadah.id),
    // Tamu hadir per kategori (2026-12) — untuk usher. Tanpa kategori = Visitor.
    prisma.reservasi.count({ where: { ...where, status: 'JOIN', jemaat: { isTamu: true } } }),
    prisma.reservasi.count({ where: { ...where, status: 'JOIN', jemaat: { isTamu: true, tamuKategori: 'NEW_COMER' } } }),
  ]);
  const byStatus = { RESERVE: 0, JOIN: 0, CANCEL: 0 };
  for (const g of grouped) byStatus[g.status] = g._count._all;
  const m = (k: string) => byMethod.find((g) => g.checkinMethod === k)?._count._all ?? 0;

  res.json({
    success: true,
    data: {
      ibadahId: ibadah.id,
      tanggalIbadah: tanggalIso,
      reserved: byStatus.RESERVE,
      joined: byStatus.JOIN,
      cancelled: byStatus.CANCEL,
      // App scanner membaca `hadir` (sama dengan stats event) — dulu tidak
      // dikirim sehingga header scanner hanya menampilkan "/33".
      hadir: byStatus.JOIN,
      total: byStatus.RESERVE + byStatus.JOIN,
      // Info petugas (2026-11, app setelah 2.5.0).
      belumHadir: byStatus.RESERVE,
      walkIn: m('WALK_IN'),
      // Sudah reservasi, discan lewat 30 menit setelah mulai (2026-11).
      late: m('LATE'),
      self: m('SELF'),
      byMe,
      checkedOut,
      pickedUp,
      tamuHadir: { visitor: tamuHadir - newComerHadir, newComer: newComerHadir },
      ibadah: {
        nama: ibadah.nama,
        jamMulai: ibadah.jamMulai,
        jamSelesai: ibadah.jamSelesai,
        lokasi: ibadah.lokasi,
        isKidsIbadah: ibadah.isKidsIbadah,
        requiresCheckout: ibadah.requiresCheckout,
        cabangNama: ibadah.cabang?.nama ?? null,
        cabangKota: cabangKota(ibadah.cabang),
        timezone: ibadah.cabang?.timezone ?? null,
      },
      scanWindow: scanWindowInfo(win, ibadah.cabang, tanggalIso),
      lastUpdated: new Date().toISOString(),
    },
  });
});

// ============================================================
// Daftar jemaat untuk halaman scanner app.
//   GET /admin/ibadah/:id/checkin/list?tanggalIbadah=2026-11-22&q=nama&status=hadir|belum
//     hadir (default) → sudah check-in, terbaru di atas
//     belum           → reservasi yang belum check-in (urut nama)
// Hanya petugas scan ibadah ini / admin kehadiran (sama dengan hak scan).
// ============================================================
ibadahRouter.get('/:id/checkin/list', async (req, res) => {
  const ibadah = await prisma.ibadah.findUnique({
    where: { id: req.params.id },
    select: { id: true, nama: true, isKidsIbadah: true, cabang: { select: { timezone: true } } },
  });
  if (!ibadah) throw NotFound('Ibadah tidak ditemukan');
  await assertCanScanIbadah(req, ibadah.id, ibadah.nama);

  const tanggalStr = typeof req.query.tanggalIbadah === 'string' ? req.query.tanggalIbadah : undefined;
  // Default = hari ini zona cabang (sama dengan tanggal scan di server).
  const tanggalDate = tanggalStr ? parseTanggal(tanggalStr) : todayInTz(tzOr(ibadah.cabang?.timezone));
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const belum = req.query.status === 'belum';

  const rows = await prisma.reservasi.findMany({
    where: {
      ibadahId: ibadah.id,
      tanggalIbadah: tanggalDate,
      status: belum ? 'RESERVE' : 'JOIN',
      ...(q
        ? { jemaat: { OR: [{ namaLengkap: { contains: q, mode: 'insensitive' } }, { kode: { contains: q, mode: 'insensitive' } }] } }
        : {}),
    },
    select: {
      id: true,
      reservedAt: true,
      joinedAt: true,
      checkinMethod: true,
      guestSource: true,
      invitedByJemaatId: true,
      checkedInBy: true,
      checkedOutAt: true,
      pickedUpAt: true,
      jemaat: { select: { id: true, namaLengkap: true, kode: true, fotoUrl: true, tanggalLahir: true, isTamu: true, tamuKategori: true } },
    },
    orderBy: belum ? [{ jemaat: { namaLengkap: 'asc' } }] : [{ joinedAt: 'desc' }, { createdAt: 'desc' }],
    // Dulu 500 → ibadah besar: jumlah di daftar scanner lebih kecil dari header.
    take: 3000,
  });

  // Nama petugas yang scan (checkedInBy = userId) & pengundang tamu.
  const userIds = [...new Set(rows.map((r) => r.checkedInBy).filter((x): x is string => !!x))];
  const [users, inviters] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, jemaat: { select: { namaLengkap: true } } } })
      : Promise.resolve([]),
    inviterNames(rows.map((r) => r.invitedByJemaatId)),
  ]);
  const nameByUser = new Map(users.map((u) => [u.id, u.jemaat?.namaLengkap ?? null]));
  const me = req.user?.sub ?? null;

  res.json({
    success: true,
    data: rows.map((r) => ({
      id: r.id,
      jemaat: { id: r.jemaat.id, namaLengkap: r.jemaat.namaLengkap, kode: r.jemaat.kode, fotoUrl: r.jemaat.fotoUrl },
      at: belum ? r.reservedAt : r.joinedAt,
      status: belum ? 'BELUM' : 'HADIR',
      method: r.checkinMethod,
      guest: !!r.guestSource,
      guestSource: r.guestSource,
      // Kategori tamu (2026-12) — usher memisahkan Visitor & New Comer. null = bukan tamu.
      tamuKategori: r.jemaat.isTamu ? kategoriKey(r.jemaat.tamuKategori) : null,
      invitedBy: r.invitedByJemaatId ? (inviters.get(r.invitedByJemaatId) ?? null) : null,
      byMe: !!me && r.checkedInBy === me,
      scannedBy: r.checkedInBy ? (nameByUser.get(r.checkedInBy) ?? null) : null,
      checkedOutAt: r.checkedOutAt,
      pickedUpAt: r.pickedUpAt,
      umur: ibadah.isKidsIbadah && r.jemaat.tanggalLahir ? ageYears(r.jemaat.tanggalLahir) : null,
    })),
  });
});
