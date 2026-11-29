/**
 * Kolom "Butuh Followup" di daftar Jemaat (2026-11) — jemaat yang sebelumnya
 * rutin hadir ibadah lalu tidak terlihat lagi (server: lib/jemaat-followup.ts).
 *
 * Isi kolom:
 *   - badge tingkat + lama tidak hadir (Mulai jarang = 4–7 minggu, Lama = 8–26 minggu);
 *   - terakhir hadir (tanggal & ibadah) dan seberapa rutin sebelumnya;
 *   - sinyal pendukung: masih hadir homecell / masih membuka Els App
 *     (bila ya → kemungkinan pindah jam/cabang atau lupa check-in, bukan menjauh).
 */
import { House, Smartphone } from 'lucide-react';

export interface FollowupInfo {
  level: 'MULAI_JARANG' | 'LAMA';
  label: string;
  mingguAbsen: number;
  terakhir: string;
  ibadahTerakhir: string | null;
  kaliSebelumnya: number;
  masihHomecell: boolean;
  masihApp: boolean;
}

const tgl = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' });

export function FollowupCell({ f }: { f: FollowupInfo | null | undefined }) {
  if (!f) return <span className="text-xs text-neutral-300">—</span>;
  const lama = f.level === 'LAMA';
  return (
    <div className="min-w-[150px]">
      <span
        className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-semibold border ${
          lama ? 'bg-red-50 text-red-700 border-red-200' : 'bg-amber-50 text-amber-800 border-amber-200'
        }`}
        title={lama ? 'Tidak hadir ibadah 8–26 minggu' : 'Tidak hadir ibadah 4–7 minggu'}
      >
        {f.label} · {f.mingguAbsen} mgg
      </span>
      <div className="text-[11px] text-neutral-500 mt-0.5 leading-snug" title={f.ibadahTerakhir ?? undefined}>
        Terakhir {tgl(f.terakhir)} · sebelumnya {f.kaliSebelumnya}×/12 mgg
      </div>
      {f.masihHomecell || f.masihApp ? (
        <div className="flex gap-1 mt-0.5">
          {f.masihHomecell ? (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-violet-700 bg-violet-50 rounded px-1" title="Masih hadir homecell 4 minggu terakhir">
              <House className="w-2.5 h-2.5" /> homecell
            </span>
          ) : null}
          {f.masihApp ? (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-brand-700 bg-brand-50 rounded px-1" title="Masih membuka Els App bulan ini / bulan lalu">
              <Smartphone className="w-2.5 h-2.5" /> app
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
