/**
 * Chat keluarga (Els App 2.5.2) — /admin/me/chat/keluarga (dipasang di me-chat.ts).
 *
 * Ruang KELUARGA dibuat jemaat dari halaman Keluarga: memilih anggota dari daftar keluarganya
 * (hubungan keluarga langsung, lewat pasangan, tanggungan — sama dengan menu Keluarga; tamu
 * tidak ikut) yang sudah memakai Els App. Pembuat = moderator (menambah, mengeluarkan, mengganti
 * nama); setiap anggota bisa keluar. Anak < 13 tahun hanya bisa ditambahkan oleh orang tua / wali
 * (relasi Anak / Tanggungan / wali utama) — ruang lain tetap tanpa anak < 13.
 *
 *   GET    /kandidat?roomId=          keluarga saya + boleh/tidaknya ditambahkan (+ sudah anggota)
 *   POST   /                          { nama, anggotaIds[] } → { roomId }
 *   GET    /:id                       anggota & hak saya
 *   PATCH  /:id                       { nama }                (moderator)
 *   POST   /:id/anggota               { anggotaIds[] }        (moderator)
 *   DELETE /:id/anggota/:jemaatId                             (moderator)
 *   POST   /:id/keluar                                        (anggota; moderator terakhir → digantikan anggota terlama)
 */
import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { familyOf } from '../../lib/family.js';
import { KIDS_MAX_AGE } from '../../lib/reservasi-window.js';
import { UUID_RE, assertChatOn, postMessage, roomAccess } from '../../lib/chat.js';
import { sendPush } from '../../lib/push.js';

export const chatKeluargaRouter = Router();

const MAX_RUANG = 5; // ruang keluarga aktif yang dibuat satu orang
const MAX_ANGGOTA = 30;
const RELASI_ANAK = new Set(['Anak Laki-Laki', 'Anak Perempuan', 'Tanggungan']);

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}

function usiaOf(tgl: Date | null): number | null {
  if (!tgl) return null;
  const n = new Date();
  let u = n.getFullYear() - tgl.getFullYear();
  if (n.getMonth() < tgl.getMonth() || (n.getMonth() === tgl.getMonth() && n.getDate() < tgl.getDate())) u--;
  return u;
}

type Kandidat = { id: string; nama: string; fotoUrl: string | null; relasi: string; bisa: boolean; alasan: string | null; anak: boolean };

/** Keluarga saya (bukan tamu) + boleh/tidaknya saya tambahkan ke ruang keluarga. */
async function kandidatOf(jemaatId: string): Promise<Kandidat[]> {
  const fam = await familyOf(jemaatId);
  const ids = [...fam.entries()].filter(([, rel]) => rel !== 'Tamu').map(([id]) => id);
  if (!ids.length) return [];
  const rows = await prisma.jemaat.findMany({
    where: { id: { in: ids }, isActive: true, isTamu: false },
    select: { id: true, namaLengkap: true, fotoUrl: true, tanggalLahir: true, onboardedAt: true, primaryGuardianId: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const relasi = fam.get(id)!;
    const usia = usiaOf(r.tanggalLahir);
    const anak = usia != null && usia < KIDS_MAX_AGE;
    let alasan: string | null = null;
    if (!r.onboardedAt) alasan = 'Belum memakai Els App';
    else if (anak && !(RELASI_ANAK.has(relasi) || r.primaryGuardianId === jemaatId)) alasan = `Anak di bawah ${KIDS_MAX_AGE} tahun — hanya orang tua / wali yang bisa menambahkan`;
    return [{ id, nama: r.namaLengkap, fotoUrl: r.fotoUrl, relasi, bisa: !alasan, alasan, anak }];
  });
}

async function namaOf(id: string) {
  return (await prisma.jemaat.findUnique({ where: { id }, select: { namaLengkap: true } }))?.namaLengkap ?? 'Anggota';
}

async function ruangKeluarga(id: string, jemaatId: string) {
  if (!UUID_RE.test(id)) throw NotFound('Ruang keluarga tidak ditemukan');
  const a = await roomAccess(id, jemaatId);
  if (a.room.jenis !== 'KELUARGA' || !a.member) throw NotFound('Ruang keluarga tidak ditemukan');
  return a;
}

/** Pesan sistem di ruang (mis. "Budi menambahkan Ani") — tampil di semua HP anggota. */
async function sistem(roomId: string, jemaatId: string, isi: string) {
  const a = await roomAccess(roomId, jemaatId).catch(() => null);
  if (a) await postMessage(a, jemaatId, { jenis: 'SISTEM', isi }).catch(() => {});
}

function pushDitambahkan(roomId: string, nama: string, oleh: string, ids: string[]) {
  if (!ids.length) return;
  void sendPush(
    ids.map((jemaatId) => ({ jemaatId })),
    { type: 'CHAT', group: 'CHAT', title: nama, body: `${oleh.split(' ')[0]} menambahkan Anda ke chat keluarga.`, actionUrl: `/chat/${roomId}`, metadata: { roomId }, collapseKey: `chat-${roomId}` },
  ).catch(() => {});
}

chatKeluargaRouter.get('/kandidat', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const roomId = typeof req.query.roomId === 'string' && UUID_RE.test(req.query.roomId) ? req.query.roomId : null;
  const list = await kandidatOf(jid);
  const sudah = roomId
    ? new Set((await prisma.chatMember.findMany({ where: { roomId, leftAt: null }, select: { jemaatId: true } })).map((m) => m.jemaatId))
    : new Set<string>();
  res.json({ success: true, data: list.map((k) => ({ ...k, sudahAnggota: sudah.has(k.id) })) });
});

