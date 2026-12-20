/**
 * Pengingat terjadwal tambahan (audit push 2.5.2) — tercatat di lonceng + push (sesuai
 * Portal → Saluran notifikasi, kategori "Pengingat" / "Ibadah & event"):
 *
 *   - MINISTRY_DUTY_REMINDER    : pelayan yang ditugaskan BESOK (ibadah & event), 17.00–21.59 zona cabang
 *   - HOMECELL_MEETING_REMINDER : anggota + pemimpin homecell, pertemuan BESOK, 17.00–21.59 zona cabang
 *   - KONSELING_REMINDER        : jemaat & konselor, ±24 jam sebelum jadwal konseling (isi umum di layar kunci)
 *   - EVENT_ONLINE_OPEN         : peserta event Online / Hybrid saat link Gabung dibuka (mulai − bukaMenit)
 *
 * Sekali per orang per kejadian (dedupKey di notifyScheduled). Job tiap 15 menit, aman diulang.
 */
import { prisma } from '@ecc/database';
import { channelsFor } from './notif-channels.js';
import { notifyScheduled, resolveGuardianJemaatIds } from './notification.js';
import { generateOccurrences } from './ibadah-occurrences.js';
import { DEFAULT_TZ, addDays, calendarDateOf, jamWithZone, todayInTz, tzOr } from './tz.js';
import { eventEndsAt, eventStartsAt } from './event-time.js';
import { logger } from './logger.js';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const HOUR = 3_600_000;
/** Pengingat H-1 dikirim antara 17.00–21.59 zona cabang — tidak tengah malam / dini hari. */
const H1_FROM_HOUR = 17;
const H1_UNTIL_HOUR = 21;
const inH1Window = (tz: string, now: Date) => {
  const h = localHour(tz, now);
  return h >= H1_FROM_HOUR && h <= H1_UNTIL_HOUR;
};

function localHour(tz: string, now: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: tzOr(tz) }).format(now)) % 24;
}
const tglLabel = (d: Date) => d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

// ------------------------------------------------------------------ pelayan H-1
export async function runMinistryDutyReminders(now = new Date()): Promise<number> {
  const ch = await channelsFor('MINISTRY_DUTY_REMINDER');
  if (!ch.inApp && !ch.push && !ch.email && !ch.waFallbackEmail) return 0;
  let n = 0;
  const minDay = addDays(todayInTz('Etc/GMT+12', now), 1);
  const maxDay = addDays(todayInTz('Pacific/Kiritimati', now), 1);

  // Ibadah: petugas bawaan / khusus tanggal besok (sama dengan aturan auto-hadir pelayan).
  const links = await prisma.ibadahPelayanan.findMany({
    where: { pelayanan: { isActive: true }, ibadah: { isActive: true } },
    select: {
      ibadahId: true,
      pelayanan: { select: { nama: true } },
      ibadah: { select: { nama: true, tipeJadwal: true, tanggalMulai: true, hari: true, mingguKe: true, jamMulai: true, jamSelesai: true, cabang: { select: { timezone: true, nama: true, kota: true } } } },
      petugas: {
        where: { OR: [{ tanggalIbadah: null }, { tanggalIbadah: { gte: minDay, lte: maxDay } }], jemaat: { isActive: true, isTamu: false } },
        select: { jemaatId: true, tanggalIbadah: true },
      },
    },
  });
  const cancelled = new Set(
    (await prisma.ibadahOccurrenceStatus.findMany({ where: { status: 'CANCELLED', tanggalIbadah: { gte: minDay, lte: maxDay } }, select: { ibadahId: true, tanggalIbadah: true } })).map(
      (c) => `${c.ibadahId}|${ymd(c.tanggalIbadah)}`,
    ),
  );
  for (const l of links) {
    if (!l.petugas.length) continue;
    const tz = l.ibadah.cabang?.timezone || DEFAULT_TZ;
    if (!inH1Window(tz, now)) continue;
    const day = addDays(todayInTz(tz, now), 1);
    if (!generateOccurrences(l.ibadah, day, day).length || cancelled.has(`${l.ibadahId}|${ymd(day)}`)) continue;
    const override = l.petugas.filter((p) => p.tanggalIbadah && ymd(p.tanggalIbadah) === ymd(day));
    const eff = override.length ? override : l.petugas.filter((p) => p.tanggalIbadah === null);
    for (const p of eff) {
      await notifyScheduled({
        key: 'MINISTRY_DUTY_REMINDER',
        inAppType: 'MINISTRY_DUTY_REMINDER',
        jemaatId: p.jemaatId,
        dedupKey: `DUTY:${p.jemaatId}:${l.ibadahId}:${ymd(day)}`,
        title: 'Besok Anda melayani',
        body: `${l.pelayanan.nama} · ${l.ibadah.nama}, ${tglLabel(day)} ${jamWithZone(l.ibadah.jamMulai, l.ibadah.jamSelesai, tz, l.ibadah.cabang ?? undefined)}. Kehadiran Anda dicatat otomatis.`,
        actionUrl: `/ibadah/${l.ibadahId}?tanggal=${ymd(day)}`,
        metadata: { ibadahId: l.ibadahId, tanggal: ymd(day) },
        channels: ch,
      });
      n++;
    }
  }

  // Event yang mulai besok (zona cabang).
  const events = await prisma.event.findMany({
    where: { isActive: true, isPublished: true, tanggalMulai: { gte: addDays(now, -2), lte: addDays(now, 3) }, pelayanan: { some: { pelayanan: { isActive: true }, petugas: { some: {} } } } },
    select: {
      id: true,
      slug: true,
      judul: true,
      tanggalMulai: true,
      jamMulai: true,
      jamSelesai: true,
      cabang: { select: { timezone: true, nama: true, kota: true } },
      pelayanan: {
        where: { pelayanan: { isActive: true } },
        select: { pelayanan: { select: { nama: true } }, petugas: { where: { jemaat: { isActive: true, isTamu: false } }, select: { jemaatId: true } } },
      },
    },
  });
  for (const ev of events) {
    const tz = ev.cabang?.timezone || DEFAULT_TZ;
    if (!inH1Window(tz, now)) continue;
    const day = calendarDateOf(ev.tanggalMulai, tzOr(tz));
    if (ymd(day) !== ymd(addDays(todayInTz(tz, now), 1))) continue;
    for (const l of ev.pelayanan)
      for (const p of l.petugas) {
        await notifyScheduled({
          key: 'MINISTRY_DUTY_REMINDER',
          inAppType: 'MINISTRY_DUTY_REMINDER',
          jemaatId: p.jemaatId,
          dedupKey: `DUTY:${p.jemaatId}:E${ev.id}:${ymd(day)}`,
          title: 'Besok Anda melayani',
          body: `${l.pelayanan.nama} · ${ev.judul}, ${tglLabel(day)} ${jamWithZone(ev.jamMulai, ev.jamSelesai, tz, ev.cabang ?? undefined)}.`,
          actionUrl: `/event/${ev.slug || ev.id}`,
          metadata: { eventId: ev.id },
          channels: ch,
        });
        n++;
      }
  }
  return n;
}

