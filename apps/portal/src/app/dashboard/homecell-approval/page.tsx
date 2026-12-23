'use client';

/**
 * Approval Homecell & Zona (2026-12).
 * Buat / ubah / hapus homecell dan zona di Portal oleh admin tanpa akses approval
 * disimpan sebagai pengajuan; approver (Role Access "Approval Homecell & Zona",
 * cabang sendiri / semua cabang) menyetujui atau menolak di sini.
 * Perubahan dari Els App (PIC homecell / zona) tidak lewat approval.
 * API: /admin/homecell-approval
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardCheck, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';
import { PENDING_QUERY_KEY } from '@/lib/pending-counts';
import { ChangeDiff, ENTITY_LABEL, ACTION_LABEL, type ChangeRequest } from '@/components/homecell/change-request-bits';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'ALL';

const STATUS_LABEL: Record<Exclude<Status, 'ALL'>, { label: string; cls: string }> = {
  PENDING: { label: 'Menunggu', cls: 'bg-amber-100 text-amber-800' },
  APPROVED: { label: 'Disetujui', cls: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'Ditolak', cls: 'bg-red-100 text-red-700' },
  CANCELLED: { label: 'Dibatalkan', cls: 'bg-neutral-100 text-neutral-600' },
};
const errMsg = (e: any, fb: string) => e?.response?.data?.error?.message ?? fb;
const fmt = (d: string) =>
  new Date(d).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

type Row = ChangeRequest & { canDecide?: boolean };

export default function HomecellApprovalPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<Status>('PENDING');
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const [alasan, setAlasan] = useState('');

  const q = useQuery({
    queryKey: ['homecell-approval', status],
    queryFn: async () => (await apiClient.get<{ data: Row[] }>('/admin/homecell-approval', { params: { status } })).data.data,
  });

  const done = () => {
    qc.invalidateQueries({ queryKey: ['homecell-approval'] });
    qc.invalidateQueries({ queryKey: PENDING_QUERY_KEY });
    qc.invalidateQueries({ queryKey: ['homecell'] });
    qc.invalidateQueries({ queryKey: ['homecell-area'] });
  };
  const approve = useMutation({
    mutationFn: (id: string) => apiClient.post(`/admin/homecell-approval/${id}/approve`, {}),
    onSuccess: () => {
      toast.success('Disetujui — perubahan sudah diterapkan');
      done();
    },
    onError: (e) => toast.error(errMsg(e, 'Gagal menyetujui')),
  });
  const reject = useMutation({
    mutationFn: ({ id, catatan }: { id: string; catatan: string }) => apiClient.post(`/admin/homecell-approval/${id}/reject`, { catatan }),
    onSuccess: () => {
      toast.success('Pengajuan ditolak');
      setRejecting(null);
      setAlasan('');
      done();
    },
    onError: (e) => toast.error(errMsg(e, 'Gagal menolak')),
  });

  const rows = q.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 flex items-center justify-center shrink-0">
          <ClipboardCheck className="w-5 h-5 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold text-neutral-900">Approval Homecell &amp; Zona</h1>
          <p className="text-sm text-neutral-500 mt-0.5 max-w-2xl">
            Pembuatan, perubahan, dan penghapusan homecell &amp; zona di Portal oleh admin tanpa akses approval menunggu
            persetujuan di sini. Disetujui → perubahan langsung diterapkan. Perubahan pemimpin homecell / PIC zona dari Els App
            tidak lewat approval.
          </p>
        </div>
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
        {(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium border ${status === s ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white border-transparent' : 'border-neutral-300 text-neutral-700 hover:bg-neutral-50'}`}
          >
            {s === 'ALL' ? 'Semua' : STATUS_LABEL[s].label}
          </button>
        ))}
      </div>

      {q.isPending ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-neutral-400" />
        </div>
      ) : q.isError ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-6 text-center text-sm text-red-600">{errMsg(q.error, 'Gagal memuat pengajuan')}</div>
      ) : rows.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center text-sm text-neutral-500">
          {status === 'PENDING' ? 'Tidak ada pengajuan yang menunggu persetujuan.' : 'Belum ada pengajuan.'}
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="bg-white border border-neutral-200 rounded-xl p-4">
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1 basis-64">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-50 text-brand-700">
                      {ACTION_LABEL[r.action]} {ENTITY_LABEL[r.entity]}
                    </span>
                    {r.status !== 'PENDING' || status === 'ALL' ? (
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${STATUS_LABEL[r.status].cls}`}>{STATUS_LABEL[r.status].label}</span>
                    ) : null}
                    <span className="text-xs text-neutral-500">{r.cabang.map((c) => c.nama).join(' → ')}</span>
                  </div>
                  <div className="mt-1 font-semibold text-neutral-900 break-words">{r.targetNama}</div>
                  <div className="text-xs text-neutral-500 mt-0.5">
                    Diajukan {r.requestedBy?.nama ?? '—'} · {fmt(r.createdAt)}
                    {r.decidedBy && r.decidedAt ? ` · ${STATUS_LABEL[r.status].label.toLowerCase()} oleh ${r.decidedBy.nama}, ${fmt(r.decidedAt)}` : ''}
                  </div>
                  {r.catatan ? <div className="text-xs text-neutral-600 mt-1">Catatan: {r.catatan}</div> : null}
                </div>
                {r.status === 'PENDING' ? (
                  r.canDecide ? (
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => {
                          setRejecting(r);
                          setAlasan('');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-300 text-sm text-neutral-700 hover:bg-neutral-50"
                      >
                        <X className="w-4 h-4" /> Tolak
                      </button>
                      <button
                        onClick={() => approve.mutate(r.id)}
                        disabled={approve.isPending}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white text-sm font-medium disabled:opacity-60"
                      >
                        {approve.isPending && approve.variables === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                        Setujui
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-neutral-400 shrink-0">
                      {r.requestedBy ? 'Pengajuan Anda / di luar cabang Anda' : 'Di luar cabang Anda'}
                    </span>
                  )
                ) : null}
              </div>
              <ChangeDiff row={r} />
            </div>
          ))}
        </div>
      )}

      {rejecting ? (
        <>
          <div className="fixed inset-0 bg-black/40 z-40" onClick={reject.isPending ? undefined : () => setRejecting(null)} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md pointer-events-auto p-5 space-y-3">
              <h2 className="font-semibold text-neutral-900">Tolak pengajuan</h2>
              <p className="text-sm text-neutral-600 break-words">
                {ACTION_LABEL[rejecting.action]} {ENTITY_LABEL[rejecting.entity].toLowerCase()} <b>{rejecting.targetNama}</b> — alasan akan terlihat oleh pengaju.
              </p>
              <textarea
                value={alasan}
                onChange={(e) => setAlasan(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Alasan penolakan"
                className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button onClick={() => setRejecting(null)} disabled={reject.isPending} className="px-3 py-1.5 rounded-lg border border-neutral-300 text-sm">
                  Batal
                </button>
                <button
                  onClick={() => reject.mutate({ id: rejecting.id, catatan: alasan.trim() })}
                  disabled={!alasan.trim() || reject.isPending}
                  className="px-3 py-1.5 rounded-lg bg-gradient-to-br from-red-500 to-red-700 text-white text-sm font-medium disabled:opacity-60"
                >
                  {reject.isPending ? 'Menolak…' : 'Tolak'}
                </button>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