const namaSchema = z.string().trim().min(3, 'Nama ruang minimal 3 huruf.').max(60, 'Nama ruang maksimal 60 huruf.');

chatKeluargaRouter.post('/', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const b = z.object({ nama: namaSchema, anggotaIds: z.array(z.string().regex(UUID_RE)).min(1, 'Pilih minimal satu anggota keluarga.').max(MAX_ANGGOTA) }).parse(req.body ?? {});
  const aktif = await prisma.chatRoom.count({ where: { jenis: 'KELUARGA', createdById: jid, ditutupAt: null } });
  if (aktif >= MAX_RUANG) throw BadRequest(`Anda sudah membuat ${MAX_RUANG} chat keluarga. Hapus / tinggalkan salah satu dulu.`);
  const kand = new Map((await kandidatOf(jid)).map((k) => [k.id, k]));
  const ids = [...new Set(b.anggotaIds)].filter((id) => id !== jid);
  for (const id of ids) {
    const k = kand.get(id);
    if (!k) throw BadRequest('Ada anggota yang bukan keluarga Anda. Muat ulang daftar.');
    if (!k.bisa) throw BadRequest(`${k.nama}: ${k.alasan}`);
  }
  const room = await prisma.chatRoom.create({ data: { kunci: `KL:${crypto.randomUUID()}`, jenis: 'KELUARGA', nama: b.nama, refId: jid, createdById: jid } });
  await prisma.chatMember.createMany({
    data: [jid, ...ids].map((jemaatId) => ({ roomId: room.id, jemaatId, peran: jemaatId === jid ? 'MODERATOR' : 'ANGGOTA' })),
  });
  const saya = await namaOf(jid);
  await sistem(room.id, jid, `${saya} membuat chat keluarga ini`);
  pushDitambahkan(room.id, b.nama, saya, ids);
  audit(req, { action: 'CREATE', resource: 'chat_room', resourceId: room.id, resourceLabel: `Chat keluarga (${ids.length + 1} anggota)` });
  res.status(201).json({ success: true, data: { roomId: room.id } });
});

chatKeluargaRouter.get('/:id', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await ruangKeluarga(String(req.params.id), jid);
  const ms = await prisma.chatMember.findMany({ where: { roomId: a.room.id, leftAt: null }, orderBy: { joinedAt: 'asc' }, select: { jemaatId: true, peran: true } });
  const people = await prisma.jemaat.findMany({ where: { id: { in: ms.map((m) => m.jemaatId) } }, select: { id: true, namaLengkap: true, fotoUrl: true } });
  const pm = new Map(people.map((p) => [p.id, p]));
  const fam = await familyOf(jid);
  res.json({
    success: true,
    data: {
      id: a.room.id,
      nama: a.room.nama,
      moderator: a.member?.peran === 'MODERATOR',
      anggota: ms.map((m) => ({
        id: m.jemaatId,
        nama: pm.get(m.jemaatId)?.namaLengkap ?? 'Akun dihapus',
        fotoUrl: pm.get(m.jemaatId)?.fotoUrl ?? null,
        relasi: m.jemaatId === jid ? null : (fam.get(m.jemaatId) ?? null),
        moderator: m.peran === 'MODERATOR',
        saya: m.jemaatId === jid,
      })),
    },
  });
});

async function assertModerator(id: string, jid: string) {
  const a = await ruangKeluarga(id, jid);
  if (a.member?.peran !== 'MODERATOR') throw Forbidden('Hanya pembuat chat keluarga yang bisa mengubahnya.');
  if (a.room.ditutupAt) throw BadRequest('Chat keluarga ini sudah ditutup.');
  return a;
}

chatKeluargaRouter.patch('/:id', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await assertModerator(String(req.params.id), jid);
  const { nama } = z.object({ nama: namaSchema }).parse(req.body ?? {});
  if (nama !== a.room.nama) {
    await prisma.chatRoom.update({ where: { id: a.room.id }, data: { nama } });
    await sistem(a.room.id, jid, `${await namaOf(jid)} mengganti nama menjadi "${nama}"`);
    audit(req, { action: 'UPDATE', resource: 'chat_room', resourceId: a.room.id, resourceLabel: 'Chat keluarga: nama diganti' });
  }
  res.json({ success: true, data: { ok: true } });
});