// ------------------------------------------------------------------ homecell H-1
export async function runHomecellMeetingReminders(now = new Date()): Promise<number> {
  const ch = await channelsFor('HOMECELL_MEETING_REMINDER');
  if (!ch.inApp && !ch.push && !ch.email && !ch.waFallbackEmail) return 0;
  const minDay = addDays(todayInTz('Etc/GMT+12', now), 1);
  const maxDay = addDays(todayInTz('Pacific/Kiritimati', now), 1);
  const schedules = await prisma.homecellSchedule.findMany({
    where: { tanggal: { gte: minDay, lte: maxDay }, homecell: { isActive: true } },
    select: {
      id: true,
      tanggal: true,
      jamMulai: true,
      jamSelesai: true,
      lokasi: true,
      homecell: {
        select: {
          id: true,
          nama: true,
          picJemaatId: true,
          area: { select: { cabang: { select: { timezone: true, nama: true, kota: true } } } },
          members: { where: { isActive: true, jemaat: { isActive: true } }, select: { jemaatId: true } },
        },
      },
    },
  });
  let n = 0;
  for (const s of schedules) {
    const cab = s.homecell.area.cabang;
    const tz = cab?.timezone || DEFAULT_TZ;
    if (!inH1Window(tz, now)) continue;
    if (ymd(s.tanggal) !== ymd(addDays(todayInTz(tz, now), 1))) continue;
    const to = new Set(s.homecell.members.map((m) => m.jemaatId));
    if (s.homecell.picJemaatId) to.add(s.homecell.picJemaatId);
    const jam = s.jamMulai ? ` ${jamWithZone(s.jamMulai, s.jamSelesai, tz, cab ?? undefined)}` : '';
    for (const jemaatId of to) {
      const leader = jemaatId === s.homecell.picJemaatId;
      await notifyScheduled({
        key: 'HOMECELL_MEETING_REMINDER',
        inAppType: 'HOMECELL_MEETING_REMINDER',
        jemaatId,
        dedupKey: `HCMEET:${s.id}:${jemaatId}`,
        title: `Besok pertemuan ${s.homecell.nama}`,
        body: `${tglLabel(s.tanggal)}${jam} · ${s.lokasi}.`,
        actionUrl: leader ? `/homecell/${s.homecell.id}` : `/homecell/view/${s.homecell.id}`,
        metadata: { homecellId: s.homecell.id, scheduleId: s.id },
        channels: ch,
      });
      n++;
    }
  }
  return n;
}

