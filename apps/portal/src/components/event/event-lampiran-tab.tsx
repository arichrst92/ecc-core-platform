'use client';

/**
 * Tab "Lampiran" di detail event (2026-12): rundown, brosur, materi, dll.
 * Dilihat jemaat di detail event Els App 2.5.2, Els App web, dan website publik.
 * Visibilitas per file: Semua yang bisa melihat event / Hanya peserta terdaftar.
 */
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  ArrowDown,
  ArrowUp,
  Download,
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  Globe,
  Lock,
  Paperclip,
  Pencil,
  Presentation,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { ConfirmDelete } from '@/components/crud/confirm-delete';
import { AppVersionBadge } from '@/components/ui/app-version-badge';

type Visibilitas = 'SEMUA' | 'PESERTA';
interface Lampiran {
  id: string;
  nama: string;
  deskripsi: string | null;
  fileUrl: string;
  fileMime: string;
  fileName: string | null;
  fileSize: number | null;
  visibilitas: Visibilitas;
  urutan: number;
  createdAt: string;
}

const MAX_MB = 20;
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.gif,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt';
const errMsg = (e: any, fb: string) => e?.response?.data?.error?.message ?? fb;

export function fileIconFor(mime: string) {
  if (mime.startsWith('image/')) return FileImage;
  if (mime.includes('pdf') || mime.includes('word') || mime.startsWith('text/')) return FileText;
  if (mime.includes('sheet') || mime.includes('excel')) return FileSpreadsheet;
  if (mime.includes('presentation') || mime.includes('powerpoint')) return Presentation;
  return FileIcon;
}