chatKeluargaRouter.post('/:id/anggota', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await assertModerator(String(req.params.id), jid);
  const { anggotaIds } = z.object({ anggotaIds: z.array(z.string().regex(UUID_RE)).min(1).max(MAX_ANGGOTA) }).parse(req.body ?? {});
  const aktif = await prisma.chatMember.findMany({ where: { roomId: a.room.id, leftAt: null }, select: { jemaatId: true } });
  const sudah = new Set(aktif.map((m) => m.jemaatId));
  const kand = new Map((await kandidatOf(jid)).map((k) => [k.id, k]));
  const baru = [...new Set(anggotaIds)].filter((id) => !sudah.has(id));
  if (sudah.size + baru.length > MAX_ANGGOTA) throw BadRequest(`Maksimal ${MAX_ANGGOTA} anggota per chat keluarga.`);
  for (const id of baru) {
    const k = kand.get(id);
    if (!k) throw BadRequest('Ada anggota yang bukan keluarga Anda. Muat ulang daftar.');
    if (!k.bisa) throw BadRequest(`${k.nama}: ${k.alasan}`);
  }
  for (const id of baru) {
    await prisma.chatMember.upsert({
      where: { roomId_jemaatId: { roomId: a.room.id, jemaatId: id } },
      create: { roomId: a.room.id, jemaatId: id },
      update: { leftAt: null, peran: 'ANGGOTA', joinedAt: new Date(), lastReadAt: null },
    });
  }
  if (baru.length) {
    const saya = await namaOf(jid);
    const namaBaru = baru.map((id) => kand.get(id)!.nama.split(' ')[0]).join(', ');
    await sistem(a.room.id, jid, `${saya} menambahkan ${namaBaru}`);
    audit(req, { action: 'UPDATE', resource: 'chat_room', resourceId: a.room.id, resourceLabel: `Chat keluarga: ${baru.length} anggota ditambahkan`, metadata: { ditambahkan: baru } });
    pushDitambahkan(a.room.id, a.room.nama, saya, baru);
  }
  res.json({ success: true, data: { ditambahkan: baru.length } });
});

chatKeluargaRouter.delete('/:id/anggota/:jemaatId', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await assertModerator(String(req.params.id), jid);
  const target = String(req.params.jemaatId ?? '');
  if (!UUID_RE.test(target)) throw NotFound('Anggota tidak ditemukan');
  if (target === jid) throw BadRequest('Untuk keluar sendiri, pakai Keluar dari chat.');
  const m = await prisma.chatMember.findFirst({ where: { roomId: a.room.id, jemaatId: target, leftAt: null } });
  if (!m) throw NotFound('Anggota tidak ditemukan');
  await prisma.chatMember.update({ where: { id: m.id }, data: { leftAt: new Date() } });
  await sistem(a.room.id, jid, `${await namaOf(jid)} mengeluarkan ${(await namaOf(target)).split(' ')[0]}`);
  audit(req, { action: 'UPDATE', resource: 'chat_room', resourceId: a.room.id, resourceLabel: 'Chat keluarga: anggota dikeluarkan', metadata: { dikeluarkan: target } });
  res.json({ success: true, data: { ok: true } });
});

chatKeluargaRouter.post('/:id/keluar', async (req, res) => {
  const jid = me(req);
  const a = await ruangKeluarga(String(req.params.id), jid);
  const nama = await namaOf(jid);
  await sistem(a.room.id, jid, `${nama} keluar dari chat`);
  await prisma.chatMember.update({ where: { id: a.member!.id }, data: { leftAt: new Date(), peran: 'ANGGOTA' } });
  const sisa = await prisma.chatMember.findMany({ where: { roomId: a.room.id, leftAt: null }, orderBy: { joinedAt: 'asc' } });
  if (!sisa.length) {
    await prisma.chatRoom.update({ where: { id: a.room.id }, data: { ditutupAt: new Date() } });
  } else if (a.member!.peran === 'MODERATOR' && !sisa.some((m) => m.peran === 'MODERATOR')) {
    // Pembuat keluar → anggota terlama menjadi pengelola.
    await prisma.chatMember.update({ where: { id: sisa[0]!.id }, data: { peran: 'MODERATOR' } });
    await sistem(a.room.id, sisa[0]!.jemaatId, `${await namaOf(sisa[0]!.jemaatId)} sekarang mengelola chat ini`);
  }
  audit(req, { action: 'UPDATE', resource: 'chat_room', resourceId: a.room.id, resourceLabel: sisa.length ? 'Keluar dari chat keluarga' : 'Keluar dari chat keluarga (chat ditutup)' });
  res.json({ success: true, data: { ok: true } });
});
