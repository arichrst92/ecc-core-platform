'use client';

/**
 * Tombol "Jadikan Jemaat" di profil tamu (2026-12): ubah status tamu menjadi
 * jemaat (anggota). Riwayat tamu tetap (ID sama); role diberikan sesuai
 * Portal → Onboarding Config (Jemaat Tetap / New Comer).
 * API: POST /admin/jemaat/:id/jadikan-jemaat
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, UserCheck, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '@/lib/api-client';

type Jenis = 'JEMAAT_TETAP' | 'NEW_COMER';

export function JadikanJemaatButton({
  jemaatId,
  nama,
  tamuKategori,
}: {
  jemaatId: string;
  nama: string;
  tamuKategori?: string | null;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [jenis, setJenis] = useState<Jenis>(tamuKategori === 'NEW_COMER' ? 'NEW_COMER' : 'JEMAAT_TETAP');
  const mut = useMutation({
    mutationFn: async () => (await apiClient.post(`/admin/jemaat/${jemaatId}/jadikan-jemaat`, { jenis })).data,
    onSuccess: () => {
      toast.success(`${nama} sekarang berstatus jemaat`);
      qc.invalidateQueries({ queryKey: ['jemaat'] });
      qc.invalidateQueries({ queryKey: ['jemaat', 'detail', jemaatId] });
      setOpen(false);
      // Data profil (status, role) dimuat ulang supaya label Tamu hilang.
      setTimeout(() => window.location.reload(), 400);
    },
    onError: (e: any) => toast.error(e.response?.data?.error?.message ?? 'Gagal mengubah status'),
  });

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white bg-gradient-to-br from-brand-500 to-brand-700 hover:opacity-90 rounded-lg"
        title="Ubah status tamu ini menjadi jemaat (anggota)"
      >
        <UserCheck className="w-4 h-4" />
        Jadikan Jemaat
      </button>
      {open ? (
        <>
          <div className="fixed inset-0 bg-black/40 z-40" onClick={() => !mut.isPending && setOpen(false)} />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-md pointer-events-auto">
              <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100">
                <h2 className="font-semibold text-neutral-900 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-brand-600" /> Jadikan jemaat
                </h2>
                <button onClick={() => setOpen(false)} className="p-1 hover:bg-neutral-100 rounded" aria-label="Tutup">
                  <X className="w-4 h-4 text-neutral-500" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-sm">
                <p className="text-neutral-700">
                  <strong>{nama}</strong> akan berstatus <strong>jemaat</strong> (bukan tamu lagi). Semua riwayatnya — kehadiran ibadah, event,
                  homecell, dan siapa yang mengajak — tetap tersimpan.
                </p>
                <div>
                  <span className="text-xs font-medium text-neutral-600">Masuk sebagai</span>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    {(
                      [
                        ['JEMAAT_TETAP', 'Jemaat Tetap', 'Sudah rutin berjemaat di ECC'],
                        ['NEW_COMER', 'New Comer', 'Orang baru, masih dalam pendampingan'],
                      ] as const
                    ).map(([k, l, d]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setJenis(k)}
                        className={`px-3 py-2 rounded-lg text-left border ${
                          jenis === k ? 'bg-brand-500 border-brand-500 text-white' : 'bg-white border-neutral-300 text-neutral-700 hover:bg-neutral-50'
                        }`}
                      >
                        <span className="block text-sm font-semibold">{l}</span>
                        <span className={`block text-[11px] leading-4 ${jenis === k ? 'text-white/85' : 'text-neutral-500'}`}>{d}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-1.5">Role diberikan sesuai pengaturan Onboarding (Portal → Onboarding Config).</p>
                </div>
              </div>
              <div className="flex justify-end gap-2 px-5 py-4 border-t border-neutral-100 bg-neutral-50 rounded-b-2xl">
                <button onClick={() => setOpen(false)} className="px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-100 rounded-lg">
                  Batal
                </button>
                <button
                  onClick={() => mut.mutate()}
                  disabled={mut.isPending}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-500 hover:bg-brand-600 rounded-lg disabled:opacity-50"
                >
                  {mut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                  Jadikan jemaat
                </button>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
