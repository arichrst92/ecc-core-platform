/**
 * Chat (Els App 2.5.2 & Portal) — /admin/me/chat (jemaat & admin; isi hanya untuk anggota ruang).
 *
 *   GET    /config                       { enabled, maxImageMb, maxVoiceMb, unread }
 *   GET    /unread                       { unread }  (angka di ikon Chat)
 *   GET    /rooms?scope=semua|ruang|pribadi&portal=1   daftar percakapan (portal=1: + ruang petugas menu Portal)
 *   GET    /room-for?jenis=&refId=&cabangId=   buka / buat ruang dari fitur → { roomId }
 *   GET    /rooms/:id                    detail (anggota ringkas, pesan tersemat, hak)
 *   GET    /rooms/:id/members?q=         untuk @nama
 *   GET    /rooms/:id/messages?before=&limit=
 *   POST   /rooms/:id/messages           { isi, replyToId?, mentions? }
 *   POST   /rooms/:id/files              multipart file + jenis=GAMBAR|VOICE|FILE (+ isi keterangan; FILE = dokumen maks 20 MB)
 *   POST   /rooms/:id/read
 *   POST   /rooms/:id/mute               { sampai: '8j' | '1m' | 'selalu' | null }
 *   POST   /messages/:id/pin | /unpin    (moderator, maks 3)
 *   PATCH  /messages/:id                 { isi } ubah pesan teks sendiri (tanpa batas waktu → editedAt)
 *   DELETE /messages/:id                 (pengirim / moderator)
 *   POST   /messages/:id/report          { alasan, catatan? }
 *   /keluarga/*                         chat keluarga (me-chat-keluarga.ts)
 *
 * Waktu dalam ISO UTC; app & Portal memformat di zona waktu perangkat pembaca.
 */
import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@ecc/database';
import { BadRequest, Forbidden, NotFound, Unauthorized } from '../../lib/errors.js';
import { currentSimulasi } from '../../lib/simulasi.js';
import { emitTo } from '../../lib/chat-ws.js';
import {
  GROUP_JENIS,
  MAX_PINS,
  UUID_RE,
  assertChatOn,
  canSend,
  chatConfig,
  defDoa,
  defFeedback,
  defGroup,
  defHomecell,
  defKabar,
  defKonseling,
  defPelayanan,
  defTanyaPic,
  ensureMyRooms,
  isModerator,
  membersMap,
  peopleOf,
  postMessage,
  preview,
  roomAccess,
  roomAudience,
  roomTitle,
  serializeMany,
  serializeMessage,
  unreadTotal,
  upsertRoom,
} from '../../lib/chat.js';
import { chatUpload, deleteChatFile, saveChatFile, CHAT_FILE_MAX_MB } from '../../lib/chat-files.js';
import { hasMenuAccessFor } from '../../middleware/require-menu.js';
import { encryptText } from '../../lib/crypto-at-rest.js';
import { chatKeluargaRouter } from './me-chat-keluarga.js';
import { scheduleBadgeSync } from '../../lib/push.js';
import { audit } from '../../lib/audit.js';

export const meChatRouter = Router();

meChatRouter.use((_req, res, next) => {
  if (currentSimulasi()) {
    res.status(403).json({ success: false, error: { code: 'CHAT_PRIVAT', message: 'Chat tidak bisa dibuka dalam mode Simulasi.' } });
    return;
  }
  next();
});

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user.jemaatId;
}

// Chat keluarga (2.5.2): buat ruang dari halaman Keluarga, kelola anggota.
meChatRouter.use('/keluarga', chatKeluargaRouter);

meChatRouter.get('/config', async (req, res) => {
  const jid = me(req);
  const cfg = await chatConfig();
  res.json({ success: true, data: { ...cfg, maxFileMb: CHAT_FILE_MAX_MB, unread: cfg.enabled ? await unreadTotal(jid) : 0 } });
});

meChatRouter.get('/unread', async (req, res) => {
  const jid = me(req);
  const cfg = await chatConfig();
  res.json({ success: true, data: { enabled: cfg.enabled, unread: cfg.enabled ? await unreadTotal(jid) : 0 } });
});

