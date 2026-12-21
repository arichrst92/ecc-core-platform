/**
 * Push notifikasi ke HP (Els App 2.5.2+) lewat Expo Push Service
 * (https://exp.host/--/api/v2/push/send → FCM / APNs).
 *
 *  - Alamat push per HP: tabel push_token (didaftarkan app setelah izin; dihapus
 *    saat logout atau Expo melaporkan DeviceNotRegistered).
 *  - Kategori yang dimatikan jemaat: push_preference.muted_groups (8 kategori,
 *    sama dengan saluran Android di app).
 *  - Jenis sensitif (kabar jemaat, konseling, keuangan, doa, tamu) → judul & isi
 *    dibuat umum di layar kunci; rincian hanya di dalam app.
 *  - Gambar (richContent.image): hero event / announcement / news, foto group,
 *    foto profil peminta keluarga. Versi JPEG 1024 px dari /uploads.
 *  - Tiket kirim disimpan; receipt dicek tiap 15 menit untuk membuang token mati.
 *  - Angka di ikon app (iPhone) = notifikasi lonceng belum dibaca + pesan chat belum
 *    dibaca (`badgeCounts`). Ikut di setiap push; saat angka turun karena dibaca di
 *    tempat lain (Portal / HP lain / tandai semua) dikirim push senyap berisi angka saja
 *    (`scheduleBadgeSync`, digabung 3 detik per orang, dilewati bila angka tidak berubah).
 *
 * Opsional env EXPO_ACCESS_TOKEN (bila "Enhanced push security" dinyalakan di Expo).
 */
import { GENERIC_EN, localizeNotif } from './notif-i18n.js';
import path from 'node:path';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { prisma } from '@ecc/database';
import { logger } from './logger.js';
import { PUBLIC_UPLOADS_PREFIX, UPLOADS_DIR, ensureDir } from './storage.js';
import { catalogByInAppType } from './notif-channels.js';

const SEND_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPT_URL = 'https://exp.host/--/api/v2/push/getReceipts';

/** Kategori push (= saluran Android di app, id huruf kecil). */
export const PUSH_GROUPS = ['REMINDER', 'IBADAH_EVENT', 'FAMILY', 'GROUP_HOMECELL', 'MINISTRY', 'ROHANI', 'KIDS', 'OTHER', 'CHAT'] as const;
export type PushGroup = (typeof PUSH_GROUPS)[number];

/** Grup katalog Saluran notifikasi → kategori push. */
export function pushGroupOf(inAppType: string): PushGroup {
  if (inAppType === 'ANNOUNCEMENT') return 'OTHER';
  const g = catalogByInAppType(inAppType)?.group;
  switch (g) {
    case 'reminder':
      return 'REMINDER';
    case 'ibadah_event':
      return 'IBADAH_EVENT';
    case 'family':
      return 'FAMILY';
    case 'group':
    case 'homecell':
      return 'GROUP_HOMECELL';
    case 'ministry':
      return 'MINISTRY';
    case 'rohani':
      return 'ROHANI';
    case 'kids':
      return 'KIDS';
    default:
      return 'OTHER';
  }
}

