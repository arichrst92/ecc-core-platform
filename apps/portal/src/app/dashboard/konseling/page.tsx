'use client';

/**
 * People → Konseling (2026-12). Antrian permintaan konseling dari app,
 * tugaskan konselor (anggota pelayanan yang dikonfigurasi), dan pengaturan.
 * Isi konseling = data sensitif: hanya Role Access menu Konseling & konselor.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { AlertTriangle, CalendarClock, Eye, EyeOff, HeartHandshake, Loader2, Lock, Mail, Pencil, Phone, Plus, Search, Settings2, Tags, Trash2, UserCheck, X, Inbox } from 'lucide-react';
import { PersonaTabs } from '@/components/ui/persona-tabs';
import { KONSELING_STATUS_LABEL } from '@ecc/shared-types';
import { apiClient } from '@/lib/api-client';
import { AppVersionBadge } from '@/components/ui/app-version-badge';
import { useDebounce } from '@/lib/use-debounce';
import { useCabangOptions } from '@/components/report/report-ui';

type Profil = { namaGelar: string | null; profesi: string | null; bidang: { id: string; nama: string }[] } | null;
type Person = { id: string; namaLengkap: string; fotoUrl: string | null; jenisKelamin: 'L' | 'P' | null; profil?: Profil } | null;
type Item = {
  id: string;
  jemaatId: string;
  pokokMasalah: string;
  harapan: string;
  jadwalUsulan: string | null;
  catatanJadwal: string | null;
  preferensiGender: 'ANY' | 'SAME';
  kontakNoHp: string | null;
  kontakEmail: string | null;
  kontakDisetujuiAt: string;
  status: keyof typeof KONSELING_STATUS_LABEL;
  konselorId: string | null;
  assignedAt: string | null;
  jadwalFinal: string | null;
  catatanKonselor: string | null;
  selesaiAt: string | null;
  dibatalkanAt: string | null;
  dibatalkanOleh: string | null;
  alasanBatal: string | null;
  createdAt: string;
  jemaat: Person;
  konselor: Person;
  cabang: string | null;
};

const BADGE: Record<string, string> = {
  BARU: 'bg-amber-50 text-amber-700',
  DITUGASKAN: 'bg-sky-50 text-sky-700',
  DIJADWALKAN: 'bg-violet-50 text-violet-700',
  SELESAI: 'bg-emerald-50 text-emerald-700',
  DIBATALKAN: 'bg-neutral-100 text-neutral-500',
};
const FILTERS = [
  { key: 'AKTIF', label: 'Aktif' },
  { key: 'BARU', label: 'Menunggu konselor' },
  { key: 'DITUGASKAN', label: 'Ditugaskan' },
  { key: 'DIJADWALKAN', label: 'Terjadwal' },
  { key: 'SELESAI', label: 'Selesai' },
  { key: 'DIBATALKAN', label: 'Dibatalkan' },
  { key: '', label: 'Semua' },
];
const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB' : '—';
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? 'Gagal';

export default function KonselingPage() {
  const [tab, setTab] = useState<'antrian' | 'pengaturan'>('antrian');
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-xl sm:text-2xl font-bold text-neutral-900 flex items-center gap-2">
            <HeartHandshake className="w-6 h-6 text-brand-500" /> Konseling
          </h1>
          <p className="text-neutral-500 mt-1 text-sm">Permintaan konseling dari Els App. Tugaskan konselor dari pelayanan konselor; isi bersifat rahasia.</p>
        </div>
      </div>
      <PersonaTabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'antrian', label: 'Permintaan', Icon: Inbox },
          { key: 'pengaturan', label: 'Pengaturan konselor', Icon: Settings2 },
        ]}
      />
      {tab === 'antrian' ? <Antrian onSetup={() => setTab('pengaturan')} /> : <Pengaturan />}
    </div>
  );
}

function Antrian({ onSetup }: { onSetup: () => void }) {
  const [status, setStatus] = useState('AKTIF');
  const [q, setQ] = useState('');
  const dq = useDebounce(q, 300);
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['konseling', status, dq],
    queryFn: async () =>
      (await apiClient.get<{ data: Item[]; meta: { counts: Record<string, number>; configured: boolean } }>('/admin/konseling', { params: { status: status || undefined, q: dq || undefined } })).data,
  });
  const rows = list.data?.data ?? [];
  const counts = list.data?.meta.counts ?? {};
  return (
    <div className="space-y-3">
      {list.data && !list.data.meta.configured ? (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">Belum ada pelayanan konselor. Atur dulu supaya permintaan bisa ditugaskan.</span>
          <button onClick={onSetup} className="font-semibold underline">
            Atur sekarang
          </button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5 flex-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setStatus(f.key)}
              className={`px-3 py-1 rounded-full text-xs font-semibold ${status === f.key ? 'bg-brand-500 text-white' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'}`}
            >
              {f.label}
              {f.key && f.key !== 'AKTIF' && counts[f.key] ? ` (${counts[f.key]})` : ''}
              {f.key === 'AKTIF' ? ` (${(counts.BARU ?? 0) + (counts.DITUGASKAN ?? 0) + (counts.DIJADWALKAN ?? 0)})` : ''}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 px-3 h-9 border border-neutral-300 rounded-lg bg-white">
          <Search className="w-4 h-4 text-neutral-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama jemaat" className="text-sm outline-none w-40" />
        </label>
      </div>
      <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
        {list.isLoading ? (
          <div className="py-14 text-center">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" />
          </div>
        ) : rows.length === 0 ? (
          <div className="py-14 text-center text-sm text-neutral-500">Tidak ada permintaan konseling.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-neutral-50 text-xs text-neutral-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2">Jemaat</th>
                  <th className="text-left font-medium px-4 py-2">Status</th>
                  <th className="text-left font-medium px-4 py-2">Konselor</th>
                  <th className="text-left font-medium px-4 py-2">Jadwal</th>
                  <th className="text-left font-medium px-4 py-2">Masuk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((r) => (
                  <tr key={r.id} onClick={() => setOpen(r.id)} className="hover:bg-brand-50/40 cursor-pointer">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-neutral-900">{r.jemaat?.namaLengkap ?? '—'}</div>
                      <div className="text-[11px] text-neutral-500">
                        {[r.cabang, r.jemaat?.jenisKelamin === 'L' ? 'Laki-laki' : r.jemaat?.jenisKelamin === 'P' ? 'Perempuan' : null, r.preferensiGender === 'SAME' ? 'minta konselor sesama jenis' : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${BADGE[r.status]}`}>{KONSELING_STATUS_LABEL[r.status]}</span>
                    </td>
                    <td className="px-4 py-2.5 text-neutral-700">{r.konselor?.namaLengkap ?? <span className="text-amber-700 text-xs font-semibold">Belum ditugaskan</span>}</td>
                    <td className="px-4 py-2.5 text-xs text-neutral-600">{r.jadwalFinal ? fmt(r.jadwalFinal) : r.jadwalUsulan ? `Usulan: ${fmt(r.jadwalUsulan)}` : '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-neutral-500 whitespace-nowrap">{fmt(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open ? <Detail id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

type Opt = { id: string; namaLengkap: string; jenisKelamin: 'L' | 'P' | null; cabang: string | null; sameCabang: boolean; sameGender: boolean; pelayanan: string[]; aktif: number; profil: Profil };

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const det = useQuery({ queryKey: ['konseling', 'detail', id], queryFn: async () => (await apiClient.get<{ data: Item }>(`/admin/konseling/${id}`)).data.data });
  const [all, setAll] = useState(false);
  const opts = useQuery({
    queryKey: ['konseling', 'opts', id, all],
    queryFn: async () => (await apiClient.get<{ data: Opt[]; meta: { configured: boolean } }>('/admin/konseling/konselor-options', { params: { requestId: id, all: all ? '1' : undefined } })).data,
  });
  const [pick, setPick] = useState('');
  const [bidangF, setBidangF] = useState('');
  // Cari & saring konselor saat menugaskan (nama / gelar / profesi / cabang / bidang).
  const [cariK, setCariK] = useState('');
  const [profesiF, setProfesiF] = useState('');
  const [alasan, setAlasan] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const done = () => {
    qc.invalidateQueries({ queryKey: ['konseling'] });
  };
  const assign = useMutation({
    mutationFn: async () => apiClient.patch(`/admin/konseling/${id}/assign`, { konselorId: pick }),
    onSuccess: () => {
      toast.success('Konselor ditugaskan — jemaat & konselor diberi tahu');
      setPick('');
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const cancel = useMutation({
    mutationFn: async () => apiClient.post(`/admin/konseling/${id}/cancel`, { alasan: alasan || null }),
    onSuccess: () => {
      toast.success('Permintaan dibatalkan');
      setCancelOpen(false);
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const d = det.data;
  const open = d && ['BARU', 'DITUGASKAN', 'DIJADWALKAN'].includes(d.status);
  const filteredOpts = useMemo(() => {
    const q = cariK.trim().toLowerCase();
    return (opts.data?.data ?? []).filter((o) => {
      const prof = o.profil?.profesi?.trim() ?? '';
      if (profesiF === '__NONE__' ? !!prof : profesiF && prof !== profesiF) return false;
      if (bidangF && !o.profil?.bidang.some((b) => b.id === bidangF)) return false;
      if (!q) return true;
      return [o.namaLengkap, o.profil?.namaGelar, prof, o.cabang, ...o.pelayanan, ...(o.profil?.bidang ?? []).map((b) => b.nama)]
        .filter(Boolean)
        .some((x) => String(x).toLowerCase().includes(q));
    });
  }, [opts.data, cariK, profesiF, bidangF]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="w-full max-w-xl h-full bg-white shadow-xl overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b border-neutral-100 px-4 py-3 flex items-center gap-2 z-10">
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-neutral-900 truncate">{d?.jemaat?.namaLengkap ?? 'Memuat…'}</div>
            {d ? <div className="text-xs text-neutral-500">{d.cabang ?? ''} · masuk {fmt(d.createdAt)}</div> : null}
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-neutral-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        {!d ? (
          <div className="py-16 text-center">
            <Loader2 className="w-5 h-5 animate-spin mx-auto text-neutral-400" />
          </div>
        ) : (
          <div className="p-4 space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${BADGE[d.status]}`}>{KONSELING_STATUS_LABEL[d.status]}</span>
              {d.jemaat ? (
                <Link href={`/dashboard/jemaat/${d.jemaat.id}`} className="text-xs text-brand-600 hover:underline">
                  Profil jemaat
                </Link>
              ) : null}
              <span className="text-[11px] text-neutral-500 inline-flex items-center gap-1">
                <Lock className="w-3 h-3" /> Rahasia — hanya admin Konseling & konselor
              </span>
            </div>
            <Section title="Pokok masalah">{d.pokokMasalah}</Section>
            <Section title="Harapan dari konseling">{d.harapan}</Section>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Section title="Usulan jadwal">
                {d.jadwalUsulan ? fmt(d.jadwalUsulan) : '—'}
                {d.catatanJadwal ? <div className="text-xs text-neutral-500 mt-1">{d.catatanJadwal}</div> : null}
              </Section>
              <Section title="Preferensi konselor">{d.preferensiGender === 'SAME' ? 'Sesama jenis kelamin' : 'Bebas'}</Section>
            </div>
            <Section title="Kontak (disetujui dibagikan ke konselor)">
              <div className="flex flex-wrap gap-3 text-sm">
                {d.kontakNoHp ? (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5 text-neutral-400" /> {d.kontakNoHp}
                  </span>
                ) : null}
                {d.kontakEmail ? (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3.5 h-3.5 text-neutral-400" /> {d.kontakEmail}
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] text-neutral-400 mt-1">Disetujui {fmt(d.kontakDisetujuiAt)}</div>
            </Section>
            {d.konselor ? (
              <Section title="Konselor">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-600" /> {d.konselor.profil?.namaGelar || d.konselor.namaLengkap}
                  {d.konselor.profil?.profesi ? <span className="text-xs text-neutral-500">· {d.konselor.profil.profesi}</span> : null}
                  <span className="text-xs text-neutral-500">· ditugaskan {fmt(d.assignedAt)}</span>
                </div>
                {d.jadwalFinal ? (
                  <div className="mt-1 inline-flex items-center gap-1 text-violet-700">
                    <CalendarClock className="w-4 h-4" /> {fmt(d.jadwalFinal)}
                  </div>
                ) : null}
                {d.catatanKonselor ? <div className="text-xs text-neutral-600 mt-1 whitespace-pre-wrap">Catatan konselor: {d.catatanKonselor}</div> : null}
              </Section>
            ) : null}
            {d.status === 'DIBATALKAN' ? (
              <div className="rounded-lg bg-neutral-100 p-3 text-xs text-neutral-700">
                Dibatalkan {d.dibatalkanOleh === 'JEMAAT' ? 'oleh jemaat' : 'oleh admin'} {fmt(d.dibatalkanAt)}
                {d.alasanBatal ? ` — ${d.alasanBatal}` : ''}
              </div>
            ) : null}

            {open ? (
              <div className="border-t border-neutral-100 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-neutral-500">{d.konselor ? 'Ganti konselor' : 'Tugaskan konselor'}</div>
                  {d.preferensiGender === 'SAME' ? (
                    <label className="text-[11px] text-neutral-500 flex items-center gap-1">
                      <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="accent-brand-500" /> Tampilkan semua jenis kelamin
                    </label>
                  ) : null}
                </div>
                {opts.data && !opts.data.meta.configured ? (
                  <p className="text-xs text-amber-700">Belum ada pelayanan konselor — atur di tab Pengaturan konselor.</p>
                ) : (
                  <>
                  {(() => {
                    const all = opts.data?.data ?? [];
                    const bs = new Map<string, string>();
                    for (const o of all) for (const b of o.profil?.bidang ?? []) bs.set(b.id, b.nama);
                    const profs = [...new Set(all.map((o) => o.profil?.profesi?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
                    const tanpaProfesi = all.some((o) => !o.profil?.profesi?.trim());
                    const aktifFilter = !!(cariK.trim() || profesiF || bidangF);
                    return (
                      <div className="space-y-2">
                        <div className="relative">
                          <Search className="w-4 h-4 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            value={cariK}
                            onChange={(e) => setCariK(e.target.value)}
                            placeholder="Cari konselor (nama, gelar, profesi, cabang, keahlian)"
                            className="w-full pl-8 pr-2 py-1.5 border border-neutral-300 rounded-lg text-sm bg-white"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <select value={profesiF} onChange={(e) => setProfesiF(e.target.value)} className="w-full px-2 py-1.5 border border-neutral-300 rounded-lg text-sm bg-white">
                            <option value="">Semua profesi</option>
                            {profs.map((x) => (
                              <option key={x} value={x}>
                                {x}
                              </option>
                            ))}
                            {tanpaProfesi && profs.length ? <option value="__NONE__">Belum diisi profesinya</option> : null}
                          </select>
                          <select value={bidangF} onChange={(e) => setBidangF(e.target.value)} className="w-full px-2 py-1.5 border border-neutral-300 rounded-lg text-sm bg-white">
                            <option value="">Semua bidang keahlian</option>
                            {[...bs.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([id, nama]) => (
                              <option key={id} value={id}>
                                {nama}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-neutral-500">
                          <span>
                            {filteredOpts.length} dari {all.length} konselor
                          </span>
                          {aktifFilter ? (
                            <button
                              type="button"
                              onClick={() => {
                                setCariK('');
                                setProfesiF('');
                                setBidangF('');
                              }}
                              className="text-brand-600 hover:underline"
                            >
                              Hapus filter
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })()}
                  <div className="max-h-72 overflow-y-auto border border-neutral-200 rounded-lg divide-y divide-neutral-100">
                    {filteredOpts.map((o) => (
                      <label key={o.id} className={`flex items-start gap-2 px-3 py-2 cursor-pointer ${pick === o.id ? 'bg-brand-50' : 'hover:bg-neutral-50'}`}>
                        <input type="radio" name="konselor" checked={pick === o.id} onChange={() => setPick(o.id)} className="mt-1 accent-brand-500" />
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-neutral-900">
                            {o.profil?.namaGelar || o.namaLengkap}
                            {o.profil?.profesi ? <span className="text-xs font-normal text-neutral-500"> · {o.profil.profesi}</span> : null}
                            {o.id === d.konselorId ? <span className="text-[10px] text-emerald-700"> · saat ini</span> : null}
                          </div>
                          <div className="text-[11px] text-neutral-500">
                            {[o.cabang, o.jenisKelamin === 'L' ? 'L' : o.jenisKelamin === 'P' ? 'P' : null, o.pelayanan.join(', ')].filter(Boolean).join(' · ')}
                          </div>
                          {o.profil?.bidang.length ? (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {o.profil.bidang.map((b) => (
                                <span key={b.id} className={`text-[10px] px-1.5 py-0.5 rounded-full ${b.id === bidangF ? 'bg-brand-500 text-white' : 'bg-violet-50 text-violet-700'}`}>
                                  {b.nama}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                        <div className="text-right shrink-0">
                          {o.sameCabang ? <div className="text-[10px] text-emerald-700 font-semibold">Satu cabang</div> : null}
                          <div className="text-[10px] text-neutral-500">{o.aktif} aktif</div>
                        </div>
                      </label>
                    ))}
                    {opts.data && !filteredOpts.length ? <div className="px-3 py-4 text-xs text-neutral-500">Tidak ada konselor yang sesuai.</div> : null}
                  </div>
                  </>
                )}
                <div className="flex flex-wrap gap-2 justify-between">
                  <button onClick={() => setCancelOpen(true)} className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 text-sm font-semibold hover:bg-red-50">
                    Batalkan permintaan
                  </button>
                  <button
                    disabled={!pick || pick === d.konselorId || assign.isPending}
                    onClick={() => assign.mutate()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-brand-500 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    {assign.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />} Tugaskan
                  </button>
                </div>
                {cancelOpen ? (
                  <div className="rounded-lg bg-neutral-50 p-3 space-y-2">
                    <textarea value={alasan} onChange={(e) => setAlasan(e.target.value)} rows={2} placeholder="Alasan (dikirim ke jemaat, opsional)" className="w-full px-2 py-1.5 border border-neutral-300 rounded-lg text-sm" />
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setCancelOpen(false)} className="px-3 py-1.5 text-sm rounded-lg hover:bg-neutral-100">
                        Tidak
                      </button>
                      <button onClick={() => cancel.mutate()} disabled={cancel.isPending} className="px-3 py-1.5 text-sm rounded-lg bg-red-600 text-white font-semibold disabled:opacity-50">
                        Batalkan
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-semibold text-neutral-500 mb-1">{title}</div>
      <div className="text-neutral-900 whitespace-pre-wrap break-words">{children}</div>
    </div>
  );
}

type MinOpt = { id: string; nama: string; roles: { id: string; nama: string }[] };
type Cfg = { pelayananId: string; pelayananRoleId: string | null; pelayanan?: string; peran?: string | null };

// Pengaturan konselor dipecah per bagian (2026-12) supaya halaman tidak memanjang ke bawah.
type SetTab = 'profil' | 'sumber' | 'bidang';
const SET_TABS: { k: SetTab; label: string; sub: string; Icon: typeof UserCheck }[] = [
  { k: 'profil', label: 'Profil konselor', sub: 'Gelar, profesi, keahlian & tampil ke jemaat', Icon: UserCheck },
  { k: 'sumber', label: 'Sumber konselor', sub: 'Pelayanan yang menjadi konselor', Icon: Settings2 },
  { k: 'bidang', label: 'Bidang keahlian', sub: 'Daftar keahlian yang bisa dipilih', Icon: Tags },
];

function Pengaturan() {
  const [sub, setSub] = useState<SetTab>('profil');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2 bg-neutral-100 rounded-xl p-1" role="tablist">
        {SET_TABS.map((t) => {
          const on = sub === t.k;
          return (
            <button
              key={t.k}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setSub(t.k)}
              className={`min-w-0 rounded-lg px-2 py-2 sm:px-3 sm:py-2.5 text-left flex items-center gap-2 transition ${on ? 'bg-white shadow-sm' : 'hover:bg-white/60'}`}
            >
              <span
                className={`w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0 ${on ? 'bg-gradient-to-br from-brand-500 to-brand-700 text-white' : 'bg-white text-neutral-500'}`}
              >
                <t.Icon className="w-3.5 h-3.5" />
              </span>
              <span className="min-w-0">
                <span className={`block text-xs sm:text-sm font-semibold leading-tight ${on ? 'text-neutral-900' : 'text-neutral-600'}`}>{t.label}</span>
                <span className="hidden md:block text-[11px] text-neutral-500 truncate">{t.sub}</span>
              </span>
            </button>
          );
        })}
      </div>
      {sub === 'profil' ? <ProfilKonselor onSetup={() => setSub('sumber')} /> : sub === 'sumber' ? <SumberKonselor /> : <BidangKeahlian />}
    </div>
  );
}

function SumberKonselor() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ['konseling', 'config'], queryFn: async () => (await apiClient.get<{ data: { ministries: Cfg[]; konselorCount: number } }>('/admin/konseling/config')).data.data });
  const opts = useQuery({ queryKey: ['konseling', 'ministry-options'], queryFn: async () => (await apiClient.get<{ data: MinOpt[] }>('/admin/konseling/ministry-options')).data.data });
  const [draft, setDraft] = useState<Cfg[] | null>(null);
  const items = draft ?? cfg.data?.ministries ?? [];
  const [pel, setPel] = useState('');
  const [role, setRole] = useState('');
  const pm = useMemo(() => new Map((opts.data ?? []).map((p) => [p.id, p])), [opts.data]);
  const save = useMutation({
    mutationFn: async () => apiClient.put('/admin/konseling/config', { ministries: items.map((i) => ({ pelayananId: i.pelayananId, pelayananRoleId: i.pelayananRoleId })) }),
    onSuccess: () => {
      toast.success('Pengaturan konselor disimpan');
      setDraft(null);
      qc.invalidateQueries({ queryKey: ['konseling'] });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-4">
      <div className="flex items-start gap-2">
        <Settings2 className="w-5 h-5 text-brand-500 mt-0.5 shrink-0" />
        <div>
          <h2 className="font-semibold text-neutral-900">Konselor diambil dari pelayanan</h2>
          <p className="text-sm text-neutral-500">
            Anggota aktif pelayanan (dan peran, bila dipilih) di bawah ini bisa ditugaskan sebagai konselor dan melihat tab <b>Ditugaskan ke saya</b> di menu Konseling app.
          </p>
          {cfg.data ? <p className="text-xs text-emerald-700 mt-1">{cfg.data.konselorCount} konselor saat ini.</p> : null}
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
        {items.length === 0 ? <p className="text-sm text-neutral-500">Belum ada pelayanan konselor.</p> : null}
        {items.map((i, idx) => (
          <div key={`${i.pelayananId}:${i.pelayananRoleId ?? ''}`} className="flex items-center gap-2 border border-neutral-200 rounded-lg px-3 py-2">
            <HeartHandshake className="w-4 h-4 text-brand-500 shrink-0" />
            <span className="flex-1 min-w-0 text-sm break-words">
              <b>{i.pelayanan ?? pm.get(i.pelayananId)?.nama ?? 'Pelayanan'}</b> ·{' '}
              {i.pelayananRoleId ? i.peran ?? pm.get(i.pelayananId)?.roles.find((r) => r.id === i.pelayananRoleId)?.nama ?? 'Peran' : 'Semua peran'}
            </span>
            <button onClick={() => setDraft(items.filter((_, j) => j !== idx))} className="p-1 text-neutral-400 hover:text-red-600 shrink-0">
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-center lg:max-w-3xl">
        <select value={pel} onChange={(e) => { setPel(e.target.value); setRole(''); }} className="flex-1 min-w-[150px] px-2 py-1.5 border border-neutral-300 rounded-lg text-sm bg-white">
          <option value="">Pilih pelayanan…</option>
          {(opts.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.nama}
            </option>
          ))}
        </select>
        <select value={role} onChange={(e) => setRole(e.target.value)} disabled={!pel} className="flex-1 min-w-[140px] px-2 py-1.5 border border-neutral-300 rounded-lg text-sm bg-white disabled:opacity-50">
          <option value="">Semua peran</option>
          {(pm.get(pel)?.roles ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.nama}
            </option>
          ))}
        </select>
        <button
          disabled={!pel}
          onClick={() => {
            setDraft([...items, { pelayananId: pel, pelayananRoleId: role || null }]);
            setPel('');
            setRole('');
          }}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-brand-300 text-brand-700 text-sm font-semibold disabled:opacity-40"
        >
          <Plus className="w-4 h-4" /> Tambah
        </button>
      </div>
      <div className="flex justify-end">
        <button
          disabled={!draft || save.isPending}
          onClick={() => save.mutate()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-500 text-white text-sm font-semibold disabled:opacity-50"
        >
          {save.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Simpan
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ profil konselor (2026-12)

type Bidang = { id: string; nama: string; urutan: number; isActive: boolean; jumlahKonselor: number };
type Konselor = {
  id: string;
  namaLengkap: string;
  fotoUrl: string | null;
  jenisKelamin: 'L' | 'P' | null;
  cabang: string | null;
  profil: Profil;
  /** Ditampilkan ke jemaat di form pengajuan konseling (Els App 2.5.2). */
  tampilDiApp: boolean;
  /** Cakupan cabang jemaat yang melihat; kosong = semua cabang. */
  tampilCabangIds: string[];
};

