'use client';

/**
 * People → Kabar Jemaat (2026-12). Kabar sakit / duka / melahirkan dari Els App.
 * Kabar dengan homecell otomatis dikirim ke pastor zona, PIC zona, pemimpin &
 * anggota homecell; tanpa homecell → masuk ke sini untuk diteruskan admin.
 * Data sensitif: hanya Role Access menu Kabar Jemaat. Tidak masuk laporan / Elsa.
 */
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Baby, BedDouble, Flower2, Hand, HeartPulse, Home, Loader2, Lock, MapPin, Megaphone, MessageCircle, Search, Send, X } from 'lucide-react';
import { PersonaTabs } from '@/components/ui/persona-tabs';
import { AppVersionBadge } from '@/components/ui/app-version-badge';
import { apiClient } from '@/lib/api-client';
import { useDebounce } from '@/lib/use-debounce';
import { useMenuAccess } from '@/lib/use-menu-access';

type Row = {
  id: string;
  pelapor: { id: string; namaLengkap: string };
  jenis: string;
  jenisLabel: string;
  untuk: string;
  homecell: string | null;
  zona: string | null;
  cabang: string | null;
  ringkasan: string;
  status: Status;
  jumlahDoa: number;
  createdAt: string;
};
type Status = 'BARU' | 'DIDOAKAN' | 'DIKUNJUNGI' | 'DITUTUP';
type Detail = {
  id: string;
  jenis: string;
  jenisLabel: string;
  sejak: string;
  keterangan: string;
  pelapor: { id: string; nama: string } | null;
  untuk: { nama: string; relasi: string | null } | null;
  bersediaDikunjungi: boolean;
  lokasi: string | null;
  waNumber: string | null;
  infoHomecell: boolean;
  status: Status;
  homecell: { nama: string; zona: string } | null;
  cabang: string | null;
  tanpaHomecell: boolean;
  createdAt: string;
  /** Tutup otomatis (2026-12). */
  autoTutupAt?: string | null;
  autoTutupHari?: number;
  ditutupOtomatis?: boolean;
  penerima: { jemaatId: string; nama: string; peranLabel: string; dibaca: boolean }[];
  anggotaDiberitahu: number;
  timeline: { id: string; jenis: string; isi: string | null; oleh: string | null; at: string }[];
  doa: { jumlah: number };
  bisa: { tindak: boolean; tutup: boolean };
};

const STATUS: Record<Status, { label: string; cls: string }> = {
  BARU: { label: 'Baru', cls: 'bg-amber-50 text-amber-700' },
  DIDOAKAN: { label: 'Didoakan', cls: 'bg-sky-50 text-sky-700' },
  DIKUNJUNGI: { label: 'Dikunjungi', cls: 'bg-brand-50 text-brand-700' },
  DITUTUP: { label: 'Ditutup', cls: 'bg-neutral-100 text-neutral-500' },
};
const JENIS_ICON: Record<string, typeof BedDouble> = { SAKIT: BedDouble, DUKA: Flower2, MELAHIRKAN: Baby, LAINNYA: MessageCircle };
const TL_LABEL: Record<string, string> = { DIDOAKAN: 'Didoakan', DIKUNJUNGI: 'Dikunjungi', CATATAN: 'Catatan', DITERUSKAN: 'Diteruskan', DITUTUP: 'Ditutup', DIPERPANJANG: 'Diperpanjang' };
const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtTgl = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? 'Gagal';

