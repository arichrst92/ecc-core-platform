/**
 * Kabar Jemaat (2.5.2) — sakit / duka / melahirkan / lainnya.
 *
 * Penerima dihitung dari homecell aktif pelapor (bila tidak ada → homecell
 * anggota keluarga yang dikabarkan): pastor zona, PIC zona, pemimpin homecell
 * (PIC + asisten), anggota homecell (bila `infoHomecell`). Tanpa homecell →
 * hanya admin cabang (Portal, menu `kabar-jemaat`).
 * Keterangan, lokasi & catatan dienkripsi; tidak masuk laporan umum / Elsa.
 */
import { prisma } from '@ecc/database';
import { decryptText, encryptText } from './crypto-at-rest.js';
import { createNotification } from './notification.js';

export const KABAR_JENIS = ['SAKIT', 'DUKA', 'MELAHIRKAN', 'LAINNYA'] as const;
export type KabarJenis = (typeof KABAR_JENIS)[number];
export const KABAR_JENIS_LABEL: Record<KabarJenis, string> = {
  SAKIT: 'Sakit / dirawat',
  DUKA: 'Duka',
  MELAHIRKAN: 'Melahirkan',
  LAINNYA: 'Lainnya',
};
export const PERAN_PEMIMPIN = ['PASTOR', 'PIC_ZONA', 'PEMIMPIN', 'DITERUSKAN'] as const;
export const PERAN_LABEL: Record<string, string> = {
  PASTOR: 'Pastor zona',
  PIC_ZONA: 'PIC zona',
  PEMIMPIN: 'Pemimpin homecell',
  ANGGOTA: 'Anggota homecell',
  DITERUSKAN: 'Pendamping',
};
// ------------------------------------------------------------------ tutup otomatis (2026-12)
/** Kabar terbuka ditutup otomatis N hari sesudah aktivitas terakhir (kirim / tindak lanjut / perpanjang). */
export const KABAR_AUTO_TUTUP_HARI: Record<KabarJenis, number> = { SAKIT: 30, DUKA: 14, MELAHIRKAN: 30, LAINNYA: 30 };
/** Pengingat "masih perlu didoakan?" dikirim N hari sebelum ditutup; tidak pernah ditutup tanpa pengingat. */
export const KABAR_PENGINGAT_HARI = 3;
const DAY = 86_400_000;

export const autoTutupHari = (jenis: string) => KABAR_AUTO_TUTUP_HARI[jenis as KabarJenis] ?? 30;

/** Kapan kabar terbuka akan ditutup otomatis (min. 3 hari sesudah pengingat terkirim). */
export function autoTutupAt(k: { jenis: string; aktifAt: Date; pengingatAt: Date | null; ditutupAt: Date | null }): Date | null {
  if (k.ditutupAt) return null;
  const deadline = k.aktifAt.getTime() + autoTutupHari(k.jenis) * DAY;
  const afterReminder = k.pengingatAt ? k.pengingatAt.getTime() + KABAR_PENGINGAT_HARI * DAY : deadline;
  return new Date(Math.max(deadline, afterReminder));
}

/** Data yang diperbarui saat ada aktivitas (tindak lanjut / perpanjang) → hitungan mulai lagi. */
export const aktivitasBaru = () => ({ aktifAt: new Date(), pengingatAt: null });

const fmtTgl = (d: Date) => d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });

/**
 * Job (tiap jam): kirim pengingat 3 hari sebelum batas, lalu tutup kabar yang lewat batas.
 * Pengingat → pelapor + pendamping (bukan anggota homecell). Ditutup → pelapor & pendamping diberi tahu.
 */
