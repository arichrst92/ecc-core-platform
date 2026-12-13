'use client';

/**
 * Catat walk-in (orang yang datang tanpa daftar) — event.
 * Nama + no HP + kategori: Jemaat (langsung jadi anggota cabang event — Jemaat Tetap / New Comer),
 * New Comer atau Visitor (tamu). Pengundang: cari jemaat atau ketik nama bebas (opsional).
 * Event berbayar: pilih cara bayar (diterima petugas) atau gratis.
 * No HP + nama cocok dengan jemaat terdaftar → jemaat itu yang tercatat hadir; nama beda → tamu baru (nomor = kontak).
 * API: POST /admin/event/:id/walk-in-guest
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, Search, UserPlus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';

type Bayar = 'TUNAI' | 'TRANSFER' | 'QRIS' | 'GRATIS';
type Kategori = 'JEMAAT' | 'NEW_COMER' | 'VISITOR';
type JenisJemaat = 'JEMAAT_TETAP' | 'NEW_COMER';

/** Pengundang: pilih jemaat Els App dari pencarian, atau pakai nama yang diketik. */
function PengundangPicker({
  value,
  onChange,
}: {
  value: { id: string | null; nama: string };
  onChange: (v: { id: string | null; nama: string }) => void;
}) {
  const [q, setQ] = useState(value.nama);
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const res = useQuery({
    queryKey: ['walkin-pengundang', debounced],
    enabled: open && !value.id && debounced.length >= 2,
    queryFn: async () =>
      (
        await apiClient.get<{
          data: {
            id: string;
            namaLengkap: string;
            kode?: string | null;
            cabang?: { nama: string } | null;
          }[];
        }>('/admin/jemaat', { params: { search: debounced, limit: 8 } })
      ).data.data,
  });
  const inputCls =
    'w-full pl-8 pr-8 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 text-sm';
  return (
    <div className="relative mt-1">
      <Search className="w-4 h-4 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          onChange({ id: null, nama: e.target.value });
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className={inputCls}
        placeholder="Cari nama jemaat atau ketik nama pengundang"
        maxLength={120}
      />
      {q ? (
        <button
          type="button"
          onClick={() => {
            setQ('');
            onChange({ id: null, nama: '' });
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-neutral-100"
          aria-label="Hapus pengundang"
        >
          <X className="w-3.5 h-3.5 text-neutral-400" />
        </button>
      ) : null}
      {value.id ? (
        <p className="mt-1 text-[11px] text-emerald-700">
          Jemaat Els App terpilih — tamu ini masuk ke "Tamu Saya" milik pengundang.
        </p>
      ) : q.trim() ? (
        <p className="mt-1 text-[11px] text-neutral-500">
          Tidak memilih dari daftar → nama ini disimpan apa adanya sebagai pengundang.
        </p>
      ) : null}
      {open && !value.id && debounced.length >= 2 ? (
        <div className="absolute z-10 left-0 right-0 mt-1 bg-white border border-neutral-200 rounded-lg shadow-lg max-h-56 overflow-y-auto">
          {res.isLoading ? (
            <p className="px-3 py-2 text-xs text-neutral-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Mencari…
            </p>
          ) : (res.data ?? []).length === 0 ? (
            <p className="px-3 py-2 text-xs text-neutral-500">
              Tidak ada jemaat cocok — nama yang diketik tetap dipakai.
            </p>
          ) : (
            (res.data ?? []).map((j) => (
              <button
                key={j.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQ(j.namaLengkap);
                  setOpen(false);
                  onChange({ id: j.id, nama: j.namaLengkap });
                }}
                className="w-full text-left px-3 py-2 hover:bg-brand-50 border-b border-neutral-100 last:border-0"
              >
                <span className="block text-sm text-neutral-900 truncate">{j.namaLengkap}</span>
                <span className="block text-[11px] text-neutral-500 truncate">
                  {[j.kode, j.cabang?.nama].filter(Boolean).join(' · ') || 'Jemaat'}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export function WalkInGuestModal({
  eventId,
  eventNama,
  cabangNama,
  tipeBayar,
  nominal,
  onClose,
  onSuccess,
}: {
  eventId: string;
  eventNama: string;
  /** Cabang event — jemaat baru dari walk-in dicatat di cabang ini. */
  cabangNama?: string | null;
  tipeBayar: 'GRATIS' | 'NOMINAL_TETAP' | 'NOMINAL_BEBAS';
  nominal: string | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const paid = tipeBayar !== 'GRATIS';
  const [nama, setNama] = useState('');
  const [noHp, setNoHp] = useState('');
  const [kategori, setKategori] = useState<Kategori>('VISITOR');
  const [jenisJemaat, setJenisJemaat] = useState<JenisJemaat>('JEMAAT_TETAP');
  const [pengundang, setPengundang] = useState<{ id: string | null; nama: string }>({
    id: null,
    nama: '',
  });
  const [bayar, setBayar] = useState<Bayar>('TUNAI');
  const [nominalBebas, setNominalBebas] = useState(nominal ? String(Number(nominal)) : '');
  const [quotaFull, setQuotaFull] = useState(false);

  const mut = useMutation({
    mutationFn: async (force: boolean) =>
      (
        await apiClient.post(`/admin/event/${eventId}/walk-in-guest`, {
          nama: nama.trim(),
          noHp: noHp.trim(),
          kategori,
          ...(kategori === 'JEMAAT' ? { jenisJemaat } : {}),
          ...(pengundang.id
            ? { pengundangId: pengundang.id }
            : pengundang.nama.trim()
              ? { pengundangNama: pengundang.nama.trim() }
              : {}),
          ...(paid ? { pembayaran: bayar } : {}),
          ...(tipeBayar === 'NOMINAL_BEBAS' && bayar !== 'GRATIS'
            ? { nominal: Number(nominalBebas) || 0 }
            : {}),
          ...(force ? { force: true } : {}),
        })
      ).data as { message?: string; meta?: { alreadyCheckedIn?: boolean } },
    onSuccess: (r) => {
      toast.success(
        r.meta?.alreadyCheckedIn
          ? 'Sudah tercatat hadir sebelumnya'
          : (r.message ?? 'Tercatat hadir'),
      );
      onSuccess();
      onClose();
    },
    onError: (e: any) => {
      const code = e.response?.data?.error?.code;
      if (code === 'QUOTA_FULL') {
        setQuotaFull(true);
        return;
      }
      toast.error(e.response?.data?.error?.message ?? 'Gagal mencatat tamu');
    },
  });
  const can = nama.trim().length >= 2 && noHp.trim().length >= 8;
  const inputCls =
    'mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 text-sm';

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-md pointer-events-auto flex flex-col max-h-[90vh]">
          <div className="flex flex-wrap items-center justify-between px-4 sm:px-6 py-4 border-b border-neutral-100 gap-2">
            <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-violet-600" /> Walk-in
            </h2>
            <button onClick={onClose} className="p-1 hover:bg-neutral-100 rounded">
              <X className="w-4 h-4 text-neutral-500" />
            </button>
          </div>
          <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
            <p className="text-xs text-neutral-500">
              Untuk orang yang datang ke <strong>{eventNama}</strong> tanpa mendaftar. Langsung
              tercatat hadir. Kalau no HP <strong>dan nama</strong> cocok dengan jemaat terdaftar,
              jemaat itu yang dicatat; nama berbeda (mis. anak yang memakai nomor orang tua) dicatat
              sebagai tamu baru.
            </p>
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">Nama</span>
              <input
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                className={inputCls}
                placeholder="Nama lengkap"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">No HP</span>
              <input
                value={noHp}
                onChange={(e) => setNoHp(e.target.value)}
                className={inputCls}
                placeholder="08xx atau +65…"
                inputMode="tel"
              />
            </label>
            <div>
              <span className="text-sm font-medium text-neutral-700">Kategori</span>
              <div className="mt-1 grid grid-cols-3 gap-2">
                {(
                  [
                    ['JEMAAT', 'Jemaat', 'Dicatat sebagai jemaat', 'bg-brand-500 border-brand-500'],
                    [
                      'NEW_COMER',
                      'New Comer',
                      'Tamu baru, berpotensi berjemaat',
                      'bg-emerald-600 border-emerald-600',
                    ],
                    [
                      'VISITOR',
                      'Visitor',
                      'Tamu berkunjung / sesekali',
                      'bg-sky-600 border-sky-600',
                    ],
                  ] as const
                ).map(([k, l, d, on]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKategori(k)}
                    className={`px-2 py-1.5 rounded-lg text-left border ${kategori === k ? `${on} text-white` : 'bg-white text-neutral-700 border-neutral-300 hover:bg-neutral-50'}`}
                  >
                    <span className="block text-xs font-semibold">{l}</span>
                    <span
                      className={`block text-[10.5px] leading-4 ${kategori === k ? 'text-white/85' : 'text-neutral-500'}`}
                    >
                      {d}
                    </span>
                  </button>
                ))}
              </div>
              {kategori === 'JEMAAT' ? (
                <div className="mt-2 p-3 rounded-lg bg-brand-50 border border-brand-100 space-y-2">
                  <span className="block text-xs font-semibold text-neutral-800">Jenis jemaat</span>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ['JEMAAT_TETAP', 'Jemaat Tetap', 'Sudah rutin beribadah di ECC'],
                        ['NEW_COMER', 'New Comer', 'Jemaat baru, perlu didampingi'],
                      ] as const
                    ).map(([k, l, d]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setJenisJemaat(k)}
                        className={`px-2 py-1.5 rounded-lg text-left border ${jenisJemaat === k ? 'bg-white border-brand-500 ring-2 ring-brand-500/30' : 'bg-white/60 border-neutral-300 hover:bg-white'}`}
                      >
                        <span className="block text-xs font-semibold text-neutral-900">{l}</span>
                        <span className="block text-[10.5px] leading-4 text-neutral-500">{d}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] leading-4 text-neutral-600">
                    Data yang diisi langsung menjadi <strong>jemaat</strong>
                    {cabangNama ? (
                      <>
                        {' '}
                        cabang <strong>{cabangNama}</strong>
                      </>
                    ) : null}
                    , bukan tamu. Kalau no HP dan nama sudah terdaftar, data lama yang dipakai.
                  </p>
                </div>
              ) : null}
            </div>
            <div>
              <span className="text-sm font-medium text-neutral-700">
                Pengundang <span className="font-normal text-neutral-400">(opsional)</span>
              </span>
              <PengundangPicker value={pengundang} onChange={setPengundang} />
            </div>
            {paid ? (
              <div>
                <span className="text-sm font-medium text-neutral-700">Pembayaran</span>
                <div className="mt-1 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['TUNAI', 'TRANSFER', 'QRIS', 'GRATIS'] as Bayar[]).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setBayar(b)}
                      className={`px-2 py-1.5 rounded-lg text-xs font-semibold border ${
                        bayar === b
                          ? 'bg-brand-500 text-white border-brand-500'
                          : 'bg-white text-neutral-700 border-neutral-300'
                      }`}
                    >
                      {b === 'GRATIS'
                        ? 'Gratis'
                        : b === 'TUNAI'
                          ? 'Tunai'
                          : b === 'TRANSFER'
                            ? 'Transfer'
                            : 'QRIS'}
                    </button>
                  ))}
                </div>
                {tipeBayar === 'NOMINAL_BEBAS' && bayar !== 'GRATIS' ? (
                  <input
                    value={nominalBebas}
                    onChange={(e) => setNominalBebas(e.target.value.replace(/\D/g, ''))}
                    className={inputCls}
                    placeholder="Nominal diterima"
                    inputMode="numeric"
                  />
                ) : tipeBayar === 'NOMINAL_TETAP' && bayar !== 'GRATIS' ? (
                  <p className="text-xs text-neutral-500 mt-1">
                    Diterima petugas: Rp {Number(nominal ?? 0).toLocaleString('id-ID')}
                  </p>
                ) : null}
              </div>
            ) : null}
            {quotaFull ? (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Kuota peserta sudah penuh. Tetap masukkan tamu ini?
              </div>
            ) : null}
          </div>
          <div className="flex justify-end gap-2 px-4 sm:px-6 py-4 border-t border-neutral-100 bg-neutral-50 rounded-b-2xl">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-100 rounded-lg"
            >
              Batal
            </button>
            <button
              onClick={() => mut.mutate(quotaFull)}
              disabled={!can || mut.isPending}
              className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg disabled:opacity-50"
            >
              {mut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
              {quotaFull ? 'Tetap masukkan' : 'Catat hadir'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