export default function KabarJemaatPage() {
  const [tab, setTab] = useState<'DIBUKA' | 'TANPA_HC' | 'DITUTUP'>('DIBUKA');
  const [q, setQ] = useState('');
  const dq = useDebounce(q, 300);
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['kabar-jemaat', 'list', tab, dq],
    queryFn: async () =>
      (await apiClient.get<{ data: Row[]; meta: { ringkasan: { baru: number; dibuka: number; tanpaHc: number; ditutupBulan: number } } }>('/admin/kabar-jemaat', { params: { tab, q: dq || undefined } })).data,
  });
  const r = list.data?.meta.ringkasan;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <HeartPulse className="w-6 h-6 text-brand-500 mt-0.5" />
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 flex flex-wrap items-center gap-2">
            Kabar Jemaat <AppVersionBadge />
          </h1>
          <p className="text-sm text-neutral-500">
            Kabar sakit, duka, dan melahirkan dari Els App. Kabar dengan homecell otomatis sampai ke pastor zona, PIC zona, pemimpin &amp; anggota homecell; kabar tanpa homecell masuk ke sini untuk diteruskan.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { k: 'Baru — belum ditindaklanjuti', v: r?.baru },
          { k: 'Dibuka', v: r?.dibuka },
          { k: 'Tanpa homecell (ke admin)', v: r?.tanpaHc },
          { k: 'Ditutup bulan ini', v: r?.ditutupBulan },
        ].map((x) => (
          <div key={x.k} className="bg-white border border-neutral-200 rounded-xl p-3">
            <div className="text-2xl font-bold text-neutral-900">{x.v ?? '—'}</div>
            <div className="text-xs text-neutral-500">{x.k}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <PersonaTabs
          value={tab}
          onChange={setTab}
          items={[
            { key: 'DIBUKA', label: 'Dibuka', Icon: Megaphone, badge: r?.dibuka },
            { key: 'TANPA_HC', label: 'Tanpa homecell', Icon: Home, badge: r?.tanpaHc, warn: true },
            { key: 'DITUTUP', label: 'Ditutup', Icon: Lock },
          ]}
        />
        <div className="flex items-center gap-2 bg-white border border-neutral-300 rounded-lg px-3 w-full sm:w-64">
          <Search className="w-4 h-4 text-neutral-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama pelapor" className="flex-1 py-2 text-sm outline-none" />
        </div>
      </div>
      <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="bg-neutral-50 text-neutral-500 text-xs">
            <tr>
              <th className="text-left px-3 py-2">Jemaat</th>
              <th className="text-left px-3 py-2">Jenis</th>
              <th className="text-left px-3 py-2">Untuk</th>
              <th className="text-left px-3 py-2">Zona / homecell</th>
              <th className="text-left px-3 py-2">Status</th>
              <th className="text-left px-3 py-2">Masuk</th>
            </tr>
          </thead>
          <tbody>
            {list.isLoading ? (
              <tr>
                <td colSpan={6} className="py-10 text-center">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" />
                </td>
              </tr>
            ) : (list.data?.data ?? []).length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-neutral-400">Belum ada kabar.</td>
              </tr>
            ) : (
              list.data!.data.map((x) => (
                <tr key={x.id} onClick={() => setOpen(x.id)} className="border-t border-neutral-100 hover:bg-brand-50/40 cursor-pointer">
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-neutral-900 truncate max-w-[220px]">{x.pelapor.namaLengkap}</div>
                    <div className="text-xs text-neutral-500 truncate max-w-[260px]">{x.ringkasan}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{x.jenisLabel}</td>
                  <td className="px-3 py-2.5 max-w-[180px] truncate">{x.untuk}</td>
                  <td className="px-3 py-2.5">
                    {x.homecell ? (
                      <span className="text-xs">
                        {x.zona} · {x.homecell}
                      </span>
                    ) : (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">Tanpa homecell</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS[x.status].cls}`}>{STATUS[x.status].label}</span>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-xs text-neutral-500">{fmt(x.createdAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-neutral-500 flex items-center gap-1">
        <Lock className="w-3.5 h-3.5" /> Data sensitif — hanya Role Access menu Kabar Jemaat. Tidak tampil di laporan umum maupun Elsa.
      </p>
      {open ? <DetailDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function DetailDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const canWrite = useMenuAccess('kabar-jemaat', 'write');
  const det = useQuery({ queryKey: ['kabar-jemaat', 'detail', id], queryFn: async () => (await apiClient.get<{ data: Detail }>(`/admin/kabar-jemaat/${id}`)).data.data });
  const [catatan, setCatatan] = useState('');
  const [cari, setCari] = useState('');
  const dCari = useDebounce(cari, 300);
  const d = det.data;
  const kand = useQuery({
    queryKey: ['kabar-jemaat', 'kandidat', dCari],
    enabled: !!d && canWrite && d.status !== 'DITUTUP',
    queryFn: async () => (await apiClient.get<{ data: { id: string; nama: string; ket: string }[] }>('/admin/kabar-jemaat/kandidat', { params: { q: dCari || undefined } })).data.data,
  });
  const done = (msg: string) => {
    toast.success(msg);
    setCatatan('');
    qc.invalidateQueries({ queryKey: ['kabar-jemaat'] });
  };
  const tindak = useMutation({
    mutationFn: (aksi: 'DIDOAKAN' | 'DIKUNJUNGI' | 'CATATAN') => apiClient.post(`/admin/kabar-jemaat/${id}/tindak`, { aksi, catatan: catatan.trim() || null }),
    onSuccess: () => done('Tindak lanjut dicatat — pelapor diberi tahu'),
    onError: (e) => toast.error(errMsg(e)),
  });
  const teruskan = useMutation({
    mutationFn: (jemaatId: string) => apiClient.post(`/admin/kabar-jemaat/${id}/teruskan`, { jemaatId }),
    onSuccess: () => done('Kabar diteruskan'),
    onError: (e) => toast.error(errMsg(e)),
  });
  const tutup = useMutation({
    mutationFn: () => apiClient.post(`/admin/kabar-jemaat/${id}/tutup`, { catatan: catatan.trim() || null }),
    onSuccess: () => done('Kabar ditutup'),
    onError: (e) => toast.error(errMsg(e)),
  });
  const perpanjang = useMutation({
    mutationFn: () => apiClient.post(`/admin/kabar-jemaat/${id}/perpanjang`),
    onSuccess: () => done('Kabar diperpanjang'),
    onError: (e) => toast.error(errMsg(e)),
  });
  const Icon = d ? JENIS_ICON[d.jenis] ?? MessageCircle : MessageCircle;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="w-full max-w-xl h-full bg-white shadow-xl overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b border-neutral-100 px-4 py-3 flex items-center gap-2 z-10">
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-neutral-900 truncate">{d?.pelapor?.nama ?? 'Memuat…'}</div>
            {d ? <div className="text-xs text-neutral-500 truncate">{[d.cabang, d.homecell ? `${d.homecell.zona} · ${d.homecell.nama}` : 'belum punya homecell'].filter(Boolean).join(' · ')}</div> : null}
          </div>
          {d ? <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS[d.status].cls}`}>{STATUS[d.status].label}</span> : null}
          <button onClick={onClose} className="p-1.5 rounded hover:bg-neutral-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        {!d ? (
          <div className="py-16 text-center">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" />
          </div>
        ) : (
          <div className="p-4 space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 border border-brand-200">
                <Icon className="w-3.5 h-3.5" /> {d.jenisLabel} · sejak {fmtTgl(d.sejak)}
              </span>
              <span className="text-xs text-neutral-500">untuk {d.untuk ? `${d.untuk.nama}${d.untuk.relasi ? ` (${d.untuk.relasi})` : ''}` : 'diri sendiri'}</span>
              {d.pelapor ? (
                <Link href={`/dashboard/jemaat/${d.pelapor.id}`} className="text-xs text-brand-600 hover:underline">
                  Profil jemaat
                </Link>
              ) : null}
            </div>
            <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 whitespace-pre-wrap break-words">{d.keterangan}</div>
            {d.bersediaDikunjungi ? (
              <div className="flex items-start gap-1.5 text-sm">
                <MapPin className="w-4 h-4 text-brand-600 mt-0.5" /> Bersedia dikunjungi{d.lokasi ? ` · ${d.lokasi}` : ''}
              </div>
            ) : null}
            {d.waNumber ? (
              <a href={`https://wa.me/${d.waNumber}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-600 text-white">
                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp pelapor
              </a>
            ) : null}
            <div>
              <div className="text-xs font-semibold text-neutral-500 mb-1">Penerima</div>
              {d.penerima.length ? (
                <ul className="text-sm space-y-0.5">
                  {d.penerima.map((p) => (
                    <li key={p.jemaatId} className="flex flex-wrap items-center gap-x-2">
                      <span className="truncate max-w-full">{p.nama}</span>
                      <span className="text-xs text-neutral-500">· {p.peranLabel}</span>
                      {p.dibaca ? <span className="text-[10px] text-emerald-700">dibaca</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-amber-700">Belum ada pendamping — teruskan ke pastor di bawah.</p>
              )}
              <p className="text-xs text-neutral-500 mt-1">
                {d.infoHomecell ? `${d.anggotaDiberitahu} anggota homecell diberi tahu` : 'Anggota homecell tidak diberi tahu (dipilih pelapor)'} · {d.doa.jumlah} mendoakan
              </p>
            </div>
            {d.status !== 'DITUTUP' && d.autoTutupAt ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex flex-wrap items-center gap-2">
                <span className="flex-1 min-w-[200px]">
                  Ditutup otomatis <b>{fmt(d.autoTutupAt)}</b> bila tidak ada tindak lanjut ({d.autoTutupHari ?? 30} hari sejak kegiatan terakhir; pengingat ke keluarga &amp;
                  pendamping 3 hari sebelumnya).
                </span>
                {canWrite ? (
                  <button onClick={() => perpanjang.mutate()} disabled={perpanjang.isPending} className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-amber-800 font-semibold disabled:opacity-50">
                    Perpanjang
                  </button>
                ) : null}
              </div>
            ) : null}
            {d.status === 'DITUTUP' && d.ditutupOtomatis ? (
              <p className="text-xs text-neutral-500">Ditutup otomatis — {d.autoTutupHari ?? 30} hari tanpa tindak lanjut.</p>
            ) : null}
            <div>
              <div className="text-xs font-semibold text-neutral-500 mb-1">Linimasa</div>
              <ol className="space-y-2">
                <li className="text-xs text-neutral-600">• Kabar masuk {fmt(d.createdAt)}</li>
                {d.timeline.map((t) => (
                  <li key={t.id} className="text-xs text-neutral-700">
                    • <b>{TL_LABEL[t.jenis] ?? t.jenis}</b> — {t.oleh ?? 'Admin'} · {fmt(t.at)}
                    {t.isi ? <div className="ml-3 mt-0.5 text-neutral-600 whitespace-pre-wrap">{t.isi}</div> : null}
                  </li>
                ))}
              </ol>
            </div>
            {canWrite && d.status !== 'DITUTUP' ? (
              <div className="border-t border-neutral-100 pt-3 space-y-3">
                <div>
                  <div className="text-xs font-semibold text-neutral-500 mb-1">Teruskan ke pendamping</div>
                  <div className="flex items-center gap-2 border border-neutral-300 rounded-lg px-2">
                    <Search className="w-4 h-4 text-neutral-400" />
                    <input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari pastor / jemaat" className="flex-1 py-1.5 text-sm outline-none" />
                  </div>
                  <div className="max-h-40 overflow-y-auto mt-1 border border-neutral-100 rounded-lg divide-y divide-neutral-100">
                    {(kand.data ?? []).map((c) => (
                      <button key={c.id} onClick={() => teruskan.mutate(c.id)} className="w-full text-left px-2 py-1.5 hover:bg-brand-50 flex items-center gap-2">
                        <span className="flex-1 min-w-0 truncate">{c.nama}</span>
                        <span className="text-[11px] text-neutral-500 truncate max-w-[45%]">{c.ket}</span>
                        <Send className="w-3.5 h-3.5 text-brand-600" />
                      </button>
                    ))}
                  </div>
                </div>
                <textarea value={catatan} onChange={(e) => setCatatan(e.target.value)} rows={2} maxLength={1000} placeholder="Catatan untuk keluarga (opsional)" className="w-full px-2 py-1.5 border border-neutral-300 rounded-lg text-sm" />
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => tindak.mutate('DIDOAKAN')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-brand-300 text-brand-700 text-sm font-semibold">
                    <Hand className="w-4 h-4" /> Sudah didoakan
                  </button>
                  <button onClick={() => tindak.mutate('DIKUNJUNGI')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand-500 text-white text-sm font-semibold">
                    <Home className="w-4 h-4" /> Sudah dikunjungi
                  </button>
                  <button disabled={!catatan.trim()} onClick={() => tindak.mutate('CATATAN')} className="px-3 py-1.5 rounded-lg border border-neutral-300 text-sm disabled:opacity-40">
                    Kirim catatan saja
                  </button>
                  <button onClick={() => tutup.mutate()} className="ml-auto px-3 py-1.5 rounded-lg border border-neutral-300 text-sm text-neutral-600">
                    Tutup kabar
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
