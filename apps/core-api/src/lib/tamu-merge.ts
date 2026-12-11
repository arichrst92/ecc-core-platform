/**
 * Menyatukan data TAMU ke akun jemaat (2026-12).
 *
 * Tamu = record jemaat tanpa akun (isTamu, tanpa user). Saat orang yang sama
 * sudah punya akun (mis. daftar lewat email, lalu menambah no HP yang dulu
 * dicatat sebagai tamu), semua riwayat tamu dipindah ke akun:
 * reservasi, pendaftaran event, kehadiran homecell, siapa yang mengajak, dst.
 *
 * Cara kerja: semua foreign key yang menunjuk ke tabel `jemaat` dibaca dari
 * katalog Postgres, lalu tiap kolom dipindah tamu → akun. Baris yang bentrok
 * dengan unique constraint (akun sudah punya data yang sama) DIBIARKAN di record
 * tamu — tidak ada data yang dihapus. Record tamu lalu dinonaktifkan, kontaknya
 * dikosongkan, dan diberi catatan "Disatukan ke akun …".
 */
import { prisma, type Prisma } from '@ecc/database';
import { nameSimilarity } from './jemaat-consolidation.js';
import { sameNama } from './tamu.js';
import { logger } from './logger.js';
import { Conflict } from './errors.js';

type Tx = Prisma.TransactionClient;

/** Nama tamu dianggap orang yang sama dengan nama akun. */
export function tamuNamaCocok(tamuNama: string | null | undefined, akunNama: string | null | undefined): boolean {
  if (!tamuNama || !akunNama) return false;
  return sameNama(tamuNama, akunNama) || nameSimilarity(tamuNama, akunNama) >= 0.85;
}

let fkCache: { table: string; column: string }[] | null = null;

async function jemaatForeignKeys(tx: Tx) {
  if (fkCache) return fkCache;
  const rows = await tx.$queryRaw<{ tbl: string; col: string }[]>`
    SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f' AND c.confrelid = 'jemaat'::regclass AND array_length(c.conkey, 1) = 1
    ORDER BY 1, 2`;
  fkCache = rows.map((r) => ({ table: r.tbl, column: r.col }));
  return fkCache;
}

/** Identifier SQL aman: "schema"."tabel" / "kolom". */
const qi = (s: string) =>
  s
    .split('.')
    .map((p) => `"${p.replace(/^"|"$/g, '').replace(/"/g, '""')}"`)
    .join('.');

/** Tamu yang boleh disatukan otomatis: masih tamu & belum punya akun login. */
export async function isMergeableTamu(tamuId: string, tx: Tx = prisma): Promise<boolean> {
  const t = await tx.jemaat.findUnique({ where: { id: tamuId }, select: { isTamu: true, user: { select: { id: true } } } });
  return !!t && t.isTamu && !t.user;
}

/**
 * Pindahkan semua riwayat tamu ke akun. Wajib dipanggil di dalam transaksi.
 * Mengembalikan jumlah baris yang dipindah & yang tertinggal (bentrok).
 */