// ------------------------------------------------------------------ daftar percakapan

let ensureAt = new Map<string, number>();
meChatRouter.get('/rooms', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const scope = z.enum(['semua', 'ruang', 'pribadi']).catch('semua').parse(req.query.scope);
  const portal = req.query.portal === '1';
  // Sinkron ruang kelompok milik saya paling sering tiap 2 menit per orang.
  if (Date.now() - (ensureAt.get(jid) ?? 0) > 120_000) {
    ensureAt.set(jid, Date.now());
    if (ensureAt.size > 20_000) ensureAt = new Map();
    await ensureMyRooms(jid).catch(() => {});
  }
  const mine = await prisma.chatMember.findMany({ where: { jemaatId: jid, leftAt: null, peran: { not: 'DIKELUARKAN' } }, select: { roomId: true, mutedUntil: true, clearedAt: true } });
  const roomIds = new Set(mine.map((m) => m.roomId));
  const muted = new Map(mine.map((m) => [m.roomId, m.mutedUntil]));
  // "Hapus chat" pribadi: tersembunyi sampai ada pesan baru setelah dihapus.
  const clearedBy = new Map(mine.filter((m) => m.clearedAt).map((m) => [m.roomId, m.clearedAt!]));
  const poolMenus: string[] = [];
  if (portal) for (const menu of ['feedback', 'kabar-jemaat']) if (await hasMenuAccessFor({ jemaatId: jid }, menu, 'read')) poolMenus.push(menu);
  const roomsAll = await prisma.chatRoom.findMany({
    where: {
      OR: [{ id: { in: [...roomIds] } }, ...(poolMenus.length ? [{ portalMenu: { in: poolMenus }, lastMessageAt: { not: null } }] : [])],
      ...(scope === 'ruang' ? { jenis: { in: [...GROUP_JENIS] } } : scope === 'pribadi' ? { jenis: { notIn: [...GROUP_JENIS] } } : {}),
    },
    orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: 200,
  });
  const rooms = roomsAll.filter((r) => {
    const c = clearedBy.get(r.id);
    return !c || (!!r.lastMessageAt && r.lastMessageAt > c);
  });
  const ids = rooms.map((r) => r.id);
  const [lasts, unread, members] = await Promise.all([
    ids.length
      ? prisma.$queryRaw<{ room_id: string; id: string; sender_id: string | null; jenis: string; isi: string | null; deleted_at: Date | null; created_at: Date; via_portal: boolean; file_name: string | null }[]>`
          SELECT DISTINCT ON (room_id) room_id::text, id::text, sender_id::text, jenis, isi, deleted_at, created_at, via_portal, file_name
          FROM chat_message WHERE room_id = ANY(${ids}::uuid[]) ORDER BY room_id, created_at DESC`
      : [],
    ids.length
      ? prisma.$queryRaw<{ room_id: string; n: number; mention: number }[]>`
          SELECT cm.room_id::text, count(m.id)::int AS n, count(m.id) FILTER (WHERE ${jid}::uuid = ANY(m.mentions))::int AS mention
          FROM chat_member cm JOIN chat_message m ON m.room_id = cm.room_id AND m.deleted_at IS NULL
            AND m.sender_id IS DISTINCT FROM cm.jemaat_id AND m.created_at > COALESCE(cm.last_read_at, cm.joined_at)
          WHERE cm.jemaat_id = ${jid}::uuid AND cm.room_id = ANY(${ids}::uuid[]) GROUP BY cm.room_id`
      : [],
    prisma.chatMember.findMany({ where: { roomId: { in: rooms.filter((r) => !(GROUP_JENIS as readonly string[]).includes(r.jenis)).map((r) => r.id) } }, select: { roomId: true, jemaatId: true, peran: true, anonim: true, leftAt: true } }),
  ]);
  const lastBy = new Map(lasts.map((l) => [l.room_id, l]));
  const unBy = new Map(unread.map((u) => [u.room_id, u]));
  const people = await peopleOf([...members.map((m) => m.jemaatId), ...lasts.map((l) => l.sender_id)]);
  const memBy = new Map<string, typeof members>();
  for (const m of members) memBy.set(m.roomId, [...(memBy.get(m.roomId) ?? []), m]);
  const anonOf = new Set(members.filter((m) => m.anonim).map((m) => `${m.roomId}:${m.jemaatId}`));
  const now = Date.now();
  res.json({
    success: true,
    data: rooms.map((r) => {
      const l = lastBy.get(r.id);
      const isMember = roomIds.has(r.id);
      const senderName = !l
        ? null
        : l.sender_id === jid
          ? 'Anda'
          : l.via_portal
            ? 'Admin ECC'
            : anonOf.has(`${r.id}:${l.sender_id}`)
              ? 'Pengirim anonim'
              : (people.get(l.sender_id ?? '')?.nama ?? '').split(' ')[0];
      const u = unBy.get(r.id);
      return {
        id: r.id,
        jenis: r.jenis,
        title: roomTitle(r, jid, memBy.get(r.id) ?? [], people),
        // Foto lawan chat untuk percakapan pribadi (2.5.2): 1 pihak lain yang tidak anonim; selain itu null (ikon).
        avatar: (() => {
          if ((GROUP_JENIS as readonly string[]).includes(r.jenis) || !isMember) return null;
          const others = (memBy.get(r.id) ?? []).filter((m) => m.jemaatId !== jid && !m.leftAt && m.peran !== 'DIKELUARKAN');
          if (others.length !== 1 || others[0]!.anonim) return null;
          const p = people.get(others[0]!.jemaatId);
          return p ? { nama: p.nama, fotoUrl: p.fotoUrl ?? null } : null;
        })(),
        bisaHapus: isMember && !(GROUP_JENIS as readonly string[]).includes(r.jenis),
        ruang: (GROUP_JENIS as readonly string[]).includes(r.jenis),
        lastMessage: l ? { preview: preview({ jenis: l.jenis, isi: l.isi, deletedAt: l.deleted_at, fileName: l.file_name }), senderName, at: l.created_at.toISOString() } : null,
        unread: isMember ? (u?.n ?? 0) : l && !l.via_portal && l.sender_id !== jid ? 1 : 0,
        mention: (u?.mention ?? 0) > 0,
        muted: !!muted.get(r.id) && muted.get(r.id)!.getTime() > now,
        ditutup: !!r.ditutupAt,
        viaPortal: !isMember,
        lastAt: (r.lastMessageAt ?? r.createdAt).toISOString(),
      };
    }),
  });
});

