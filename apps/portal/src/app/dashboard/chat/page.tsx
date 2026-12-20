'use client';

/**
 * Communication → Chat (2.5.2). Percakapan admin: ruang admin, pesan antar-admin, ruang kelompok
 * yang saya ikuti, dan percakapan petugas sesuai menu (Kritik & saran, Kabar Jemaat tanpa homecell).
 * Tab Laporan (menu chat-moderasi) & Pengaturan (saklar darurat, batas ukuran file).
 * Realtime lewat WebSocket /chat/ws, cadangan muat ulang tiap 15 detik.
 * Waktu ditampilkan di zona waktu browser.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { BellOff, Check, FileText, Flag, ImagePlus, Loader2, Paperclip, Lock, MessageCircle, Mic, Pencil, Pin, Plus, Power, Search, Send, Square, Trash2, Users, X } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/lib/auth-store';
import { useMenuAccess } from '@/lib/use-menu-access';
import { useDebounce } from '@/lib/use-debounce';
import { AppVersionBadge } from '@/components/ui/app-version-badge';

const API = process.env.NEXT_PUBLIC_CORE_API_URL ?? 'http://localhost:4000';
type RoomRow = {
  id: string;
  jenis: string;
  title: string;
  ruang: boolean;
  lastMessage: { preview: string; senderName: string | null; at: string } | null;
  unread: number;
  mention: boolean;
  muted: boolean;
  ditutup: boolean;
  viaPortal: boolean;
};
type Msg = {
  id: string;
  roomId: string;
  jenis: 'TEKS' | 'GAMBAR' | 'VOICE' | 'FILE' | 'SISTEM';
  isi: string | null;
  deleted: boolean;
  self: boolean;
  sender: { id: string | null; nama: string; fotoUrl: string | null; cabang: string | null; peran: string | null; anonim: boolean } | null;
  file: { url: string; thumbUrl: string | null; nama?: string | null; mime: string | null; size: number | null; durasi: number | null } | null;
  replyTo: { id: string; nama: string; cuplikan: string } | null;
  pinned: boolean;
  /** Diubah pengirim → "diedit <waktu>". */
  editedAt?: string | null;
  createdAt: string;
};
type RoomDetail = {
  id: string;
  jenis: string;
  title: string;
  ruang: boolean;
  jumlahAnggota: number;
  pinned: Msg[];
  saya: { peran: string; moderator: boolean; mutedUntil: string | null };
  bisaKirim: boolean;
  ditutup: boolean;
  lainDibacaAt: string | null;
};
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? 'Gagal';
const jam = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const hari = (iso: string) => {
  const d = new Date(iso);
  const t = new Date();
  const y = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === t.toDateString()) return 'Hari ini';
  if (d.toDateString() === y.toDateString()) return 'Kemarin';
  return d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
};
/** "14.32" (hari ini) / "12 Des 14.32" — zona waktu browser. */
const editedLabel = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? jam(iso) : `${d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })} ${jam(iso)}`;
};
const listTime = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? jam(iso) : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
};
const absFile = (u: string) => (/^https?:/.test(u) ? u : `${API}${u}`);

/** WebSocket chat bersama: memanggil onEvent untuk setiap kejadian. */
function useChatSocket(onEvent: (e: { t: string; roomId?: string; message?: Msg; messageId?: string }) => void, openRoom: string | null) {
  const token = useAuthStore((s) => s.accessToken);
  const ref = useRef<WebSocket | null>(null);
  const cb = useRef(onEvent);
  cb.current = onEvent;
  const openRef = useRef(openRoom);
  openRef.current = openRoom;
  useEffect(() => {
    if (!token) return;
    let stop = false;
    let retry = 1000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const connect = () => {
      const ws = new WebSocket(`${API.replace(/^http/, 'ws')}/chat/ws?token=${encodeURIComponent(token)}`);
      ref.current = ws;
      ws.onopen = () => {
        retry = 1000;
        if (openRef.current) ws.send(JSON.stringify({ t: 'open', roomId: openRef.current }));
      };
      ws.onmessage = (ev) => {
        try {
          cb.current(JSON.parse(String(ev.data)));
        } catch {
          /* */
        }
      };
      ws.onclose = () => {
        if (stop) return;
        timer = setTimeout(connect, retry);
        retry = Math.min(retry * 2, 30_000);
      };
    };
    connect();
    const ping = setInterval(() => ref.current?.readyState === 1 && ref.current.send('{"t":"ping"}'), 25_000);
    return () => {
      stop = true;
      clearInterval(ping);
      if (timer) clearTimeout(timer);
      ref.current?.close();
    };
  }, [token]);
  useEffect(() => {
    const ws = ref.current;
    if (ws?.readyState === 1) ws.send(JSON.stringify(openRoom ? { t: 'open', roomId: openRoom } : { t: 'close' }));
  }, [openRoom]);
}

export default function ChatPage() {
  return (
    <Suspense fallback={null}>
      <ChatPageInner />
    </Suspense>
  );
}

