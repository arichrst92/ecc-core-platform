'use client';

/**
 * Laporan Ibadah — informasi eksekutif (2026-11): perbandingan cabang, retensi
 * jemaat, perjalanan tamu, daftar jemaat yang mulai jarang hadir.
 * Data dari GET /admin/report/ibadah (opsional — server lama tidak mengirim).
 */
import { useState } from 'react';
import Link from 'next/link';
import { HeartHandshake, MapPinned, Repeat2, TrendingDown, TrendingUp } from 'lucide-react';
import { fmtTgl } from '@/components/report/report-ui';

export interface Retensi {
  sampai: string;
  jendelaBaru: { from: string; to: string };
  jendelaDasar: { from: string; to: string };
  minHadir: number;
  rutin: number;
  tetapHadir: number;
  mulaiJarang: number;
  persenMulaiJarang: number | null;
  pertamaKali: number;
  daftar: { jemaatId: string; nama: string; noHp: string | null; cabang: string | null; kaliHadir: number; terakhir: string; ibadahTerakhir: string | null }[];
}
export interface TamuPerjalanan {
  tamu: number;
  datangLagi: number;
  dihubungi: number;
  jadiJemaat: number;
  aktifApp: number;
  persenJadiJemaat: number | null;
  perKategori: { kategori: string; tamu: number; jadiJemaat: number }[];
}
export interface TahunLalu {
  from: string;
  to: string;
  ada: boolean;
  totalHadir: number;
  uniqueJemaat: number;
  uniqueTamu: number;
  pertemuan: number;
  rataRata: number;
  growth: { totalHadir: number | null; uniqueJemaat: number | null; uniqueTamu: number | null; rataRata: number | null };
}
export interface CabangRow {
  cabangId: string;
  nama: string;
  totalHadir: number;
  growth: number | null;
  uniqueJemaat: number;
  jemaatAktif: number;
  jangkauan: number | null;
  uniqueTamu: number;
  pertemuan: number;
  rataRata: number;
  okupansi: number | null;
}

const nf = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('id-ID'));
const pf = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`);

function G({ g }: { g: number | null }) {
  if (g == null) return <span className="text-neutral-400">—</span>;
  const up = g >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 font-semibold ${up ? 'text-green-700' : 'text-red-600'}`}>
      {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {pf(Math.abs(g))}
    </span>
  );
}

