'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Loader2,
  Search,
  ScanLine,
  LogIn,
  LogOut,
  Baby,
  CheckCircle2,
  User,
  X,
  Award,
  SkipForward,
  ChevronRight,
  Calendar,
  UserPlus,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';
import { useCabangStore } from '@/lib/cabang-store';
import { useIbadahContextStore } from '@/lib/ibadah-context-store';
import { Header, AuthGuard } from '@/components/header';
import { QrScannerModal } from '@/components/qr-scanner';
import { resolveMediaUrl } from '@/lib/media';

/** Tanggal hari ini menurut jam perangkat (zona cabang tempat meja CKids), bukan UTC. */
const localYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

type Mode = 'checkin' | 'checkout' | 'pickup';

interface IbadahItem {
  id: string;
  nama: string;
  jamMulai: string;
  jamSelesai: string;
  isKidsIbadah: boolean;
  requiresCheckout: boolean;
  cabangId: string;
}
interface JemaatItem {
  id: string;
  namaLengkap: string;
  noHp: string | null;
  kode: string | null;
  fotoUrl: string | null;
  tanggalLahir: string | null;
  isTamu?: boolean;
}

function calcUmur(tanggalLahir: string | null): number | null {
  if (!tanggalLahir) return null;
  const d = new Date(tanggalLahir);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}

interface KidsReserved {
  id: string;
  kode: string;
  status: 'RESERVE' | 'JOIN';
  tanggalIbadah: string;
  ibadah: IbadahItem;
}

interface ActiveReservasi {
  id: string;
  tanggalIbadah: string;
  joinedAt: string | null;
  pickupCode: string | null;
  checkedOutAt: string | null;
  pickedUpAt: string | null;
  /** Poin kehadiran anak sudah diberikan untuk reservasi ini. */
  pointAwarded?: boolean;
  ibadah: {
    id: string;
    nama: string;
    jamMulai: string;
    isKidsIbadah: boolean;
    requiresCheckout: boolean;
  };
}

const MODE_META: Record<Mode, { label: string; color: string; Icon: typeof LogIn }> = {
  checkin: { label: 'Check-in', color: 'bg-green-600 hover:bg-green-700', Icon: LogIn },
  checkout: { label: 'Checkout', color: 'bg-amber-600 hover:bg-amber-700', Icon: LogOut },
  pickup: { label: 'Pickup', color: 'bg-kids-500 hover:bg-kids-600', Icon: Baby },
};

export default function IbadahScannerPage() {
  return (
    <AuthGuard>
      <Header />
      <ScannerContent />
    </AuthGuard>
  );
}

function ScannerContent() {
  const { cabangId } = useCabangStore();
  const [selectedJemaat, setSelectedJemaat] = useState<JemaatItem | null>(null);
  const [pickupModalOpen, setPickupModalOpen] = useState(false);

  if (!cabangId) {
    return (
      <main className="max-w-lg mx-auto p-6 text-center text-neutral-500">
        Pilih cabang dulu di header.
      </main>
    );
  }

  return (
    <main className="max-w-lg mx-auto p-3 sm:p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-neutral-900">
            Scanner Ibadah
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Scan QR jemaat / search nama → pilih ibadah + action.
          </p>
        </div>
        {/* Shortcut: pickup pakai kode 6-digit dari parent (tanpa scan anak) */}
        <button
          onClick={() => setPickupModalOpen(true)}
          className="shrink-0 flex items-center gap-1 px-3 py-2 bg-kids-500 text-white text-xs font-semibold rounded-lg hover:bg-kids-600"
          title="Verify pickup pakai 6-digit code dari parent"
        >
          <Baby className="w-3.5 h-3.5" /> Kode Jemput
        </button>
      </div>

      {!selectedJemaat ? (
        <JemaatSearchStep cabangId={cabangId} onPicked={setSelectedJemaat} />
      ) : (
        <ActionPanel
          cabangId={cabangId}
          jemaat={selectedJemaat}
          onDone={() => setSelectedJemaat(null)}
          onBack={() => setSelectedJemaat(null)}
        />
      )}

      {pickupModalOpen && (
        <PickupCodeModal onClose={() => setPickupModalOpen(false)} />
      )}
    </main>
  );
}