const useBidang = () =>
  useQuery({ queryKey: ['konseling', 'bidang'], queryFn: async () => (await apiClient.get<{ data: Bidang[] }>('/admin/konseling/bidang')).data.data });

function ProfilKonselor({ onSetup }: { onSetup?: () => void }) {
  const list = useQuery({
    queryKey: ['konseling', 'konselor'],
    queryFn: async () => (await apiClient.get<{ data: Konselor[]; meta: { configured: boolean } }>('/admin/konseling/konselor')).data,
  });
  const qc = useQueryClient();
  const [edit, setEdit] = useState<Konselor | null>(null);
  const [q, setQ] = useState('');
  const [tampilF, setTampilF] = useState<'' | 'ya' | 'tidak'>('');
  // Saklar cepat "Tampil ke jemaat" di kartu (tanpa membuka jendela profil).
  const toggle = useMutation({
    mutationFn: async (v: { id: string; tampilDiApp: boolean }) => apiClient.put(`/admin/konseling/konselor/${v.id}/tampil`, { tampilDiApp: v.tampilDiApp }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ['konseling', 'konselor'] });
      const prev = qc.getQueryData<{ data: Konselor[]; meta: { configured: boolean } }>(['konseling', 'konselor']);
      if (prev) qc.setQueryData(['konseling', 'konselor'], { ...prev, data: prev.data.map((k) => (k.id === v.id ? { ...k, tampilDiApp: v.tampilDiApp } : k)) });
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['konseling', 'konselor'], ctx.prev);
      toast.error(errMsg(e));
    },
    onSuccess: (_r, v) => toast.success(v.tampilDiApp ? 'Ditampilkan ke jemaat' : 'Disembunyikan dari jemaat'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['konseling', 'konselor'] }),
  });
  // Saringan (2026-12): cabang, profesi, bidang keahlian.
  const [cabangF, setCabangF] = useState('');
  const [profesiF, setProfesiF] = useState('');
  const [bidangF, setBidangF] = useState('');
  const all = list.data?.data ?? [];
  const cabangOpts = [...new Set(all.map((k) => k.cabang).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
  const profesiOpts = [...new Set(all.map((k) => k.profil?.profesi?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
  const bidangOpts = [...new Map(all.flatMap((k) => k.profil?.bidang ?? []).map((b) => [b.id, b.nama])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const NONE = '__NONE__';
  const rows = all.filter((k) => {
    if (q && !`${k.namaLengkap} ${k.profil?.namaGelar ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (cabangF && (cabangF === NONE ? !!k.cabang : k.cabang !== cabangF)) return false;
    const prof = k.profil?.profesi?.trim() ?? '';
    if (profesiF && (profesiF === NONE ? !!prof : prof !== profesiF)) return false;
    if (bidangF && (bidangF === NONE ? (k.profil?.bidang.length ?? 0) > 0 : !k.profil?.bidang.some((b) => b.id === bidangF))) return false;
    if (tampilF && (tampilF === 'ya') !== k.tampilDiApp) return false;
    return true;
  });
  const filtered = !!(q || cabangF || profesiF || bidangF || tampilF);
  const nTampil = all.filter((k) => k.tampilDiApp).length;
  const sel = 'h-9 px-2 border border-neutral-300 rounded-lg text-sm bg-white min-w-0';
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[200px]">
          <h2 className="font-semibold text-neutral-900 flex flex-wrap items-center gap-2">
            Profil konselor <AppVersionBadge />
          </h2>
          <p className="text-xs text-neutral-500">
            Klik kartu untuk mengisi gelar, profesi & keahlian. Saklar <b>Tampil ke jemaat</b> = muncul di form pengajuan Els App (hanya informasi).
            {all.length ? ` ${nTampil} dari ${all.length} ditampilkan.` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5 border border-neutral-300 rounded-lg px-2 w-full sm:w-56">
          <Search className="w-4 h-4 text-neutral-400 shrink-0" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari konselor" className="flex-1 min-w-0 py-1.5 text-sm outline-none" />
        </div>
      </div>
      {all.length ? (
        <div className="space-y-1.5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <select value={tampilF} onChange={(e) => setTampilF(e.target.value as '' | 'ya' | 'tidak')} className={sel}>
              <option value="">Semua (tampil / tidak)</option>
              <option value="ya">Tampil ke jemaat</option>
              <option value="tidak">Tidak ditampilkan</option>
            </select>
            <select value={cabangF} onChange={(e) => setCabangF(e.target.value)} className={sel}>
              <option value="">Semua cabang</option>
              {cabangOpts.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              {all.some((k) => !k.cabang) ? <option value={NONE}>Tanpa cabang</option> : null}
            </select>
            <select value={profesiF} onChange={(e) => setProfesiF(e.target.value)} className={sel}>
              <option value="">Semua profesi</option>
              {profesiOpts.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              {all.some((k) => !k.profil?.profesi?.trim()) ? <option value={NONE}>Belum diisi profesinya</option> : null}
            </select>
            <select value={bidangF} onChange={(e) => setBidangF(e.target.value)} className={sel}>
              <option value="">Semua bidang keahlian</option>
              {bidangOpts.map(([id, nama]) => (
                <option key={id} value={id}>
                  {nama}
                </option>
              ))}
              {all.some((k) => !(k.profil?.bidang.length ?? 0)) ? <option value={NONE}>Belum ada bidang keahlian</option> : null}
            </select>
          </div>
          <div className="flex items-center justify-between text-[11px] text-neutral-500">
            <span>
              {rows.length} dari {all.length} konselor
            </span>
            {filtered ? (
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setCabangF('');
                  setProfesiF('');
                  setBidangF('');
                  setTampilF('');
                }}
                className="text-brand-600 hover:underline"
              >
                Hapus filter
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {list.isLoading ? (
        <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />
      ) : list.data && !list.data.meta.configured ? (
        <p className="text-sm text-amber-700">
          Belum ada sumber konselor.{' '}
          {onSetup ? (
            <button type="button" onClick={onSetup} className="font-semibold underline">
              Atur Sumber konselor
            </button>
          ) : null}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-neutral-500">{filtered ? 'Tidak ada konselor yang cocok dengan filter.' : 'Belum ada konselor.'}</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-2">
          {rows.map((k) => {
            const lengkap = !!(k.profil?.namaGelar && k.profil?.profesi && k.profil.bidang.length);
            return (
              <div key={k.id} className="border border-neutral-200 rounded-lg hover:border-brand-300 transition flex flex-col">
                <button type="button" onClick={() => setEdit(k)} className="text-left p-3 flex items-start gap-3 flex-1 min-w-0 rounded-t-lg hover:bg-brand-50/30">
                  {k.fotoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={k.fotoUrl} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-brand-50 text-brand-700 flex items-center justify-center font-semibold shrink-0">{k.namaLengkap.slice(0, 1)}</div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-neutral-900 text-sm break-words [overflow-wrap:anywhere]">{k.profil?.namaGelar || k.namaLengkap}</div>
                    <div className="text-xs text-neutral-500 truncate">{[k.profil?.profesi, k.cabang].filter(Boolean).join(' · ') || '—'}</div>
                    {k.profil?.bidang.length ? (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {k.profil.bidang.slice(0, 4).map((b) => (
                          <span key={b.id} className="text-[10px] px-1.5 py-0.5 rounded-full bg-violet-50 text-violet-700">
                            {b.nama}
                          </span>
                        ))}
                        {k.profil.bidang.length > 4 ? <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-100 text-neutral-500">+{k.profil.bidang.length - 4}</span> : null}
                      </div>
                    ) : null}
                    {!lengkap ? <div className="text-[11px] text-amber-700 mt-1">Profil belum lengkap — klik untuk mengisi</div> : null}
                  </div>
                  <Pencil className="w-3.5 h-3.5 text-neutral-300 shrink-0 mt-1" />
                </button>
                {/* Saklar cepat Tampil ke jemaat */}
                <div className="border-t border-neutral-100 px-3 py-2 flex items-center gap-2">
                  {k.tampilDiApp ? <Eye className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 text-neutral-400 shrink-0" />}
                  <span className={`flex-1 min-w-0 text-xs truncate ${k.tampilDiApp ? 'text-emerald-700 font-semibold' : 'text-neutral-500'}`}>
                    {k.tampilDiApp ? `Tampil ke jemaat · ${k.tampilCabangIds.length ? `${k.tampilCabangIds.length} cabang` : 'semua cabang'}` : 'Tidak ditampilkan ke jemaat'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={k.tampilDiApp}
                    aria-label={`Tampil ke jemaat: ${k.profil?.namaGelar || k.namaLengkap}`}
                    disabled={toggle.isPending && toggle.variables?.id === k.id}
                    onClick={() => toggle.mutate({ id: k.id, tampilDiApp: !k.tampilDiApp })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-60 ${k.tampilDiApp ? 'bg-emerald-500' : 'bg-neutral-300'}`}
                  >
                    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${k.tampilDiApp ? 'translate-x-5' : 'translate-x-0.5'}`} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {edit ? <ProfilModal k={edit} onClose={() => setEdit(null)} /> : null}
    </div>
  );
}

function ProfilModal({ k, onClose }: { k: Konselor; onClose: () => void }) {
  const qc = useQueryClient();
  const bidang = useBidang();
  const [namaGelar, setNamaGelar] = useState(k.profil?.namaGelar ?? '');
  const [profesi, setProfesi] = useState(k.profil?.profesi ?? '');
  const [ids, setIds] = useState<Set<string>>(() => new Set((k.profil?.bidang ?? []).map((b) => b.id)));
  const cabangOpts = useCabangOptions();
  const [tampil, setTampil] = useState(k.tampilDiApp);
  const [semuaCabang, setSemuaCabang] = useState(k.tampilCabangIds.length === 0);
  const [cabIds, setCabIds] = useState<Set<string>>(() => new Set(k.tampilCabangIds));
  const save = useMutation({
    mutationFn: async () =>
      apiClient.put(`/admin/konseling/konselor/${k.id}/profil`, {
        namaGelar: namaGelar.trim() || null,
        profesi: profesi.trim() || null,
        bidangIds: [...ids],
        tampilDiApp: tampil,
        tampilCabangIds: semuaCabang ? [] : [...cabIds],
      }),
    onSuccess: () => {
      toast.success('Profil konselor disimpan');
      qc.invalidateQueries({ queryKey: ['konseling'] });
      onClose();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const aktif = (bidang.data ?? []).filter((b) => b.isActive || ids.has(b.id));
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 py-3 border-b border-neutral-100">
          <div className="flex-1">
            <div className="font-semibold text-neutral-900">Profil konselor</div>
            <div className="text-xs text-neutral-500">{k.namaLengkap}</div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-neutral-100">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto">
          <label className="block">
            <span className="text-xs font-semibold text-neutral-600">Nama dengan gelar</span>
            <input
              value={namaGelar}
              onChange={(e) => setNamaGelar(e.target.value)}
              maxLength={200}
              placeholder="Ps. Mario Yanuardo, S.Kom., M.A."
              className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm"
            />
            <span className="text-[11px] text-neutral-400">Kosong = memakai nama jemaat.</span>
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-neutral-600">Profesi</span>
            <input
              value={profesi}
              onChange={(e) => setProfesi(e.target.value)}
              maxLength={100}
              list="profesi-konselor"
              placeholder="Konselor"
              className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm"
            />
            <datalist id="profesi-konselor">
              <option value="Konselor" />
              <option value="Psikolog" />
              <option value="Family Psychology" />
            </datalist>
          </label>
          <div>
            <div className="text-xs font-semibold text-neutral-600 mb-1.5">Bidang keahlian ({ids.size} dipilih)</div>
            {bidang.isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-neutral-400" />
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {aktif.map((b) => {
                  const on = ids.has(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() =>
                        setIds((cur) => {
                          const n = new Set(cur);
                          if (n.has(b.id)) n.delete(b.id);
                          else n.add(b.id);
                          return n;
                        })
                      }
                      className={`text-xs px-2.5 py-1 rounded-full border ${on ? 'bg-brand-500 border-brand-500 text-white' : 'bg-white border-neutral-300 text-neutral-700 hover:border-brand-300'}`}
                    >
                      {b.nama}
                      {!b.isActive ? ' (nonaktif)' : ''}
                    </button>
                  );
                })}
              </div>
            )}
            <p className="text-[11px] text-neutral-400 mt-1.5">Bidang baru ditambahkan di bagian Bidang keahlian di bawah.</p>
          </div>
          {/* Tampil ke jemaat (Els App 2.5.2) — informasi di form pengajuan, bukan pilihan */}
          <div className="border-t border-neutral-100 pt-3 space-y-2">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="checkbox" checked={tampil} onChange={(e) => setTampil(e.target.checked)} className="mt-0.5 w-4 h-4 accent-brand-500" />
              <span className="flex-1">
                <span className="text-sm font-semibold text-neutral-900 inline-flex flex-wrap items-center gap-1.5">
                  Tampilkan ke jemaat <AppVersionBadge compact />
                </span>
                <span className="block text-[11px] text-neutral-500">
                  Nama bergelar, profesi & bidang keahlian muncul di form pengajuan konseling sebagai informasi. Jemaat tidak memilih konselor — penugasan tetap dari Portal.
                </span>
              </span>
            </label>
            {tampil ? (
              <div className="pl-6 space-y-1.5">
                <div className="text-xs font-semibold text-neutral-600">Ditampilkan untuk jemaat cabang</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSemuaCabang(true)}
                    className={`text-xs px-2.5 py-1 rounded-full border ${semuaCabang ? 'bg-brand-500 border-brand-500 text-white' : 'bg-white border-neutral-300 text-neutral-700'}`}
                  >
                    Semua cabang
                  </button>
                  <button
                    type="button"
                    onClick={() => setSemuaCabang(false)}
                    className={`text-xs px-2.5 py-1 rounded-full border ${!semuaCabang ? 'bg-brand-500 border-brand-500 text-white' : 'bg-white border-neutral-300 text-neutral-700'}`}
                  >
                    Cabang tertentu
                  </button>
                </div>
                {!semuaCabang ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {(cabangOpts.data ?? []).map((c) => {
                      const on = cabIds.has(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setCabIds((cur) => {
                              const n = new Set(cur);
                              if (n.has(c.id)) n.delete(c.id);
                              else n.add(c.id);
                              return n;
                            })
                          }
                          className={`text-xs px-2.5 py-1 rounded-full border ${on ? 'bg-brand-50 border-brand-400 text-brand-800 font-semibold' : 'bg-white border-neutral-300 text-neutral-700'}`}
                        >
                          {c.nama}
                        </button>
                      );
                    })}
                    {!cabIds.size ? <p className="w-full text-[11px] text-amber-700">Pilih minimal satu cabang, atau pilih Semua cabang.</p> : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-neutral-100">
          <button onClick={onClose} className="px-3 py-1.5 text-sm rounded-lg hover:bg-neutral-100">
            Batal
          </button>
          <button
            onClick={() => save.mutate()}
            disabled={save.isPending || (tampil && !semuaCabang && cabIds.size === 0)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-brand-500 text-white text-sm font-semibold disabled:opacity-50"
          >
            {save.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Simpan
          </button>
        </div>
      </div>
    </div>
  );
}

function BidangKeahlian() {
  const qc = useQueryClient();
  const list = useBidang();
  const [nama, setNama] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editNama, setEditNama] = useState('');
  const done = () => qc.invalidateQueries({ queryKey: ['konseling'] });
  const add = useMutation({
    mutationFn: async () => apiClient.post('/admin/konseling/bidang', { nama: nama.trim() }),
    onSuccess: () => {
      setNama('');
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const patch = useMutation({
    mutationFn: async (v: { id: string; nama?: string; isActive?: boolean }) => apiClient.patch(`/admin/konseling/bidang/${v.id}`, { nama: v.nama, isActive: v.isActive }),
    onSuccess: () => {
      setEditId(null);
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const del = useMutation({
    mutationFn: async (id: string) => apiClient.delete(`/admin/konseling/bidang/${id}`),
    onSuccess: () => {
      toast.success('Bidang dihapus');
      done();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <div className="bg-white border border-neutral-200 rounded-xl p-3 sm:p-4 space-y-3">
      <div className="flex items-start gap-2">
        <Tags className="w-5 h-5 text-brand-500 mt-0.5 shrink-0" />
        <div>
          <h2 className="font-semibold text-neutral-900">Bidang keahlian</h2>
          <p className="text-sm text-neutral-500">Daftar baku yang dicentang di profil konselor. Bidang nonaktif tidak tampil di app & pilihan baru.</p>
        </div>
      </div>
      <div className="flex gap-2 lg:max-w-xl">
        <input
          value={nama}
          onChange={(e) => setNama(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && nama.trim().length >= 2) add.mutate();
          }}
          maxLength={100}
          placeholder="Bidang baru, mis. Konseling Pranikah"
          className="flex-1 min-w-0 px-3 py-1.5 border border-neutral-300 rounded-lg text-sm"
        />
        <button
          disabled={nama.trim().length < 2 || add.isPending}
          onClick={() => add.mutate()}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-brand-300 text-brand-700 text-sm font-semibold disabled:opacity-40 shrink-0"
        >
          <Plus className="w-4 h-4" /> Tambah
        </button>
      </div>
      {list.isLoading ? (
        <Loader2 className="w-5 h-5 animate-spin text-neutral-400" />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
          {(list.data ?? []).map((b) => (
            <div key={b.id} className={`flex items-center gap-2 border rounded-lg px-3 py-2 ${b.isActive ? 'border-neutral-200' : 'border-dashed border-neutral-300 bg-neutral-50'}`}>
              {editId === b.id ? (
                <input
                  autoFocus
                  value={editNama}
                  onChange={(e) => setEditNama(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && editNama.trim().length >= 2) patch.mutate({ id: b.id, nama: editNama.trim() });
                    if (e.key === 'Escape') setEditId(null);
                  }}
                  onBlur={() => setEditId(null)}
                  className="flex-1 px-2 py-0.5 border border-brand-300 rounded text-sm"
                />
              ) : (
                <button
                  onClick={() => {
                    setEditId(b.id);
                    setEditNama(b.nama);
                  }}
                  className={`flex-1 min-w-0 text-left text-sm break-words ${b.isActive ? 'text-neutral-900' : 'text-neutral-400 line-through'}`}
                  title="Klik untuk mengganti nama"
                >
                  {b.nama}
                </button>
              )}
              <span className="text-[10px] text-neutral-500 shrink-0">{b.jumlahKonselor} konselor</span>
              <label className="text-[10px] text-neutral-500 flex items-center gap-1 shrink-0" title="Aktif">
                <input type="checkbox" checked={b.isActive} onChange={(e) => patch.mutate({ id: b.id, isActive: e.target.checked })} className="accent-brand-500" />
                Aktif
              </label>
              <button
                onClick={() => {
                  if (window.confirm(`Hapus bidang "${b.nama}"?${b.jumlahKonselor ? ` Akan dilepas dari ${b.jumlahKonselor} konselor.` : ''}`)) del.mutate(b.id);
                }}
                className="p-1 text-neutral-400 hover:text-red-600 shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
