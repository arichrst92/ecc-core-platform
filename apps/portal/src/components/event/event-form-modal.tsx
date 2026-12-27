'use client';

import { FormEmbedSection, useFormEmbeds } from '@/components/universal-form/embed';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { X, Loader2, Plus, Trash2, ShieldCheck, Baby } from 'lucide-react';
import { KIDS_POINT_VIA, KIDS_POINT_VIA_LABEL, parseYoutubeStreamId, type KidsPointVia } from '@ecc/shared-types';
import { apiClient } from '@/lib/api-client';
import { todayYmd } from '@/lib/dates';
import { MarkdownEditor } from '@/components/announcement/markdown-editor';
import { AppVersionBadge } from '@/components/ui/app-version-badge';

export type EventFormValues = {
  judul: string;
  slug?: string;
  ringkasan?: string;
  deskripsi: string;
  videoUrl?: string;
  tanggalMulai: string;
  tanggalSelesai?: string;
  jamMulai?: string;
  jamSelesai?: string;
  lokasi?: string;
  /** Link Google Maps / "lat, lng" — titik untuk cek radius self check-in. */
  mapsUrl?: string | null;
  sinodeId?: string;
  cabangId?: string;
  tipeBayar: 'GRATIS' | 'NOMINAL_TETAP' | 'NOMINAL_BEBAS';
  nominal?: number | string;
  bankNama?: string;
  bankNomor?: string;
  bankAtasNama?: string;
  quotaPeserta?: number | string;
  /** Grup sesi: kode sama di beberapa event → jemaat hanya bisa ikut satu. */
  grupSesi?: string | null;
  tags?: string[];
  butuhKehadiran?: boolean;
  /** Peserta boleh self check-in dari aplikasi (butuh butuhKehadiran). */
  allowSelfCheckin?: boolean;
  /** false = boleh langsung hadir tanpa daftar (self check-in & scan usher). */
  wajibDaftar?: boolean;
  /** Rating & ulasan peserta dari tiket di app. */
  allowReview?: boolean;
  /** Event anak (2026-12): point CKids otomatis saat anak check-in. */
  isKidsEvent?: boolean;
  kidsPoint?: number | string | null;
  kidsPointVia?: KidsPointVia[];
  /** Radius self check-in (meter). '' / null = di mana saja. */
  selfCheckinRadiusM?: number | string | null;
  /** Jenis event (2026-12): OFFLINE | ONLINE | HYBRID. */
  modeEvent?: EventMode;
  /** Link online — null = hapus; undefined = tidak diubah (config belum termuat). */
  online?: OnlineCfg | null;
  /** Jendela per event (2026-11). '' / null = aturan bawaan. */
  registrasiTutupMenit?: number | string | null;
  checkinBukaMenit?: number | string | null;
  checkinTutupMenit?: number | string | null;
  checkinTutupAcuan?: 'START' | 'END' | '' | null;
  isPublished?: boolean;
  /** Push (2.5.2): kirim push notifikasi saat event baru dipublish (dibaca server, tidak disimpan). */
  kirimPush?: boolean;
  // Syarat role untuk daftar (salah satu cocok) + role yang diberikan ke peserta.
  // Tidak dikirim (undefined) kalau data role event belum termuat — supaya
  // edit dari list tidak menghapus syarat yang sudah ada.
  roleRequirements?: RoleTriple[];
  audiencePelayananIds?: string[];
  audiencePelayanan?: { pelayananId: string; minLevel: number | null; cabangId: string | null }[];
  grantRoleId?: string | null;
  grantSubRoleId?: string | null;
  grantSubRoleStatusId?: string | null;
};

type RoleTriple = { roleId: string; subRoleId: string | null; subRoleStatusId: string | null };
type EventMode = 'OFFLINE' | 'ONLINE' | 'HYBRID';
type OnlineCfg = { url: string; info: string | null; visibilitas: 'SEMUA' | 'PESERTA'; bukaMenit: number; streamInApp?: boolean };
const EMPTY_ONLINE: OnlineCfg = { url: '', info: '', visibilitas: 'SEMUA', bukaMenit: 30, streamInApp: false };

interface RoleOption {
  id: string;
  nama: string;
  subRoles: { id: string; nama: string; statuses: { id: string; nama: string }[] }[];
}

interface EventRoleConfig {
  roleRequirements: { roleId: string; subRoleId: string | null; subRoleStatusId: string | null }[];
  audiencePelayanan?: { minLevel?: number | null; cabangId?: string | null; cabang?: { id: string; nama: string } | null; pelayanan: { id: string; nama: string } }[];
  grantRoleId: string | null;
  grantSubRoleId: string | null;
  grantSubRoleStatusId: string | null;
  modeEvent?: EventMode;
  /** Hanya untuk pengelola event (Portal). */
  onlineConfig?: OnlineCfg | null;
}

const EMPTY_TRIPLE: RoleTriple = { roleId: '', subRoleId: null, subRoleStatusId: null };

interface Props {
  open: boolean;
  title: string;
  loading?: boolean;
  isEdit?: boolean;
  defaultValues?: Partial<EventFormValues>;
  onClose: () => void;
  onSubmit: (values: EventFormValues) => Promise<unknown>;
}

interface Sinode {
  id: string;
  nama: string;
}

interface CabangGereja {
  id: string;
  nama: string;
  sinodeId: string;
}

const EMPTY: EventFormValues = {
  judul: '',
  deskripsi: '',
  tanggalMulai: todayYmd(),
  tipeBayar: 'GRATIS',
  tags: [],
  butuhKehadiran: false,
  allowSelfCheckin: false,
  wajibDaftar: true,
  allowReview: true,
  isKidsEvent: false,
  kidsPoint: '',
  kidsPointVia: ['SCAN', 'PORTAL'],
  modeEvent: 'OFFLINE',
  isPublished: false,
};

function toDateInput(value?: string): string {
  if (!value) return '';
  // Handles both ISO datetime and YYYY-MM-DD
  return value.slice(0, 10);
}

