import { describe, expect, it } from 'vitest';
import { classifyRetention } from './ibadah-exec.js';

const to = new Date('2026-11-29T00:00:00.000Z');
const r = (jemaatId: string, tanggal: string) => ({ jemaatId, tanggal, ibadahId: 'A' });

describe('classifyRetention', () => {
  const rows = [
    // a: rutin (3x di jendela dasar) lalu tidak hadir 4 minggu → mulai jarang
    r('a', '2026-09-06'), r('a', '2026-09-13'), r('a', '2026-09-20'),
    // b: rutin & masih hadir
    r('b', '2026-09-06'), r('b', '2026-09-13'), r('b', '2026-10-04'), r('b', '2026-11-22'),
    // c: hanya 2x → belum dianggap rutin
    r('c', '2026-09-06'), r('c', '2026-09-13'),
    // d: di luar jendela (terlalu lama)
    r('d', '2026-07-01'), r('d', '2026-07-08'), r('d', '2026-07-15'),
  ];
  const c = classifyRetention(rows, to);
  it('jendela', () => {
    expect(c.recentFrom).toBe('2026-11-02');
    expect(c.baseFrom).toBe('2026-08-10');
  });
  it('rutin & mulai jarang', () => {
    expect(c.rutin).toBe(2);
    expect(c.tetapHadir).toBe(1);
    expect(c.mulaiJarang.map((m) => m.jemaatId)).toEqual(['a']);
    expect(c.mulaiJarang[0]!.terakhir).toBe('2026-09-20');
  });
});
