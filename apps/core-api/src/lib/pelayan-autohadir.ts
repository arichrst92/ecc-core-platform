/**
 * Pelayan otomatis tercatat hadir (2026-12, keputusan pemilik — "opsi B").
 *
 * Penugasan pelayan sudah dikonfirmasi koordinator, jadi pelayan tidak perlu
 * reservasi / self check-in. Menjelang self check-in ibadah dibuka (10 menit
 * sebelumnya; event: 30 menit sebelum mulai), setiap pelayan yang ditugaskan dicatat hadir — jadi di tiketnya
 * tidak pernah muncul tombol geser check-in:
 *   - Ibadah: reservasi (jemaat, ibadah, tanggal) dibuat / diubah → JOIN,
 *     checkinMethod = PELAYAN, joinedAt = jam mulai. Tidak memakai kursi
 *     (kuota tidak diperiksa).
 *   - Event (yang mencatat kehadiran): partisipasi dibuat / diubah → HADIR,
 *     checkinMethod = PELAYAN, attendedAt = jam mulai, addedVia = PELAYAN.
 * Melayani 3 ibadah / event = tercatat hadir di ketiganya.
 *
 * Aturan petugas sama dengan detail ibadah: petugas khusus tanggal menggantikan
 * petugas bawaan untuk pelayanan itu; pelayanan nonaktif tidak dihitung; hanya
 * jemaat aktif & bukan tamu. Ibadah ditiadakan tidak diproses.
 *
 * Tidak diproses: ibadah anak & event anak (pelayan dewasa tidak dicatat
 * sebagai peserta anak — mereka tetap dihitung hadir lewat lib/pelayan-hadir.ts).
 * Tiket yang dibatalkan ADMIN tidak diubah lagi (admin sengaja menandai tidak hadir
 * → sebaiknya juga hapus orangnya dari jadwal pelayanan).
 *
 * Dijalankan tiap 10 menit bersama auto-cancel (sebelum auto-cancel), aman diulang.
 */
import { prisma } from '@ecc/database';
import { generateOccurrences } from './ibadah-occurrences.js';
import { CHECKIN_CFG_SELECT, hhmmToMin, selfCheckinOpensAt } from './self-checkin.js';
import { DEFAULT_TZ, addDays, todayInTz, wallToInstant } from './tz.js';
import { eventEndsAt, eventStartsAt } from './event-time.js';
import { generateUniqueKode } from './kode-reservasi.js';
import { syncEventRoleForStatus } from './event-role.js';
import { logger } from './logger.js';

export const PELAYAN_METHOD = 'PELAYAN';
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const HOUR = 3_600_000;

/** Waktu "terdaftar" pelayan = saat ditugaskan, paling lambat 1 jam sebelum mulai (bukan walk-in). */
const registeredAtFor = (assignedAt: Date, start: Date) =>
  new Date(Math.min(assignedAt.getTime(), start.getTime() - HOUR));

