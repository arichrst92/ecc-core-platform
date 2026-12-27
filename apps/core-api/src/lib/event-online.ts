/**
 * Event online / hybrid (2026-12) — link acara online (Zoom, Meet, YouTube Live, …).
 *
 * Link (`EventOnline.url` + `info`) hanya dikirim ke jemaat bila status OPEN:
 *   1. visibilitas SEMUA, atau PESERTA & viewer terdaftar (diri/keluarga, bukan BATAL) / pelayan event
 *   2. sekarang di antara (mulai − bukaMenit) dan selesai
 *   3. event mencatat kehadiran (butuhKehadiran) → viewer / keluarganya sudah HADIR (self check-in dulu)
 *
 * App 2.5.2 membaca `online` (kartu "Gabung online"). App ≤ 2.5.1 & web lama → blok teks di
 * `deskripsi` (markdown) lewat `legacyOnlineBlock`.
 */
import { prisma } from '@ecc/database';
import { parseYoutubeStreamId } from '@ecc/shared-types';
import { eventEndsAt, eventStartsAt } from './event-time.js';
import { calendarDateOf, instantInTzLabel } from './tz.js';
import { type CheckinCfg, checkinBounds, hhmmToMin } from './self-checkin.js';

export type EventMode = 'OFFLINE' | 'ONLINE' | 'HYBRID';
export type OnlineStatus = 'OPEN' | 'NOT_YET' | 'ENDED' | 'NEED_CHECKIN' | 'LOCKED';

export interface OnlineView {
  mode: EventMode;
  status: OnlineStatus;
  /** Hanya bila status OPEN. */
  url: string | null;
  info: string | null;
  visibilitas: 'SEMUA' | 'PESERTA';
  opensAt: string;
  closesAt: string;
  /** Wajib self check-in sebelum link dibuka. */
  needCheckin: boolean;
  /** Belum terdaftar (diri / keluarga) padahal event wajib daftar → daftar dulu, baru self check-in. */
  needRegister: boolean;
  /** Kalimat siap tampil (website, app lama). */
  message: string;
  /** "Stream di app" (2026-12): ID video YouTube untuk pemutar di Els App — hanya bila OPEN. App ≤ 2.5.2 mengabaikan. */
  streamInApp: boolean;
  youtubeId: string | null;
}

type Ev = {
  id: string;
  modeEvent: string;
  tanggalMulai: Date;
  tanggalSelesai: Date | null;
  jamMulai: string | null;
  jamSelesai: string | null;
  butuhKehadiran: boolean;
  wajibDaftar?: boolean;
} & CheckinCfg;

export const isOnlineMode = (m: string | null | undefined) => m === 'ONLINE' || m === 'HYBRID';

export async function loadOnline(eventId: string) {
  return prisma.eventOnline.findUnique({ where: { eventId } });
}

/** Viewer (atau keluarganya) sudah HADIR di event ini. */
export async function familyCheckedIn(eventId: string, familyIds: string[]): Promise<boolean> {
  if (!familyIds.length) return false;
  const n = await prisma.eventParticipation.count({ where: { eventId, jemaatId: { in: familyIds }, status: 'HADIR' } });
  return n > 0;
}

export function buildOnlineView(
  ev: Ev,
  online: { url: string; info: string | null; visibilitas: string; bukaMenit: number; streamInApp?: boolean } | null,
  tz: string,
  viewer: { canSeePeserta: boolean; checkedIn: boolean; loggedIn: boolean; registered?: boolean },
  now: Date = new Date(),
): OnlineView | null {
  if (!isOnlineMode(ev.modeEvent) || !online) return null;
  const linkOpens = new Date(eventStartsAt(ev, tz).getTime() - online.bukaMenit * 60_000);
  const closesAt = eventEndsAt(ev, tz);
  const visibilitas = online.visibilitas === 'PESERTA' ? 'PESERTA' : 'SEMUA';
  const needCheckin = ev.butuhKehadiran;
  // Wajib check-in → link baru bisa dibuka saat self check-in sudah dibuka (jam yang ditampilkan ikut itu).
  let opensAt = linkOpens;
  if (needCheckin) {
    const sm = hhmmToMin(ev.jamMulai) ?? 0;
    let em = hhmmToMin(ev.jamSelesai) ?? 24 * 60 - 1;
    if (!ev.tanggalSelesai && em <= sm) em = 24 * 60 - 1;
    const b = checkinBounds(calendarDateOf(ev.tanggalMulai, tz), sm, calendarDateOf(ev.tanggalSelesai ?? ev.tanggalMulai, tz), em, tz, ev);
    if (b.opens > opensAt) opensAt = b.opens;
  }
  const needRegister = needCheckin && viewer.loggedIn && !viewer.checkedIn && viewer.registered === false && ev.wajibDaftar !== false;
  let status: OnlineStatus;
  let message: string;
  if (visibilitas === 'PESERTA' && !viewer.canSeePeserta) {
    status = 'LOCKED';
    message = 'Link acara online khusus peserta terdaftar. Daftar event ini untuk mendapatkannya.';
  } else if (now < opensAt) {
    status = 'NOT_YET';
    message = `Link acara online dibuka ${instantInTzLabel(opensAt, tz)}${needCheckin ? ', setelah self check-in' : ''}.`;
  } else if (now >= closesAt) {
    status = 'ENDED';
    message = 'Acara online sudah selesai.';
  } else if (needCheckin && !viewer.checkedIn) {
    status = 'NEED_CHECKIN';
    message = !viewer.loggedIn
      ? 'Masuk ke Els App, daftar, lalu lakukan self check-in untuk mendapatkan link acara online.'
      : needRegister
        ? 'Daftar event ini dulu, lalu lakukan self check-in — link acara online akan muncul.'
        : 'Lakukan self check-in dulu, lalu link acara online akan muncul.';
  } else {
    status = 'OPEN';
    message = 'Link acara online sudah dibuka.';
  }
  const open = status === 'OPEN';
  return {
    mode: ev.modeEvent as EventMode,
    status,
    url: open ? online.url : null,
    info: open ? online.info : null,
    visibilitas,
    opensAt: opensAt.toISOString(),
    closesAt: closesAt.toISOString(),
    needCheckin,
    needRegister,
    message,
    streamInApp: !!online.streamInApp,
    youtubeId: open && online.streamInApp ? parseYoutubeStreamId(online.url) : null,
  };
}

/** Blok markdown untuk app ≤ 2.5.1 (deskripsi event dirender markdown sejak 2.5.0). */
export function legacyOnlineBlock(v: OnlineView): string {
  const head = v.mode === 'HYBRID' ? '**Bisa diikuti online**' : '**Acara online**';
  if (v.status === 'OPEN') {
    return [`${head} — [Gabung online](${v.url})`, v.url!, v.info ? v.info : null].filter(Boolean).join('\n\n');
  }
  return `${head} — ${v.message} Perbarui Els App untuk tombol Gabung online.`;
}
