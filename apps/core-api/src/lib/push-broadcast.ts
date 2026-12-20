/**
 * Push dari Portal (Broadcast → Push Notifikasi) & centang "Kirim juga sebagai
 * push" di Announcement / saat event dipublish. Penerima = saringan seperti Announcement
 * (semua pemakai Els App / cabang · area · homecell · jemaat, OR / AND; tanpa tamu). Setiap penerima juga mendapat notifikasi di lonceng (tipe
 * ANNOUNCEMENT — app lama ikut menampilkan); push hanya sampai ke HP 2.5.2+ yang
 * mengizinkan & tidak mematikan kategori "Pengumuman & lainnya".
 */
import { prisma } from '@ecc/database';
import { logger } from './logger.js';
import { pushImageUrl, sendPush } from './push.js';
import { audienceWhere as announcementAudienceWhere, type AudienceInput } from './announcement.js';

export const PUSH_TUJUAN = ['BERANDA', 'ANNOUNCEMENT', 'IBADAH', 'EVENT', 'NEWS', 'RENUNGAN', 'TAUTAN'] as const;
export type PushTujuan = (typeof PUSH_TUJUAN)[number];
/** Penerima push = sama persis dengan Announcement (tanpa tamu — tamu tidak memakai Els App). */
export type PushAudience = Pick<AudienceInput, 'audienceMode' | 'combine' | 'cabangIds' | 'areaIds' | 'homecellIds' | 'jemaatIds'>;
export const audienceOf = (b: { audienceMode: string; combine: string; cabangIds: string[]; areaIds: string[]; homecellIds: string[]; jemaatIds: string[] }): PushAudience => ({
  audienceMode: b.audienceMode === 'FILTER' ? 'FILTER' : 'ALL',
  combine: b.combine === 'AND' ? 'AND' : 'OR',
  cabangIds: b.cabangIds,
  areaIds: b.areaIds,
  homecellIds: b.homecellIds,
  jemaatIds: b.jemaatIds,
});

/** Ringkasan penerima untuk riwayat ("Semua pemakai Els App" / "Saring: 2 cabang · 1 area (OR)"). */
export function audienceLabel(a: PushAudience): string {
  if (a.audienceMode === 'ALL') return 'Semua pemakai Els App';
  const parts = [
    a.cabangIds.length ? `${a.cabangIds.length} cabang` : null,
    a.areaIds.length ? `${a.areaIds.length} area` : null,
    a.homecellIds.length ? `${a.homecellIds.length} homecell` : null,
    a.jemaatIds.length ? `${a.jemaatIds.length} jemaat` : null,
  ].filter(Boolean);
  return `Saring: ${parts.join(' · ') || '—'}${parts.length > 1 ? ` (${a.combine === 'AND' ? 'semua' : 'salah satu'})` : ''}`;
}

/** Perkiraan penerima: jemaat (lonceng) & HP (tanpa yang mematikan kategori Pengumuman). */
export async function estimateAudience(a: PushAudience) {
  const where = announcementAudienceWhere({ ...a, tamuKategori: [] });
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
    case 'RENUNGAN': {
      const k = id ? await prisma.konten.findUnique({ where: { id }, select: { id: true, judul: true, slug: true, heroImageUrl: true } }) : null;
      if (!k) throw new Error('Renungan tidak ditemukan');
      return { actionUrl: `/renungan/${k.slug ?? k.id}`, label: k.judul, image: k.heroImageUrl, url: null };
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
    const where = announcementAudienceWhere({ ...audienceOf(b), tamuKategori: [] });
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

/**
 * Event baru dipublish + centang "Kirim push" di Portal: push ke jemaat yang bisa melihat event
 * (cabang event / semua cabang sinode / seluruh pemakai Els App; event khusus pelayanan →
 * anggota pelayanan itu). Ketuk → detail event.
 */
export async function pushEventPublished(eventId: string, olehJemaatId: string | null): Promise<string | null> {
  const ev = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      id: true, judul: true, tanggalMulai: true, jamMulai: true, lokasi: true, cabangId: true, sinodeId: true, isPublished: true,
      cabang: { select: { nama: true } },
      audiencePelayanan: { select: { pelayananId: true, minLevel: true, cabangId: true } },
    },
  });
  if (!ev?.isPublished) return null;
  let cabangIds: string[] = ev.cabangId ? [ev.cabangId] : ev.sinodeId ? (await prisma.cabangGereja.findMany({ where: { sinodeId: ev.sinodeId, isActive: true }, select: { id: true } })).map((c) => c.id) : [];
  let jemaatIds: string[] = [];
  if (ev.audiencePelayanan.length) {
    const ids = new Set<string>();
    for (const r of ev.audiencePelayanan) {
      const ms = await prisma.jemaatPelayanan.findMany({
        where: {
          pelayananId: r.pelayananId,
          isActive: true,
          ...(r.minLevel != null ? { pelayananRole: { level: { gte: r.minLevel } } } : {}),
          jemaat: { ...(r.cabangId ? { cabangId: r.cabangId } : cabangIds.length ? { cabangId: { in: cabangIds } } : {}) },
        },
        select: { jemaatId: true },
      });
      for (const m of ms) ids.add(m.jemaatId);
    }
    jemaatIds = [...ids];
    cabangIds = [];
    if (!jemaatIds.length) return null;
  }
  const audience: PushAudience = {
    audienceMode: cabangIds.length || jemaatIds.length ? 'FILTER' : 'ALL',
    combine: 'OR',
    cabangIds,
    areaIds: [],
    homecellIds: [],
    jemaatIds,
  };
  // Tanggal event = tanggal kalender (kolom @db.Date) + jam dinding cabang → tanpa geser zona.
  const tgl = ev.tanggalMulai.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const isi = [tgl + (ev.jamMulai ? `, ${ev.jamMulai}` : ''), ev.lokasi, ev.cabang?.nama].filter(Boolean).join(' · ');
  const oleh = olehJemaatId ? await prisma.jemaat.findUnique({ where: { id: olehJemaatId }, select: { namaLengkap: true } }) : null;
  const est = await estimateAudience(audience);
  const row = await prisma.pushBroadcast.create({
    data: {
      judul: `Event baru: ${ev.judul}`.slice(0, 60),
      isi: `${isi}. Ketuk untuk melihat & mendaftar.`.slice(0, 180),
      tujuanJenis: 'EVENT',
      tujuanId: ev.id,
      tujuanLabel: ev.judul.slice(0, 200),
      gambarMode: 'AUTO',
      ...audience,
      status: 'TERJADWAL',
      jumlahJemaat: est.jemaat,
      jumlahHp: est.hp,
      sumber: 'EVENT',
      dibuatOlehId: null,
      dibuatOlehNama: oleh?.namaLengkap ?? null,
    },
  });
  void sendBroadcast(row.id);
  return row.id;
}

