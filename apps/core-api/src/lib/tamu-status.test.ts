import { describe, expect, it } from 'vitest';
import { appTamuStatus, effectiveTamuStatus, normTamuStatus } from './tamu-status.js';

describe('effectiveTamuStatus', () => {
  it('default diundang', () => expect(effectiveTamuStatus({ stored: null, isTamu: true, hasAttended: false })).toBe('DIUNDANG'));
  it('hadir → terlibat otomatis', () => expect(effectiveTamuStatus({ stored: 'DIUNDANG', isTamu: true, hasAttended: true })).toBe('TERLIBAT'));
  it('follow-up admin tetap', () => expect(effectiveTamuStatus({ stored: 'FOLLOWUP', isTamu: true, hasAttended: true })).toBe('FOLLOWUP'));
  it('sudah daftar Els App → terdaftar', () => expect(effectiveTamuStatus({ stored: 'DIUNDANG', isTamu: false, hasAttended: false })).toBe('TERDAFTAR'));
  it('admin set terdaftar', () => expect(effectiveTamuStatus({ stored: 'TERDAFTAR', isTamu: true, hasAttended: false })).toBe('TERDAFTAR'));
  it('nilai aneh → diundang', () => expect(normTamuStatus('XYZ')).toBe('DIUNDANG'));
  it('tidak tergabung tetap walau hadir', () =>
    expect(effectiveTamuStatus({ stored: 'TIDAK_TERGABUNG', isTamu: true, hasAttended: true })).toBe('TIDAK_TERGABUNG'));
  it('tidak tergabung lalu daftar Els App → terdaftar', () =>
    expect(effectiveTamuStatus({ stored: 'TIDAK_TERGABUNG', isTamu: false, hasAttended: true })).toBe('TERDAFTAR'));
  it('app lama menerima status yang dikenal', () => {
    const r = appTamuStatus('TIDAK_TERGABUNG', true);
    expect(r.status).toBe('TERLIBAT');
    expect(r.statusAsli).toBe('TIDAK_TERGABUNG');
    expect(r.statusLabel).toBe('Tidak tergabung di ECC');
    expect(appTamuStatus('FOLLOWUP', false).status).toBe('FOLLOWUP');
  });
});
