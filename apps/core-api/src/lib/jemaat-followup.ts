/**
 * "Butuh Followup" di halaman Jemaat Portal (2026-11).
 *
 * Jemaat (bukan tamu, aktif) yang SEBELUMNYA RUTIN hadir ibadah lalu tidak
 * terlihat lagi. Hadir = check-in ATAU bertugas sebagai pelayan ibadah itu
 * (lib/pelayan-hadir.ts, 2026-12) — pelayan yang melayani tiap minggu tanpa
 * check-in tidak masuk daftar followup.
 *   - rutin   = hadir ≥ 3 tanggal berbeda dalam 12 minggu sebelum kehadiran terakhirnya;
 *   - absen   = sejak kehadiran terakhir sudah ≥ 4 minggu (sampai 26 minggu).
 * Tingkat: MULAI_JARANG (4–7 minggu) · LAMA (8–26 minggu). Lebih dari 26 minggu
 * tidak dimasukkan (dianggap sudah tidak aktif — perlu pendataan lain).
 *
 * Sinyal pendukung (supaya tindak lanjut tepat): masih hadir homecell 4 minggu
 * terakhir, masih membuka Els App bulan ini / bulan lalu.
 * Dihitung untuk semua jemaat lalu disimpan 10 menit.
 */
import { prisma } from '@ecc/database';
import { todayWib } from './last-attendance.js';
import { ibadahHadirSql } from './pelayan-hadir.js';

export const FOLLOWUP = { minHadir: 3, baseDays: 84, mulaiDays: 28, lamaDays: 56, maxDays: 182 } as const;

export type FollowupLevel = 'MULAI_JARANG' | 'LAMA';
export interface FollowupInfo {
  level: FollowupLevel;
  label: string;
  mingguAbsen: number;
  terakhir: string;
  ibadahTerakhir: string | null;
  kaliSebelumnya: number;
  masihHomecell: boolean;
  masihApp: boolean;
}

export const FOLLOWUP_LABEL: Record<FollowupLevel, string> = { MULAI_JARANG: 'Mulai jarang', LAMA: 'Lama tidak hadir' };

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const DAY = 86_400_000;

/** Murni (diuji): tingkat dari jumlah hari sejak terakhir hadir. */
export function followupLevel(daysSince: number, kaliSebelumnya: number): FollowupLevel | null {
  if (kaliSebelumnya < FOLLOWUP.minHadir) return null;
  if (daysSince < FOLLOWUP.mulaiDays || daysSince > FOLLOWUP.maxDays) return null;
  return daysSince >= FOLLOWUP.lamaDays ? 'LAMA' : 'MULAI_JARANG';
}

async function compute(): Promise<Map<string, FollowupInfo>> {
  const today = todayWib();
  const upper = new Date(today.getTime() - FOLLOWUP.mulaiDays * DAY);
  const lower = new Date(today.getTime() - FOLLOWUP.maxDays * DAY);
  // h = kehadiran efektif (check-in + tanggal bertugas pelayan), anggota aktif.
  const rows = await prisma.$queryRaw<{ jid: string; l: Date; c: bigint; ib: string | null }[]>`
    WITH h AS MATERIALIZED (${ibadahHadirSql({ to: today, activeOnly: true })}),
    last AS (
      SELECT h.jemaat_id, max(h.tanggal_ibadah) AS l
      FROM h JOIN jemaat j ON j.id = h.jemaat_id
      WHERE j.is_tamu = false AND j.is_active = true
      GROUP BY h.jemaat_id
      HAVING max(h.tanggal_ibadah) <= ${upper}::date AND max(h.tanggal_ibadah) >= ${lower}::date
    )
    SELECT last.jemaat_id AS jid, last.l, count(DISTINCT r.tanggal_ibadah) AS c,
      (SELECT i.nama || ' ' || i.jam_mulai FROM h h2 JOIN ibadah i ON i.id = h2.ibadah_id
        WHERE h2.jemaat_id = last.jemaat_id AND h2.tanggal_ibadah = last.l LIMIT 1) AS ib
    FROM last
    JOIN h r ON r.jemaat_id = last.jemaat_id
      AND r.tanggal_ibadah > last.l - ${FOLLOWUP.baseDays}::int AND r.tanggal_ibadah <= last.l
    GROUP BY last.jemaat_id, last.l
    HAVING count(DISTINCT r.tanggal_ibadah) >= ${FOLLOWUP.minHadir}`;
  const out = new Map<string, FollowupInfo>();
  if (!rows.length) return out;
  const ids = rows.map((r) => r.jid);
  const hcSince = new Date(today.getTime() - FOLLOWUP.mulaiDays * DAY);
  const monthPrev = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const [hc, act] = await Promise.all([
    prisma.$queryRaw<{ jid: string }[]>`
      SELECT DISTINCT a.jemaat_id AS jid FROM homecell_attendance a JOIN homecell_schedule s ON s.id = a.schedule_id
      WHERE a.jemaat_id = ANY(${ids}::uuid[]) AND s.tanggal >= ${hcSince}::date`.catch(() => [] as { jid: string }[]),
    prisma.$queryRaw<{ jid: string }[]>`
      SELECT DISTINCT jemaat_id AS jid FROM jemaat_activity_monthly
      WHERE jemaat_id = ANY(${ids}::uuid[]) AND month >= ${monthPrev}::date`.catch(() => [] as { jid: string }[]),
  ]);
  const hcSet = new Set(hc.map((x) => x.jid));
  const actSet = new Set(act.map((x) => x.jid));
  for (const r of rows) {
    const days = Math.round((today.getTime() - new Date(ymd(r.l)).getTime()) / DAY);
    const level = followupLevel(days, Number(r.c));
    if (!level) continue;
    out.set(r.jid, {
      level,
      label: FOLLOWUP_LABEL[level],
      mingguAbsen: Math.floor(days / 7),
      terakhir: ymd(r.l),
      ibadahTerakhir: r.ib,
      kaliSebelumnya: Number(r.c),
      masihHomecell: hcSet.has(r.jid),
      masihApp: actSet.has(r.jid),
    });
  }
  return out;
}

const TTL = 10 * 60_000;
let cache: { at: number; map: Map<string, FollowupInfo> } | null = null;
let computing: Promise<Map<string, FollowupInfo>> | null = null;

export async function followupMap(): Promise<Map<string, FollowupInfo>> {
  if (cache && Date.now() - cache.at < TTL) return cache.map;
  if (!computing) {
    computing = compute()
      .then((map) => {
        cache = { at: Date.now(), map };
        return map;
      })
      .catch(() => new Map<string, FollowupInfo>())
      .finally(() => {
        computing = null;
      });
  }
  return computing;
}

/** Ringkasan jumlah per tingkat (kartu di Portal). */
export async function followupSummary() {
  const m = await followupMap();
  let mulai = 0;
  let lama = 0;
  for (const v of m.values()) v.level === 'LAMA' ? lama++ : mulai++;
  return { total: m.size, mulaiJarang: mulai, lama };
}

/** Teks satu baris untuk Excel / PDF. */
export function followupText(f: FollowupInfo | undefined): string {
  if (!f) return '';
  const extra = [f.masihHomecell ? 'masih hadir homecell' : null, f.masihApp ? 'masih buka Els App' : null].filter(Boolean).join(', ');
  return `${f.label} · ${f.mingguAbsen} minggu tidak hadir · terakhir ${f.terakhir}${f.ibadahTerakhir ? ` (${f.ibadahTerakhir})` : ''} · sebelumnya ${f.kaliSebelumnya}× / 12 minggu${extra ? ` · ${extra}` : ''}`;
}