// ------------------------------------------------------------------ buka ruang dari fitur

meChatRouter.get('/room-for', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const q = z
    .object({
      jenis: z.enum(['HOMECELL', 'PELAYANAN', 'PELAYANAN_GLOBAL', 'GROUP', 'KONSELING', 'DOA', 'KABAR', 'TANYA_PIC', 'FEEDBACK']),
      refId: z.string().regex(UUID_RE, 'refId tidak valid'),
      cabangId: z.string().regex(UUID_RE).optional(),
    })
    .parse(req.query);
  let def;
  switch (q.jenis) {
    case 'HOMECELL':
      def = await defHomecell(q.refId);
      break;
    case 'PELAYANAN': {
      const cab = q.cabangId ?? (await prisma.jemaat.findUnique({ where: { id: jid }, select: { cabangId: true } }))?.cabangId ?? null;
      def = await defPelayanan(q.refId, cab);
      if (!def) throw BadRequest('Ruang pelayanan cabang ini belum ada (minimal 2 anggota). Gunakan ruang "Semua cabang".');
      break;
    }
    case 'PELAYANAN_GLOBAL':
      def = await defPelayanan(q.refId, null);
      break;
    case 'GROUP':
      def = await defGroup(q.refId);
      break;
    case 'KONSELING':
      def = await defKonseling(q.refId);
      if (!def) throw BadRequest('Chat terbuka setelah konselor ditugaskan.');
      break;
    case 'DOA':
      def = await defDoa(q.refId);
      if (!def) throw BadRequest('Chat terbuka setelah petugas doa ditugaskan.');
      break;
    case 'KABAR':
      def = await defKabar(q.refId);
      break;
    case 'TANYA_PIC': {
      const h = await prisma.homecell.findUnique({ where: { id: q.refId }, select: { picJemaatId: true } });
      if (h?.picJemaatId === jid) throw BadRequest('Anda pemimpin homecell ini.');
      // Hanya ke pemimpin homecell; tanpa pemimpin → tidak ada yang bisa membalas.
      if (!h?.picJemaatId) throw BadRequest('Homecell ini belum punya pemimpin. Coba homecell lain atau hubungi gereja.');
      def = await defTanyaPic(q.refId, jid);
      break;
    }
    case 'FEEDBACK':
      def = await defFeedback(q.refId);
      break;
  }
  if (!def) throw NotFound('Ruang chat tidak tersedia.');
  if (!def.members.has(jid) && !def.portalMenu) throw Forbidden('Anda bukan anggota percakapan ini.');
  const room = await upsertRoom(def, { keepExtra: q.jenis === 'KABAR' });
  await roomAccess(room.id, jid); // memastikan boleh membuka
  res.json({ success: true, data: { roomId: room.id } });
});

