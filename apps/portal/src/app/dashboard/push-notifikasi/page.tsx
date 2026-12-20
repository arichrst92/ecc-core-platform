'use client';

/**
 * Broadcast → Push Notifikasi (2026-12). Kirim push ke HP jemaat (Els App 2.5.2+):
 * judul, isi (teks biasa), tujuan saat diketuk, gambar, penerima (saringan sama dengan Announcement), kirim
 * sekarang / jadwalkan, tes ke HP sendiri. Penerima juga mendapat notifikasi di
 * lonceng app. Riwayat: terkirim & dibuka (termasuk push dari Announcement).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { BellRing, ImagePlus, Loader2, Megaphone, Search, Send, Smartphone, X } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useDebounce } from '@/lib/use-debounce';
import { useMenuAccess } from '@/lib/use-menu-access';
import { AppVersionBadge } from '@/components/ui/app-version-badge';
import { ChipSelect, useJemaatSearch, useTargets } from '@/components/announcement/target-picker';

const TARGET_BASE = '/admin/push-notifikasi';

type Tujuan = 'BERANDA' | 'ANNOUNCEMENT' | 'IBADAH' | 'EVENT' | 'NEWS' | 'RENUNGAN' | 'TAUTAN';
type Audience = { audienceMode: 'ALL' | 'FILTER'; combine: 'OR' | 'AND'; cabangIds: string[]; areaIds: string[]; homecellIds: string[]; jemaatIds: string[] };
const EMPTY_AUD: Audience = { audienceMode: 'ALL', combine: 'OR', cabangIds: [], areaIds: [], homecellIds: [], jemaatIds: [] };
type Row = {
  id: string;
  judul: string;
  isi: string;
  tujuanJenis: Tujuan;
  tujuanLabel: string | null;
  penerimaLabel: string;
  jadwalAt: string | null;
  status: 'TERJADWAL' | 'MENGIRIM' | 'TERKIRIM' | 'DIBATALKAN' | 'GAGAL';
  jumlahJemaat: number;
  jumlahHp: number;
  terkirim: number;
  dibuka: number;
  sumber: 'PORTAL' | 'ANNOUNCEMENT' | 'EVENT' | 'KONTEN';
  dibuatOlehNama: string | null;
  createdAt: string;
  sentAt: string | null;
};
type Meta = { hpAktif: number; jemaatHp: number; bulanIni: number; rataDibuka: number | null };

const TUJUAN: { k: Tujuan; label: string }[] = [
  { k: 'BERANDA', label: 'Beranda' },
  { k: 'ANNOUNCEMENT', label: 'Announcement' },
  { k: 'IBADAH', label: 'Ibadah' },
  { k: 'EVENT', label: 'Event' },
  { k: 'NEWS', label: 'News' },
  { k: 'TAUTAN', label: 'Tautan' },
];
const STATUS: Record<Row['status'], { label: string; cls: string }> = {
  TERJADWAL: { label: 'Terjadwal', cls: 'bg-blue-50 text-blue-700' },
  MENGIRIM: { label: 'Mengirim…', cls: 'bg-amber-50 text-amber-700' },
  TERKIRIM: { label: 'Terkirim', cls: 'bg-emerald-50 text-emerald-700' },
  DIBATALKAN: { label: 'Dibatalkan', cls: 'bg-neutral-100 text-neutral-500' },
  GAGAL: { label: 'Gagal', cls: 'bg-red-50 text-red-700' },
};
const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? 'Gagal';
const API = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';

export default function PushNotifikasiPage() {
  const qc = useQueryClient();
  const canWrite = useMenuAccess('push-notifikasi', 'write');
  const list = useQuery({
    queryKey: ['push-notifikasi', 'list'],
    queryFn: async () => (await apiClient.get<{ data: Row[]; meta: Meta }>('/admin/push-notifikasi')).data,
    refetchInterval: (q) => ((q.state.data?.data ?? []).some((r) => r.status === 'MENGIRIM') ? 5000 : false),
  });
  const targets = useTargets('', TARGET_BASE);
  const jemaatSearch = useJemaatSearch(TARGET_BASE);
  const names = useRef(new Map<string, string>()).current;
  const cabangOpts = useMemo(() => (targets.data?.cabang ?? []).map((c) => ({ id: c.id, nama: c.nama })), [targets.data]);
  const areaOpts = useMemo(() => (targets.data?.areas ?? []).map((x) => ({ id: x.id, nama: x.nama, sub: x.cabang })), [targets.data]);
  const hcOpts = useMemo(() => (targets.data?.homecells ?? []).map((x) => ({ id: x.id, nama: x.nama, sub: [x.area, x.cabang].filter(Boolean).join(' · ') })), [targets.data]);

  // ---------------- form
  const [judul, setJudul] = useState('');
  const [isi, setIsi] = useState('');
  const [tujuan, setTujuan] = useState<Tujuan>('BERANDA');
  const [tujuanId, setTujuanId] = useState<string | null>(null);
  const [tujuanLabel, setTujuanLabel] = useState('');
  const [tujuanUrl, setTujuanUrl] = useState('https://');
  const [gambarMode, setGambarMode] = useState<'AUTO' | 'UPLOAD' | 'NONE'>('AUTO');
  const [gambarUrl, setGambarUrl] = useState<string | null>(null);
  const [aud, setAud] = useState<Audience>(EMPTY_AUD);
  const setA = <K extends keyof Audience>(k: K, v: Audience[K]) => setAud((x) => ({ ...x, [k]: v }));
  const [showSample, setShowSample] = useState(false);
  const [jadwal, setJadwal] = useState<'NOW' | 'LATER'>('NOW');
  const [jadwalAt, setJadwalAt] = useState('');
  const [confirm, setConfirm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const est = useQuery({
    queryKey: ['push-notifikasi', 'estimate', JSON.stringify(aud)],
    queryFn: async () =>
      (await apiClient.post<{ data: { jemaat: number; hp: number; jemaatHp: number; sample: { id: string; namaLengkap: string; cabang?: { nama: string } | null }[] } }>('/admin/push-notifikasi/estimate', { audience: aud })).data.data,
  });

  const payload = () => ({
    judul: judul.trim(),
    isi: isi.trim(),
    tujuanJenis: tujuan,
    tujuanId: ['ANNOUNCEMENT', 'EVENT', 'NEWS', 'IBADAH'].includes(tujuan) ? tujuanId : null,
    tujuanUrl: tujuan === 'TAUTAN' ? tujuanUrl.trim() : null,
    gambarMode,
    gambarUrl: gambarMode === 'UPLOAD' ? gambarUrl : null,
    audience: aud,
    jadwalAt: jadwal === 'LATER' && jadwalAt ? new Date(jadwalAt).toISOString() : null,
  });
  const reset = () => {
    setJudul('');
    setIsi('');
    setTujuan('BERANDA');
    setTujuanId(null);
    setTujuanLabel('');
    setGambarMode('AUTO');
    setGambarUrl(null);
    setJadwal('NOW');
    setJadwalAt('');
  };
  const send = useMutation({
    mutationFn: async () => (await apiClient.post<{ message: string }>('/admin/push-notifikasi', payload())).data,
    onSuccess: (r) => {
      toast.success(r.message ?? 'Push dikirim');
      setConfirm(false);
      reset();
      qc.invalidateQueries({ queryKey: ['push-notifikasi', 'list'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const test = useMutation({
    mutationFn: async () => (await apiClient.post<{ message: string }>('/admin/push-notifikasi/test', payload())).data,
    onSuccess: (r) => toast.success(r.message ?? 'Tes dikirim'),
    onError: (e) => toast.error(errMsg(e)),
  });
  const batal = useMutation({
    mutationFn: async (id: string) => apiClient.post(`/admin/push-notifikasi/${id}/batal`),
    onSuccess: () => {
      toast.success('Jadwal dibatalkan');
      qc.invalidateQueries({ queryKey: ['push-notifikasi', 'list'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const upload = useMutation({
    mutationFn: async (f: File) => {
      const fd = new FormData();
      fd.append('file', f);
      return (await apiClient.post<{ data: { url: string } }>('/admin/push-notifikasi/gambar', fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data.data.url;
    },
    onSuccess: (url) => {
      setGambarUrl(url);
      setGambarMode('UPLOAD');
    },
    onError: (e) => toast.error(errMsg(e)),
  });

  const needsPick = ['ANNOUNCEMENT', 'EVENT', 'NEWS', 'IBADAH'].includes(tujuan);
  const valid =
    judul.trim().length >= 3 &&
    isi.trim().length >= 3 &&
    (!needsPick || !!tujuanId) &&
    (tujuan !== 'TAUTAN' || /^https:\/\/\S+\.\S+/.test(tujuanUrl.trim())) &&
    (gambarMode !== 'UPLOAD' || !!gambarUrl) &&
    (jadwal === 'NOW' || !!jadwalAt);
  const previewImg = gambarMode === 'UPLOAD' && gambarUrl ? `${API}${gambarUrl}` : null;
  const m = list.data?.meta;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <BellRing className="w-6 h-6 text-brand-500 mt-0.5" />
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 flex flex-wrap items-center gap-2">
            Push Notifikasi <AppVersionBadge />
          </h1>
          <p className="text-sm text-neutral-500">Pesan singkat ke HP jemaat (Els App 2.5.2+), muncul walau app tertutup. Penerima juga mendapat notifikasi di lonceng app.</p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { k: 'HP aktif', v: m?.hpAktif?.toLocaleString('id-ID') },
          { k: 'Jemaat dengan push', v: m?.jemaatHp?.toLocaleString('id-ID') },
          { k: 'Push bulan ini', v: m?.bulanIni?.toLocaleString('id-ID') },
          { k: 'Rata-rata dibuka', v: m ? (m.rataDibuka == null ? '—' : `${m.rataDibuka}%`) : undefined },
        ].map((x) => (
          <div key={x.k} className="bg-white border border-neutral-200 rounded-xl p-3">
            <div className="text-2xl font-bold text-neutral-900">{x.v ?? '—'}</div>
            <div className="text-xs text-neutral-500">{x.k}</div>
          </div>
        ))}
      </div>

      {canWrite ? (
        <div className="grid lg:grid-cols-[1fr_280px] gap-4">
          <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-4">
            <Field label="Judul" hint={`${judul.length}/60`}>
              <input value={judul} onChange={(e) => setJudul(e.target.value.slice(0, 60))} placeholder="mis. Ibadah Natal 24 Des" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" />
            </Field>
            <Field label="Isi" hint={`${isi.length}/180 · teks biasa (push tidak bisa berformat)`}>
              <textarea value={isi} onChange={(e) => setIsi(e.target.value.slice(0, 180))} rows={3} placeholder="Pesan singkat yang tampil di HP" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" />
            </Field>
            <Field label="Saat diketuk, buka">
              <Seg
                items={TUJUAN}
                value={tujuan}
                onChange={(v) => {
                  setTujuan(v);
                  setTujuanId(null);
                  setTujuanLabel('');
                }}
              />
              {needsPick ? (
                <TujuanPicker jenis={tujuan as 'ANNOUNCEMENT' | 'EVENT' | 'NEWS' | 'IBADAH'} label={tujuanLabel} onPick={(id, label) => (setTujuanId(id), setTujuanLabel(label))} />
              ) : tujuan === 'TAUTAN' ? (
                <input value={tujuanUrl} onChange={(e) => setTujuanUrl(e.target.value)} placeholder="https://…" className="mt-2 w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" />
              ) : null}
            </Field>
            <Field label="Gambar" hint="Android langsung; iPhone di Els App 2.5.2">
              <Seg
                items={[
                  { k: 'AUTO', label: 'Otomatis dari tujuan' },
                  { k: 'UPLOAD', label: 'Unggah sendiri' },
                  { k: 'NONE', label: 'Tanpa gambar' },
                ]}
                value={gambarMode}
                onChange={(v) => (v === 'UPLOAD' && !gambarUrl ? fileRef.current?.click() : setGambarMode(v))}
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload.mutate(f);
                  e.target.value = '';
                }}
              />
              {gambarMode === 'UPLOAD' ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {upload.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : previewImg ? <img src={previewImg} alt="" className="h-14 rounded-md border border-neutral-200" /> : null}
                  <button onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-300">
                    <ImagePlus className="w-3.5 h-3.5" /> Ganti gambar
                  </button>
                  <span className="text-neutral-500">Dipotong 2:1 (1280×640).</span>
                </div>
              ) : null}
            </Field>
            <Field label="Penerima" hint="sama dengan Announcement · hanya pemakai Els App (tamu tidak bisa menerima push)">
              <div className="flex flex-wrap items-center gap-2">
                <Seg
                  items={[
                    { k: 'ALL', label: 'Semua pemakai Els App' },
                    { k: 'FILTER', label: 'Saring' },
                  ]}
                  value={aud.audienceMode}
                  onChange={(v) => setA('audienceMode', v as Audience['audienceMode'])}
                />
                {aud.audienceMode === 'FILTER' ? (
                  <>
                    <span className="text-xs text-neutral-500">Cara gabung:</span>
                    <Seg
                      items={[
                        { k: 'OR', label: 'Salah satu (OR)' },
                        { k: 'AND', label: 'Semua (AND)' },
                      ]}
                      value={aud.combine}
                      onChange={(v) => setA('combine', v as Audience['combine'])}
                    />
                  </>
                ) : null}
              </div>
              {aud.audienceMode === 'FILTER' ? (
                <div className="border-t border-neutral-100 pt-2 mt-2">
                  <p className="text-xs text-neutral-500 mb-1">
                    {aud.combine === 'OR' ? 'Penerima = siapa pun yang cocok dengan salah satu saringan.' : 'Penerima = hanya jemaat yang cocok dengan semua saringan yang diisi.'}
                  </p>
                  <ChipSelect label="Cabang" options={cabangOpts} selected={aud.cabangIds} onChange={(v) => setA('cabangIds', v)} placeholder="Pilih cabang" names={names} />
                  <ChipSelect label="Area" options={areaOpts} selected={aud.areaIds} onChange={(v) => setA('areaIds', v)} placeholder="Pilih area" names={names} />
                  <ChipSelect label="Homecell" options={hcOpts} selected={aud.homecellIds} onChange={(v) => setA('homecellIds', v)} placeholder="Pilih homecell" names={names} />
                  <ChipSelect
                    label="Jemaat"
                    options={jemaatSearch.options}
                    selected={aud.jemaatIds}
                    onChange={(v) => setA('jemaatIds', v)}
                    placeholder="Cari nama"
                    onSearch={jemaatSearch.setQ}
                    loading={jemaatSearch.loading}
                    names={names}
                  />
                </div>
              ) : null}
              <div className="grid grid-cols-3 gap-2 mt-3">
                {(
                  [
                    ['Penerima (lonceng)', est.data?.jemaat],
                    ['Punya push aktif', est.data?.jemaatHp],
                    ['HP', est.data?.hp],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label} className="bg-neutral-50 rounded-lg px-2.5 py-2 min-w-0">
                    <div className="text-[11px] text-neutral-500 truncate">{label}</div>
                    <div className="text-lg font-bold text-neutral-900">{est.isFetching && v === undefined ? '…' : (v ?? 0).toLocaleString('id-ID')}</div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-neutral-500 mt-1.5">Jemaat yang mematikan kategori &quot;Pengumuman&quot; di app tidak menerima push (tetap tercatat di lonceng).</p>
              {est.data && est.data.jemaat > 0 ? (
                <div className="mt-1.5">
                  <button type="button" onClick={() => setShowSample((x) => !x)} className="text-xs font-semibold text-brand-600 hover:underline">
                    {showSample ? 'Sembunyikan daftar' : `Lihat daftar penerima${est.data.jemaat > est.data.sample.length ? ` (${est.data.sample.length} pertama)` : ''}`}
                  </button>
                  {showSample ? (
                    <div className="mt-1 max-h-40 overflow-y-auto border border-neutral-200 rounded-lg divide-y divide-neutral-100 text-xs">
                      {est.data.sample.map((p) => (
                        <div key={p.id} className="px-2.5 py-1.5 flex">
                          <span className="flex-1 truncate">{p.namaLengkap}</span>
                          <span className="text-neutral-500 ml-2 shrink-0 max-w-[40%] truncate">{p.cabang?.nama}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </Field>
            <Field label="Waktu kirim">
              <Seg
                items={[
                  { k: 'NOW', label: 'Sekarang' },
                  { k: 'LATER', label: 'Jadwalkan…' },
                ]}
                value={jadwal}
                onChange={setJadwal}
              />
              {jadwal === 'LATER' ? <input type="datetime-local" value={jadwalAt} onChange={(e) => setJadwalAt(e.target.value)} className="mt-2 px-3 py-2 border border-neutral-300 rounded-lg text-sm" /> : null}
            </Field>
            <div className="flex flex-wrap gap-2 justify-end">
              <button disabled={!valid || test.isPending} onClick={() => test.mutate()} className="h-9 px-3 rounded-lg border border-neutral-300 text-sm disabled:opacity-40 inline-flex items-center gap-1.5">
                {test.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Smartphone className="w-4 h-4" />} Kirim tes ke HP saya
              </button>
              <button disabled={!valid} onClick={() => setConfirm(true)} className="h-9 px-4 rounded-lg bg-brand-500 text-white text-sm font-semibold disabled:opacity-40 inline-flex items-center gap-1.5">
                <Send className="w-4 h-4" /> {jadwal === 'LATER' ? 'Jadwalkan' : `Kirim ke ${est.data?.hp?.toLocaleString('id-ID') ?? '…'} HP`}
              </button>
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold text-neutral-600 mb-2">Pratinjau layar kunci</div>
            <div className="rounded-[28px] bg-neutral-900 p-2">
              <div className="rounded-[22px] px-2 pt-6 pb-16" style={{ background: 'linear-gradient(170deg,#3b2a1f,#1c1410 60%,#120c09)' }}>
                <div className="text-center text-white/80 text-[11px]">{new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
                <div className="text-center text-white text-4xl font-light">{new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</div>
                <div className="mt-4 rounded-2xl bg-white/90 p-2.5 flex gap-2">
                  <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shrink-0">
                    <Megaphone className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex text-[10px] text-neutral-500">
                      <span className="flex-1 font-semibold">ELS APP</span>
                      <span>sekarang</span>
                    </div>
                    <div className="text-xs font-semibold text-neutral-900 truncate">{judul || 'Judul push'}</div>
                    <div className="text-[11px] text-neutral-700 line-clamp-3 break-words">{isi || 'Isi pesan tampil di sini.'}</div>
                    {previewImg ? <img src={previewImg} alt="" className="mt-1.5 rounded-lg w-full aspect-[2/1] object-cover" /> : null}
                  </div>
                </div>
              </div>
            </div>
            <p className="text-[11px] text-neutral-500 mt-2">
              Announcement juga bisa dikirim sebagai push lewat centang <b>Kirim juga sebagai push</b> di form-nya; riwayatnya ikut tampil di bawah.
            </p>
          </div>
        </div>
      ) : null}

      <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="bg-neutral-50 text-neutral-500 text-xs">
            <tr>
              <th className="text-left px-3 py-2">Riwayat</th>
              <th className="text-left px-3 py-2">Penerima</th>
              <th className="text-left px-3 py-2">Tujuan</th>
              <th className="px-3 py-2">HP</th>
              <th className="px-3 py-2">Dibuka</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading ? (
              <tr>
                <td colSpan={6} className="py-8 text-center">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" />
                </td>
              </tr>
            ) : (list.data?.data ?? []).length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-neutral-400">Belum ada push.</td>
              </tr>
            ) : (
              list.data!.data.map((r) => (
                <tr key={r.id} className="border-t border-neutral-100 align-top">
                  <td className="px-3 py-2.5 max-w-[300px]">
                    <div className="font-semibold text-neutral-900 truncate">{r.judul}</div>
                    <div className="text-xs text-neutral-500 truncate">
                      {r.sumber === 'ANNOUNCEMENT' ? 'dari Announcement' : r.sumber === 'EVENT' ? `event dipublish${r.dibuatOlehNama ? ` oleh ${r.dibuatOlehNama}` : ''}` : r.sumber === 'KONTEN' ? `renungan / news terbit${r.dibuatOlehNama ? ` oleh ${r.dibuatOlehNama}` : ''}` : r.dibuatOlehNama ? `oleh ${r.dibuatOlehNama}` : 'Portal'} ·{' '}
                      {r.status === 'TERJADWAL' && r.jadwalAt ? `dijadwalkan ${fmt(r.jadwalAt)}` : fmt(r.sentAt ?? r.createdAt)}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-xs max-w-[220px]">
                    <div className="truncate">{r.sumber === 'ANNOUNCEMENT' ? 'Penerima announcement' : r.penerimaLabel}</div>
                  </td>
                  <td className="px-3 py-2.5 text-xs max-w-[200px]">
                    <div className="truncate">{TUJUAN.find((t) => t.k === r.tujuanJenis)?.label ?? (r.tujuanJenis === 'RENUNGAN' ? 'Renungan' : r.tujuanJenis)}</div>
                    {r.tujuanLabel && r.tujuanJenis !== 'BERANDA' ? <div className="text-neutral-500 truncate">{r.tujuanLabel}</div> : null}
                  </td>
                  <td className="px-3 py-2.5 text-center">{r.status === 'TERKIRIM' ? r.terkirim.toLocaleString('id-ID') : `±${r.jumlahHp.toLocaleString('id-ID')}`}</td>
                  <td className="px-3 py-2.5 text-center">
                    {r.status === 'TERKIRIM' ? (
                      <>
                        {r.dibuka.toLocaleString('id-ID')}
                        {r.terkirim ? <span className="text-xs text-neutral-500"> ({Math.round((r.dibuka / r.terkirim) * 100)}%)</span> : null}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                    {r.status === 'TERJADWAL' && canWrite ? (
                      <button onClick={() => batal.mutate(r.id)} className="ml-1.5 text-xs text-red-600 hover:underline">
                        Batalkan
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {confirm ? (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !send.isPending && setConfirm(false)}>
          <div className="bg-white rounded-xl p-5 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-neutral-900">{jadwal === 'LATER' ? 'Jadwalkan push?' : 'Kirim push sekarang?'}</h3>
            <ul className="text-sm text-neutral-700 mt-2 space-y-1">
              <li>
                • <b>{judul}</b>
              </li>
              <li>• Ke ±{est.data?.hp?.toLocaleString('id-ID') ?? '…'} HP ({aud.audienceMode === 'ALL' ? 'semua pemakai Els App' : 'penerima tersaring'})</li>
              <li>• Lonceng app: {est.data?.jemaat?.toLocaleString('id-ID') ?? '…'} jemaat</li>
              {jadwal === 'LATER' && jadwalAt ? <li>• Dikirim: {fmt(new Date(jadwalAt).toISOString())}</li> : null}
            </ul>
            <p className="text-xs text-neutral-500 mt-2">Push yang sudah terkirim tidak bisa ditarik kembali.</p>
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setConfirm(false)} disabled={send.isPending} className="h-9 px-4 rounded-lg text-sm hover:bg-neutral-100">
                Batal
              </button>
              <button onClick={() => send.mutate()} disabled={send.isPending} className="h-9 px-4 rounded-lg bg-brand-500 text-white text-sm font-semibold inline-flex items-center gap-1.5">
                {send.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {jadwal === 'LATER' ? 'Jadwalkan' : 'Kirim'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-2 mb-1.5">
        <span className="text-xs font-semibold text-neutral-700">{label}</span>
        {hint ? <span className="text-[11px] text-neutral-400">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function Seg<K extends string>({ items, value, onChange }: { items: { k: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((i) => (
        <Chip key={i.k} on={value === i.k} onClick={() => onChange(i.k)}>
          {i.label}
        </Chip>
      ))}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-3 py-1.5 rounded-full border text-xs ${on ? 'bg-brand-500 border-brand-500 text-white font-semibold' : 'bg-white border-neutral-300 text-neutral-700 hover:bg-neutral-50'}`}
    >
      {children}
    </button>
  );
}

function TujuanPicker({ jenis, label, onPick }: { jenis: 'ANNOUNCEMENT' | 'EVENT' | 'NEWS' | 'IBADAH'; label: string; onPick: (id: string, label: string) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(!label);
  const dq = useDebounce(q, 300);
  useEffect(() => setOpen(!label), [label, jenis]);
  const r = useQuery({
    queryKey: ['push-notifikasi', 'tujuan', jenis, dq],
    enabled: open,
    queryFn: async () => (await apiClient.get<{ data: { id: string; label: string; sub: string | null }[] }>('/admin/push-notifikasi/tujuan', { params: { jenis, q: dq || undefined } })).data.data,
  });
  const items = useMemo(() => r.data ?? [], [r.data]);
  if (!open && label)
    return (
      <div className="mt-2 flex items-center gap-2 px-3 py-2 rounded-lg bg-brand-50 border border-brand-200 text-sm">
        <span className="flex-1 min-w-0 truncate">{label}</span>
        <button onClick={() => setOpen(true)} className="text-xs text-brand-700 hover:underline">
          Ganti
        </button>
      </div>
    );
  return (
    <div className="mt-2 border border-neutral-200 rounded-lg">
      <div className="flex items-center gap-2 px-2 border-b border-neutral-100">
        <Search className="w-4 h-4 text-neutral-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Cari ${jenis.toLowerCase()}`} className="flex-1 py-2 text-sm outline-none" />
        {label ? (
          <button onClick={() => setOpen(false)}>
            <X className="w-4 h-4 text-neutral-400" />
          </button>
        ) : null}
      </div>
      <div className="max-h-48 overflow-y-auto divide-y divide-neutral-100">
        {r.isLoading ? (
          <div className="py-4 text-center">
            <Loader2 className="w-4 h-4 animate-spin mx-auto text-neutral-400" />
          </div>
        ) : items.length === 0 ? (
          <div className="py-4 text-center text-xs text-neutral-400">Tidak ditemukan.</div>
        ) : (
          items.map((i) => (
            <button key={i.id} onClick={() => onPick(i.id, i.label)} className="w-full text-left px-3 py-2 hover:bg-brand-50 flex items-center gap-2">
              <span className="flex-1 min-w-0 truncate text-sm">{i.label}</span>
              {i.sub ? <span className="text-[11px] text-neutral-500 truncate max-w-[40%]">{i.sub}</span> : null}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
