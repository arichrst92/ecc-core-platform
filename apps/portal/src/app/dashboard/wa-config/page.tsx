'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  MessageCircle,
  Power,
  PowerOff,
  Save,
  Send,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Smartphone,
  AlertTriangle,
  Mail,
  BellRing,
  ListChecks,
  FileText,
} from 'lucide-react';
import { AppVersionBadge } from '@/components/ui/app-version-badge';
import { apiClient } from '@/lib/api-client';
import { GatewaySettings } from '@/components/wa/gateway-settings';
import { NotificationChannels } from '@/components/wa/notification-channels';
import { EmailSettings } from '@/components/wa/email-settings';
import { EmailSuppressions } from '@/components/wa/email-suppressions';

interface WaConfig {
  id: string;
  type: string;
  label: string;
  description: string | null;
  category: string;
  isEnabled: boolean;
  template: string;
  placeholders: string[];
  updatedAt: string;
}

const CATEGORY_META: Record<string, { label: string; color: string }> = {
  AUTH: { label: 'Auth / Login', color: 'from-neutral-700 to-neutral-900' },
  IBADAH: { label: 'Ibadah', color: 'from-indigo-500 to-indigo-700' },
  EVENT: { label: 'Event', color: 'from-orange-500 to-amber-500' },
  FAMILY: { label: 'Keluarga', color: 'from-pink-500 to-rose-500' },
  GROUP: { label: 'Group / Komunitas', color: 'from-purple-500 to-fuchsia-600' },
  MINISTRY: { label: 'Pelayanan', color: 'from-emerald-500 to-green-600' },
  BIRTHDAY: { label: 'Ulang Tahun', color: 'from-amber-500 to-yellow-500' },
  HOMECELL: { label: 'Homecell', color: 'from-teal-500 to-emerald-600' },
  CABANG: { label: 'Cabang', color: 'from-sky-500 to-blue-600' },
};

type TabKey = 'whatsapp' | 'email' | 'push' | 'saluran' | 'template';
const TABS: { k: TabKey; label: string; sub: string; Icon: typeof MessageCircle }[] = [
  { k: 'whatsapp', label: 'WhatsApp', sub: 'Penyedia, OTP & perangkat', Icon: MessageCircle },
  { k: 'email', label: 'Email', sub: 'Pengirim & tes email', Icon: Mail },
  { k: 'push', label: 'Push HP', sub: 'Notifikasi di HP & tes', Icon: BellRing },
  { k: 'saluran', label: 'Saluran', sub: 'Tiap notifikasi lewat mana', Icon: ListChecks },
  { k: 'template', label: 'Template WA', sub: 'Isi pesan WhatsApp', Icon: FileText },
];

