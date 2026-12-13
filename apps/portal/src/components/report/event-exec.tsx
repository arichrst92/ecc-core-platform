'use client';

/**
 * Laporan Event — informasi eksekutif (2026-11): pembanding periode lalu,
 * keuangan, kehadiran & kuota, tidak datang, pelayan, perjalanan tamu event.
 * Data `exec` dari GET /admin/report/event (opsional — server lama tidak mengirim).
 */
import { HeartHandshake, TrendingDown, TrendingUp, Wallet, Gauge } from 'lucide-react';
import { fmtTgl } from '@/components/report/report-ui';

export interface EventMoney {
  diterima: number;
  donasiTambahan: number;
  menunggu: number;
  pembayar: number;
  menungguOrang: number;
}
export interface EventExec {
  keuangan: EventMoney | null;
  noShow: { jumlah: number; persen: number | null; eventSelesai: number };
  kuota: { event: number; kuota: number; terisi: number; persen: number | null };
  pelayan: { total: number; event: number } | null;
  tamuPerjalanan: { tamu: number; hadirIbadah: number; dihubungi: number; jadiJemaat: number; aktifApp: number; persenJadiJemaat: number | null } | null;
  prev: { from: string; to: string; event: number; terdaftar: number; hadir: number; persenHadir: number | null; tamuHadir: number; diterima: number } | null;
  growth: { event: number | null; terdaftar: number | null; hadir: number | null; tamuHadir: number | null; diterima: number | null } | null;
}

export const rupiah = (v: number | null | undefined) => (v == null ? '—' : `Rp ${Math.round(v).toLocaleString('id-ID')}`);
const nf = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('id-ID'));
const pf = (v: number | null | undefined) => (v == null ? '—' : `${v.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`);

function G({ g }: { g: number | null | undefined }) {
  if (g == null) return <span className="text-[11px] text-neutral-400">— vs periode lalu</span>;
  const up = g >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded-full ${up ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}
    >
      {up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {pf(Math.abs(g))} vs periode lalu
    </span>
  );
}

