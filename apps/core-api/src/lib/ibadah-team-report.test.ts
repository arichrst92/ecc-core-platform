import { describe, expect, it } from 'vitest';
import { buildTeamReport } from './ibadah-team-report.js';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('buildTeamReport', () => {
  const occ = [
    { ibadahId: 'A', tanggal: '2026-11-01', total: 50 },
    { ibadahId: 'A', tanggal: '2026-11-08', total: 40 },
    { ibadahId: 'B', tanggal: '2026-11-08', total: 10 },
  ];
  const links = [
    {
      ibadahId: 'A',
      pelayananId: 'usher',
      pelayananNama: 'Usher',
      petugas: [
        { jemaatId: 'u1', namaLengkap: 'U1', role: 'Anggota', tanggalIbadah: null },
        { jemaatId: 'u2', namaLengkap: 'U2', role: 'Anggota', tanggalIbadah: null },
        // 8 Nov: diganti u3 saja
        { jemaatId: 'u3', namaLengkap: 'U3', role: 'Anggota', tanggalIbadah: d('2026-11-08') },
      ],
    },
    { ibadahId: 'A', pelayananId: 'doa', pelayananNama: 'Doa', petugas: [] },
  ];
  const attended = new Set(['2026-11-01|u1', '2026-11-08|u3']);
  const r = buildTeamReport(occ, links, attended, 100);

  it('ringkasan', () => {
    expect(r.tim).toBe(2);
    expect(r.petugas).toBe(3);
    expect(r.tugas).toBe(3); // 2 (1 Nov) + 1 (8 Nov, khusus tanggal)
    expect(r.pertemuan).toBe(2); // ibadah B tanpa tim
    expect(r.hadir).toBe(3); // pelayan selalu dihitung hadir
    expect(r.persenHadir).toBe(100);
    expect(r.kehadiranPetugas).toBe(2); // yang juga check-in
    expect(r.pelayanTanpaCheckin).toBe(1); // u2 (1 Nov)
    expect(r.totalDiLokasi).toBe(101);
    expect(r.jemaatPerPetugas).toBe(32.7); // (100 - 2) / 3
  });
  it('per pelayanan & pertemuan kosong', () => {
    const doa = r.perPelayanan.find((p) => p.pelayananId === 'doa')!;
    expect(doa.kosong).toBe(2);
    expect(doa.tugas).toBe(0);
    const usher = r.perPelayanan.find((p) => p.pelayananId === 'usher')!;
    expect(usher.perPertemuan).toBe(1.5);
  });
  it('per ibadah', () => expect(r.perIbadah.A).toEqual({ tugas: 3, pertemuan: 2, perPertemuan: 1.5 }));
  it('per pekan (label hari Minggu) & per pertemuan', () => {
    expect(r.perMinggu.weeks).toEqual(['2026-11-01', '2026-11-08']);
    expect(r.perMinggu.rows[0]!.cells['2026-11-01']).toEqual({ pelayan: 2, hadir: 2 });
    expect(r.perMinggu.rows[0]!.cells['2026-11-08']).toEqual({ pelayan: 1, hadir: 1 });
    expect(r.perMinggu.totalPerWeek).toEqual({ '2026-11-01': 2, '2026-11-08': 1 });
  });
  it('total per pekan = orang berbeda di semua ibadah', () => {
    const two = buildTeamReport(
      [
        { ibadahId: 'A', tanggal: '2026-11-08', total: 10 },
        { ibadahId: 'B', tanggal: '2026-11-08', total: 10 },
      ],
      [
        { ibadahId: 'A', pelayananId: 'usher', pelayananNama: 'Usher', petugas: [{ jemaatId: 'x', namaLengkap: 'X', role: 'A', tanggalIbadah: null }] },
        { ibadahId: 'B', pelayananId: 'usher', pelayananNama: 'Usher', petugas: [{ jemaatId: 'x', namaLengkap: 'X', role: 'A', tanggalIbadah: null }] },
      ],
      new Set(),
      20,
    );
    expect(two.perMinggu.totalPerWeek['2026-11-08']).toBe(1);
    expect(two.tugas).toBe(2);
    expect(two.petugas).toBe(1);
    expect(two.totalDiLokasi).toBe(21);
    expect(r.perPertemuanMap['A|2026-11-08']).toEqual({ pelayan: 1, hadir: 1 });
  });
});