export async function runKabarAutoTutupJob() {
  const now = Date.now();
  const open = await prisma.kabarJemaat.findMany({
    where: { ditutupAt: null },
    select: { id: true, jenis: true, pelaporId: true, aktifAt: true, pengingatAt: true, ditutupAt: true, penerima: { where: { peran: { not: 'ANGGOTA' } }, select: { jemaatId: true } } },
    take: 2000,
  });
  let diingatkan = 0;
  let ditutup = 0;
  for (const k of open) {
    const hari = autoTutupHari(k.jenis);
    const deadline = k.aktifAt.getTime() + hari * DAY;
    const label = (KABAR_JENIS_LABEL[k.jenis as KabarJenis] ?? 'kabar').toLowerCase();
    const pendamping = k.penerima.map((p) => p.jemaatId);
    if (!k.pengingatAt && now >= deadline - KABAR_PENGINGAT_HARI * DAY) {
      const when = new Date(Math.max(deadline, now + KABAR_PENGINGAT_HARI * DAY));
      await prisma.kabarJemaat.update({ where: { id: k.id }, data: { pengingatAt: new Date(now) } });
      notify([k.pelaporId], 'Masih perlu didoakan?', `Kabar ${label} Anda akan ditutup otomatis ${fmtTgl(when)}. Buka kabar & tekan Perpanjang bila masih perlu didampingi.`, k.id);
      notify(pendamping, 'Kabar jemaat akan ditutup', `Kabar ${label} yang Anda dampingi ditutup otomatis ${fmtTgl(when)} bila tidak ada tindak lanjut. Tekan Perpanjang bila masih perlu.`, k.id);
      diingatkan++;
      continue;
    }
    const at = autoTutupAt(k);
    if (k.pengingatAt && at && now >= at.getTime()) {
      const isi = `Ditutup otomatis — ${hari} hari tanpa tindak lanjut.`;
      await prisma.$transaction([
        prisma.kabarJemaat.update({ where: { id: k.id }, data: { ditutupAt: new Date(now), ditutupOtomatis: true, ditutupOlehId: null } }),
        prisma.kabarCatatan.create({ data: { kabarId: k.id, olehId: null, jenis: 'DITUTUP', isi: (encryptText(isi) as string) ?? isi } }),
      ]);
      notify([k.pelaporId], 'Kabar Anda ditutup otomatis', `Kabar ${label} ditutup otomatis karena ${hari} hari tanpa tindak lanjut. Kirim kabar baru bila masih perlu didoakan. Tuhan memberkati keluarga Anda.`, k.id);
      notify(pendamping, 'Kabar jemaat ditutup otomatis', `Kabar ${label} yang Anda dampingi ditutup otomatis (${hari} hari tanpa tindak lanjut).`, k.id);
      ditutup++;
    }
  }
  return { diingatkan, ditutup };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const dec = (v: string | null | undefined): string | null => {
  try {
    return (decryptText(v ?? null) as string | null) ?? null;
  } catch {
    return null;
  }
};

export type PenerimaRencana = {
  cabangId: string | null;
  homecell: { id: string; nama: string } | null;
  zona: { id: string; nama: string } | null;
  pemimpin: { jemaatId: string; nama: string; fotoUrl: string | null; peran: 'PASTOR' | 'PIC_ZONA' | 'PEMIMPIN' }[];
  anggotaIds: string[];
};

async function homecellOf(jemaatId: string) {
  const m = await prisma.homecellMember.findFirst({
    where: { jemaatId, isActive: true, homecell: { isActive: true } },
    orderBy: { tanggalBergabung: 'desc' },
    select: { homecellId: true },
  });
  return m?.homecellId ?? null;
}

/** Penerima kabar untuk pelapor (dan anggota keluarga yang dikabarkan). */
export async function rencanaPenerima(pelaporId: string, untukJemaatId?: string | null): Promise<PenerimaRencana> {
  const pelapor = await prisma.jemaat.findUnique({ where: { id: pelaporId }, select: { cabangId: true } });
  const hcId = (await homecellOf(pelaporId)) ?? (untukJemaatId ? await homecellOf(untukJemaatId) : null);
  if (!hcId) return { cabangId: pelapor?.cabangId ?? null, homecell: null, zona: null, pemimpin: [], anggotaIds: [] };
  const hc = await prisma.homecell.findUnique({
    where: { id: hcId },
    select: {
      id: true,
      nama: true,
      picJemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
      area: {
        select: {
          id: true,
          nama: true,
          cabangId: true,
          picJemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } },
          pastors: { select: { jemaat: { select: { id: true, namaLengkap: true, fotoUrl: true } } } },
        },
      },
      members: { where: { isActive: true, jemaat: { isActive: true } }, select: { jemaatId: true, isAsisten: true, jemaat: { select: { namaLengkap: true, fotoUrl: true } } } },
    },
  });
  if (!hc) return { cabangId: pelapor?.cabangId ?? null, homecell: null, zona: null, pemimpin: [], anggotaIds: [] };
  const seen = new Set<string>([pelaporId]);
  const pemimpin: PenerimaRencana['pemimpin'] = [];
  const add = (p: { id: string; namaLengkap: string; fotoUrl: string | null } | null | undefined, peran: 'PASTOR' | 'PIC_ZONA' | 'PEMIMPIN') => {
    if (!p || seen.has(p.id)) return;
    seen.add(p.id);
    pemimpin.push({ jemaatId: p.id, nama: p.namaLengkap, fotoUrl: p.fotoUrl, peran });
  };
  for (const ps of hc.area.pastors) add(ps.jemaat, 'PASTOR');
  add(hc.area.picJemaat, 'PIC_ZONA');
  add(hc.picJemaat, 'PEMIMPIN');
  for (const m of hc.members.filter((x) => x.isAsisten)) add({ id: m.jemaatId, namaLengkap: m.jemaat.namaLengkap, fotoUrl: m.jemaat.fotoUrl }, 'PEMIMPIN');
  const anggotaIds = hc.members.map((m) => m.jemaatId).filter((id) => !seen.has(id) && id !== untukJemaatId);
  return {
    cabangId: hc.area.cabangId ?? pelapor?.cabangId ?? null,
    homecell: { id: hc.id, nama: hc.nama },
    zona: { id: hc.area.id, nama: hc.area.nama },
    pemimpin,
    anggotaIds,
  };
}