function Bar({ label, value, pct, color }: { label: string; value: string; pct: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs gap-2">
        <span className="text-neutral-600">{label}</span>
        <span className="font-semibold tabular-nums text-right">{value}</span>
      </div>
      <div className="h-1.5 bg-neutral-100 rounded-full overflow-hidden mt-1">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

/** Kartu pembanding periode lalu (di atas kartu statistik lama). */
export function EventCompare({ x, s }: { x: EventExec; s: { event: number; terdaftar: number; hadir: number; tamuHadir: number } }) {
  if (!x.prev) return null;
  const uang = x.keuangan ? x.keuangan.diterima + x.keuangan.donasiTambahan : null;
  const items = [
    { label: 'Event', v: nf(s.event), prev: nf(x.prev.event), g: x.growth?.event },
    { label: 'Peserta terdaftar', v: nf(s.terdaftar), prev: nf(x.prev.terdaftar), g: x.growth?.terdaftar },
    { label: 'Hadir', v: nf(s.hadir), prev: nf(x.prev.hadir), g: x.growth?.hadir },
    { label: 'Tamu hadir', v: nf(s.tamuHadir), prev: nf(x.prev.tamuHadir), g: x.growth?.tamuHadir },
    { label: 'Pemasukan diterima', v: rupiah(uang), prev: rupiah(x.prev.diterima), g: x.growth?.diterima },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {items.map((k) => (
          <div key={k.label} className="bg-gradient-to-br from-brand-50 to-white border border-brand-100 rounded-xl p-4">
            <div className="text-xs font-semibold text-brand-700 uppercase tracking-wide">{k.label}</div>
            <div className="text-2xl font-bold text-neutral-900 mt-1 tabular-nums">{k.v}</div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <G g={k.g} />
              <span className="text-[11px] text-neutral-400">lalu {k.prev}</span>
            </div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-neutral-500 mt-1">
        Pembanding: periode sebelumnya dengan panjang sama ({fmtTgl(x.prev.from)} – {fmtTgl(x.prev.to)}).
      </p>
    </div>
  );
}

export function EventMoneyCard({ x }: { x: EventExec }) {
  const k = x.keuangan;
  const uang = k ? k.diterima + k.donasiTambahan : 0;
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4">
      <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-2">
        <Wallet className="w-4 h-4 text-sky-600" /> Keuangan
      </h2>
      {k ? (
        <>
          <div className="text-2xl font-bold text-sky-700 tabular-nums mb-3">{rupiah(uang)}</div>
          <div className="space-y-2">
            <Bar label="Pembayaran peserta" value={rupiah(k.diterima)} pct={uang ? (k.diterima / uang) * 100 : 0} color="bg-sky-500" />
            <Bar label="Donasi tambahan" value={rupiah(k.donasiTambahan)} pct={uang ? (k.donasiTambahan / uang) * 100 : 0} color="bg-sky-300" />
            <Bar
              label="Menunggu verifikasi"
              value={`${rupiah(k.menunggu)} · ${nf(k.menungguOrang)}`}
              pct={uang ? (k.menunggu / uang) * 100 : k.menunggu ? 100 : 0}
              color="bg-amber-400"
            />
          </div>
          <p className="text-[11px] text-neutral-400 mt-2">{nf(k.pembayar)} pembayaran terverifikasi.</p>
        </>
      ) : (
        <p className="text-sm text-neutral-400">—</p>
      )}
    </div>
  );
}

export function EventAttendanceCard({ x, persenHadir, batal }: { x: EventExec; persenHadir: number | null; batal?: { NO_SHOW: number; MANDIRI: number; ADMIN: number; FORM_AUTO: number; LAINNYA: number } }) {
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4">
      <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-2">
        <Gauge className="w-4 h-4 text-emerald-600" /> Kehadiran &amp; kuota
      </h2>
      <div className="space-y-2">
        <Bar label="Kehadiran (dibanding kuota; tanpa kuota: pendaftar)" value={pf(persenHadir)} pct={persenHadir ?? 0} color="bg-emerald-500" />
        <Bar label="Tidak datang (event selesai)" value={`${nf(x.noShow.jumlah)} orang · ${pf(x.noShow.persen)}`} pct={x.noShow.persen ?? 0} color="bg-red-400" />
        {x.kuota.kuota ? (
          <Bar label={`Kuota terisi (${nf(x.kuota.event)} event berkuota)`} value={`${nf(x.kuota.terisi)}/${nf(x.kuota.kuota)} · ${pf(x.kuota.persen)}`} pct={x.kuota.persen ?? 0} color="bg-brand-500" />
        ) : null}
      </div>
      {x.pelayan ? (
        <p className="text-xs text-neutral-600 mt-3">
          Pelayan: <b>{nf(x.pelayan.total)}</b> orang di {nf(x.pelayan.event)} event
        </p>
      ) : null}
      {batal ? (
        <p className="text-xs text-neutral-600 mt-3">
          Batal: Auto Ketidakhadiran <b>{nf(batal.NO_SHOW)}</b> · Batal Mandiri <b>{nf(batal.MANDIRI)}</b> · Dibatalkan Admin <b>{nf(batal.ADMIN)}</b>
          {batal.FORM_AUTO + batal.LAINNYA ? ` · lainnya ${nf(batal.FORM_AUTO + batal.LAINNYA)}` : ''}
        </p>
      ) : null}
      <p className="text-[11px] text-neutral-400 mt-2">
        Tidak datang = masih terdaftar tapi tidak hadir + dibatalkan otomatis (hanya event yang mencatat kehadiran &amp; sudah selesai). Total pendaftar
        termasuk walk-in &amp; yang tidak datang; Batal Mandiri &amp; Dibatalkan Admin tidak dihitung. Kuota terisi = total pendaftar ÷ kuota.
      </p>
    </div>
  );
}

export function EventGuestJourneyCard({ x }: { x: EventExec }) {
  const tp = x.tamuPerjalanan;
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4">
      <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-2">
        <HeartHandshake className="w-4 h-4 text-violet-600" /> Perjalanan tamu event
      </h2>
      {tp && tp.tamu ? (
        <>
          <div className="flex items-baseline gap-2 mb-3">
            <span className="text-2xl font-bold text-violet-700 tabular-nums">{pf(tp.persenJadiJemaat)}</span>
            <span className="text-xs text-neutral-500">sudah jadi jemaat</span>
          </div>
          <div className="space-y-2">
            {[
              ['Tamu hadir di event', tp.tamu],
              ['Pernah hadir ibadah', tp.hadirIbadah],
              ['Dihubungi / masuk homecell', tp.dihubungi],
              ['Jadi jemaat', tp.jadiJemaat],
              ['Aktif di Els App', tp.aktifApp],
            ].map(([l, v]) => (
              <Bar key={String(l)} label={String(l)} value={nf(Number(v))} pct={(Number(v) / tp.tamu) * 100} color="bg-violet-500" />
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-neutral-400">Tidak ada tamu hadir.</p>
      )}
    </div>

  );
}

export function EventExecCards({ x, persenHadir, batal }: { x: EventExec; persenHadir: number | null; batal?: { NO_SHOW: number; MANDIRI: number; ADMIN: number; FORM_AUTO: number; LAINNYA: number } }) {
  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <EventMoneyCard x={x} />
      <EventAttendanceCard x={x} persenHadir={persenHadir} batal={batal} />
      <EventGuestJourneyCard x={x} />
    </div>
  );
}
