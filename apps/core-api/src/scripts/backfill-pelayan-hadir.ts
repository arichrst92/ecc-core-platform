/**
 * Konsolidasi kehadiran pelayan untuk pertemuan yang SUDAH LEWAT (2026-12, sekali jalan).
 *
 * Sama dengan job lib/pelayan-autohadir.ts, tapi untuk masa lalu:
 *   - Ibadah (bukan anak) yang berlangsung (ada check-in) sebelum hari ini (WIB):
 *     pelayan efektif tanggal itu (petugas khusus tanggal menggantikan bawaan; bawaan
 *     dihitung sejak tanggal ditugaskan; pelayanan aktif; jemaat aktif & bukan tamu)
 *       · belum punya tiket           → dibuat JOIN, checkinMethod PELAYAN
 *       · tiket "Auto Ketidakhadiran"  → JOIN, checkinMethod PELAYAN
 *       · lainnya (hadir / batal sendiri / batal admin) → tidak diubah
 *   - Event (bukan anak, mencatat kehadiran, aktif) yang SUDAH SELESAI dan berlangsung
 *     (ada peserta HADIR): aturan sama untuk partisipasi (HADIR, addedVia PELAYAN).
 *
 * Mode:
 *   (bawaan)            uji coba — hanya menghitung, tidak mengubah apa pun
 *   --apply             jalankan; daftar perubahan disimpan ke ~/backfill-pelayan-<waktu>.json
 *   --undo <file.json>  kembalikan perubahan dari file itu
 *
 * Jalankan di VPS (folder apps/core-api), setelah build:
 *   node -r dotenv/config dist/scripts/backfill-pelayan-hadir.js dotenv_config_path=../../.env [--apply | --undo file]
 */
import { prisma, Prisma } from '@ecc/database';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { todayWib } from '../lib/last-attendance.js';
import { hhmmToMin } from '../lib/self-checkin.js';
import { DEFAULT_TZ, wallToInstant } from '../lib/tz.js';
import { eventEndsAt, eventStartsAt } from '../lib/event-time.js';
import { generateUniqueKode } from '../lib/kode-reservasi.js';
import { syncEventRoleForStatus } from '../lib/event-role.js';
import { PELAYAN_METHOD } from '../lib/pelayan-autohadir.js';

const HOUR = 3_600_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const regAt = (assigned: Date, start: Date) => new Date(Math.min(assigned.getTime(), start.getTime() - HOUR));

type Change =
  | { kind: 'reservasi-create'; id: string }
  | { kind: 'reservasi-update'; id: string; before: { status: string; cancelReason: string | null; cancelledAt: string | null; joinedAt: string | null; checkinMethod: string | null } }
  | { kind: 'event-create'; id: string; eventId: string; jemaatId: string }
  | { kind: 'event-update'; id: string; eventId: string; jemaatId: string; before: { status: string; cancelReason: string | null; cancelledAt: string | null; attendedAt: string | null; checkinMethod: string | null } };

const iso = (d: Date | null) => (d ? d.toISOString() : null);