/** Peran saya di kabar (null = tidak berhak). */
export async function peranSaya(kabar: { id: string; pelaporId: string }, jemaatId: string): Promise<'PELAPOR' | string | null> {
  if (kabar.pelaporId === jemaatId) return 'PELAPOR';
  const p = await prisma.kabarPenerima.findUnique({ where: { kabarId_jemaatId: { kabarId: kabar.id, jemaatId } }, select: { peran: true } });
  return p?.peran ?? null;
}
export const isPemimpin = (peran: string | null) => !!peran && (PERAN_PEMIMPIN as readonly string[]).includes(peran);

export function notify(jemaatIds: string[], title: string, body: string, kabarId: string) {
  for (const id of new Set(jemaatIds)) {
    void createNotification({ jemaatId: id, type: 'KABAR_JEMAAT', title, body, actionUrl: `/kabar/${kabarId}`, metadata: { kabarId } });
  }
}

export function statusOf(k: { didoakanAt: Date | null; dikunjungiAt: Date | null; ditutupAt: Date | null }) {
  return k.ditutupAt ? 'DITUTUP' : k.dikunjungiAt ? 'DIKUNJUNGI' : k.didoakanAt ? 'DIDOAKAN' : 'BARU';
}

// ------------------------------------------------------------------ tampilan detail

/**
 * Detail kabar sesuai peran penonton:
 * - PELAPOR / pemimpin (PASTOR, PIC_ZONA, PEMIMPIN, DITERUSKAN) / ADMIN → lengkap (lokasi, linimasa, penerima).
 * - ANGGOTA homecell → keterangan & jumlah yang mendoakan saja (tanpa lokasi / linimasa / nomor).
 */