function Bar({ label, value, of, color }: { label: string; value: number; of: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="text-neutral-600">{label}</span>
        <span className="font-semibold tabular-nums">{nf(value)}</span>
      </div>
      <div className="h-1.5 bg-neutral-100 rounded-full overflow-hidden mt-1">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${of ? Math.min(100, (value / of) * 100) : 0}%` }} />
      </div>
    </div>
  );
}

export function CabangCompare({ rows }: { rows: CabangRow[] }) {
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map((r) => r.totalHadir));
  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
        <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
          <MapPinned className="w-4 h-4 text-brand-600" /> Perbandingan cabang
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">vs lalu = total hadir dibanding periode sebelumnya · jangkauan = jemaat hadir ÷ jemaat aktif cabang.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
            <tr>
              <th className="text-left px-4 py-2 font-medium">Cabang</th>
              <th className="text-right px-4 py-2 font-medium">Total hadir</th>
              <th className="px-2 py-2 w-[16%]" />
              <th className="text-right px-4 py-2 font-medium">vs lalu</th>
              <th className="text-right px-4 py-2 font-medium">Jemaat unik</th>
              <th className="text-right px-4 py-2 font-medium">Jangkauan</th>
              <th className="text-right px-4 py-2 font-medium">Tamu</th>
              <th className="text-right px-4 py-2 font-medium">Rata²</th>
              <th className="text-right px-4 py-2 font-medium">Okupansi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {rows.map((r) => (
              <tr key={r.cabangId}>
                <td className="px-4 py-2 font-medium">{r.nama}</td>
                <td className="px-4 py-2 text-right font-semibold tabular-nums">{nf(r.totalHadir)}</td>
                <td className="px-2 py-2">
                  <div className="h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-brand-400 to-brand-600" style={{ width: `${(r.totalHadir / max) * 100}%` }} />
                  </div>
                </td>
                <td className="px-4 py-2 text-right text-xs whitespace-nowrap">
                  <G g={r.growth} />
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{nf(r.uniqueJemaat)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {pf(r.jangkauan)} <span className="text-[11px] text-neutral-400">/ {nf(r.jemaatAktif)}</span>
                </td>
                <td className="px-4 py-2 text-right text-violet-700 tabular-nums">{nf(r.uniqueTamu)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{nf(r.rataRata)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{pf(r.okupansi)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RetentionCard({ r }: { r: Retensi }) {
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4">
      <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-1">
        <Repeat2 className="w-4 h-4 text-amber-600" /> Retensi jemaat
      </h2>
      <p className="text-[11px] text-neutral-500 mb-3">
        Rutin = hadir ≥ {r.minHadir}× pada {fmtTgl(r.jendelaDasar.from)} – {fmtTgl(r.jendelaDasar.to)}. Mulai jarang = tidak hadir {fmtTgl(r.jendelaBaru.from)} –{' '}
        {fmtTgl(r.jendelaBaru.to)}.
      </p>
      <div className="flex items-baseline gap-2 mb-3">
        <span className={`text-3xl font-bold tabular-nums ${r.mulaiJarang ? 'text-amber-700' : 'text-teal-700'}`}>{nf(r.mulaiJarang)}</span>
        <span className="text-xs text-neutral-500">jemaat rutin mulai jarang hadir{r.persenMulaiJarang != null ? ` · ${pf(r.persenMulaiJarang)}` : ''}</span>
      </div>
      <div className="space-y-2">
        <Bar label="Jemaat rutin" value={r.rutin} of={r.rutin} color="bg-neutral-300" />
        <Bar label="Masih hadir 4 minggu terakhir" value={r.tetapHadir} of={r.rutin} color="bg-teal-500" />
        <Bar label="Mulai jarang hadir" value={r.mulaiJarang} of={r.rutin} color="bg-amber-500" />
      </div>
      <div className="mt-3 text-xs text-neutral-600">
        Pertama kali hadir di periode ini: <b className="text-neutral-900">{nf(r.pertamaKali)}</b> jemaat
      </div>
    </div>
  );
}

export function TamuJourneyCard({ t }: { t: TamuPerjalanan }) {
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4">
      <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-1">
        <HeartHandshake className="w-4 h-4 text-violet-600" /> Perjalanan tamu
      </h2>
      <p className="text-[11px] text-neutral-500 mb-3">Status sekarang dari tamu yang hadir di periode ini.</p>
      {t.tamu ? (
        <>
          <div className="flex items-baseline gap-2 mb-3">
            <span className="text-3xl font-bold text-violet-700 tabular-nums">{pf(t.persenJadiJemaat)}</span>
            <span className="text-xs text-neutral-500">sudah jadi jemaat</span>
          </div>
          <div className="space-y-2">
            <Bar label="Tamu hadir" value={t.tamu} of={t.tamu} color="bg-violet-300" />
            <Bar label="Datang lagi (≥ 2 kali)" value={t.datangLagi} of={t.tamu} color="bg-violet-400" />
            <Bar label="Dihubungi / masuk homecell" value={t.dihubungi} of={t.tamu} color="bg-violet-500" />
            <Bar label="Jadi jemaat" value={t.jadiJemaat} of={t.tamu} color="bg-violet-600" />
            <Bar label="Aktif di Els App" value={t.aktifApp} of={t.tamu} color="bg-violet-700" />
          </div>
          {t.perKategori.length ? (
            <div className="mt-3 text-[11px] text-neutral-500">
              {t.perKategori.map((k) => `${k.kategori}: ${nf(k.jadiJemaat)}/${nf(k.tamu)} jadi jemaat`).join(' · ')}
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-neutral-400">Tidak ada tamu di periode ini.</p>
      )}
    </div>
  );
}

export function JarangList({ r }: { r: Retensi }) {
  const [all, setAll] = useState(false);
  if (!r.daftar.length) return null;
  const rows = all ? r.daftar : r.daftar.slice(0, 15);
  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-3 sm:px-5 py-3 border-b border-neutral-100">
        <h2 className="font-semibold text-neutral-900">Jemaat mulai jarang hadir ({nf(r.mulaiJarang)})</h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Untuk tindak lanjut gembala / homecell — diurutkan dari yang paling rutin sebelumnya{r.daftar.length < r.mulaiJarang ? ` (${nf(r.daftar.length)} teratas)` : ''}.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
            <tr>
              <th className="text-left px-4 py-2 font-medium">Nama</th>
              <th className="text-left px-4 py-2 font-medium">No HP</th>
              <th className="text-left px-4 py-2 font-medium">Cabang</th>
              <th className="text-right px-4 py-2 font-medium">Hadir sebelumnya</th>
              <th className="text-left px-4 py-2 font-medium">Terakhir hadir</th>
              <th className="text-left px-4 py-2 font-medium">Ibadah terakhir</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {rows.map((x) => (
              <tr key={x.jemaatId}>
                <td className="px-4 py-2">
                  <Link href={`/dashboard/jemaat/${x.jemaatId}`} className="font-medium hover:text-brand-600 hover:underline">
                    {x.nama}
                  </Link>
                </td>
                <td className="px-4 py-2 text-neutral-600">{x.noHp ?? '—'}</td>
                <td className="px-4 py-2 text-neutral-600">{x.cabang ?? '—'}</td>
                <td className="px-4 py-2 text-right tabular-nums">{x.kaliHadir}×</td>
                <td className="px-4 py-2 whitespace-nowrap">{fmtTgl(x.terakhir)}</td>
                <td className="px-4 py-2 text-xs text-neutral-500">{x.ibadahTerakhir ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.daftar.length > 15 ? (
        <div className="px-4 py-2 border-t border-neutral-100">
          <button type="button" onClick={() => setAll((v) => !v)} className="text-xs font-semibold text-brand-700 hover:underline">
            {all ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${nf(r.daftar.length)})`}
          </button>
        </div>
      ) : null}
    </div>
  );
}
