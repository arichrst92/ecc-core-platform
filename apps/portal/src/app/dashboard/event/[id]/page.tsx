'use client';

import { ContentFormsTab } from '@/components/universal-form/embed';
import { ExportButtons } from '@/components/report/report-ui';
import { todayYmd } from '@/lib/dates';
import { QrCamera } from '@/components/ui/qr-camera';
import { useMenuAccess } from '@/lib/use-menu-access';
import { NeedsFillBadge } from '@/components/ui/needs-fill-badge';
import { jamZone, type CabangLabel } from '@/lib/tz-label';
import { ReviewPanel } from '@/components/reviews/review-panel';
import { WalkInGuestModal } from '@/components/tamu/walk-in-guest-modal';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { EventAnalisaTab } from '@/components/event/event-analisa-tab';
import { EventDampakTab } from '@/components/event/event-dampak-tab';
import { EventLiveTab } from '@/components/event/event-live-tab';
import { EventRecapTab } from '@/components/event/event-recap-tab';
import {
  ArrowLeft,
  Megaphone,
  Calendar,
  MapPin,
  Loader2,
  Image as ImageIcon,
  Upload,
  Trash2,
  CircleDollarSign,
  Users,
  Plus,
  Check,
  X,
  User as UserIcon,
  QrCode,
  ExternalLink,
  ScanLine,
  AlertTriangle,
  UserPlus,
  Trophy,
  Camera,
  Search, Info, Receipt, HandHeart, ClipboardList, Star, BarChart3, Lock, Sparkles, Sprout, Radio, Footprints,
} from 'lucide-react';
import { EventVisualTab } from '@/components/event/event-visual-tab';
import { EventRulesPanel } from '@/components/event/event-rules-panel';
import { ScanAccessCard } from '@/components/event/scan-access-card';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';
import { JemaatSuggestions } from '@/components/jemaat-suggestions';
import { ConfirmDelete } from '@/components/crud/confirm-delete';
import { EventMinistrySection } from '@/components/event/ministry-section';
import { DonationsSection } from '@/components/event/donations-section';
import { UploadHint } from '@/components/upload/upload-hint';
import { DuplicateEventButton } from '@/components/event/duplicate-event-button';

/** "15 menit sebelum mulai s.d. 30 menit setelah selesai" sesuai jendela event ini. */
function checkinWindowText(e: { checkinBukaMenit?: number | null; checkinTutupMenit?: number | null; checkinTutupAcuan?: string | null }) {
  const buka = e.checkinBukaMenit ?? 15;
  const tutup = e.checkinTutupMenit ?? 30;
  const acuan = e.checkinTutupAcuan === 'START' ? 'mulai' : 'selesai';
  return `${buka ? `${buka} menit sebelum mulai` : 'saat mulai'} s.d. ${tutup ? `${tutup} menit setelah ${acuan}` : `saat ${acuan}`}`;
}

interface EventDetail {
  checkinBukaMenit?: number | null;
  checkinTutupMenit?: number | null;
  checkinTutupAcuan?: string | null;
  id: string;
  judul: string;
  slug: string;
  ringkasan: string | null;
  deskripsi: string;
  heroImageUrl: string | null;
  videoUrl: string | null;
  tanggalMulai: string;
  tanggalSelesai: string | null;
  lokasi: string | null;
  sinode: { id: string; nama: string } | null;
  cabang: { id: string; nama: string; timezone?: string } | null;
  jamMulai?: string | null;
  jamSelesai?: string | null;
  tipeBayar: 'GRATIS' | 'NOMINAL_TETAP' | 'NOMINAL_BEBAS';
  nominal: string | null;
  qrisImageUrl: string | null;
  bankNama: string | null;
  bankNomor: string | null;
  bankAtasNama: string | null;
  quotaPeserta: number | null;
  tags: string[];
  butuhKehadiran: boolean;
  allowSelfCheckin?: boolean;
  isPublished: boolean;
  pesertaCount: number;
}

type ParticipationStatus =
  | 'DAFTAR'
  | 'MENUNGGU_VERIFIKASI'
  | 'BAYAR'
  | 'HADIR'
  | 'BATAL';

interface Peserta {
  id: string;
  status: ParticipationStatus;
  nominalBayar: string | null;
  buktiTransferUrl: string | null;
  /** Event sukarela tanpa Role Access "Lihat Nominal Pemberian Sukarela": nominal & bukti disembunyikan. */
  buktiHidden?: boolean;
  catatan: string | null;
  registeredAt: string;
  paidAt: string | null;
  attendedAt: string | null;
  cancelledAt: string | null;
  approvedAt: string | null;
  jemaat: {
    id: string;
    namaLengkap: string;
    noHp: string | null;
    fotoUrl: string | null;
    isTamu?: boolean;
    /** NEW_COMER | VISITOR | null (null = Visitor, sama dengan laporan event). */
    tamuKategori?: string | null;
    cabang: { id: string; nama: string } | null;
    /** Usia (tahun) dari tanggal lahir; null = tanggal lahir belum diisi. */
    usia?: number | null;
    /** Zona (homecell area) peserta & pastor zonanya (2026-12). */
    zona?: string[];
    zonePastors?: string[];
  };
  approver: { id: string; namaLengkap: string } | null;
  /** Tamu: pengundang (DIUNDANG) atau null untuk walk-in. */
  invitedBy?: { id: string; namaLengkap: string } | null;
  guestSource?: 'DIUNDANG' | 'WALK_IN' | null;
  /** 'PORTAL' = didaftarkan langsung oleh admin di Portal (ditandai walk-in). */
  addedVia?: string | null;
  checkinMethod?: string | null;
  /** NO_SHOW | SELF | ADMIN | FORM_AUTO | FORM_ADMIN | null (data lama). */
  cancelReason?: string | null;
}

type BatalJenis = 'NO_SHOW' | 'MANDIRI' | 'ADMIN' | 'FORM_AUTO' | 'LAINNYA';
/** Rekap pendaftar dari server (lib/event-rekap.ts) — satu rumus dengan export PDF/Excel. */
interface Rekap {
  totalPendaftar: number;
  belumHadir: number;
  hadir: number;
  hadirDaftar: number;
  hadirWalkIn: number;
  batal: Record<BatalJenis, number>;
  batalTotal: number;
  batalTidakDihitung: number;
  kuota: number | null;
  kehadiranDari: number;
  kehadiranDariLabel: 'kuota' | 'pendaftar';
  persenHadir: number | null;
  label: Record<BatalJenis, string>;
  keterangan: Record<BatalJenis, string>;
}
const batalJenisOf = (r: string | null | undefined): BatalJenis =>
  r === 'NO_SHOW' ? 'NO_SHOW' : r === 'SELF' ? 'MANDIRI' : r === 'ADMIN' || r === 'FORM_ADMIN' ? 'ADMIN' : r === 'FORM_AUTO' ? 'FORM_AUTO' : 'LAINNYA';
const BATAL_CHIP: Record<BatalJenis, { label: string; cls: string }> = {
  NO_SHOW: { label: 'Auto Ketidakhadiran', cls: 'bg-orange-100 text-orange-800' },
  MANDIRI: { label: 'Batal Mandiri', cls: 'bg-neutral-100 text-neutral-700' },
  ADMIN: { label: 'Dibatalkan Admin', cls: 'bg-red-100 text-red-700' },
  FORM_AUTO: { label: 'Otomatis (formulir)', cls: 'bg-amber-100 text-amber-800' },
  LAINNYA: { label: 'Batal (data lama)', cls: 'bg-neutral-100 text-neutral-500' },
};

const STATUS_LABEL: Record<ParticipationStatus, string> = {
  DAFTAR: 'Daftar',
  MENUNGGU_VERIFIKASI: 'Menunggu Verifikasi',
  BAYAR: 'Bayar',
  HADIR: 'Hadir',
  BATAL: 'Batal',
};
const STATUS_COLOR: Record<ParticipationStatus, string> = {
  DAFTAR: 'bg-neutral-100 text-neutral-700',
  MENUNGGU_VERIFIKASI: 'bg-amber-100 text-amber-700',
  BAYAR: 'bg-blue-100 text-blue-700',
  HADIR: 'bg-green-100 text-green-700',
  BATAL: 'bg-red-100 text-red-700',
};

function formatNominal(n: string | null): string {
  if (!n) return '-';
  const num = Number(n);
  if (!Number.isFinite(num)) return '-';
  return `Rp ${num.toLocaleString('id-ID')}`;
}