// ------------------------------------------------------------------ detail & pesan

meChatRouter.get('/rooms/:id', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  const [ms, pins] = await Promise.all([
    prisma.chatMember.findMany({ where: { roomId: a.room.id }, select: { jemaatId: true, peran: true, anonim: true, leftAt: true, lastReadAt: true } }),
    prisma.chatMessage.findMany({ where: { roomId: a.room.id, pinnedAt: { not: null }, deletedAt: null, ...(a.member?.clearedAt ? { createdAt: { gt: a.member.clearedAt } } : {}) }, orderBy: { pinnedAt: 'desc' }, take: MAX_PINS }),
  ]);
  const active = ms.filter((m) => !m.leftAt && m.peran !== 'DIKELUARKAN');
  const people = await peopleOf(active.map((m) => m.jemaatId));
  const isGroup = (GROUP_JENIS as readonly string[]).includes(a.room.jenis);
  const others = active.filter((m) => m.jemaatId !== jid);
  // ✓✓ hanya di 1-lawan-1: waktu baca terakhir pihak lain.
  const otherReadAt = !isGroup ? others.map((m) => m.lastReadAt?.getTime() ?? 0).reduce((x, y) => Math.max(x, y), 0) : 0;
  res.json({
    success: true,
    data: {
      id: a.room.id,
      jenis: a.room.jenis,
      title: roomTitle(a.room, jid, ms, people),
      ruang: isGroup,
      jumlahAnggota: active.length,
      moderator: active.filter((m) => m.peran === 'MODERATOR').map((m) => people.get(m.jemaatId)?.nama ?? '').filter(Boolean),
      pihakLain: isGroup ? [] : others.map((m) => (m.anonim ? { id: null, nama: 'Pengirim anonim', fotoUrl: null } : { id: m.jemaatId, nama: people.get(m.jemaatId)?.nama ?? '', fotoUrl: people.get(m.jemaatId)?.fotoUrl ?? null })),
      pinned: await serializeMany(pins, jid, a.room),
      saya: { peran: a.member?.peran ?? 'PORTAL', anonim: !!a.member?.anonim, mutedUntil: a.member?.mutedUntil?.toISOString() ?? null, moderator: isModerator(a) },
      bisaKirim: canSend(a),
      ditutup: !!a.room.ditutupAt,
      lainDibacaAt: otherReadAt ? new Date(otherReadAt).toISOString() : null,
      viaPortal: !a.member,
    },
  });
});