export async function absorbTamu(tx: Tx, tamuId: string, akunId: string): Promise<{ moved: number; kept: number }> {
  if (tamuId === akunId) return { moved: 0, kept: 0 };
  const [tamu, akun] = await Promise.all([
    tx.jemaat.findUnique({ where: { id: tamuId } }),
    tx.jemaat.findUnique({ where: { id: akunId } }),
  ]);
  if (!tamu || !akun) throw new Error('Data tamu / akun tidak ditemukan.');

  // Data tamu yang belum ada di akun ikut disalin (kategori, follow-up, data diri).
  const copy: Prisma.JemaatUncheckedUpdateInput = {};
  const fill = <K extends keyof typeof tamu>(k: K) => {
    if ((akun[k] === null || akun[k] === undefined) && tamu[k] !== null && tamu[k] !== undefined) {
      (copy as Record<string, unknown>)[k as string] = tamu[k];
    }
  };
  (
    ['tamuKategori', 'tamuStatus', 'tamuStatusUpdatedAt', 'tamuStatusUpdatedById', 'tamuCatatan', 'tamuFollowupById', 'tamuFollowupAt', 'tanggalLahir', 'jenisKelamin', 'alamat'] as const
  ).forEach((k) => fill(k));
  // Tanggal bergabung = sejak pertama kali tercatat (sebagai tamu).
  if (tamu.tanggalBergabung && (!akun.tanggalBergabung || tamu.tanggalBergabung < akun.tanggalBergabung)) {
    copy.tanggalBergabung = tamu.tanggalBergabung;
  }
  if (Object.keys(copy).length) await tx.jemaat.update({ where: { id: akunId }, data: copy });

  let moved = 0;
  let kept = 0;
  for (const { table, column } of await jemaatForeignKeys(tx)) {
    const t = qi(table);
    const c = qi(column);
    await tx.$executeRawUnsafe('SAVEPOINT tamu_merge');
    try {
      moved += await tx.$executeRawUnsafe(`UPDATE ${t} SET ${c} = $1::uuid WHERE ${c} = $2::uuid`, akunId, tamuId);
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT tamu_merge');
      continue;
    } catch {
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT tamu_merge');
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT tamu_merge');
    }
    // Ada yang bentrok → pindah per baris; yang bentrok dibiarkan di record tamu.
    const rows = await tx.$queryRawUnsafe<{ id: string }[]>(`SELECT ctid::text AS id FROM ${t} WHERE ${c} = $1::uuid`, tamuId);
    for (const r of rows) {
      await tx.$executeRawUnsafe('SAVEPOINT tamu_merge_row');
      try {
        moved += await tx.$executeRawUnsafe(`UPDATE ${t} SET ${c} = $1::uuid WHERE ctid = $2::tid`, akunId, r.id);
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT tamu_merge_row');
      } catch {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT tamu_merge_row');
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT tamu_merge_row');
        kept += 1;
      }
    }
  }

  const label = `${akun.namaLengkap}${akun.kode ? ` (${akun.kode})` : ''}`;
  await tx.jemaat.update({
    where: { id: tamuId },
    data: {
      isActive: false,
      noHp: null,
      noHpKontak: null,
      email: null,
      tamuCatatan: [`Disatukan ke akun ${label} pada ${new Date().toISOString().slice(0, 10)}.`, tamu.tamuCatatan].filter(Boolean).join('\n'),
    },
  });
  if (kept) logger.warn({ tamuId, akunId, kept }, '[tamu-merge] sebagian baris tetap di record tamu (bentrok unique)');
  return { moved, kept };
}

/**
 * Tamu yang sebaiknya disatukan saat nomor `noHp` terbukti milik akun `akunNama`:
 * pemilik no HP (tamu tanpa akun) yang namanya cocok, plus tamu yang menyimpan
 * nomor itu sebagai kontak (no_hp_kontak) dengan nama cocok.
 * `others` = tamu dengan nomor itu tapi nama berbeda (dicatat untuk admin bila mirip).
 */
export async function tamuForPhone(
  noHp: string,
  akunNama: string,
  excludeId?: string,
): Promise<{ merge: { id: string; namaLengkap: string; viaKontak: boolean }[]; others: { id: string; namaLengkap: string; score: number }[] }> {
  const list = await prisma.jemaat.findMany({
    where: {
      isTamu: true,
      isActive: true,
      user: { is: null },
      OR: [{ noHp }, { noHpKontak: noHp }],
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
    },
    select: { id: true, namaLengkap: true, noHp: true },
    take: 20,
  });
  const merge: { id: string; namaLengkap: string; viaKontak: boolean }[] = [];
  const others: { id: string; namaLengkap: string; score: number }[] = [];
  for (const t of list) {
    if (tamuNamaCocok(t.namaLengkap, akunNama)) merge.push({ id: t.id, namaLengkap: t.namaLengkap, viaKontak: t.noHp !== noHp });
    else others.push({ id: t.id, namaLengkap: t.namaLengkap, score: nameSimilarity(t.namaLengkap, akunNama) });
  }
  return { merge, others };
}

