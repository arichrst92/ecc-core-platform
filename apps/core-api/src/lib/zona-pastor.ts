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
  pastors: { orderBy: { createdAt: 'asc' as const }, select: { jemaat: { select: { namaLengkap: true, isActive: true, fotoUrl: true } } } },
} as const;

/** Tambahkan ke `select` jemaat. */
export const jemaatZonaSelect = {
  homecellMembership: {
    where: { isActive: true },
    select: { homecell: { select: { nama: true, picJemaat: { select: { namaLengkap: true } }, area: { select: zonaPastorSelect } } } },
  },
  homecellPic: { where: { isActive: true }, select: { nama: true, area: { select: zonaPastorSelect } } },
  areaPic: { where: { isActive: true }, select: zonaPastorSelect },
} as const;

type Zona = { nama: string; pastors: { jemaat: { namaLengkap: string; isActive: boolean; fotoUrl?: string | null } }[] };
type JemaatZona = {
  homecellMembership: { homecell: { nama?: string; picJemaat?: { namaLengkap: string } | null; area: Zona | null } }[];
  homecellPic: { nama?: string; area: Zona | null }[];
  areaPic: Zona[];
};

/**
 * Nama zona, pastor zona (unik, urut nama), foto pastor, homecell yang diikuti /
 * dipimpin, dan homecell leader (PIC) — 2026-12.
 */
export function zonaPastorOf(j: JemaatZona): {
  zona: string[];
  pastors: string[];
  pastorFoto: Record<string, string | null>;
  homecell: string[];
  leader: string[];
} {
  const zonas = [...j.homecellMembership.map((m) => m.homecell.area), ...j.homecellPic.map((h) => h.area), ...j.areaPic].filter(
    (z): z is Zona => !!z,
  );
  const pastorFoto: Record<string, string | null> = {};
  for (const z of zonas) for (const x of z.pastors) if (x.jemaat.isActive) pastorFoto[x.jemaat.namaLengkap] ??= x.jemaat.fotoUrl ?? null;
  const homecell = [...new Set([...j.homecellMembership.map((m) => m.homecell.nama), ...j.homecellPic.map((h) => `${h.nama} (leader)`)].filter((x): x is string => !!x))];
  const leader = [...new Set(j.homecellMembership.map((m) => m.homecell.picJemaat?.namaLengkap).filter((x): x is string => !!x))];
  return {
    pastorFoto,
    homecell,
    leader,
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

// ------------------------------------------------------------------ tampilan export (PDF)

const escH = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Foto pastor (bulat) di judul kelompok — inisial bila tanpa foto. */
export function pastorAvatarsHtml(names: string[], foto: Record<string, string | null>, apiBase: string): string {
  return names
    .map((n) => {
      const f = foto[n];
      const ini = n
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]!.toUpperCase())
        .join('');
      const url = f ? (/^https?:/.test(f) ? f : `${apiBase}${f}`) : null;
      return url
        ? `<span class="pav"><img src="${escH(url)}" alt="" onerror="this.parentElement.textContent='${escH(ini)}'"/></span>`
        : `<span class="pav">${escH(ini)}</span>`;
    })
    .join('');
}

/** Gabungan foto pastor dari baris-baris satu kelompok. */
export function groupPastorFoto(rows: { pastorFoto: Record<string, string | null> }[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.pastorFoto)) if (out[k] == null) out[k] = v;
  return out;
}

/** Sel Homecell: nama homecell + leader. */
export function homecellCellHtml(r: { homecell: string[]; leader: string[] }): string {
  if (!r.homecell.length) return '<span class="sub">Belum ikut homecell</span>';
  return `<div>${escH(r.homecell.join(', '))}</div>${r.leader.length ? `<div class="sub">Leader: ${escH(r.leader.join(', '))}</div>` : ''}`;
}

/** CSS tabel lebar kolom seragam + foto pastor. */
export const GROUP_TABLE_CSS = `
  table.fx { table-layout: fixed; } table.fx td, table.fx th { overflow-wrap: anywhere; }
  .pav { width: 22px; height: 22px; border-radius: 999px; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: #FED7AA; color: #9A3412; font-size: 8.5px; font-weight: 800; border: 1.5px solid #fff; box-shadow: 0 0 0 1px #FED7AA; margin-right: -4px; flex-shrink: 0; }
  .pav img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .pavs { display: inline-flex; align-items: center; margin-right: 8px; }
`;