/** Isi umum di layar kunci untuk jenis sensitif (rincian hanya di app). */
const GENERIC: Record<string, { title: string; body: string }> = {
  KABAR_JEMAAT: { title: 'Kabar jemaat', body: 'Ada kabar jemaat untuk Anda. Buka Els App untuk melihat.' },
  KONSELING_ASSIGNED: { title: 'Konseling', body: 'Ada permintaan konseling untuk Anda. Buka Els App untuk melihat.' },
  KONSELING_SCHEDULED: { title: 'Konseling', body: 'Ada kabar tentang konseling Anda. Buka Els App untuk melihat.' },
  KONSELING_UPDATED: { title: 'Konseling', body: 'Ada kabar tentang konseling Anda. Buka Els App untuk melihat.' },
  KONSELING_REMINDER: { title: 'Konseling', body: 'Jadwal konseling Anda sudah dekat. Buka Els App untuk melihat.' },
  KEUANGAN_INVITED: { title: 'Catatan Keuangan', body: 'Ada undangan dompet keluarga untuk Anda. Buka Els App untuk melihat.' },
  KEUANGAN_INFO: { title: 'Catatan Keuangan', body: 'Ada info baru di Catatan Keuangan Anda.' },
  PRAYER_ASSIGNED: { title: 'Pokok doa', body: 'Ada pokok doa baru untuk Anda doakan. Buka Els App untuk melihat.' },
  PRAYER_PRAYED: { title: 'Pokok doa', body: 'Pokok doa Anda sudah didoakan. Buka Els App untuk melihat.' },
  TAMU_FOLLOWUP_ASSIGNED: { title: 'Tamu', body: 'Ada tamu yang ditugaskan untuk Anda follow-up.' },
};
/** Penyesuaian isi khusus push: kode jemput CKids tidak ditampilkan di layar kunci. */
function pushBody(type: string, body: string): string {
  if (type === 'CKIDS_CHECKIN') return body.replace(/Kode jemput:\s*\S+?\.(\s|$)/i, 'Kode jemput ada di Els App.$1');
  return body;
}
/** Umur pesan bila HP sedang mati / offline: pengingat 12 jam, lainnya 3 hari. */
function ttlFor(group: PushGroup): number {
  return group === 'REMINDER' ? 12 * 3600 : 3 * 86_400;
}

/** Jenis yang tidak boleh bergambar (privasi; foto anak tidak muncul di layar kunci). */
const NO_IMAGE = new Set(['CKIDS_CHECKIN', 'CKIDS_PICKUP', 'POINT_EARNED', 'POINT_ADJUSTED', 'GIFT_REDEEMED', ...Object.keys(GENERIC)]);

const apiBase = () => (process.env.PUBLIC_API_URL ?? 'https://api.eccchurch.global').replace(/\/$/, '');

// ------------------------------------------------------------------ gambar

const imgPending = new Map<string, Promise<string | null>>();

/** URL publik JPEG ≤ 1024 px untuk gambar /uploads (iOS tidak menerima WebP sebagai lampiran). */
export async function pushImageUrl(url: string | null | undefined): Promise<string | null> {
  if (!url) return null;
  if (/^https?:/i.test(url)) return url;
  const p = url.split('?')[0]!;
  if (!p.startsWith(`${PUBLIC_UPLOADS_PREFIX}/`)) return null;
  const rel = path.posix.normalize(p.slice(PUBLIC_UPLOADS_PREFIX.length + 1));
  if (rel.startsWith('..') || rel.startsWith('_thumb/')) return `${apiBase()}${p}`;
  const srcAbs = path.join(UPLOADS_DIR, rel);
  const relOut = `_thumb/push1024/${rel.replace(/\.[a-z0-9]+$/i, '')}.jpg`;
  const dstAbs = path.join(UPLOADS_DIR, relOut);
  if (!srcAbs.startsWith(UPLOADS_DIR + path.sep) || !dstAbs.startsWith(UPLOADS_DIR + path.sep)) return null;
  const running = imgPending.get(dstAbs);
  if (running) return running;
  const job = (async () => {
    try {
      const src = await fs.stat(srcAbs);
      const dst = await fs.stat(dstAbs).catch(() => null);
      if (!dst || dst.mtimeMs < src.mtimeMs) {
        await ensureDir(path.dirname(dstAbs));
        const tmp = `${dstAbs}.${process.pid}.tmp`;
        await sharp(srcAbs)
          .rotate()
          .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 80 })
          .toFile(tmp);
        await fs.rename(tmp, dstAbs);
      }
      return `${apiBase()}${PUBLIC_UPLOADS_PREFIX}/${relOut}?v=${Math.round(src.mtimeMs)}`;
    } catch (err) {
      logger.warn({ err: (err as Error).message, url }, '[push] gambar gagal disiapkan — tanpa gambar');
      return null;
    } finally {
      imgPending.delete(dstAbs);
    }
  })();
  imgPending.set(dstAbs, job);
  return job;
}

