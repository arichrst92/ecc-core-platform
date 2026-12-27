/**
 * Waktu mulai event (jam dinding cabang → instant). Dipakai untuk batas
 * pendaftaran online & pembatalan tiket: bawaan keduanya tutup saat event
 * dimulai; pendaftaran bisa diatur per event (`registrasiTutupMenit`, 2026-11).
 * Setelah itu pendaftaran lewat walk-in di lokasi (petugas).
 */
import { type CheckinCfg, cfgRegCloseMin, regCloseRuleText, registrationClosesAt } from './self-checkin.js';
import { calendarDateOf, instantInTzLabel, wallToInstant } from './tz.js';

export function eventStartsAt(ev: { tanggalMulai: Date; jamMulai: string | null }, tz: string): Date {
  const m = /^(\d{1,2}):(\d{2})/.exec(ev.jamMulai ?? '');
  const min = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  return wallToInstant(calendarDateOf(ev.tanggalMulai, tz), min, tz);
}

/** Waktu selesai event (hari terakhir + jamSelesai; tanpa jam → 23:59). */
export function eventEndsAt(
  ev: { tanggalMulai: Date; tanggalSelesai: Date | null; jamMulai: string | null; jamSelesai: string | null },
  tz: string,
): Date {
  const hm = (v: string | null) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(v ?? '');
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const start = hm(ev.jamMulai) ?? 0;
  let end = hm(ev.jamSelesai) ?? 24 * 60 - 1;
  if (!ev.tanggalSelesai && end <= start) end = 24 * 60 - 1;
  return wallToInstant(calendarDateOf(ev.tanggalSelesai ?? ev.tanggalMulai, tz), end, tz);
}

export const REGISTRATION_CLOSED_MESSAGE =
  'Pendaftaran online sudah ditutup karena event sudah dimulai. Silakan registrasi langsung (walk-in) di lokasi melalui petugas.';

/** Batas pendaftaran online event (mulai − registrasiTutupMenit; bawaan = saat mulai). */
export function eventRegistrationClosesAt(ev: { tanggalMulai: Date; jamMulai: string | null } & CheckinCfg, tz: string): Date {
  return registrationClosesAt(eventStartsAt(ev, tz), ev);
}

/** Batas batal tiket sendiri: saat mulai, atau batas pendaftaran bila diatur sesudah mulai. */
export function eventCancelClosesAt(ev: { tanggalMulai: Date; jamMulai: string | null } & CheckinCfg, tz: string): Date {
  const start = eventStartsAt(ev, tz);
  const reg = registrationClosesAt(start, ev);
  return reg > start ? reg : start;
}

type OnlineRegEvent = {
  tanggalMulai: Date;
  tanggalSelesai: Date | null;
  jamMulai: string | null;
  jamSelesai: string | null;
  tipeBayar?: string | null;
} & CheckinCfg;

/**
 * Batas daftar / memberi ONLINE (app & website) yang ditegakkan server.
 * - Event sukarela (NOMINAL_BEBAS): pemberian dibuka SELAMA periode event →
 *   tutup saat event SELESAI (atau batas pendaftaran bila diatur lebih lama).
 * - Event lain: batas pendaftaran biasa (saat mulai / registrasiTutupMenit).
 * Detail event mengirim nilai ini sebagai `registrationClosesAt`, sehingga app
 * semua versi (tombol "Beri" mati bila lewat registrationClosesAt) ikut benar
 * tanpa update.
 */
export function eventOnlineRegClosesAt(ev: OnlineRegEvent, tz: string): Date {
  const reg = eventRegistrationClosesAt(ev, tz);
  if (ev.tipeBayar !== 'NOMINAL_BEBAS') return reg;
  const end = eventEndsAt(ev, tz);
  return end > reg ? end : reg;
}

export const GIVING_CLOSED_MESSAGE =
  'Pemberian online untuk event ini sudah ditutup karena event sudah selesai.';

/**
 * Periode memberi event sukarela (NOMINAL_BEBAS): HANYA selama event berlangsung
 * — dibuka saat event mulai, ditutup saat event selesai (2026-12). null untuk
 * event lain. Berlaku untuk daftar+memberi pertama maupun "Beri lagi".
 */
export function eventGivingWindow(ev: OnlineRegEvent, tz: string): { opensAt: Date; closesAt: Date } | null {
  if (ev.tipeBayar !== 'NOMINAL_BEBAS') return null;
  return { opensAt: eventStartsAt(ev, tz), closesAt: eventOnlineRegClosesAt(ev, tz) };
}

/** Pesan penolakan bila sekarang di luar periode memberi; null = boleh / bukan event sukarela. */
export function givingWindowError(ev: OnlineRegEvent, tz: string, now: Date = new Date()): { code: string; message: string } | null {
  const w = eventGivingWindow(ev, tz);
  if (!w) return null;
  if (now < w.opensAt) {
    return {
      code: 'GIVING_NOT_OPEN',
      message: `Pemberian untuk event ini baru dibuka saat event dimulai (${instantInTzLabel(w.opensAt, tz)}).`,
    };
  }
  if (now >= w.closesAt) return { code: 'REGISTRATION_CLOSED', message: GIVING_CLOSED_MESSAGE };
  return null;
}

/** Pesan penolakan sesuai jenis event (pasangan eventOnlineRegClosesAt). */
export function onlineRegClosedMessage(ev: { tipeBayar?: string | null; modeEvent?: string | null } & CheckinCfg): string {
  if (ev.tipeBayar === 'NOMINAL_BEBAS') return GIVING_CLOSED_MESSAGE;
  // Event online (tanpa lokasi) tidak punya walk-in di lokasi (2026-12).
  if (ev.modeEvent === 'ONLINE') return onlineEventRegClosedMessage(ev);
  return registrationClosedMessage(ev);
}

/** Event ONLINE: tanpa ajakan walk-in di lokasi. */
export function onlineEventRegClosedMessage(cfg?: CheckinCfg | null): string {
  if (cfgRegCloseMin(cfg) === 0) return 'Pendaftaran online sudah ditutup karena event sudah dimulai.';
  return `Pendaftaran online sudah ditutup (batasnya ${regCloseRuleText(cfg, 'event')}).`;
}

export function registrationClosedMessage(cfg?: CheckinCfg | null): string {
  if (cfgRegCloseMin(cfg) === 0) return REGISTRATION_CLOSED_MESSAGE;
  return `Pendaftaran online sudah ditutup (batasnya ${regCloseRuleText(cfg, 'event')}). Silakan registrasi langsung (walk-in) di lokasi melalui petugas.`;
}
