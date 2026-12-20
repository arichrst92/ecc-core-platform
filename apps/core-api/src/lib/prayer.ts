/**
 * Prayer Request ("Doa") — helper bersama (me + admin).
 *
 * Status tampilan: TERJAWAB jika terjawabAt terisi, selain itu status petugas.
 * Petugas doa = jemaat dengan JemaatRole aktif yang cocok dengan salah satu
 * baris PrayerPetugasRole (subRoleId NULL = semua sub-role role tsb).
 */
import { prisma, type Prisma } from '@ecc/database';
import {
  PRAYER_KATEGORI_LABEL,
  type PrayerDisplayStatus,
  type PrayerKategori,
} from '@ecc/shared-types';
import { createNotification } from './notification.js';
import { sendWaIfEnabled } from './wa-notif.js';
import { voiceNoteOf } from './prayer-voice.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function displayStatus(r: { status: string; terjawabAt: Date | null }): PrayerDisplayStatus {
  return r.terjawabAt ? 'TERJAWAB' : (r.status as PrayerDisplayStatus);
}

export function kategoriLabel(k: string): string {
  return PRAYER_KATEGORI_LABEL[k as PrayerKategori]?.id ?? k;
}

/** Where-filter untuk status tampilan (eksklusif: TERJAWAB menimpa status). */
export function statusWhere(s: string | undefined): Prisma.PrayerRequestWhereInput {
  if (s === 'TERJAWAB') return { terjawabAt: { not: null } };
  if (s === 'BARU' || s === 'DITUGASKAN' || s === 'SUDAH_DIDOAKAN') return { status: s, terjawabAt: null };
  return {};
}

/** JemaatRole where untuk role petugas yang dikonfigurasi. null = belum ada role. */
export async function petugasRoleWhere(): Promise<Prisma.JemaatRoleWhereInput | null> {
  const cfg = await prisma.prayerPetugasRole.findMany({ select: { roleId: true, subRoleId: true } });
  if (cfg.length === 0) return null;
  return {
    isActive: true,
    OR: cfg.map((c) => (c.subRoleId ? { roleId: c.roleId, subRoleId: c.subRoleId } : { roleId: c.roleId })),
  };
}

/** JemaatPelayanan where untuk ministry petugas yang dikonfigurasi. null = belum ada ministry. */
export async function petugasPelayananWhere(): Promise<Prisma.JemaatPelayananWhereInput | null> {
  const cfg = await prisma.prayerPetugasPelayanan.findMany({ select: { pelayananId: true, pelayananRoleId: true } });
  if (cfg.length === 0) return null;
  return {
    isActive: true,
    OR: cfg.map((c) =>
      c.pelayananRoleId ? { pelayananId: c.pelayananId, pelayananRoleId: c.pelayananRoleId } : { pelayananId: c.pelayananId },
    ),
  };
}

/**
 * Jemaat where untuk petugas doa: punya role ATAU ikut ministry yang
 * dikonfigurasi. null = belum dikonfigurasi sama sekali.
 */
export async function petugasJemaatWhere(): Promise<{
  where: Prisma.JemaatWhereInput;
  roleWhere: Prisma.JemaatRoleWhereInput | null;
  pelayananWhere: Prisma.JemaatPelayananWhereInput | null;
} | null> {
  const [roleWhere, pelayananWhere] = await Promise.all([petugasRoleWhere(), petugasPelayananWhere()]);
  if (!roleWhere && !pelayananWhere) return null;
  const or: Prisma.JemaatWhereInput[] = [];
  if (roleWhere) or.push({ jemaatRoles: { some: roleWhere } });
  if (pelayananWhere) or.push({ jemaatPelayanan: { some: pelayananWhere } });
  return { where: { OR: or }, roleWhere, pelayananWhere };
}

export async function isPetugasDoa(jemaatId: string): Promise<boolean> {
  const w = await petugasJemaatWhere();
  if (!w) return false;
  const n = await prisma.jemaat.count({ where: { id: jemaatId, ...w.where } });
  return n > 0;
}

export const prayerPersonSelect = { id: true, namaLengkap: true, fotoUrl: true } as const;

