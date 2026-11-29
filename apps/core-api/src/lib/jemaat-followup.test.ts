import { describe, expect, it } from 'vitest';
import { followupLevel } from './jemaat-followup.js';

describe('followupLevel', () => {
  it('belum rutin → tidak', () => expect(followupLevel(40, 2)).toBeNull());
  it('baru 3 minggu → tidak', () => expect(followupLevel(21, 8)).toBeNull());
  it('4–7 minggu → mulai jarang', () => {
    expect(followupLevel(28, 3)).toBe('MULAI_JARANG');
    expect(followupLevel(55, 6)).toBe('MULAI_JARANG');
  });
  it('8–26 minggu → lama', () => {
    expect(followupLevel(56, 3)).toBe('LAMA');
    expect(followupLevel(182, 10)).toBe('LAMA');
  });
  it('lebih dari 26 minggu → tidak dimasukkan', () => expect(followupLevel(183, 10)).toBeNull());
});