// ------------------------------------------------------------------ konseling ±24 jam
export async function runKonselingReminders(now = new Date()): Promise<number> {
  const ch = await channelsFor('KONSELING_REMINDER');
  if (!ch.inApp && !ch.push && !ch.email && !ch.waFallbackEmail) return 0;
  // Tidak dikirim malam / dini hari (07.00–20.59 WIB); jadwal 2–26 jam lagi supaya jadwal pagi
  // tetap diingatkan sore sebelumnya. Jadwal mendadak < 2 jam sudah diberitahukan saat dijadwalkan.
  const hWib = localHour('Asia/Jakarta', now);
  if (hWib < 7 || hWib > 20) return 0;
  const rows = await prisma.konselingRequest.findMany({
    where: { status: 'DIJADWALKAN', jadwalFinal: { gt: new Date(now.getTime() + 2 * HOUR), lte: new Date(now.getTime() + 26 * HOUR) } },
    select: { id: true, jemaatId: true, konselorId: true, jadwalFinal: true },
    take: 2000,
  });
  let n = 0;
  for (const r of rows) {
    const at = r.jadwalFinal!.toISOString();
    // Isi lengkap hanya di app; layar kunci memakai teks umum (lib/push.ts GENERIC).
    await notifyScheduled({
      key: 'KONSELING_REMINDER',
      inAppType: 'KONSELING_REMINDER',
      jemaatId: r.jemaatId,
      dedupKey: `KONSREM:${r.id}:${at}:J`,
      title: 'Pengingat konseling',
      body: 'Jadwal konseling Anda sudah dekat. Buka detail konseling untuk melihat waktu & tempatnya.',
      actionUrl: `/konseling/${r.id}`,
      metadata: { konselingId: r.id },
      channels: ch,
    });
    n++;
    if (r.konselorId) {
      await notifyScheduled({
        key: 'KONSELING_REMINDER',
        inAppType: 'KONSELING_REMINDER',
        jemaatId: r.konselorId,
        dedupKey: `KONSREM:${r.id}:${at}:K`,
        title: 'Pengingat konseling',
        body: 'Jadwal konseling Anda dengan jemaat sudah dekat. Buka detail untuk melihat kontak & tempatnya.',
        actionUrl: `/konseling/${r.id}?as=konselor`,
        metadata: { konselingId: r.id },
        channels: ch,
      });
      n++;
    }
  }
  return n;
}

// ------------------------------------------------------------------ acara online dibuka
export async function runEventOnlineOpen(now = new Date()): Promise<number> {
  const ch = await channelsFor('EVENT_ONLINE_OPEN');
  if (!ch.inApp && !ch.push && !ch.email && !ch.waFallbackEmail) return 0;
  const events = await prisma.event.findMany({
    where: { isActive: true, isPublished: true, modeEvent: { in: ['ONLINE', 'HYBRID'] }, online: { isNot: null }, tanggalMulai: { gte: addDays(now, -2), lte: addDays(now, 2) } },
    select: {
      id: true,
      slug: true,
      judul: true,
      butuhKehadiran: true,
      tanggalMulai: true,
      tanggalSelesai: true,
      jamMulai: true,
      jamSelesai: true,
      cabang: { select: { timezone: true } },
      online: { select: { bukaMenit: true } },
    },
  });
  let n = 0;
  for (const ev of events) {
    const tz = ev.cabang?.timezone || DEFAULT_TZ;
    const start = eventStartsAt(ev, tz);
    const end = eventEndsAt(ev, tz);
    const opens = new Date(start.getTime() - (ev.online?.bukaMenit ?? 30) * 60_000);
    // Sekali saat dibuka (jendela 1 jam supaya job yang terlambat tetap mengirim), tidak setelah selesai.
    if (now < opens || now.getTime() > opens.getTime() + HOUR || now >= end) continue;
    const parts = await prisma.eventParticipation.findMany({
      where: { eventId: ev.id, status: { not: 'BATAL' } },
      select: { jemaatId: true, jemaat: { select: { onboardedAt: true } } },
      take: 5000,
    });
    const to = new Set<string>();
    for (const p of parts) {
      to.add(p.jemaatId);
      if (!p.jemaat.onboardedAt) for (const g of await resolveGuardianJemaatIds(p.jemaatId)) to.add(g);
    }
    for (const jemaatId of to) {
      await notifyScheduled({
        key: 'EVENT_ONLINE_OPEN',
        inAppType: 'EVENT_ONLINE_OPEN',
        jemaatId,
        dedupKey: `EVONLINE:${ev.id}:${jemaatId}`,
        title: `Acara online segera dimulai: ${ev.judul}`,
        body: ev.butuhKehadiran
          ? 'Lakukan self check-in di Els App, lalu tekan Gabung online.'
          : 'Link Gabung online sudah tersedia di detail event.',
        actionUrl: `/event/${ev.slug || ev.id}`,
        metadata: { eventId: ev.id },
        channels: ch,
      });
      n++;
    }
  }
  return n;
}

/** Satu putaran semua pengingat (dipanggil job tiap 15 menit). */
export async function runPushReminders(now = new Date()): Promise<void> {
  for (const [name, fn] of [
    ['pelayan', runMinistryDutyReminders],
    ['homecell', runHomecellMeetingReminders],
    ['konseling', runKonselingReminders],
    ['online', runEventOnlineOpen],
  ] as const) {
    try {
      await fn(now);
    } catch (err) {
      logger.warn({ err: (err as Error).message, job: name }, '[push-reminders] gagal');
    }
  }
}