/** Select untuk tampilan pengirim (app) — nama petugas tidak ditampilkan. */
export const mineSelect = {
  id: true,
  kategori: true,
  untuk: true,
  untukNama: true,
  untukJemaatId: true,
  untukJemaat: { select: { id: true, namaLengkap: true } },
  isi: true,
  isAnonim: true,
  status: true,
  assignedAt: true,
  didoakanAt: true,
  catatanPetugas: true,
  terjawabAt: true,
  kesaksian: true,
  pendoaVoiceFile: true,
  pendoaVoiceMime: true,
  pendoaVoiceDurasi: true,
  pendoaVoiceAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PrayerRequestSelect;

type MineRow = Prisma.PrayerRequestGetPayload<{ select: typeof mineSelect }>;

/**
 * `base` = host API untuk URL putar voice note. `legacyVoiceNote` = klien yang
 * belum bisa memutar voice note (app ≤ 2.5.1) → keterangan di `catatanPetugas`
 * (catatan pendoa yang sudah tampil ke jemaat di app lama).
 * `voiceNote` = voice note PENDOA untuk jemaat (2026-12).
 */
export function serializeMine(r: MineRow, base: string, legacyVoiceNote = false) {
  const status = displayStatus(r);
  const { pendoaVoiceFile, pendoaVoiceMime, pendoaVoiceDurasi, pendoaVoiceAt, ...rest } = r;
  const legacyHint = '[Pendoa mengirim voice note untuk Anda — perbarui Els App untuk mendengarkan]';
  return {
    ...rest,
    catatanPetugas:
      legacyVoiceNote && pendoaVoiceFile ? [r.catatanPetugas, legacyHint].filter(Boolean).join('\n\n') : r.catatanPetugas,
    voiceNote: voiceNoteOf({ id: r.id, voiceFile: pendoaVoiceFile, voiceMime: pendoaVoiceMime, voiceDurasi: pendoaVoiceDurasi }, base),
    voiceNoteAt: pendoaVoiceAt,
    untukNama: r.untukNama ?? r.untukJemaat?.namaLengkap ?? null,
    displayStatus: status,
    canEdit: !r.terjawabAt && (r.status === 'BARU' || r.status === 'DITUGASKAN'),
  };
}

/** Select untuk petugas (app) — pengirim disembunyikan bila anonim. */
export const assignedSelect = {
  ...mineSelect,
  petugasId: true,
  jemaat: { select: { ...prayerPersonSelect, noHp: true, noHpKontak: true } },
  cabang: { select: { id: true, nama: true } },
} satisfies Prisma.PrayerRequestSelect;

type AssignedRow = Prisma.PrayerRequestGetPayload<{ select: typeof assignedSelect }>;

export function serializeAssigned(r: AssignedRow, base: string, legacyVoiceNote = false) {
  const { jemaat, ...rest } = r;
  const { noHp, noHpKontak, ...person } = jemaat;
  return {
    // Keterangan app lama ditujukan ke jemaat peminta, bukan pendoa.
    ...serializeMine(rest, base, false && legacyVoiceNote),
    canEdit: false,
    // Anonim → identitas & nomor WA tidak dikirim ke petugas.
    pengirim: r.isAnonim ? null : person,
    waNumber: r.isAnonim ? null : waDigits(noHp ?? noHpKontak),
    cabang: r.cabang,
  };
}

/** Nomor untuk wa.me (digit saja, awalan negara). null bila kosong / tidak valid. */
export function waDigits(no: string | null | undefined): string | null {
  if (!no) return null;
  let d = no.replace(/\D/g, '');
  if (d.startsWith('0')) d = `62${d.slice(1)}`;
  return d.length >= 9 ? d : null;
}

/** Notif in-app + WA ke petugas saat ditugaskan. */
export async function notifyAssigned(prayerId: string) {
  const p = await prisma.prayerRequest.findUnique({
    where: { id: prayerId },
    select: {
      id: true,
      kategori: true,
      isi: true,
      isAnonim: true,
      jemaat: { select: { namaLengkap: true } },
      petugas: { select: { id: true, namaLengkap: true, noHp: true } },
    },
  });
  if (!p?.petugas) return;
  const pengirim = p.isAnonim ? 'Anonim' : p.jemaat.namaLengkap;
  const kategori = kategoriLabel(p.kategori);
  void createNotification({
    jemaatId: p.petugas.id,
    type: 'PRAYER_ASSIGNED',
    title: 'Prayer request baru untuk Anda',
    body: `${pengirim} · ${kategori}: ${p.isi.slice(0, 160)}`,
    actionUrl: `/doa/assigned/${p.id}`,
    metadata: { prayerId: p.id },
  });
  void sendWaIfEnabled('PRAYER_ASSIGNED', p.petugas.noHp, {
    nama: p.petugas.namaLengkap,
    pengirim,
    kategori,
    isi: p.isi.length > 300 ? `${p.isi.slice(0, 300)}…` : p.isi,
  });
}

/** Notif in-app + WA ke pengirim saat doanya sudah didoakan. */
export async function notifyPrayed(prayerId: string) {
  const p = await prisma.prayerRequest.findUnique({
    where: { id: prayerId },
    select: {
      id: true,
      kategori: true,
      catatanPetugas: true,
      deletedAt: true,
      jemaat: { select: { id: true, namaLengkap: true, noHp: true } },
    },
  });
  if (!p || p.deletedAt) return;
  const kategori = kategoriLabel(p.kategori);
  void createNotification({
    jemaatId: p.jemaat.id,
    type: 'PRAYER_PRAYED',
    title: 'Doa Anda sudah didoakan',
    body: p.catatanPetugas ? p.catatanPetugas.slice(0, 200) : `Pokok doa Anda (${kategori}) sudah didoakan oleh tim ECC.`,
    actionUrl: `/doa/${p.id}`,
    metadata: { prayerId: p.id },
  });
  void sendWaIfEnabled('PRAYER_PRAYED', p.jemaat.noHp, {
    nama: p.jemaat.namaLengkap,
    kategori,
    catatan: p.catatanPetugas ? `\n\nCatatan: "${p.catatanPetugas}"` : '',
  });
}

/** Notif in-app ke pengirim saat pendoa mengirim / mengganti voice note (tipe lama → app lama bisa membuka). */
export async function notifyPendoaVoice(prayerId: string, ganti: boolean) {
  const p = await prisma.prayerRequest.findUnique({
    where: { id: prayerId },
    select: { id: true, kategori: true, deletedAt: true, jemaat: { select: { id: true } } },
  });
  if (!p || p.deletedAt) return;
  void createNotification({
    jemaatId: p.jemaat.id,
    type: 'PRAYER_PRAYED',
    title: ganti ? 'Voice note doa diperbarui' : 'Pendoa mengirim voice note untuk Anda',
    body: `Dengarkan voice note doa untuk pokok doa Anda (${kategoriLabel(p.kategori)}) di Els App.`,
    actionUrl: `/doa/${p.id}`,
    metadata: { prayerId: p.id, kind: 'pendoa-voice' },
  });
}