// ============================================================ Ibadah
export async function autoHadirPelayanIbadah(now = new Date()): Promise<number> {
  // Rentang tanggal kalender yang mungkin "hari ini" di zona mana pun.
  const minDay = todayInTz('Etc/GMT+12', now);
  const maxDay = todayInTz('Pacific/Kiritimati', now);
  const links = await prisma.ibadahPelayanan.findMany({
    where: { pelayanan: { isActive: true }, ibadah: { isActive: true, isKidsIbadah: false } },
    select: {
      ibadahId: true,
      ibadah: {
        select: {
          tipeJadwal: true,
          tanggalMulai: true,
          hari: true,
          mingguKe: true,
          jamMulai: true,
          ...CHECKIN_CFG_SELECT,
          cabang: { select: { timezone: true } },
        },
      },
      petugas: {
        where: {
          OR: [{ tanggalIbadah: null }, { tanggalIbadah: { gte: minDay, lte: maxDay } }],
          jemaat: { isActive: true, isTamu: false },
        },
        select: { jemaatId: true, tanggalIbadah: true, createdAt: true },
      },
    },
  });
  // Tugas: (jemaat, ibadah, tanggal) yang sudah mulai hari ini (zona cabang).
  type Task = { jemaatId: string; ibadahId: string; day: Date; start: Date; assignedAt: Date };
  const tasks = new Map<string, Task>();
  const candidates: { ibadahId: string; day: Date }[] = [];
  for (const l of links) {
    if (!l.petugas.length) continue;
    const tz = l.ibadah.cabang?.timezone || DEFAULT_TZ;
    const day = todayInTz(tz, now);
    if (!generateOccurrences(l.ibadah, day, day).length) continue;
    const start = wallToInstant(day, hhmmToMin(l.ibadah.jamMulai) ?? 0, tz);
    // 10 menit sebelum self check-in dibuka (job tiap 10 menit) → tombol geser tidak sempat muncul.
    if (now.getTime() < selfCheckinOpensAt(day, l.ibadah.jamMulai, tz, l.ibadah).getTime() - 10 * 60_000) continue;
    const tgl = ymd(day);
    const override = l.petugas.filter((p) => p.tanggalIbadah && ymd(p.tanggalIbadah) === tgl);
    const eff = override.length ? override : l.petugas.filter((p) => p.tanggalIbadah === null);
    for (const p of eff) {
      const key = `${p.jemaatId}|${l.ibadahId}|${tgl}`;
      if (!tasks.has(key)) tasks.set(key, { jemaatId: p.jemaatId, ibadahId: l.ibadahId, day, start, assignedAt: p.createdAt });
    }
    candidates.push({ ibadahId: l.ibadahId, day });
  }
  if (!tasks.size) return 0;
  // Ibadah ditiadakan hari itu → lewati.
  const cancelled = await prisma.ibadahOccurrenceStatus.findMany({
    where: { status: 'CANCELLED', OR: candidates.map((c) => ({ ibadahId: c.ibadahId, tanggalIbadah: c.day })) },
    select: { ibadahId: true, tanggalIbadah: true },
  });
  const cancelledSet = new Set(cancelled.map((c) => `${c.ibadahId}|${ymd(c.tanggalIbadah)}`));
  const list = [...tasks.values()].filter((t) => !cancelledSet.has(`${t.ibadahId}|${ymd(t.day)}`));
  if (!list.length) return 0;

  const existing = await prisma.reservasi.findMany({
    where: { OR: list.map((t) => ({ jemaatId: t.jemaatId, ibadahId: t.ibadahId, tanggalIbadah: t.day })) },
    select: { id: true, jemaatId: true, ibadahId: true, tanggalIbadah: true, status: true, cancelReason: true },
  });
  const exBy = new Map(existing.map((r) => [`${r.jemaatId}|${r.ibadahId}|${ymd(r.tanggalIbadah)}`, r]));
  let n = 0;
  for (const t of list) {
    const ex = exBy.get(`${t.jemaatId}|${t.ibadahId}|${ymd(t.day)}`);
    try {
      if (ex) {
        if (ex.status === 'JOIN') continue;
        if (ex.status === 'CANCEL' && ex.cancelReason === 'ADMIN') continue;
        await prisma.reservasi.update({
          where: { id: ex.id },
          data: { status: 'JOIN', joinedAt: t.start, checkinMethod: PELAYAN_METHOD, cancelledAt: null, cancelReason: null },
        });
      } else {
        const kode = await generateUniqueKode(async (k) => !!(await prisma.reservasi.findUnique({ where: { kode: k } })));
        await prisma.reservasi.create({
          data: {
            jemaatId: t.jemaatId,
            ibadahId: t.ibadahId,
            tanggalIbadah: t.day,
            kode,
            status: 'JOIN',
            reservedAt: registeredAtFor(t.assignedAt, t.start),
            joinedAt: t.start,
            checkinMethod: PELAYAN_METHOD,
          },
        });
      }
      n++;
    } catch (err) {
      // Dibuat bersamaan (unique) → putaran berikutnya akan memperbaruinya.
      if ((err as { code?: string }).code !== 'P2002') logger.warn({ err, task: t }, 'auto-hadir pelayan ibadah gagal');
    }
  }
  return n;
}