export function fmtSize(n: number | null) {
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

const VIS_OPTS: { v: Visibilitas; label: string; hint: string; Icon: typeof Globe }[] = [
  { v: 'SEMUA', label: 'Semua yang bisa melihat event', hint: 'Termasuk website publik bila event publik', Icon: Globe },
  { v: 'PESERTA', label: 'Hanya peserta terdaftar', hint: 'Terdaftar (diri / keluarga) & pelayan event', Icon: Lock },
];

function VisChip({ v }: { v: Visibilitas }) {
  return v === 'PESERTA' ? (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
      <Lock className="w-3 h-3" /> Khusus peserta
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
      <Globe className="w-3 h-3" /> Semua
    </span>
  );
}

function VisPicker({ value, onChange }: { value: Visibilitas; onChange: (v: Visibilitas) => void }) {
  return (
    <div className="grid sm:grid-cols-2 gap-2">
      {VIS_OPTS.map((o) => (
        <button
          key={o.v}
          type="button"
          onClick={() => onChange(o.v)}
          className={`text-left p-3 rounded-lg border flex gap-2.5 items-start ${
            value === o.v ? 'border-brand-500 bg-brand-50/60 ring-1 ring-brand-500' : 'border-neutral-200 hover:border-neutral-300'
          }`}
        >
          <span
            className={`w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0 ${
              value === o.v ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white' : 'bg-neutral-100 text-neutral-500'
            }`}
          >
            <o.Icon className="w-3.5 h-3.5" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-neutral-800">{o.label}</span>
            <span className="block text-xs text-neutral-500">{o.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

const inputCls = 'w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-brand-500';

export function EventLampiranTab({ eventId, canWrite }: { eventId: string; canWrite: boolean }) {
  const qc = useQueryClient();
  const apiBase = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';
  const key = ['event-lampiran', eventId];
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async () => (await apiClient.get(`/admin/event/${eventId}/lampiran`)).data as { data: Lampiran[]; meta: { max: number } },
  });
  const rows = data?.data ?? [];
  const max = data?.meta.max ?? 20;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['event', 'detail', eventId] });
  };

  // Form unggah
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [nama, setNama] = useState('');
  const [deskripsi, setDeskripsi] = useState('');
  const [vis, setVis] = useState<Visibilitas>('SEMUA');
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Lampiran | null>(null);
  const [deleting, setDeleting] = useState<Lampiran | null>(null);

  function pick(f: File | undefined | null) {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) return setErr(`File terlalu besar. Maksimal ${MAX_MB} MB.`);
    setErr(null);
    setFile(f);
    if (!nama.trim()) setNama(f.name.replace(/\.[^.]+$/, '').slice(0, 200));
  }

  const upload = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.append('nama', nama.trim());
      fd.append('deskripsi', deskripsi.trim());
      fd.append('visibilitas', vis);
      fd.append('file', file!);
      return apiClient.post(`/admin/event/${eventId}/lampiran`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
    },
    onSuccess: () => {
      toast.success('Lampiran diunggah');
      setFile(null);
      setNama('');
      setDeskripsi('');
      setVis('SEMUA');
      if (fileRef.current) fileRef.current.value = '';
      refresh();
    },
    onError: (e: any) => setErr(errMsg(e, 'Gagal mengunggah lampiran')),
  });

  const reorder = useMutation({
    mutationFn: async (ids: string[]) => apiClient.put(`/admin/event/${eventId}/lampiran/urutan`, { ids }),
    onSuccess: refresh,
    onError: (e: any) => toast.error(errMsg(e, 'Gagal mengubah urutan')),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => apiClient.delete(`/admin/event/${eventId}/lampiran/${id}`),
    onSuccess: () => {
      toast.success('Lampiran dihapus');
      setDeleting(null);
      refresh();
    },
    onError: (e: any) => toast.error(errMsg(e, 'Gagal menghapus')),
  });

  function move(i: number, d: -1 | 1) {
    const ids = rows.map((r) => r.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    reorder.mutate(ids);
  }

  function submit() {
    if (!file) return setErr('Pilih file dulu.');
    if (nama.trim().length < 2) return setErr('Nama lampiran minimal 2 karakter.');
    setErr(null);
    upload.mutate();
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-neutral-200 p-4">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white inline-flex items-center justify-center shrink-0">
            <Paperclip className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h3 className="font-semibold text-neutral-900 flex flex-wrap items-center gap-2">
              Lampiran event <AppVersionBadge />
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              Rundown, brosur, peta, materi — tampil di detail event Els App, Els App web, dan website. PDF, gambar, Word, Excel,
              PowerPoint, teks · maks {MAX_MB} MB · maks {max} file. Tidak ikut tersalin saat event diduplikasi.
            </p>
          </div>
        </div>

        {canWrite && rows.length < max ? (
          <div className="mt-4 space-y-3 border-t border-neutral-100 pt-4">
            <div
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                pick(e.dataTransfer.files?.[0]);
              }}
              className="cursor-pointer border-2 border-dashed border-neutral-300 hover:border-brand-400 rounded-lg p-4 text-center text-sm text-neutral-600"
            >
              <Upload className="w-5 h-5 mx-auto mb-1 text-neutral-400" />
              {file ? (
                <span className="font-medium text-neutral-800 break-all">
                  {file.name} · {fmtSize(file.size)}
                </span>
              ) : (
                'Klik atau tarik file ke sini'
              )}
              <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs font-semibold text-neutral-600">Nama lampiran</span>
                <input className={inputCls} value={nama} maxLength={200} onChange={(e) => setNama(e.target.value)} placeholder="mis. Rundown acara" />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-neutral-600">Keterangan (opsional)</span>
                <input className={inputCls} value={deskripsi} maxLength={1000} onChange={(e) => setDeskripsi(e.target.value)} />
              </label>
            </div>
            <div>
              <span className="text-xs font-semibold text-neutral-600">Bisa dilihat oleh</span>
              <div className="mt-1">
                <VisPicker value={vis} onChange={setVis} />
              </div>
            </div>
            {err ? <p className="text-sm text-red-600">{err}</p> : null}
            <div className="flex justify-end">
              <button
                onClick={submit}
                disabled={upload.isPending}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                <Upload className="w-4 h-4" /> {upload.isPending ? 'Mengunggah…' : 'Unggah lampiran'}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="bg-white rounded-xl border border-neutral-200 divide-y divide-neutral-100">
        {isLoading ? (
          <p className="p-4 text-sm text-neutral-500">Memuat…</p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-sm text-neutral-500 text-center">Belum ada lampiran.</p>
        ) : (
          rows.map((r, i) => {
            const Icon = fileIconFor(r.fileMime);
            return (
              <div key={r.id} className="p-3 sm:p-4 flex gap-3 items-start">
                <span className="w-10 h-10 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white inline-flex items-center justify-center shrink-0">
                  <Icon className="w-5 h-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-neutral-900 break-words [overflow-wrap:anywhere]">{r.nama}</span>
                    <VisChip v={r.visibilitas} />
                  </div>
                  {r.deskripsi ? <p className="text-sm text-neutral-600 break-words [overflow-wrap:anywhere]">{r.deskripsi}</p> : null}
                  <p className="text-xs text-neutral-400 break-all">
                    {[r.fileName, fmtSize(r.fileSize)].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <a
                    href={`${apiBase}${r.fileUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    title="Buka"
                    className="p-2 rounded-lg text-neutral-500 hover:bg-neutral-100"
                  >
                    <Download className="w-4 h-4" />
                  </a>
                  {canWrite ? (
                    <>
                      <button title="Naik" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} className="p-2 rounded-lg text-neutral-500 hover:bg-neutral-100 disabled:opacity-30 hidden sm:inline-flex">
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button title="Turun" disabled={i === rows.length - 1 || reorder.isPending} onClick={() => move(i, 1)} className="p-2 rounded-lg text-neutral-500 hover:bg-neutral-100 disabled:opacity-30 hidden sm:inline-flex">
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button title="Ubah" onClick={() => setEditing(r)} className="p-2 rounded-lg text-neutral-500 hover:bg-neutral-100">
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button title="Hapus" onClick={() => setDeleting(r)} className="p-2 rounded-lg text-red-500 hover:bg-red-50">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      {editing ? <EditModal eventId={eventId} row={editing} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
      <ConfirmDelete
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        loading={remove.isPending}
        title="Hapus lampiran?"
        itemName={deleting?.nama}
      />
    </div>
  );
}

function EditModal({ eventId, row, onClose, onSaved }: { eventId: string; row: Lampiran; onClose: () => void; onSaved: () => void }) {
  const [nama, setNama] = useState(row.nama);
  const [deskripsi, setDeskripsi] = useState(row.deskripsi ?? '');
  const [vis, setVis] = useState<Visibilitas>(row.visibilitas);
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () =>
      apiClient.patch(`/admin/event/${eventId}/lampiran/${row.id}`, { nama: nama.trim(), deskripsi: deskripsi.trim() || null, visibilitas: vis }),
    onSuccess: () => {
      toast.success('Lampiran diperbarui');
      onSaved();
      onClose();
    },
    onError: (e: any) => setErr(errMsg(e, 'Gagal menyimpan')),
  });
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40 backdrop-blur-sm" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 pointer-events-none">
        <div className="pointer-events-auto bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-xl p-4 sm:p-5 space-y-3 max-h-[90vh] overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-neutral-900">Ubah lampiran</h3>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          <label className="block">
            <span className="text-xs font-semibold text-neutral-600">Nama lampiran</span>
            <input className={inputCls} value={nama} maxLength={200} onChange={(e) => setNama(e.target.value)} />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-neutral-600">Keterangan (opsional)</span>
            <textarea className={inputCls} rows={2} value={deskripsi} maxLength={1000} onChange={(e) => setDeskripsi(e.target.value)} />
          </label>
          <div>
            <span className="text-xs font-semibold text-neutral-600">Bisa dilihat oleh</span>
            <div className="mt-1">
              <VisPicker value={vis} onChange={setVis} />
            </div>
          </div>
          {err ? <p className="text-sm text-red-600">{err}</p> : null}
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className="px-4 py-2 rounded-lg border border-neutral-300 text-sm font-semibold text-neutral-700">
              Batal
            </button>
            <button
              onClick={() => (nama.trim().length < 2 ? setErr('Nama lampiran minimal 2 karakter.') : save.mutate())}
              disabled={save.isPending}
              className="px-4 py-2 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white text-sm font-semibold disabled:opacity-60"
            >
              {save.isPending ? 'Menyimpan…' : 'Simpan'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