export function EventFormModal({
  open,
  title,
  loading,
  isEdit,
  defaultValues,
  onClose,
  onSubmit,
}: Props) {
  const [values, setValues] = useState<EventFormValues>(EMPTY);
  const [tagsInput, setTagsInput] = useState('');
  const [reqs, setReqs] = useState<RoleTriple[]>([]);
  // Audiens level pelayanan (kosong = semua jemaat sesuai sinode/cabang).
  // Baris audiens: pelayanan + level minimal + cabang anggota (pelayanan boleh berulang untuk cabang/level lain).
  const [audPel, setAudPel] = useState<{ key: number; id: string; minLevel: number | null; cabangId: string | null }[]>([]);
  const [audPelOpen, setAudPelOpen] = useState(false);
  const [grant, setGrant] = useState<RoleTriple>(EMPTY_TRIPLE);
  const [roleConfigReady, setRoleConfigReady] = useState(false);
  // Link online (2026-12) — dimuat dari detail event bersama konfigurasi role.
  const [onl, setOnl] = useState<OnlineCfg>(EMPTY_ONLINE);
  const editId = isEdit ? ((defaultValues as { id?: string } | undefined)?.id ?? null) : null;
  // Universal Form (2026-12): sematan formulir untuk event ini.
  const embedCtl = useFormEmbeds('EVENT', editId);
  useEffect(() => {
    if (open) embedCtl.setValue(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const rolesQ = useQuery({
    queryKey: ['role', 'with-subroles'],
    enabled: open,
    queryFn: async () => (await apiClient.get<{ data: RoleOption[] }>('/admin/role')).data.data,
    staleTime: 5 * 60_000,
  });

  // Edit: data list belum berisi syarat role → ambil dari detail event.
  const roleConfigQ = useQuery({
    queryKey: ['event', 'role-config', editId],
    enabled: open && !!editId,
    queryFn: async () =>
      (await apiClient.get<{ data: EventRoleConfig }>(`/admin/event/${editId}`)).data.data,
  });

  useEffect(() => {
    if (!open) return;
    if (!editId) {
      setReqs([]);
      setAudPel([]);
      setGrant(EMPTY_TRIPLE);
      setOnl(EMPTY_ONLINE);
      setRoleConfigReady(true);
      return;
    }
    setRoleConfigReady(false);
    const d = roleConfigQ.data;
    if (!d) return;
    setOnl(d.onlineConfig ? { ...d.onlineConfig, info: d.onlineConfig.info ?? '' } : EMPTY_ONLINE);
    if (d.modeEvent) setValues((v) => ({ ...v, modeEvent: d.modeEvent }));
    setAudPel((d.audiencePelayanan ?? []).map((a, i) => ({ key: i + 1, id: a.pelayanan.id, minLevel: a.minLevel ?? null, cabangId: a.cabangId ?? null })));
    setReqs(
      (d.roleRequirements ?? []).map((r) => ({
        roleId: r.roleId,
        subRoleId: r.subRoleId,
        subRoleStatusId: r.subRoleStatusId,
      })),
    );
    setGrant({
      roleId: d.grantRoleId ?? '',
      subRoleId: d.grantSubRoleId,
      subRoleStatusId: d.grantSubRoleStatusId,
    });
    setRoleConfigReady(true);
  }, [open, editId, roleConfigQ.data]);

  // Reset state setiap modal dibuka. defaultValues mungkin punya `cabang`/`sinode`
  // object dari list endpoint — kita ekstrak id-nya saja.
  useEffect(() => {
    if (!open) return;
    if (defaultValues) {
      const dv = defaultValues as Record<string, unknown>;
      setValues({
        judul: (dv.judul as string) ?? '',
        slug: (dv.slug as string) ?? '',
        ringkasan: (dv.ringkasan as string) ?? '',
        deskripsi: (dv.deskripsi as string) ?? '',
        videoUrl: (dv.videoUrl as string) ?? '',
        tanggalMulai: toDateInput(dv.tanggalMulai as string),
        tanggalSelesai: toDateInput(dv.tanggalSelesai as string),
        jamMulai: (dv.jamMulai as string) ?? '',
        jamSelesai: (dv.jamSelesai as string) ?? '',
        lokasi: (dv.lokasi as string) ?? '',
        mapsUrl: (dv.mapsUrl as string) ?? '',
        sinodeId:
          (dv.sinodeId as string) ??
          ((dv.sinode as { id?: string } | null | undefined)?.id ?? ''),
        cabangId:
          (dv.cabangId as string) ??
          ((dv.cabang as { id?: string } | null | undefined)?.id ?? ''),
        tipeBayar: (dv.tipeBayar as EventFormValues['tipeBayar']) ?? 'GRATIS',
        nominal: (dv.nominal as number | string | undefined) ?? '',
        bankNama: (dv.bankNama as string) ?? '',
        bankNomor: (dv.bankNomor as string) ?? '',
        bankAtasNama: (dv.bankAtasNama as string) ?? '',
        quotaPeserta: (dv.quotaPeserta as number | string | undefined) ?? '',
        grupSesi: (dv.grupSesi as string | null | undefined) ?? '',
        tags: (dv.tags as string[]) ?? [],
        butuhKehadiran: (dv.butuhKehadiran as boolean) ?? false,
        allowSelfCheckin: (dv.allowSelfCheckin as boolean) ?? false,
        wajibDaftar: (dv.wajibDaftar as boolean | undefined) ?? true,
        allowReview: (dv.allowReview as boolean) ?? true,
        isKidsEvent: (dv.isKidsEvent as boolean | undefined) ?? false,
        kidsPoint: (dv.kidsPoint as number | null | undefined) ?? '',
        kidsPointVia: (dv.kidsPointVia as KidsPointVia[] | undefined)?.length ? (dv.kidsPointVia as KidsPointVia[]) : ['SCAN', 'PORTAL'],
        selfCheckinRadiusM: (dv.selfCheckinRadiusM as number | null | undefined) ?? '',
        modeEvent: (dv.modeEvent as EventMode | undefined) ?? 'OFFLINE',
        registrasiTutupMenit: (dv.registrasiTutupMenit as number | null | undefined) ?? '',
        checkinBukaMenit: (dv.checkinBukaMenit as number | null | undefined) ?? '',
        checkinTutupMenit: (dv.checkinTutupMenit as number | null | undefined) ?? '',
        checkinTutupAcuan: (dv.checkinTutupAcuan as 'START' | 'END' | null | undefined) ?? '',
        isPublished: (dv.isPublished as boolean) ?? false,
      });
      setTagsInput(((dv.tags as string[]) ?? []).join(', '));
    } else {
      setValues(EMPTY);
      setTagsInput('');
    }
  }, [open, defaultValues]);

  const sinodesQ = useQuery({
    queryKey: ['sinode', 'options'],
    enabled: open,
    queryFn: async () => {
      const res = await apiClient.get<{ data: Sinode[] }>('/admin/sinode', {
        params: { limit: 100 },
      });
      return res.data.data;
    },
    staleTime: 5 * 60_000,
  });

  const pelayananQ = useQuery({
    queryKey: ['pelayanan', 'options'],
    enabled: open,
    queryFn: async () =>
      (await apiClient.get<{ data: { id: string; nama: string; isActive?: boolean; roles?: { id: string; nama: string; level: number }[] }[] }>('/admin/pelayanan', { params: { limit: 500, isActive: true } })).data.data,
    staleTime: 60_000,
  });

  const allCabangQ = useQuery({
    queryKey: ['cabang', 'options', 'all'],
    enabled: open,
    queryFn: async () =>
      (await apiClient.get<{ data: { id: string; nama: string }[] }>('/admin/cabang', { params: { limit: 200 } })).data.data,
    staleTime: 5 * 60_000,
  });

  const cabangQ = useQuery({
    queryKey: ['cabang', 'options', values.sinodeId],
    enabled: open && !!values.sinodeId,
    queryFn: async () => {
      const res = await apiClient.get<{ data: CabangGereja[] }>('/admin/cabang', {
        params: { sinodeId: values.sinodeId, limit: 200 },
      });
      return res.data.data;
    },
  });

  // Grup sesi yang sedang dipakai (saran isian + daftar event di grup yang sama).
  // Hook HARUS sebelum `if (!open) return null` (urutan hook tetap — React #310).
  const grupQ = useQuery({
    queryKey: ['event', 'grup-sesi'],
    enabled: open,
    queryFn: async () =>
      (
        await apiClient.get<{
          data: { kode: string; events: { id: string; judul: string; jamMulai: string | null; tanggalMulai: string; cabang: string | null }[] }[];
        }>('/admin/event/grup-sesi')
      ).data.data,
  });
  if (!open) return null;

  function patch(p: Partial<EventFormValues>) {
    setValues((v) => ({ ...v, ...p }));
  }

  function handleSubmit() {
    // Parse tags dari CSV input
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const payload: EventFormValues = {
      ...values,
      tags,
      // Empty strings → undefined supaya schema z.union literal('') bisa di-handle
      slug: values.slug || undefined,
      ringkasan: (values.ringkasan ? values.ringkasan : isEdit ? null : undefined) as string | undefined,
      videoUrl: (values.videoUrl ? values.videoUrl : isEdit ? null : undefined) as string | undefined,
      tanggalSelesai: values.tanggalSelesai || undefined,
      jamMulai: values.jamMulai || undefined,
      jamSelesai: values.jamSelesai || undefined,
      lokasi: (values.lokasi ? values.lokasi : isEdit ? null : undefined) as string | undefined,
      // '' → null (hapus titik) saat edit; undefined saat create kosong.
      mapsUrl: (values.mapsUrl ? values.mapsUrl : isEdit ? null : undefined) as string | undefined,
      sinodeId: values.sinodeId || undefined,
      cabangId: values.cabangId || undefined,
      nominal: values.nominal === '' ? undefined : values.nominal,
      bankNama: (values.bankNama ? values.bankNama : isEdit ? null : undefined) as string | undefined,
      bankNomor: (values.bankNomor ? values.bankNomor : isEdit ? null : undefined) as string | undefined,
      bankAtasNama: (values.bankAtasNama ? values.bankAtasNama : isEdit ? null : undefined) as string | undefined,
      quotaPeserta: values.quotaPeserta === '' ? undefined : values.quotaPeserta,
      // '' → null (lepas dari grup) saat edit; undefined saat create kosong.
      grupSesi: values.grupSesi ? values.grupSesi : isEdit ? null : undefined,
      // '' → null = aturan bawaan.
      registrasiTutupMenit: numOrNull(values.registrasiTutupMenit),
      checkinBukaMenit: numOrNull(values.checkinBukaMenit),
      checkinTutupMenit: numOrNull(values.checkinTutupMenit),
      checkinTutupAcuan: values.checkinTutupAcuan || null,
      isKidsEvent: !!values.isKidsEvent,
      kidsPoint: values.isKidsEvent ? numOrNull(values.kidsPoint) : null,
      kidsPointVia: values.isKidsEvent ? values.kidsPointVia ?? [] : [],
    };
    const isOnline = values.modeEvent === 'ONLINE' || values.modeEvent === 'HYBRID';
    if (isOnline && roleConfigReady && !onl.url.trim()) {
      toast.error('Isi link acara online untuk event online / hybrid.');
      return;
    }
    if (isOnline && values.butuhKehadiran && !values.allowSelfCheckin) {
      toast.error('Event online / hybrid yang mencatat kehadiran wajib mengizinkan self check-in.');
      return;
    }
    payload.modeEvent = values.modeEvent ?? 'OFFLINE';
    delete payload.online;
    if (roleConfigReady) {
      payload.online = isOnline
        ? { url: onl.url.trim(), info: (onl.info ?? '').trim() || null, visibilitas: onl.visibilitas, bukaMenit: Number(onl.bukaMenit) || 0, streamInApp: !!onl.streamInApp && !!parseYoutubeStreamId(onl.url) }
        : null;
    }
    if (roleConfigReady) {
      payload.roleRequirements = reqs.filter((r) => r.roleId);
      payload.audiencePelayanan = audPel.map((a) => ({ pelayananId: a.id, minLevel: a.minLevel, cabangId: a.cabangId }));
      payload.grantRoleId = grant.roleId || null;
      payload.grantSubRoleId = grant.roleId ? grant.subRoleId : null;
      payload.grantSubRoleStatusId = grant.roleId ? grant.subRoleStatusId : null;
    }
    onSubmit(payload)
      .then(async (res) => {
        const id = editId ?? (res as { data?: { data?: { id?: string } } })?.data?.data?.id;
        if (id && (embedCtl.dirty || (!editId && embedCtl.value.length))) {
          await embedCtl.save(id).catch((e) => toast.error(`Event tersimpan, tapi sematan form gagal: ${e?.response?.data?.error?.message ?? 'coba lagi'}`));
        }
      })
      .catch(() => {});
  }

  const grupKode = (values.grupSesi ?? '').trim().toLowerCase().replace(/\s+/g, '-');
  const grupLain = grupKode
    ? (grupQ.data?.find((g) => g.kode === grupKode)?.events ?? []).filter((e) => e.id !== editId)
    : [];

  const needNominal = values.tipeBayar === 'NOMINAL_TETAP';
  const showNominalOptional = values.tipeBayar === 'NOMINAL_BEBAS';
  const isPaid = values.tipeBayar !== 'GRATIS';

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40 backdrop-blur-sm" onClick={loading ? undefined : onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl pointer-events-auto max-h-[90vh] flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-4 border-b border-neutral-100">
            <h2 className="text-lg font-semibold text-neutral-900 min-w-0 truncate">{title}</h2>
            <button onClick={onClose} disabled={loading} className="p-1.5 hover:bg-neutral-100 rounded-lg disabled:opacity-50">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-y-auto p-4 sm:p-6 space-y-6 min-h-0 flex-1">
            {/* Section: Info dasar */}
            <Section title="Info Dasar">
              <Field label="Judul" required>
                <input
                  value={values.judul}
                  onChange={(e) => patch({ judul: e.target.value })}
                  className={inputCls}
                  placeholder="Mis. Retreat Pemuda 2026"
                />
              </Field>
              <Field label="Slug" helper="Auto kalau dikosongkan. Hanya huruf kecil + angka + tanda hubung.">
                <input
                  value={values.slug ?? ''}
                  onChange={(e) => patch({ slug: e.target.value })}
                  className={inputCls}
                  placeholder="retreat-pemuda-2026"
                />
              </Field>
              <Field label="Ringkasan" helper="Preview pendek di list/card.">
                <input
                  value={values.ringkasan ?? ''}
                  onChange={(e) => patch({ ringkasan: e.target.value })}
                  className={inputCls}
                />
              </Field>
              {/* Bukan <label>: tombol toolbar di dalam label ikut terpicu saat judul diklik. */}
              <div className="block">
                <span className="block text-sm font-medium text-neutral-700">
                  Deskripsi<span className="text-red-500 ml-1">*</span>
                </span>
                <span className="block text-[11px] text-neutral-500 mb-0.5">Isi detail event — tampil sama di Els App &amp; website.</span>
                <div className="mt-1">
                  <MarkdownEditor
                    value={values.deskripsi ?? ''}
                    onChange={(v) => patch({ deskripsi: v })}
                    rows={7}
                    placeholder={'Retreat pemuda 3 hari 2 malam.\n\n**Yang perlu dibawa**\n- Alkitab & alat tulis\n- Pakaian ganti'}
                  />
                </div>
              </div>
              <Field label="Video teaser (URL)" helper="YouTube / Vimeo / link mp4. Opsional.">
                <input
                  value={values.videoUrl ?? ''}
                  onChange={(e) => patch({ videoUrl: e.target.value })}
                  className={inputCls}
                  placeholder="https://youtube.com/..."
                />
              </Field>
            </Section>

            {/* Section: Waktu & Lokasi */}
            <Section title="Waktu & Lokasi">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Tanggal Mulai" required>
                  <input
                    type="date"
                    value={toDateInput(values.tanggalMulai)}
                    onChange={(e) => patch({ tanggalMulai: e.target.value })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Tanggal Selesai" helper="Kosongkan kalau acara 1 hari.">
                  <input
                    type="date"
                    value={toDateInput(values.tanggalSelesai)}
                    onChange={(e) => patch({ tanggalSelesai: e.target.value })}
                    className={inputCls}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field
                  label="Jam Mulai"
                  helper="Format HH:mm 24 jam. Kosongkan kalau acara seharian / festival tanpa jadwal jam spesifik."
                >
                  <input
                    type="time"
                    value={values.jamMulai ?? ''}
                    onChange={(e) => patch({ jamMulai: e.target.value })}
                    className={inputCls}
                  />
                </Field>
                <Field
                  label="Jam Selesai"
                  helper="Kosongkan kalau tidak ada estimasi selesai."
                >
                  <input
                    type="time"
                    value={values.jamSelesai ?? ''}
                    onChange={(e) => patch({ jamSelesai: e.target.value })}
                    className={inputCls}
                  />
                </Field>
              </div>
              {/* Jenis event (2026-12): offline / online / hybrid + link online */}
              <div>
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-neutral-700">
                  Jenis event <AppVersionBadge compact />
                </span>
                <div className="mt-1 flex flex-col sm:flex-row gap-2">
                  <RadioCard selected={(values.modeEvent ?? 'OFFLINE') === 'OFFLINE'} title="Di lokasi" desc="Datang ke tempat acara" onClick={() => patch({ modeEvent: 'OFFLINE' })} />
                  <RadioCard selected={values.modeEvent === 'ONLINE'} title="Online" desc="Zoom, Google Meet, YouTube Live, …" onClick={() => patch({ modeEvent: 'ONLINE' })} />
                  <RadioCard selected={values.modeEvent === 'HYBRID'} title="Hybrid" desc="Di lokasi & bisa diikuti online" onClick={() => patch({ modeEvent: 'HYBRID' })} />
                </div>
              </div>
              {values.modeEvent === 'ONLINE' || values.modeEvent === 'HYBRID' ? (
                <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-3 space-y-3">
                  {!roleConfigReady ? <p className="text-xs text-neutral-500">Memuat link online…</p> : null}
                  <Field label="Link acara online" required helper="Link Zoom / Google Meet / YouTube Live / lainnya (diawali https://).">
                    <input value={onl.url} onChange={(e) => setOnl((o) => ({ ...o, url: e.target.value }))} className={inputCls} placeholder="https://zoom.us/j/…" />
                  </Field>
                  {parseYoutubeStreamId(onl.url) ? (
                    <label className="flex items-start gap-2.5 rounded-lg border border-brand-200 bg-white p-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!onl.streamInApp}
                        onChange={(e) => setOnl((o) => ({ ...o, streamInApp: e.target.checked }))}
                        className="mt-0.5 h-4 w-4 accent-brand-600"
                      />
                      <span className="text-sm">
                        <span className="flex flex-wrap items-center gap-2 font-medium text-neutral-800">
                          Stream di app <AppVersionBadge version="2.5.3" compact />
                        </span>
                        <span className="block text-xs text-neutral-600 mt-0.5">
                          Link YouTube diputar langsung di dalam Els App (pemutar video seperti Media). Tidak dicentang = link dibuka seperti biasa
                          (aplikasi YouTube / browser). Aturan jam buka &amp; self check-in tetap berlaku.
                        </span>
                      </span>
                    </label>
                  ) : onl.url.trim() && /youtu\.?be/i.test(onl.url) ? (
                    <p className="text-xs text-amber-700">
                      Untuk &quot;Stream di app&quot; pakai link video / live YouTube ber-ID (youtube.com/watch?v=…, youtu.be/…, youtube.com/live/…), bukan halaman channel.
                    </p>
                  ) : null}
                  <Field label="Info tambahan (opsional)" helper="Mis. Meeting ID & passcode, atau petunjuk masuk. Tampil bersama link.">
                    <textarea rows={2} value={onl.info ?? ''} maxLength={1000} onChange={(e) => setOnl((o) => ({ ...o, info: e.target.value }))} className={inputCls} placeholder="Meeting ID: 123 456 7890 · Passcode: 1234" />
                  </Field>
                  <div>
                    <span className="block text-sm font-medium text-neutral-700">Link bisa dilihat oleh</span>
                    <div className="mt-1 flex flex-col sm:flex-row gap-2">
                      <RadioCard selected={onl.visibilitas === 'SEMUA'} title="Semua yang bisa melihat event" desc="Termasuk website bila event publik (tanpa wajib check-in)" onClick={() => setOnl((o) => ({ ...o, visibilitas: 'SEMUA' }))} />
                      <RadioCard selected={onl.visibilitas === 'PESERTA'} title="Hanya peserta terdaftar" desc="Terdaftar (diri / keluarga) & pelayan event" onClick={() => setOnl((o) => ({ ...o, visibilitas: 'PESERTA' }))} />
                    </div>
                  </div>
                  <Field label="Link mulai tampil (menit sebelum mulai)" helper="0 = saat event mulai. Link disembunyikan lagi setelah event selesai.">
                    <input type="number" min={0} max={1440} value={onl.bukaMenit} onChange={(e) => setOnl((o) => ({ ...o, bukaMenit: e.target.value === '' ? 0 : Number(e.target.value) }))} className={`${inputCls} max-w-[140px]`} />
                  </Field>
                  <p className="text-[11px] text-neutral-600">
                    Bila event mencatat kehadiran, peserta wajib <b>self check-in</b> dulu (dari mana saja — radius lokasi tidak dipakai) sebelum
                    tombol &quot;Gabung online&quot; muncul; aktifkan Self check-in di bagian Kehadiran. Els App 2.5.2 menampilkan tombol Gabung;
                    app lama melihat link di deskripsi event.
                  </p>
                  {values.butuhKehadiran && !values.allowSelfCheckin ? (
                    <p className="text-xs text-red-600">Kehadiran dicatat tetapi self check-in belum diizinkan — peserta online tidak akan bisa membuka link.</p>
                  ) : null}
                </div>
              ) : null}
              <Field label="Lokasi">
                <input
                  value={values.lokasi ?? ''}
                  onChange={(e) => patch({ lokasi: e.target.value })}
                  className={inputCls}
                  placeholder="Mis. Bali · Hotel XYZ"
                />
              </Field>
              <Field label="Titik lokasi (link Google Maps)">
                <input
                  value={values.mapsUrl ?? ''}
                  onChange={(e) => patch({ mapsUrl: e.target.value })}
                  className={inputCls}
                  placeholder="https://maps.app.goo.gl/… atau -6.2088, 106.8456"
                />
                <p className="text-[11px] text-neutral-500 mt-1">
                  Titik untuk cek radius self check-in. Kosong → memakai titik cabang (kalau ada).
                </p>
              </Field>
            </Section>

            {/* Section: Target Audience */}
            <Section title="Target Audience" helper="Kosongkan keduanya = global. Pilih cabang juga otomatis set sinode.">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Sinode">
                  <select
                    value={values.sinodeId ?? ''}
                    onChange={(e) => patch({ sinodeId: e.target.value, cabangId: '' })}
                    className={inputCls}
                  >
                    <option value="">— global —</option>
                    {(sinodesQ.data ?? []).map((s) => (
                      <option key={s.id} value={s.id}>{s.nama}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Cabang">
                  <select
                    value={values.cabangId ?? ''}
                    onChange={(e) => patch({ cabangId: e.target.value })}
                    disabled={!values.sinodeId}
                    className={inputCls + ' disabled:opacity-50'}
                  >
                    <option value="">— semua cabang di sinode —</option>
                    {(cabangQ.data ?? []).map((c) => (
                      <option key={c.id} value={c.id}>{c.nama}</option>
                    ))}
                  </select>
                </Field>
              </div>
              {/* Audiens level pelayanan — dibatasi lagi ke anggota pelayanan tertentu */}
              <div className="mt-3">
                <span className="block text-sm font-medium text-neutral-700">Pelayanan (opsional)</span>
                <span className="block text-[11px] text-neutral-500 mb-1">
                  Kosong = semua jemaat di sinode/cabang di atas. Dipilih = event hanya tampil di app & bisa diikuti anggota
                  aktif pelayanan tersebut (tidak tampil di website / mode tamu). Per baris bisa diatur level role minimal
                  (mis. level 5 ke atas) dan cabang anggota; ＋ untuk menambah pelayanan yang sama dengan cabang/level lain.
                </span>
                <div className="flex flex-wrap gap-1.5 items-center">
                  {audPel.map(({ key, id, minLevel, cabangId }) => {
                    const pel = pelayananQ.data?.find((p) => p.id === id);
                    const nama = pel?.nama
                      ?? roleConfigQ.data?.audiencePelayanan?.find((a) => a.pelayanan.id === id)?.pelayanan.nama
                      ?? '…';
                    // Level role pelayanan (makin tinggi makin senior) — unik & urut naik.
                    const levels = [...new Map((pel?.roles ?? []).map((r) => [r.level, r])).values()].sort((a, b) => a.level - b.level);
                    return (
                      <span key={key} className="inline-flex flex-wrap items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-violet-50 border border-violet-200 text-xs font-medium text-violet-800">
                        {nama}
                        <select
                          value={minLevel === null ? '' : String(minLevel)}
                          onChange={(e) =>
                            setAudPel((cur) => cur.map((x) => (x.key === key ? { ...x, minLevel: e.target.value === '' ? null : Number(e.target.value) } : x)))
                          }
                          title="Level role pelayanan minimal yang bisa melihat event"
                          className="ml-1 bg-white border border-violet-200 rounded-full px-1.5 py-0.5 text-[11px] text-violet-800"
                        >
                          <option value="">semua anggota</option>
                          {levels.map((r) => (
                            <option key={r.level} value={r.level}>
                              {r.nama} (level {r.level}) ke atas
                            </option>
                          ))}
                          {minLevel !== null && !levels.some((r) => r.level === minLevel) ? (
                            <option value={minLevel}>level {minLevel} ke atas</option>
                          ) : null}
                        </select>
                        <select
                          value={cabangId ?? ''}
                          onChange={(e) => setAudPel((cur) => cur.map((x) => (x.key === key ? { ...x, cabangId: e.target.value || null } : x)))}
                          title="Cabang anggota pelayanan (Jemaat → cabang)"
                          className="bg-white border border-violet-200 rounded-full px-1.5 py-0.5 text-[11px] text-violet-800 max-w-[150px]"
                        >
                          <option value="">semua cabang</option>
                          {(allCabangQ.data ?? []).map((c) => (
                            <option key={c.id} value={c.id}>{c.nama}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          title="Tambah baris pelayanan ini untuk cabang / level lain"
                          onClick={() =>
                            setAudPel((cur) => [...cur, { key: Math.max(0, ...cur.map((x) => x.key)) + 1, id, minLevel, cabangId: null }])
                          }
                          className="w-4 h-4 rounded-full hover:bg-violet-200 flex items-center justify-center"
                          aria-label={`Tambah ${nama} untuk cabang lain`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setAudPel((cur) => cur.filter((x) => x.key !== key))}
                          className="w-4 h-4 rounded-full hover:bg-violet-200 flex items-center justify-center"
                          aria-label={`Hapus ${nama}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setAudPelOpen((v) => !v)}
                    disabled={!roleConfigReady}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-dashed border-neutral-300 text-xs font-medium text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
                  >
                    <Plus className="w-3 h-3" /> {audPel.length ? 'Tambah pelayanan' : 'Pilih pelayanan'}
                  </button>
                </div>
                {audPelOpen ? (
                  <div className="mt-2 max-h-48 overflow-y-auto border border-neutral-200 rounded-lg divide-y divide-neutral-100">
                    {(pelayananQ.data ?? [])
                      .filter((p) => p.isActive !== false)
                      .map((p) => {
                        const on = audPel.some((x) => x.id === p.id);
                        return (
                          <label key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-neutral-50">
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={() =>
                                setAudPel((cur) =>
                                  on
                                    ? cur.filter((x) => x.id !== p.id)
                                    : [...cur, { key: Math.max(0, ...cur.map((x) => x.key)) + 1, id: p.id, minLevel: null, cabangId: null }],
                                )
                              }
                              className="accent-brand-500"
                            />
                            {p.nama}
                          </label>
                        );
                      })}
                    {pelayananQ.isLoading ? <div className="px-3 py-2 text-xs text-neutral-500">Memuat pelayanan…</div> : null}
                  </div>
                ) : null}
              </div>
            </Section>

            {/* Section: Pembayaran */}
            <Section title="Pembayaran">
              <Field label="Tipe">
                <div className="flex gap-2">
                  <RadioCard
                    selected={values.tipeBayar === 'GRATIS'}
                    title="Gratis"
                    desc="Tidak ada pembayaran"
                    onClick={() => patch({ tipeBayar: 'GRATIS' })}
                  />
                  <RadioCard
                    selected={values.tipeBayar === 'NOMINAL_TETAP'}
                    title="Nominal Tetap"
                    desc="Admin tentukan jumlah wajib"
                    onClick={() => patch({ tipeBayar: 'NOMINAL_TETAP' })}
                  />
                  <RadioCard
                    selected={values.tipeBayar === 'NOMINAL_BEBAS'}
                    title="Sukarela"
                    desc="Jemaat tentukan, min opsional"
                    onClick={() => patch({ tipeBayar: 'NOMINAL_BEBAS' })}
                  />
                </div>
              </Field>
              {isPaid && (
                <>
                  <Field
                    label={needNominal ? 'Nominal (Rp)' : 'Nominal Minimum (opsional)'}
                    required={needNominal}
                  >
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={values.nominal ?? ''}
                      onChange={(e) => patch({ nominal: e.target.value })}
                      placeholder={showNominalOptional ? 'kosongkan kalau bebas' : '100000'}
                      className={inputCls}
                    />
                  </Field>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Field label="Nama Bank">
                      <input
                        value={values.bankNama ?? ''}
                        onChange={(e) => patch({ bankNama: e.target.value })}
                        placeholder="Mis. BCA"
                        className={inputCls}
                      />
                    </Field>
                    <Field label="Nomor Rekening">
                      <input
                        value={values.bankNomor ?? ''}
                        onChange={(e) => patch({ bankNomor: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                    <Field label="Atas Nama">
                      <input
                        value={values.bankAtasNama ?? ''}
                        onChange={(e) => patch({ bankAtasNama: e.target.value })}
                        className={inputCls}
                      />
                    </Field>
                  </div>
                  {!isEdit && (
                    <p className="text-xs text-neutral-500">
                      Upload gambar QRIS bisa dilakukan setelah event tersimpan, lewat halaman detail.
                    </p>
                  )}
                </>
              )}
            </Section>

            {/* Section: Quota & Tags */}
            <Section title="Quota & Tags">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Quota Peserta" helper="Kosongkan = tanpa batas.">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={values.quotaPeserta ?? ''}
                    onChange={(e) => patch({ quotaPeserta: e.target.value })}
                    className={inputCls}
                  />
                </Field>
                <Field label="Tags (CSV)" helper="Pisahkan dengan koma. Mis. youth, retreat, summer">
                  <input
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    className={inputCls}
                  />
                </Field>
              </div>
              <div className="mt-3">
                <Field
                  label="Grup sesi (opsional)"
                  helper="Isi kode yang sama di beberapa event (mis. 3 sesi Natal) → satu jemaat hanya bisa daftar di salah satunya. Kosongkan = tanpa batasan."
                >
                  <input
                    value={values.grupSesi ?? ''}
                    onChange={(e) => patch({ grupSesi: e.target.value })}
                    list="grup-sesi-options"
                    maxLength={80}
                    placeholder="mis. natal-profam-bandung-2026"
                    className={inputCls}
                  />
                  <datalist id="grup-sesi-options">
                    {(grupQ.data ?? []).map((g) => (
                      <option key={g.kode} value={g.kode}>
                        {g.events.map((e) => e.judul).join(' · ')}
                      </option>
                    ))}
                  </datalist>
                </Field>
                {grupKode && (
                  <p className="mt-1.5 text-xs text-neutral-600">
                    {grupLain.length ? (
                      <>
                        Satu grup dengan:{' '}
                        {grupLain.map((e, i) => (
                          <span key={e.id}>
                            {i ? ', ' : ''}
                            <strong>{e.judul}</strong>
                            {e.jamMulai ? ` (${e.jamMulai})` : ''}
                          </span>
                        ))}
                      </>
                    ) : (
                      <>Grup baru — isi kode yang sama persis (<code>{grupKode}</code>) di event sesi lainnya.</>
                    )}
                  </p>
                )}
              </div>
            </Section>

            {/* Batas pendaftaran online (2026-11) */}
            <Section title="Batas Pendaftaran Online" helper="Setelah batas ini peserta baru didaftarkan petugas di lokasi (walk-in).">
              <div className="flex items-center gap-2 text-sm text-neutral-700 flex-wrap">
                Ditutup
                <MinuteInput
                  value={values.registrasiTutupMenit}
                  placeholder="0"
                  min={-720}
                  max={10080}
                  onChange={(v) => patch({ registrasiTutupMenit: v })}
                />
                menit sebelum event dimulai
              </div>
              <p className="text-[11px] text-neutral-500 mt-1">
                Kosong / 0 = saat event dimulai (bawaan). 1440 = sehari sebelumnya. Negatif (mis. -30) = masih bisa daftar s.d.
                30 menit setelah event dimulai. Hitung mundur pendaftaran di app mengikuti batas ini. Pembatalan oleh peserta
                tetap dibuka sampai event dimulai.
              </p>
            </Section>

            {/* Kehadiran section */}
            <Section title="Kehadiran" helper="Aktifkan kalau event butuh absensi pada hari H.">
              <label className="flex items-start gap-2 cursor-pointer p-3 border border-neutral-200 rounded-lg hover:bg-neutral-50">
                <input
                  type="checkbox"
                  checked={!!values.butuhKehadiran}
                  onChange={(e) =>
                    patch({ butuhKehadiran: e.target.checked, ...(e.target.checked ? {} : { allowSelfCheckin: false }) })
                  }
                  className="w-4 h-4 accent-brand-500 mt-0.5"
                />
                <div>
                  <div className="text-sm font-medium text-neutral-900">
                    Event ini butuh kehadiran
                  </div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    Admin bisa scan QR kode jemaat di hari H untuk mark peserta sebagai HADIR.
                    Kalau tidak diaktifkan, lifecycle berhenti di DAFTAR / BAYAR — tidak ada absensi.
                  </div>
                </div>
              </label>
              <label
                className={`flex items-start gap-2 p-3 border border-neutral-200 rounded-lg mt-2 ${
                  values.butuhKehadiran ? 'cursor-pointer hover:bg-neutral-50' : 'opacity-50 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  checked={!!values.allowSelfCheckin}
                  disabled={!values.butuhKehadiran}
                  onChange={(e) => patch({ allowSelfCheckin: e.target.checked })}
                  className="w-4 h-4 accent-brand-500 mt-0.5"
                />
                <div>
                  <div className="text-sm font-medium text-neutral-900">Perbolehkan self check-in</div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    Peserta bisa check-in sendiri dari aplikasi (dirinya + keluarga yang terdaftar di event ini),
                    bawaan mulai 15 menit sebelum event sampai 30 menit setelah event selesai (bisa diatur di bawah). Event
                    berbayar: hanya peserta yang pembayarannya sudah terverifikasi.
                  </div>
                </div>
              </label>
              {/* Wajib daftar (2026-11): event dadakan → jemaat boleh langsung datang */}
              {(() => {
                const paid = values.tipeBayar === 'NOMINAL_TETAP' || (values.tipeBayar === 'NOMINAL_BEBAS' && Number(values.nominal || 0) > 0);
                const can = !!values.butuhKehadiran && !paid;
                return (
                  <label
                    className={`flex items-start gap-2 p-3 border border-neutral-200 rounded-lg mt-2 ${
                      can ? 'cursor-pointer hover:bg-neutral-50' : 'opacity-50 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={!can || values.wajibDaftar !== false}
                      disabled={!can}
                      onChange={(e) => patch({ wajibDaftar: e.target.checked })}
                      className="w-4 h-4 accent-brand-500 mt-0.5"
                    />
                    <div>
                      <div className="text-sm font-medium text-neutral-900">Wajib daftar sebelum hadir</div>
                      <div className="text-xs text-neutral-500 mt-0.5">
                        Matikan untuk event dadakan: jemaat boleh langsung datang tanpa daftar — <b>self check-in</b> di app (dirinya +
                        keluarga) dan <b>scan QR oleh usher</b> langsung mencatatnya hadir. Kuota tidak membatasi kehadiran; syarat peserta &
                        grup sesi tetap berlaku. Pendaftaran online tetap bisa dipakai.
                        {paid ? ' Tidak tersedia untuk event berbayar (wajib daftar & lunas).' : !values.butuhKehadiran ? ' Aktifkan "Event ini butuh kehadiran" dulu.' : ''}
                      </div>
                    </div>
                  </label>
                );
              })()}
              {/* Event anak (2026-12): point CKids otomatis saat check-in */}
              <div className="mt-2 p-3 border border-neutral-200 rounded-lg space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!values.isKidsEvent}
                    onChange={(e) => patch({ isKidsEvent: e.target.checked })}
                    className="w-4 h-4 accent-brand-500 mt-0.5"
                  />
                  <div>
                    <div className="text-sm font-medium text-neutral-900 flex items-center gap-1.5">
                      <Baby className="w-4 h-4 text-pink-600" /> Event anak (CKids)
                    </div>
                    <div className="text-xs text-neutral-500 mt-0.5">
                      Centang bila event ini untuk anak-anak. Yang bisa didaftarkan hanya anak sampai usia 13 tahun (orang tua
                      mendaftarkan anaknya dari Els App); orang dewasa akan ditolak, termasuk saat ditambahkan lewat Portal. Anak
                      yang hadir juga bisa mendapat hadiah point CKids (diatur di bawah).
                    </div>
                  </div>
                </label>
                {values.isKidsEvent ? (
                  <div className="pl-6 space-y-2">
                    <div className="flex items-center gap-2 text-sm text-neutral-700 flex-wrap">
                      Hadiah point
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={values.kidsPoint ?? ''}
                        placeholder="mis. 2"
                        onChange={(e) => patch({ kidsPoint: e.target.value })}
                        className="w-24 h-8 px-2 border border-neutral-300 rounded-md text-sm"
                      />
                      point untuk setiap anak yang hadir (sekali per event)
                    </div>
                    <div className="text-xs font-medium text-neutral-700">Kapan point diberikan? (boleh pilih lebih dari satu)</div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {KIDS_POINT_VIA.map((v) => {
                        const on = (values.kidsPointVia ?? []).includes(v);
                        return (
                          <label key={v} className="inline-flex items-center gap-1.5 text-sm text-neutral-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={(e) =>
                                patch({
                                  kidsPointVia: e.target.checked
                                    ? [...(values.kidsPointVia ?? []), v]
                                    : (values.kidsPointVia ?? []).filter((x) => x !== v),
                                })
                              }
                              className="w-4 h-4 accent-brand-500"
                            />
                            {KIDS_POINT_VIA_LABEL[v]}
                          </label>
                        );
                      })}
                    </div>
                    <div className="text-xs text-neutral-500">
                      Bila "orang tua mencatat kehadiran dari Els App" tidak dicentang, point belum masuk saat orang tua check-in —
                      orang tua mendapat pemberitahuan untuk membawa anaknya ke petugas, lalu point diberikan saat QR anak di-scan.
                      Isi 0 atau kosongkan hadiah point bila event anak ini tanpa point.
                      {!values.butuhKehadiran ? ' Nyalakan "Event ini butuh kehadiran" di atas supaya kehadiran anak bisa dicatat.' : ''}
                    </div>
                  </div>
                ) : null}
              </div>
              {values.butuhKehadiran && values.allowSelfCheckin ? (
                <div className="mt-2 p-3 border border-neutral-200 rounded-lg space-y-2">
                  <div className="text-sm font-medium text-neutral-900">Jam self check-in</div>
                  <div className="flex items-center gap-2 text-sm text-neutral-700 flex-wrap">
                    Dibuka
                    <MinuteInput value={values.checkinBukaMenit} placeholder="15" min={0} max={720} onChange={(v) => patch({ checkinBukaMenit: v })} />
                    menit sebelum event dimulai
                  </div>
                  <div className="flex items-center gap-2 text-sm text-neutral-700 flex-wrap">
                    Ditutup
                    <MinuteInput value={values.checkinTutupMenit} placeholder="30" min={0} max={720} onChange={(v) => patch({ checkinTutupMenit: v })} />
                    menit setelah event
                    <select
                      value={values.checkinTutupAcuan || ''}
                      onChange={(e) => patch({ checkinTutupAcuan: e.target.value as 'START' | '' })}
                      className="px-2 py-1 border border-neutral-300 rounded text-sm bg-white"
                    >
                      <option value="">selesai</option>
                      <option value="START">dimulai</option>
                    </select>
                  </div>
                  <p className="text-[11px] text-neutral-500">
                    Kosong = bawaan (15 menit sebelum mulai s.d. 30 menit setelah selesai). Peserta yang belum hadir dibatalkan
                    otomatis setelah self check-in ditutup (paling cepat saat event selesai). Els App ≤ 2.5.0 tetap menampilkan
                    jam bawaan — server menolak di luar jendela ini dengan pesan yang jelas.
                  </p>
                  <div className="text-sm font-medium text-neutral-900 pt-1">Lokasi self check-in</div>
                  <label className="flex items-center gap-2 text-sm text-neutral-700 cursor-pointer">
                    <input
                      type="radio"
                      checked={values.selfCheckinRadiusM === '' || values.selfCheckinRadiusM == null}
                      onChange={() => patch({ selfCheckinRadiusM: '' })}
                      className="accent-brand-500"
                    />
                    Di mana saja (tanpa cek lokasi)
                  </label>
                  <label className="flex items-center gap-2 text-sm text-neutral-700 cursor-pointer flex-wrap">
                    <input
                      type="radio"
                      checked={values.selfCheckinRadiusM !== '' && values.selfCheckinRadiusM != null}
                      onChange={() => patch({ selfCheckinRadiusM: 200 })}
                      className="accent-brand-500"
                    />
                    Dalam radius
                    <input
                      type="number"
                      min={10}
                      max={50000}
                      step={10}
                      disabled={values.selfCheckinRadiusM === '' || values.selfCheckinRadiusM == null}
                      value={values.selfCheckinRadiusM ?? ''}
                      onChange={(e) => patch({ selfCheckinRadiusM: e.target.value === '' ? 200 : Number(e.target.value) })}
                      className="w-24 px-2 py-1 border border-neutral-300 rounded text-sm disabled:bg-neutral-100"
                    />
                    meter dari titik lokasi
                  </label>
                  <p className="text-[11px] text-neutral-500">
                    Dengan radius, GPS HP peserta dicek. Di luar radius, peserta diarahkan ke usher untuk scan QR. Butuh
                    titik lokasi event (isi link Google Maps di bagian Lokasi) atau titik cabang.
                  </p>
                </div>
              ) : null}
              <label className="flex items-start gap-2 cursor-pointer p-3 border border-neutral-200 rounded-lg hover:bg-neutral-50 mt-2">
                <input
                  type="checkbox"
                  checked={values.allowReview !== false}
                  onChange={(e) => patch({ allowReview: e.target.checked })}
                  className="w-4 h-4 accent-brand-500 mt-0.5"
                />
                <div>
                  <div className="text-sm font-medium text-neutral-900">Rating & ulasan peserta</div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    Aktif = peserta bisa memberi rating & ulasan dari tiket di app (mulai event dimulai sampai 14 hari setelah
                    selesai). Nonaktif = kartu ulasan tidak muncul di app.
                  </div>
                </div>
              </label>
            </Section>

            <FormEmbedSection sourceType="EVENT" ctl={embedCtl} />

            {/* Syarat & role peserta */}
            <Section
              title="Syarat & Role Peserta"
              helper="Batasi siapa yang boleh mendaftar, dan beri role otomatis ke peserta."
            >
              {!roleConfigReady ? (
                <div className="flex items-center gap-2 text-xs text-neutral-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Memuat pengaturan role…
                </div>
              ) : (
                <>
                  <div className="p-3 border border-neutral-200 rounded-lg space-y-2">
                    <div className="text-sm font-medium text-neutral-900">Syarat pendaftaran</div>
                    <p className="text-[11px] text-neutral-500">
                      Jemaat harus punya role aktif yang cocok dengan <b>salah satu</b> baris. Sub-role / status
                      kosong = semua. Tanpa baris = terbuka untuk semua jemaat. Berlaku juga saat admin
                      mendaftarkan peserta.
                    </p>
                    {reqs.map((r, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <RoleTripleSelect
                          roles={rolesQ.data ?? []}
                          value={r}
                          optionalSub
                          onChange={(v) => setReqs((arr) => arr.map((x, j) => (j === i ? v : x)))}
                        />
                        <button
                          type="button"
                          onClick={() => setReqs((arr) => arr.filter((_, j) => j !== i))}
                          className="p-2 text-neutral-400 hover:text-red-600"
                          title="Hapus syarat"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setReqs((arr) => [...arr, EMPTY_TRIPLE])}
                      className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700"
                    >
                      <Plus className="w-3.5 h-3.5" /> Tambah syarat
                    </button>
                  </div>

                  <div className="p-3 border border-neutral-200 rounded-lg space-y-2">
                    <div className="text-sm font-medium text-neutral-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-brand-500" /> Role yang diberikan ke peserta
                    </div>
                    <p className="text-[11px] text-neutral-500">
                      Diberikan saat peserta {values.butuhKehadiran ? <b>HADIR (di-scan)</b> : <b>mendaftar</b>}
                      {values.butuhKehadiran ? '' : ' (event tanpa absensi)'}. Dicabut otomatis kalau peserta batal.
                      Kosongkan kalau tidak ada.
                    </p>
                    <RoleTripleSelect roles={rolesQ.data ?? []} value={grant} onChange={setGrant} />
                  </div>
                </>
              )}
            </Section>

            {/* Publish toggle */}
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={!!values.isPublished}
                onChange={(e) => patch({ isPublished: e.target.checked })}
                className="w-4 h-4 accent-brand-500"
              />
              <span className="text-sm text-neutral-700">Publish event sekarang</span>
            </label>
            {/* Push (2.5.2): hanya saat event baru dipublish (belum pernah dipublish sebelumnya). */}
            {values.isPublished && !(isEdit && (defaultValues as { isPublished?: boolean } | undefined)?.isPublished) ? (
              <label className="flex items-start gap-2 cursor-pointer ml-6 -mt-1">
                <input type="checkbox" checked={!!values.kirimPush} onChange={(e) => patch({ kirimPush: e.target.checked })} className="w-4 h-4 mt-0.5 accent-brand-500" />
                <span className="text-sm text-neutral-700">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    Kirim push notifikasi ke jemaat <AppVersionBadge compact />
                  </span>
                  <span className="block text-xs text-neutral-500">
                    Ke HP jemaat yang bisa melihat event ini (cabang event / audiens pelayanan), juga tercatat di lonceng app. Riwayatnya ada di Broadcast → Push Notifikasi.
                  </span>
                </span>
              </label>
            ) : null}
          </div>

          <div className="flex flex-wrap justify-end gap-2 px-4 sm:px-6 py-4 border-t border-neutral-100 bg-neutral-50 rounded-b-2xl">
            <button
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 rounded-lg"
            >
              Batal
            </button>
            <button
              onClick={handleSubmit}
              disabled={
                loading ||
                !values.judul ||
                !values.deskripsi ||
                !values.tanggalMulai ||
                (!!grant.roleId && !grant.subRoleId)
              }
              className="flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-500 hover:bg-brand-600 rounded-lg disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {isEdit ? 'Simpan' : 'Buat Event'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function RoleTripleSelect({
  roles,
  value,
  onChange,
  optionalSub,
}: {
  roles: RoleOption[];
  value: RoleTriple;
  onChange: (v: RoleTriple) => void;
  /** true = sub-role boleh kosong (semua sub-role). */
  optionalSub?: boolean;
}) {
  const role = roles.find((r) => r.id === value.roleId);
  const sub = role?.subRoles.find((s) => s.id === value.subRoleId);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1 min-w-0">
      <select
        value={value.roleId}
        onChange={(e) => onChange({ roleId: e.target.value, subRoleId: null, subRoleStatusId: null })}
        className={inputCls}
      >
        <option value="">— role —</option>
        {roles.map((r) => (
          <option key={r.id} value={r.id}>
            {r.nama}
          </option>
        ))}
      </select>
      <select
        value={value.subRoleId ?? ''}
        onChange={(e) => onChange({ ...value, subRoleId: e.target.value || null, subRoleStatusId: null })}
        disabled={!role}
        className={`${inputCls} disabled:opacity-50`}
      >
        <option value="">{optionalSub ? 'Semua sub-role' : '— sub-role —'}</option>
        {(role?.subRoles ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.nama}
          </option>
        ))}
      </select>
      <select
        value={value.subRoleStatusId ?? ''}
        onChange={(e) => onChange({ ...value, subRoleStatusId: e.target.value || null })}
        disabled={!sub || sub.statuses.length === 0}
        className={`${inputCls} disabled:opacity-50`}
      >
        <option value="">{optionalSub ? 'Semua status' : 'Tanpa status'}</option>
        {(sub?.statuses ?? []).map((st) => (
          <option key={st.id} value={st.id}>
            {st.nama}
          </option>
        ))}
      </select>
    </div>
  );
}

const inputCls =
  'w-full px-3 py-2 border border-neutral-300 rounded-lg outline-none focus:ring-2 focus:ring-brand-500 bg-white text-sm';

function Section({
  title,
  helper,
  children,
}: {
  title: string;
  helper?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wider text-neutral-500 font-semibold mb-2">
        {title}
      </div>
      {helper && <p className="text-xs text-neutral-500 mb-2">{helper}</p>}
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function Field({
  label,
  required,
  helper,
  children,
}: {
  label: string;
  required?: boolean;
  helper?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-neutral-700">
        {label}
        {required && <span className="text-red-500 ml-1">*</span>}
      </span>
      {helper && <span className="block text-[11px] text-neutral-500 mb-0.5">{helper}</span>}
      <div className="mt-1">{children}</div>
    </label>
  );
}

function RadioCard({
  selected,
  title,
  desc,
  onClick,
}: {
  selected: boolean;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 text-left p-2.5 rounded-lg border transition ${
        selected ? 'border-brand-500 bg-brand-50 text-brand-900' : 'border-neutral-200 hover:bg-neutral-50'
      }`}
    >
      <div className="text-sm font-medium">{title}</div>
      <div className="text-[11px] text-neutral-500 mt-0.5">{desc}</div>
    </button>
  );
}

/** '' / null / NaN → null (aturan bawaan); selain itu angka bulat. */
function numOrNull(v: number | string | null | undefined): number | null {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function MinuteInput({
  value,
  placeholder,
  min,
  max,
  onChange,
}: {
  value: number | string | null | undefined;
  placeholder: string;
  min: number;
  max: number;
  onChange: (v: number | '') => void;
}) {
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={5}
      value={value ?? ''}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
      className="w-24 px-2 py-1 border border-neutral-300 rounded text-sm"
    />
  );
}
