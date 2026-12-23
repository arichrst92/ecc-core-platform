'use client';

/**
 * Bagian bersama Approval Homecell & Zona (2026-12):
 *  - ChangeDiff        tabel sebelum → sesudah satu pengajuan
 *  - MyPendingChanges  pengajuan saya (menunggu / baru diputuskan) di halaman Homecell & Zona
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';

export type ChangeEntity = 'HOMECELL' | 'ZONA';
export type ChangeAction = 'CREATE' | 'UPDATE' | 'DELETE';
export interface ChangeRequest {
  id: string;
  entity: ChangeEntity;
  action: ChangeAction;
  targetId: string | null;
  targetNama: string;
  cabang: { id: string; nama: string }[];
  payload: Record<string, unknown> | null;
  before: Record<string, unknown> | null;
  refs: Record<string, string>;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  catatan: string | null;
  resultId: string | null;
  requestedBy: { id: string; nama: string } | null;
  decidedBy: { id: string; nama: string } | null;
  decidedAt: string | null;
  createdAt: string;
}

export const ENTITY_LABEL: Record<ChangeEntity, string> = { HOMECELL: 'Homecell', ZONA: 'Zona' };
export const ACTION_LABEL: Record<ChangeAction, string> = { CREATE: 'Buat', UPDATE: 'Ubah', DELETE: 'Hapus' };

const FIELD_LABEL: Record<string, string> = {
  nama: 'Nama',
  deskripsi: 'Deskripsi',
  alamat: 'Alamat',
  mapsUrl: 'Lokasi (Google Maps)',
  areaId: 'Zona',
  cabangId: 'Cabang',
  picJemaatId: 'PIC',
  pastorIds: 'Pastor zona',
  kategori: 'Kategori',
  usiaMin: 'Usia minimal',
  usiaMax: 'Usia maksimal',
  isActive: 'Aktif',
};
const HIDDEN = new Set(['latitude', 'longitude', 'id', 'createdAt', 'updatedAt']);
const KATEGORI: Record<string, string> = { SINGLE: 'Single', COUPLE: 'Couple', ANAK: 'Anak' };

function show(key: string, v: unknown, refs: Record<string, string>): string {
  if (v === undefined) return '—';
  if (v === null || v === '') return '(kosong)';
  if (typeof v === 'boolean') return v ? 'Ya' : 'Tidak';
  if (key === 'kategori' && typeof v === 'string') return KATEGORI[v] ?? v;
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'string' ? refs[x] ?? x : String(x))).join(', ') : '(kosong)';
  if (typeof v === 'string') return refs[v] ?? v;
  return String(v);
}

export function ChangeDiff({ row }: { row: ChangeRequest }) {
  if (row.action === 'DELETE') {
    return (
      <div className="mt-3 text-sm rounded-lg bg-red-50 text-red-700 px-3 py-2">
        {ENTITY_LABEL[row.entity]} ini akan dihapus{row.entity === 'HOMECELL' ? ' beserta data anggotanya' : ''}.
      </div>
    );
  }
  const p = row.payload ?? {};
  const b = row.before ?? {};
  const keys = Object.keys(p).filter((k) => !HIDDEN.has(k) && (row.action === 'CREATE' || JSON.stringify(p[k] ?? null) !== JSON.stringify(b[k] ?? null)));
  if (!keys.length) return <div className="mt-3 text-xs text-neutral-500">Tidak ada perubahan data.</div>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-neutral-500">
            <th className="py-1 pr-3 font-medium w-40">Data</th>
            {row.action === 'UPDATE' ? <th className="py-1 pr-3 font-medium">Sebelum</th> : null}
            <th className="py-1 font-medium">{row.action === 'UPDATE' ? 'Sesudah' : 'Isi'}</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k} className="border-t border-neutral-100 align-top">
              <td className="py-1.5 pr-3 text-neutral-600">{FIELD_LABEL[k] ?? k}</td>
              {row.action === 'UPDATE' ? <td className="py-1.5 pr-3 text-neutral-500 line-through decoration-neutral-300 break-words">{show(k, b[k], row.refs)}</td> : null}
              <td className="py-1.5 text-neutral-900 font-medium break-words">{show(k, p[k], row.refs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STATUS_TXT: Record<ChangeRequest['status'], { label: string; cls: string }> = {
  PENDING: { label: 'Menunggu persetujuan', cls: 'bg-amber-100 text-amber-800' },
  APPROVED: { label: 'Disetujui', cls: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'Ditolak', cls: 'bg-red-100 text-red-700' },
  CANCELLED: { label: 'Dibatalkan', cls: 'bg-neutral-100 text-neutral-600' },
};

/** Pengajuan saya untuk satu jenis (menunggu + yang diputuskan 7 hari terakhir). */
export function MyPendingChanges({ entity }: { entity: ChangeEntity }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['change-requests-mine', entity],
    queryFn: async () => (await apiClient.get<{ data: ChangeRequest[] }>('/admin/homecell-approval/mine', { params: { entity } })).data.data,
    refetchInterval: 60_000,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => apiClient.post(`/admin/homecell-approval/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success('Pengajuan dibatalkan');
      qc.invalidateQueries({ queryKey: ['change-requests-mine'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error?.message ?? 'Gagal membatalkan'),
  });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <div className="bg-white border border-amber-200 rounded-xl p-3 space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
        <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500 to-amber-700 flex items-center justify-center">
          <Clock className="w-4 h-4 text-white" />
        </div>
        Pengajuan {ENTITY_LABEL[entity].toLowerCase()} Anda
      </div>
      <div className="divide-y divide-neutral-100">
        {rows.map((r) => (
          <div key={r.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-neutral-700 min-w-0 flex-1 basis-56 break-words">
              {ACTION_LABEL[r.action]} <b>{r.targetNama}</b>
              {r.catatan && r.status === 'REJECTED' ? <span className="text-neutral-500"> — {r.catatan}</span> : null}
            </span>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${STATUS_TXT[r.status].cls}`}>{STATUS_TXT[r.status].label}</span>
            {r.status === 'PENDING' ? (
              <button
                onClick={() => cancel.mutate(r.id)}
                disabled={cancel.isPending}
                className="inline-flex items-center gap-1 text-xs text-neutral-600 hover:text-red-600"
              >
                <X className="w-3.5 h-3.5" /> Batalkan
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <p className="text-[11px] text-neutral-500">Perubahan diterapkan setelah disetujui approver (Role Access: Approval Homecell &amp; Zona).</p>
    </div>
  );
}
