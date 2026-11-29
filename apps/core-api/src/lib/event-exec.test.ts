import { describe, expect, it } from 'vitest';
import { buildEventMoney } from './event-exec.js';

describe('buildEventMoney', () => {
  const m = buildEventMoney(
    [
      { eventId: 'E', participationId: 'p1', nominal: 100_000, status: 'BAYAR', tambahan: false },
      { eventId: 'E', participationId: 'p1', nominal: 50_000, status: 'BAYAR', tambahan: true },
      { eventId: 'E', participationId: 'p2', nominal: 100_000, status: 'MENUNGGU_VERIFIKASI', tambahan: false },
    ],
    [
      // p1 sudah punya donasi utama → data lama diabaikan
      { eventId: 'E', participationId: 'p1', nominal: 100_000, status: 'BAYAR', paidAt: new Date() },
      { eventId: 'E', participationId: 'p3', nominal: 75_000, status: 'HADIR', paidAt: new Date() },
      { eventId: 'E', participationId: 'p4', nominal: 75_000, status: 'HADIR', paidAt: null },
      { eventId: 'F', participationId: 'p5', nominal: 20_000, status: 'MENUNGGU_VERIFIKASI', paidAt: null },
    ],
  );
  it('event E', () =>
    expect(m.get('E')).toEqual({ diterima: 175_000, donasiTambahan: 50_000, menunggu: 100_000, pembayar: 2, menungguOrang: 1 }));
  it('event F (data lama menunggu)', () => expect(m.get('F')).toEqual({ diterima: 0, donasiTambahan: 0, menunggu: 20_000, pembayar: 0, menungguOrang: 1 }));
});
