'use client';

/**
 * Broadcast → Menu Add-on (Els App 2.5.3). Tile tambahan di Akses Cepat app: nama, ikon,
 * link (dibuka di browser dalam app), kelompok Gereja / Pribadi, cabang tujuan.
 * Jemaat menemukannya di "Lainnya" & bisa memberi bintang; "Tampil di depan" = selalu
 * tampil di grid depan untuk semua jemaat cabang itu.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  Baby, BookMarked, BookOpen, Briefcase, Bus, CalendarDays, Camera, Church, CircleHelp, ClipboardCheck, ClipboardList,
  Coffee, ExternalLink, FileText, Gift, Globe, GraduationCap, Handshake, HandHeart, Heart, HeartHandshake, House, Image as ImageIcon,
  Info, LayoutGrid, Link as LinkIcon, Loader2, Mail, MapPin, Megaphone, MessageCircle, Mic, Music, Newspaper, Pencil, Phone, Plus,
  QrCode, Radio, ShieldCheck, ShoppingBag, Sparkles, Star, Store, Ticket, Trash2, Trophy, UserPlus, Users, Utensils, Video, Wallet, X,
  Share2, AtSign, Hash, ThumbsUp, CirclePlay, Podcast, Rss, Send, Smartphone, MessagesSquare, Tv,
  type LucideIcon,
} from 'lucide-react';
import { MENU_ADDON_ICONS, type MenuAddonIcon } from '@ecc/shared-types';
import { apiClient } from '@/lib/api-client';
import { useMenuAccess } from '@/lib/use-menu-access';
import { AppVersionBadge } from '@/components/ui/app-version-badge';

const ICON_MAP: Record<MenuAddonIcon, LucideIcon> = {
  link: LinkIcon, globe: Globe, 'book-open': BookOpen, 'book-marked': BookMarked, 'calendar-days': CalendarDays, church: Church,
  'heart-handshake': HeartHandshake, 'hand-heart': HandHeart, heart: Heart, users: Users, 'user-plus': UserPlus, baby: Baby,
  'graduation-cap': GraduationCap, music: Music, mic: Mic, video: Video, radio: Radio, camera: Camera, image: ImageIcon,
  megaphone: Megaphone, newspaper: Newspaper, 'file-text': FileText, 'clipboard-list': ClipboardList, 'clipboard-check': ClipboardCheck,
  gift: Gift, ticket: Ticket, 'qr-code': QrCode, wallet: Wallet, store: Store, 'shopping-bag': ShoppingBag, 'map-pin': MapPin,
  phone: Phone, mail: Mail, 'message-circle': MessageCircle, info: Info, 'circle-help': CircleHelp, star: Star, sparkles: Sparkles,
  trophy: Trophy, handshake: Handshake, house: House, bus: Bus, utensils: Utensils, coffee: Coffee, briefcase: Briefcase,
  'shield-check': ShieldCheck,
  'share-2': Share2, 'at-sign': AtSign, 'hash': Hash, 'thumbs-up': ThumbsUp, 'circle-play': CirclePlay, 'podcast': Podcast, 'rss': Rss, 'send': Send, 'smartphone': Smartphone, 'messages-square': MessagesSquare, 'tv': Tv,
};

type Addon = {
  id: string;
  kode: string;
  nama: string;
  ikon: MenuAddonIcon;
  url: string;
  grup: 'GEREJA' | 'PRIBADI';
  cabangIds: string[];
  tampilDepan: boolean;
  isActive: boolean;
  urutan: number;
  bisaUbah: boolean;
};
type Cabang = { id: string; nama: string; kode?: string };
type Form = Omit<Addon, 'id' | 'kode' | 'bisaUbah'>;
const EMPTY: Form = { nama: '', ikon: 'link', url: 'https://', grup: 'GEREJA', cabangIds: [], tampilDepan: false, isActive: true, urutan: 0 };

const inputCls = 'w-full h-10 px-3 border border-neutral-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-200';

function Tile({ ikon, nama, size = 'md' }: { ikon: MenuAddonIcon; nama: string; size?: 'sm' | 'md' }) {
  const Icon = ICON_MAP[ikon] ?? LinkIcon;
  const box = size === 'sm' ? 'w-10 h-10 rounded-xl' : 'w-14 h-14 rounded-2xl';
  return (
    <div className="flex flex-col items-center gap-1.5 w-20">
      <div className={`${box} bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center`}>
        <Icon className={size === 'sm' ? 'w-5 h-5 text-white' : 'w-6 h-6 text-white'} />
      </div>
      {size === 'md' ? <span className="text-[11px] font-semibold text-neutral-700 text-center leading-tight line-clamp-2">{nama || 'Nama menu'}</span> : null}
    </div>
  );
}

export default function MenuAddonPage() {
  const qc = useQueryClient();
  // Hook dipanggil tanpa syarat (urutan hook tetap).
  const wOwn = useMenuAccess('menu-addon', 'write');
  const wAll = useMenuAccess('menu-addon-all', 'write');
  const dOwn = useMenuAccess('menu-addon', 'delete');
  const dAll = useMenuAccess('menu-addon-all', 'delete');
  const canWrite = wOwn || wAll;
  const canDelete = dOwn || dAll;
  const allCabang = wAll;
  const [editing, setEditing] = useState<Addon | 'new' | null>(null);

  const q = useQuery({ queryKey: ['menu-addon'], queryFn: async () => (await apiClient.get<{ data: Addon[] }>('/admin/menu-addon')).data.data });
  const cabQ = useQuery({
    queryKey: ['cabang', 'options'],
    queryFn: async () => (await apiClient.get<{ data: Cabang[] }>('/admin/cabang', { params: { limit: 200 } })).data.data,
  });
  const cabName = useMemo(() => new Map((cabQ.data ?? []).map((c) => [c.id, c.nama])), [cabQ.data]);

  const del = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/admin/menu-addon/${id}`),
    onSuccess: () => {
      toast.success('Menu dihapus');
      void qc.invalidateQueries({ queryKey: ['menu-addon'] });
    },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ?? 'Gagal menghapus'),
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[240px]">
          <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 flex items-center gap-2">
            <LayoutGrid className="w-6 h-6 text-brand-500" /> Menu Add-on <AppVersionBadge version="2.5.3" compact />
          </h1>
          <p className="text-neutral-500 mt-1 text-sm">
            Tambah menu ke Akses Cepat Els App: pilih ikon, isi link (dibuka di dalam app). Jemaat menemukannya di <b>Lainnya</b> (Gereja / Pribadi), bisa mencarinya
            &amp; memberi bintang. <b>Tampil di depan</b> = selalu muncul di grid depan untuk semua jemaat cabang itu.
          </p>
        </div>
        {canWrite ? (
          <button onClick={() => setEditing('new')} className="h-10 px-4 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white text-sm font-semibold flex items-center gap-2">
            <Plus className="w-4 h-4" /> Tambah menu
          </button>
        ) : null}
      </div>

      {q.isPending ? (
        <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-brand-500" /></div>
      ) : !q.data?.length ? (
        <div className="py-16 text-center text-sm text-neutral-500 border border-dashed border-neutral-300 rounded-xl bg-white">Belum ada menu add-on.</div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((a) => (
            <div key={a.id} className={`rounded-xl border bg-white p-4 flex gap-3 ${a.isActive ? 'border-neutral-200' : 'border-neutral-200 opacity-60'}`}>
              <Tile ikon={a.ikon} nama={a.nama} size="sm" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-neutral-900 truncate">{a.nama}</span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-brand-50 text-brand-700">{a.grup === 'GEREJA' ? 'Gereja' : 'Pribadi'}</span>
                  {a.tampilDepan ? <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">Di depan</span> : null}
                  {!a.isActive ? <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600">Nonaktif</span> : null}
                </div>
                <a href={a.url} target="_blank" rel="noreferrer" className="text-xs text-brand-700 hover:underline flex items-center gap-1 mt-0.5 truncate">
                  <ExternalLink className="w-3 h-3 shrink-0" /> <span className="truncate">{a.url}</span>
                </a>
                <p className="text-[11px] text-neutral-500 mt-1">
                  {a.cabangIds.length ? a.cabangIds.map((c) => cabName.get(c) ?? 'Cabang').join(', ') : 'Semua cabang'} · Urutan {a.urutan}
                </p>
              </div>
              {a.bisaUbah ? (
                <div className="flex flex-col gap-1">
                  <button onClick={() => setEditing(a)} className="p-1.5 rounded-lg hover:bg-neutral-100" title="Ubah"><Pencil className="w-4 h-4 text-neutral-600" /></button>
                  {canDelete ? (
                    <button
                      onClick={() => { if (confirm(`Hapus menu "${a.nama}"? Menu hilang dari Akses Cepat semua jemaat.`)) del.mutate(a.id); }}
                      className="p-1.5 rounded-lg hover:bg-red-50"
                      title="Hapus"
                    >
                      <Trash2 className="w-4 h-4 text-red-600" />
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {editing ? (
        <AddonForm
          initial={editing === 'new' ? null : editing}
          cabang={cabQ.data ?? []}
          allCabang={allCabang}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function AddonForm({ initial, cabang, allCabang, onClose }: { initial: Addon | null; cabang: Cabang[]; allCabang: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Form>(initial ? { nama: initial.nama, ikon: initial.ikon, url: initial.url, grup: initial.grup, cabangIds: initial.cabangIds, tampilDepan: initial.tampilDepan, isActive: initial.isActive, urutan: initial.urutan } : EMPTY);
  const save = useMutation({
    mutationFn: () => (initial ? apiClient.patch(`/admin/menu-addon/${initial.id}`, f) : apiClient.post('/admin/menu-addon', f)),
    onSuccess: () => {
      toast.success(initial ? 'Menu diperbarui' : 'Menu ditambahkan');
      void qc.invalidateQueries({ queryKey: ['menu-addon'] });
      onClose();
    },
    onError: (e: unknown) => toast.error((e as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ?? 'Gagal menyimpan'),
  });
  const toggleCab = (id: string) => setF((x) => ({ ...x, cabangIds: x.cabangIds.includes(id) ? x.cabangIds.filter((c) => c !== id) : [...x.cabangIds, id] }));
  const validUrl = /^https:\/\/\S+\.\S+/i.test(f.url.trim());

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b border-neutral-100 px-5 py-3 flex items-center">
          <h2 className="font-bold text-neutral-900 flex-1">{initial ? 'Ubah menu add-on' : 'Tambah menu add-on'}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-neutral-100"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 grid gap-4 sm:grid-cols-[1fr_120px]">
          <div className="space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">Nama menu <span className="text-red-500">*</span></span>
              <input value={f.nama} maxLength={30} onChange={(e) => setF({ ...f, nama: e.target.value })} className={`${inputCls} mt-1`} placeholder="mis. Daftar Baptisan" />
              <span className="text-[11px] text-neutral-500">{f.nama.length}/30 — tampil di bawah ikon (maks 2 baris).</span>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-neutral-700">Link <span className="text-red-500">*</span></span>
              <input value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} className={`${inputCls} mt-1`} placeholder="https://…" />
              <span className={`text-[11px] ${f.url.trim() && !validUrl ? 'text-red-600' : 'text-neutral-500'}`}>
                Harus diawali https://. Dibuka di browser di dalam Els App (Google Form, website, YouTube, dll.).
              </span>
            </label>
            <div>
              <span className="text-sm font-medium text-neutral-700">Ikon</span>
              <div className="mt-1 grid grid-cols-8 sm:grid-cols-10 gap-1.5">
                {MENU_ADDON_ICONS.map((k) => {
                  const Icon = ICON_MAP[k] ?? LinkIcon;
                  const on = f.ikon === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      title={k}
                      onClick={() => setF({ ...f, ikon: k })}
                      className={`h-9 rounded-lg flex items-center justify-center border ${on ? 'bg-gradient-to-br from-brand-500 to-brand-700 border-brand-600' : 'bg-white border-neutral-200 hover:border-brand-300'}`}
                    >
                      <Icon className={`w-4 h-4 ${on ? 'text-white' : 'text-neutral-600'}`} />
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <span className="text-sm font-medium text-neutral-700">Kelompok di Akses Cepat</span>
              <div className="mt-1 flex gap-2">
                {(['GEREJA', 'PRIBADI'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setF({ ...f, grup: g })}
                    className={`flex-1 h-10 rounded-lg text-sm font-semibold border ${f.grup === g ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white border-brand-600' : 'bg-white text-neutral-700 border-neutral-300'}`}
                  >
                    {g === 'GEREJA' ? 'Gereja' : 'Pribadi'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="text-sm font-medium text-neutral-700">Cabang</span>
              <p className="text-[11px] text-neutral-500">{allCabang ? 'Tidak memilih = semua cabang.' : 'Pilih cabang Anda (menu semua cabang hanya untuk pemegang akses semua cabang).'}</p>
              <div className="mt-1 flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                {cabang.map((c) => {
                  const on = f.cabangIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleCab(c.id)}
                      className={`px-2.5 py-1 rounded-full text-xs border ${on ? 'bg-brand-50 border-brand-400 text-brand-800 font-semibold' : 'bg-white border-neutral-300 text-neutral-700'}`}
                    >
                      {c.nama}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.tampilDepan} onChange={(e) => setF({ ...f, tampilDepan: e.target.checked })} className="h-4 w-4 accent-brand-600" />
                Tampil di depan (untuk semua jemaat cabang ini)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} className="h-4 w-4 accent-brand-600" />
                Aktif
              </label>
              <label className="flex items-center gap-2 text-sm">
                Urutan
                <input type="number" min={0} max={999} value={f.urutan} onChange={(e) => setF({ ...f, urutan: Number(e.target.value) || 0 })} className="w-20 h-9 px-2 border border-neutral-300 rounded-lg text-sm" />
              </label>
            </div>
          </div>
          <div className="flex flex-col items-center gap-2 sm:pt-6">
            <span className="text-[11px] font-semibold text-neutral-500">Pratinjau</span>
            <div className="rounded-2xl bg-neutral-50 border border-neutral-200 p-3">
              <Tile ikon={f.ikon} nama={f.nama} />
            </div>
          </div>
        </div>
        <div className="sticky bottom-0 bg-white border-t border-neutral-100 px-5 py-3 flex justify-end gap-2">
          <button onClick={onClose} className="h-10 px-4 rounded-lg border border-neutral-300 text-sm">Batal</button>
          <button
            onClick={() => save.mutate()}
            disabled={save.isPending || f.nama.trim().length < 2 || !validUrl || (!allCabang && !f.cabangIds.length)}
            className="h-10 px-5 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white text-sm font-semibold disabled:opacity-50 flex items-center gap-2"
          >
            {save.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Simpan
          </button>
        </div>
      </div>
    </div>
  );
}
