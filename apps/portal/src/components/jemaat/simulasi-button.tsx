'use client';

/**
 * "Simulasi di Els App" (2026-12) — buka Els App web sebagai jemaat ini, HANYA LIHAT.
 * Muncul hanya untuk Role Access "Simulasi Els App". Sesi 30 menit di tab baru
 * (terpisah dari login Els App web Anda), semua perubahan ditolak server, tidak ada
 * yang dikirim ke jemaat, dan tercatat di Audit Log.
 * API: POST /admin/simulasi/:jemaatId → url sekali pakai (60 detik).
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { Eye, Loader2, MonitorSmartphone, X } from 'lucide-react';
import { hasMenuAccess } from '@ecc/shared-types';
import { apiClient } from '@/lib/api-client';
import { useAuthStore } from '@/lib/auth-store';

export function SimulasiButton({ jemaatId, nama }: { jemaatId: string; nama: string }) {
  const user = useAuthStore((s) => s.user);
  const [confirm, setConfirm] = useState(false);
  const allowed = !!user && hasMenuAccess(user.menuAccess ?? {}, 'simulasi-app', 'read');
  const start = useMutation({
    mutationFn: async (win: Window | null) => {
      const r = (await apiClient.post<{ data: { url: string } }>(`/admin/simulasi/${jemaatId}`)).data.data;
      return { url: r.url, win };
    },
    onSuccess: ({ url, win }) => {
      setConfirm(false);
      if (win && !win.closed) {
        win.opener = null;
        win.location.href = url;
      } else window.open(url, '_blank', 'noopener');
    },
    onError: (err: any, win) => {
      win?.close();
      toast.error(err.response?.data?.error?.message ?? 'Gagal memulai simulasi');
    },
  });
  if (!allowed) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirm(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-sky-800 hover:bg-sky-50 rounded-lg border border-sky-200"
        title="Buka Els App web sebagai jemaat ini — hanya lihat"
      >
        <MonitorSmartphone className="w-4 h-4" />
        Simulasi di Els App
      </button>
      {confirm ? (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !start.isPending && setConfirm(false)}>
          <div className="bg-white rounded-xl w-full max-w-md shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-3 sm:px-5 py-4 border-b border-neutral-100 flex items-center gap-2">
              <MonitorSmartphone className="w-5 h-5 text-sky-600" />
              <h3 className="font-semibold text-neutral-900 flex-1">Simulasi di Els App</h3>
              <button onClick={() => setConfirm(false)} className="p-1 rounded hover:bg-neutral-100" aria-label="Tutup">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-3 sm:px-5 py-4 space-y-2 text-sm text-neutral-700">
              <p>
                Els App web akan terbuka di tab baru sebagai <strong>{nama}</strong> — Anda melihat persis apa yang dilihat jemaat ini.
              </p>
              <ul className="list-disc pl-5 space-y-1 text-[13px] text-neutral-600">
                <li>
                  <strong>Hanya lihat</strong>: reservasi, check-in, daftar, bayar, ubah profil, dll. ditolak.
                </li>
                <li>Data jemaat tidak berubah (termasuk tanda "sudah dibaca") dan tidak ada WhatsApp / email / notifikasi ke jemaat.</li>
                <li>Berlaku 30 menit, terpisah dari login Els App web Anda sendiri.</li>
                <li>Tercatat di Audit Log atas nama Anda. Gunakan hanya untuk perbaikan.</li>
              </ul>
            </div>
            <div className="px-3 sm:px-5 py-3 border-t border-neutral-100 flex justify-end gap-2 bg-neutral-50 rounded-b-xl">
              <button onClick={() => setConfirm(false)} className="px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-100 rounded-lg">
                Batal
              </button>
              <button
                onClick={() => {
                  // Buka tab lebih dulu (dalam klik) supaya tidak diblokir browser, lalu arahkan ke URL simulasi.
                  const win = window.open('about:blank', '_blank');
                  start.mutate(win);
                }}
                disabled={start.isPending}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50"
              >
                {start.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eye className="w-4 h-4" />}
                Mulai simulasi
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
