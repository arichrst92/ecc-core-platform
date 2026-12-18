/**
 * Push dari Portal (Broadcast → Push Notifikasi) & centang "Kirim juga sebagai
 * push" di Announcement. Penerima = jemaat aktif (bukan tamu) di cabang terpilih
 * + kelompok. Setiap penerima juga mendapat notifikasi di lonceng (tipe
 * ANNOUNCEMENT — app lama ikut menampilkan); push hanya sampai ke HP 2.5.2+ yang
 * mengizinkan & tidak mematikan kategori "Pengumuman & lainnya".
 */
import { prisma, type Prisma } from '@ecc/database';
import { logger } from './logger.js';
import { pushImageUrl, sendPush } from './push.js';
import { KIDS_MAX_AGE } from './reservasi-window.js';

export const PUSH_TUJUAN = ['BERANDA', 'ANNOUNCEMENT', 'IBADAH', 'EVENT', 'NEWS', 'TAUTAN'] as const;
export type PushTujuan = (typeof PUSH_TUJUAN)[number];
export const PUSH_KELOMPOK = ['SEMUA', 'JEMAAT_TETAP', 'NEW_COMER', 'PELAYAN', 'ORTU_CKIDS'] as const;
export type PushKelompok = (typeof PUSH_KELOMPOK)[number];
export const PUSH_KELOMPOK_LABEL: Record<PushKelompok, string> = {
  SEMUA: 'Semua jemaat',
  JEMAAT_TETAP: 'Jemaat tetap',
  NEW_COMER: 'New Comer',
  PELAYAN: 'Pelayan',
  ORTU_CKIDS: 'Orang tua CKids',
};

async function newComerRoleOr(): Promise<Prisma.JemaatRoleWhereInput[]> {
  const rules = await prisma.onboardingRoleRule.findMany({ where: { jenis: 'NEW_COMER' }, select: { roleId: true, subRoleId: true, subRoleStatusId: true } });
  return rules.map((r) => ({ roleId: r.roleId, subRoleId: r.subRoleId, ...(r.subRoleStatusId ? { subRoleStatusId: r.subRoleStatusId } : {}) }));
}

/** Orang tua / wali anak ≤ KIDS_MAX_AGE (primaryGuardian + relasi Ayah/Ibu/Wali). */
async function ortuCkidsIds(cabangIds: string[]): Promise<string[]> {
  const minLahir = new Date();
  minLahir.setFullYear(minLahir.getFullYear() - KIDS_MAX_AGE - 1);
  const kids = await prisma.jemaat.findMany({
    where: { isActive: true, tanggalLahir: { gt: minLahir }, ...(cabangIds.length ? { cabangId: { in: cabangIds } } : {}) },
    select: { id: true, primaryGuardianId: true },
  });
  const ids = new Set(kids.map((k) => k.primaryGuardianId).filter((x): x is string => !!x));
  const kidIds = kids.map((k) => k.id);
  for (let i = 0; i < kidIds.length; i += 5000) {
    const rel = await prisma.jemaatRelasi.findMany({
      where: { jemaatId: { in: kidIds.slice(i, i + 5000) }, tipeRelasi: { nama: { in: ['Ayah', 'Ibu', 'Wali'] } } },
      select: { jemaatTerkaitId: true },
    });
    for (const r of rel) ids.add(r.jemaatTerkaitId);
  }
  return [...ids];
}

/** Filter jemaat penerima (tanpa syarat punya HP). */
export async function audienceWhere(cabangIds: string[], kelompok: PushKelompok): Promise<Prisma.JemaatWhereInput> {
  const base: Prisma.JemaatWhereInput = { isActive: true, isTamu: false, ...(cabangIds.length ? { cabangId: { in: cabangIds } } : {}) };
  switch (kelompok) {
    case 'NEW_COMER': {
      const or = await newComerRoleOr();
      return or.length ? { ...base, jemaatRoles: { some: { isActive: true, OR: or } } } : { id: { in: [] } };
    }
    case 'JEMAAT_TETAP': {
      const or = await newComerRoleOr();
      return or.length ? { ...base, NOT: { jemaatRoles: { some: { isActive: true, OR: or } } } } : base;
    }
    case 'PELAYAN':
      return { ...base, jemaatPelayanan: { some: { isActive: true, pelayanan: { isActive: true } } } };
    case 'ORTU_CKIDS':
      return { ...base, id: { in: await ortuCkidsIds(cabangIds) } };
    default:
      return base;
  }
}

