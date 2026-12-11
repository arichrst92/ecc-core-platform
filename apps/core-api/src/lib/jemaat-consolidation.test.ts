import { describe, it, expect } from 'vitest';
import {
  buildIndex,
  diffField,
  majority,
  matchRow,
  normalizeName,
  nameSimilarity,
  parseStructureSheet,
  similarNames,
  normalizePhone,
  parseSheetRows,
  suggestPelayanan,
  suggestJourneyStep,
  journeyStepsToGrant,
  type JemaatLite,
  type SheetRow,
} from './jemaat-consolidation.js';

const J = (o: Partial<JemaatLite> & { id: string; namaLengkap: string }): JemaatLite => ({
  kode: null,
  email: null,
  noHp: null,
  alamat: null,
  statusPernikahan: null,
  tanggalBergabungGereja: null,
  tanggalLahir: null,
  jenisKelamin: null,
  cabangId: 'jkt',
  cabangNama: 'ECC Jakarta',
  ...o,
});

const row = (o: Partial<SheetRow>): SheetRow => ({
  rowNo: 2,
  kode: null,
  nama: 'X',
  noHp: null,
  email: null,
  alamat: null,
  cabang: 'ECC Jakarta',
  area: null,
  zoneLeader: null,
  homecell: null,
  homeLeader: null,
  ministry: null,
  peran: null,
  penugasan: null,
  statusPernikahan: null,
  tanggalBergabungGereja: null,
  username: null,
  spiritualJourney: null,
  tanggalLahir: null,
  jenisKelamin: null,
  ayah: null,
  ibu: null,
  wali: null,
  ...o,
});

describe('normalisasi', () => {
  it('no HP → +62', () => {
    expect(normalizePhone('0818439626')).toBe('+62818439626');
    expect(normalizePhone(6282127081588)).toBe('+6282127081588');
    expect(normalizePhone('+62 812-345-6789')).toBe('+628123456789');
    expect(normalizePhone('812345678')).toBe('+62812345678');
    expect(normalizePhone('123')).toBe(null);
    expect(normalizePhone(null)).toBe(null);
  });

  it('nama: gelar Ps. dibuang, (Vacant) = null', () => {
    expect(normalizeName('Ps. Yudih  Saamena')).toBe('yudih saamena');
    expect(normalizeName('(Vacant)')).toBe(null);
  });
});

describe('parseSheetRows', () => {
  const rows = [
    ['Kode', 'Nama Lengkap', 'No HP', 'Email', 'Homecell Area', 'Zone Leader', 'Homecell', 'Status', 'Tanggal Bergabung'],
    ['abc12345', ' Budi ', '0812345678', 'BUDI@X.COM', 'profam', '(Vacant)', 'south 1', 'Sudah Menikah', 44766],
    [null, 'Ani', null, 'ani@x.com', null, null, null, 'Aktif', null],
    [null, null, null, null, null, null, null, null, null],
  ];
  const { rows: out, missingColumns } = parseSheetRows(rows);

  it('baris tanpa nama di-skip, rowNo = nomor baris Excel', () => {
    expect(out.length).toBe(2);
    expect(out[0]!.rowNo).toBe(2);
    expect(missingColumns).toEqual([]);
  });

  it('normalisasi nilai', () => {
    expect(out[0]).toMatchObject({
      kode: 'ABC12345',
      nama: 'Budi',
      noHp: '+62812345678',
      email: 'budi@x.com',
      area: 'PROFAM',
      zoneLeader: null,
      homecell: 'SOUTH 1',
      statusPernikahan: 'Sudah Menikah',
      tanggalBergabungGereja: '2022-07-24',
    });
  });

  it('Status Aktif/Nonaktif (export portal) tidak dianggap status nikah', () => {
    expect(out[1]!.statusPernikahan).toBe(null);
  });

  it('kolom wajib hilang dilaporkan', () => {
    expect(parseSheetRows([['Foo']]).missingColumns).toEqual(['Nama Lengkap', 'Email / No HP']);
  });
});