/**
 * Renungan / News terbit dengan centang "Kirim push" (2.5.2): broadcast ke pemakai Els App di
 * cabang konten (cabang → cabang itu; sinode → cabang-cabang sinode; tanpa keduanya → semua).
 * Dijadwalkan 2 menit lagi supaya gambar hero yang diunggah sesudah simpan ikut tampil
 * (terbit otomatis tengah malam → `notBefore` 06.00 zona cabang).
 * Flag `kirimPush` direset supaya tidak terkirim dua kali.
 */
export async function pushKontenPublished(kontenId: string, olehJemaatId: string | null, notBefore?: Date): Promise<string | null> {
  const k = await prisma.konten.findUnique({
    where: { id: kontenId },
    select: { id: true, tipe: true, judul: true, ringkasan: true, ayatAlkitab: true, cabangId: true, sinodeId: true, isPublished: true, kirimPush: true, cabang: { select: { nama: true } } },
  });
  if (!k?.isPublished || !k.kirimPush) return null;
  const claim = await prisma.konten.updateMany({ where: { id: k.id, kirimPush: true }, data: { kirimPush: false } });
  if (claim.count !== 1) return null;
  const cabangIds: string[] = k.cabangId
    ? [k.cabangId]
    : k.sinodeId
      ? (await prisma.cabangGereja.findMany({ where: { sinodeId: k.sinodeId, isActive: true }, select: { id: true } })).map((c) => c.id)
      : [];
  const audience: PushAudience = { audienceMode: cabangIds.length ? 'FILTER' : 'ALL', combine: 'OR', cabangIds, areaIds: [], homecellIds: [], jemaatIds: [] };
  const renungan = k.tipe === 'RENUNGAN';
  const isi = (k.ringkasan?.trim() || (renungan && k.ayatAlkitab ? k.ayatAlkitab : '') || 'Ketuk untuk membaca.').replace(/\s+/g, ' ');
  const oleh = olehJemaatId ? await prisma.jemaat.findUnique({ where: { id: olehJemaatId }, select: { namaLengkap: true } }) : null;
  const est = await estimateAudience(audience);
  const row = await prisma.pushBroadcast.create({
    data: {
      judul: `${renungan ? 'Renungan' : 'News'}: ${k.judul}`.slice(0, 60),
      isi: isi.slice(0, 180),
      tujuanJenis: renungan ? 'RENUNGAN' : 'NEWS',
      tujuanId: k.id,
      tujuanLabel: k.judul.slice(0, 200),
      gambarMode: 'AUTO',
      ...audience,
      jadwalAt: new Date(Math.max(Date.now() + 2 * 60_000, notBefore?.getTime() ?? 0)),
      status: 'TERJADWAL',
      jumlahJemaat: est.jemaat,
      jumlahHp: est.hp,
      sumber: 'KONTEN',
      dibuatOlehId: null,
      dibuatOlehNama: oleh?.namaLengkap ?? null,
    },
  });
  return row.id;
}