/** Gambar otomatis per jenis notifikasi (dari metadata). null = tanpa gambar. */
export async function imageForNotification(type: string, metadata: Record<string, unknown> | null | undefined): Promise<string | null> {
  if (NO_IMAGE.has(type)) return null;
  const m = metadata ?? {};
  const s = (k: string) => (typeof m[k] === 'string' ? (m[k] as string) : null);
  try {
    if (type === 'ANNOUNCEMENT') return pushImageUrl(s('bannerUrl'));
    if (type.startsWith('EVENT_') && s('eventId')) {
      const e = await prisma.event.findUnique({ where: { id: s('eventId')! }, select: { heroImageUrl: true } });
      return pushImageUrl(e?.heroImageUrl);
    }
    if (type.startsWith('GROUP_') && type !== 'GROUP_DISMISSED' && s('groupId')) {
      const g = await prisma.group.findUnique({ where: { id: s('groupId')! }, select: { heroImageUrl: true } });
      return pushImageUrl(g?.heroImageUrl);
    }
    if (type.startsWith('FAMILY_') && s('byJemaatId')) {
      const j = await prisma.jemaat.findUnique({ where: { id: s('byJemaatId')! }, select: { fotoUrl: true } });
      return pushImageUrl(j?.fotoUrl);
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message, type }, '[push] gambar otomatis gagal');
  }
  return null;
}

// ------------------------------------------------------------------ kirim

type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  priority: 'high';
  channelId: string;
  data: Record<string, unknown>;
  ttl: number;
  badge?: number;
  richContent?: { image: string };
  mutableContent?: boolean;
  /** Android: menggantikan notifikasi yang masih tampil dengan tag sama (chat: satu per ruang). */
  tag?: string;
  /** iOS: menggantikan notifikasi dengan id sama. */
  collapseId?: string;
};
/** Push senyap iPhone: hanya mengubah angka di ikon app (tanpa tulisan & suara). */
type BadgeMessage = { to: string; badge: number; priority: 'normal'; ttl: number; collapseId: string; data: Record<string, unknown> };
type Ticket = { status: 'ok' | 'error'; id?: string; message?: string; details?: { error?: string } };

function headers(): Record<string, string> {
  const h: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
  const tok = process.env.EXPO_ACCESS_TOKEN?.trim();
  if (tok) h.authorization = `Bearer ${tok}`;
  return h;
}

async function postWithRetry(url: string, payload: unknown, tries = 3): Promise<unknown> {
  let wait = 1000;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) });
      if ((r.status === 429 || r.status >= 500) && i < tries - 1) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json().catch(() => null)) as unknown;
      if (!r.ok) {
        // Enhanced push security dinyalakan di Expo tetapi EXPO_ACCESS_TOKEN kosong / salah.
        if (r.status === 401 || JSON.stringify(j ?? '').includes('UNAUTHORIZED')) {
          logger.error('[push] ditolak Expo (UNAUTHORIZED) — periksa EXPO_ACCESS_TOKEN di .env VPS & ecosystem sharedEnv');
        }
        throw Object.assign(new Error(`HTTP ${r.status}`), { fatal: true, body: j });
      }
      return j;
    } catch (err) {
      if ((err as { fatal?: boolean }).fatal || i >= tries - 1) throw err;
      await new Promise((res) => setTimeout(res, wait));
      wait *= 2;
    }
  }
}