export async function kabarDetail(id: string, viewerId: string | null, peran: string) {
  const k = await prisma.kabarJemaat.findUnique({
    where: { id },
    include: {
      penerima: { select: { jemaatId: true, peran: true, dibacaAt: true } },
      catatan: { orderBy: { createdAt: 'asc' } },
      doa: { orderBy: { createdAt: 'desc' }, select: { jemaatId: true } },
    },
  });
  if (!k) return null;
  const full = peran !== 'ANGGOTA';
  const ids = new Set<string>([k.pelaporId, ...(k.untukJemaatId ? [k.untukJemaatId] : []), ...k.doa.slice(0, 5).map((d) => d.jemaatId)]);
  if (full) {
    for (const p of k.penerima) if (p.peran !== 'ANGGOTA') ids.add(p.jemaatId);
    for (const c of k.catatan) if (c.olehId) ids.add(c.olehId);
  }
  const people = new Map(
    (await prisma.jemaat.findMany({ where: { id: { in: [...ids] } }, select: { id: true, namaLengkap: true, fotoUrl: true, noHp: true, noHpKontak: true } })).map((p) => [p.id, p]),
  );
  const pel = people.get(k.pelaporId);
  const untuk = k.untukJemaatId ? people.get(k.untukJemaatId) : null;
  const [hc, cab] = await Promise.all([
    k.homecellId ? prisma.homecell.findUnique({ where: { id: k.homecellId }, select: { nama: true, area: { select: { nama: true } } } }) : null,
    k.cabangId ? prisma.cabangGereja.findUnique({ where: { id: k.cabangId }, select: { nama: true } }) : null,
  ]);
  const wa = (() => {
    const no = pel?.noHp ?? pel?.noHpKontak;
    if (!no) return null;
    let d = no.replace(/\D/g, '');
    if (d.startsWith('0')) d = `62${d.slice(1)}`;
    return d.length >= 9 ? d : null;
  })();
  const pemimpinPenerima = k.penerima.filter((p) => p.peran !== 'ANGGOTA');
  return {
    id: k.id,
    jenis: k.jenis,
    jenisLabel: KABAR_JENIS_LABEL[k.jenis as KabarJenis] ?? k.jenis,
    sejak: k.sejak.toISOString().slice(0, 10),
    keterangan: dec(k.keterangan) ?? '',
    pelapor: pel ? { id: pel.id, nama: pel.namaLengkap, fotoUrl: pel.fotoUrl } : null,
    untuk: k.untukJemaatId ? { id: k.untukJemaatId, nama: untuk?.namaLengkap ?? '—', relasi: k.untukRelasi } : null,
    bersediaDikunjungi: k.bersediaDikunjungi,
    lokasi: full && k.bersediaDikunjungi ? dec(k.lokasi) : null,
    waNumber: full && peran !== 'PELAPOR' ? wa : null,
    infoHomecell: k.infoHomecell,
    status: statusOf(k),
    homecell: hc ? { nama: hc.nama, zona: hc.area.nama } : null,
    cabang: cab?.nama ?? null,
    tanpaHomecell: !k.homecellId,
    createdAt: k.createdAt,
    ditutupAt: k.ditutupAt,
    // Tutup otomatis (2026-12): tanggal ditutup otomatis bila tanpa tindak lanjut / perpanjang.
    autoTutupAt: autoTutupAt(k),
    autoTutupHari: autoTutupHari(k.jenis),
    ditutupOtomatis: k.ditutupOtomatis,
    peranSaya: peran,
    penerima: full
      ? pemimpinPenerima.map((p) => ({ jemaatId: p.jemaatId, nama: people.get(p.jemaatId)?.namaLengkap ?? '—', peran: p.peran, peranLabel: PERAN_LABEL[p.peran] ?? p.peran, dibaca: !!p.dibacaAt }))
      : [],
    anggotaDiberitahu: k.penerima.filter((p) => p.peran === 'ANGGOTA').length,
    timeline: full
      ? k.catatan.map((c) => ({
          id: c.id,
          jenis: c.jenis,
          isi: dec(c.isi),
          // Penutupan otomatis tanpa pelaku → "Sistem", selain itu tanpa pelaku = admin.
          oleh: c.olehId ? people.get(c.olehId)?.namaLengkap ?? null : c.jenis === 'DITUTUP' && k.ditutupOtomatis ? 'Sistem' : 'Admin',
          at: c.createdAt,
        }))
      : [],
    doa: {
      jumlah: k.doa.length,
      saya: !!viewerId && k.doa.some((d) => d.jemaatId === viewerId),
      contoh: k.doa.slice(0, 5).map((d) => people.get(d.jemaatId)?.namaLengkap ?? ''),
    },
    bisa: {
      tindak: !k.ditutupAt && (isPemimpin(peran) || peran === 'ADMIN'),
      tutup: !k.ditutupAt && (peran === 'PELAPOR' || isPemimpin(peran) || peran === 'ADMIN'),
      perpanjang: !k.ditutupAt && (peran === 'PELAPOR' || isPemimpin(peran) || peran === 'ADMIN'),
      doa: !k.ditutupAt && peran !== 'PELAPOR' && peran !== 'ADMIN',
    },
  };
}