describe('matchRow', () => {
  const ix = buildIndex([
    J({ id: 'a', namaLengkap: 'Budi', email: 'budi@x.com', noHp: '+62812345678', kode: 'ABC12345' }),
    J({ id: 'b', namaLengkap: 'Citra', email: 'citra@x.com', noHp: '+62899999999' }),
    J({ id: 'c', namaLengkap: 'Dewi', cabangId: 'bdg' }),
    J({ id: 'd', namaLengkap: 'Dewi' }),
  ]);

  it('MATCHED kalau semua kunci menunjuk orang yang sama', () => {
    const r = matchRow(row({ email: 'budi@x.com', noHp: '+62812345678', kode: 'ABC12345' }), ix);
    expect(r.status).toBe('MATCHED');
    expect(r.jemaatId).toBe('a');
    expect(r.candidates[0]!.via.sort()).toEqual(['email', 'hp', 'kode']);
  });

  it('CONFLICT kalau email & HP menunjuk orang berbeda', () => {
    const r = matchRow(row({ email: 'budi@x.com', noHp: '+62899999999' }), ix);
    expect(r.status).toBe('CONFLICT');
    expect(r.candidates.map((c) => c.id).sort()).toEqual(['a', 'b']);
  });

  it('NAME_ONLY: kandidat cabang yang sama diurutkan duluan', () => {
    const r = matchRow(row({ nama: 'dewi', email: 'baru@x.com' }), ix, 'jkt');
    expect(r.status).toBe('NAME_ONLY');
    expect(r.candidates[0]!.id).toBe('d');
  });

  it('NOT_FOUND', () => {
    expect(matchRow(row({ nama: 'Orang Baru', email: 'z@x.com' }), ix).status).toBe('NOT_FOUND');
  });
});

describe('diffField', () => {
  it('none / fill / same / differ', () => {
    expect(diffField('alamat', null, 'Jl. A')).toBe('none');
    expect(diffField('alamat', 'Jl. A', null)).toBe('fill');
    expect(diffField('alamat', 'jl.  a', 'Jl. A')).toBe('same');
    expect(diffField('alamat', 'Jl. B', 'Jl. A')).toBe('differ');
    expect(diffField('noHp', '0812345678', '+62812345678')).toBe('same');
    expect(diffField('tanggalBergabungGereja', '2022-07-24', '2022-07-24T00:00:00.000Z')).toBe('same');
  });
});

describe('struktur', () => {
  it('majority mengabaikan null', () => {
    expect(majority(['A', null, 'B', 'A'])).toBe('A');
    expect(majority([null])).toBe(null);
  });

  it('suggestPelayanan pakai sinonim lalu nama persis', () => {
    const p = [
      { id: 'w', nama: 'Worship' },
      { id: 'c', nama: 'Children Ministry' },
    ];
    expect(suggestPelayanan('WORSHIP', p)).toBe('w');
    expect(suggestPelayanan('CKIDS MINSITER', p)).toBe('c');
    expect(suggestPelayanan('CMP', p)).toBe(null);
  });
});