/** Perkiraan penerima: jemaat & HP (tanpa yang mematikan kategori Pengumuman). */
export async function estimateAudience(cabangIds: string[], kelompok: PushKelompok) {
  const where = await audienceWhere(cabangIds, kelompok);
  const muted = (await prisma.pushPreference.findMany({ where: { mutedGroups: { has: 'OTHER' } }, select: { jemaatId: true } })).map((m) => m.jemaatId);
  const [jemaat, hp, jemaatHp] = await Promise.all([
    prisma.jemaat.count({ where }),
    prisma.pushToken.count({ where: { jemaat: where, ...(muted.length ? { jemaatId: { notIn: muted } } : {}) } }),
    prisma.jemaat.count({ where: { AND: [where, { pushTokens: { some: {} } }], ...(muted.length ? { id: { notIn: muted } } : {}) } }),
  ]);
  return { jemaat, hp, jemaatHp };
}

/** Rute app, label, & gambar otomatis untuk tujuan push. */
export async function resolveTujuan(jenis: PushTujuan, id: string | null, url: string | null) {
  switch (jenis) {
    case 'ANNOUNCEMENT': {
      const a = id ? await prisma.announcement.findUnique({ where: { id }, select: { id: true, judul: true, bannerUrl: true } }) : null;
      if (!a) throw new Error('Announcement tidak ditemukan');
      return { actionUrl: `/announcement/${a.id}`, label: a.judul, image: a.bannerUrl, url: null };
    }
    case 'EVENT': {
      const e = id ? await prisma.event.findUnique({ where: { id }, select: { id: true, judul: true, heroImageUrl: true } }) : null;
      if (!e) throw new Error('Event tidak ditemukan');
      return { actionUrl: `/event/${e.id}`, label: e.judul, image: e.heroImageUrl, url: null };
    }
    case 'NEWS': {
      const k = id ? await prisma.konten.findUnique({ where: { id }, select: { id: true, judul: true, slug: true, heroImageUrl: true } }) : null;
      if (!k) throw new Error('News tidak ditemukan');
      return { actionUrl: `/news/${k.slug ?? k.id}`, label: k.judul, image: k.heroImageUrl, url: null };
    }
    case 'IBADAH': {
      const i = id ? await prisma.ibadah.findUnique({ where: { id }, select: { id: true, nama: true, cabang: { select: { nama: true } } } }) : null;
      if (!i) throw new Error('Ibadah tidak ditemukan');
      return { actionUrl: `/ibadah/${i.id}`, label: `${i.nama} — ${i.cabang.nama}`, image: null, url: null };
    }
    case 'TAUTAN':
      if (!url || !/^https:\/\//i.test(url)) throw new Error('Tautan harus diawali https://');
      return { actionUrl: null, label: url, image: null, url };
    default:
      return { actionUrl: '/', label: 'Beranda', image: null, url: null };
  }
}

let sending = false;

/** Kirim satu broadcast (klaim TERJADWAL → MENGIRIM supaya tidak terkirim dua kali). */
export async function sendBroadcast(id: string): Promise<void> {
  const claim = await prisma.pushBroadcast.updateMany({ where: { id, status: 'TERJADWAL' }, data: { status: 'MENGIRIM' } });
  if (claim.count !== 1) return;
  const b = await prisma.pushBroadcast.findUniqueOrThrow({ where: { id } });
  try {
    const t = await resolveTujuan(b.tujuanJenis as PushTujuan, b.tujuanId, b.tujuanUrl);
    const rawImage = b.gambarMode === 'NONE' ? null : b.gambarMode === 'UPLOAD' ? b.gambarUrl : t.image;
    const image = await pushImageUrl(rawImage);
    const where = await audienceWhere(b.cabangIds, b.kelompok as PushKelompok);
    const people = (await prisma.jemaat.findMany({ where, select: { id: true } })).map((p) => p.id);
    let terkirim = 0;
    let gagal = 0;
    let hp = 0;
    for (let i = 0; i < people.length; i += 1000) {
      const part = people.slice(i, i + 1000);
      const rows = await prisma.notification.createManyAndReturn({
        data: part.map((jemaatId) => ({
          jemaatId,
          type: 'ANNOUNCEMENT' as const,
          title: b.judul,
          body: b.isi,
          actionUrl: t.actionUrl,
          metadata: { pushBroadcastId: b.id, bannerUrl: rawImage, url: t.url } as never,
        })),
        select: { id: true, jemaatId: true },
      });
      const r = await sendPush(
        rows.map((x) => ({ jemaatId: x.jemaatId, notificationId: x.id })),
        { type: 'ANNOUNCEMENT', group: 'OTHER', title: b.judul, body: b.isi, actionUrl: t.actionUrl, image, broadcastId: b.id, url: t.url, metadata: { pushBroadcastId: b.id } },
      );
      hp += r.hp;
      terkirim += r.ok;
      gagal += r.failed;
    }
    await prisma.pushBroadcast.update({
      where: { id },
      data: { status: 'TERKIRIM', sentAt: new Date(), jumlahJemaat: people.length, jumlahHp: hp, terkirim, gagal, tujuanLabel: b.tujuanLabel ?? t.label },
    });
    logger.info({ id, jemaat: people.length, hp, terkirim, gagal }, '[push-broadcast] terkirim');
  } catch (err) {
    await prisma.pushBroadcast.update({ where: { id }, data: { status: 'GAGAL' } }).catch(() => {});
    logger.error({ err: (err as Error).message, id }, '[push-broadcast] gagal');
  }
}

/** Job tiap menit: broadcast yang jatuh tempo. */
export async function runPushBroadcastJob(): Promise<{ sent: number }> {
  if (sending) return { sent: 0 };
  sending = true;
  try {
    // Proses terputus (server restart) saat mengirim → tandai GAGAL supaya tidak menggantung.
    const stale = new Date(Date.now() - 60 * 60_000);
    await prisma.pushBroadcast.updateMany({
      where: { status: 'MENGIRIM', OR: [{ jadwalAt: null, createdAt: { lt: stale } }, { jadwalAt: { lt: stale } }] },
      data: { status: 'GAGAL' },
    });
    const due = await prisma.pushBroadcast.findMany({
      where: { status: 'TERJADWAL', OR: [{ jadwalAt: null }, { jadwalAt: { lte: new Date() } }] },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
    for (const d of due) await sendBroadcast(d.id);
    return { sent: due.length };
  } finally {
    sending = false;
  }
}

/** Jemaat membuka push broadcast (sekali per jemaat). */
export async function recordBroadcastOpen(broadcastId: string, jemaatId: string): Promise<void> {
  try {
    await prisma.pushBroadcastOpen.create({ data: { broadcastId, jemaatId } });
    await prisma.pushBroadcast.update({ where: { id: broadcastId }, data: { dibuka: { increment: 1 } } });
  } catch {
    /* sudah tercatat / broadcast tidak ada */
  }
}

/**
 * Announcement dengan saluran PUSH: kirim push ke penerima (notifikasi lonceng
 * sudah dibuat oleh announcement bila IN_APP) + catat di riwayat Push Notifikasi.
 */
export async function pushAnnouncement(
  a: { id: string; judul: string; isi: string; bannerUrl: string | null },
  recipients: { jemaatId: string; notificationId: string | null }[],
  body: string,
): Promise<void> {
  const rec = await prisma.pushBroadcast.create({
    data: {
      judul: a.judul.slice(0, 60),
      isi: body.slice(0, 180),
      tujuanJenis: 'ANNOUNCEMENT',
      tujuanId: a.id,
      tujuanLabel: a.judul.slice(0, 200),
      gambarMode: a.bannerUrl ? 'AUTO' : 'NONE',
      status: 'MENGIRIM',
      sumber: 'ANNOUNCEMENT',
      jumlahJemaat: recipients.length,
    },
  });
  const image = await pushImageUrl(a.bannerUrl);
  let hp = 0;
  let ok = 0;
  let failed = 0;
  for (let i = 0; i < recipients.length; i += 1000) {
    const r = await sendPush(recipients.slice(i, i + 1000), {
      type: 'ANNOUNCEMENT',
      group: 'OTHER',
      title: a.judul,
      body,
      actionUrl: `/announcement/${a.id}`,
      image,
      broadcastId: rec.id,
      metadata: { announcementId: a.id, pushBroadcastId: rec.id },
    });
    hp += r.hp;
    ok += r.ok;
    failed += r.failed;
  }
  await prisma.pushBroadcast.update({ where: { id: rec.id }, data: { status: 'TERKIRIM', sentAt: new Date(), jumlahHp: hp, terkirim: ok, gagal: failed } });
}