/** Kirim pesan (maks 100 per permintaan, 4 permintaan bersamaan). Mengembalikan jumlah ok/gagal. */
async function sendMessages(msgs: (ExpoMessage | BadgeMessage)[]): Promise<{ ok: number; failed: number }> {
  let ok = 0;
  let failed = 0;
  const chunks: (ExpoMessage | BadgeMessage)[][] = [];
  for (let i = 0; i < msgs.length; i += 100) chunks.push(msgs.slice(i, i + 100));
  const dead: string[] = [];
  const tickets: { id: string; token: string }[] = [];
  let idx = 0;
  const worker = async () => {
    while (idx < chunks.length) {
      const chunk = chunks[idx++]!;
      try {
        const res = (await postWithRetry(SEND_URL, chunk)) as { data?: Ticket[] };
        const data = res?.data ?? [];
        chunk.forEach((m, i) => {
          const t = data[i];
          if (t?.status === 'ok') {
            ok++;
            if (t.id) tickets.push({ id: t.id, token: m.to });
          } else {
            failed++;
            if (t?.details?.error === 'DeviceNotRegistered') dead.push(m.to);
          }
        });
      } catch (err) {
        failed += chunk.length;
        logger.warn({ err: (err as Error).message, body: (err as { body?: unknown }).body }, '[push] kirim gagal');
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker));
  if (dead.length) await prisma.pushToken.deleteMany({ where: { token: { in: dead } } }).catch(() => {});
  if (tickets.length) await prisma.pushTicket.createMany({ data: tickets, skipDuplicates: true }).catch(() => {});
  return { ok, failed };
}

/** Data kecil yang dibawa push (maks ±4 KB total) — app memakainya untuk membuka layar. */
function compactMeta(meta: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  let size = 0;
  for (const [k, v] of Object.entries(meta ?? {})) {
    if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') continue;
    const s = String(v);
    if (s.length > 200 || k === 'bannerUrl') continue;
    size += k.length + s.length;
    if (size > 1200) break;
    out[k] = s;
  }
  return out;
}

export type PushRecipient = { jemaatId: string; notificationId?: string | null };
export type PushPayload = {
  type: string;
  title: string;
  body: string;
  actionUrl?: string | null;
  metadata?: Record<string, unknown> | null;
  /** URL gambar publik (sudah melalui pushImageUrl) atau null. */
  image?: string | null;
  /** Kategori; bawaan dari jenis. */
  group?: PushGroup;
  /** Push dari Portal (hitungan Dibuka). */
  broadcastId?: string | null;
  /** Tautan luar (push Portal "Tautan") — dibuka di browser dalam app. */
  url?: string | null;
  /** Satu notifikasi per kunci (chat: per ruang) — notifikasi baru menggantikan yang lama. */
  collapseKey?: string;
  /** Judul berbeda per penerima (mis. "HC X · 5 pesan baru"). */
  titleFor?: Map<string, string>;
};

/**
 * Kirim push ke daftar jemaat (semua HP mereka, kecuali kategori dimatikan).
 * Mengembalikan jumlah HP yang dituju, berhasil, dan gagal. Tidak pernah melempar error.
 */
export async function sendPush(recipients: PushRecipient[], p: PushPayload): Promise<{ hp: number; ok: number; failed: number }> {
  try {
    if (!recipients.length) return { hp: 0, ok: 0, failed: 0 };
    const group = p.group ?? pushGroupOf(p.type);
    const ids = [...new Set(recipients.map((r) => r.jemaatId))];
    const notifOf = new Map(recipients.map((r) => [r.jemaatId, r.notificationId ?? null]));
    const out = { hp: 0, ok: 0, failed: 0 };
    const generic = GENERIC[p.type];
    const title = (generic?.title ?? p.title).slice(0, 120);
    const body = (generic?.body ?? pushBody(p.type, p.body)).slice(0, 300);
    const image = generic ? null : (p.image ?? null);
    const meta = compactMeta(p.metadata);
    // English (HP berbahasa English, 2.5.2) — teks bawaan diterjemahkan; isi dari luar tetap.
    const genericEn = GENERIC_EN[p.type];
    let en: { title: string; body: string } | null = null;
    // Chat & announcement / push Portal = tulisan orang → tidak diterjemahkan (hanya judul chat per penerima).
    const ownText = p.type === 'CHAT' || p.type === 'ANNOUNCEMENT';
    const enText = () =>
      (en ??= ownText
        ? { title, body }
        : genericEn
        ? genericEn
        : (() => {
            const x = localizeNotif('en', p.title, pushBody(p.type, p.body), p.type);
            return { title: x.title.slice(0, 120), body: x.body.slice(0, 300) };
          })());

    for (let i = 0; i < ids.length; i += 2000) {
      const part = ids.slice(i, i + 2000);
      const [tokens, prefs] = await Promise.all([
        prisma.pushToken.findMany({ where: { jemaatId: { in: part } }, select: { jemaatId: true, token: true, platform: true, lang: true } }),
        prisma.pushPreference.findMany({ where: { jemaatId: { in: part }, mutedGroups: { has: group } }, select: { jemaatId: true } }),
      ]);
      const muted = new Set(prefs.map((x) => x.jemaatId));
      const iosIds = [...new Set(tokens.filter((t) => t.platform === 'ios' && !muted.has(t.jemaatId)).map((t) => t.jemaatId))];
      const badge = await badgeCounts(iosIds);
      for (const [jid, n] of badge) rememberBadge(jid, n);
      const msgs: ExpoMessage[] = tokens
        .filter((t) => !muted.has(t.jemaatId))
        .map((t) => {
          const isEn = t.lang === 'en';
          const own = p.titleFor?.get(t.jemaatId);
          return {
          to: t.token,
          title: (isEn ? (own ? localizeNotif('en', own, '').title : enText().title) : (own ?? title)).slice(0, 120),
          body: isEn ? enText().body : body,
          sound: 'default',
          priority: 'high',
          channelId: group.toLowerCase(),
          ttl: ttlFor(group),
          data: {
            type: p.type,
            actionUrl: p.actionUrl ?? null,
            notificationId: notifOf.get(t.jemaatId) ?? null,
            broadcastId: p.broadcastId ?? null,
            url: p.url ?? null,
            metadata: meta,
          },
          ...(t.platform === 'ios' ? { badge: badge.get(t.jemaatId) ?? 0 } : {}),
          ...(image ? { richContent: { image }, mutableContent: true } : {}),
          ...(p.collapseKey ? { tag: p.collapseKey, collapseId: p.collapseKey.slice(0, 60) } : {}),
          } as ExpoMessage;
        });
      out.hp += msgs.length;
      if (msgs.length) {
        const r = await sendMessages(msgs);
        out.ok += r.ok;
        out.failed += r.failed;
      }
    }
    return out;
  } catch (err) {
    logger.error({ err: (err as Error).message, type: p.type }, '[push] sendPush gagal');
    return { hp: 0, ok: 0, failed: 0 };
  }
}

// ------------------------------------------------------------------ receipt (job)

/** Cek receipt tiket berumur 15 menit–24 jam; buang token yang sudah tidak terdaftar. */
export async function checkPushReceipts(): Promise<{ checked: number; dead: number }> {
  const now = Date.now();
  await prisma.pushTicket.deleteMany({ where: { createdAt: { lt: new Date(now - 24 * 3600_000) } } });
  const rows = await prisma.pushTicket.findMany({
    where: { createdAt: { lt: new Date(now - 15 * 60_000) } },
    take: 5000,
    orderBy: { createdAt: 'asc' },
  });
  let dead = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    const part = rows.slice(i, i + 1000);
    try {
      const res = (await postWithRetry(RECEIPT_URL, { ids: part.map((r) => r.id) })) as { data?: Record<string, Ticket> };
      const data = res?.data ?? {};
      const bad = part.filter((r) => data[r.id]?.details?.error === 'DeviceNotRegistered').map((r) => r.token);
      const errs = part.filter((r) => data[r.id]?.status === 'error' && data[r.id]?.details?.error !== 'DeviceNotRegistered');
      if (errs.length) logger.warn({ sample: data[errs[0]!.id] }, `[push] ${errs.length} receipt error`);
      if (bad.length) {
        dead += (await prisma.pushToken.deleteMany({ where: { token: { in: bad } } })).count;
      }
      await prisma.pushTicket.deleteMany({ where: { id: { in: part.map((r) => r.id) } } });
    } catch (err) {
      logger.warn({ err: (err as Error).message }, '[push] cek receipt gagal');
    }
  }
  return { checked: rows.length, dead };
}

