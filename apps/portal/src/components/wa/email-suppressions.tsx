'use client';

/**
 * Portal → Message Provider → Email: alamat email yang tidak lagi dikirimi SendGrid —
 * pental (bounce), diblokir server penerima, dilaporkan spam, alamat tidak valid —
 * lengkap dengan pesan dari server penerima & nama jemaat pemilik alamat (2026-12).
 * API: GET /admin/wa-config/email/suppressions (kunci SendGrid butuh izin "Suppressions: read").
 */
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Ban, Loader2, MailX, RefreshCw, Search, ShieldAlert, UserX } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

type Kind = 'bounces' | 'blocks' | 'spam_reports' | 'invalid_emails';
interface Row {
  email: string;
  at: string;
  reason: string | null;
  status: string | null;
  ip: string | null;
  jemaat: { id: string; nama: string; cabang: string | null } | null;
}
interface Data {
  ok: boolean;
  error: string | null;
  lists: Record<Kind, { ok: boolean; error?: string; rows: Row[] }>;
  /** Event Webhook SendGrid aktif (env SENDGRID_WEBHOOK_TOKEN) → app 2.5.2 memberi tahu jemaat saat email ditolak. */
  webhookAktif?: boolean;
}

const KINDS: { k: Kind; label: string; hint: string; Icon: typeof MailX; tone: string }[] = [
  { k: 'bounces', label: 'Pental', hint: 'Email ditolak server penerima (alamat tidak ada, kotak masuk penuh, dsb.). SendGrid berhenti mengirim ke alamat ini.', Icon: MailX, tone: 'from-red-500 to-red-700' },
  { k: 'blocks', label: 'Diblokir', hint: 'Server penerima memblokir sementara (mis. dianggap spam, reputasi pengirim). Biasanya bisa pulih sendiri.', Icon: Ban, tone: 'from-amber-500 to-amber-600' },
  { k: 'spam_reports', label: 'Lapor spam', hint: 'Penerima menekan "Laporkan spam". Jangan kirim lagi ke alamat ini kecuali orangnya meminta.', Icon: ShieldAlert, tone: 'from-violet-500 to-violet-700' },
  { k: 'invalid_emails', label: 'Tidak valid', hint: 'Format / domain alamat email salah.', Icon: UserX, tone: 'from-neutral-500 to-neutral-700' },
];
const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });

export function EmailSuppressions() {
  const [kind, setKind] = useState<Kind>('bounces');
  const [cari, setCari] = useState('');
  const q = useQuery({
    queryKey: ['wa-config', 'email', 'suppressions'],
    queryFn: async () => (await apiClient.get<{ data: Data }>('/admin/wa-config/email/suppressions')).data.data,
    staleTime: 60_000,
  });
  const d = q.data;
  const cur = d?.lists[kind];
  const meta = KINDS.find((x) => x.k === kind)!;
  const rows = (cur?.rows ?? []).filter((r) => {
    const s = cari.trim().toLowerCase();
    return !s || r.email.includes(s) || (r.jemaat?.nama ?? '').toLowerCase().includes(s) || (r.reason ?? '').toLowerCase().includes(s);
  });

  return (
    <div className="bg-white border border-neutral-200 rounded-xl mb-6 overflow-hidden">
      <div className="px-3 sm:px-5 py-4 border-b border-neutral-100 flex items-start gap-3">
        <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-red-500 to-red-700 text-white flex items-center justify-center shrink-0">
          <MailX className="w-5 h-5" />
        </span>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold text-neutral-900">Email yang tidak sampai</h2>
          <p className="text-xs text-neutral-500">
            Daftar dari SendGrid: alamat yang pental, diblokir, dilaporkan spam, atau tidak valid — beserta pesan dari server penerima. Saat jemaat meminta kode / link masuk ke alamat di sini, Els App langsung memberi tahu alasannya dengan bahasa sehari-hari (kotak masuk penuh → dicoba kirim ulang).
          </p>
          {d ? (
            <p className={`text-xs mt-1 ${d.webhookAktif ? 'text-emerald-700' : 'text-amber-700'}`}>
              {d.webhookAktif
                ? 'Pemberitahuan langsung aktif: email yang ditolak setelah terkirim (mis. kotak masuk penuh) ikut diberitahukan di app.'
                : 'Pemberitahuan langsung belum aktif: isi SENDGRID_WEBHOOK_TOKEN di server dan pasang Event Webhook di SendGrid.'}
            </p>
          ) : null}
        </div>
        <button type="button" onClick={() => q.refetch()} className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500" title="Cek ulang" aria-label="Cek ulang">
          <RefreshCw className={`w-4 h-4 ${q.isFetching ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {q.isLoading ? (
        <div className="py-10 flex justify-center text-neutral-400">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      ) : !d?.ok ? (
        <div className="m-3 sm:m-5 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900 flex gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{d?.error ?? 'Tidak bisa membaca daftar dari SendGrid.'} Tambahkan izin di SendGrid → Settings → API Keys → kunci Els App → Suppressions: Read Access.</span>
        </div>
      ) : (
        <>
          {/* Pilihan jenis + jumlah */}
          <div className="px-3 sm:px-5 pt-3 grid grid-cols-2 md:grid-cols-4 gap-2">
            {KINDS.map((x) => {
              const on = kind === x.k;
              const n = d.lists[x.k].rows.length;
              return (
                <button
                  key={x.k}
                  type="button"
                  onClick={() => setKind(x.k)}
                  className={`text-left rounded-xl border p-2.5 flex items-center gap-2 transition ${on ? 'border-brand-300 bg-brand-50/60 shadow-sm' : 'border-neutral-200 hover:bg-neutral-50'}`}
                >
                  <span className={`w-8 h-8 rounded-lg bg-gradient-to-br ${x.tone} text-white inline-flex items-center justify-center shrink-0`}>
                    <x.Icon className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs text-neutral-500">{x.label}</span>
                    <span className="block text-lg font-bold text-neutral-900 leading-tight">{d.lists[x.k].ok ? n.toLocaleString('id-ID') : '—'}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="px-3 sm:px-5 pt-3 flex flex-col sm:flex-row gap-2 sm:items-center">
            <p className="text-xs text-neutral-500 flex-1">{meta.hint}</p>
            <div className="relative sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari email / nama / pesan…" className="w-full pl-9 pr-3 py-2 text-sm border border-neutral-200 rounded-lg" />
            </div>
          </div>

          {!cur?.ok ? (
            <div className="m-3 sm:m-5 rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">{cur?.error}</div>
          ) : (
            <div className="mt-3 border-t border-neutral-100">
              <div className="hidden md:grid grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,2fr)_140px] gap-3 px-5 py-2 bg-neutral-50 text-[11px] font-semibold text-neutral-500 uppercase tracking-wide">
                <span>Email</span>
                <span>Jemaat</span>
                <span>Pesan dari server penerima</span>
                <span className="text-right">Waktu</span>
              </div>
              <div className="divide-y divide-neutral-100 max-h-[480px] overflow-y-auto">
                {rows.length === 0 ? <p className="px-5 py-8 text-sm text-neutral-500 text-center">{cari ? 'Tidak ada yang cocok.' : `Tidak ada email ${meta.label.toLowerCase()}.`}</p> : null}
                {rows.map((r) => (
                  <div key={`${r.email}-${r.at}`} className="px-3 sm:px-5 py-2.5 md:grid md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,2fr)_140px] md:gap-3 text-sm">
                    <div className="font-medium text-neutral-900 break-all">{r.email}</div>
                    <div className="text-xs text-neutral-600 mt-0.5 md:mt-0 min-w-0">
                      {r.jemaat ? (
                        <Link href={`/dashboard/jemaat/${r.jemaat.id}`} className="text-brand-700 hover:underline">
                          {r.jemaat.nama}
                        </Link>
                      ) : (
                        <span className="text-neutral-400">Bukan data jemaat</span>
                      )}
                      {r.jemaat?.cabang ? <span className="text-neutral-400"> · {r.jemaat.cabang}</span> : null}
                    </div>
                    <div className="text-xs text-neutral-700 mt-1 md:mt-0 break-words">
                      {r.status ? <span className="inline-block mr-1.5 px-1.5 py-0.5 rounded bg-neutral-100 font-mono text-[10px] text-neutral-600">{r.status}</span> : null}
                      {r.reason ?? (kind === 'spam_reports' ? `Dilaporkan sebagai spam oleh penerima${r.ip ? ` (IP pengirim ${r.ip})` : ''}.` : '—')}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1 md:mt-0 md:text-right">{fmt(r.at)}</div>
                  </div>
                ))}
              </div>
              <div className="px-3 sm:px-5 py-2 text-[10px] text-neutral-400 bg-neutral-50">
                Maks 500 terbaru per jenis. Untuk mengirim lagi ke alamat yang sudah diperbaiki, hapus dari daftar di dashboard SendGrid (Suppressions).
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
