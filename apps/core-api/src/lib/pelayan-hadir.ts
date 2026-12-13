/**
 * Kehadiran efektif (2026-12): pelayan yang DITUGASKAN dihitung hadir — penugasan
 * sudah dikonfirmasi koordinator, jadi pelayan tidak perlu reservasi / check-in.
 *
 * Dipakai untuk kehadiran PER ORANG (Butuh Followup, streak & "hadir tahun ini"
 * di app, retensi Laporan Ibadah, leaderboard homecell, forecast, syarat New Comer
 * → Jemaat Tetap). Angka hadir / kuota / okupansi ibadah & event TIDAK memakai ini
 * (tetap dari check-in).
 *
 * Ibadah — tanggal bertugas = tanggal ibadah itu benar-benar berlangsung (ada
 * minimal satu check-in JOIN; ibadah ditiadakan otomatis tidak terhitung).
 * Petugas mengikuti aturan detail ibadah (lib/ibadah-duty.ts): petugas khusus
 * tanggal menggantikan petugas bawaan untuk pelayanan itu di tanggal itu.
 * Petugas bawaan dihitung mulai tanggal ia ditugaskan (created_at) — tidak
 * mundur ke riwayat sebelum penugasan. Pelayanan nonaktif tidak dihitung.
 *
 * Event — pelayan event yang sudah berlangsung (ada minimal satu peserta HADIR).
 */
import { prisma, Prisma } from '@ecc/database';

export interface HadirFilter {
  jemaatIds?: string[];
  ibadahIds?: string[];
  from?: Date;
  to?: Date;
  /** Hanya anggota (bukan tamu); check-in sebagai tamu (guest_source) diabaikan. */
  memberOnly?: boolean;
  /** Hanya jemaat aktif. */
  activeOnly?: boolean;
}

const AND = (parts: Prisma.Sql[]) => (parts.length ? Prisma.sql` AND ${Prisma.join(parts, ' AND ')}` : Prisma.empty);

/** Subquery tanggal bertugas pelayan ibadah: (jemaat_id, ibadah_id, tanggal_ibadah). */
export function ibadahPelayanSql(o: HadirFilter = {}): Prisma.Sql {
  const linkF: Prisma.Sql[] = [];
  if (o.ibadahIds) linkF.push(Prisma.sql`ip.ibadah_id = ANY(${o.ibadahIds}::uuid[])`);
  if (o.jemaatIds)
    linkF.push(
      Prisma.sql`EXISTS (SELECT 1 FROM ibadah_pelayanan_petugas x WHERE x.ibadah_pelayanan_id = ip.id AND x.jemaat_id = ANY(${o.jemaatIds}::uuid[]))`,
    );
  const occF: Prisma.Sql[] = [];
  if (o.from) occF.push(Prisma.sql`r.tanggal_ibadah >= ${o.from}::date`);
  if (o.to) occF.push(Prisma.sql`r.tanggal_ibadah <= ${o.to}::date`);
  const outF: Prisma.Sql[] = [];
  if (o.jemaatIds) outF.push(Prisma.sql`pp.jemaat_id = ANY(${o.jemaatIds}::uuid[])`);
  if (o.memberOnly) outF.push(Prisma.sql`j.is_tamu = false`);
  if (o.activeOnly) outF.push(Prisma.sql`j.is_active = true`);
  const links = Prisma.sql`SELECT ip.id, ip.ibadah_id FROM ibadah_pelayanan ip JOIN pelayanan p ON p.id = ip.pelayanan_id
      WHERE p.is_active = true${AND(linkF)}`;
  // Tanggal ibadah berlangsung — hanya untuk ibadah yang punya link pelayanan terkait (indeks ibadah_id, tanggal).
  occF.push(Prisma.sql`r.ibadah_id IN (SELECT lk.ibadah_id FROM (${links}) lk)`);
  return Prisma.sql`
    SELECT pp.jemaat_id, l.ibadah_id, o.tanggal_ibadah
    FROM ibadah_pelayanan_petugas pp
    JOIN (${links}) l ON l.id = pp.ibadah_pelayanan_id
    JOIN (
      SELECT DISTINCT r.ibadah_id, r.tanggal_ibadah FROM reservasi r
      WHERE r.status = 'JOIN'${AND(occF)}
    ) o ON o.ibadah_id = l.ibadah_id
    JOIN jemaat j ON j.id = pp.jemaat_id
    WHERE (
      pp.tanggal_ibadah = o.tanggal_ibadah
      OR (
        pp.tanggal_ibadah IS NULL
        AND o.tanggal_ibadah >= pp.created_at::date
        AND NOT EXISTS (
          SELECT 1 FROM ibadah_pelayanan_petugas ov
          WHERE ov.ibadah_pelayanan_id = pp.ibadah_pelayanan_id AND ov.tanggal_ibadah = o.tanggal_ibadah
        )
      )
    )${AND(outF)}`;
}