describe('spiritual journey', () => {
  const steps = [
    { id: 's1', judul: 'Connect', roleId: 'r1', subRoleId: null, subRoleStatusId: null },
    { id: 's2', judul: 'Grow', roleId: 'r2', subRoleId: 'sr2', subRoleStatusId: null },
    { id: 's3', judul: 'Expand', roleId: 'r3', subRoleId: null, subRoleStatusId: 'st3' },
    { id: 's4', judul: 'Lead & Multiply', roleId: 'r4', subRoleId: null, subRoleStatusId: null },
  ];

  it('mencocokkan nilai sheet ke tahap', () => {
    expect(suggestJourneyStep('Expand', steps)).toBe('s3');
    expect(suggestJourneyStep('  EXPAND ', steps)).toBe('s3');
    expect(suggestJourneyStep('3', steps)).toBe('s3');
    expect(suggestJourneyStep('Tahap 2', steps)).toBe('s2');
    expect(suggestJourneyStep('lead and multiply', steps)).toBe(null);
    expect(suggestJourneyStep('Lead', steps)).toBe('s4');
    expect(suggestJourneyStep('Lainnya', steps)).toBe(null);
  });

  it('memberi tahap target + semua tahap sebelumnya yang belum dipenuhi', () => {
    const held = [{ roleId: 'r2', subRoleId: 'sr2', subRoleStatusId: null }];
    expect(journeyStepsToGrant(steps, 2, held).map((s) => s.id)).toEqual(['s1', 's3']);
    expect(journeyStepsToGrant(steps, 0, []).map((s) => s.id)).toEqual(['s1']);
    // Jemaat A: "Expand" tanpa role apa pun → Connect, Grow, Expand semua diberikan.
    expect(journeyStepsToGrant(steps, 2, []).map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(journeyStepsToGrant(steps, -1, []).map((s) => s.id)).toEqual([]);
    // Status wajib: role sama tanpa status belum memenuhi tahap 3.
    expect(journeyStepsToGrant(steps, 2, [...held, { roleId: 'r1', subRoleId: 'x', subRoleStatusId: null }, { roleId: 'r3', subRoleId: 'y', subRoleStatusId: null }]).map((s) => s.id)).toEqual(['s3']);
  });

  it('membaca kolom Spiritual Journey', () => {
    const { rows } = parseSheetRows([
      ['Nama Lengkap', 'No HP', 'Spiritual Journey'],
      ['Budi', '0812345678', 'Expand'],
    ]);
    expect(rows[0]!.spiritualJourney).toBe('Expand');
  });
});

import { splitMinistries } from './jemaat-consolidation.js';
describe('splitMinistries', () => {
  it('memecah beberapa ministry dalam satu sel', () => {
    expect(splitMinistries('Worship, Multimedia')).toEqual(['WORSHIP', 'MULTIMEDIA']);
    expect(splitMinistries('Usher / CKids')).toEqual(['USHER', 'CKIDS']);
    expect(splitMinistries('worship; doa ; WORSHIP')).toEqual(['WORSHIP', 'DOA']);
    expect(splitMinistries('Worship\nMultimedia')).toEqual(['WORSHIP', 'MULTIMEDIA']);
  });
  it('tidak memecah nama yang memakai & / dan', () => {
    expect(splitMinistries('Praise & Worship')).toEqual(['PRAISE & WORSHIP']);
    expect(splitMinistries('Doa dan Syafaat')).toEqual(['DOA DAN SYAFAAT']);
  });
});

import { birthDate, dateOnly, normalizeGender, personKeys } from './jemaat-consolidation.js';
describe('tanggal lahir, jenis kelamin, orang tua / wali', () => {
  it('format tanggal Excel & Indonesia', () => {
    expect(dateOnly('2005-03-07')).toBe('2005-03-07');
    expect(dateOnly('07/03/2005')).toBe('2005-03-07');
    expect(dateOnly('7-3-2005')).toBe('2005-03-07');
    expect(dateOnly('31/02/2005')).toBe(null);
    expect(dateOnly(38418)).toBe('2005-03-07');
    expect(birthDate('01/01/2999')).toBe(null);
  });
  it('jenis kelamin', () => {
    expect(normalizeGender('Laki-laki')).toBe('L');
    expect(normalizeGender('P')).toBe('P');
    expect(normalizeGender('Wanita')).toBe('P');
    expect(normalizeGender('?')).toBe(null);
  });
  it('membaca kolom ayah / ibu / wali', () => {
    const { rows } = parseSheetRows([
      ['Nama Lengkap', 'No HP', 'Tanggal Lahir', 'Jenis Kelamin', 'Nama Ayah', 'Email Ayah', 'No HP Ayah', 'Nama Ibu', 'Email Ibu', 'No HP Ibu', 'Nama Wali', 'Email Wali', 'No HP Wali', 'Spiritual Journey'],
      ['Kevin', '', '15/08/2015', 'L', 'Budi', 'BUDI@x.com', '0812-1111-2222', 'Sari', '', '08123334444', '', '', '', 'Expand'],
    ]);
    const r = rows[0]!;
    expect(r.tanggalLahir).toBe('2015-08-15');
    expect(r.jenisKelamin).toBe('L');
    expect(r.ayah).toEqual({ nama: 'Budi', email: 'budi@x.com', noHp: '+6281211112222' });
    expect(r.ibu).toEqual({ nama: 'Sari', email: null, noHp: '+628123334444' });
    expect(r.wali).toBe(null);
    expect(r.spiritualJourney).toBe('Expand');
  });
  it('mencari orang tua tanpa menunjuk anak sendiri', () => {
    // Nomor anak = nomor ayah (sering di data Shiftsoft).
    const ix = buildIndex([J({ id: 'anak', namaLengkap: 'Kevin', noHp: '+6281211112222' })]);
    const m = matchRow({ kode: null, nama: 'Budi', email: null, noHp: '+6281211112222' }, ix, 'jkt', new Set(['anak']));
    expect(m.status).toBe('NOT_FOUND');
  });
  it('kunci orang (hindari jemaat ganda)', () => {
    expect(personKeys({ namaLengkap: 'Budi', noHp: '0812-1111-2222' })).toEqual(['hp:+6281211112222']);
    expect(personKeys({ namaLengkap: 'Ps. Budi  S' })).toEqual(['nm:budi s']);
  });
});

describe('kemiripan nama leader', () => {
  it('abaikan sapaan & cocokkan awalan / salah ketik', () => {
    expect(nameSimilarity('Ko Andi', 'Andi Setiawan')).toBeGreaterThanOrEqual(0.8);
    expect(nameSimilarity('Pak Budi S.', 'Budi Santoso')).toBeGreaterThanOrEqual(0.8);
    expect(nameSimilarity('Jonathan Wijaya', 'Jonatan Wijaya')).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity('Andi', 'Rina Kusuma')).toBeLessThan(0.6);
  });
  it('similarNames mengurutkan skor tertinggi dulu', () => {
    const ix = buildIndex([
      J({ id: '1', namaLengkap: 'Andi Setiawan' }),
      J({ id: '2', namaLengkap: 'Rina Kusuma' }),
      J({ id: '3', namaLengkap: 'Andika Pratama' }),
    ]);
    const r = similarNames(ix, 'Ko Andi Setiawan');
    expect(r[0]?.id).toBe('1');
    expect(r.some((x) => x.id === '2')).toBe(false);
  });
});