export default function WaConfigPage() {
  const [tab, setTab] = useState<TabKey>('whatsapp');
  // Bisa dibuka langsung ke tab tertentu: /dashboard/wa-config?tab=saluran
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as TabKey | null;
    if (t && TABS.some((x) => x.k === t)) setTab(t);
  }, []);
  const pick = (k: TabKey) => {
    setTab(k);
    const u = new URL(window.location.href);
    u.searchParams.set('tab', k);
    window.history.replaceState(null, '', u.toString());
  };

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white inline-flex items-center justify-center shrink-0">
          <Send className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-neutral-900">Message Provider</h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Atur cara Els App mengirim pesan ke jemaat: WhatsApp, email, dan push ke HP. Perubahan berlaku dalam ±1 menit.
          </p>
        </div>
      </div>

      {/* Tab — bergulir ke samping di HP */}
      <div className="-mx-4 px-4 md:mx-0 md:px-0 overflow-x-auto mb-4">
        <div className="flex md:grid md:grid-cols-5 gap-1.5 bg-neutral-100 rounded-xl p-1 w-max md:w-full" role="tablist">
          {TABS.map((t) => {
            const on = tab === t.k;
            return (
              <button
                key={t.k}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => pick(t.k)}
                className={`shrink-0 min-w-0 rounded-lg px-3 py-2 sm:py-2.5 text-left flex items-center gap-2 transition ${on ? 'bg-white shadow-sm' : 'hover:bg-white/60'}`}
              >
                <span className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 ${on ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white' : 'bg-white text-neutral-500'}`}>
                  <t.Icon className="w-3.5 h-3.5" />
                </span>
                <span className="min-w-0">
                  <span className={`block text-xs sm:text-sm font-semibold leading-tight whitespace-nowrap ${on ? 'text-neutral-900' : 'text-neutral-600'}`}>{t.label}</span>
                  <span className="hidden lg:block text-[11px] text-neutral-500 truncate">{t.sub}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'whatsapp' ? (
        <>
          <DeviceStatus />
          <GatewaySettings />
        </>
      ) : tab === 'email' ? (
        <>
          <EmailSettings />
          <EmailSuppressions />
        </>
      ) : tab === 'push' ? (
        <PushStatus />
      ) : tab === 'saluran' ? (
        <NotificationChannels defaultOpen />
      ) : (
        <TemplateList />
      )}
    </div>
  );
}

/** Template pesan WhatsApp — tabel per kategori, cari & saring, klik baris untuk mengubah / mengetes. */
function TemplateList() {
  const q = useQuery({
    queryKey: ['wa-config'],
    queryFn: async () => (await apiClient.get<{ data: WaConfig[] }>('/admin/wa-config')).data.data,
  });
  const [cat, setCat] = useState<string>('');
  const [cari, setCari] = useState('');
  const configs = q.data ?? [];
  const cats = Array.from(new Set(configs.map((c) => (c.category || 'LAINNYA').toUpperCase())));
  const list = configs.filter(
    (c) =>
      (!cat || (c.category || 'LAINNYA').toUpperCase() === cat) &&
      (!cari.trim() || `${c.label} ${c.description ?? ''}`.toLowerCase().includes(cari.trim().toLowerCase())),
  );
  const aktif = configs.filter((c) => c.isEnabled).length;

  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-3 sm:px-5 py-4 border-b border-neutral-100 flex items-start gap-3">
        <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-emerald-500 to-emerald-700 text-white flex items-center justify-center shrink-0">
          <FileText className="w-5 h-5" />
        </span>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold text-neutral-900">Template pesan WhatsApp</h2>
          <p className="text-xs text-neutral-500">
            Isi pesan WhatsApp untuk tiap jenis notifikasi. Tulisan dalam kurung kurawal, mis. <code className="bg-neutral-100 px-1 rounded">{'{nama}'}</code>, otomatis diganti data
            jemaat. Klik baris untuk mengubah atau mengirim tes. {configs.length ? `${aktif} dari ${configs.length} aktif.` : ''}
          </p>
        </div>
      </div>
      <div className="px-3 sm:px-5 py-3 border-b border-neutral-100 flex flex-col sm:flex-row gap-2">
        <input
          value={cari}
          onChange={(e) => setCari(e.target.value)}
          placeholder="Cari template…"
          className="w-full sm:w-64 px-3 py-2 border border-neutral-300 rounded-lg text-sm"
        />
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {['', ...cats].map((k) => {
            const on = cat === k;
            return (
              <button
                key={k || 'all'}
                type="button"
                onClick={() => setCat(k)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border ${on ? 'bg-gradient-to-r from-brand-500 to-brand-700 text-white border-transparent' : 'bg-white text-neutral-600 border-neutral-200 hover:bg-neutral-50'}`}
              >
                {k ? (CATEGORY_META[k]?.label ?? k) : 'Semua'}
              </button>
            );
          })}
        </div>
      </div>
      {/* Kepala tabel (layar lebar) */}
      <div className="hidden sm:grid grid-cols-[1fr_140px_110px] gap-3 px-5 py-2 bg-neutral-50 text-[11px] font-semibold text-neutral-500 uppercase tracking-wide">
        <span>Jenis pesan</span>
        <span>Kategori</span>
        <span className="text-right">Status</span>
      </div>
      {q.isLoading ? <p className="px-5 py-6 text-sm text-neutral-500">Memuat…</p> : null}
      <div className="divide-y divide-neutral-100">
        {list.map((c) => (
          <ConfigCard key={c.id} config={c} />
        ))}
        {!q.isLoading && !list.length ? <p className="px-5 py-6 text-sm text-neutral-500 text-center">Tidak ada template yang cocok.</p> : null}
      </div>
    </div>
  );
}

/** Push ke HP (Els App 2.5.2): jumlah HP aktif, keamanan, dan tes ke HP sendiri. */
function PushStatus() {
  const q = useQuery({
    queryKey: ['notif-channels'],
    queryFn: async () => (await apiClient.get<{ meta: { pushDevices?: number; pushSecured?: boolean } }>('/admin/wa-config/channels')).data.meta,
  });
  const test = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post<{ message?: string }>('/admin/push-notifikasi/test', {
          judul: 'Tes push dari Portal',
          isi: 'Bila pesan ini muncul di HP Anda, push Els App berjalan baik.',
          tujuanJenis: 'BERANDA',
          gambarMode: 'NONE',
        })
      ).data,
    onSuccess: (r) => toast.success(r.message ?? 'Tes push dikirim ke HP Anda.'),
    onError: (e: any) =>
      toast.error(
        e.response?.status === 403
          ? 'Butuh akses menu Push Notifikasi (Role Access) untuk mengirim tes.'
          : (e.response?.data?.error?.message ?? 'Tes push gagal'),
        { duration: 8000 },
      ),
  });
  const m = q.data;
  const rows: [string, React.ReactNode][] = [
    ['HP yang bisa menerima push', m?.pushDevices != null ? `${m.pushDevices.toLocaleString('id-ID')} HP` : '—'],
    [
      'Keamanan push (token Expo)',
      m?.pushSecured == null ? '—' : m.pushSecured ? <span className="text-emerald-700 font-semibold">Aktif</span> : <span className="text-amber-700 font-semibold">Belum dipasang</span>,
    ],
    ['Versi app', <span className="inline-flex items-center gap-1.5">Els App 2.5.2 ke atas <AppVersionBadge compact /></span>],
    ['Atur per jenis notifikasi', 'Tab Saluran → kolom Push'],
    ['Kirim push ke banyak jemaat', 'Broadcast → Push Notifikasi'],
  ];
  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      <div className="px-3 sm:px-5 py-4 border-b border-neutral-100 flex items-start gap-3">
        <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-violet-500 to-violet-700 text-white flex items-center justify-center shrink-0">
          <BellRing className="w-5 h-5" />
        </span>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold text-neutral-900">Push ke HP</h2>
          <p className="text-xs text-neutral-500">Notifikasi yang muncul di HP jemaat walau Els App tertutup.</p>
        </div>
        <button type="button" onClick={() => q.refetch()} className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500" title="Cek ulang" aria-label="Cek ulang">
          <RefreshCw className={`w-4 h-4 ${q.isFetching ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <dl className="divide-y divide-neutral-100">
        {rows.map(([k, v]) => (
          <div key={k} className="px-3 sm:px-5 py-2.5 grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-0.5 sm:gap-3 text-sm">
            <dt className="text-neutral-500">{k}</dt>
            <dd className="text-neutral-900 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="px-3 sm:px-5 py-4 border-t border-neutral-100 bg-neutral-50 flex flex-col sm:flex-row sm:items-center gap-2">
        <p className="text-xs text-neutral-600 flex-1">
          Kirim tes ke HP Anda sendiri — pastikan Anda login di Els App 2.5.2 dengan akun yang sama dan mengizinkan notifikasi.
        </p>
        <button
          type="button"
          onClick={() => test.mutate()}
          disabled={test.isPending}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white bg-gradient-to-r from-brand-500 to-brand-700 disabled:opacity-50"
        >
          {test.isPending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Kirim tes ke HP saya
        </button>
      </div>
    </div>
  );
}

function ConfigCard({ config }: { config: WaConfig }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState(config.template);
  const [testNoHp, setTestNoHp] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const dirty = template !== config.template;
  // Template diubah dari tempat lain (admin lain / saluran) dan editor belum disentuh → ikuti.
  const lastSynced = useRef(config.template);
  useEffect(() => {
    if (template === lastSynced.current) setTemplate(config.template);
    lastSynced.current = config.template;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.template]);
  // Placeholder yang tidak dikenal untuk jenis ini → terkirim mentah "{...}" ke jemaat.
  const unknown = useMemo(() => {
    const known = new Set(config.placeholders);
    return Array.from(new Set(Array.from(template.matchAll(/\{(\w+)\}/g), (m) => m[1]!))).filter((p) => !known.has(p));
  }, [template, config.placeholders]);

  const toggleMut = useMutation({
    mutationFn: async () =>
      apiClient.patch(`/admin/wa-config/${config.type}`, {
        isEnabled: !config.isEnabled,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['wa-config'] });
      toast.success(config.isEnabled ? 'Dinonaktifkan' : 'Diaktifkan');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal'),
  });

  const saveMut = useMutation({
    mutationFn: async () => (await apiClient.patch<{ data: WaConfig }>(`/admin/wa-config/${config.type}`, { template })).data.data,
    onSuccess: (row) => {
      setTemplate(row.template);
      lastSynced.current = row.template;
      qc.invalidateQueries({ queryKey: ['wa-config'] });
      toast.success('Template disimpan');
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal simpan'),
  });

  const testMut = useMutation({
    mutationFn: async () => {
      // Tes memakai isi editor (termasuk yang belum disimpan).
      const body: Record<string, string> = { template };
      if (testNoHp.trim()) body.noHp = testNoHp.trim();
      return apiClient.post(`/admin/wa-config/${config.type}/test`, body);
    },
    onSuccess: (res: any) => {
      const d = res.data.data as { noHp: string; pengirim?: string | null; peringatan?: string[] };
      // "Terkirim" dari Fonnte = masuk antrean; pengiriman dilakukan HP pengirim.
      toast.success(`Pesan tes masuk antrean pengiriman → ${d.noHp}${d.pengirim ? ` (dari ${d.pengirim})` : ''}`, { duration: 5000 });
      for (const w of d.peringatan ?? []) toast(w, { icon: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />, duration: 9000 });
      void qc.invalidateQueries({ queryKey: ['wa-config', 'device'] });
    },
    onError: (e: any) => {
      toast.error(e.response?.data?.error?.message ?? 'Gagal test', { duration: 8000 });
      void qc.invalidateQueries({ queryKey: ['wa-config', 'device'] });
    },
  });

  const catLabel = CATEGORY_META[(config.category || 'LAINNYA').toUpperCase()]?.label ?? config.category;
  return (
    <div className={open ? 'bg-neutral-50/60' : ''}>
      <div className="px-3 sm:px-5 py-3 flex flex-col sm:grid sm:grid-cols-[1fr_140px_110px] sm:items-center gap-2 sm:gap-3">
        <button onClick={() => setOpen(!open)} className="flex items-center gap-2 min-w-0 text-left" aria-expanded={open}>
          {open ? <ChevronDown className="w-4 h-4 text-neutral-400 shrink-0" /> : <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />}
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-neutral-900 text-sm">{config.label}</div>
            {config.description ? <div className="text-xs text-neutral-500 line-clamp-2">{config.description}</div> : null}
          </div>
        </button>
        <span className="hidden sm:block text-xs text-neutral-600 truncate">{catLabel}</span>
        <div className="flex items-center justify-between sm:justify-end gap-2 pl-6 sm:pl-0">
          <span className="sm:hidden text-[11px] text-neutral-500">{catLabel}</span>
          <button
            onClick={() => toggleMut.mutate()}
            disabled={toggleMut.isPending}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 ${
              config.isEnabled ? 'bg-gradient-to-r from-emerald-500 to-emerald-700 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
            }`}
            title={config.isEnabled ? 'Klik untuk mematikan' : 'Klik untuk menyalakan'}
          >
            {config.isEnabled ? <Power className="w-3.5 h-3.5" /> : <PowerOff className="w-3.5 h-3.5" />}
            {config.isEnabled ? 'Aktif' : 'Mati'}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-neutral-100 px-3 sm:px-5 py-4 space-y-4">
          {config.placeholders.length > 0 && (
            <div className="text-xs text-neutral-500">
              Data otomatis (klik untuk menyisipkan):{' '}
              {config.placeholders.map((p) => (
                <button
                  key={p}
                  onClick={() => {
                    const el = ref.current;
                    const pos = el && document.activeElement === el ? el.selectionStart : template.length;
                    const token = `{${p}}`;
                    setTemplate(template.slice(0, pos) + token + template.slice(pos));
                    requestAnimationFrame(() => {
                      el?.focus();
                      el?.setSelectionRange(pos + token.length, pos + token.length);
                    });
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  className="inline-block bg-neutral-100 hover:bg-emerald-100 px-1.5 py-0.5 mr-1 mb-1 rounded font-mono text-[11px]"
                  title={`Sisipkan {${p}}`}
                >
                  {`{${p}}`}
                </button>
              ))}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">Isi pesan</label>
            <textarea
              id={`tmpl-${config.id}`}
              ref={ref}
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              rows={8}
              className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm font-mono"
            />
            {unknown.length ? (
              <p className="text-xs text-amber-700 mt-1">
                Tulisan {unknown.map((u) => `{${u}}`).join(', ')} tidak dikenal untuk pesan ini — akan terkirim apa adanya ke jemaat.
              </p>
            ) : null}
            {!template.trim() ? <p className="text-xs text-red-600 mt-1">Isi pesan tidak boleh kosong.</p> : null}
            {dirty ? <p className="text-xs text-neutral-500 mt-1">Ada perubahan yang belum disimpan. Kirim tes memakai isi di atas.</p> : null}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 justify-end">
            <input
              type="text"
              value={testNoHp}
              onChange={(e) => setTestNoHp(e.target.value)}
              placeholder="No. WhatsApp tujuan tes (kosong = nomor Anda)"
              className="px-3 py-2 border border-neutral-300 rounded-lg text-sm flex-1 min-w-0"
            />
            <button
              onClick={() => testMut.mutate()}
              disabled={testMut.isPending}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-brand-300 text-brand-700 hover:bg-brand-50 rounded-lg text-sm font-semibold disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              Kirim tes WhatsApp
            </button>
            <button
              onClick={() => saveMut.mutate()}
              disabled={saveMut.isPending || !dirty || !template.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-gradient-to-r from-brand-500 to-brand-700 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              Simpan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface FonnteDevice {
  notConfigured?: boolean;
  disabled?: boolean;
  device?: string | null;
  connected?: boolean;
  name?: string | null;
  quota?: string | null;
  expired?: string | null;
  packageName?: string | null;
  error?: string;
}

/** Status perangkat WhatsApp pengirim (Fonnte). "Terkirim" di tes = masuk antrean; sampai/tidaknya bergantung pada perangkat ini. */
function DeviceStatus() {
  const q = useQuery({
    queryKey: ['wa-config', 'device'],
    queryFn: async () => (await apiClient.get<{ data: FonnteDevice }>('/admin/wa-config/device')).data.data,
    refetchInterval: 60_000,
  });
  const d = q.data;
  const ok = !!d && !d.error && d.connected;
  if (d?.notConfigured) return null; // Fonnte tidak dipasang → tidak relevan.
  if (d?.disabled && !ok) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-4 mb-6 text-xs text-neutral-600 flex items-start gap-3">
        <Smartphone className="w-5 h-5 shrink-0 text-neutral-400" />
        <span>
          Fonnte sedang <b>dimatikan</b> di Gateway WhatsApp di atas{d.device ? ` (perangkat ${d.device})` : ''} — status perangkat tidak memengaruhi pengiriman.
        </span>
      </div>
    );
  }
  return (
    <div
      className={`rounded-xl border p-4 mb-6 ${
        q.isLoading ? 'border-neutral-200 bg-white' : ok ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'
      }`}
    >
      <div className="flex items-start gap-3">
        <span className={`w-9 h-9 rounded-lg text-white inline-flex items-center justify-center shrink-0 bg-gradient-to-br ${ok ? 'from-emerald-500 to-emerald-700' : 'from-red-500 to-red-700'}`}>
          <Smartphone className="w-5 h-5" />
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-semibold text-neutral-900">HP pengirim WhatsApp (Fonnte)</p>
            {q.isLoading ? (
              <span className="text-xs text-neutral-500">Memeriksa…</span>
            ) : d?.error ? (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-700">Tidak bisa dicek</span>
            ) : (
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                  d?.connected ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'
                }`}
              >
                {d?.connected ? 'Tersambung' : 'TERPUTUS'}
              </span>
            )}
          </div>
          {d && !d.error ? (
            <p className="text-xs text-neutral-600 mt-1 break-words">
              {d.device ?? '—'}
              {d.name ? ` · ${d.name}` : ''}
              {d.packageName ? ` · paket ${d.packageName}` : ''}
              {d.quota != null ? ` · kuota ${d.quota}` : ''}
              {d.expired ? ` · aktif s/d ${d.expired}` : ''}
            </p>
          ) : d?.error ? (
            <p className="text-xs text-red-700 mt-1 break-words">{d.error}</p>
          ) : null}
          {!q.isLoading && !ok ? (
            <p className="text-xs text-red-700 mt-1">
              Selama terputus, OTP & notifikasi WhatsApp tidak terkirim. Buka dashboard Fonnte → Device → Connect, lalu scan QR
              dengan HP nomor pengirim. Pastikan HP itu tetap menyala & online.
            </p>
          ) : null}
          <p className="text-[11px] text-neutral-500 mt-2">
            Tes yang berhasil berarti pesan <strong>masuk antrean</strong> Fonnte. Jika tidak muncul di HP: cek menu Report/Message di
            dashboard Fonnte, jangan tes ke nomor pengirim sendiri, dan pastikan HP pengirim online.
          </p>
        </div>
        <button
          type="button"
          onClick={() => q.refetch()}
          className="p-1.5 rounded-lg hover:bg-white/70 text-neutral-500"
          aria-label="Cek ulang"
          title="Cek ulang"
        >
          <RefreshCw className={`w-4 h-4 ${q.isFetching ? 'animate-spin' : ''}`} />
        </button>
      </div>
    </div>
  );
}