/** Token akses Expo terpasang (Enhanced push security). */
export const pushSecured = () => !!process.env.EXPO_ACCESS_TOKEN?.trim();

/** Jumlah HP aktif (punya alamat push). */
export function countPushDevices(where: { jemaatId?: { in: string[] } } = {}) {
  return prisma.pushToken.count({ where });
}


// ------------------------------------------------------------------ angka di ikon app (iPhone)

let chatOnCache: { at: number; v: boolean } | null = null;
async function chatOn(): Promise<boolean> {
  if (chatOnCache && Date.now() - chatOnCache.at < 60_000) return chatOnCache.v;
  const r = await prisma.appConfig.findUnique({ where: { id: 'global' }, select: { chatEnabled: true } }).catch(() => null);
  chatOnCache = { at: Date.now(), v: r?.chatEnabled ?? true };
  return chatOnCache.v;
}

/**
 * Angka ikon per jemaat = notifikasi lonceng belum dibaca + pesan chat belum dibaca
 * (sama dengan hitungan lonceng + ikon Chat di app 2.5.2). Chat dilewati bila saklar chat mati.
 */
export async function badgeCounts(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  for (const id of ids) out.set(id, 0);
  const [notif, chat] = await Promise.all([
    prisma.notification.groupBy({ by: ['jemaatId'], where: { jemaatId: { in: ids }, readAt: null }, _count: { _all: true } }),
    (await chatOn())
      ? prisma.$queryRaw<{ jemaat_id: string; n: number }[]>`
          SELECT cm.jemaat_id::text, count(m.id)::int AS n FROM chat_member cm
          JOIN chat_message m ON m.room_id = cm.room_id AND m.deleted_at IS NULL AND m.sender_id IS DISTINCT FROM cm.jemaat_id
            AND m.created_at > COALESCE(cm.last_read_at, cm.joined_at)
          WHERE cm.jemaat_id = ANY(${ids}::uuid[]) AND cm.left_at IS NULL AND cm.peran <> 'DIKELUARKAN'
          GROUP BY cm.jemaat_id`.catch(() => [])
      : Promise.resolve([] as { jemaat_id: string; n: number }[]),
  ]);
  for (const r of notif) out.set(r.jemaatId, (out.get(r.jemaatId) ?? 0) + r._count._all);
  for (const r of chat) out.set(r.jemaat_id, (out.get(r.jemaat_id) ?? 0) + r.n);
  return out;
}

