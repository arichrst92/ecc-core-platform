/**
 * Pastor zona seorang jemaat (2026-12) — dari zona homecell aktifnya, atau zona
 * yang ia pimpin sebagai Home Leader / Zone Leader. Sama dengan kolom "Zone
 * pastor" di detail event Portal. Dipakai halaman Kehadiran ibadah & export.
 */
import type { Prisma } from '@ecc/database';

export const NO_PASTOR = '__none__';
export const NO_PASTOR_LABEL = 'Belum ada pastor';

export const zonaPastorSelect = {
  nama: true,
  pastors: { orderBy: { createdAt: 'asc' as const }, select: { jemaat: { select: { namaLengkap: true, isActive: true } } } },
} as const;

/** Tambahkan ke `select` jemaat. */
export const jemaatZonaSelect = {
  homecellMembership: { where: { isActive: true }, select: { homecell: { select: { area: { select: zonaPastorSelect } } } } },
  homecellPic: { where: { isActive: true }, select: { area: { select: zonaPastorSelect } } },
  areaPic: { where: { isActive: true }, select: zonaPastorSelect },
} as const;

type Zona = { nama: string; pastors: { jemaat: { namaLengkap: string; isActive: boolean } }[] };
type JemaatZona = {
  homecellMembership: { homecell: { area: Zona | null } }[];
  homecellPic: { area: Zona | null }[];
  areaPic: Zona[];
};

/** Nama zona & pastor zona (unik, urut nama). */
export function zonaPastorOf(j: JemaatZona): { zona: string[]; pastors: string[] } {
  const zonas = [...j.homecellMembership.map((m) => m.homecell.area), ...j.homecellPic.map((h) => h.area), ...j.areaPic].filter(
    (z): z is Zona => !!z,
  );
  return {
    zona: [...new Set(zonas.map((z) => z.nama))],
    pastors: [...new Set(zonas.flatMap((z) => z.pastors.filter((x) => x.jemaat.isActive).map((x) => x.jemaat.namaLengkap)))].sort((a, b) =>
      a.localeCompare(b, 'id'),
    ),
  };
}

/** Kunci kelompok: "Pastor A & Pastor B" / "Belum ada pastor". */
export const pastorGroupKey = (pastors: string[]) => (pastors.length ? pastors.join(' & ') : NO_PASTOR_LABEL);

/** Filter jemaat berdasarkan pastor zona (nama pastor, atau NO_PASTOR). */
export function jemaatPastorWhere(pastor: string): Prisma.JemaatWhereInput {
  const zona = (name?: string): Prisma.HomecellAreaWhereInput => ({
    pastors: { some: { jemaat: { isActive: true, ...(name ? { namaLengkap: name } : {}) } } },
  });
  const any = (z: Prisma.HomecellAreaWhereInput): Prisma.JemaatWhereInput => ({
    OR: [
      { homecellMembership: { some: { isActive: true, homecell: { area: z } } } },
      { homecellPic: { some: { isActive: true, area: z } } },
      { areaPic: { some: { isActive: true, ...z } } },
    ],
  });
  return pastor === NO_PASTOR ? { NOT: any(zona()) } : any(zona(pastor));
}