meChatRouter.get('/rooms/:id/members', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const ms = await prisma.chatMember.findMany({ where: { roomId: a.room.id, leftAt: null, peran: { not: 'DIKELUARKAN' }, anonim: false }, select: { jemaatId: true, peran: true } });
  const people = await peopleOf(ms.map((m) => m.jemaatId));
  const list = ms
    .filter((m) => m.jemaatId !== jid)
    .map((m) => ({ id: m.jemaatId, nama: people.get(m.jemaatId)?.nama ?? '', fotoUrl: people.get(m.jemaatId)?.fotoUrl ?? null, peran: m.peran, cabang: people.get(m.jemaatId)?.cabang ?? null }))
    .filter((m) => !q || m.nama.toLowerCase().includes(q))
    .sort((x, y) => x.nama.localeCompare(y.nama))
    .slice(0, 50);
  res.json({ success: true, data: list });
});

meChatRouter.get('/rooms/:id/messages', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);
  const before = typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
  const after = typeof req.query.after === 'string' && !Number.isNaN(Date.parse(req.query.after)) ? new Date(req.query.after) : null;
  // Pesan sebelum "Hapus chat" disembunyikan untuk anggota ini.
  const cleared = a.member?.clearedAt ?? null;
  const range = before ? { lt: before } : after ? { gt: after } : {};
  const rows = await prisma.chatMessage.findMany({
    where: { roomId: a.room.id, ...(cleared || before || after ? { createdAt: { ...range, ...(cleared ? { gt: after && after > cleared ? after : cleared } : {}) } } : {}) },
    orderBy: { createdAt: after ? 'asc' : 'desc' },
    take: limit,
  });
  const ordered = after ? rows : rows.reverse();
  res.json({ success: true, data: await serializeMany(ordered, jid, a.room), meta: { hasMore: !after && rows.length === limit } });
});

const textSchema = z.object({
  isi: z.string().max(4000),
  replyToId: z.string().regex(UUID_RE).nullish(),
  mentions: z.array(z.string().regex(UUID_RE)).max(20).optional(),
});

meChatRouter.post('/rooms/:id/messages', async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  const b = textSchema.parse(req.body ?? {});
  const r = await postMessage(a, jid, { jenis: 'TEKS', isi: b.isi, replyToId: b.replyToId, mentions: b.mentions });
  res.status(201).json({ success: true, data: (await serializeMany([r.msg], jid, a.room))[0] });
});

meChatRouter.post('/rooms/:id/files', chatUpload(), async (req, res) => {
  await assertChatOn();
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  if (!canSend(a)) throw Forbidden(a.room.ditutupAt ? 'Percakapan ini sudah ditutup.' : 'Anda tidak bisa mengirim pesan di sini.');
  const jenis = z.enum(['GAMBAR', 'VOICE', 'FILE']).parse(req.body?.jenis);
  if (!req.file) throw BadRequest('Pilih file dulu.');
  const id = crypto.randomUUID();
  const f = await saveChatFile(a.room.id, id, jenis, req.file);
  const isi = typeof req.body?.isi === 'string' ? req.body.isi.slice(0, 1000) : null;
  const replyToId = typeof req.body?.replyToId === 'string' && UUID_RE.test(req.body.replyToId) ? req.body.replyToId : null;
  try {
    const r = await postMessage(a, jid, { id, jenis, isi, replyToId, file: f });
    res.status(201).json({ success: true, data: (await serializeMany([r.msg], jid, a.room))[0] });
  } catch (e) {
    await deleteChatFile(a.room.id, f.name);
    throw e;
  }
});

meChatRouter.post('/rooms/:id/read', async (req, res) => {
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  if (a.member) {
    const at = new Date();
    await prisma.chatMember.update({ where: { id: a.member.id }, data: { lastReadAt: at } });
    scheduleBadgeSync(jid); // angka di ikon iPhone (lonceng + chat)
    if (!(GROUP_JENIS as readonly string[]).includes(a.room.jenis)) emitTo(await roomAudience(a.room.id), { t: 'read', roomId: a.room.id, jemaatId: jid, at: at.toISOString() });
  }
  res.json({ success: true, data: { ok: true } });
});