/** Angka terakhir yang dikirim ke HP (di memori; hilang saat restart → dikirim ulang sekali). */
const lastBadge = new Map<string, number>();
function rememberBadge(jemaatId: string, n: number) {
  if (lastBadge.size > 50_000) lastBadge.clear();
  lastBadge.set(jemaatId, n);
}
const badgeTimers = new Map<string, NodeJS.Timeout>();
const BADGE_DEBOUNCE_MS = 3000;

/**
 * Panggil setelah notifikasi / chat ditandai dibaca. Digabung 3 detik per orang (mis. membaca
 * banyak pesan beruntun), lalu push senyap ke iPhone orang itu bila angkanya berubah.
 */
export function scheduleBadgeSync(jemaatId: string | null | undefined) {
  if (!jemaatId || badgeTimers.has(jemaatId)) return;
  const t = setTimeout(() => {
    badgeTimers.delete(jemaatId);
    void syncBadge(jemaatId).catch((err) => logger.warn({ err: (err as Error).message }, '[push] sinkron angka ikon gagal'));
  }, BADGE_DEBOUNCE_MS);
  t.unref?.();
  badgeTimers.set(jemaatId, t);
}

async function syncBadge(jemaatId: string) {
  const tokens = await prisma.pushToken.findMany({ where: { jemaatId, platform: 'ios' }, select: { token: true } });
  if (!tokens.length) return;
  const n = (await badgeCounts([jemaatId])).get(jemaatId) ?? 0;
  if (lastBadge.get(jemaatId) === n) return;
  rememberBadge(jemaatId, n);
  await sendMessages(tokens.map((t) => ({ to: t.token, badge: n, priority: 'normal', ttl: 86_400, collapseId: 'badge', data: { badgeOnly: '1' } })));
}
