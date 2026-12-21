'use client';

import { Loader2, AlertTriangle } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  loading?: boolean;
  title?: string;
  itemName?: string;
  /** Keterangan tambahan (kotak kuning) di bawah pesan. */
  note?: React.ReactNode;
  /** Ganti kalimat bawaan "Anda akan menghapus … tidak bisa dibatalkan". */
  message?: React.ReactNode;
  /** Label tombol merah (bawaan "Hapus"). */
  confirmLabel?: string;
}

export function ConfirmDelete({
  open,
  onClose,
  onConfirm,
  loading,
  title = 'Hapus data?',
  itemName,
  note,
  message,
  confirmLabel = 'Hapus',
}: Props) {
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40 backdrop-blur-sm" onClick={loading ? undefined : onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-4 sm:p-6 pointer-events-auto max-h-[90vh] overflow-y-auto">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <h2 className="font-semibold text-neutral-900">{title}</h2>
              <p className="text-sm text-neutral-600 mt-1">
                {message ? (
                  message
                ) : itemName ? (
                  <>
                    Anda akan menghapus <strong>{itemName}</strong>. Aksi ini tidak bisa dibatalkan.
                  </>
                ) : (
                  'Aksi ini tidak bisa dibatalkan.'
                )}
              </p>
              {note ? (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 leading-relaxed">{note}</div>
              ) : null}
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <button
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-100 rounded-lg disabled:opacity-50"
            >
              Batal
            </button>
            <button
              onClick={onConfirm}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