/** Catat tamu bernama mirip (bukan sama) untuk ditinjau admin (Portal → Cek Duplikat). */
export async function recordTamuCandidates(akunId: string, others: { id: string; namaLengkap: string; score: number }[], reason: string) {
  for (const o of others.filter((x) => x.score >= 0.5).slice(0, 5)) {
    await prisma.duplicateCandidate
      .upsert({
        where: { newJemaatId_oldJemaatId: { newJemaatId: akunId, oldJemaatId: o.id } },
        create: { newJemaatId: akunId, oldJemaatId: o.id, score: o.score, reason: reason.slice(0, 160) },
        update: {},
      })
      .catch(() => undefined);
  }
}

/**
 * Pasang no HP yang SUDAH terbukti (OTP) ke akun. Bila nomor itu dipegang data
 * tamu tanpa akun: nomornya dipindah ke akun; tamu dengan nama cocok (pemilik
 * nomor / kontak) disatukan ke akun, tamu bernama lain tetap terpisah (nomor
 * jadi kontaknya) dan yang mirip dicatat untuk admin.
 * Nomor milik jemaat berakun → Conflict.
 */
export async function setVerifiedPhone(jemaatId: string, noHp: string): Promise<{ merged: number }> {
  const me = await prisma.jemaat.findUnique({ where: { id: jemaatId }, select: { namaLengkap: true } });
  if (!me) throw new Error('Jemaat tidak ditemukan.');
  const owner = await prisma.jemaat.findUnique({
    where: { noHp },
    select: { id: true, isTamu: true, noHpKontak: true, user: { select: { id: true } } },
  });
  if (owner && owner.id !== jemaatId && !(owner.isTamu && !owner.user)) {
    throw Conflict('Nomor HP sudah dipakai jemaat lain. Hubungi admin gereja kalau ini nomor Anda.');
  }
  const { merge, others } = await tamuForPhone(noHp, me.namaLengkap, jemaatId);
  await prisma.$transaction(
    async (tx) => {
      if (owner && owner.id !== jemaatId) {
        await tx.jemaat.update({ where: { id: owner.id }, data: { noHp: null, noHpKontak: owner.noHpKontak ?? noHp } });
      }
      await tx.jemaat.update({ where: { id: jemaatId }, data: { noHp, noHpSource: 'SELF_VERIFIED' } });
      for (const t of merge) await absorbTamu(tx, t.id, jemaatId);
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  await recordTamuCandidates(jemaatId, others, 'Nomor HP akun ini juga tercatat di data tamu bernama mirip');
  return { merged: merge.length };
}

/**
 * Setelah pendaftaran WhatsApp: tamu dengan nomor itu (pemilik lama / kontak)
 * yang namanya cocok disatukan ke akun baru; yang mirip dicatat untuk admin.
 * Gagal → dicatat saja (pendaftaran tetap berhasil).
 */
export async function absorbTamuAfterRegister(jemaatId: string, noHp: string, namaLengkap: string): Promise<number> {
  try {
    const { merge, others } = await tamuForPhone(noHp, namaLengkap, jemaatId);
    if (merge.length) {
      await prisma.$transaction(
        async (tx) => {
          for (const t of merge) await absorbTamu(tx, t.id, jemaatId);
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
    }
    await recordTamuCandidates(jemaatId, others, 'Nomor HP pendaftar tercatat di data tamu bernama mirip');
    return merge.length;
  } catch (err) {
    logger.error({ err, jemaatId }, '[tamu-merge] gagal menyatukan tamu setelah daftar');
    return 0;
  }
}