function formatTanggalShort(iso: string): string {
  return new Date(iso).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export default function EventDetailPage() {
  const params = useParams<{ id: string }>();
  const eventId = params.id;
  const qc = useQueryClient();
  const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';

  const [addPesertaOpen, setAddPesertaOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [deletingPeserta, setDeletingPeserta] = useState<Peserta | null>(null);
  const [filterStatus, setFilterStatus] = useState<'all' | ParticipationStatus>('all');
  // Saring jenis batal (hanya saat status = Batal).
  const [batalFilter, setBatalFilter] = useState<'' | BatalJenis>('');
  // Hook HARUS sebelum early return (loading / tidak ditemukan) — React #310.
  const [pesertaSearch, setPesertaSearch] = useState('');
  // Tab bagian detail (Peserta / Pembayaran / Pelayanan / Ulasan) — supaya halaman tidak memanjang.
  type EvTab = 'peserta' | 'pembayaran' | 'pelayanan' | 'formulir' | 'ulasan' | 'visual' | 'analisa' | 'dampak' | 'live' | 'recap';
  const [tab, setTabState] = useState<EvTab>('peserta');
  // Tab disimpan di URL (?tab=) — muat ulang / bagikan tautan tetap di tab yang sama,
  // dan tab aktif digeser ke layar (HP: bar tab bisa digulir ke samping).
  const setTab = (t: EvTab) => {
    setTabState(t);
    const u = new URL(window.location.href);
    if (t === 'peserta') u.searchParams.delete('tab');
    else u.searchParams.set('tab', t);
    window.history.replaceState(null, '', u.toString());
  };
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as EvTab | null;
    if (t && ['pembayaran', 'pelayanan', 'formulir', 'ulasan', 'visual', 'analisa', 'dampak', 'live', 'recap'].includes(t)) setTabState(t);
  }, []);
  useEffect(() => {
    document.querySelector(`[data-evtab="${tab}"]`)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [tab]);
  // Saring tamu (kotak "Tamu" di ringkasan): semua tamu / New Comer / Visitor.
  const [tamuFilter, setTamuFilter] = useState<'none' | 'all' | 'NEW_COMER' | 'VISITOR'>('none');
  // Saring zone pastor: '' = semua, NO_PASTOR = belum ada pastor, selain itu nama pastor (2026-12).
  const [pastorFilter, setPastorFilter] = useState('');
  // Pelayanan & volunteer (cache sama dengan EventMinistrySection) — untuk badge biru di tab.
  const pelayananQ = useQuery({
    queryKey: ['event', eventId, 'pelayanan'],
    queryFn: async () =>
      (
        await apiClient.get<{
          data: {
            id: string;
            pelayanan: { id: string; nama: string };
            petugas: {
              id: string;
              canScanAttendance?: boolean;
              jemaat: { id: string; namaLengkap: string; fotoUrl: string | null };
              pelayananRole?: { nama: string } | null;
            }[];
          }[];
        }>(
          `/admin/event/${eventId}/pelayanan`,
        )
      ).data.data,
    enabled: !!eventId,
  });
  const heroFileRef = useRef<HTMLInputElement>(null);
  const qrisFileRef = useRef<HTMLInputElement>(null);

  const eventQ = useQuery({
    queryKey: ['event', 'detail', eventId],
    queryFn: async () => {
      const res = await apiClient.get<{ data: EventDetail }>(`/admin/event/${eventId}`);
      return res.data.data;
    },
  });

  const pesertaQ = useQuery({
    // Semua status sekaligus → ringkasan jumlah per status; filter status di klien.
    queryKey: ['event', eventId, 'peserta', 'all'],
    queryFn: async () => {
      const res = await apiClient.get<{ data: Peserta[]; meta?: { rekap?: Rekap } }>(`/admin/event/${eventId}/peserta`);
      return { rows: res.data.data, rekap: res.data.meta?.rekap ?? null };
    },
  });

  // ===== Mutations =====

  const heroUploadMut = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('foto', file);
      return apiClient.post(`/admin/event/${eventId}/hero`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      toast.success('Hero image diperbarui');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal upload'),
  });

  const heroDeleteMut = useMutation({
    mutationFn: async () => apiClient.delete(`/admin/event/${eventId}/hero`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      toast.success('Hero dihapus');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal'),
  });

  const qrisUploadMut = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('foto', file);
      return apiClient.post(`/admin/event/${eventId}/qris`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      toast.success('QRIS diperbarui');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal upload'),
  });

  const qrisDeleteMut = useMutation({
    mutationFn: async () => apiClient.delete(`/admin/event/${eventId}/qris`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      toast.success('QRIS dihapus');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal'),
  });

  const updatePesertaMut = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiClient.patch(`/admin/event/${eventId}/peserta/${id}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal update'),
  });

  // Verifikasi: nominal tetap & sukarela punya Role Access sendiri (2026-12).
  const canVerifyTetap = useMenuAccess('event-payment', 'write');
  const canVerifySukarela = useMenuAccess('event-payment-sukarela', 'write');
  const canVerify = eventQ.data?.tipeBayar === 'NOMINAL_BEBAS' ? canVerifySukarela : canVerifyTetap;
  const approveMut = useMutation({
    mutationFn: async (id: string) =>
      apiClient.post(`/admin/event/${eventId}/peserta/${id}/approve`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
      toast.success('Bukti transfer di-approve');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal approve'),
  });

  // Tolak bukti bayar → kembali "Daftar" + notifikasi alasan ke jemaat (unggah ulang).
  const rejectMut = useMutation({
    mutationFn: async ({ id, alasan }: { id: string; alasan: string }) =>
      apiClient.post(`/admin/event/${eventId}/peserta/${id}/reject-payment`, { alasan }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
      toast.success('Bukti ditolak — jemaat diminta unggah ulang');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal menolak bukti'),
  });

  const deletePesertaMut = useMutation({
    mutationFn: async (id: string) =>
      apiClient.delete(`/admin/event/${eventId}/peserta/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
      qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
      toast.success('Peserta dihapus');
      setDeletingPeserta(null);
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal hapus'),
  });

  if (eventQ.isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-neutral-400" />
      </div>
    );
  }
  if (!eventQ.data) {
    return (
      <div className="text-center py-20 text-neutral-500">
        Event tidak ditemukan.
        <Link href="/dashboard/event" className="block mt-2 text-brand-600 hover:underline">
          ← Kembali ke daftar event
        </Link>
      </div>
    );
  }

  const e = eventQ.data;
  const pesertaAll = pesertaQ.data?.rows ?? [];
  const rekap = pesertaQ.data?.rekap ?? null;
  // Ringkasan jumlah per status (dari semua peserta).
  const statusCount = pesertaAll.reduce(
    (acc, p) => ((acc[p.status] = (acc[p.status] ?? 0) + 1), acc),
    {} as Partial<Record<ParticipationStatus, number>>,
  );
  const aktifCount = pesertaAll.length - (statusCount.BATAL ?? 0);
  const tamuAktif = pesertaAll.filter((p) => p.jemaat.isTamu && p.status !== 'BATAL').length;
  const tamuHadir = pesertaAll.filter((p) => p.jemaat.isTamu && p.status === 'HADIR').length;
  // Kategori tamu: NEW_COMER, selain itu (termasuk belum ditentukan) = Visitor — sama dengan laporan event.
  const kategoriTamu = (p: Peserta): 'NEW_COMER' | 'VISITOR' => (p.jemaat.tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR');
  const tamuAktifList = pesertaAll.filter((p) => p.jemaat.isTamu && p.status !== 'BATAL');
  const newComerCount = tamuAktifList.filter((p) => kategoriTamu(p) === 'NEW_COMER').length;
  const visitorCount = tamuAktifList.length - newComerCount;
  const newComerHadir = tamuAktifList.filter((p) => kategoriTamu(p) === 'NEW_COMER' && p.status === 'HADIR').length;
  const visitorHadir = tamuHadir - newComerHadir;
  // Top pengundang jiwa baru (2026-12): jemaat yang paling banyak membawa tamu, per kategori.
  const topPengundang = (kat: 'NEW_COMER' | 'VISITOR') => {
    const m = new Map<string, { id: string; nama: string; total: number; hadir: number }>();
    for (const p of tamuAktifList) {
      if (!p.invitedBy || kategoriTamu(p) !== kat) continue;
      const x = m.get(p.invitedBy.id) ?? { id: p.invitedBy.id, nama: p.invitedBy.namaLengkap, total: 0, hadir: 0 };
      x.total++;
      if (p.status === 'HADIR') x.hadir++;
      m.set(p.invitedBy.id, x);
    }
    return [...m.values()].sort((a, b) => b.total - a.total || b.hadir - a.hadir || a.nama.localeCompare(b.nama, 'id')).slice(0, 5);
  };
  // Walk-in (2026-12): hadir tanpa mendaftar lebih dulu — dicatat usher sebagai walk-in,
  // tamu walk-in, atau datanya dibuat saat check-in (selisih daftar & hadir ≤ 2 menit;
  // sama dengan tab Live & Recap). Urut yang datang lebih dulu.
  const walkInList = pesertaAll
    .filter(
      (p) =>
        p.status === 'HADIR' &&
        (p.checkinMethod === 'WALK_IN' ||
          p.guestSource === 'WALK_IN' ||
          (!!p.attendedAt && Math.abs(Date.parse(p.attendedAt) - Date.parse(p.registeredAt)) <= 2 * 60_000)),
    )
    .sort((a, b) => Date.parse(a.attendedAt ?? a.registeredAt) - Date.parse(b.attendedAt ?? b.registeredAt));
  const topNewComer = topPengundang('NEW_COMER');
  const topVisitor = topPengundang('VISITOR');
  // Pelayanan & volunteer kosong / belum ada petugas scanner → badge biru di tab.
  const pelLinks = pelayananQ.data ?? [];
  const pelVolunteers = pelLinks.reduce((n, l) => n + l.petugas.length, 0);
  const pelScanners = pelLinks.reduce((n, l) => n + l.petugas.filter((v) => v.canScanAttendance).length, 0);
  const pelayananPerluDiisi = pelayananQ.isSuccess && (pelLinks.length === 0 || pelVolunteers === 0 || pelScanners === 0);
  const pelayananHint =
    pelLinks.length === 0
      ? 'Belum ada pelayanan yang bertugas di event ini'
      : pelVolunteers === 0
        ? 'Pelayanan sudah ditautkan tapi belum ada volunteer'
        : 'Belum ada petugas yang berwenang scan check-in';
  const pesertaNeedle = pesertaSearch.trim().toLowerCase();
  const pesertaDigits = pesertaSearch.replace(/\D/g, '');
  // Urutan: Hadir (check-in terbaru paling atas) → Lunas → Menunggu verifikasi → Daftar → Batal.
  const ORDER: Record<ParticipationStatus, number> = { HADIR: 0, BAYAR: 1, MENUNGGU_VERIFIKASI: 2, DAFTAR: 3, BATAL: 4 };
  const ts = (v: string | null) => (v ? Date.parse(v) : 0);
  // Pilihan filter pastor dari data peserta (tidak termasuk yang batal) + jumlahnya.
  const NO_PASTOR = '__none__';
  const pastorCounts = new Map<string, number>();
  let noPastorCount = 0;
  for (const p of pesertaAll) {
    if (p.status === 'BATAL' || p.jemaat.zonePastors === undefined) continue;
    if (p.jemaat.zonePastors.length === 0) noPastorCount += 1;
    for (const n of new Set(p.jemaat.zonePastors)) pastorCounts.set(n, (pastorCounts.get(n) ?? 0) + 1);
  }
  const pastorOptions = [...pastorCounts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'id'));
  const matchPastor = (p: Peserta) =>
    !pastorFilter ||
    (pastorFilter === NO_PASTOR
      ? (p.jemaat.zonePastors ?? []).length === 0
      : (p.jemaat.zonePastors ?? []).includes(pastorFilter));
  const peserta = pesertaAll
    .filter((p) => filterStatus === 'all' || p.status === filterStatus)
    .filter((p) => filterStatus !== 'BATAL' || !batalFilter || batalJenisOf(p.cancelReason) === batalFilter)
    .filter(matchPastor)
    .filter((p) => tamuFilter === 'none' || (!!p.jemaat.isTamu && (tamuFilter === 'all' || kategoriTamu(p) === tamuFilter)))
    .filter(
      (p) =>
        !pesertaNeedle ||
        p.jemaat.namaLengkap.toLowerCase().includes(pesertaNeedle) ||
        (pesertaDigits.length >= 4 && (p.jemaat.noHp ?? '').replace(/\D/g, '').includes(pesertaDigits)),
    )
    .sort(
      (a, b) =>
        ORDER[a.status] - ORDER[b.status] ||
        (a.status === 'HADIR' ? ts(b.attendedAt) - ts(a.attendedAt) : ts(a.registeredAt) - ts(b.registeredAt)),
    );
  const isPaid = e.tipeBayar !== 'GRATIS';
  const audPel = (e as { audiencePelayanan?: { minLevel?: number | null; cabang?: { nama: string } | null; pelayanan: { nama: string } }[] }).audiencePelayanan ?? [];
  const targetLabel =
    (e.cabang ? `Cabang · ${e.cabang.nama}` : e.sinode ? `Sinode · ${e.sinode.nama}` : 'Global') +
    (audPel.length ? ` · Pelayanan ${audPel.map((a) => a.pelayanan.nama + (a.minLevel != null ? ` level ${a.minLevel}+` : '') + (a.cabang ? ` @ ${a.cabang.nama}` : '')).join(', ')}` : '');

  return (
    <div className="w-full">
      <Link
        href="/dashboard/event"
        className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-900 mb-3"
      >
        <ArrowLeft className="w-3 h-3" /> Kembali ke daftar event
      </Link>

      {/* ≥ 1280px: 2 kolom — kartu event (kiri, sticky) | tab (kanan). Lebih kecil → bertumpuk. */}
      <div className="xl:grid xl:grid-cols-[380px_minmax(0,1fr)] xl:gap-5 xl:items-start">
      <aside className="xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto xl:rounded-xl">
      {/* Hero */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden mb-6 xl:mb-0">
        <div className="relative aspect-[16/9] sm:aspect-[3/1] xl:aspect-[16/9] bg-neutral-100">
          {e.heroImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`${apiBase}${e.heroImageUrl}`}
              alt={e.judul}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-neutral-300">
              <ImageIcon className="w-10 h-10" />
              <span className="text-xs mt-1">Belum ada hero</span>
            </div>
          )}
          <div className="absolute top-3 right-3 flex gap-2">
            <input
              ref={heroFileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(ev) => {
                const f = ev.target.files?.[0];
                if (f) heroUploadMut.mutate(f);
                ev.target.value = '';
              }}
            />
            <button
              onClick={() => heroFileRef.current?.click()}
              className="px-2 py-1 text-xs font-medium bg-white/90 hover:bg-white text-neutral-800 rounded inline-flex items-center gap-1"
            >
              <Upload className="w-3 h-3" /> Ganti hero
            </button>
            {e.heroImageUrl && (
              <button
                onClick={() => heroDeleteMut.mutate()}
                className="px-2 py-1 text-xs font-medium bg-white/90 hover:bg-white text-red-600 rounded inline-flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" /> Hapus
              </button>
            )}
          </div>
          {!e.isPublished && (
            <span className="absolute top-3 left-3 text-[10px] font-semibold uppercase px-2 py-0.5 bg-neutral-700 text-white rounded">
              Draft
            </span>
          )}
        </div>

        <div className="px-4 sm:px-6 pt-4">
          <UploadHint
            kind="hero-event"
            context={{
              judul: e.judul,
              deskripsi: e.deskripsi,
              ringkasan: e.ringkasan ?? undefined,
              tags: e.tags,
            }}
          />
        </div>

        <div className="p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-xl sm:text-2xl xl:text-xl font-bold text-neutral-900 flex items-start gap-2 min-w-0 break-words">
              <Megaphone className="w-6 h-6 text-brand-500 shrink-0 mt-0.5" />
              <span className="min-w-0">{e.judul}</span>
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              {/* Laporan event ini: ringkasan + daftar lengkap peserta (PDF / Excel). */}
              <ExportButtons
                endpoint={`/admin/event/${e.id}/export`}
                // Export mengikuti filter tab Peserta (status, tamu, pastor, cari) — 2026-12.
                params={{
                  status: filterStatus !== 'all' ? filterStatus : undefined,
                  tamu: tamuFilter !== 'none' ? tamuFilter : undefined,
                  pastor: pastorFilter || undefined,
                  q: pesertaSearch.trim() || undefined,
                }}
                filename={`event-${e.judul.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'event'}`}
              />
              <DuplicateEventButton eventId={e.id} judul={e.judul} variant="button" />
            </div>
          </div>
          <div className="text-sm text-neutral-500 mt-1 break-words">{targetLabel}</div>
          {e.ringkasan && <p className="mt-3 text-neutral-700 break-words">{e.ringkasan}</p>}

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-1 gap-3 text-sm">
            <InfoBlock icon={Calendar} label="Tanggal">
              {formatTanggalShort(e.tanggalMulai)}
              {e.tanggalSelesai && e.tanggalSelesai !== e.tanggalMulai && (
                <> – {formatTanggalShort(e.tanggalSelesai)}</>
              )}
              <div className="text-xs text-neutral-500 mt-0.5">{jamZone(e.jamMulai, e.jamSelesai, e.cabang?.timezone, e.cabang as CabangLabel)}</div>
            </InfoBlock>
            {e.lokasi && (
              <InfoBlock icon={MapPin} label="Lokasi">
                {e.lokasi}
              </InfoBlock>
            )}
            <InfoBlock icon={Users} label="Total pendaftar">
              {e.pesertaCount}
              {e.quotaPeserta != null ? ` / ${e.quotaPeserta}` : ''}
              {e.quotaPeserta ? (
                <span className="block h-1.5 mt-1.5 rounded-full bg-neutral-100 overflow-hidden">
                  <span
                    className={`block h-full rounded-full ${e.pesertaCount >= e.quotaPeserta ? 'bg-red-500' : 'bg-gradient-to-r from-brand-500 to-brand-700'}`}
                    style={{ width: `${Math.min(100, Math.round((e.pesertaCount / e.quotaPeserta) * 100))}%` }}
                  />
                </span>
              ) : null}
            </InfoBlock>
            <InfoBlock icon={CircleDollarSign} label="Biaya">
              {e.tipeBayar === 'GRATIS' ? 'Gratis' : e.tipeBayar === 'NOMINAL_BEBAS' ? 'Sukarela' : `Rp ${Number(e.nominal ?? 0).toLocaleString('id-ID')}`}
            </InfoBlock>
          </div>

          {e.videoUrl && (
            <div className="mt-3 text-sm">
              <a
                href={e.videoUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-brand-600 hover:underline"
              >
                <ExternalLink className="w-3 h-3" />
                Video teaser
              </a>
            </div>
          )}

          {e.tags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {e.tags.map((t) => (
                <span
                  key={t}
                  className="inline-block px-2 py-0.5 text-[11px] bg-neutral-100 text-neutral-700 rounded"
                >
                  {t}
                </span>
              ))}
            </div>
          )}

          <details className="mt-4">
            <summary className="text-xs uppercase tracking-wider text-neutral-500 font-semibold cursor-pointer hover:text-neutral-700">
              Deskripsi lengkap
            </summary>
            <p className="mt-2 text-sm text-neutral-700 whitespace-pre-line break-words [overflow-wrap:anywhere]">{e.deskripsi}</p>
          </details>
        </div>
      </div>

      </aside>

      <div className="min-w-0">
      {/* Tab bagian — Peserta · Pembayaran · Pelayanan & Volunteer · Ulasan */}
      {(() => {
        const items: { key: typeof tab; label: string; Icon: typeof Users; badge?: number; warn?: boolean; show: boolean; needsFill?: boolean }[] = [
          { key: 'peserta', label: 'Peserta', Icon: Users, badge: e.pesertaCount, show: true },
          { key: 'pembayaran', label: 'Pembayaran', Icon: Receipt, badge: statusCount.MENUNGGU_VERIFIKASI ?? 0, warn: true, show: isPaid },
          { key: 'pelayanan', label: 'Pelayanan & Volunteer', Icon: HandHeart, show: e.butuhKehadiran, needsFill: pelayananPerluDiisi },
          { key: 'formulir', label: 'Formulir', Icon: ClipboardList, show: true },
          { key: 'ulasan', label: 'Ulasan', Icon: Star, show: true },
          { key: 'visual', label: 'Visualisasi Daftar & Absen', Icon: BarChart3, show: true },
          { key: 'analisa', label: 'Analisa', Icon: Sparkles, show: true },
          { key: 'dampak', label: 'Dampak', Icon: Sprout, show: true },
          { key: 'live', label: 'Live', Icon: Radio, show: e.butuhKehadiran },
          { key: 'recap', label: 'Recap', Icon: ImageIcon, show: true },
        ];
        return (
          <div className="sticky top-0 z-20 -mx-3 sm:mx-0 px-3 sm:px-0 bg-neutral-50/95 backdrop-blur border-b border-neutral-200 mb-4 flex gap-1 overflow-x-auto" role="tablist">
            {items
              .filter((x) => x.show)
              .map((x) => (
                <button
                  key={x.key}
                  data-evtab={x.key}
                  role="tab"
                  aria-selected={tab === x.key}
                  onClick={() => setTab(x.key)}
                  className={`inline-flex items-center gap-2 px-3 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px ${
                    tab === x.key ? 'border-brand-500 text-brand-700' : 'border-transparent text-neutral-500 hover:text-neutral-800'
                  }`}
                >
                  {/* Ikon tab dalam kotak: aktif = gradien brand, lainnya netral */}
                  <span
                    className={`w-6 h-6 rounded-md inline-flex items-center justify-center shrink-0 ${
                      tab === x.key ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm' : 'bg-neutral-100 text-neutral-500'
                    }`}
                  >
                    <x.Icon className="w-3.5 h-3.5" />
                  </span>
                  {x.label}
                  {x.needsFill ? <NeedsFillBadge label="Perlu diisi" hint={pelayananHint} /> : null}
                  {x.badge ? (
                    <span
                      className={`text-[11px] font-bold px-1.5 rounded-full ${
                        x.warn ? 'bg-red-500 text-white' : tab === x.key ? 'bg-brand-100 text-brand-700' : 'bg-neutral-200 text-neutral-600'
                      }`}
                    >
                      {x.badge}
                    </span>
                  ) : null}
                </button>
              ))}
          </div>
        );
      })()}

      {tab === 'peserta' ? (
        <>
      {/* Aturan event (buka-tutup) */}
      <EventRulesPanel eventId={eventId} />
      {/* Siapa yang berwenang scan check-in (petugas pelayanan dgn izin scan) */}
      {e.butuhKehadiran ? (
        <ScanAccessCard
          loading={pelayananQ.isPending}
          scanners={pelLinks.flatMap((l) =>
            l.petugas
              .filter((v) => v.canScanAttendance)
              .map((v) => ({ id: v.id, nama: v.jemaat.namaLengkap, fotoUrl: v.jemaat.fotoUrl, pelayanan: l.pelayanan.nama, peran: v.pelayananRole?.nama ?? null })),
          )}
          onManage={() => setTab('pelayanan')}
          kind="event"
        />
      ) : null}
      {/* Top pengundang jiwa baru — New Comer & Visitor */}
      {topNewComer.length || topVisitor.length ? (
        <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden mb-4">
          <div className="flex items-center gap-2 px-4 sm:px-6 py-3 border-b border-neutral-100">
            <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-sm">
              <Trophy className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-semibold text-neutral-900">Top pengundang jiwa baru</h2>
              <p className="text-xs text-neutral-500">Jemaat yang paling banyak mengajak tamu ke event ini (tidak termasuk yang batal).</p>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-neutral-100">
            {(
              [
                ['New Comer', topNewComer, 'from-emerald-500 to-emerald-700', 'bg-emerald-50 text-emerald-700'],
                ['Visitor', topVisitor, 'from-sky-500 to-sky-700', 'bg-sky-50 text-sky-700'],
              ] as const
            ).map(([label, list, grad, chip]) => (
              <div key={label} className="p-3 sm:p-4">
                <div className="flex items-center gap-2 mb-2">
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${chip}`}>{label}</span>
                  <span className="text-xs text-neutral-400">{list.length ? `top ${list.length}` : 'belum ada'}</span>
                </div>
                {list.length ? (
                  <ol className="space-y-1.5">
                    {list.map((x, i) => (
                      <li key={x.id} className="flex items-center gap-2.5">
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-black shrink-0 ${
                            i === 0
                              ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950'
                              : i === 1
                                ? 'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-900'
                                : i === 2
                                  ? 'bg-gradient-to-br from-orange-300 to-orange-600 text-orange-950'
                                  : 'bg-neutral-100 text-neutral-500'
                          }`}
                        >
                          {i + 1}
                        </span>
                        <span className={`w-8 h-8 rounded-full bg-gradient-to-br ${grad} text-white text-[11px] font-bold flex items-center justify-center shrink-0`}>
                          {x.nama
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((w) => w[0]?.toUpperCase() ?? '')
                            .join('')}
                        </span>
                        <Link href={`/dashboard/jemaat/${x.id}`} className="flex-1 min-w-0 text-sm font-medium text-neutral-900 truncate hover:text-brand-600 hover:underline">
                          {x.nama}
                        </Link>
                        <span className="text-right shrink-0">
                          <span className="text-sm font-bold text-neutral-900">{x.total}</span>
                          <span className="text-xs text-neutral-500"> tamu</span>
                          {e.butuhKehadiran ? <span className="block text-[10px] text-neutral-400">{x.hadir} hadir</span> : null}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-neutral-400">Belum ada {label} yang diajak jemaat.</p>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {/* Walk-In: hadir tanpa mendaftar lebih dulu, urut yang datang lebih dulu */}
      {e.butuhKehadiran ? <WalkInSection list={walkInList} apiBase={apiBase} tz={e.cabang?.timezone} eventId={eventId} /> : null}
      {/* Peserta section */}
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 px-3 sm:px-6 py-4 border-b border-neutral-100">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
              <Users className="w-4 h-4" />
              Peserta ({e.pesertaCount})
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              {e.butuhKehadiran
                ? e.allowSelfCheckin
                  ? `Event ini butuh kehadiran — scan QR jemaat, atau peserta self check-in dari aplikasi (${checkinWindowText(e)}).`
                  : 'Event ini butuh kehadiran — gunakan tombol Check-in untuk scan QR jemaat.'
                : 'Jemaat yang berpartisipasi di event ini.'}
            </p>
          </div>
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-start gap-2 w-full sm:w-auto">
            {(
              [
                ...(e.butuhKehadiran
                  ? [
                      {
                        key: 'walkin',
                        onClick: () => setWalkInOpen(true),
                        cls: 'bg-violet-600 hover:bg-violet-700',
                        Icon: UserPlus,
                        label: 'Tamu Walk-in',
                        short: 'Walk-in',
                        desc: 'Untuk tamu / orang baru yang belum punya data jemaat dan datang langsung',
                      },
                      {
                        key: 'checkin',
                        onClick: () => setScannerOpen(true),
                        cls: 'bg-green-600 hover:bg-green-700',
                        Icon: ScanLine,
                        label: 'Check-in',
                        short: 'Check-in',
                        desc: 'Untuk menandai hadir: scan QR atau ketik kode jemaat yang datang',
                      },
                    ]
                  : []),
                {
                  key: 'daftar',
                  onClick: () => setAddPesertaOpen(true),
                  cls: 'bg-brand-500 hover:bg-brand-600',
                  Icon: Plus,
                  label: 'Daftarkan Jemaat',
                  short: 'Daftarkan',
                  desc: 'Untuk jemaat yang sudah punya data, didaftarkan oleh admin',
                },
              ] as const
            ).map((a) => (
              <div key={a.key} className="min-w-0 sm:w-[9.5rem] flex flex-col">
                <button
                  onClick={a.onClick}
                  title={a.desc}
                  className={`flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 ${a.cls} text-white text-xs sm:text-sm font-medium rounded-lg min-h-[2.25rem]`}
                >
                  <a.Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate sm:hidden">{a.short}</span>
                  <span className="hidden sm:inline">{a.label}</span>
                </button>
                {/* Keterangan tombol: di HP disembunyikan (ada di tooltip) supaya tidak bertumpuk */}
                <span className="hidden sm:block text-[10.5px] leading-[14px] text-neutral-500 mt-1 px-0.5">{a.desc}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Rekap pendaftar — total, hadir & rincian batal (satu rumus dengan export) */}
        {rekap ? <RekapPendaftarCard r={rekap} butuhKehadiran={e.butuhKehadiran} /> : null}
        {/* Ringkasan jumlah per status — klik untuk menyaring daftar */}
        <div className="px-3 sm:px-6 py-3 border-b border-neutral-100 grid grid-cols-2 min-[480px]:grid-cols-3 lg:grid-cols-7 xl:grid-cols-4 2xl:grid-cols-7 gap-2">
          {(
            [
              ['all', 'Semua (tidak batal)', aktifCount, 'text-neutral-900', 'bg-neutral-50'],
              ...(e.butuhKehadiran ? [['HADIR', 'Hadir', statusCount.HADIR ?? 0, 'text-green-700', 'bg-green-50']] : []),
              ...(isPaid
                ? [
                    ['BAYAR', 'Lunas (belum hadir)', statusCount.BAYAR ?? 0, 'text-blue-700', 'bg-blue-50'],
                    ['MENUNGGU_VERIFIKASI', 'Menunggu verifikasi', statusCount.MENUNGGU_VERIFIKASI ?? 0, 'text-amber-700', 'bg-amber-50'],
                  ]
                : []),
              ['DAFTAR', isPaid ? 'Belum bayar' : e.butuhKehadiran ? 'Belum hadir' : 'Terdaftar', statusCount.DAFTAR ?? 0, 'text-neutral-700', 'bg-neutral-50'],
              ['BATAL', 'Batal', statusCount.BATAL ?? 0, 'text-red-700', 'bg-red-50'],
            ] as [typeof filterStatus, string, number, string, string][]
          ).map(([key, label, n, fg, bg]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterStatus(filterStatus === key ? 'all' : key)}
              className={`text-left rounded-lg px-3 py-2 ${bg} ${filterStatus === key ? 'ring-2 ring-brand-400' : 'hover:ring-1 hover:ring-neutral-300'}`}
            >
              <div className={`text-lg font-bold leading-6 ${fg}`}>
                {n.toLocaleString('id-ID')}
                {key === 'HADIR' && aktifCount > 0 ? (
                  <span className="ml-1 text-xs font-semibold opacity-70">{Math.round((n / aktifCount) * 100)}%</span>
                ) : null}
              </div>
              <div className="text-[11px] text-neutral-600 leading-4">{label}</div>
            </button>
          ))}
          {/* Tamu (non-anggota) — klik untuk menampilkan tamu saja; New Comer / Visitor menyaring per kategori */}
          <div
            className={`rounded-lg bg-violet-50 overflow-hidden ${tamuFilter !== 'none' ? 'ring-2 ring-violet-400' : 'hover:ring-1 hover:ring-neutral-300'}`}
          >
            <button
              type="button"
              onClick={() => setTamuFilter((v) => (v === 'all' ? 'none' : 'all'))}
              className={`w-full text-left px-3 pt-2 pb-1 ${tamuFilter === 'all' ? 'bg-violet-100/70' : ''}`}
              title="Tamu (non-anggota) yang terdaftar & hadir — klik untuk menyaring"
            >
              <div className="text-lg font-bold leading-6 text-violet-700">
                {tamuAktif.toLocaleString('id-ID')}
                {e.butuhKehadiran ? <span className="ml-1 text-xs font-semibold opacity-70">{tamuHadir} hadir</span> : null}
              </div>
              <div className="text-[11px] text-neutral-600 leading-4">Tamu</div>
            </button>
            <div className="flex gap-1 px-2 pb-2">
              {(
                [
                  ['NEW_COMER', 'New Comers', newComerCount, newComerHadir, 'bg-emerald-100 text-emerald-800', 'ring-emerald-500'],
                  ['VISITOR', 'Visitor', visitorCount, visitorHadir, 'bg-sky-100 text-sky-800', 'ring-sky-500'],
                ] as const
              ).map(([k, label, n, h, cls, ring]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTamuFilter((v) => (v === k ? 'none' : k))}
                  className={`flex-1 min-w-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-4 text-left ${cls} ${tamuFilter === k ? `ring-2 ${ring}` : 'hover:opacity-80'}`}
                  title={`${label}${e.butuhKehadiran ? ` — ${h} hadir` : ''} · klik untuk menyaring`}
                >
                  <span className="block truncate">
                    {label} <span className="font-bold">{n.toLocaleString('id-ID')}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {filterStatus === 'BATAL' && rekap ? (
          <div className="px-3 sm:px-6 py-2 border-b border-neutral-100 flex flex-wrap items-center gap-1.5 text-xs bg-red-50/40">
            <span className="text-neutral-500 mr-1">Jenis batal:</span>
            {(['', 'NO_SHOW', 'MANDIRI', 'ADMIN', 'FORM_AUTO', 'LAINNYA'] as const)
              .filter((k) => k === '' || k === 'NO_SHOW' || k === 'MANDIRI' || k === 'ADMIN' || rekap.batal[k] > 0)
              .map((k) => (
                <button
                  key={k || 'all'}
                  type="button"
                  onClick={() => setBatalFilter(k)}
                  className={`px-2 py-1 rounded-full font-semibold ${
                    batalFilter === k ? 'ring-2 ring-brand-400 ' : ''
                  }${k ? BATAL_CHIP[k].cls : 'bg-white text-neutral-700 border border-neutral-200'}`}
                >
                  {k ? `${BATAL_CHIP[k].label} ${rekap.batal[k]}` : `Semua batal ${rekap.batalTotal}`}
                </button>
              ))}
          </div>
        ) : null}
        <div className="px-3 sm:px-6 py-3 border-b border-neutral-100 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 text-xs">
          <span className="hidden sm:inline text-neutral-500">Filter:</span>
          <select
            value={filterStatus}
            onChange={(ev) => setFilterStatus(ev.target.value as typeof filterStatus)}
            className="min-w-0 px-2 py-1.5 sm:py-1 border border-neutral-300 rounded bg-white"
            aria-label="Filter status"
          >
            <option value="all">Semua status</option>
            <option value="DAFTAR">Daftar</option>
            <option value="MENUNGGU_VERIFIKASI">Menunggu Verifikasi</option>
            <option value="BAYAR">Bayar</option>
            <option value="HADIR">Hadir</option>
            <option value="BATAL">Batal</option>
          </select>
          <select
            value={tamuFilter}
            onChange={(ev) => setTamuFilter(ev.target.value as typeof tamuFilter)}
            className="min-w-0 px-2 py-1.5 sm:py-1 border border-neutral-300 rounded bg-white"
            aria-label="Filter tamu"
          >
            <option value="none">Semua peserta</option>
            <option value="all">Tamu ({tamuAktif})</option>
            <option value="NEW_COMER">New Comers ({newComerCount})</option>
            <option value="VISITOR">Visitor ({visitorCount})</option>
          </select>
          <select
            value={pastorFilter}
            onChange={(ev) => setPastorFilter(ev.target.value)}
            className="col-span-2 sm:col-span-1 min-w-0 px-2 py-1.5 sm:py-1 border border-neutral-300 rounded bg-white sm:max-w-[14rem]"
            aria-label="Filter zone pastor"
            title="Saring peserta berdasarkan zone pastor (jumlah tanpa peserta batal)"
          >
            <option value="">Semua zone pastor</option>
            <option value={NO_PASTOR}>Belum ada pastor ({noPastorCount})</option>
            {pastorOptions.map(([nama, n]) => (
              <option key={nama} value={nama}>
                {nama} ({n})
              </option>
            ))}
          </select>
          <div className="relative col-span-2 sm:ml-auto w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={pesertaSearch}
              onChange={(ev) => setPesertaSearch(ev.target.value)}
              placeholder="Cari nama / no HP peserta"
              className="w-full pl-8 pr-2 py-1.5 sm:py-1 border border-neutral-300 rounded bg-white text-xs outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          {pesertaNeedle || pastorFilter ? <span className="col-span-2 text-neutral-500">{peserta.length} ditemukan</span> : null}
        </div>

        <div className="p-2 sm:p-4">
          {pesertaQ.isLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />
            </div>
          ) : peserta.length === 0 ? (
            <p className="text-sm text-neutral-400 italic text-center py-6">
              Belum ada peserta dengan filter ini.
            </p>
          ) : (
            <>
              {/* HP: kartu ringkas */}
              <div className="md:hidden space-y-1.5">
                {peserta.map((p) => (<PesertaRow
                  layout="card"
                  key={p.id}
                  p={p}
                  apiBase={apiBase}
                  isPaid={isPaid}
                  canVerify={canVerify}
                  onApprove={() => approveMut.mutate(p.id)}
                  onReject={() => {
                    const alasan = window.prompt('Alasan bukti ditolak (dikirim ke jemaat):', 'Bukti transfer tidak terbaca / nominal tidak sesuai');
                    if (alasan && alasan.trim().length >= 3) rejectMut.mutate({ id: p.id, alasan: alasan.trim() });
                  }}
                  onChangeStatus={(status) =>
                    updatePesertaMut.mutate({ id: p.id, body: { status } })
                  }
                  onDelete={() => setDeletingPeserta(p)}
                  eventId={eventId}
                  tz={e.cabang?.timezone}
                />))}
              </div>
              {/* Layar lebar: tabel dengan kolom menyamping (geser ke samping bila sempit) */}
              <div className="hidden md:block overflow-x-auto rounded-lg border border-neutral-100">
                <table className="w-full min-w-[960px] text-sm">
                  <thead className="bg-neutral-50 text-[11px] uppercase tracking-wide text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold min-w-[220px]">Peserta</th>
                      <th className="px-3 py-2 text-left font-semibold min-w-[150px]">Kontak</th>
                      <th className="px-3 py-2 text-left font-semibold min-w-[180px]">Pastor & zona</th>
                      <th className="px-3 py-2 text-left font-semibold">Daftar / hadir</th>
                      {isPaid ? <th className="px-3 py-2 text-left font-semibold">Pembayaran</th> : null}
                      <th className="px-3 py-2 text-left font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {peserta.map((p) => (<PesertaRow
                  layout="row"
                  key={p.id}
                  p={p}
                  apiBase={apiBase}
                  isPaid={isPaid}
                  canVerify={canVerify}
                  onApprove={() => approveMut.mutate(p.id)}
                  onReject={() => {
                    const alasan = window.prompt('Alasan bukti ditolak (dikirim ke jemaat):', 'Bukti transfer tidak terbaca / nominal tidak sesuai');
                    if (alasan && alasan.trim().length >= 3) rejectMut.mutate({ id: p.id, alasan: alasan.trim() });
                  }}
                  onChangeStatus={(status) =>
                    updatePesertaMut.mutate({ id: p.id, body: { status } })
                  }
                  onDelete={() => setDeletingPeserta(p)}
                  eventId={eventId}
                  tz={e.cabang?.timezone}
                />))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

        </>
      ) : null}

      {tab === 'pembayaran' && isPaid ? (
        <>
      {/* Pembayaran section */}
      {isPaid && (
        <div className="bg-white border border-neutral-200 rounded-xl p-4 sm:p-6 mb-6">
          <h2 className="font-semibold text-neutral-900 flex items-center gap-2 mb-3">
            <CircleDollarSign className="w-4 h-4 text-amber-600" />
            Info Pembayaran
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
            <div className="space-y-2 text-sm min-w-0">
              <Row label="Tipe">
                {e.tipeBayar === 'NOMINAL_TETAP'
                  ? 'Nominal Tetap'
                  : 'Sukarela / Bebas'}
              </Row>
              <Row label={e.tipeBayar === 'NOMINAL_BEBAS' ? 'Nominal minimum' : 'Nominal'}>
                {e.tipeBayar === 'NOMINAL_BEBAS' && !e.nominal
                  ? '(bebas)'
                  : formatNominal(e.nominal)}
              </Row>
              {/* Tanpa rekening & QRIS, jemaat tidak tahu ke mana harus membayar. */}
              {(() => {
                const fill = !e.qrisImageUrl;
                const v = (x: string | null) =>
                  x ?? (fill ? <NeedsFillBadge hint="Event berbayar tanpa rekening maupun QRIS — jemaat tidak tahu ke mana membayar. Isi lewat Edit event, atau unggah QRIS." /> : '-');
                return (
                  <>
                    <Row label="Bank">{v(e.bankNama)}</Row>
                    <Row label="No. Rekening">{v(e.bankNomor)}</Row>
                    <Row label="Atas Nama">{v(e.bankAtasNama)}</Row>
                  </>
                );
              })()}
            </div>

            <div>
              <div className="text-xs uppercase tracking-wider text-neutral-500 font-semibold mb-2 flex items-center gap-1">
                <QrCode className="w-3 h-3" /> QRIS
              </div>
              {e.qrisImageUrl ? (
                <div className="relative inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${apiBase}${e.qrisImageUrl}`}
                    alt="QRIS"
                    className="w-48 h-48 object-contain border border-neutral-200 rounded"
                  />
                  <button
                    onClick={() => qrisDeleteMut.mutate()}
                    className="absolute top-1 right-1 p-1 bg-white/90 hover:bg-white rounded text-red-600"
                    title="Hapus QRIS"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="w-48 h-48 border border-dashed border-neutral-300 rounded flex items-center justify-center text-xs text-neutral-400">
                  Belum ada QRIS
                </div>
              )}
              <input
                ref={qrisFileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(ev) => {
                  const f = ev.target.files?.[0];
                  if (f) qrisUploadMut.mutate(f);
                  ev.target.value = '';
                }}
              />
              <button
                onClick={() => qrisFileRef.current?.click()}
                className="mt-2 px-3 py-1.5 text-xs font-medium border border-neutral-300 hover:bg-neutral-50 rounded inline-flex items-center gap-1"
              >
                <Upload className="w-3 h-3" /> {e.qrisImageUrl ? 'Ganti QRIS' : 'Upload QRIS'}
              </button>
              <UploadHint kind="qris" />
            </div>
          </div>
        </div>
      )}

      {/* Donations / Payment History — untuk semua event paid */}
      {isPaid && (
        <DonationsSection
          eventId={eventId}
          eventTipeBayar={e.tipeBayar}
          eventNominal={e.nominal}
        />
      )}

        </>
      ) : null}

      {tab === 'pelayanan' ? (
        <div className="[&>section:first-child]:mt-0">
      {/* Ministry & Volunteer (hanya untuk event yang butuh kehadiran) */}
      {e.butuhKehadiran && <EventMinistrySection eventId={eventId} />}

        </div>
      ) : null}

      {tab === 'formulir' ? <ContentFormsTab sourceType="EVENT" sourceId={eventId} /> : null}

      {tab === 'visual' ? <EventVisualTab eventId={eventId} /> : null}
      {tab === 'analisa' ? <EventAnalisaTab eventId={eventId} /> : null}
      {tab === 'dampak' ? <EventDampakTab eventId={eventId} /> : null}
      {tab === 'live' ? <EventLiveTab eventId={eventId} /> : null}
      {tab === 'recap' ? <EventRecapTab eventId={eventId} /> : null}

      {tab === 'ulasan' ? (
        <div className="[&>section:first-child]:mt-0">
      {/* Ulasan jemaat (rating dari tiket) */}
      <ReviewPanel kind="event" id={eventId} />

        </div>
      ) : null}

      </div>
      </div>

      {addPesertaOpen && (
        <AddPesertaModal
          eventId={eventId}
          tipeBayar={e.tipeBayar}
          nominalDefault={e.nominal}
          // Ditambahkan admin → langsung hadir bila event mencatat kehadiran & sudah hari-H.
          hadirNow={e.butuhKehadiran && e.tanggalMulai.slice(0, 10) <= todayYmd()}
          onClose={() => setAddPesertaOpen(false)}
          onSuccess={() => {
            qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
            qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
            setAddPesertaOpen(false);
          }}
        />
      )}

      {walkInOpen && (
        <WalkInGuestModal
          eventId={eventId}
          eventNama={e.judul}
          tipeBayar={e.tipeBayar}
          nominal={e.nominal}
          onClose={() => setWalkInOpen(false)}
          onSuccess={() => {
            qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
            qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
          }}
        />
      )}

      {scannerOpen && (
        <CheckinModal
          eventId={eventId}
          eventNama={e.judul}
          isPaid={isPaid}
          onClose={() => setScannerOpen(false)}
          onSuccess={() => {
            qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
            qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
          }}
        />
      )}

      <ConfirmDelete
        open={!!deletingPeserta}
        loading={deletePesertaMut.isPending}
        title="Hapus peserta?"
        itemName={deletingPeserta?.jemaat.namaLengkap}
        onClose={() => setDeletingPeserta(null)}
        onConfirm={() => deletingPeserta && deletePesertaMut.mutate(deletingPeserta.id)}
      />
    </div>
  );
}

// ============== Sub-components ==============

function InfoBlock({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Calendar;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5 min-w-0">
      <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white inline-flex items-center justify-center shrink-0 shadow-sm">
        <Icon className="w-4 h-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[10px] uppercase text-neutral-400 font-semibold">{label}</div>
        <div className="text-neutral-800 font-medium mt-0.5 min-w-0 break-words">{children}</div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-3 border-b border-neutral-100 pb-1.5">
      <span className="text-neutral-500 shrink-0">{label}</span>
      <span className="text-neutral-900 font-medium text-right min-w-0 break-words">{children}</span>
    </div>
  );
}

function PesertaRow({
  p,
  apiBase,
  isPaid,
  canVerify,
  eventId,
  onApprove,
  onReject,
  onChangeStatus,
  onDelete,
  tz,
  layout = 'card',
}: {
  p: Peserta;
  apiBase: string;
  /** Zona waktu cabang event — jam check-in ditulis di zona ini. */
  tz?: string;
  isPaid: boolean;
  /** Role Access "Verifikasi Pembayaran Event" (tulis). */
  canVerify: boolean;
  eventId: string;
  onApprove: () => void;
  onReject: () => void;
  onChangeStatus: (status: ParticipationStatus) => void;
  onDelete: () => void;
  /** 'row' = baris tabel (layar lebar, kolom menyamping); 'card' = kartu ringkas (HP). */
  layout?: 'card' | 'row';
}) {
  const buktiRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();

  const buktiUploadMut = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('foto', file);
      return apiClient.post(
        `/admin/event/${eventId}/peserta/${p.id}/bukti`,
        form,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
      toast.success('Bukti transfer di-upload');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal upload'),
  });

  // Baris ringkas (2026-12): nama + status di baris pertama, label di baris kedua,
  // keterangan dalam satu paragraf bertitik (membungkus rapi, tidak bertumpuk),
  // tombol aksi di kanan (layar lebar) / di bawah rata kanan (HP).
  const meta: React.ReactNode[] = [];
  if (p.jemaat.cabang) meta.push(p.jemaat.cabang.nama);
  if (p.jemaat.usia != null) meta.push(`${p.jemaat.usia} th`);
  else if (p.jemaat.usia === null)
    meta.push(
      <span className="text-neutral-400" title="Tanggal lahir belum diisi">
        usia -
      </span>,
    );
  if (p.jemaat.noHp) meta.push(p.jemaat.noHp);
  if (p.status === 'HADIR' && p.attendedAt)
    meta.push(
      <span className="font-semibold text-green-700">
        Check-in{' '}
        {new Date(p.attendedAt).toLocaleString('id-ID', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          ...(tz ? { timeZone: tz } : {}),
        })}
      </span>,
    );
  meta.push(`Daftar ${formatTanggalShort(p.registeredAt)}`);
  if (isPaid && p.nominalBayar) meta.push(formatNominal(p.nominalBayar));
  if (isPaid && p.buktiHidden)
    meta.push(
      <span className="inline-flex items-center gap-1 text-neutral-400" title="Butuh Role Access “Lihat Nominal Pemberian Sukarela”">
        <Lock className="w-3 h-3" /> Nominal tersembunyi
      </span>,
    );
  const isWalkInBadge = !p.jemaat.isTamu && (p.addedVia === 'PORTAL' || p.checkinMethod === 'WALK_IN');
  const chip = 'text-[10px] leading-4 px-1.5 py-px rounded-full font-semibold';
  const btn = 'h-7 px-2 text-xs rounded-md inline-flex items-center gap-1 shrink-0';
  const actions = (
    <>
        {isPaid && (
        <>
          <input
            ref={buktiRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(ev) => {
              const f = ev.target.files?.[0];
              if (f) buktiUploadMut.mutate(f);
              ev.target.value = '';
            }}
          />
          <button onClick={() => buktiRef.current?.click()} className={`${btn} font-medium text-neutral-600 hover:bg-neutral-100`} title="Upload bukti transfer (mewakili jemaat)">
            <Upload className="w-3 h-3" /> Bukti
          </button>
        </>
      )}
      {isPaid && canVerify && p.status === 'MENUNGGU_VERIFIKASI' && (
        <>
          <button onClick={onApprove} className={`${btn} font-semibold text-white bg-green-600 hover:bg-green-700`}>
            <Check className="w-3 h-3" /> Approve
          </button>
          <button onClick={onReject} className={`${btn} font-medium text-amber-700 hover:bg-amber-50`} title="Tolak bukti — jemaat diminta unggah ulang">
            Tolak
          </button>
        </>
      )}
      {p.status !== 'HADIR' && p.status !== 'BATAL' && (
        <button onClick={() => onChangeStatus('HADIR')} className={`${btn} font-medium text-green-700 hover:bg-green-50`}>
          Hadir
        </button>
      )}
      {p.status !== 'BATAL' && (
        <button onClick={() => onChangeStatus('BATAL')} className={`${btn} font-medium text-red-600 hover:bg-red-50`}>
          Batal
        </button>
      )}
      <button onClick={onDelete} className={`${btn} text-neutral-500 hover:bg-red-50 hover:text-red-600`} title="Hapus permanent" aria-label="Hapus permanent">
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </>
  );
  const avatar = p.jemaat.fotoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`${apiBase}${p.jemaat.fotoUrl}`} alt={p.jemaat.namaLengkap} className="w-8 h-8 rounded-full object-cover shrink-0" />
  ) : (
    <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center shrink-0">
      <UserIcon className="w-4 h-4" />
    </div>
  );
  const chips =
    isWalkInBadge || p.jemaat.isTamu || p.status === 'BATAL' ? (
      <div className="mt-0.5 flex flex-wrap items-center gap-1">
        {p.status === 'BATAL' ? (
          <span className={`${chip} ${BATAL_CHIP[batalJenisOf(p.cancelReason)].cls}`}>{BATAL_CHIP[batalJenisOf(p.cancelReason)].label}</span>
        ) : null}
        {isWalkInBadge ? (
          <span
            className={`${chip} bg-amber-100 text-amber-800`}
            title={p.addedVia === 'PORTAL' ? 'Didaftarkan langsung oleh admin di Portal' : 'Dicatat petugas di lokasi tanpa pendaftaran'}
          >
            Walk-in
          </span>
        ) : null}
        {p.jemaat.isTamu ? (
          <>
            <TamuKategoriSelect eventId={eventId} p={p} />
            <span className={`${chip} bg-violet-100 text-violet-700 max-w-full truncate`}>
              {p.guestSource === 'WALK_IN' ? 'Tamu · walk-in' : p.invitedBy ? `Tamu · dibawa ${p.invitedBy.namaLengkap}` : 'Tamu'}
            </span>
          </>
        ) : null}
      </div>
    ) : null;
  const fmtJam = (iso: string) =>
    new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) });

  // Baris tabel: kolom menyamping (Peserta · Kontak · Pastor & zona · Daftar/Hadir · Pembayaran · Status · Aksi).
  if (layout === 'row') {
    const td = 'px-3 py-2 align-top';
    const sub = 'text-[11px] leading-4 text-neutral-500';
    return (
      <tr className="hover:bg-neutral-50">
        <td className={td}>
          <div className="flex items-start gap-2.5 min-w-0">
            {avatar}
            <div className="min-w-0">
              <Link
                href={`/dashboard/jemaat/${p.jemaat.id}`}
                className="block font-medium text-neutral-900 hover:text-brand-600 hover:underline text-sm leading-5 break-words"
              >
                {p.jemaat.namaLengkap}
              </Link>
              {chips}
              {p.catatan ? (
                <p className={`${sub} italic mt-0.5 line-clamp-2`} title={p.catatan}>
                  {p.catatan}
                </p>
              ) : null}
            </div>
          </div>
        </td>
        <td className={td}>
          <div className="text-xs text-neutral-800 whitespace-nowrap">{p.jemaat.noHp ?? <span className="text-neutral-400">—</span>}</div>
          <div className={sub}>
            {[p.jemaat.cabang?.nama, p.jemaat.usia != null ? `${p.jemaat.usia} th` : null].filter(Boolean).join(' · ') || '—'}
            {p.jemaat.usia === null ? <span className="text-neutral-400" title="Tanggal lahir belum diisi"> · usia -</span> : null}
          </div>
        </td>
        <td className={td}>
          {p.jemaat.zonePastors === undefined ? (
            <span className={sub}>—</span>
          ) : p.jemaat.zonePastors.length > 0 ? (
            <>
              <div className="text-xs text-neutral-800 font-medium">{p.jemaat.zonePastors.join(', ')}</div>
              {p.jemaat.zona && p.jemaat.zona.length > 0 ? <div className={sub}>{p.jemaat.zona.join(', ')}</div> : null}
            </>
          ) : (
            <span
              className={`${chip} bg-red-50 text-red-700 border border-red-200 inline-block`}
              title={p.jemaat.zona && p.jemaat.zona.length > 0 ? `Zona ${p.jemaat.zona.join(', ')} belum punya pastor` : 'Belum masuk homecell / zona mana pun'}
            >
              Belum ada pastor
            </span>
          )}
        </td>
        <td className={`${td} whitespace-nowrap`}>
          <div className="text-xs text-neutral-700">{formatTanggalShort(p.registeredAt)}</div>
          {p.status === 'HADIR' && p.attendedAt ? <div className="text-[11px] leading-4 font-semibold text-green-700">Hadir {fmtJam(p.attendedAt)}</div> : null}
        </td>
        {isPaid ? (
          <td className={`${td} whitespace-nowrap`}>
            {p.buktiHidden ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-neutral-400" title="Butuh Role Access “Lihat Nominal Pemberian Sukarela”">
                <Lock className="w-3 h-3" /> Tersembunyi
              </span>
            ) : (
              <>
                <div className="text-xs text-neutral-800">{p.nominalBayar ? formatNominal(p.nominalBayar) : '—'}</div>
                {p.buktiTransferUrl ? (
                  <a href={`${apiBase}${p.buktiTransferUrl}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-brand-600 hover:underline">
                    <ExternalLink className="w-3 h-3" /> Bukti
                  </a>
                ) : null}
              </>
            )}
          </td>
        ) : null}
        <td className={td}>
          <span className={`${chip} uppercase whitespace-nowrap ${STATUS_COLOR[p.status]}`}>{STATUS_LABEL[p.status]}</span>
        </td>
        <td className={`${td} text-right`}>
          <div className="flex items-center justify-end gap-1">{actions}</div>
        </td>
      </tr>
    );
  }

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 px-3 py-2.5 border border-neutral-100 rounded-lg hover:bg-neutral-50">
      {p.jemaat.fotoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`${apiBase}${p.jemaat.fotoUrl}`} alt={p.jemaat.namaLengkap} className="w-8 h-8 rounded-full object-cover shrink-0 mt-0.5" />
      ) : (
        <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center shrink-0 mt-0.5">
          <UserIcon className="w-4 h-4" />
        </div>
      )}
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Link
            href={`/dashboard/jemaat/${p.jemaat.id}`}
            className="font-medium text-neutral-900 hover:text-brand-600 hover:underline text-sm truncate min-w-0"
            title={p.jemaat.namaLengkap}
          >
            {p.jemaat.namaLengkap}
          </Link>
          <span className={`${chip} uppercase shrink-0 ${STATUS_COLOR[p.status]}`}>{STATUS_LABEL[p.status]}</span>
        </div>
        {isWalkInBadge || p.jemaat.isTamu || p.status === 'BATAL' ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {p.status === 'BATAL' ? (
              <span className={`${chip} ${BATAL_CHIP[batalJenisOf(p.cancelReason)].cls}`}>{BATAL_CHIP[batalJenisOf(p.cancelReason)].label}</span>
            ) : null}
            {isWalkInBadge ? (
              <span
                className={`${chip} bg-amber-100 text-amber-800`}
                title={p.addedVia === 'PORTAL' ? 'Didaftarkan langsung oleh admin di Portal' : 'Dicatat petugas di lokasi tanpa pendaftaran'}
              >
                Walk-in
              </span>
            ) : null}
            {p.jemaat.isTamu ? (
              <>
                <TamuKategoriSelect eventId={eventId} p={p} />
                <span className={`${chip} bg-violet-100 text-violet-700 max-w-full truncate`}>
                  {p.guestSource === 'WALK_IN' ? 'Tamu · walk-in' : p.invitedBy ? `Tamu · dibawa ${p.invitedBy.namaLengkap}` : 'Tamu'}
                </span>
              </>
            ) : null}
          </div>
        ) : null}
        <p className="mt-1 text-[11px] leading-4 text-neutral-500 break-words">
          {meta.map((m, i) => (
            <span key={i}>
              {i > 0 ? <span className="text-neutral-300"> · </span> : null}
              {m}
            </span>
          ))}
        </p>
        {p.jemaat.zonePastors !== undefined ? (
          <p className="mt-0.5 text-[11px] leading-4 break-words">
            {p.jemaat.zonePastors.length > 0 ? (
              <>
                <span className="text-neutral-500">Pastor </span>
                <span className="text-neutral-800 font-medium">{p.jemaat.zonePastors.join(', ')}</span>
                {p.jemaat.zona && p.jemaat.zona.length > 0 ? <span className="text-neutral-500"> · {p.jemaat.zona.join(', ')}</span> : null}
              </>
            ) : (
              <span
                className={`${chip} bg-red-50 text-red-700 border border-red-200`}
                title={p.jemaat.zona && p.jemaat.zona.length > 0 ? `Zona ${p.jemaat.zona.join(', ')} belum punya pastor` : 'Belum masuk homecell / zona mana pun'}
              >
                Belum ada pastor{p.jemaat.zona && p.jemaat.zona.length > 0 ? ` · ${p.jemaat.zona.join(', ')}` : ''}
              </span>
            )}
          </p>
        ) : null}
        {p.catatan ? <p className="mt-0.5 text-[11px] leading-4 text-neutral-600 italic break-words">{p.catatan}</p> : null}
        {p.buktiTransferUrl || p.buktiHidden ? (
          <div className="mt-0.5 text-[11px] leading-4">
            {p.buktiTransferUrl ? (
              <a href={`${apiBase}${p.buktiTransferUrl}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-600 hover:underline">
                <ExternalLink className="w-3 h-3" /> Lihat bukti transfer
              </a>
            ) : (
              <span className="inline-flex items-center gap-1 text-neutral-400" title="Butuh Role Access “Lihat Nominal Pemberian Sukarela”">
                <Lock className="w-3 h-3" /> Bukti transfer tersembunyi
              </span>
            )}
          </div>
        ) : null}
      </div>

      <div className="col-span-2 sm:col-span-1 sm:col-start-3 sm:row-start-1 flex flex-wrap items-center justify-end gap-1 sm:self-start">
        {actions}
      </div>
    </div>
  );
}

// ============== Kategori tamu (Visitor / New Comer) ==============

/** Pilihan kategori tamu langsung di daftar (PATCH …/peserta/:id/tamu-kategori). */
function TamuKategoriSelect({ eventId, p }: { eventId: string; p: Peserta }) {
  const qc = useQueryClient();
  const v = p.jemaat.tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR';
  const mut = useMutation({
    mutationFn: async (kategori: 'VISITOR' | 'NEW_COMER') =>
      apiClient.patch(`/admin/event/${eventId}/peserta/${p.id}/tamu-kategori`, { kategori }),
    onSuccess: (_r, k) => {
      qc.invalidateQueries({ queryKey: ['event', eventId, 'peserta'] });
      toast.success(`${p.jemaat.namaLengkap}: ${k === 'NEW_COMER' ? 'New Comer' : 'Visitor'}`);
    },
    onError: (err: any) => toast.error(err.response?.data?.error?.message ?? 'Gagal mengubah kategori'),
  });
  return (
    <select
      value={v}
      disabled={mut.isPending}
      onChange={(ev) => mut.mutate(ev.target.value as 'VISITOR' | 'NEW_COMER')}
      onClick={(ev) => ev.stopPropagation()}
      title="Ubah kategori tamu"
      aria-label={`Kategori tamu ${p.jemaat.namaLengkap}`}
      className={`shrink-0 text-[10px] leading-4 font-semibold rounded-full pl-1.5 pr-5 py-px border-0 cursor-pointer appearance-none bg-no-repeat bg-[length:10px] bg-[right_4px_center] disabled:opacity-60 ${
        v === 'NEW_COMER' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'
      }`}
      style={{
        backgroundImage:
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='%23525252'%3E%3Cpath d='M5.5 7.5 10 12l4.5-4.5'/%3E%3C/svg%3E\")",
      }}
    >
      <option value="VISITOR">Visitor</option>
      <option value="NEW_COMER">New Comer</option>
    </select>
  );
}

// ============== Rekap pendaftar ==============

/**
 * Ringkasan untuk orang awam: total pendaftar, hadir & rincian batal, dengan
 * cara hitungnya. Angka sama dengan app ("N/kuota") & export PDF/Excel.
 */
function RekapPendaftarCard({ r, butuhKehadiran }: { r: Rekap; butuhKehadiran: boolean }) {
  const f = (n: number) => n.toLocaleString('id-ID');
  const pct = (n: number, d: number) => (d > 0 ? Math.min(100, Math.round((n / d) * 100)) : 0);
  const pembanding = r.kuota ?? r.totalPendaftar;
  const batalRows = (['NO_SHOW', 'MANDIRI', 'ADMIN', 'FORM_AUTO', 'LAINNYA'] as const).filter(
    (k) => k === 'NO_SHOW' || k === 'MANDIRI' || k === 'ADMIN' || r.batal[k] > 0,
  );
  return (
    <div className="px-3 sm:px-6 py-4 border-b border-neutral-100 bg-gradient-to-br from-brand-50/60 to-white">
      <div className="grid gap-3 md:grid-cols-3">
        {/* Total pendaftar */}
        <div className="rounded-xl bg-white border border-neutral-200 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Total pendaftar</div>
          <div className="mt-0.5 text-2xl font-extrabold text-neutral-900 tabular-nums">
            {f(r.totalPendaftar)}
            {r.kuota ? <span className="text-sm font-semibold text-neutral-400"> / {f(r.kuota)} kuota</span> : null}
          </div>
          {r.kuota ? (
            <div className="h-1.5 mt-1.5 rounded-full bg-neutral-100 overflow-hidden">
              <div
                className={`h-full rounded-full ${r.totalPendaftar > r.kuota ? 'bg-red-500' : 'bg-gradient-to-r from-brand-500 to-brand-700'}`}
                style={{ width: `${pct(r.totalPendaftar, r.kuota)}%` }}
              />
            </div>
          ) : null}
          <p className="mt-1.5 text-[11px] leading-4 text-neutral-500">
            Angka yang tampil di app. Termasuk walk-in dan yang tidak datang (Auto Ketidakhadiran).
          </p>
        </div>
        {/* Hadir */}
        {butuhKehadiran ? (
          <div className="rounded-xl bg-white border border-neutral-200 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Kehadiran</div>
            <div className="mt-0.5 text-2xl font-extrabold text-green-700 tabular-nums">
              {f(r.hadir)}
              <span className="text-sm font-semibold text-neutral-400">
                {' '}
                / {f(pembanding)} {r.kuota ? 'kuota' : 'pendaftar'}
              </span>
              {r.persenHadir != null ? <span className="ml-1 text-sm font-bold text-green-600">{r.persenHadir}%</span> : null}
            </div>
            <div className="h-1.5 mt-1.5 rounded-full bg-neutral-100 overflow-hidden">
              <div className="h-full rounded-full bg-green-500" style={{ width: `${pct(r.hadir, pembanding)}%` }} />
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-neutral-500">
              {f(r.hadirDaftar)} pendaftar + {f(r.hadirWalkIn)} walk-in yang sudah check-in
              {r.belumHadir ? ` · ${f(r.belumHadir)} terdaftar belum hadir` : ''}.
            </p>
          </div>
        ) : null}
        {/* Batal */}
        <div className="rounded-xl bg-white border border-neutral-200 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Batal ({f(r.batalTotal)})</div>
          <ul className="mt-1 space-y-1">
            {batalRows.map((k) => (
              <li key={k} className="flex items-center justify-between gap-2 text-xs" title={r.keterangan[k]}>
                <span className={`px-1.5 py-px rounded-full font-semibold ${BATAL_CHIP[k].cls}`}>{r.label[k]}</span>
                <span className="font-bold tabular-nums text-neutral-800">
                  {f(r.batal[k])}
                  <span className="ml-1 text-[10px] font-medium text-neutral-400">{k === 'NO_SHOW' ? 'dihitung' : 'tidak dihitung'}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {/* Cara hitung — kalimat sederhana */}
      <p className="mt-3 text-xs leading-5 text-neutral-600">
        <span className="font-semibold text-neutral-800">Cara hitung: </span>
        Total pendaftar <b>{f(r.totalPendaftar)}</b> ={' '}
        {butuhKehadiran ? (
          <>
            {f(r.hadir)} hadir ({f(r.hadirDaftar)} pendaftar + {f(r.hadirWalkIn)} walk-in) + {f(r.belumHadir)} belum hadir
          </>
        ) : (
          <>{f(r.belumHadir + r.hadir)} terdaftar</>
        )}{' '}
        + {f(r.batal.NO_SHOW)} tidak datang (Auto Ketidakhadiran).{' '}
        {r.batalTidakDihitung > 0
          ? `${f(r.batalTidakDihitung)} yang membatalkan sebelum acara (Batal Mandiri / Dibatalkan Admin) tidak dihitung.`
          : 'Batal Mandiri & Dibatalkan Admin tidak dihitung.'}
        {butuhKehadiran ? (
          <>
            {' '}
            Kehadiran {f(r.hadir)} dibanding {r.kuota ? `kuota ${f(r.kuota)}` : `total pendaftar ${f(r.totalPendaftar)}`}.
          </>
        ) : null}
      </p>
    </div>
  );
}

// ============== Walk-In ==============

const WALKIN_METODE: Record<string, string> = {
  WALK_IN: 'Dicatat usher',
  SELF: 'Self check-in',
  SCAN: 'Scan petugas',
  LATE: 'Scan (terlambat)',
  MANUAL: 'Ditandai di Portal',
};

/** Daftar peserta walk-in (datang tanpa daftar), urut yang datang lebih dulu, + kategori. */
function WalkInSection({ list, apiBase, tz, eventId }: { list: Peserta[]; apiBase: string; tz?: string | null; eventId: string }) {
  const [all, setAll] = useState(false);
  const kat = (p: Peserta) => (!p.jemaat.isTamu ? 'JEMAAT' : p.jemaat.tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR');
  const KAT = {
    JEMAAT: { label: 'Jemaat', cls: 'bg-neutral-100 text-neutral-700' },
    NEW_COMER: { label: 'New Comer', cls: 'bg-emerald-100 text-emerald-800' },
    VISITOR: { label: 'Visitor', cls: 'bg-sky-100 text-sky-800' },
  } as const;
  const n = { JEMAAT: 0, NEW_COMER: 0, VISITOR: 0 };
  for (const p of list) n[kat(p)]++;
  const shown = all ? list : list.slice(0, 10);
  const jam = (iso: string) =>
    new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) });
  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden mb-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 sm:px-6 py-3 border-b border-neutral-100">
        <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-sm shrink-0">
          <Footprints className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="font-semibold text-neutral-900">Walk-In ({list.length})</h2>
          <p className="text-xs text-neutral-500">Hadir tanpa mendaftar lebih dulu — urut dari yang datang lebih dulu.</p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
          {(['JEMAAT', 'NEW_COMER', 'VISITOR'] as const).map((k) => (
            <span key={k} className={`px-2 py-0.5 rounded-full ${KAT[k].cls}`}>
              {KAT[k].label} {n[k]}
            </span>
          ))}
          <span className="px-2 py-0.5 rounded-full bg-brand-50 text-brand-700">Total {list.length}</span>
        </div>
      </div>
      {list.length === 0 ? (
        <p className="text-sm text-neutral-400 italic text-center py-5">Belum ada peserta walk-in.</p>
      ) : (
        <ol className="divide-y divide-neutral-100">
          {shown.map((p, i) => {
            const k = kat(p);
            return (
              <li key={p.id} className="flex items-center gap-2.5 px-3 sm:px-6 py-2">
                <span className="w-6 text-right text-xs font-bold text-neutral-400 tabular-nums shrink-0">{i + 1}</span>
                {p.jemaat.fotoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`${apiBase}${p.jemaat.fotoUrl}`} alt="" className="w-7 h-7 rounded-full object-cover shrink-0" />
                ) : (
                  <span className="w-7 h-7 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center shrink-0">
                    <UserIcon className="w-3.5 h-3.5" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Link href={`/dashboard/jemaat/${p.jemaat.id}`} className="text-sm font-medium text-neutral-900 truncate hover:text-brand-600 hover:underline min-w-0">
                      {p.jemaat.namaLengkap}
                    </Link>
                    {p.jemaat.isTamu ? (
                      <TamuKategoriSelect eventId={eventId} p={p} />
                    ) : (
                      <span className={`text-[10px] leading-4 px-1.5 py-px rounded-full font-semibold shrink-0 ${KAT[k].cls}`}>{KAT[k].label}</span>
                    )}
                  </div>
                  <div className="text-[11px] leading-4 text-neutral-500 truncate">
                    {WALKIN_METODE[p.checkinMethod ?? ''] ?? (p.addedVia === 'PORTAL' ? 'Ditambahkan di Portal' : 'Check-in')}
                    {p.invitedBy ? ` · diajak ${p.invitedBy.namaLengkap}` : ''}
                  </div>
                </div>
                <span className="text-xs font-semibold text-neutral-700 tabular-nums shrink-0">{p.attendedAt ? jam(p.attendedAt) : '—'}</span>
              </li>
            );
          })}
        </ol>
      )}
      {list.length > 10 ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-full py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 border-t border-neutral-100">
          {all ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${list.length})`}
        </button>
      ) : null}
    </div>
  );
}

// ============== Add Peserta Modal ==============

interface JemaatLite {
  id: string;
  namaLengkap: string;
  noHp: string | null;
}

function AddPesertaModal({
  eventId,
  tipeBayar,
  nominalDefault,
  hadirNow,
  onClose,
  onSuccess,
}: {
  eventId: string;
  tipeBayar: 'GRATIS' | 'NOMINAL_TETAP' | 'NOMINAL_BEBAS';
  nominalDefault: string | null;
  /** Event mencatat kehadiran & sudah hari pelaksanaan → peserta langsung HADIR. */
  hadirNow: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [search, setSearch] = useState('');
  const [jemaatId, setJemaatId] = useState('');
  const [nominal, setNominal] = useState<string>(
    tipeBayar === 'NOMINAL_TETAP' ? nominalDefault ?? '' : '',
  );
  const [catatan, setCatatan] = useState('');
  const [pembayaran, setPembayaran] = useState<'TUNAI' | 'TRANSFER' | 'QRIS' | 'GRATIS'>('TUNAI');

  const searchQ = useQuery({
    queryKey: ['jemaat-search', search],
    enabled: search.length >= 2,
    queryFn: async () => {
      const res = await apiClient.get<{ data: JemaatLite[] }>('/admin/jemaat', {
        params: { search, limit: 15 },
      });
      return res.data.data;
    },
  });

  const createMut = useMutation({
    mutationFn: async () =>
      apiClient.post(`/admin/event/${eventId}/peserta`, {
        jemaatId,
        nominalBayar:
          tipeBayar === 'GRATIS' ? undefined : nominal === '' ? undefined : Number(nominal),
        catatan: catatan || undefined,
        ...(hadirNow ? { hadir: true, ...(tipeBayar !== 'GRATIS' ? { pembayaran } : {}) } : {}),
      }),
    onSuccess: (r: any) => {
      toast.success(r?.data?.data?.status === 'HADIR' ? 'Peserta ditambahkan & tercatat hadir' : 'Peserta ditambahkan');
      onSuccess();
    },
    onError: (e: any) =>
      toast.error(e.response?.data?.error?.message ?? 'Gagal menambah peserta'),
  });

  const selected = (searchQ.data ?? []).find((j) => j.id === jemaatId);
  const isPaid = tipeBayar !== 'GRATIS';

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-md pointer-events-auto flex flex-col max-h-[90vh]">
          <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-neutral-100 flex-wrap gap-2">
            <h2 className="font-semibold text-neutral-900">Daftarkan Jemaat ke Event</h2>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">Cari Jemaat</span>
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setJemaatId('');
                }}
                placeholder="Ketik nama / no HP (min 2 huruf)"
                className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 text-sm"
              />
            </label>
            {search.length >= 2 && (
              <div className="border border-neutral-200 rounded-lg max-h-40 overflow-y-auto">
                {searchQ.isLoading ? (
                  <div className="p-3 text-center text-sm text-neutral-400">
                    <Loader2 className="w-4 h-4 mx-auto animate-spin" />
                  </div>
                ) : (searchQ.data ?? []).length === 0 ? (
                  <div className="p-3 text-center text-sm text-neutral-400">
                    Tidak ada jemaat ditemukan
                  </div>
                ) : (
                  (searchQ.data ?? []).map((j) => (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => setJemaatId(j.id)}
                      className={`w-full text-left px-3 py-2 text-sm hover:bg-brand-50 border-b border-neutral-100 last:border-0 ${
                        jemaatId === j.id ? 'bg-brand-50 text-brand-700 font-medium' : ''
                      }`}
                    >
                      <div>{j.namaLengkap}</div>
                      {j.noHp && <div className="text-xs text-neutral-500">{j.noHp}</div>}
                    </button>
                  ))
                )}
              </div>
            )}
            {selected && (
              <div className="text-xs px-3 py-2 bg-green-50 text-green-800 rounded-lg">
                ✓ Terpilih: <strong>{selected.namaLengkap}</strong>
              </div>
            )}

            {isPaid && (
              <label className="block">
                <span className="text-sm font-medium text-neutral-700">
                  Nominal {tipeBayar === 'NOMINAL_BEBAS' && '(jemaat tentukan)'}
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={nominal}
                  onChange={(e) => setNominal(e.target.value)}
                  className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 text-sm"
                />
              </label>
            )}

            {hadirNow && isPaid && (
              <label className="block">
                <span className="text-sm font-medium text-neutral-700">Pembayaran diterima</span>
                <select
                  value={pembayaran}
                  onChange={(e) => setPembayaran(e.target.value as typeof pembayaran)}
                  className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 text-sm bg-white"
                >
                  <option value="TUNAI">Tunai</option>
                  <option value="TRANSFER">Transfer</option>
                  <option value="QRIS">QRIS</option>
                  <option value="GRATIS">Gratis (dibebaskan)</option>
                </select>
              </label>
            )}
            <p className={`text-xs px-3 py-2 rounded-lg ${hadirNow ? 'bg-emerald-50 text-emerald-800' : 'bg-neutral-50 text-neutral-600'}`}>
              {hadirNow
                ? 'Peserta yang ditambahkan di sini langsung tercatat HADIR (metode Manual).'
                : 'Event belum dimulai / tidak mencatat kehadiran — peserta tercatat terdaftar.'}
            </p>

            <label className="block">
              <span className="text-sm font-medium text-neutral-700">Catatan (opsional)</span>
              <textarea
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                rows={2}
                placeholder="Mis. ukuran kaos L, makanan vegetarian"
                className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 text-sm"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 px-4 sm:px-6 py-4 border-t border-neutral-100 bg-neutral-50">
            <button
              onClick={onClose}
              disabled={createMut.isPending}
              className="px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 rounded-lg"
            >
              Batal
            </button>
            <button
              onClick={() => createMut.mutate()}
              disabled={!jemaatId || createMut.isPending}
              className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-500 hover:bg-brand-600 rounded-lg disabled:opacity-50"
            >
              {createMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
              {hadirNow ? 'Tambahkan & hadir' : 'Daftarkan'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ============== Check-in Modal (scan QR / input kode jemaat) ==============

interface CheckinResult {
  ok: boolean;
  message: string;
  alreadyCheckedIn?: boolean;
  data?: {
    id: string;
    status: ParticipationStatus;
    jemaat: { id: string; namaLengkap: string; fotoUrl: string | null; noHp: string | null };
  };
  needsForce?: boolean;
}

function CheckinModal({
  eventId,
  eventNama,
  isPaid,
  onClose,
  onSuccess,
}: {
  eventId: string;
  eventNama: string;
  isPaid: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
  const inputRef = useRef<HTMLInputElement>(null);
  const [kode, setKode] = useState('');
  // Scan QR lewat kamera laptop / HP (Portal 2026-11).
  const [camOn, setCamOn] = useState(false);
  const [history, setHistory] = useState<CheckinResult[]>([]);
  // Track kode terakhir yg butuh force untuk override
  const [pendingForce, setPendingForce] = useState<string | null>(null);
  const [forceMsg, setForceMsg] = useState('');

  // Auto-focus input — fokus kembali setelah setiap check-in supaya scanner
  // hardware bisa langsung kirim kode berikutnya tanpa klik.
  function focusInput() {
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  const checkinMut = useMutation({
    mutationFn: async ({ kode, force }: { kode: string; force?: boolean }) => {
      const res = await apiClient.post<{
        data: CheckinResult['data'];
        meta?: { alreadyCheckedIn?: boolean };
      }>(`/admin/event/${eventId}/checkin`, { kode, force: force ?? false });
      return { data: res.data, kode };
    },
    onSuccess: ({ data, kode }) => {
      const isAlready = data.meta?.alreadyCheckedIn ?? false;
      const msg = isAlready
        ? `${data.data?.jemaat.namaLengkap} sudah check-in sebelumnya`
        : `${data.data?.jemaat.namaLengkap} berhasil check-in`;
      if (isAlready) toast(msg, { icon: <Info className="w-4 h-4 text-sky-600 shrink-0" /> });
      else toast.success(msg);
      setHistory((h) => [
        { ok: true, message: msg, alreadyCheckedIn: isAlready, data: data.data },
        ...h,
      ].slice(0, 20));
      setKode('');
      setPendingForce(null);
      onSuccess();
      focusInput();
    },
    onError: (err: any, vars) => {
      const status = err.response?.status;
      const errBody = err.response?.data?.error;
      const message = errBody?.message ?? 'Gagal check-in';
      // 409 dengan code CONSTRAINT atau hint force → tawarkan override
      // + pendaftaran sudah batal tapi orangnya datang (2026-11) → "Tetap check-in" mengaktifkan lagi.
      const needsForce =
        status === 409 &&
        ((isPaid && message.toLowerCase().includes('belum melakukan pembayaran')) ||
          message.toLowerCase().includes('sudah dibatalkan'));
      if (needsForce) {
        setPendingForce(vars.kode);
        setForceMsg(message);
      } else {
        setKode('');
      }
      setHistory((h) => [
        { ok: false, message, needsForce },
        ...h,
      ].slice(0, 20));
      toast.error(message);
      focusInput();
    },
  });

  function submit(force?: boolean) {
    const k = (force && pendingForce ? pendingForce : kode).trim().toUpperCase();
    if (!k) return;
    checkinMut.mutate({ kode: k, force });
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg pointer-events-auto flex flex-col max-h-[90vh]">
          <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-neutral-100 flex-wrap gap-2">
            <div>
              <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
                <ScanLine className="w-5 h-5 text-green-600" />
                Check-in Kehadiran
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">{eventNama}</p>
            </div>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 sm:p-6 space-y-3 overflow-y-auto flex-1 min-h-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-neutral-700">Scan QR kartu / tiket jemaat</span>
              <button
                type="button"
                onClick={() => setCamOn((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  camOn ? 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200' : 'bg-green-600 text-white hover:bg-green-700'
                }`}
              >
                <Camera className="w-3.5 h-3.5" /> {camOn ? 'Tutup kamera' : 'Scan pakai kamera'}
              </button>
            </div>
            {camOn ? (
              <QrCamera
                paused={checkinMut.isPending || !!pendingForce}
                onCode={(k) => {
                  setKode(k);
                  checkinMut.mutate({ kode: k, force: false });
                }}
              />
            ) : null}
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">
                Atau ketik kode / nama / no HP jemaat
              </span>
              <span className="block text-[11px] text-neutral-500 mb-1">
                Scanner hardware otomatis ngirim Enter di akhir kode.
              </span>
              <input
                ref={inputRef}
                value={kode}
                onChange={(e) => setKode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit(false);
                }}
                autoFocus
                placeholder="Kode QR / nama / no HP"
                disabled={checkinMut.isPending}
                className="mt-1 w-full px-4 py-3 border-2 border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-green-500 focus:border-green-500 text-lg"
              />
            </label>

            {!pendingForce ? (
              <JemaatSuggestions
                query={kode}
                cabangId={null}
                onPick={(k) => {
                  setKode(k);
                  checkinMut.mutate({ kode: k, force: false });
                }}
              />
            ) : null}

            {pendingForce && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p>
                      Kode <strong>{pendingForce}</strong>: {forceMsg || 'belum melakukan pembayaran.'}
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={() => submit(true)}
                        disabled={checkinMut.isPending}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded"
                      >
                        Tetap check-in
                      </button>
                      <button
                        onClick={() => {
                          setPendingForce(null);
                          setKode('');
                          focusInput();
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 rounded"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                onClick={() => submit(false)}
                disabled={!kode.trim() || checkinMut.isPending || !!pendingForce}
                className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-green-600 hover:bg-green-700 rounded-lg disabled:opacity-50"
              >
                {checkinMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                Check-in
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto border-t border-neutral-100">
            <div className="px-4 sm:px-6 py-3 text-xs uppercase tracking-wider text-neutral-500 font-semibold sticky top-0 bg-white border-b border-neutral-100">
              Riwayat sesi ini ({history.length})
            </div>
            {history.length === 0 ? (
              <p className="text-sm text-neutral-400 italic text-center py-6 px-4 sm:px-6">
                Belum ada scan.
              </p>
            ) : (
              <div className="divide-y divide-neutral-100">
                {history.map((h, i) => (
                  <div
                    key={i}
                    className={`flex items-center gap-3 px-6 py-3 text-sm ${
                      h.ok
                        ? h.alreadyCheckedIn
                          ? 'bg-blue-50/30'
                          : 'bg-green-50/30'
                        : 'bg-red-50/30'
                    }`}
                  >
                    {h.ok && h.data?.jemaat ? (
                      h.data.jemaat.fotoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`${apiBase}${h.data.jemaat.fotoUrl}`}
                          alt={h.data.jemaat.namaLengkap}
                          className="w-9 h-9 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center shrink-0">
                          <UserIcon className="w-4 h-4" />
                        </div>
                      )
                    ) : (
                      <div
                        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                          h.ok ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {h.ok ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-neutral-900 truncate">
                        {h.data?.jemaat.namaLengkap ?? 'Gagal'}
                      </div>
                      <div className={`text-xs ${h.ok ? 'text-neutral-500' : 'text-red-600'}`}>
                        {h.message}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 px-4 sm:px-6 py-3 border-t border-neutral-100 bg-neutral-50">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 rounded-lg"
            >
              Selesai
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
