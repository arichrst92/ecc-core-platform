import { describe, expect, it } from 'vitest';
import { eventOnlineRegClosesAt, eventRegistrationClosesAt, onlineRegClosedMessage, GIVING_CLOSED_MESSAGE } from './event-time.js';

const TZ = 'Asia/Jakarta';
const base = {
  tanggalMulai: new Date('2026-12-06T00:00:00Z'),
  tanggalSelesai: null as Date | null,
  jamMulai: '09:00',
  jamSelesai: '12:00',
};

describe('eventOnlineRegClosesAt', () => {
  it('event berbayar biasa: tutup saat mulai', () => {
    const ev = { ...base, tipeBayar: 'NOMINAL_TETAP' };
    expect(eventOnlineRegClosesAt(ev, TZ).toISOString()).toBe(eventRegistrationClosesAt(ev, TZ).toISOString());
    expect(eventOnlineRegClosesAt(ev, TZ).toISOString()).toBe('2026-12-06T02:00:00.000Z'); // 09:00 WIB
  });

  it('event sukarela: tombol Beri aktif selama event → tutup saat selesai', () => {
    const ev = { ...base, tipeBayar: 'NOMINAL_BEBAS' };
    expect(eventOnlineRegClosesAt(ev, TZ).toISOString()).toBe('2026-12-06T05:00:00.000Z'); // 12:00 WIB
  });

  it('event sukarela beberapa hari tanpa jam selesai: sampai 23:59 hari terakhir', () => {
    const ev = { ...base, jamSelesai: null, tanggalSelesai: new Date('2026-12-08T00:00:00Z'), tipeBayar: 'NOMINAL_BEBAS' };
    expect(eventOnlineRegClosesAt(ev, TZ).toISOString()).toBe('2026-12-08T16:59:00.000Z');
  });

  it('pesan penolakan sesuai jenis event', () => {
    expect(onlineRegClosedMessage({ tipeBayar: 'NOMINAL_BEBAS' })).toBe(GIVING_CLOSED_MESSAGE);
    expect(onlineRegClosedMessage({ tipeBayar: 'GRATIS' })).toMatch(/Pendaftaran online sudah ditutup/);
  });
});