// ============================================================ Event
export async function autoHadirPelayanEvent(now = new Date()): Promise<number> {
  const events = await prisma.event.findMany({
    where: {
      isActive: true,
      butuhKehadiran: true,
      isKidsEvent: false,
      tanggalMulai: { gte: addDays(now, -40), lte: addDays(now, 1) },
      pelayanan: { some: { pelayanan: { isActive: true }, petugas: { some: {} } } },
    },
    select: {
      id: true,
      butuhKehadiran: true,
      tanggalMulai: true,
      tanggalSelesai: true,
      jamMulai: true,
      jamSelesai: true,
      cabang: { select: { timezone: true } },
      pelayanan: {
        where: { pelayanan: { isActive: true } },
        select: {
          petugas: {
            where: { jemaat: { isActive: true, isTamu: false } },
            select: { jemaatId: true, createdAt: true },
          },
        },
      },
    },
  });
  let n = 0;
  for (const ev of events) {
    const tz = ev.cabang?.timezone || DEFAULT_TZ;
    const start = eventStartsAt(ev, tz);
    const end = eventEndsAt(ev, tz);
    // Selama event berlangsung (dengan sedikit tenggang setelah selesai).
    if (now.getTime() < start.getTime() - 30 * 60_000 || now.getTime() > end.getTime() + 2 * HOUR) continue;
    const people = new Map<string, Date>();
    for (const l of ev.pelayanan)
      for (const p of l.petugas) {
        const prev = people.get(p.jemaatId);
        if (!prev || p.createdAt < prev) people.set(p.jemaatId, p.createdAt);
      }
    if (!people.size) continue;
    const existing = await prisma.eventParticipation.findMany({
      where: { eventId: ev.id, jemaatId: { in: [...people.keys()] } },
      select: { id: true, jemaatId: true, status: true, cancelReason: true },
    });
    const exBy = new Map(existing.map((p) => [p.jemaatId, p]));
    for (const [jemaatId, assignedAt] of people) {
      const ex = exBy.get(jemaatId);
      try {
        if (ex) {
          if (ex.status === 'HADIR') continue;
          if (ex.status === 'BATAL' && ex.cancelReason === 'ADMIN') continue;
          await prisma.eventParticipation.update({
            where: { id: ex.id },
            data: { status: 'HADIR', attendedAt: start, checkinMethod: PELAYAN_METHOD, cancelledAt: null, cancelReason: null },
          });
        } else {
          await prisma.eventParticipation.create({
            data: {
              eventId: ev.id,
              jemaatId,
              status: 'HADIR',
              registeredAt: registeredAtFor(assignedAt, start),
              attendedAt: start,
              checkinMethod: PELAYAN_METHOD,
              addedVia: PELAYAN_METHOD,
            },
          });
        }
        await syncEventRoleForStatus(ev, jemaatId, 'HADIR');
        n++;
      } catch (err) {
        if ((err as { code?: string }).code !== 'P2002') logger.warn({ err, eventId: ev.id, jemaatId }, 'auto-hadir pelayan event gagal');
      }
    }
  }
  return n;
}

// ============================================================ Tanda "Anda melayani" di tiket
/**
 * Kunci `${jemaatId}|${ibadahId}|${YYYY-MM-DD}` untuk tiket ibadah yang pemiliknya
 * bertugas sebagai pelayan di ibadah & tanggal itu (aturan sama dengan job di atas).
 */
export async function ibadahServingKeys(rows: { jemaatId: string; ibadahId: string; tanggalIbadah: Date }[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!rows.length) return out;
  const jemaatIds = [...new Set(rows.map((r) => r.jemaatId))];
  const ibadahIds = [...new Set(rows.map((r) => r.ibadahId))];
  const dates = [...new Set(rows.map((r) => ymd(r.tanggalIbadah)))].map((d) => new Date(`${d}T00:00:00.000Z`));
  const links = await prisma.ibadahPelayanan.findMany({
    where: { ibadahId: { in: ibadahIds }, pelayanan: { isActive: true }, ibadah: { isKidsIbadah: false } },
    select: {
      ibadahId: true,
      petugas: {
        where: { OR: [{ tanggalIbadah: null, jemaatId: { in: jemaatIds } }, { tanggalIbadah: { in: dates } }] },
        select: { jemaatId: true, tanggalIbadah: true },
      },
    },
  });
  for (const r of rows) {
    const tgl = ymd(r.tanggalIbadah);
    for (const l of links) {
      if (l.ibadahId !== r.ibadahId) continue;
      const override = l.petugas.filter((p) => p.tanggalIbadah && ymd(p.tanggalIbadah) === tgl);
      const eff = override.length ? override : l.petugas.filter((p) => p.tanggalIbadah === null);
      if (eff.some((p) => p.jemaatId === r.jemaatId)) {
        out.add(`${r.jemaatId}|${r.ibadahId}|${tgl}`);
        break;
      }
    }
  }
  return out;
}

/** Kunci `${jemaatId}|${eventId}` untuk tiket event yang pemiliknya bertugas sebagai pelayan. */
export async function eventServingKeys(rows: { jemaatId: string; eventId: string }[]): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const found = await prisma.eventPelayananPetugas.findMany({
    where: {
      jemaatId: { in: [...new Set(rows.map((r) => r.jemaatId))] },
      eventPelayanan: { eventId: { in: [...new Set(rows.map((r) => r.eventId))] }, pelayanan: { isActive: true } },
    },
    select: { jemaatId: true, eventPelayanan: { select: { eventId: true } } },
  });
  return new Set(found.map((f) => `${f.jemaatId}|${f.eventPelayanan.eventId}`));
}