describe('sheet struktur homecell', () => {
  it('parse zona, homecell, leader & usia', () => {
    const r = parseStructureSheet([
      ['NO', 'AREA', 'NAMA AREA PASTOR', 'ZONA', 'NAMA ZONE LEADER', 'HC Code', 'NAMA HOMECELL', 'NAMA HOME LEADER', null, 'HOMECELL', 'JENIS HOMECELL'],
      [1, 'Bridge Teens 1', 'Catharine C', 'Bridge Teens 1.1', 'Catharine C', 'Teens 1.1.1', 'Teens 1.1.1A1', 'Cleon  Nicholas ', null, 'A1', '3-10 tahun'],
      [2, 'Bridge Teens 1', 'Catharine C', 'Bridge Teens 1.2', null, 'Teens 1.2.1', 'Teens 1.2.1B', null, null, 'B', null],
      [3, null, null, null, null, null, null, null, null, null, null],
    ]);
    expect(r.ok).toBe(true);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ zona: 'Bridge Teens 1.1', homecell: 'Teens 1.1.1A1', homeLeader: 'Cleon Nicholas', usiaMin: 3, usiaMax: 10 });
    expect(r.rows[1]!.zoneLeader).toBeNull();
  });
  it('bukan sheet struktur', () => {
    expect(parseStructureSheet([['Nama Lengkap', 'No HP']]).ok).toBe(false);
  });
});

import { suggestPelayananRole, guessPeranLevel, splitPenugasan } from './jemaat-consolidation.js';
describe('ministry + peran + penugasan', () => {
  it('menggabungkan kolom Pelayanan / Pelayanan 1..3 dan membaca Role & Penugasan', () => {
    const { rows } = parseSheetRows([
      ['Role', 'Nama Lengkap', 'Pelayanan', 'Pelayanan 1', 'Pelayanan 2', 'Pelayanan 3', 'Penugasan', 'No HP', 'Cabang'],
      ['Head Departement', 'Ari', 'Service Management;Children Ministry;', 'Service Management', 'Children Ministry', null, ' EO; Usher', 821041348486, 'ECC Malang'],
      ['Member', 'Rudy', 'Worship; Building;', 'Worship', ' Building', null, null, '0812 3456 789', 'ECC Malang'],
    ]);
    expect(rows[0]!.ministry).toBe('SERVICE MANAGEMENT; CHILDREN MINISTRY');
    expect(rows[0]!.peran).toBe('Head Departement');
    expect(rows[0]!.penugasan).toBe('EO; Usher');
    expect(rows[0]!.noHp).toBe('+62821041348486');
    expect(rows[1]!.ministry).toBe('WORSHIP; BUILDING');
    expect(rows[1]!.noHp).toBe('+628123456789');
  });
  it('kolom Role export jemaat (ada Level Pelayanan Tertinggi) tidak dianggap peran', () => {
    const { rows } = parseSheetRows([
      ['Nama Lengkap', 'No HP', 'Role', 'Ministry', 'Level Pelayanan Tertinggi'],
      ['Ari', '0812345678', 'Jemaat', 'Worship', '0'],
    ]);
    expect(rows[0]!.peran).toBeNull();
  });
  it('mencocokkan peran', () => {
    const roles = [
      { id: 'a', nama: 'Anggota' },
      { id: 'l', nama: 'Leader' },
      { id: 'h', nama: 'Head Department' },
    ];
    expect(suggestPelayananRole('Member', roles)).toBe('a');
    expect(suggestPelayananRole('Head Departement', roles)).toBe('h');
    expect(suggestPelayananRole('Supervisor', roles)).toBeNull();
    expect(guessPeranLevel('Head Division')).toBe(30);
    expect(guessPeranLevel('Supervisor')).toBe(10);
    expect(splitPenugasan(' EO; usher;EO')).toEqual(['EO', 'usher']);
  });
});
