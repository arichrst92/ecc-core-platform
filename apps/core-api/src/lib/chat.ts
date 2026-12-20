/**
 * Chat (Els App 2.5.2 & Portal) — inti: ruang, anggota, pesan, akses, push.
 *
 * Ruang (dibuat & diisi otomatis dari keanggotaan; anak < 13 th & tamu tidak ikut):
 *   HOMECELL (pemimpin + asisten = moderator) · PELAYANAN per cabang (≥ 2 anggota; koordinator cabang = moderator)
 *   · PELAYANAN_GLOBAL "Semua cabang" (semua koordinator = moderator) · GROUP (PIC = moderator)
 *   · ADMIN (dibuat di Portal) · DM antar-admin · KELUARGA (dibuat jemaat dari halaman Keluarga, 2.5.2 —
 *   routes/admin/me-chat-keluarga.ts; anak < 13 hanya bila ditambahkan orang tua / wali).
 * 1-lawan-1 berbasis peran (satu sisi selalu petugas): KONSELING · DOA (pengirim anonim disembunyikan)
 *   · KABAR · TANYA_PIC · FEEDBACK (admin lewat Portal, menu 'feedback').
 * KONSELING & TANYA_PIC ditutup otomatis 30 hari setelah selesai / tanpa pesan (riwayat tetap).
 *
 * Privasi: isi terenkripsi; hanya anggota ruang (dan pemegang menu Portal untuk ruang petugas) yang
 * membaca. Admin pusat melihat isi hanya lewat laporan pesan. Tidak dibaca Elsa; Simulasi ditolak.
 * Waktu disimpan UTC (ISO); app & Portal menampilkan di zona waktu perangkat pembaca.
 */
import crypto from 'node:crypto';
import { prisma, type Prisma } from '@ecc/database';
import { logger } from './logger.js';
import { decryptText, encryptText } from './crypto-at-rest.js';
import { BadRequest, Forbidden, NotFound, ServiceUnavailable } from './errors.js';
import { hasMenuAccessFor } from '../middleware/require-menu.js';
import { KIDS_MAX_AGE } from './reservasi-window.js';
import { emitTo, isViewing } from './chat-ws.js';
import { sendPush } from './push.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const GROUP_JENIS = ['HOMECELL', 'PELAYANAN', 'PELAYANAN_GLOBAL', 'GROUP', 'ADMIN', 'KELUARGA'] as const;
export const ROLE_JENIS = ['KONSELING', 'DOA', 'KABAR', 'TANYA_PIC', 'FEEDBACK', 'DM'] as const;
/** Isi push dibuat umum (layar kunci). */
const SENSITIVE = new Set(['KONSELING', 'DOA', 'KABAR']);
const JENIS_LABEL: Record<string, string> = {
  KONSELING: 'Konseling',
  DOA: 'Prayer request',
  KABAR: 'Kabar jemaat',
  TANYA_PIC: 'Tanya PIC homecell',
  FEEDBACK: 'Kritik & saran',
  DM: 'Pesan admin',
};
const CLOSE_AFTER_MS = 30 * 86_400_000;
export const MAX_TEXT = 4000;
export const MAX_PINS = 3;

// ------------------------------------------------------------------ pengaturan (saklar darurat & batas file)

let cfgCache: { at: number; v: { enabled: boolean; maxImageMb: number; maxVoiceMb: number } } | null = null;
export async function chatConfig() {
  if (cfgCache && Date.now() - cfgCache.at < 20_000) return cfgCache.v;
  const r = await prisma.appConfig.findUnique({ where: { id: 'global' }, select: { chatEnabled: true, chatMaxImageMb: true, chatMaxVoiceMb: true } });
  const v = { enabled: r?.chatEnabled ?? true, maxImageMb: r?.chatMaxImageMb ?? 10, maxVoiceMb: r?.chatMaxVoiceMb ?? 10 };
  cfgCache = { at: Date.now(), v };
  return v;
}
export function invalidateChatConfig() {
  cfgCache = null;
}
export async function assertChatOn() {
  if (!(await chatConfig()).enabled) {
    throw ServiceUnavailable('Chat sedang dinonaktifkan sementara oleh admin.', 'CHAT_OFF');
  }
}

// ------------------------------------------------------------------ definisi ruang & sinkron anggota

type Peran = 'ANGGOTA' | 'MODERATOR' | 'PETUGAS' | 'PEMOHON';
type Desired = Map<string, { peran: Peran; anonim?: boolean }>;
type RoomDef = {
  kunci: string;
  jenis: string;
  nama: string;
  refId?: string | null;
  cabangId?: string | null;
  portalMenu?: string | null;
  ditutup?: boolean;
  members: Desired;
};

