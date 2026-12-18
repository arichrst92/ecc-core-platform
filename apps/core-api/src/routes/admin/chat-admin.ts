/**
 * Portal → Chat (pengelolaan) — /admin/chat
 *   Menu 'chat' (read = buka Chat di Portal; write = buat ruang admin & pesan antar-admin)
 *   Menu 'chat-moderasi' (read = lihat laporan; write = tindak laporan & pengaturan / saklar darurat)
 *
 *   GET  /config                 PUT /config { enabled, maxImageMb, maxVoiceMb }
 *   GET  /reports?status=BARU|SELESAI      POST /reports/:id/tindak { tindakan, catatan? }
 *   GET  /kandidat?q=            pengguna Portal untuk ruang admin / pesan antar-admin
 *   POST /rooms { nama, memberIds }       PUT /rooms/:id/members { add, remove }
 *   POST /dm { jemaatId }
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requireMenu } from '../../middleware/require-menu.js';
import { resolveJemaatAccess } from '../../lib/menu-access.js';
import { createNotification } from '../../lib/notification.js';
import { closeAllChatSockets, emitTo } from '../../lib/chat-ws.js';
import { deleteChatFile } from '../../lib/chat-files.js';
import { UUID_RE, assertChatOn, chatConfig, invalidateChatConfig, peopleOf, roomAudience, serializeMany } from '../../lib/chat.js';

export const chatAdminRouter = Router();
const MOD_R = requireMenu('chat-moderasi');
const MOD_W = requireMenu('chat-moderasi', 'write');
const CHAT_W = requireMenu('chat', 'write');

chatAdminRouter.get('/config', MOD_R, async (_req, res) => {
  res.json({ success: true, data: await chatConfig() });
});

chatAdminRouter.put('/config', MOD_W, async (req, res) => {
  const b = z.object({ enabled: z.boolean(), maxImageMb: z.number().int().min(1).max(50), maxVoiceMb: z.number().int().min(1).max(50) }).parse(req.body ?? {});
  await prisma.appConfig.update({ where: { id: 'global' }, data: { chatEnabled: b.enabled, chatMaxImageMb: b.maxImageMb, chatMaxVoiceMb: b.maxVoiceMb } });
  invalidateChatConfig();
  if (!b.enabled) closeAllChatSockets();
  audit(req, { action: 'UPDATE', resource: 'chat_config', resourceLabel: `Chat ${b.enabled ? 'aktif' : 'DIMATIKAN'} · gambar ${b.maxImageMb} MB · voice ${b.maxVoiceMb} MB` });
  res.json({ success: true, data: await chatConfig() });
});

// ------------------------------------------------------------------ laporan

const ALASAN: Record<string, string> = { TIDAK_PANTAS: 'Tidak pantas / menyinggung', SPAM: 'Spam / jualan', BAHAYA: 'Membahayakan anak / orang lain', LAINNYA: 'Lainnya' };

chatAdminRouter.get('/reports', MOD_R, async (req, res) => {
  if (!req.user) throw Unauthorized();
  const status = req.query.status === 'SELESAI' ? { in: ['DITINDAK', 'DIABAIKAN'] } : 'BARU';
  const reps = await prisma.chatReport.findMany({ where: { status }, orderBy: { createdAt: 'desc' }, take: 100 });
  // Kelompokkan per pesan (beberapa orang bisa melaporkan pesan yang sama).
  const byMsg = new Map<string, typeof reps>();
  for (const r of reps) byMsg.set(r.messageId, [...(byMsg.get(r.messageId) ?? []), r]);
  const msgs = await prisma.chatMessage.findMany({ where: { id: { in: [...byMsg.keys()] } } });
  const rooms = new Map((await prisma.chatRoom.findMany({ where: { id: { in: msgs.map((m) => m.roomId) } } })).map((r) => [r.id, r]));
  const out = [];
  for (const m of msgs) {
    const room = rooms.get(m.roomId);
    if (!room) continue;
    const [before, after] = await Promise.all([
      prisma.chatMessage.findMany({ where: { roomId: m.roomId, createdAt: { lt: m.createdAt } }, orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.chatMessage.findMany({ where: { roomId: m.roomId, createdAt: { gt: m.createdAt } }, orderBy: { createdAt: 'asc' }, take: 5 }),
    ]);
    const ctx = await serializeMany([...before.reverse(), m, ...after], req.user.jemaatId, room);
    const rs = byMsg.get(m.id)!;
    const reporters = await peopleOf(rs.map((r) => r.reporterId));
    out.push({
      messageId: m.id,
      reportIds: rs.map((r) => r.id),
      room: { id: room.id, nama: room.nama, jenis: room.jenis },
      alasan: [...new Set(rs.map((r) => ALASAN[r.alasan] ?? r.alasan))],
      catatan: rs.map((r) => r.catatan).filter(Boolean),
      pelapor: rs.map((r) => reporters.get(r.reporterId)?.nama ?? '—'),
      status: rs[0]!.status,
      tindakan: rs[0]!.tindakan,
      createdAt: rs[rs.length - 1]!.createdAt.toISOString(),
      konteks: ctx,
    });
  }
  out.sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  res.json({ success: true, data: out, meta: { baru: await prisma.chatReport.count({ where: { status: 'BARU' } }) } });
});

chatAdminRouter.post('/reports/:messageId/tindak', MOD_W, async (req, res) => {
  if (!req.user) throw Unauthorized();
  const messageId = String(req.params.messageId);
  if (!UUID_RE.test(messageId)) throw NotFound('Laporan tidak ditemukan');
  const b = z.object({ tindakan: z.enum(['HAPUS', 'PERINGATKAN', 'KELUARKAN', 'ABAIKAN']), catatan: z.string().trim().max(300).nullish() }).parse(req.body ?? {});
  const msg = await prisma.chatMessage.findUnique({ where: { id: messageId } });
  if (!msg) throw NotFound('Pesan tidak ditemukan');
  const room = await prisma.chatRoom.findUnique({ where: { id: msg.roomId }, select: { nama: true } });
  if (b.tindakan === 'HAPUS' || b.tindakan === 'KELUARKAN') {
    if (!msg.deletedAt) {
      await prisma.chatMessage.update({ where: { id: msg.id }, data: { deletedAt: new Date(), deletedById: req.user.jemaatId, pinnedAt: null, isi: null } });
      await deleteChatFile(msg.roomId, msg.fileName);
      emitTo(await roomAudience(msg.roomId), { t: 'del', roomId: msg.roomId, messageId: msg.id });
    }
  }
  if (b.tindakan === 'KELUARKAN' && msg.senderId) {
    await prisma.chatMember.updateMany({ where: { roomId: msg.roomId, jemaatId: msg.senderId }, data: { peran: 'DIKELUARKAN', leftAt: new Date() } });
  }
  if ((b.tindakan === 'PERINGATKAN' || b.tindakan === 'KELUARKAN') && msg.senderId) {
    void createNotification({
      jemaatId: msg.senderId,
      type: 'CHAT_PERINGATAN',
      title: b.tindakan === 'KELUARKAN' ? 'Anda dikeluarkan dari ruang chat' : 'Peringatan dari admin chat',
      body: `${b.tindakan === 'KELUARKAN' ? `Anda dikeluarkan dari ruang "${room?.nama ?? ''}".` : `Pesan Anda di "${room?.nama ?? ''}" dilaporkan.`} Mari menjaga percakapan tetap saling membangun.${b.catatan ? ` Catatan admin: ${b.catatan}` : ''}`,
      actionUrl: '/chat',
      metadata: { roomId: msg.roomId },
    });
  }
  await prisma.chatReport.updateMany({
    where: { messageId: msg.id, status: 'BARU' },
    data: { status: b.tindakan === 'ABAIKAN' ? 'DIABAIKAN' : 'DITINDAK', tindakan: b.tindakan, ditanganiOlehId: req.user.jemaatId, ditanganiAt: new Date() },
  });
  audit(req, { action: 'UPDATE', resource: 'chat_report', resourceId: msg.id, resourceLabel: `Laporan chat: ${b.tindakan.toLowerCase()} (${room?.nama ?? ''})` });
  res.json({ success: true, data: { ok: true } });
});

// ------------------------------------------------------------------ ruang admin & pesan antar-admin

async function isPortalUser(jemaatId: string) {
  const u = await prisma.user.findFirst({ where: { jemaatId, isActive: true }, select: { id: true } });
  if (!u) return false;
  return (await resolveJemaatAccess(jemaatId)).canAccessPortal;
}

chatAdminRouter.get('/kandidat', requireMenu('chat'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) return res.json({ success: true, data: [] });
  const rows = await prisma.jemaat.findMany({
    where: { isActive: true, namaLengkap: { contains: q, mode: 'insensitive' }, user: { isActive: true } },
    select: { id: true, namaLengkap: true, cabang: { select: { nama: true } } },
    take: 25,
  });
  const out = [];
  for (const r of rows) if (await isPortalUser(r.id)) out.push({ id: r.id, nama: r.namaLengkap, cabang: r.cabang?.nama ?? null });
  res.json({ success: true, data: out.slice(0, 15) });
});

chatAdminRouter.post('/rooms', CHAT_W, async (req, res) => {
  await assertChatOn();
  if (!req.user) throw Unauthorized();
  const b = z.object({ nama: z.string().trim().min(3).max(100), memberIds: z.array(z.string().regex(UUID_RE)).max(300) }).parse(req.body ?? {});
  const ids = [...new Set([req.user.jemaatId, ...b.memberIds])];
  const room = await prisma.chatRoom.create({ data: { kunci: `ADM:${crypto.randomUUID()}`, jenis: 'ADMIN', nama: b.nama, createdById: req.user.jemaatId } });
  await prisma.chatMember.createMany({ data: ids.map((jemaatId) => ({ roomId: room.id, jemaatId, peran: jemaatId === req.user!.jemaatId ? 'MODERATOR' : 'ANGGOTA' })) });
  audit(req, { action: 'CREATE', resource: 'chat_room', resourceId: room.id, resourceLabel: `Ruang admin: ${b.nama} (${ids.length} anggota)` });
  res.status(201).json({ success: true, data: { roomId: room.id } });
});

chatAdminRouter.put('/rooms/:id/members', CHAT_W, async (req, res) => {
  if (!req.user) throw Unauthorized();
  const id = String(req.params.id);
  const room = UUID_RE.test(id) ? await prisma.chatRoom.findUnique({ where: { id } }) : null;
  if (!room || room.jenis !== 'ADMIN') throw NotFound('Ruang admin tidak ditemukan');
  const mod = await prisma.chatMember.findFirst({ where: { roomId: id, jemaatId: req.user.jemaatId, peran: 'MODERATOR', leftAt: null } });
  if (!mod) throw Forbidden('Hanya moderator ruang ini yang bisa mengubah anggota.');
  const b = z.object({ add: z.array(z.string().regex(UUID_RE)).max(300).default([]), remove: z.array(z.string().regex(UUID_RE)).max(300).default([]) }).parse(req.body ?? {});
  for (const j of b.add) {
    await prisma.chatMember.upsert({ where: { roomId_jemaatId: { roomId: id, jemaatId: j } }, create: { roomId: id, jemaatId: j }, update: { leftAt: null, peran: 'ANGGOTA' } });
  }
  if (b.remove.length) await prisma.chatMember.updateMany({ where: { roomId: id, jemaatId: { in: b.remove.filter((x) => x !== req.user!.jemaatId) } }, data: { leftAt: new Date() } });
  audit(req, { action: 'UPDATE', resource: 'chat_room', resourceId: id, resourceLabel: `Ruang admin ${room.nama}: +${b.add.length} / −${b.remove.length} anggota`, metadata: { add: b.add, remove: b.remove } });
  res.json({ success: true, data: { ok: true } });
});

chatAdminRouter.post('/dm', requireMenu('chat'), async (req, res) => {
  await assertChatOn();
  if (!req.user) throw Unauthorized();
  const { jemaatId } = z.object({ jemaatId: z.string().regex(UUID_RE) }).parse(req.body ?? {});
  if (jemaatId === req.user.jemaatId) throw BadRequest('Tidak bisa mengirim pesan ke diri sendiri.');
  if (!(await isPortalUser(jemaatId))) throw BadRequest('Pesan antar-admin hanya untuk pengguna Portal.');
  const [x, y] = [req.user.jemaatId, jemaatId].sort();
  const room = await prisma.chatRoom.upsert({ where: { kunci: `DM:${x}:${y}` }, create: { kunci: `DM:${x}:${y}`, jenis: 'DM', nama: 'Pesan admin', createdById: req.user.jemaatId }, update: {} });
  for (const j of [x!, y!]) {
    await prisma.chatMember.upsert({ where: { roomId_jemaatId: { roomId: room.id, jemaatId: j } }, create: { roomId: room.id, jemaatId: j, peran: 'PETUGAS' }, update: { leftAt: null } });
  }
  if (room.createdAt.getTime() > Date.now() - 5000) audit(req, { action: 'CREATE', resource: 'chat_room', resourceId: room.id, resourceLabel: 'Pesan antar-admin dimulai', metadata: { dengan: jemaatId } });
  res.json({ success: true, data: { roomId: room.id } });
});

/** Ringkasan untuk badge Portal (laporan baru). */
export async function chatReportCount() {
  return prisma.chatReport.count({ where: { status: 'BARU' } });
}