meChatRouter.post('/rooms/:id/mute', async (req, res) => {
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  if (!a.member) throw BadRequest('Hanya anggota percakapan yang bisa membisukan.');
  const { sampai } = z.object({ sampai: z.enum(['8j', '1m', 'selalu']).nullable() }).parse(req.body ?? {});
  const until = sampai === '8j' ? new Date(Date.now() + 8 * 3600_000) : sampai === '1m' ? new Date(Date.now() + 7 * 86_400_000) : sampai === 'selalu' ? new Date('9999-12-31T00:00:00Z') : null;
  await prisma.chatMember.update({ where: { id: a.member.id }, data: { mutedUntil: until } });
  res.json({ success: true, data: { mutedUntil: until?.toISOString() ?? null } });
});

// "Hapus chat" (2026-12): hanya percakapan pribadi & hanya untuk saya — pesan lama disembunyikan,
// percakapan hilang dari daftar sampai ada pesan baru. Pihak lain tetap melihat riwayatnya.
meChatRouter.post('/rooms/:id/clear', async (req, res) => {
  const jid = me(req);
  const a = await roomAccess(String(req.params.id), jid);
  if (!a.member) throw BadRequest('Hanya anggota percakapan yang bisa menghapus chat.');
  if ((GROUP_JENIS as readonly string[]).includes(a.room.jenis)) throw BadRequest('Chat ruang kelompok tidak bisa dihapus. Bisukan bila tidak ingin diganggu.');
  const at = new Date();
  await prisma.chatMember.update({ where: { id: a.member.id }, data: { clearedAt: at, lastReadAt: at } });
  scheduleBadgeSync(jid);
  // Isi chat tidak dicatat (pribadi) — hanya kejadiannya.
  audit(req, { action: 'UPDATE', resource: 'chat_room', resourceId: a.room.id, resourceLabel: `Hapus chat (untuk diri sendiri) · ${a.room.jenis}`, metadata: { kind: 'chat-clear' } });
  res.json({ success: true, data: { ok: true } });
});

// ------------------------------------------------------------------ tindakan per pesan

async function loadMsg(req: Request) {
  const jid = me(req);
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) throw NotFound('Pesan tidak ditemukan');
  const msg = await prisma.chatMessage.findUnique({ where: { id } });
  if (!msg) throw NotFound('Pesan tidak ditemukan');
  const a = await roomAccess(msg.roomId, jid);
  return { jid, msg, a };
}

for (const [path, pin] of [['pin', true], ['unpin', false]] as const) {
  meChatRouter.post(`/messages/:id/${path}`, async (req, res) => {
    await assertChatOn();
    const { jid, msg, a } = await loadMsg(req);
    if (!isModerator(a)) throw Forbidden('Hanya moderator ruang yang bisa menyematkan pesan.');
    if (msg.deletedAt) throw BadRequest('Pesan sudah dihapus.');
    if (pin) {
      const n = await prisma.chatMessage.count({ where: { roomId: msg.roomId, pinnedAt: { not: null }, deletedAt: null } });
      if (n >= MAX_PINS && !msg.pinnedAt) throw BadRequest(`Maksimal ${MAX_PINS} pesan tersemat. Lepas salah satu dulu.`);
    }
    await prisma.chatMessage.update({ where: { id: msg.id }, data: pin ? { pinnedAt: new Date(), pinnedById: jid } : { pinnedAt: null, pinnedById: null } });
    emitTo(await roomAudience(msg.roomId), { t: 'pin', roomId: msg.roomId, messageId: msg.id, pinned: pin });
    audit(req, { action: 'UPDATE', resource: 'chat_message', resourceId: msg.id, resourceLabel: `Pesan ${pin ? 'disematkan' : 'dilepas dari sematan'} · ${a.room.nama}` });
    res.json({ success: true, data: { ok: true } });
  });
}