/** Jemaat yang boleh ikut ruang: aktif, bukan tamu, bukan anak < 13 th (tanpa tanggal lahir = dewasa). */
export function eligibleJemaat(): Prisma.JemaatWhereInput {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - KIDS_MAX_AGE);
  return { isActive: true, isTamu: false, OR: [{ tanggalLahir: null }, { tanggalLahir: { lte: cutoff } }] };
}

function put(d: Desired, id: string | null | undefined, peran: Peran, anonim = false) {
  if (!id) return;
  const cur = d.get(id);
  const rank: Record<Peran, number> = { ANGGOTA: 0, PEMOHON: 1, PETUGAS: 2, MODERATOR: 3 };
  if (!cur || rank[peran] > rank[cur.peran]) d.set(id, { peran, anonim });
}

async function eligibleSet(ids: (string | null | undefined)[]): Promise<Set<string>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Set();
  const rows = await prisma.jemaat.findMany({ where: { id: { in: list }, ...eligibleJemaat() }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

export async function defHomecell(id: string): Promise<RoomDef | null> {
  const h = await prisma.homecell.findUnique({ where: { id }, select: { id: true, nama: true, isActive: true, picJemaatId: true } });
  if (!h?.isActive) return null;
  const ms = await prisma.homecellMember.findMany({ where: { homecellId: id, isActive: true, jemaat: eligibleJemaat() }, select: { jemaatId: true, isAsisten: true } });
  const d: Desired = new Map();
  for (const m of ms) put(d, m.jemaatId, m.isAsisten ? 'MODERATOR' : 'ANGGOTA');
  if ((await eligibleSet([h.picJemaatId])).size) put(d, h.picJemaatId, 'MODERATOR');
  return { kunci: `HC:${id}`, jenis: 'HOMECELL', nama: h.nama, refId: id, members: d };
}

export async function defPelayanan(pelayananId: string, cabangId: string | null): Promise<RoomDef | null> {
  const p = await prisma.pelayanan.findUnique({ where: { id: pelayananId }, select: { nama: true, isActive: true } });
  if (!p?.isActive) return null;
  const ms = await prisma.jemaatPelayanan.findMany({
    where: { pelayananId, isActive: true, jemaat: { ...eligibleJemaat(), ...(cabangId ? { cabangId } : {}) } },
    select: { jemaatId: true },
  });
  const ap = await prisma.pelayananApprover.findMany({ where: { pelayananId, ...(cabangId ? { cabangId } : {}) }, select: { jemaatId: true } });
  const okAp = await eligibleSet(ap.map((a) => a.jemaatId));
  const d: Desired = new Map();
  for (const m of ms) put(d, m.jemaatId, 'ANGGOTA');
  for (const a of okAp) put(d, a, 'MODERATOR');
  if (cabangId) {
    if (ms.length < 2) return null;
    const cab = await prisma.cabangGereja.findUnique({ where: { id: cabangId }, select: { nama: true } });
    return { kunci: `PL:${pelayananId}:${cabangId}`, jenis: 'PELAYANAN', nama: `${p.nama} · ${cab?.nama ?? 'Cabang'}`, refId: pelayananId, cabangId, members: d };
  }
  return { kunci: `PLG:${pelayananId}`, jenis: 'PELAYANAN_GLOBAL', nama: `${p.nama} · Semua cabang`, refId: pelayananId, members: d };
}

export async function defGroup(id: string): Promise<RoomDef | null> {
  const g = await prisma.group.findUnique({ where: { id }, select: { nama: true, isActive: true, approvalStatus: true, picJemaatId: true, cabangId: true } });
  if (!g?.isActive || g.approvalStatus !== 'APPROVED') return null;
  const ms = await prisma.groupMember.findMany({ where: { groupId: id, isActive: true, jemaat: eligibleJemaat() }, select: { jemaatId: true } });
  const d: Desired = new Map();
  for (const m of ms) put(d, m.jemaatId, 'ANGGOTA');
  if ((await eligibleSet([g.picJemaatId])).size) put(d, g.picJemaatId, 'MODERATOR');
  return { kunci: `GR:${id}`, jenis: 'GROUP', nama: g.nama, refId: id, cabangId: g.cabangId, members: d };
}

export async function defKonseling(id: string): Promise<RoomDef | null> {
  const k = await prisma.konselingRequest.findUnique({ where: { id }, select: { jemaatId: true, konselorId: true, status: true, selesaiAt: true, dibatalkanAt: true, cabangId: true } });
  if (!k?.konselorId) return null;
  const end = k.selesaiAt ?? k.dibatalkanAt;
  const d: Desired = new Map();
  put(d, k.jemaatId, 'PEMOHON');
  put(d, k.konselorId, 'PETUGAS');
  return {
    kunci: `KS:${id}`,
    jenis: 'KONSELING',
    nama: JENIS_LABEL.KONSELING!,
    refId: id,
    cabangId: k.cabangId,
    ditutup: ['SELESAI', 'DIBATALKAN'].includes(k.status) && !!end && Date.now() - end.getTime() > CLOSE_AFTER_MS,
    members: d,
  };
}

export async function defDoa(id: string): Promise<RoomDef | null> {
  const p = await prisma.prayerRequest.findFirst({ where: { id, deletedAt: null }, select: { jemaatId: true, petugasId: true, isAnonim: true, cabangId: true } });
  if (!p?.petugasId) return null;
  const d: Desired = new Map();
  put(d, p.jemaatId, 'PEMOHON', p.isAnonim);
  put(d, p.petugasId, 'PETUGAS');
  return { kunci: `DOA:${id}`, jenis: 'DOA', nama: JENIS_LABEL.DOA!, refId: id, cabangId: p.cabangId, members: d };
}

export async function defKabar(id: string): Promise<RoomDef | null> {
  const k = await prisma.kabarJemaat.findUnique({
    where: { id },
    select: { pelaporId: true, homecellId: true, cabangId: true, penerima: { where: { peran: { not: 'ANGGOTA' } }, select: { jemaatId: true } } },
  });
  if (!k) return null;
  const d: Desired = new Map();
  put(d, k.pelaporId, 'PEMOHON');
  for (const p of k.penerima) put(d, p.jemaatId, 'PETUGAS');
  return { kunci: `KB:${id}`, jenis: 'KABAR', nama: JENIS_LABEL.KABAR!, refId: id, cabangId: k.cabangId, portalMenu: k.homecellId ? null : 'kabar-jemaat', members: d };
}

export async function defTanyaPic(homecellId: string, jemaatId: string): Promise<RoomDef | null> {
  const h = await prisma.homecell.findUnique({ where: { id: homecellId }, select: { nama: true, isActive: true, picJemaatId: true } });
  if (!h?.isActive) return null;
  const sudahAnggota = !!(await prisma.homecellMember.findFirst({ where: { homecellId, jemaatId, isActive: true }, select: { id: true } }));
  const room = await prisma.chatRoom.findUnique({ where: { kunci: `TP:${homecellId}:${jemaatId}` }, select: { lastMessageAt: true, createdAt: true } });
  const last = room?.lastMessageAt ?? room?.createdAt ?? null;
  const d: Desired = new Map();
  put(d, jemaatId, 'PEMOHON');
  // Hanya pemimpin (PIC) homecell — asisten / anggota tidak ikut (2026-12). Ruang lama yang
  // sempat berisi asisten dirapikan saat dibuka / sinkron 30 menit (upsertRoom → leftAt).
  // PIC berganti → PIC baru masuk, PIC lama keluar dari ruang.
  put(d, h.picJemaatId, 'PETUGAS');
  return {
    kunci: `TP:${homecellId}:${jemaatId}`,
    jenis: 'TANYA_PIC',
    nama: `${JENIS_LABEL.TANYA_PIC} · ${h.nama}`,
    refId: homecellId,
    ditutup: sudahAnggota || (!!last && Date.now() - last.getTime() > CLOSE_AFTER_MS),
    members: d,
  };
}

export async function defFeedback(id: string): Promise<RoomDef | null> {
  const f = await prisma.feedback.findUnique({ where: { id }, select: { jemaatId: true, cabangId: true } });
  if (!f) return null;
  const d: Desired = new Map();
  put(d, f.jemaatId, 'PEMOHON');
  return { kunci: `FB:${id}`, jenis: 'FEEDBACK', nama: JENIS_LABEL.FEEDBACK!, refId: id, cabangId: f.cabangId, portalMenu: 'feedback', members: d };
}

/** Buat / perbarui ruang & anggotanya. Anggota yang dikeluarkan moderator (DIKELUARKAN) tidak dimasukkan lagi. */
export async function upsertRoom(def: RoomDef, opts: { keepExtra?: boolean } = {}) {
  const room = await prisma.chatRoom.upsert({
    where: { kunci: def.kunci },
    create: { kunci: def.kunci, jenis: def.jenis, nama: def.nama.slice(0, 200), refId: def.refId ?? null, cabangId: def.cabangId ?? null, portalMenu: def.portalMenu ?? null, ditutupAt: def.ditutup ? new Date() : null },
    update: { nama: def.nama.slice(0, 200), cabangId: def.cabangId ?? null, portalMenu: def.portalMenu ?? null, ...(def.ditutup === undefined ? {} : {}) },
  });
  if (def.ditutup !== undefined) {
    if (def.ditutup && !room.ditutupAt) await prisma.chatRoom.update({ where: { id: room.id }, data: { ditutupAt: new Date() } });
    if (!def.ditutup && room.ditutupAt) await prisma.chatRoom.update({ where: { id: room.id }, data: { ditutupAt: null } });
  }
  const existing = await prisma.chatMember.findMany({ where: { roomId: room.id } });
  const ex = new Map(existing.map((m) => [m.jemaatId, m]));
  const now = new Date();
  for (const [jid, want] of def.members) {
    const m = ex.get(jid);
    if (!m) {
      await prisma.chatMember.create({ data: { roomId: room.id, jemaatId: jid, peran: want.peran, anonim: !!want.anonim } }).catch(() => {});
    } else if (m.peran !== 'DIKELUARKAN' && (m.leftAt || m.peran !== want.peran || m.anonim !== !!want.anonim)) {
      await prisma.chatMember.update({ where: { id: m.id }, data: { leftAt: null, peran: want.peran, anonim: !!want.anonim } });
    }
  }
  if (!opts.keepExtra) {
    const gone = existing.filter((m) => !m.leftAt && !def.members.has(m.jemaatId)).map((m) => m.id);
    if (gone.length) await prisma.chatMember.updateMany({ where: { id: { in: gone } }, data: { leftAt: now } });
  }
  return room;
}

/** Ruang kelompok yang seharusnya diikuti jemaat ini (homecell, pelayanan cabang & global, group). */
async function desiredGroupKeys(jemaatId: string) {
  const j = await prisma.jemaat.findFirst({ where: { id: jemaatId, ...eligibleJemaat() }, select: { cabangId: true } });
  if (!j) return [] as (() => Promise<RoomDef | null>)[];
  const [hcs, picHc, pls, aps, grs, picGr] = await Promise.all([
    prisma.homecellMember.findMany({ where: { jemaatId, isActive: true }, select: { homecellId: true } }),
    prisma.homecell.findMany({ where: { picJemaatId: jemaatId, isActive: true }, select: { id: true } }),
    prisma.jemaatPelayanan.findMany({ where: { jemaatId, isActive: true, pelayanan: { isActive: true } }, select: { pelayananId: true } }),
    prisma.pelayananApprover.findMany({ where: { jemaatId }, select: { pelayananId: true, cabangId: true } }),
    prisma.groupMember.findMany({ where: { jemaatId, isActive: true }, select: { groupId: true } }),
    prisma.group.findMany({ where: { picJemaatId: jemaatId, isActive: true }, select: { id: true } }),
  ]);
  const fns: (() => Promise<RoomDef | null>)[] = [];
  for (const id of new Set([...hcs.map((h) => h.homecellId), ...picHc.map((h) => h.id)])) fns.push(() => defHomecell(id));
  const plIds = new Set([...pls.map((p) => p.pelayananId), ...aps.map((a) => a.pelayananId)]);
  for (const pid of plIds) {
    fns.push(() => defPelayanan(pid, null));
    const cabs = new Set([...(pls.some((p) => p.pelayananId === pid) ? [j.cabangId] : []), ...aps.filter((a) => a.pelayananId === pid).map((a) => a.cabangId)]);
    for (const c of cabs) fns.push(() => defPelayanan(pid, c));
  }
  for (const id of new Set([...grs.map((g) => g.groupId), ...picGr.map((g) => g.id)])) fns.push(() => defGroup(id));
  return fns;
}

/** Saat kotak chat dibuka: pastikan ruang kelompok jemaat ini ada & keanggotaannya benar. */
export async function ensureMyRooms(jemaatId: string) {
  const fns = await desiredGroupKeys(jemaatId);
  const keep = new Set<string>();
  for (const fn of fns) {
    const def = await fn().catch(() => null);
    if (!def) continue;
    keep.add(def.kunci);
    await upsertRoom(def).catch((e) => logger.warn({ err: (e as Error).message, kunci: def.kunci }, '[chat] sinkron ruang gagal'));
  }
  // Keluar dari ruang kelompok yang tidak lagi sesuai keanggotaan.
  const mine = await prisma.chatMember.findMany({
    where: { jemaatId, leftAt: null, room: { jenis: { in: ['HOMECELL', 'PELAYANAN', 'PELAYANAN_GLOBAL', 'GROUP'] } } },
    select: { id: true, room: { select: { kunci: true } } },
  });
  const stale = mine.filter((m) => !keep.has(m.room.kunci)).map((m) => m.id);
  if (stale.length) await prisma.chatMember.updateMany({ where: { id: { in: stale } }, data: { leftAt: new Date() } });
}

/** Job tiap 30 menit: sinkron semua ruang kelompok + tutup otomatis konseling / Tanya PIC. */
export async function syncAllChatRooms(): Promise<{ rooms: number }> {
  if (!(await chatConfig()).enabled) return { rooms: 0 };
  let n = 0;
  const run = async (fn: () => Promise<RoomDef | null>, kunci: string) => {
    const def = await fn().catch(() => null);
    if (def) {
      await upsertRoom(def).catch(() => {});
      n++;
    } else {
      // Sumber hilang / nonaktif / anggota < 2 → ruang ditutup (riwayat tetap).
      await prisma.chatRoom.updateMany({ where: { kunci, ditutupAt: null }, data: { ditutupAt: new Date() } });
    }
  };
  const [hcs, pls, grs] = await Promise.all([
    prisma.homecell.findMany({ where: { isActive: true }, select: { id: true } }),
    prisma.pelayanan.findMany({ where: { isActive: true }, select: { id: true } }),
    prisma.group.findMany({ where: { isActive: true, approvalStatus: 'APPROVED' }, select: { id: true } }),
  ]);
  for (const h of hcs) await run(() => defHomecell(h.id), `HC:${h.id}`);
  for (const p of pls) {
    await run(() => defPelayanan(p.id, null), `PLG:${p.id}`);
    const cabs = await prisma.jemaatPelayanan.findMany({ where: { pelayananId: p.id, isActive: true }, select: { jemaat: { select: { cabangId: true } } } });
    for (const c of new Set(cabs.map((x) => x.jemaat.cabangId))) await run(() => defPelayanan(p.id, c), `PL:${p.id}:${c}`);
  }
  for (const g of grs) await run(() => defGroup(g.id), `GR:${g.id}`);
  // Ruang 1-lawan-1 yang bisa tertutup otomatis.
  const role = await prisma.chatRoom.findMany({ where: { jenis: { in: ['KONSELING', 'TANYA_PIC'] }, ditutupAt: null }, select: { kunci: true, refId: true } });
  for (const r of role) {
    if (r.kunci.startsWith('KS:') && r.refId) await run(() => defKonseling(r.refId!), r.kunci);
    if (r.kunci.startsWith('TP:')) {
      const [, hc, jid] = r.kunci.split(':');
      if (hc && jid) await run(() => defTanyaPic(hc, jid), r.kunci);
    }
  }
  return { rooms: n };
}

// ------------------------------------------------------------------ akses

export type Access = {
  room: Awaited<ReturnType<typeof prisma.chatRoom.findUniqueOrThrow>>;
  member: Awaited<ReturnType<typeof prisma.chatMember.findFirst>>;
  pool: 'read' | 'write' | null;
};

export async function roomAccess(roomId: string, jemaatId: string): Promise<Access> {
  if (!UUID_RE.test(roomId)) throw NotFound('Percakapan tidak ditemukan');
  const room = await prisma.chatRoom.findUnique({ where: { id: roomId } });
  if (!room) throw NotFound('Percakapan tidak ditemukan');
  const member = await prisma.chatMember.findFirst({ where: { roomId, jemaatId, leftAt: null, peran: { not: 'DIKELUARKAN' } } });
  let pool: Access['pool'] = null;
  if (!member && room.portalMenu) {
    if (await hasMenuAccessFor({ jemaatId }, room.portalMenu, 'write')) pool = 'write';
    else if (await hasMenuAccessFor({ jemaatId }, room.portalMenu, 'read')) pool = 'read';
  }
  if (!member && !pool) throw NotFound('Percakapan tidak ditemukan');
  return { room, member, pool };
}

export function canSend(a: Access): boolean {
  return !a.room.ditutupAt && (!!a.member || a.pool === 'write');
}
export const isModerator = (a: Access) => a.member?.peran === 'MODERATOR';

// ------------------------------------------------------------------ tampilan pesan

const FILE_SECRET = process.env.CHAT_FILE_SECRET ?? process.env.JWT_SECRET ?? 'dev-chat-file-secret';
const FILE_TTL = 6 * 3600;
function fileSig(id: string, v: string, exp: number) {
  return crypto.createHmac('sha256', FILE_SECRET).update(`chat-file:${id}:${v}:${exp}`).digest('base64url');
}
const FILE_BUCKET = 3 * 3600;
export function signedFilePath(messageId: string, v: 'full' | 'thumb') {
  // Kedaluwarsa dibulatkan ke blok 3 jam → URL sama selama blok itu, jadi gambar & voice note
  // ter-cache di HP / browser (tidak diunduh ulang setiap daftar pesan dimuat). Umur 6–9 jam.
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.ceil(now / FILE_BUCKET) * FILE_BUCKET + FILE_TTL;
  return `/chat-file/${messageId}?v=${v}&exp=${exp}&sig=${fileSig(messageId, v, exp)}`;
}
export function verifyFileSig(id: string, v: string, exp: string, sig: string) {
  const e = Number(exp);
  if (!Number.isFinite(e) || e < Math.floor(Date.now() / 1000)) return false;
  const a = Buffer.from(fileSig(id, v, e));
  const b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

type MsgRow = Prisma.ChatMessageGetPayload<object>;
export type People = Map<string, { nama: string; fotoUrl: string | null; cabang: string | null }>;

export async function peopleOf(ids: Iterable<string | null | undefined>): Promise<People> {
  const list = [...new Set([...ids].filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const rows = await prisma.jemaat.findMany({ where: { id: { in: list } }, select: { id: true, namaLengkap: true, fotoUrl: true, cabang: { select: { nama: true } } } });
  return new Map(rows.map((r) => [r.id, { nama: r.namaLengkap, fotoUrl: r.fotoUrl, cabang: r.cabang?.nama ?? null }]));
}

const plain = (s: string | null | undefined) => (decryptText(s) ?? '') as string;
/** Nama tampil lampiran dokumen (2.5.2): disimpan di disk sebagai "<messageId>__<nama asli>". */
export function chatFileDisplayName(stored: string | null | undefined): string | null {
  return stored ? stored.replace(/^[0-9a-f-]{36}__/i, '') : null;
}
export function preview(m: { jenis: string; isi: string | null; deletedAt: Date | null; fileName?: string | null }): string {
  if (m.deletedAt) return 'Pesan dihapus';
  if (m.jenis === 'GAMBAR') return `Gambar${m.isi ? ` · ${plain(m.isi).slice(0, 60)}` : ''}`;
  if (m.jenis === 'VOICE') return 'Voice note';
  if (m.jenis === 'FILE') return `File${m.fileName ? ` · ${chatFileDisplayName(m.fileName)}` : ''}`;
  return plain(m.isi).slice(0, 140);
}

/**
 * Pesan untuk satu pembaca. Pengirim prayer request anonim tampil "Pengirim anonim" (tanpa id/foto) bagi
 * orang lain; pesan admin lewat Portal di ruang petugas tampil sebagai "Admin ECC · <nama>".
 */
export function serializeMessage(
  m: MsgRow,
  ctx: { viewerId: string; room: { jenis: string }; members: Map<string, { peran: string; anonim: boolean }>; people: People; replies?: Map<string, MsgRow> },
) {
  const self = m.senderId === ctx.viewerId;
  const mem = m.senderId ? ctx.members.get(m.senderId) : undefined;
  const anon = !!mem?.anonim && !self;
  const p = m.senderId ? ctx.people.get(m.senderId) : undefined;
  const sender = m.jenis === 'SISTEM' ? null : anon
    ? { id: null, nama: 'Pengirim anonim', fotoUrl: null, cabang: null, peran: 'PEMOHON', anonim: true }
    : { id: m.senderId, nama: m.viaPortal ? `Admin ECC · ${p?.nama ?? ''}` : (p?.nama ?? 'Akun dihapus'), fotoUrl: p?.fotoUrl ?? null, cabang: ctx.room.jenis === 'PELAYANAN_GLOBAL' ? (p?.cabang ?? null) : null, peran: mem?.peran ?? null, anonim: false };
  const rep = m.replyToId ? ctx.replies?.get(m.replyToId) : undefined;
  const repMem = rep?.senderId ? ctx.members.get(rep.senderId) : undefined;
  const deleted = !!m.deletedAt;
  return {
    id: m.id,
    roomId: m.roomId,
    jenis: deleted ? 'TEKS' : m.jenis,
    isi: deleted ? null : m.isi ? plain(m.isi) : null,
    deleted,
    self,
    viaPortal: m.viaPortal,
    sender,
    file:
      !deleted && (m.jenis === 'GAMBAR' || m.jenis === 'VOICE' || m.jenis === 'FILE') && m.fileName
        ? {
            url: signedFilePath(m.id, 'full'),
            nama: m.jenis === 'FILE' ? chatFileDisplayName(m.fileName) : null,
            thumbUrl: m.jenis === 'GAMBAR' ? signedFilePath(m.id, 'thumb') : null,
            mime: m.fileMime,
            size: m.fileSize,
            durasi: m.fileDurasi,
            width: m.fileWidth,
            height: m.fileHeight,
          }
        : null,
    mentions: m.mentions,
    replyTo: rep
      ? {
          id: rep.id,
          nama: repMem?.anonim && rep.senderId !== ctx.viewerId ? 'Pengirim anonim' : (ctx.people.get(rep.senderId ?? '')?.nama ?? ''),
          cuplikan: preview(rep).slice(0, 80),
        }
      : null,
    pinned: !!m.pinnedAt && !deleted,
    /** Diubah pengirim (ISO UTC) — app & Portal menampilkan "diedit <jam>". */
    editedAt: !deleted && m.editedAt ? m.editedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  };
}

export async function membersMap(roomId: string) {
  const ms = await prisma.chatMember.findMany({ where: { roomId }, select: { jemaatId: true, peran: true, anonim: true, leftAt: true, lastReadAt: true, mutedUntil: true } });
  return { list: ms, map: new Map(ms.map((m) => [m.jemaatId, { peran: m.peran, anonim: m.anonim }])) };
}

export async function serializeMany(rows: MsgRow[], viewerId: string, room: { id: string; jenis: string }) {
  const { map } = await membersMap(room.id);
  const replyIds = rows.map((r) => r.replyToId).filter((x): x is string => !!x);
  const replies = new Map((replyIds.length ? await prisma.chatMessage.findMany({ where: { id: { in: replyIds } } }) : []).map((r) => [r.id, r]));
  const people = await peopleOf([...rows.map((r) => r.senderId), ...[...replies.values()].map((r) => r.senderId)]);
  return rows.map((m) => serializeMessage(m, { viewerId, room, members: map, people, replies }));
}

// ------------------------------------------------------------------ kirim pesan + realtime + push

const lastPush = new Map<string, number>(); // `${roomId}:${jemaatId}` → waktu push terakhir
const PUSH_GAP_MS = 30_000;

export async function postMessage(
  a: Access,
  senderId: string,
  data: { jenis: 'TEKS' | 'GAMBAR' | 'VOICE' | 'FILE' | 'SISTEM'; isi?: string | null; replyToId?: string | null; mentions?: string[]; file?: { name: string; mime: string; size: number; durasi?: number | null; width?: number | null; height?: number | null }; id?: string },
) {
  if (data.jenis !== 'SISTEM' && !canSend(a)) throw Forbidden(a.room.ditutupAt ? 'Percakapan ini sudah ditutup — riwayat tetap bisa dibaca.' : 'Anda tidak bisa mengirim pesan di sini.');
  const isi = (data.isi ?? '').trim();
  if (data.jenis === 'TEKS' && !isi) throw BadRequest('Pesan kosong.');
  if (isi.length > MAX_TEXT) throw BadRequest(`Pesan maksimal ${MAX_TEXT} karakter.`);
  const { list } = await membersMap(a.room.id);
  const active = list.filter((m) => !m.leftAt && m.peran !== 'DIKELUARKAN');
  const activeIds = new Set(active.map((m) => m.jemaatId));
  const mentions = [...new Set(data.mentions ?? [])].filter((id) => activeIds.has(id) && id !== senderId).slice(0, 20);
  let replyToId = data.replyToId ?? null;
  if (replyToId) {
    const r = UUID_RE.test(replyToId) ? await prisma.chatMessage.findFirst({ where: { id: replyToId, roomId: a.room.id }, select: { id: true } }) : null;
    if (!r) replyToId = null;
  }
  const msg = await prisma.chatMessage.create({
    data: {
      ...(data.id ? { id: data.id } : {}),
      roomId: a.room.id,
      senderId: data.jenis === 'SISTEM' ? null : senderId,
      viaPortal: !a.member && a.pool === 'write',
      jenis: data.jenis,
      isi: isi ? ((encryptText(isi) as string) ?? isi) : null,
      fileName: data.file?.name ?? null,
      fileMime: data.file?.mime ?? null,
      fileSize: data.file?.size ?? null,
      fileDurasi: data.file?.durasi ?? null,
      fileWidth: data.file?.width ?? null,
      fileHeight: data.file?.height ?? null,
      mentions,
      replyToId,
    },
  });
  await prisma.chatRoom.update({ where: { id: a.room.id }, data: { lastMessageAt: msg.createdAt } });
  if (a.member) await prisma.chatMember.update({ where: { id: a.member.id }, data: { lastReadAt: msg.createdAt } });

  // Realtime: tiap penerima mendapat bentuk pesan sesuai sudut pandangnya (anonim).
  const people = await peopleOf([senderId]);
  const replies = replyToId ? new Map((await prisma.chatMessage.findMany({ where: { id: replyToId } })).map((r) => [r.id, r])) : undefined;
  if (replies) for (const r of replies.values()) if (r.senderId && !people.has(r.senderId)) for (const [k, v] of await peopleOf([r.senderId])) people.set(k, v);
  const mmap = new Map(list.map((m) => [m.jemaatId, { peran: m.peran, anonim: m.anonim }]));
  for (const id of new Set([...activeIds, senderId])) {
    emitTo([id], { t: 'msg', roomId: a.room.id, message: serializeMessage(msg, { viewerId: id, room: a.room, members: mmap, people, replies }) });
  }

  void pushForMessage(a.room, msg, active, people).catch((e) => logger.warn({ err: (e as Error).message }, '[chat] push gagal'));
  return { msg, people, members: mmap, replies };
}

async function pushForMessage(
  room: { id: string; jenis: string; nama: string },
  msg: MsgRow,
  active: { jemaatId: string; mutedUntil: Date | null; anonim: boolean; peran: string }[],
  people: People,
) {
  if (msg.jenis === 'SISTEM') return;
  const now = Date.now();
  const targets = active.filter((m) => {
    if (m.jemaatId === msg.senderId) return false;
    if (isViewing(m.jemaatId, room.id)) return false;
    const mentioned = msg.mentions.includes(m.jemaatId);
    if (m.mutedUntil && m.mutedUntil.getTime() > now && !mentioned) return false;
    const key = `${room.id}:${m.jemaatId}`;
    if (!mentioned && now - (lastPush.get(key) ?? 0) < PUSH_GAP_MS) return false;
    lastPush.set(key, now);
    return true;
  });
  if (!targets.length) return;
  if (lastPush.size > 50_000) lastPush.clear();
  const senderAnon = active.find((m) => m.jemaatId === msg.senderId)?.anonim;
  const senderName = msg.viaPortal ? 'Admin ECC' : senderAnon ? 'Pengirim anonim' : (people.get(msg.senderId ?? '')?.nama ?? '').split(' ')[0];
  const sensitive = SENSITIVE.has(room.jenis);
  const isGroup = (GROUP_JENIS as readonly string[]).includes(room.jenis);
  // Judul per penerima: "Nama ruang · N pesan baru" (ruang) / "Pesan baru · Konseling" (1-lawan-1).
  const ids = targets.map((t) => t.jemaatId);
  const unread = isGroup
    ? await prisma.$queryRaw<{ jemaat_id: string; n: number }[]>`
        SELECT cm.jemaat_id::text, count(m.id)::int AS n FROM chat_member cm
        JOIN chat_message m ON m.room_id = cm.room_id AND m.deleted_at IS NULL AND m.sender_id IS DISTINCT FROM cm.jemaat_id
          AND m.created_at > COALESCE(cm.last_read_at, cm.joined_at)
        WHERE cm.room_id = ${room.id}::uuid AND cm.jemaat_id = ANY(${ids}::uuid[]) GROUP BY cm.jemaat_id`
    : [];
  const un = new Map(unread.map((u) => [u.jemaat_id, u.n]));
  const titleFor = new Map<string, string>();
  for (const t of targets) {
    const mentioned = msg.mentions.includes(t.jemaatId);
    const n = un.get(t.jemaatId) ?? 1;
    titleFor.set(
      t.jemaatId,
      sensitive
        ? `Pesan baru · ${JENIS_LABEL[room.jenis] ?? 'Chat'}`
        : isGroup
          ? `${room.nama}${mentioned ? ' · menyebut Anda' : n > 1 ? ` · ${n} pesan baru` : ''}`
          : `${senderName} · ${room.nama}`,
    );
  }
  const body = sensitive ? 'Buka Els App untuk membaca.' : `${senderName}: ${preview(msg)}`;
  await sendPush(
    targets.map((t) => ({ jemaatId: t.jemaatId })),
    { type: 'CHAT', group: 'CHAT', title: room.nama, titleFor, body, actionUrl: `/chat/${room.id}`, metadata: { roomId: room.id }, collapseKey: `chat-${room.id}` },
  );
}

/** Daftar jemaat penerima kejadian realtime untuk ruang ini (anggota aktif). */
export async function roomAudience(roomId: string): Promise<string[]> {
  return (await prisma.chatMember.findMany({ where: { roomId, leftAt: null, peran: { not: 'DIKELUARKAN' } }, select: { jemaatId: true } })).map((m) => m.jemaatId);
}

// ------------------------------------------------------------------ daftar ruang & belum dibaca

export async function unreadTotal(jemaatId: string): Promise<number> {
  const r = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(m.id)::int AS n FROM chat_member cm
    JOIN chat_message m ON m.room_id = cm.room_id AND m.deleted_at IS NULL AND m.sender_id IS DISTINCT FROM cm.jemaat_id
      AND m.created_at > COALESCE(cm.last_read_at, cm.joined_at)
    WHERE cm.jemaat_id = ${jemaatId}::uuid AND cm.left_at IS NULL AND cm.peran <> 'DIKELUARKAN'`;
  return r[0]?.n ?? 0;
}

/** Nama ruang dari sudut pandang pembaca (1-lawan-1: nama pihak lain · jenis). */
export function roomTitle(
  room: { jenis: string; nama: string },
  viewerId: string,
  members: { jemaatId: string; peran: string; anonim: boolean; leftAt: Date | null }[],
  people: People,
): string {
  if ((GROUP_JENIS as readonly string[]).includes(room.jenis)) return room.nama;
  const others = members.filter((m) => m.jemaatId !== viewerId && !m.leftAt && m.peran !== 'DIKELUARKAN');
  if (room.jenis === 'DM') return people.get(others[0]?.jemaatId ?? '')?.nama ?? room.nama;
  const names = others.map((m) => (m.anonim ? 'Pengirim anonim' : (people.get(m.jemaatId)?.nama ?? ''))).filter(Boolean);
  const who = names.length ? (names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ')) : 'Tim gereja';
  return `${who} · ${room.nama}`;
}