async function ibadahPart(apply: boolean, log: Change[]) {
  const today = todayWib();
  const rows = await prisma.$queryRaw<
    {
      jemaat_id: string;
      ibadah_id: string;
      tanggal_ibadah: Date;
      assigned: Date;
      jam_mulai: string;
      tz: string | null;
      r_id: string | null;
      r_status: string | null;
      r_reason: string | null;
      r_cancelled: Date | null;
      r_joined: Date | null;
      r_method: string | null;
    }[]
  >`
    WITH occ AS (
      SELECT DISTINCT r.ibadah_id, r.tanggal_ibadah FROM reservasi r
      JOIN ibadah i ON i.id = r.ibadah_id AND i.is_kids_ibadah = false
      WHERE r.status = 'JOIN' AND r.tanggal_ibadah < ${today}::date
    ),
    duty AS (
      SELECT pp.jemaat_id, ip.ibadah_id, o.tanggal_ibadah, min(pp.created_at) AS assigned
      FROM ibadah_pelayanan_petugas pp
      JOIN ibadah_pelayanan ip ON ip.id = pp.ibadah_pelayanan_id
      JOIN pelayanan p ON p.id = ip.pelayanan_id AND p.is_active
      JOIN jemaat j ON j.id = pp.jemaat_id AND j.is_active AND NOT j.is_tamu
      JOIN occ o ON o.ibadah_id = ip.ibadah_id
      WHERE pp.tanggal_ibadah = o.tanggal_ibadah
         OR (pp.tanggal_ibadah IS NULL AND o.tanggal_ibadah >= pp.created_at::date
             AND NOT EXISTS (SELECT 1 FROM ibadah_pelayanan_petugas ov
                             WHERE ov.ibadah_pelayanan_id = pp.ibadah_pelayanan_id AND ov.tanggal_ibadah = o.tanggal_ibadah))
      GROUP BY pp.jemaat_id, ip.ibadah_id, o.tanggal_ibadah
    )
    SELECT d.jemaat_id, d.ibadah_id, d.tanggal_ibadah, d.assigned, i.jam_mulai, c.timezone AS tz,
      r.id AS r_id, r.status::text AS r_status, r.cancel_reason AS r_reason, r.cancelled_at AS r_cancelled,
      r.joined_at AS r_joined, r.checkin_method AS r_method
    FROM duty d
    JOIN ibadah i ON i.id = d.ibadah_id
    LEFT JOIN cabang_gereja c ON c.id = i.cabang_id
    LEFT JOIN reservasi r ON r.jemaat_id = d.jemaat_id AND r.ibadah_id = d.ibadah_id AND r.tanggal_ibadah = d.tanggal_ibadah`;
  const sum = { dibuat: 0, dariAutoTidakHadir: 0, dilewati: 0 };
  for (const r of rows) {
    const tz = r.tz || DEFAULT_TZ;
    const start = wallToInstant(r.tanggal_ibadah, hhmmToMin(r.jam_mulai) ?? 0, tz);
    if (!r.r_id) {
      sum.dibuat++;
      if (!apply) continue;
      const kode = await generateUniqueKode(async (k) => !!(await prisma.reservasi.findUnique({ where: { kode: k } })));
      const created = await prisma.reservasi.create({
        data: {
          jemaatId: r.jemaat_id,
          ibadahId: r.ibadah_id,
          tanggalIbadah: r.tanggal_ibadah,
          kode,
          status: 'JOIN',
          reservedAt: regAt(r.assigned, start),
          joinedAt: start,
          checkinMethod: PELAYAN_METHOD,
        },
      });
      log.push({ kind: 'reservasi-create', id: created.id });
    } else if (r.r_status === 'CANCEL' && r.r_reason === 'NO_SHOW') {
      sum.dariAutoTidakHadir++;
      if (!apply) continue;
      await prisma.reservasi.update({
        where: { id: r.r_id },
        data: { status: 'JOIN', joinedAt: start, checkinMethod: PELAYAN_METHOD, cancelledAt: null, cancelReason: null },
      });
      log.push({
        kind: 'reservasi-update',
        id: r.r_id,
        before: { status: r.r_status, cancelReason: r.r_reason, cancelledAt: iso(r.r_cancelled), joinedAt: iso(r.r_joined), checkinMethod: r.r_method },
      });
    } else sum.dilewati++;
  }
  return sum;
}

async function eventPart(apply: boolean, log: Change[]) {
  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      isActive: true,
      butuhKehadiran: true,
      isKidsEvent: false,
      tanggalMulai: { lt: now },
      partisipasi: { some: { status: 'HADIR' } },
      pelayanan: { some: { pelayanan: { isActive: true }, petugas: { some: {} } } },
    },
    select: {
      id: true,
      judul: true,
      butuhKehadiran: true,
      tanggalMulai: true,
      tanggalSelesai: true,
      jamMulai: true,
      jamSelesai: true,
      cabang: { select: { timezone: true } },
      pelayanan: {
        where: { pelayanan: { isActive: true } },
        select: { petugas: { where: { jemaat: { isActive: true, isTamu: false } }, select: { jemaatId: true, createdAt: true } } },
      },
    },
  });
  const sum = { event: 0, dibuat: 0, dariAutoTidakHadir: 0, dilewati: 0 };
  for (const ev of events) {
    const tz = ev.cabang?.timezone || DEFAULT_TZ;
    // Event yang belum selesai ditangani job otomatis.
    if (now.getTime() <= eventEndsAt(ev, tz).getTime() + 2 * HOUR) continue;
    const start = eventStartsAt(ev, tz);
    const people = new Map<string, Date>();
    for (const l of ev.pelayanan)
      for (const p of l.petugas) if (!people.has(p.jemaatId) || p.createdAt < people.get(p.jemaatId)!) people.set(p.jemaatId, p.createdAt);
    if (!people.size) continue;
    sum.event++;
    const existing = await prisma.eventParticipation.findMany({
      where: { eventId: ev.id, jemaatId: { in: [...people.keys()] } },
      select: { id: true, jemaatId: true, status: true, cancelReason: true, cancelledAt: true, attendedAt: true, checkinMethod: true },
    });
    const exBy = new Map(existing.map((p) => [p.jemaatId, p]));
    for (const [jemaatId, assigned] of people) {
      const ex = exBy.get(jemaatId);
      if (!ex) {
        sum.dibuat++;
        if (!apply) continue;
        const created = await prisma.eventParticipation.create({
          data: {
            eventId: ev.id,
            jemaatId,
            status: 'HADIR',
            registeredAt: regAt(assigned, start),
            attendedAt: start,
            checkinMethod: PELAYAN_METHOD,
            addedVia: PELAYAN_METHOD,
          },
        });
        await syncEventRoleForStatus(ev, jemaatId, 'HADIR');
        log.push({ kind: 'event-create', id: created.id, eventId: ev.id, jemaatId });
      } else if (ex.status === 'BATAL' && ex.cancelReason === 'NO_SHOW') {
        sum.dariAutoTidakHadir++;
        if (!apply) continue;
        await prisma.eventParticipation.update({
          where: { id: ex.id },
          data: { status: 'HADIR', attendedAt: start, checkinMethod: PELAYAN_METHOD, cancelledAt: null, cancelReason: null },
        });
        await syncEventRoleForStatus(ev, jemaatId, 'HADIR');
        log.push({
          kind: 'event-update',
          id: ex.id,
          eventId: ev.id,
          jemaatId,
          before: { status: ex.status, cancelReason: ex.cancelReason, cancelledAt: iso(ex.cancelledAt), attendedAt: iso(ex.attendedAt), checkinMethod: ex.checkinMethod },
        });
      } else sum.dilewati++;
    }
  }
  return sum;
}