meChatRouter.patch('/messages/:id', async (req, res) => {
  await assertChatOn();
  const { jid, msg, a } = await loadMsg(req);
  if (msg.senderId !== jid) throw Forbidden('Anda hanya bisa mengubah pesan sendiri.');
  if (msg.deletedAt) throw BadRequest('Pesan sudah dihapus.');
  if (msg.jenis !== 'TEKS') throw BadRequest('Hanya pesan teks yang bisa diubah. Gambar / voice note: hapus lalu kirim ulang.');
  if (!canSend(a)) throw Forbidden(a.room.ditutupAt ? 'Percakapan ini sudah ditutup.' : 'Anda tidak bisa mengubah pesan di sini.');
  const { isi } = z.object({ isi: z.string().max(4000) }).parse(req.body ?? {});
  const teks = isi.trim();
  if (!teks) throw BadRequest('Pesan kosong. Untuk menghapus, pakai Hapus.');
  const updated = await prisma.chatMessage.update({
    where: { id: msg.id },
    data: { isi: (encryptText(teks) as string) ?? teks, editedAt: new Date() },
  });
  // Realtime: tiap anggota mendapat bentuk pesan sesuai sudut pandangnya (anonim). Tanpa push baru.
  const [{ map: members }, people, replies] = await Promise.all([
    membersMap(msg.roomId),
    peopleOf([updated.senderId]),
    updated.replyToId ? prisma.chatMessage.findMany({ where: { id: updated.replyToId } }) : Promise.resolve([]),
  ]);
  const repMap = new Map(replies.map((r) => [r.id, r]));
  for (const r of replies) if (r.senderId && !people.has(r.senderId)) for (const [k, v] of await peopleOf([r.senderId])) people.set(k, v);
  const ctx = (viewerId: string) => ({ viewerId, room: a.room, members, people, replies: repMap });
  for (const id of new Set([...(await roomAudience(msg.roomId)), jid])) {
    emitTo([id], { t: 'edit', roomId: msg.roomId, message: serializeMessage(updated, ctx(id)) });
  }
  res.json({ success: true, data: serializeMessage(updated, ctx(jid)) });
});

meChatRouter.delete('/messages/:id', async (req, res) => {
  const { jid, msg, a } = await loadMsg(req);
  if (msg.senderId !== jid && !isModerator(a)) throw Forbidden('Anda hanya bisa menghapus pesan sendiri.');
  if (!msg.deletedAt) {
    await prisma.chatMessage.update({ where: { id: msg.id }, data: { deletedAt: new Date(), deletedById: jid, pinnedAt: null, isi: null } });
    await deleteChatFile(msg.roomId, msg.fileName);
    emitTo(await roomAudience(msg.roomId), { t: 'del', roomId: msg.roomId, messageId: msg.id });
    // Isi pesan tidak dicatat (privasi) — hanya siapa & ruang.
    audit(req, {
      action: 'DELETE',
      resource: 'chat_message',
      resourceId: msg.id,
      resourceLabel: `Pesan dihapus ${msg.senderId === jid ? 'pengirim' : 'moderator'} · ${a.room.nama}`,
      metadata: { roomId: msg.roomId, jenis: a.room.jenis },
    });
  }
  res.json({ success: true, data: { ok: true } });
});

meChatRouter.post('/messages/:id/report', async (req, res) => {
  const { jid, msg } = await loadMsg(req);
  if (msg.senderId === jid) throw BadRequest('Tidak bisa melaporkan pesan sendiri.');
  const b = z.object({ alasan: z.enum(['TIDAK_PANTAS', 'SPAM', 'BAHAYA', 'LAINNYA']), catatan: z.string().trim().max(500).nullish() }).parse(req.body ?? {});
  await prisma.chatReport.upsert({
    where: { messageId_reporterId: { messageId: msg.id, reporterId: jid } },
    create: { messageId: msg.id, roomId: msg.roomId, reporterId: jid, alasan: b.alasan, catatan: b.catatan ?? null },
    update: { alasan: b.alasan, catatan: b.catatan ?? null, status: 'BARU' },
  });
  audit(req, { action: 'CREATE', resource: 'chat_report', resourceId: msg.id, resourceLabel: `Pesan dilaporkan (${b.alasan.toLowerCase().replace('_', ' ')})`, metadata: { roomId: msg.roomId } });
  res.json({ success: true, data: { ok: true }, message: 'Laporan terkirim ke admin. Terima kasih.' });
});
