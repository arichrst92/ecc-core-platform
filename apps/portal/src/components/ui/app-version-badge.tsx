'use client';

/**
 * Penanda fitur yang baru tersedia di Els App versi berikutnya (mis. "Els App 2.5.2").
 * Tampil selama versi itu BELUM dipublikasikan di Portal → App Versions untuk Android
 * DAN iOS — setelah kedua platform published ≥ versi ini, penanda hilang sendiri.
 *
 * Pakai: <AppVersionBadge version={APP_NEXT} /> di judul halaman / bagian / menu.
 */
import { useQuery } from '@tanstack/react-query';
import { Smartphone } from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '@/lib/api-client';

/** Versi app yang sedang disiapkan (fitur baru di Portal yang tampil di app mulai versi ini). */
export const APP_NEXT = '2.5.2';

function cmp(a: string, b: string) {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Versi terendah yang sudah published di kedua platform (null = belum ada). */
export function usePublishedAppVersion() {
  return useQuery({
    queryKey: ['public', 'app-version', 'published-min'],
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const get = async (platform: 'android' | 'ios') => {
        try {
          const r = await apiClient.get<{ data: { latestVersion: string | null } }>('/public/app-version', { params: { platform } });
          return r.data.data.latestVersion;
        } catch {
          return null;
        }
      };
      const [a, i] = await Promise.all([get('android'), get('ios')]);
      // Platform tanpa baris published diabaikan; keduanya kosong → null (penanda tampil).
      if (!a || !i) return a ?? i ?? null;
      return cmp(a, i) <= 0 ? a : i;
    },
  });
}

export function AppVersionBadge({ version = APP_NEXT, compact = false, className }: { version?: string; compact?: boolean; className?: string }) {
  const pub = usePublishedAppVersion();
  if (pub.isPending) return null;
  if (pub.data && cmp(pub.data, version) >= 0) return null;
  return (
    <span
      title={`Bagian jemaat dari fitur ini baru tersedia di Els App ${version}. Jemaat dengan versi lama belum bisa memakai / melihatnya sampai memperbarui app.`}
      className={clsx(
        'inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 text-violet-700 font-semibold whitespace-nowrap align-middle',
        compact ? 'px-1.5 py-0 text-[10px]' : 'px-2 py-0.5 text-[11px]',
        className,
      )}
    >
      <Smartphone className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
      {compact ? version : `Els App ${version}`}
    </span>
  );
}