// ============================================================
//  Pickup by Kode Jemput Modal — parent tunjukkan kode 6-digit
// ============================================================
function PickupCodeModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [pickupCode, setPickupCode] = useState('');
  const [kodeReservasi, setKodeReservasi] = useState('');
  const [result, setResult] = useState<any>(null);

  const pickupMut = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post('/admin/reservasi/pickup', {
        pickupCode: pickupCode.trim(),
        kodeReservasi: kodeReservasi.trim() || undefined,
      });
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data.message ?? 'Pickup berhasil');
      setResult({ ok: true, data: data.data });
      qc.invalidateQueries({ queryKey: ['hadir'] });
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error?.message ?? 'Gagal pickup';
      toast.error(msg);
      setResult({ ok: false, msg });
    },
  });

  const valid = /^\d{6}$/.test(pickupCode.trim());

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-md shadow-xl overflow-hidden">
        <div className="p-4 border-b flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold">
            <Baby className="w-5 h-5 text-kids-500" /> Pickup Anak — Kode Jemput
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-neutral-100 rounded">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {!result?.ok && (
            <>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Kode Jemput (6 digit dari parent) *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  value={pickupCode}
                  onChange={(e) =>
                    setPickupCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  onKeyDown={(e) => e.key === 'Enter' && valid && pickupMut.mutate()}
                  autoFocus
                  placeholder="123456"
                  className="w-full px-3 py-4 border-2 border-kids-200 rounded-lg text-center font-mono text-3xl font-bold text-kids-700 tracking-widest"
                  maxLength={6}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Kode Reservasi Anak (opsional, kalau ada duplikat)
                </label>
                <input
                  type="text"
                  value={kodeReservasi}
                  onChange={(e) => setKodeReservasi(e.target.value.toUpperCase())}
                  placeholder="R7K2X9P"
                  className="w-full px-3 py-2 font-mono tracking-widest text-sm border border-neutral-300 rounded-lg outline-none"
                  maxLength={20}
                />
                <p className="text-[10px] text-neutral-400 mt-1">
                  Backend request kode ini kalau 2+ anak punya kode jemput sama.
                </p>
              </div>
            </>
          )}

          {result?.ok && result?.data?.anak && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-green-600 mx-auto" />
              <div className="font-bold text-green-900">Pickup Berhasil</div>
              <div className="text-sm text-green-800">
                <strong>{result.data.anak.namaLengkap}</strong>
              </div>
              <div className="text-xs text-green-700">
                {result.data.ibadahNama}
              </div>
            </div>
          )}

          {result && !result.ok && (
            <div className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
              <strong>Gagal:</strong> {result.msg}
            </div>
          )}
        </div>

        <div className="p-4 border-t bg-neutral-50 flex gap-2">
          {result?.ok ? (
            <button
              onClick={onClose}
              className="flex-1 py-2.5 bg-kids-500 text-white text-sm font-semibold rounded-lg hover:bg-kids-600"
            >
              Tutup
            </button>
          ) : (
            <>
              <button
                onClick={onClose}
                className="flex-1 py-2.5 text-sm text-neutral-700 border border-neutral-300 rounded-lg hover:bg-white"
              >
                Batal
              </button>
              <button
                onClick={() => pickupMut.mutate()}
                disabled={!valid || pickupMut.isPending}
                className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-kids-500 text-white text-sm font-semibold rounded-lg hover:bg-kids-600 disabled:opacity-50"
              >
                {pickupMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                Verify Pickup
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
//  STEP 1: Search / scan / manual — pick jemaat
// ============================================================
function JemaatSearchStep({
  cabangId,
  onPicked,
}: {
  cabangId: string;
  onPicked: (j: JemaatItem) => void;
}) {
  const [searchQ, setSearchQ] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [addGuestOpen, setAddGuestOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQ.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQ]);

  const searchResults = useQuery({
    queryKey: ['jemaat', 'search', cabangId, debouncedSearch],
    enabled: debouncedSearch.length >= 2,
    queryFn: async () => {
      const res = await apiClient.get<{ data: JemaatItem[] }>('/admin/jemaat', {
        params: { cabangId, search: debouncedSearch, limit: 20, jenis: 'semua' },
      });
      return res.data.data;
    },
  });

  const lookupByKodeMut = useMutation({
    mutationFn: async (kode: string) => {
      // Kode QR unik di semua cabang → jangan disaring cabang terpilih
      // (anak cabang lain / tamu anak tetap ditemukan).
      const res = await apiClient.get<{ data: JemaatItem[] }>('/admin/jemaat', {
        params: { search: kode, limit: 5, jenis: 'semua' },
      });
      const match = res.data.data.find(
        (j) => j.kode?.toUpperCase() === kode.toUpperCase(),
      );
      if (!match) throw new Error(`Kode "${kode}" tidak ditemukan`);
      return match;
    },
    onSuccess: (jemaat) => onPicked(jemaat),
    onError: (err: any) =>
      toast.error(err.response?.data?.error?.message ?? err.message ?? 'Kode tidak valid'),
  });

  return (
    <>
      <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-4">
        <div>
          <label className="block text-xs font-medium text-neutral-600 mb-1">
            Cari nama / scan QR profile jemaat
          </label>
          <div className="flex gap-2">
            <div className="flex items-center gap-2 flex-1 border border-neutral-300 rounded-lg px-3 min-w-0">
              <Search className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Nama atau kode jemaat..."
                autoFocus
                className="flex-1 py-2.5 outline-none bg-transparent min-w-0"
              />
              {searchQ && (
                <button
                  type="button"
                  onClick={() => setSearchQ('')}
                  className="text-neutral-400"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="px-3 py-2 bg-neutral-800 text-white text-sm rounded-lg flex items-center gap-1"
              title="Scan QR profile jemaat"
            >
              <ScanLine className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setAddGuestOpen(true)}
            className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-kids-400 text-kids-600 text-sm font-semibold rounded-lg hover:bg-kids-50"
          >
            <UserPlus className="w-4 h-4" /> Tambah Tamu (belum terdaftar)
          </button>
        </div>

        {debouncedSearch.length >= 2 && (
          <div>
            {searchResults.isLoading ? (
              <div className="text-center py-4 text-sm text-neutral-500">
                <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Mencari...
              </div>
            ) : (searchResults.data ?? []).length === 0 ? (
              <div className="text-center py-4 text-sm text-neutral-500">
                Tidak ada jemaat cocok &quot;{debouncedSearch}&quot;
              </div>
            ) : (
              <div className="space-y-1 max-h-80 overflow-y-auto -mx-1 px-1">
                {(searchResults.data ?? []).map((j) => (
                  <button
                    key={j.id}
                    onClick={() => onPicked(j)}
                    className="w-full flex items-center gap-3 p-2.5 border border-neutral-200 rounded-lg hover:border-brand-400 hover:bg-brand-50 text-left"
                  >
                    {j.fotoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={resolveMediaUrl(j.fotoUrl) ?? ''}
                        alt=""
                        className="w-10 h-10 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-500 font-semibold text-sm shrink-0">
                        {j.namaLengkap.charAt(0)}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm text-neutral-900 truncate">
                        {j.namaLengkap}
                        {j.isTamu ? (
                          <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-violet-100 text-violet-700 align-middle">
                            Tamu
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-neutral-500">
                        {j.kode ?? '(no kode)'} · {j.noHp ?? '-'}
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {searchQ.length === 0 && (
          <div className="text-xs text-neutral-500 bg-neutral-50 rounded p-3 text-center">
            Ketik minimal 2 huruf nama untuk cari, atau tap tombol scan untuk buka kamera QR.
          </div>
        )}
      </div>

      {lookupByKodeMut.isPending && (
        <div className="text-center mt-3 text-sm text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Cari jemaat...
        </div>
      )}

      {addGuestOpen && (
        <AddGuestModal
          cabangId={cabangId}
          defaultNama={searchQ.trim()}
          onClose={() => setAddGuestOpen(false)}
          onCreated={(j) => {
            setAddGuestOpen(false);
            onPicked(j);
          }}
        />
      )}

      {scannerOpen && (
        <QrScannerModal
          title="Scan QR Profile Jemaat"
          hint="Arahkan kamera ke QR kode jemaat"
          onClose={() => setScannerOpen(false)}
          onScan={(scanned) => {
            setScannerOpen(false);
            lookupByKodeMut.mutate(scanned);
          }}
        />
      )}
    </>
  );
}

// ============================================================
//  Tambah Tamu — orang yang belum terdaftar. Anak tanpa no HP.
//  Setelah disimpan, langsung lanjut ke pilih ibadah + check-in.
// ============================================================
function AddGuestModal({
  cabangId,
  defaultNama,
  onClose,
  onCreated,
}: {
  cabangId: string;
  defaultNama: string;
  onClose: () => void;
  onCreated: (j: JemaatItem) => void;
}) {
  const [jenis, setJenis] = useState<'ANAK' | 'DEWASA'>('ANAK');
  const [nama, setNama] = useState(/\d/.test(defaultNama) ? '' : defaultNama);
  const [noHp, setNoHp] = useState('');
  const [tanggalLahir, setTanggalLahir] = useState('');

  const mut = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post<{ data: { jemaat: JemaatItem; isMember: boolean }; message: string }>('/admin/tamu', {
          tujuan: 'DATA',
          cabangId,
          jenis,
          nama: nama.trim(),
          noHp: jenis === 'DEWASA' ? noHp.trim() : null,
          tanggalLahir: jenis === 'ANAK' && tanggalLahir ? tanggalLahir : null,
        })
      ).data,
    onSuccess: (r) => {
      toast.success(r.message);
      onCreated({ ...r.data.jemaat, isTamu: !r.data.isMember });
    },
    onError: (err: any) => toast.error(err.response?.data?.error?.message ?? 'Gagal menambah tamu'),
  });

  const can = nama.trim().length >= 2 && (jenis === 'ANAK' || noHp.trim().length >= 8);
  const inputCls = 'mt-1 w-full px-3 py-2.5 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-kids-400';
  const seg = (on: boolean) =>
    `flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg text-sm font-semibold border ${
      on ? 'bg-kids-500 text-white border-kids-500' : 'bg-white text-neutral-700 border-neutral-300'
    }`;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-100">
          <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-kids-600" /> Tambah Tamu
          </h2>
          <button onClick={onClose} className="p-1.5 hover:bg-neutral-100 rounded">
            <X className="w-4 h-4 text-neutral-500" />
          </button>
        </div>
        <div className="p-4 space-y-4">
          <div className="flex gap-2">
            <button type="button" className={seg(jenis === 'ANAK')} onClick={() => setJenis('ANAK')}>
              <Baby className="w-4 h-4" /> Anak
            </button>
            <button type="button" className={seg(jenis === 'DEWASA')} onClick={() => setJenis('DEWASA')}>
              <User className="w-4 h-4" /> Dewasa
            </button>
          </div>
          <label className="block">
            <span className="text-sm font-medium text-neutral-700">Nama</span>
            <input value={nama} onChange={(e) => setNama(e.target.value)} className={inputCls} placeholder="Nama lengkap" autoFocus />
          </label>
          {jenis === 'DEWASA' ? (
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">No HP</span>
              <input value={noHp} onChange={(e) => setNoHp(e.target.value)} className={inputCls} placeholder="08xx" inputMode="tel" />
              <span className="text-[11px] text-neutral-500">Kalau no HP milik jemaat terdaftar, jemaat itu yang dipakai.</span>
            </label>
          ) : (
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">
                Tanggal lahir <span className="font-normal text-neutral-400">(opsional)</span>
              </span>
              <input
                type="date"
                value={tanggalLahir}
                max={localYmd()}
                onChange={(e) => setTanggalLahir(e.target.value)}
                className={inputCls}
              />
              <span className="text-[11px] text-neutral-500">Tanpa no HP. Membantu mengenali anak yang sama di minggu berikutnya.</span>
            </label>
          )}
        </div>
        <div className="flex gap-2 px-4 py-3 border-t border-neutral-100 bg-neutral-50 rounded-b-2xl">
          <button onClick={onClose} className="flex-1 py-2.5 text-sm text-neutral-700 border border-neutral-300 rounded-lg bg-white">
            Batal
          </button>
          <button
            onClick={() => mut.mutate()}
            disabled={!can || mut.isPending}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 text-sm font-semibold text-white bg-kids-500 hover:bg-kids-600 rounded-lg disabled:opacity-50"
          >
            {mut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            Simpan & lanjut check-in
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
//  STEP 2: Jemaat picked — pilih ibadah + action
// ============================================================
function ActionPanel({
  cabangId,
  jemaat,
  onDone,
  onBack,
}: {
  cabangId: string;
  jemaat: JemaatItem;
  onDone: () => void;
  onBack: () => void;
}) {
  const qc = useQueryClient();
  const ctx = useIbadahContextStore();
  const [ibadahId, setIbadahId] = useState<string | null>(ctx.ibadahId);
  // Tanggal tersimpan dari sesi lama (mis. minggu lalu) → pakai hari ini.
  const [tanggal, setTanggal] = useState<string>(() => {
    const today = localYmd();
    return ctx.tanggalIbadah && ctx.tanggalIbadah >= today ? ctx.tanggalIbadah : today;
  });
  const [lastResult, setLastResult] = useState<any>(null);
  const [pointDialog, setPointDialog] = useState<null | {
    reservasiId: string;
    jemaatNama: string;
  }>(null);

  const umur = calcUmur(jemaat.tanggalLahir);

  // Meja CKids hanya melayani ibadah anak di cabang terpilih.
  const ibadahQ = useQuery({
    queryKey: ['ibadah', 'kids', cabangId],
    queryFn: async () => {
      const res = await apiClient.get<{ data: IbadahItem[] }>('/admin/ibadah', {
        params: { cabangId, kids: 1, limit: 100, sortBy: 'nama', sortOrder: 'asc' },
      });
      // Filter ulang di klien (aman walau API lama belum mendukung filter).
      return res.data.data.filter((i) => i.isKidsIbadah && i.cabangId === cabangId);
    },
  });

  // Reservasi ibadah anak milik anak ini di tanggal terpilih → ibadah
  // langsung terpilih, tidak perlu pilih manual.
  const reservedQ = useQuery({
    queryKey: ['reservasi', 'kids-reserved', jemaat.id, tanggal],
    queryFn: async () => {
      const res = await apiClient.get<{ data: KidsReserved[] }>('/admin/reservasi/kids-reserved', {
        params: { jemaatId: jemaat.id, tanggal },
      });
      return res.data.data;
    },
    retry: false,
  });
  const reservedPending = (reservedQ.data ?? []).filter((r) => r.status === 'RESERVE');
  const [manualPick, setManualPick] = useState(false);
  const autoFromReservasi = !manualPick && reservedPending.length > 0;

  useEffect(() => {
    if (manualPick) return;
    const first = reservedPending[0];
    if (first) {
      if (!reservedPending.some((r) => r.ibadah.id === ibadahId)) setIbadahId(first.ibadah.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservedQ.data, manualPick]);

  // Pilihan tersimpan dari scan sebelumnya bisa saja bukan ibadah anak (versi
  // lama) → kosongkan.
  useEffect(() => {
    if (!ibadahQ.data || ibadahId == null) return;
    const known =
      ibadahQ.data.some((i) => i.id === ibadahId) || reservedPending.some((r) => r.ibadah.id === ibadahId);
    if (!known) setIbadahId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ibadahQ.data, reservedQ.data]);

  // Fetch active reservasi hari ini untuk auto-detect ibadah checkout/pickup
  const activeQ = useQuery({
    queryKey: ['reservasi', 'active-today', jemaat.id, localYmd()],
    queryFn: async () => {
      const res = await apiClient.get<{ data: ActiveReservasi[] }>(
        '/admin/reservasi/active-today',
        { params: { jemaatId: jemaat.id, tanggal: localYmd() } },
      );
      return res.data.data;
    },
  });

  const activeReservasi = activeQ.data ?? [];
  const checkoutable = activeReservasi.filter(
    (r) => r.ibadah.requiresCheckout && !r.checkedOutAt,
  );
  const pickupable = activeReservasi.filter(
    (r) => r.ibadah.isKidsIbadah && !r.pickedUpAt,
  );

  const selectedIbadah =
    (ibadahQ.data ?? []).find((i) => i.id === ibadahId) ??
    reservedPending.find((r) => r.ibadah.id === ibadahId)?.ibadah ??
    null;

  const submitMut = useMutation({
    mutationFn: async ({ action, targetIbadahId, targetTanggal }: {
      action: Mode;
      targetIbadahId?: string;
      targetTanggal?: string;
    }) => {
      const finalIbadahId = targetIbadahId ?? ibadahId;
      const finalTanggal = targetTanggal ?? tanggal;
      if (!finalIbadahId) throw new Error('Pilih ibadah dulu');
      const res = await apiClient.post('/admin/reservasi/walk-in', {
        jemaatId: jemaat.id,
        ibadahId: finalIbadahId,
        tanggalIbadah: finalTanggal,
        action,
      });
      const ibNama =
        (ibadahQ.data ?? []).find((i) => i.id === finalIbadahId)?.nama ??
        reservedPending.find((r) => r.ibadah.id === finalIbadahId)?.ibadah.nama ??
        '';
      return { data: res.data.data, meta: res.data.meta, action, ibadahNama: ibNama };
    },
    onSuccess: ({ data, meta, action, ibadahNama }) => {
      const ibId = data?.reservasi?.ibadahId ?? ibadahId;
      const ib =
        (ibadahQ.data ?? []).find((i) => i.id === ibId) ??
        reservedPending.find((r) => r.ibadah.id === ibId)?.ibadah;
      if (ib && action === 'checkin') {
        // Persist context hanya untuk check-in (sebagai default berikutnya)
        ctx.setContext({
          ibadahId: ib.id,
          ibadahNama: ib.nama,
          isKidsIbadah: ib.isKidsIbadah,
          requiresCheckout: ib.requiresCheckout,
          tanggalIbadah: tanggal,
        });
      }
      toast.success(meta?.alreadyDone && action === 'checkin' ? 'Sudah check-in sebelumnya' : `${MODE_META[action].label} berhasil`);
      setLastResult({ ok: true, action, data, ibadahNama, alreadyDone: !!meta?.alreadyDone });
      qc.invalidateQueries({ queryKey: ['kehadiran'] });
      qc.invalidateQueries({ queryKey: ['reservasi', 'active-today'] });
      qc.invalidateQueries({ queryKey: ['reservasi', 'kids-reserved'] });
      if (data?.autoPoint) {
        // Poin kehadiran +2 otomatis saat check-in anak (server, sekali per reservasi).
        toast.success(`+${data.autoPoint.amount} poin untuk ${jemaat.namaLengkap}. Saldo: ${Number(data.autoPoint.newBalance).toLocaleString('id-ID')}`);
        qc.invalidateQueries({ queryKey: ['gift-stall'] });
      }

      // Poin: setelah check-in anak — juga bila anak sudah self check-in lewat
      // app (orang tua / wali) dan poinnya belum diberikan.
      const kids = !!(data?.pickupCode || data?.isKidsIbadah || ib?.isKidsIbadah);
      if (action === 'checkin' && kids && data?.reservasi?.id && !data?.pointAwarded) {
        setPointDialog({
          reservasiId: data.reservasi.id,
          jemaatNama: jemaat.namaLengkap,
        });
      } else {
        setTimeout(onDone, 2000);
      }
    },
    onError: (err: any) => {
      const msg = err.response?.data?.error?.message ?? err.message ?? 'Gagal';
      toast.error(msg);
      setLastResult({ ok: false, msg });
    },
  });

  // Handler untuk action button — kalau checkout/pickup, auto-pick reservasi
  // hari ini kalau ada. Kalau ambigu (multiple), fallback pakai ibadah selector.
  function handleAction(action: Mode) {
    if (action === 'checkout') {
      const single = checkoutable[0];
      if (checkoutable.length === 1 && single) {
        submitMut.mutate({
          action: 'checkout',
          targetIbadahId: single.ibadah.id,
          targetTanggal: single.tanggalIbadah.slice(0, 10),
        });
        return;
      }
      if (checkoutable.length === 0) {
        toast.error('Jemaat belum check-in di ibadah manapun hari ini (yang wajib checkout)');
        return;
      }
      submitMut.mutate({ action: 'checkout' });
      return;
    }
    if (action === 'pickup') {
      const single = pickupable[0];
      if (pickupable.length === 1 && single) {
        submitMut.mutate({
          action: 'pickup',
          targetIbadahId: single.ibadah.id,
          targetTanggal: single.tanggalIbadah.slice(0, 10),
        });
        return;
      }
      if (pickupable.length === 0) {
        toast.error('Anak belum check-in di kids ibadah hari ini');
        return;
      }
      submitMut.mutate({ action: 'pickup' });
      return;
    }
    // checkin: pakai ibadah selector
    submitMut.mutate({ action: 'checkin' });
  }

  return (
    <>
      <div className="space-y-3">
        {/* Jemaat card dengan umur badge */}
        <div className="bg-white border border-neutral-200 rounded-xl p-3 flex items-center gap-3">
          {jemaat.fotoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={resolveMediaUrl(jemaat.fotoUrl) ?? ''}
              alt=""
              className="w-12 h-12 rounded-full object-cover shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-500 font-semibold shrink-0">
              {jemaat.namaLengkap.charAt(0)}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-neutral-900 truncate flex items-center gap-2">
              {jemaat.namaLengkap}
              {umur !== null && (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    umur < 18
                      ? 'bg-kids-100 text-kids-700'
                      : 'bg-neutral-100 text-neutral-700'
                  }`}
                  title={`Tanggal lahir: ${jemaat.tanggalLahir}`}
                >
                  {umur}th
                </span>
              )}
            </div>
            <div className="text-xs text-neutral-500">
              {jemaat.kode ?? '(no kode)'} · {jemaat.noHp ?? '-'}
            </div>
          </div>
          <button
            onClick={onBack}
            className="p-1.5 text-neutral-500 hover:text-neutral-700 hover:bg-neutral-100 rounded shrink-0"
            title="Cari jemaat lain"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Auto-detect info: reservasi aktif hari ini */}
        {activeQ.isLoading ? (
          <div className="text-xs text-neutral-400 text-center py-1">
            <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
            Cek kehadiran hari ini...
          </div>
        ) : activeReservasi.length > 0 ? (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-2.5 text-xs text-blue-900">
            <div className="font-semibold mb-1">
              Sudah check-in hari ini ({activeReservasi.length}):
            </div>
            <div className="space-y-0.5">
              {activeReservasi.map((r) => (
                <div key={r.id} className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span className="flex-1">
                    {r.ibadah.nama} ({r.ibadah.jamMulai})
                  </span>
                  {r.ibadah.isKidsIbadah && !r.pickedUpAt && (
                    <span className="bg-kids-200 text-kids-800 px-1.5 rounded text-[10px]">
                      Belum dijemput
                    </span>
                  )}
                  {r.ibadah.requiresCheckout && !r.checkedOutAt && (
                    <span className="bg-amber-200 text-amber-800 px-1.5 rounded text-[10px]">
                      Belum checkout
                    </span>
                  )}
                  {r.checkedOutAt && (
                    <span className="text-neutral-500 text-[10px]">✓ checkout</span>
                  )}
                  {r.pickedUpAt && (
                    <span className="text-neutral-500 text-[10px]">✓ dijemput</span>
                  )}
                  {r.ibadah.isKidsIbadah &&
                    (r.pointAwarded ? (
                      <span className="text-neutral-500 text-[10px]">✓ poin</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPointDialog({ reservasiId: r.id, jemaatNama: jemaat.namaLengkap })}
                        className="inline-flex items-center gap-0.5 bg-kids-600 text-white px-1.5 py-0.5 rounded text-[10px] font-semibold"
                      >
                        <Award className="w-3 h-3" /> Beri poin
                      </button>
                    ))}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Ibadah selector — untuk check-in (tanggal + ibadah).
            Untuk checkout/pickup, kalau ada active reservasi hari ini,
            otomatis pakai — no need pilih manual. */}
        {autoFromReservasi ? (
          <div className="bg-kids-50 border border-kids-200 rounded-xl p-3 sm:p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-kids-800">Sudah reservasi — ibadah otomatis dipilih</div>
              <button
                type="button"
                onClick={() => setManualPick(true)}
                className="text-[11px] font-semibold text-kids-700 underline shrink-0"
              >
                Pilih ibadah lain
              </button>
            </div>
            {reservedPending.map((r) => {
              const on = r.ibadah.id === ibadahId;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setIbadahId(r.ibadah.id)}
                  className={`w-full flex items-center gap-2 p-2.5 rounded-lg border text-left ${
                    on ? 'border-kids-500 bg-white ring-2 ring-kids-300' : 'border-kids-200 bg-white/60'
                  }`}
                >
                  <CheckCircle2 className={`w-4 h-4 shrink-0 ${on ? 'text-kids-600' : 'text-neutral-300'}`} />
                  <span className="flex-1 min-w-0 text-sm font-semibold text-neutral-900 truncate">
                    {r.ibadah.nama} <span className="font-normal text-neutral-500">({r.ibadah.jamMulai})</span>
                  </span>
                  <span className="font-mono text-[11px] text-neutral-500">{r.kode}</span>
                </button>
              );
            })}
          </div>
        ) : (
        <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-3">
          <div className="text-xs text-neutral-500 mb-1">
            Untuk <strong>Check-in</strong> — pilih ibadah anak + tanggal:
            {manualPick && reservedPending.length > 0 && (
              <button
                type="button"
                onClick={() => setManualPick(false)}
                className="ml-2 text-[11px] font-semibold text-kids-700 underline"
              >
                Pakai reservasi
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-neutral-600 mb-1">
                Tanggal
              </label>
              <div className="flex items-center gap-1.5 border border-neutral-300 rounded-lg px-2">
                <Calendar className="w-4 h-4 text-neutral-400 shrink-0" />
                <input
                  type="date"
                  value={tanggal}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="flex-1 py-2 outline-none bg-transparent"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-neutral-600 mb-1">
                Ibadah
              </label>
              {ibadahQ.isLoading ? (
                <div className="text-sm text-neutral-500 py-2">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-1" /> Memuat...
                </div>
              ) : (
                <select
                  value={ibadahId ?? ''}
                  onChange={(e) => setIbadahId(e.target.value || null)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm"
                >
                  <option value="">— Pilih Ibadah Anak —</option>
                  {(ibadahQ.data ?? []).map((ib) => (
                    <option key={ib.id} value={ib.id}>
                      {ib.nama} ({ib.jamMulai})
                    </option>
                  ))}
                </select>
              )}
              {!ibadahQ.isLoading && (ibadahQ.data ?? []).length === 0 && (
                <p className="text-[11px] text-amber-700 mt-1">Belum ada ibadah anak di cabang ini.</p>
              )}
            </div>
          </div>
        </div>
        )}

        {/* Action buttons dengan auto-detect logic */}
        <div className="grid grid-cols-3 gap-2">
          {(Object.keys(MODE_META) as Mode[]).map((m) => {
            const mm = MODE_META[m];
            const Icon = mm.Icon;
            const disabled =
              submitMut.isPending ||
              (m === 'checkin' && !selectedIbadah) ||
              (m === 'checkout' && checkoutable.length === 0) ||
              (m === 'pickup' && pickupable.length === 0);
            // Info hint under label
            let hint = '';
            if (m === 'checkout') {
              const first = checkoutable[0];
              hint =
                checkoutable.length === 1 && first
                  ? first.ibadah.nama.slice(0, 12)
                  : checkoutable.length > 1
                    ? `${checkoutable.length} pilihan`
                    : 'no active';
            } else if (m === 'pickup') {
              const first = pickupable[0];
              hint =
                pickupable.length === 1 && first
                  ? first.ibadah.nama.slice(0, 12)
                  : pickupable.length > 1
                    ? `${pickupable.length} pilihan`
                    : 'no active';
            } else {
              hint = selectedIbadah?.nama.slice(0, 12) ?? '';
            }
            return (
              <button
                key={m}
                onClick={() => handleAction(m)}
                disabled={disabled}
                className={`flex flex-col items-center gap-0.5 py-3 rounded-lg font-bold text-white transition ${
                  disabled ? 'bg-neutral-300 cursor-not-allowed' : mm.color
                }`}
              >
                {submitMut.isPending && submitMut.variables?.action === m ? (
                  <Loader2 className="w-6 h-6 animate-spin" />
                ) : (
                  <Icon className="w-6 h-6" />
                )}
                <span className="text-sm">{mm.label}</span>
                {hint && (
                  <span className="text-[9px] opacity-80 font-normal truncate max-w-full px-1">
                    {hint}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Last result banner */}
        {lastResult && lastResult.ok && (
          <div className="rounded-lg p-4 border bg-green-50 border-green-200 text-green-900">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-5 h-5 mt-0.5 shrink-0" />
              <div className="flex-1 text-sm">
                <div className="font-semibold">
                  {lastResult.data?.reservasi && lastResult.action === 'checkin' && lastResult.alreadyDone
                    ? 'Sudah check-in sebelumnya'
                    : `${MODE_META[lastResult.action as Mode].label} berhasil`}
                </div>
                <div className="text-xs mt-1 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5" />
                  <strong>{jemaat.namaLengkap}</strong> ·{' '}
                  {lastResult.ibadahNama || selectedIbadah?.nama}
                </div>
                {lastResult.data?.autoPoint && (
                  <div className="text-xs mt-1 flex items-center gap-1.5 font-semibold">
                    <Award className="w-3.5 h-3.5" /> +{lastResult.data.autoPoint.amount} poin otomatis · saldo{' '}
                    {Number(lastResult.data.autoPoint.newBalance).toLocaleString('id-ID')}
                  </div>
                )}
                {lastResult.data?.pickupCode && (
                  <div className="mt-2 bg-white/70 border border-current/20 rounded px-2 py-2 text-center">
                    <div className="text-xs">Kode Jemput:</div>
                    <div className="font-mono tracking-widest text-2xl font-bold">
                      {lastResult.data.pickupCode}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {lastResult && !lastResult.ok && (
          <div className="rounded-lg p-4 border bg-red-50 border-red-200 text-red-900">
            <div className="font-semibold text-sm">Gagal</div>
            <div className="text-sm mt-0.5">{lastResult.msg}</div>
          </div>
        )}
      </div>

      {pointDialog && (
        <PointAwardDialog
          reservasiId={pointDialog.reservasiId}
          jemaatNama={pointDialog.jemaatNama}
          onClose={() => {
            setPointDialog(null);
            // Auto-back setelah point flow selesai
            setTimeout(onDone, 500);
          }}
        />
      )}
    </>
  );
}

// ============================================================
//  Point Award Dialog — muncul post kids check-in sukses
// ============================================================
function PointAwardDialog({
  reservasiId,
  jemaatNama,
  onClose,
}: {
  reservasiId: string;
  jemaatNama: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const awardMut = useMutation({
    mutationFn: async () => {
      const res = await apiClient.post('/admin/reservasi/award-point', {
        reservasiId,
        amount: Number(amount),
        note: note.trim() || undefined,
      });
      return res.data;
    },
    onSuccess: (data) => {
      const newBalance = data?.data?.newBalance ?? 0;
      toast.success(
        `+${amount} pts. Balance: ${newBalance.toLocaleString('id-ID')}`,
      );
      qc.invalidateQueries({ queryKey: ['gift-stall'] });
      qc.invalidateQueries({ queryKey: ['reservasi', 'active-today'] });
      onClose();
    },
    onError: (e: any) =>
      toast.error(e.response?.data?.error?.message ?? 'Gagal award point'),
  });

  const amountNum = Number(amount);
  const valid = amountNum > 0 && amountNum <= 10_000;

  return (
    <div className="fixed inset-0 z-[55] bg-black/60 flex items-end sm:items-center justify-center sm:p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-md shadow-xl overflow-hidden">
        <div className="bg-kids-500 text-white p-4">
          <div className="flex items-center gap-2 font-bold">
            <Award className="w-5 h-5" /> Award Point Anak
          </div>
          <div className="text-sm mt-0.5 opacity-90">{jemaatNama}</div>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">
              Jumlah Point Kehadiran
            </label>
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="10000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && valid && awardMut.mutate()}
              autoFocus
              placeholder="10"
              className="w-full px-3 py-4 border-2 border-kids-200 rounded-lg text-center font-mono text-3xl font-bold text-kids-700"
            />
            <div className="mt-2 flex gap-1.5 justify-center">
              {[5, 10, 20, 50, 100].map((v) => (
                <button
                  key={v}
                  onClick={() => setAmount(String(v))}
                  className={`px-3 py-1 text-xs font-semibold rounded-full border transition ${
                    Number(amount) === v
                      ? 'bg-kids-500 text-white border-kids-500'
                      : 'bg-white text-neutral-600 border-neutral-300 hover:border-kids-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">
              Note (opsional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="mis. hadir tepat waktu, aktif berdoa"
              maxLength={500}
              className="w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none text-sm"
            />
          </div>
        </div>

        <div className="p-4 border-t bg-neutral-50 flex gap-2">
          <button
            onClick={onClose}
            className="flex items-center justify-center gap-1 flex-1 px-4 py-2.5 text-sm text-neutral-700 border border-neutral-300 rounded-lg hover:bg-white"
          >
            <SkipForward className="w-4 h-4" /> Skip
          </button>
          <button
            onClick={() => awardMut.mutate()}
            disabled={!valid || awardMut.isPending}
            className="flex items-center justify-center gap-1.5 flex-1 px-4 py-2.5 bg-kids-500 text-white text-sm font-semibold rounded-lg hover:bg-kids-600 disabled:opacity-50"
          >
            {awardMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            <Award className="w-4 h-4" /> Award {amount || '?'}
          </button>
        </div>
      </div>
    </div>
  );
}