function ChatPageInner() {
  const sp = useSearchParams();
  const canModR = useMenuAccess('chat-moderasi', 'read');
  const canModW = useMenuAccess('chat-moderasi', 'write');
  const [tab, setTab] = useState<'chat' | 'laporan' | 'pengaturan'>(sp.get('tab') === 'laporan' ? 'laporan' : 'chat');
  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Judul + deskripsi di baris sendiri, tab di bawahnya (dulu satu baris → deskripsi terjepit di HP). */}
      <div className="flex items-start gap-2">
        <MessageCircle className="w-6 h-6 text-brand-500 mt-0.5 shrink-0" />
        <div className="flex-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 flex flex-wrap items-center gap-2">
            Chat <AppVersionBadge />
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500">Ruang admin, pesan antar-admin, ruang yang Anda ikuti, dan percakapan petugas. Isi chat hanya dibaca anggota percakapan.</p>
        </div>
      </div>
      <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1 pb-0.5">
        {(
          [
            ['chat', 'Percakapan', true],
            ['laporan', 'Laporan', canModR],
            ['pengaturan', 'Pengaturan', canModW],
          ] as const
        )
          .filter((x) => x[2])
          .map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`shrink-0 px-3 py-1.5 rounded-full text-sm ${tab === k ? 'bg-brand-500 text-white font-semibold' : 'bg-white border border-neutral-300 text-neutral-700'}`}>
              {l}
            </button>
          ))}
      </div>
      {tab === 'chat' ? <ChatPane /> : tab === 'laporan' ? <ReportsPane /> : <SettingsPane />}
    </div>
  );
}