/**
 * Kehadiran ibadah efektif = check-in (reservasi JOIN) ∪ tanggal bertugas pelayan,
 * tanpa dobel. Kolom: jemaat_id, ibadah_id, tanggal_ibadah.
 */
export function ibadahHadirSql(o: HadirFilter = {}): Prisma.Sql {
  const f: Prisma.Sql[] = [Prisma.sql`r.status = 'JOIN'`];
  if (o.jemaatIds) f.push(Prisma.sql`r.jemaat_id = ANY(${o.jemaatIds}::uuid[])`);
  if (o.ibadahIds) f.push(Prisma.sql`r.ibadah_id = ANY(${o.ibadahIds}::uuid[])`);
  if (o.from) f.push(Prisma.sql`r.tanggal_ibadah >= ${o.from}::date`);
  if (o.to) f.push(Prisma.sql`r.tanggal_ibadah <= ${o.to}::date`);
  if (o.memberOnly) f.push(Prisma.sql`r.guest_source IS NULL AND j.is_tamu = false`);
  if (o.activeOnly) f.push(Prisma.sql`j.is_active = true`);
  return Prisma.sql`
    SELECT r.jemaat_id, r.ibadah_id, r.tanggal_ibadah FROM reservasi r JOIN jemaat j ON j.id = r.jemaat_id
    WHERE ${Prisma.join(f, ' AND ')}
    UNION
    ${ibadahPelayanSql(o)}`;
}

/** Baris kehadiran ibadah efektif. */
export async function ibadahHadirRows(o: HadirFilter): Promise<{ jemaatId: string; ibadahId: string; tanggal: Date }[]> {
  const rows = await prisma.$queryRaw<{ jemaat_id: string; ibadah_id: string; tanggal_ibadah: Date }[]>`
    SELECT h.jemaat_id, h.ibadah_id, h.tanggal_ibadah FROM (${ibadahHadirSql(o)}) h`;
  return rows.map((r) => ({ jemaatId: r.jemaat_id, ibadahId: r.ibadah_id, tanggal: r.tanggal_ibadah }));
}

/** Jumlah kehadiran ibadah efektif per jemaat. */
export async function ibadahHadirCount(o: HadirFilter): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ jid: string; c: bigint }[]>`
    SELECT h.jemaat_id AS jid, count(*) AS c FROM (${ibadahHadirSql(o)}) h GROUP BY h.jemaat_id`;
  return new Map(rows.map((r) => [r.jid, Number(r.c)]));
}

/** Event yang dilayani (pelayanan aktif, event sudah berlangsung = ada peserta HADIR). */
export async function eventPelayanRows(o: {
  jemaatIds?: string[];
  from?: Date;
  to?: Date;
}): Promise<{ jemaatId: string; eventId: string; tanggal: Date }[]> {
  const f: Prisma.Sql[] = [];
  if (o.jemaatIds) f.push(Prisma.sql`pp.jemaat_id = ANY(${o.jemaatIds}::uuid[])`);
  if (o.from) f.push(Prisma.sql`e.tanggal_mulai >= ${o.from}`);
  if (o.to) f.push(Prisma.sql`e.tanggal_mulai <= ${o.to}`);
  const rows = await prisma.$queryRaw<{ jemaat_id: string; event_id: string; tanggal_mulai: Date }[]>`
    SELECT DISTINCT pp.jemaat_id, ep.event_id, e.tanggal_mulai
    FROM event_pelayanan_petugas pp
    JOIN event_pelayanan ep ON ep.id = pp.event_pelayanan_id
    JOIN pelayanan p ON p.id = ep.pelayanan_id AND p.is_active = true
    JOIN event e ON e.id = ep.event_id
    WHERE EXISTS (SELECT 1 FROM event_participation x WHERE x.event_id = ep.event_id AND x.status = 'HADIR')${AND(f)}`;
  return rows.map((r) => ({ jemaatId: r.jemaat_id, eventId: r.event_id, tanggal: r.tanggal_mulai }));
}