async function undo(file: string) {
  const log = JSON.parse(fs.readFileSync(file, 'utf8')) as Change[];
  let n = 0;
  for (const c of log) {
    try {
      if (c.kind === 'reservasi-create') {
        await prisma.reservasi.deleteMany({ where: { id: c.id, checkinMethod: PELAYAN_METHOD } });
      } else if (c.kind === 'reservasi-update') {
        await prisma.reservasi.updateMany({
          where: { id: c.id, checkinMethod: PELAYAN_METHOD },
          data: {
            status: c.before.status as Prisma.ReservasiUpdateManyMutationInput['status'],
            cancelReason: c.before.cancelReason,
            cancelledAt: c.before.cancelledAt ? new Date(c.before.cancelledAt) : null,
            joinedAt: c.before.joinedAt ? new Date(c.before.joinedAt) : null,
            checkinMethod: c.before.checkinMethod,
          },
        });
      } else if (c.kind === 'event-create') {
        await prisma.eventParticipation.deleteMany({ where: { id: c.id, checkinMethod: PELAYAN_METHOD } });
      } else {
        await prisma.eventParticipation.updateMany({
          where: { id: c.id, checkinMethod: PELAYAN_METHOD },
          data: {
            status: c.before.status as Prisma.EventParticipationUpdateManyMutationInput['status'],
            cancelReason: c.before.cancelReason,
            cancelledAt: c.before.cancelledAt ? new Date(c.before.cancelledAt) : null,
            attendedAt: c.before.attendedAt ? new Date(c.before.attendedAt) : null,
            checkinMethod: c.before.checkinMethod,
          },
        });
      }
      n++;
    } catch (err) {
      console.error('Gagal mengembalikan', c, err);
    }
  }
  console.log(`Dikembalikan: ${n} dari ${log.length} perubahan.`);
}

async function main() {
  const args = process.argv.slice(2);
  const ui = args.indexOf('--undo');
  if (ui >= 0) {
    const file = args[ui + 1];
    if (!file) throw new Error('Pakai: --undo <file.json>');
    await undo(file);
    return;
  }
  const apply = args.includes('--apply');
  const log: Change[] = [];
  const ib = await ibadahPart(apply, log);
  const ev = await eventPart(apply, log);
  console.log(apply ? '=== DIJALANKAN ===' : '=== UJI COBA (tidak ada yang diubah) ===');
  console.log(`Ibadah (sebelum ${ymd(todayWib())}): tiket dibuat ${ib.dibuat}, dari Auto Ketidakhadiran ${ib.dariAutoTidakHadir}, tidak diubah ${ib.dilewati}`);
  console.log(`Event selesai (${ev.event} event): tiket dibuat ${ev.dibuat}, dari Auto Ketidakhadiran ${ev.dariAutoTidakHadir}, tidak diubah ${ev.dilewati}`);
  if (apply) {
    const file = path.join(os.homedir(), `backfill-pelayan-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(log, null, 1));
    console.log(`Daftar perubahan: ${file}`);
    console.log(`Untuk membatalkan: node -r dotenv/config dist/scripts/backfill-pelayan-hadir.js dotenv_config_path=../../.env --undo ${file}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