function ChatPane() {
  const qc = useQueryClient();
  const canChatW = useMenuAccess('chat', 'write');
  const [scope, setScope] = useState<'semua' | 'ruang' | 'pribadi'>('semua');
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'room' | 'dm' | null>(null);
  const rooms = useQuery({
    queryKey: ['chat', 'rooms', scope],
    queryFn: async () => (await apiClient.get<{ data: RoomRow[] }>('/admin/me/chat/rooms', { params: { scope, portal: 1 } })).data.data,
    refetchInterval: 15_000,
  });
  const onEvent = useCallback(
    (e: { t: string; roomId?: string; message?: Msg; messageId?: string }) => {
      if (e.t === 'msg' || e.t === 'edit' || e.t === 'del' || e.t === 'pin' || e.t === 'read') {
        void qc.invalidateQueries({ queryKey: ['chat', 'rooms'] });
        if (e.roomId) {
          if (e.t === 'msg' && e.message) {
            qc.setQueryData<Msg[]>(['chat', 'msgs', e.roomId], (old) => (old && !old.some((m) => m.id === e.message!.id) ? [...old, e.message!] : old));
          } else if (e.t === 'edit' && e.message) {
            qc.setQueryData<Msg[]>(['chat', 'msgs', e.roomId], (old) => old?.map((m) => (m.id === e.message!.id ? e.message! : m)));
            window.dispatchEvent(new CustomEvent('chat-edit', { detail: e.message }));
          } else void qc.invalidateQueries({ queryKey: ['chat', 'msgs', e.roomId] });
          if (e.t !== 'msg') void qc.invalidateQueries({ queryKey: ['chat', 'room', e.roomId] });
        }
      }
    },
    [qc],
  );
  useChatSocket(onEvent, open);
  return (
    <div
      className="bg-white border border-neutral-200 rounded-xl overflow-hidden flex min-h-[420px]"
      // Tinggi = layar dikurangi judul & bottom dock (--dock-space), supaya kotak tulis tidak tertutup dock di HP.
      style={{ height: 'calc(100dvh - var(--dock-space, 8rem) - 11rem)' }}
    >
      <div className={`w-full md:w-80 border-r border-neutral-100 flex-col ${open ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-2.5 flex flex-wrap gap-1.5 border-b border-neutral-100">
          {(['semua', 'ruang', 'pribadi'] as const).map((s) => (
            <button key={s} onClick={() => setScope(s)} className={`px-2.5 py-1 rounded-full text-xs ${scope === s ? 'bg-brand-500 text-white font-semibold' : 'border border-neutral-300'}`}>
              {s === 'semua' ? 'Semua' : s === 'ruang' ? 'Ruang' : 'Pribadi'}
            </button>
          ))}
          <span className="flex-1" />
          {canChatW ? (
            <button onClick={() => setDialog('room')} title="Ruang admin baru" className="px-2 py-1 rounded-full text-xs border border-neutral-300 inline-flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Ruang
            </button>
          ) : null}
          <button onClick={() => setDialog('dm')} title="Pesan ke admin lain" className="px-2 py-1 rounded-full text-xs border border-neutral-300 inline-flex items-center gap-1">
            <Users className="w-3.5 h-3.5" /> Admin
          </button>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-neutral-100">
          {rooms.isLoading ? (
            <div className="py-8 text-center">
              <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" />
            </div>
          ) : rooms.isError ? (
            <div className="p-4 text-sm text-red-600">{errMsg(rooms.error)}</div>
          ) : (rooms.data ?? []).length === 0 ? (
            <div className="p-6 text-center text-sm text-neutral-400">Belum ada percakapan.</div>
          ) : (
            rooms.data!.map((r) => (
              <button key={r.id} onClick={() => setOpen(r.id)} className={`w-full text-left px-3 py-2.5 flex gap-2.5 hover:bg-brand-50/50 ${open === r.id ? 'bg-brand-50' : ''}`}>
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${r.ruang ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white' : 'bg-brand-50 text-brand-700'}`}>
                  {r.ruang ? <Users className="w-4 h-4" /> : <MessageCircle className="w-4 h-4" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="flex-1 truncate text-sm font-semibold text-neutral-900">{r.title}</span>
                    <span className="text-[10px] text-neutral-400 shrink-0">{r.lastMessage ? listTime(r.lastMessage.at) : ''}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="flex-1 truncate text-xs text-neutral-500">
                      {r.ditutup ? <Lock className="w-3 h-3 inline mr-1" /> : null}
                      {r.lastMessage ? `${r.lastMessage.senderName ? `${r.lastMessage.senderName}: ` : ''}${r.lastMessage.preview}` : 'Belum ada pesan'}
                    </span>
                    {r.muted ? <BellOff className="w-3 h-3 text-neutral-400 shrink-0" /> : null}
                    {r.mention ? <span className="text-[10px] font-bold text-brand-700 shrink-0">@</span> : null}
                    {r.unread ? <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">{r.unread > 99 ? '99+' : r.unread}</span> : null}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
      <div className={`flex-1 min-w-0 ${open ? 'flex' : 'hidden md:flex'} flex-col`}>
        {open ? <RoomView key={open} roomId={open} onBack={() => setOpen(null)} /> : <div className="m-auto text-sm text-neutral-400">Pilih percakapan</div>}
      </div>
      {dialog === 'room' ? <NewRoomDialog onClose={() => setDialog(null)} onDone={(id) => (setDialog(null), setOpen(id))} /> : null}
      {dialog === 'dm' ? <DmDialog onClose={() => setDialog(null)} onDone={(id) => (setDialog(null), setOpen(id))} /> : null}
    </div>
  );
}

function RoomView({ roomId, onBack }: { roomId: string; onBack: () => void }) {
  const qc = useQueryClient();
  const room = useQuery({ queryKey: ['chat', 'room', roomId], queryFn: async () => (await apiClient.get<{ data: RoomDetail }>(`/admin/me/chat/rooms/${roomId}`)).data.data });
  const msgs = useQuery({
    queryKey: ['chat', 'msgs', roomId],
    queryFn: async () => (await apiClient.get<{ data: Msg[] }>(`/admin/me/chat/rooms/${roomId}/messages`, { params: { limit: 60 } })).data.data,
    refetchInterval: 15_000,
  });
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Msg | null>(null);
  /** Pesan teks sendiri yang sedang diubah. */
  const [editing, setEditing] = useState<Msg | null>(null);
  /** Pesan lebih lama (di luar 60 terbaru) yang dimuat lewat "Muat pesan sebelumnya". */
  const [older, setOlder] = useState<Msg[]>([]);
  const [olderMore, setOlderMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [recSec, setRecSec] = useState(0);
  const cfg = useQuery({ queryKey: ['chat', 'config'], queryFn: async () => (await apiClient.get<{ data: { maxImageMb: number; maxVoiceMb: number; maxFileMb?: number } }>('/admin/me/chat/config')).data.data });

  const markRead = useCallback(() => void apiClient.post(`/admin/me/chat/rooms/${roomId}/read`).then(() => qc.invalidateQueries({ queryKey: ['chat', 'rooms'] })).catch(() => {}), [roomId, qc]);
  useEffect(() => {
    // Gulir kotak pesan saja (scrollIntoView ikut menggeser seluruh halaman dashboard).
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (msgs.data?.length) markRead();
  }, [msgs.data?.length, markRead]);
  // Pesan lama (di luar 60 terbaru) ikut diperbarui saat diubah dari HP / tab lain.
  useEffect(() => {
    const h = (ev: Event) => {
      const m = (ev as CustomEvent<Msg>).detail;
      setOlder((o) => (o.some((x) => x.id === m.id) ? o.map((x) => (x.id === m.id ? m : x)) : o));
    };
    window.addEventListener('chat-edit', h);
    return () => window.removeEventListener('chat-edit', h);
  }, []);
  const saveEdit = useMutation({
    mutationFn: async () => (await apiClient.patch<{ data: Msg }>(`/admin/me/chat/messages/${editing!.id}`, { isi: text })).data.data,
    onSuccess: (m) => {
      qc.setQueryData<Msg[]>(['chat', 'msgs', roomId], (old) => old?.map((x) => (x.id === m.id ? m : x)));
      setOlder((o) => o.map((x) => (x.id === m.id ? m : x)));
      setEditing(null);
      setText('');
      void qc.invalidateQueries({ queryKey: ['chat', 'room', roomId] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const submit = () => {
    if (!text.trim()) return;
    if (editing) {
      if (text.trim() === (editing.isi ?? '').trim()) {
        setEditing(null);
        setText('');
      } else if (!saveEdit.isPending) saveEdit.mutate();
    } else if (!send.isPending) send.mutate();
  };
  const loadOlder = async () => {
    const first = older[0] ?? msgs.data?.[0];
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    const el = scrollRef.current;
    const prevH = el?.scrollHeight ?? 0;
    try {
      const r = (await apiClient.get<{ data: Msg[]; meta?: { hasMore?: boolean } }>(`/admin/me/chat/rooms/${roomId}/messages`, { params: { limit: 60, before: first.createdAt } })).data;
      setOlder((o) => [...r.data, ...o]);
      setOlderMore(!!r.meta?.hasMore);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - prevH;
      });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setLoadingOlder(false);
    }
  };

  const send = useMutation({
    mutationFn: async () => (await apiClient.post<{ data: Msg }>(`/admin/me/chat/rooms/${roomId}/messages`, { isi: text, replyToId: reply?.id ?? null })).data.data,
    onSuccess: (m) => {
      setText('');
      setReply(null);
      qc.setQueryData<Msg[]>(['chat', 'msgs', roomId], (old) => (old && !old.some((x) => x.id === m.id) ? [...old, m] : old));
      void qc.invalidateQueries({ queryKey: ['chat', 'rooms'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const upload = useMutation({
    mutationFn: async ({ file, jenis }: { file: Blob; jenis: 'GAMBAR' | 'VOICE' | 'FILE' }) => {
      const fd = new FormData();
      fd.append('jenis', jenis);
      fd.append('file', file, (file as File).name ?? (jenis === 'VOICE' ? 'voice.webm' : 'gambar.jpg'));
      return (await apiClient.post<{ data: Msg }>(`/admin/me/chat/rooms/${roomId}/files`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data.data;
    },
    onSuccess: (m) => qc.setQueryData<Msg[]>(['chat', 'msgs', roomId], (old) => (old && !old.some((x) => x.id === m.id) ? [...old, m] : old)),
    onError: (e) => toast.error(errMsg(e)),
  });
  const act = useMutation({
    mutationFn: async ({ id, what }: { id: string; what: 'pin' | 'unpin' | 'delete' }) =>
      what === 'delete' ? apiClient.delete(`/admin/me/chat/messages/${id}`) : apiClient.post(`/admin/me/chat/messages/${id}/${what}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['chat', 'msgs', roomId] });
      void qc.invalidateQueries({ queryKey: ['chat', 'room', roomId] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const mute = useMutation({
    mutationFn: async (sampai: '8j' | '1m' | 'selalu' | null) => apiClient.post(`/admin/me/chat/rooms/${roomId}/mute`, { sampai }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['chat'] }),
  });

  const pickImage = (f: File | undefined) => {
    if (!f) return;
    const max = (cfg.data?.maxImageMb ?? 10) * 1024 * 1024;
    if (f.size > max) return toast.error(`${f.name} ${(f.size / 1048576).toFixed(1).replace('.', ',')} MB — melebihi batas ${cfg.data?.maxImageMb ?? 10} MB.`);
    upload.mutate({ file: f, jenis: 'GAMBAR' });
  };
  // Dokumen (2.5.2): PDF, Office, teks, CSV, ZIP — maks 20 MB.
  const pickDoc = (f: File | undefined) => {
    if (!f) return;
    const max = (cfg.data?.maxFileMb ?? 20) * 1024 * 1024;
    if (f.size > max) return toast.error(`${f.name} ${(f.size / 1048576).toFixed(1).replace('.', ',')} MB — melebihi batas ${cfg.data?.maxFileMb ?? 20} MB.`);
    upload.mutate({ file: f, jenis: 'FILE' });
  };
  const startRec = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: r.mimeType || 'audio/webm' });
        if (blob.size > (cfg.data?.maxVoiceMb ?? 10) * 1048576) return void toast.error(`Voice note melebihi batas ${cfg.data?.maxVoiceMb ?? 10} MB.`);
        if (blob.size > 0) upload.mutate({ file: blob, jenis: 'VOICE' });
      };
      r.start();
      setRec(r);
      setRecSec(0);
    } catch {
      toast.error('Mikrofon tidak bisa dipakai di browser ini.');
    }
  };
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setRecSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [rec]);

  const d = room.data;
  const list = useMemo(() => {
    const latest = msgs.data ?? [];
    const ids = new Set(latest.map((m) => m.id));
    return [...older.filter((m) => !ids.has(m.id)), ...latest];
  }, [older, msgs.data]);
  const groups = useMemo(() => {
    const out: { day: string; items: Msg[] }[] = [];
    for (const m of list) {
      const day = hari(m.createdAt);
      if (!out.length || out[out.length - 1]!.day !== day) out.push({ day, items: [] });
      out[out.length - 1]!.items.push(m);
    }
    return out;
  }, [list]);
  const muted = !!d?.saya.mutedUntil && new Date(d.saya.mutedUntil).getTime() > Date.now();
  const canSendHere = !!d?.bisaKirim;

  return (
    <>
      <div className="px-4 py-2.5 border-b border-neutral-100 flex items-center gap-2">
        <button onClick={onBack} className="md:hidden p-1 rounded hover:bg-neutral-100">
          <X className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-neutral-900 truncate">{d?.title ?? '…'}</div>
          <div className="text-xs text-neutral-500">{d ? (d.ruang ? `${d.jumlahAnggota} anggota` : d.saya.peran === 'PORTAL' ? 'Dibalas sebagai Admin ECC' : 'Percakapan pribadi') : ''}</div>
        </div>
        {d && d.saya.peran !== 'PORTAL' ? (
          <select value={muted ? 'on' : ''} onChange={(e) => mute.mutate((e.target.value || null) as '8j' | '1m' | 'selalu' | null)} className="text-xs border border-neutral-300 rounded-lg px-2 py-1 max-w-[9.5rem] shrink-0">
            <option value="">{muted ? 'Bunyikan lagi' : 'Notifikasi aktif'}</option>
            {muted ? <option value="on">Dibisukan</option> : null}
            <option value="8j">Bisukan 8 jam</option>
            <option value="1m">Bisukan 1 minggu</option>
            <option value="selalu">Bisukan selalu</option>
          </select>
        ) : null}
      </div>
      {d?.pinned?.length ? (
        <div className="px-4 py-2 bg-brand-50 border-b border-brand-100 space-y-1">
          {d.pinned.map((p) => (
            <div key={p.id} className="text-xs flex items-center gap-1.5">
              <Pin className="w-3 h-3 text-brand-700 shrink-0" />
              <span className="truncate flex-1">
                <b>{p.sender?.nama}:</b> {p.isi ?? (p.jenis === 'GAMBAR' ? 'Gambar' : p.jenis === 'FILE' ? `File · ${p.file?.nama ?? ''}` : 'Voice note')}
              </span>
              {d.saya.moderator ? (
                <button onClick={() => act.mutate({ id: p.id, what: 'unpin' })} className="text-brand-700 hover:underline">
                  Lepas
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 bg-[#FBF7F3] space-y-2">
        {msgs.isLoading ? <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" /> : null}
        {(msgs.data?.length ?? 0) >= 60 && olderMore ? (
          <div className="text-center">
            <button onClick={() => void loadOlder()} disabled={loadingOlder} className="text-xs text-brand-700 bg-white border border-brand-200 rounded-full px-3 py-1 hover:bg-brand-50 inline-flex items-center gap-1">
              {loadingOlder ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Muat pesan sebelumnya
            </button>
          </div>
        ) : null}
        {groups.map((g) => (
          <div key={g.day} className="space-y-2">
            <div className="text-center">
              <span className="text-[11px] text-neutral-500 bg-white border border-neutral-200 rounded-full px-2.5 py-0.5">{g.day}</span>
            </div>
            {g.items.map((m) => (
              <Bubble
                key={m.id}
                m={m}
                showName={!!d?.ruang}
                readTick={!d?.ruang && m.self && !!d?.lainDibacaAt && d.lainDibacaAt >= m.createdAt}
                canMod={!!d?.saya.moderator}
                onReply={() => (setEditing(null), setReply(m))}
                onEdit={canSendHere ? () => (setReply(null), setEditing(m), setText(m.isi ?? '')) : undefined}
                onAct={(what) => act.mutate({ id: m.id, what })}
              />
            ))}
          </div>
        ))}
      </div>
      {d && !d.bisaKirim ? (
        <div className="px-4 py-3 text-xs text-neutral-500 border-t border-neutral-100 flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> {d.ditutup ? 'Percakapan sudah ditutup — riwayat tetap bisa dibaca.' : 'Anda hanya bisa membaca percakapan ini.'}
        </div>
      ) : (
        <div className="border-t border-neutral-100 px-3 py-2 space-y-1.5">
          {editing ? (
            <div className="text-xs bg-brand-50 border border-brand-100 rounded-lg px-2.5 py-1.5 flex items-center gap-2">
              <Pencil className="w-3.5 h-3.5 text-brand-700 shrink-0" />
              <span className="flex-1 truncate">
                <b className="text-brand-800">Mengubah pesan:</b> {editing.isi}
              </span>
              <button onClick={() => (setEditing(null), setText(''))} title="Batal ubah">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : null}
          {reply ? (
            <div className="text-xs bg-neutral-100 rounded-lg px-2.5 py-1.5 flex items-center gap-2">
              <span className="flex-1 truncate">
                Membalas <b>{reply.sender?.nama}</b>: {reply.isi ?? '…'}
              </span>
              <button onClick={() => setReply(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <button onClick={() => fileRef.current?.click()} disabled={upload.isPending} title={`Gambar (maks. ${cfg.data?.maxImageMb ?? 10} MB)`} className="p-2 rounded-full hover:bg-neutral-100 text-neutral-600">
              {upload.isPending ? <Loader2 className="w-5 h-5 animate-spin" /> : <ImagePlus className="w-5 h-5" />}
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => (pickImage(e.target.files?.[0]), (e.target.value = ''))} />
            <button onClick={() => docRef.current?.click()} disabled={upload.isPending} title={`File / dokumen (maks. ${cfg.data?.maxFileMb ?? 20} MB)`} className="p-2 rounded-full hover:bg-neutral-100 text-neutral-600">
              <Paperclip className="w-5 h-5" />
            </button>
            <input
              ref={docRef}
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.txt,.csv,.zip"
              className="hidden"
              onChange={(e) => (pickDoc(e.target.files?.[0]), (e.target.value = ''))}
            />
            {rec ? (
              <div className="flex-1 h-10 rounded-full bg-red-50 border border-red-100 text-red-700 text-sm flex items-center px-3 gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> Merekam {Math.floor(recSec / 60)}:{String(recSec % 60).padStart(2, '0')} · maks. {cfg.data?.maxVoiceMb ?? 10} MB
              </div>
            ) : (
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && text.trim()) {
                    e.preventDefault();
                    submit();
                  }
                  if (e.key === 'Escape' && editing) {
                    setEditing(null);
                    setText('');
                  }
                }}
                rows={1}
                maxLength={4000}
                placeholder="Tulis pesan… (Enter kirim, Shift+Enter baris baru)"
                className="flex-1 resize-none max-h-32 px-3 py-2 border border-neutral-300 rounded-2xl text-sm"
              />
            )}
            {(text.trim() || editing) && !rec ? (
              <button
                onClick={submit}
                disabled={send.isPending || saveEdit.isPending || !text.trim()}
                title={editing ? 'Simpan perubahan' : 'Kirim'}
                className="w-10 h-10 rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center disabled:opacity-50"
              >
                {editing ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
              </button>
            ) : rec ? (
              <button onClick={() => (rec.stop(), setRec(null))} className="w-10 h-10 rounded-full bg-red-600 text-white flex items-center justify-center" title="Berhenti & kirim">
                <Square className="w-4 h-4" fill="white" />
              </button>
            ) : (
              <button onClick={() => void startRec()} title={`Voice note (maks. ${cfg.data?.maxVoiceMb ?? 10} MB)`} className="w-10 h-10 rounded-full hover:bg-neutral-100 text-neutral-600 flex items-center justify-center">
                <Mic className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Bubble({
  m,
  showName,
  readTick,
  canMod,
  onReply,
  onEdit,
  onAct,
}: {
  m: Msg;
  showName: boolean;
  readTick: boolean;
  canMod: boolean;
  onReply: () => void;
  onEdit?: () => void;
  onAct: (w: 'pin' | 'unpin' | 'delete') => void;
}) {
  const [report, setReport] = useState(false);
  if (m.jenis === 'SISTEM')
    return (
      <div className="text-center">
        <span className="text-[11px] text-neutral-600 bg-white border border-neutral-200 rounded-full px-2.5 py-0.5">{m.isi}</span>
      </div>
    );
  return (
    <div className={`group flex ${m.self ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm ${m.self ? 'bg-brand-500 text-white' : 'bg-white border border-neutral-100'}`}>
        {showName && !m.self && m.sender ? (
          <div className="text-[11px] font-bold text-brand-700">
            {m.sender.nama}
            {m.sender.cabang ? <span className="font-normal text-neutral-500"> · {m.sender.cabang}</span> : null}
            {m.sender.peran === 'MODERATOR' ? <span className="ml-1 text-[9px] bg-brand-700 text-white rounded px-1">MODERATOR</span> : null}
          </div>
        ) : null}
        {m.replyTo ? (
          <div className={`text-[11px] border-l-2 pl-2 mb-1 ${m.self ? 'border-white/60 text-white/80' : 'border-brand-300 text-neutral-500'}`}>
            <b>{m.replyTo.nama}</b> {m.replyTo.cuplikan}
          </div>
        ) : null}
        {m.deleted ? (
          <i className={m.self ? 'text-white/80' : 'text-neutral-400'}>Pesan dihapus</i>
        ) : (
          <>
            {m.file && m.jenis === 'GAMBAR' ? (
              <a href={absFile(m.file.url)} target="_blank" rel="noopener noreferrer">
                <img src={absFile(m.file.thumbUrl ?? m.file.url)} alt="" className="rounded-lg max-h-64 mb-1" />
              </a>
            ) : null}
            {m.file && m.jenis === 'VOICE' ? <audio controls preload="none" src={absFile(m.file.url)} className="h-9 max-w-[240px]" /> : null}
            {m.file && m.jenis === 'FILE' ? (
              <a
                href={absFile(m.file.url)}
                target="_blank"
                rel="noopener noreferrer"
                className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 mb-1 max-w-[280px] ${m.self ? 'bg-white/15' : 'bg-neutral-50 border border-neutral-200'}`}
              >
                <span className={`w-9 h-9 rounded-lg inline-flex items-center justify-center shrink-0 ${m.self ? 'bg-white/25 text-white' : 'bg-gradient-to-br from-brand-500 to-brand-700 text-white'}`}>
                  <FileText className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold truncate">{m.file.nama ?? 'Dokumen'}</span>
                  <span className={`block text-[11px] ${m.self ? 'text-white/80' : 'text-neutral-500'}`}>
                    {m.file.size ? `${(m.file.size / 1048576).toFixed(m.file.size < 10485760 ? 1 : 0).replace('.', ',')} MB` : ''} · buka / unduh
                  </span>
                </span>
              </a>
            ) : null}
            {m.isi ? <div className="whitespace-pre-wrap break-words">{m.isi}</div> : null}
          </>
        )}
        <div className={`text-[10px] mt-0.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 ${m.self ? 'text-white/75' : 'text-neutral-400'}`}>
          {/* Layar sentuh (tanpa hover): tombol aksi selalu tampil */}
          <span className="inline-flex flex-wrap gap-x-2 [@media(hover:hover)]:hidden [@media(hover:hover)]:group-hover:inline-flex">
            {!m.deleted ? (
              <button onClick={onReply} className="hover:underline">
                Balas
              </button>
            ) : null}
            {m.self && m.jenis === 'TEKS' && !m.deleted && onEdit ? (
              <button onClick={onEdit} className="hover:underline inline-flex items-center gap-0.5">
                <Pencil className="w-3 h-3" /> Ubah
              </button>
            ) : null}
            {canMod && !m.deleted ? (
              <button onClick={() => onAct(m.pinned ? 'unpin' : 'pin')} className="hover:underline">
                {m.pinned ? 'Lepas sematan' : 'Sematkan'}
              </button>
            ) : null}
            {(m.self || canMod) && !m.deleted ? (
              <button onClick={() => confirm('Hapus pesan ini?') && onAct('delete')} className="hover:underline inline-flex items-center gap-0.5">
                <Trash2 className="w-3 h-3" /> Hapus
              </button>
            ) : null}
            {!m.self && !m.deleted ? (
              <button onClick={() => setReport(true)} className="hover:underline inline-flex items-center gap-0.5">
                <Flag className="w-3 h-3" /> Laporkan
              </button>
            ) : null}
          </span>
          {m.pinned ? <Pin className="w-3 h-3" /> : null}
          {m.editedAt && !m.deleted ? (
            <span className="italic" title={`Diubah ${new Date(m.editedAt).toLocaleString('id-ID')}`}>
              diedit {editedLabel(m.editedAt)} ·
            </span>
          ) : null}
          {jam(m.createdAt)}
          {m.self && !showName ? <span>{readTick ? '✓✓' : '✓'}</span> : null}
        </div>
      </div>
      {report ? <ReportDialog messageId={m.id} onClose={() => setReport(false)} /> : null}
    </div>
  );
}

function ReportDialog({ messageId, onClose }: { messageId: string; onClose: () => void }) {
  const [alasan, setAlasan] = useState<'TIDAK_PANTAS' | 'SPAM' | 'BAHAYA' | 'LAINNYA'>('TIDAK_PANTAS');
  const send = useMutation({
    mutationFn: async () => apiClient.post(`/admin/me/chat/messages/${messageId}/report`, { alasan }),
    onSuccess: () => (toast.success('Laporan terkirim'), onClose()),
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Modal title="Laporkan pesan" onClose={onClose}>
      {(
        [
          ['TIDAK_PANTAS', 'Tidak pantas / menyinggung'],
          ['SPAM', 'Spam / jualan'],
          ['BAHAYA', 'Membahayakan anak / orang lain'],
          ['LAINNYA', 'Lainnya'],
        ] as const
      ).map(([k, l]) => (
        <label key={k} className={`block px-3 py-2 rounded-lg border text-sm cursor-pointer ${alasan === k ? 'border-brand-500 bg-brand-50 font-semibold' : 'border-neutral-200'}`}>
          <input type="radio" className="hidden" checked={alasan === k} onChange={() => setAlasan(k)} /> {l}
        </label>
      ))}
      <p className="text-xs text-neutral-500">Admin pusat akan melihat pesan ini dan 10 pesan di sekitarnya.</p>
      <button onClick={() => send.mutate()} disabled={send.isPending} className="w-full h-9 rounded-lg bg-brand-500 text-white text-sm font-semibold">
        Kirim laporan
      </button>
    </Modal>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl p-5 w-full max-w-md space-y-2.5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center">
          <h3 className="flex-1 font-semibold text-neutral-900">{title}</h3>
          <button onClick={onClose}>
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function PeoplePicker({ onPick, exclude }: { onPick: (p: { id: string; nama: string }) => void; exclude: Set<string> }) {
  const [q, setQ] = useState('');
  const dq = useDebounce(q, 300);
  const r = useQuery({
    queryKey: ['chat', 'kandidat', dq],
    enabled: dq.length >= 2,
    queryFn: async () => (await apiClient.get<{ data: { id: string; nama: string; cabang: string | null }[] }>('/admin/chat/kandidat', { params: { q: dq } })).data.data,
  });
  return (
    <div className="border border-neutral-200 rounded-lg">
      <div className="flex items-center gap-2 px-2 border-b border-neutral-100">
        <Search className="w-4 h-4 text-neutral-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari pengguna Portal (min. 2 huruf)" className="flex-1 py-2 text-sm outline-none" />
      </div>
      <div className="max-h-48 overflow-y-auto divide-y divide-neutral-100">
        {(r.data ?? [])
          .filter((p) => !exclude.has(p.id))
          .map((p) => (
            <button key={p.id} onClick={() => onPick(p)} className="w-full text-left px-3 py-2 text-sm hover:bg-brand-50 flex">
              <span className="flex-1 truncate">{p.nama}</span>
              <span className="text-xs text-neutral-500 ml-2 shrink-0 max-w-[40%] truncate">{p.cabang}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

function NewRoomDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [nama, setNama] = useState('');
  const [people, setPeople] = useState<{ id: string; nama: string }[]>([]);
  const create = useMutation({
    mutationFn: async () => (await apiClient.post<{ data: { roomId: string } }>('/admin/chat/rooms', { nama: nama.trim(), memberIds: people.map((p) => p.id) })).data.data.roomId,
    onSuccess: onDone,
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Modal title="Ruang admin baru" onClose={onClose}>
      <input value={nama} onChange={(e) => setNama(e.target.value.slice(0, 100))} placeholder="Nama ruang, mis. Admin Jakarta" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" />
      <div className="flex flex-wrap gap-1.5">
        {people.map((p) => (
          <span key={p.id} className="text-xs bg-brand-50 border border-brand-200 rounded-full px-2 py-0.5 inline-flex items-center gap-1">
            {p.nama}
            <button onClick={() => setPeople((s) => s.filter((x) => x.id !== p.id))}>
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
      </div>
      <PeoplePicker exclude={new Set(people.map((p) => p.id))} onPick={(p) => setPeople((s) => [...s, p])} />
      <p className="text-xs text-neutral-500">Anda menjadi moderator ruang ini. Ruang admin juga tampil di Els App para anggota.</p>
      <button onClick={() => create.mutate()} disabled={nama.trim().length < 3 || create.isPending} className="w-full h-9 rounded-lg bg-brand-500 text-white text-sm font-semibold disabled:opacity-40">
        Buat ruang
      </button>
    </Modal>
  );
}

function DmDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const go = useMutation({
    mutationFn: async (jemaatId: string) => (await apiClient.post<{ data: { roomId: string } }>('/admin/chat/dm', { jemaatId })).data.data.roomId,
    onSuccess: onDone,
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Modal title="Pesan ke admin lain" onClose={onClose}>
      <PeoplePicker exclude={new Set()} onPick={(p) => go.mutate(p.id)} />
    </Modal>
  );
}

type Report = {
  messageId: string;
  room: { id: string; nama: string; jenis: string };
  alasan: string[];
  catatan: string[];
  pelapor: string[];
  status: string;
  tindakan: string | null;
  createdAt: string;
  konteks: Msg[];
};

function ReportsPane() {
  const qc = useQueryClient();
  const canW = useMenuAccess('chat-moderasi', 'write');
  const [status, setStatus] = useState<'BARU' | 'SELESAI'>('BARU');
  const r = useQuery({ queryKey: ['chat', 'reports', status], queryFn: async () => (await apiClient.get<{ data: Report[] }>('/admin/chat/reports', { params: { status } })).data.data });
  const act = useMutation({
    mutationFn: async ({ messageId, tindakan }: { messageId: string; tindakan: string }) => apiClient.post(`/admin/chat/reports/${messageId}/tindak`, { tindakan }),
    onSuccess: () => (toast.success('Laporan ditindaklanjuti'), void qc.invalidateQueries({ queryKey: ['chat', 'reports'] })),
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div className="space-y-3">
      <div className="flex gap-1.5">
        {(['BARU', 'SELESAI'] as const).map((s) => (
          <button key={s} onClick={() => setStatus(s)} className={`px-3 py-1 rounded-full text-xs ${status === s ? 'bg-brand-500 text-white font-semibold' : 'border border-neutral-300'}`}>
            {s === 'BARU' ? 'Belum ditindak' : 'Selesai'}
          </button>
        ))}
      </div>
      <p className="text-xs text-neutral-500 flex items-center gap-1">
        <Lock className="w-3.5 h-3.5" /> Hanya pesan yang dilaporkan + 10 pesan di sekitarnya yang terlihat. Semua tindakan tercatat di audit.
      </p>
      {r.isLoading ? <Loader2 className="w-5 h-5 animate-spin text-neutral-400" /> : null}
      {(r.data ?? []).length === 0 && !r.isLoading ? <div className="text-sm text-neutral-400 py-8 text-center">Tidak ada laporan.</div> : null}
      {(r.data ?? []).map((rep) => (
        <div key={rep.messageId} className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
            <Flag className="w-3.5 h-3.5 text-red-600" />
            <span className="font-semibold text-neutral-800">{rep.alasan.join(', ')}</span>· {rep.room.nama} · dilaporkan oleh {rep.pelapor.join(', ')}
            <span className="sm:ml-auto">{new Date(rep.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</span>
          </div>
          {rep.catatan.length ? <div className="text-xs text-neutral-600">Catatan pelapor: {rep.catatan.join(' · ')}</div> : null}
          <div className="bg-neutral-50 rounded-lg p-2 space-y-1 max-h-72 overflow-y-auto">
            {rep.konteks.map((m) => (
              <div key={m.id} className={`text-xs px-2 py-1 rounded ${m.id === rep.messageId ? 'bg-red-50 border border-red-200' : ''}`}>
                <span className="text-neutral-400">{new Date(m.createdAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>{' '}
                <b>{m.sender?.nama ?? 'Sistem'}:</b> {m.deleted ? <i>Pesan dihapus</i> : (m.isi ?? (m.jenis === 'GAMBAR' ? 'Gambar' : m.jenis === 'VOICE' ? 'Voice note' : m.jenis === 'FILE' ? `File · ${m.file?.nama ?? ''}` : ''))}
                {m.file?.thumbUrl && m.id === rep.messageId ? <img src={absFile(m.file.thumbUrl)} alt="" className="mt-1 max-h-32 rounded" /> : null}
              </div>
            ))}
          </div>
          {status === 'BARU' && canW ? (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => act.mutate({ messageId: rep.messageId, tindakan: 'HAPUS' })} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold">
                Hapus pesan
              </button>
              <button onClick={() => act.mutate({ messageId: rep.messageId, tindakan: 'PERINGATKAN' })} className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs">
                Peringatkan
              </button>
              <button onClick={() => confirm('Hapus pesan & keluarkan pengirim dari ruang ini?') && act.mutate({ messageId: rep.messageId, tindakan: 'KELUARKAN' })} className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs">
                Keluarkan dari ruang
              </button>
              <button onClick={() => act.mutate({ messageId: rep.messageId, tindakan: 'ABAIKAN' })} className="px-3 py-1.5 rounded-lg border border-neutral-300 text-xs">
                Abaikan
              </button>
            </div>
          ) : rep.tindakan ? (
            <div className="text-xs text-neutral-500">Tindakan: {rep.tindakan.toLowerCase()}</div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function SettingsPane() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ['chat', 'admin-config'], queryFn: async () => (await apiClient.get<{ data: { enabled: boolean; maxImageMb: number; maxVoiceMb: number } }>('/admin/chat/config')).data.data });
  const [f, setF] = useState<{ enabled: boolean; maxImageMb: number; maxVoiceMb: number } | null>(null);
  useEffect(() => {
    if (cfg.data && !f) setF(cfg.data);
  }, [cfg.data, f]);
  const save = useMutation({
    mutationFn: async (v: { enabled: boolean; maxImageMb: number; maxVoiceMb: number }) => (await apiClient.put('/admin/chat/config', v)).data,
    onSuccess: () => (toast.success('Pengaturan chat disimpan'), void qc.invalidateQueries({ queryKey: ['chat'] })),
    onError: (e) => toast.error(errMsg(e)),
  });
  if (!f) return <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />;
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-4 max-w-xl space-y-4">
      <div className={`flex items-center gap-3 rounded-lg p-3 border ${f.enabled ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'}`}>
        <Power className={`w-5 h-5 ${f.enabled ? 'text-emerald-600' : 'text-red-600'}`} />
        <div className="flex-1">
          <div className="font-semibold text-sm">{f.enabled ? 'Chat aktif' : 'Chat dimatikan'}</div>
          <div className="text-xs text-neutral-500">Saklar darurat — dimatikan: ikon & halaman chat hilang dari Els App dan Portal tanpa update app. Pesan tetap tersimpan.</div>
        </div>
        <button
          onClick={() => {
            const next = { ...f, enabled: !f.enabled };
            if (!next.enabled && !confirm('Matikan chat untuk semua jemaat & admin?')) return;
            setF(next);
            save.mutate(next);
          }}
          className={`w-11 h-6 rounded-full relative ${f.enabled ? 'bg-brand-500' : 'bg-neutral-300'}`}
        >
          <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${f.enabled ? 'right-0.5' : 'left-0.5'}`} />
        </button>
      </div>
      <div>
        <div className="text-sm font-semibold">Batas ukuran file</div>
        <p className="text-xs text-neutral-500">Ditampilkan ke jemaat saat mau melampirkan. Hanya ukuran yang dibatasi (tanpa batas resolusi / durasi).</p>
        <div className="grid grid-cols-2 gap-3 mt-2 text-sm">
          <label>
            Gambar (MB)
            <input type="number" min={1} max={50} value={f.maxImageMb} onChange={(e) => setF({ ...f, maxImageMb: Number(e.target.value) })} className="mt-1 w-full px-2 py-1.5 border border-neutral-300 rounded-lg" />
          </label>
          <label>
            Voice note (MB)
            <input type="number" min={1} max={50} value={f.maxVoiceMb} onChange={(e) => setF({ ...f, maxVoiceMb: Number(e.target.value) })} className="mt-1 w-full px-2 py-1.5 border border-neutral-300 rounded-lg" />
          </label>
        </div>
      </div>
      <button onClick={() => save.mutate(f)} disabled={save.isPending} className="h-9 px-4 rounded-lg bg-brand-500 text-white text-sm font-semibold">
        Simpan
      </button>
    </div>
  );
}
