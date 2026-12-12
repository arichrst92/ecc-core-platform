import Link from 'next/link';
import { Heart, User as UserIcon } from 'lucide-react';
import { createJemaatSchema, updateJemaatSchema } from '@ecc/shared-types';
import type { ResourceConfig } from '../crud-types';
import { statusBadge, nestedField, calcAge } from './render-helpers';
import { JunkBadge, type JunkReason } from '@/components/jemaat/junk-badge';
import { FollowupCell, type FollowupInfo } from '@/components/jemaat/followup-cell';
import { mailUrl, waUrl } from '@/lib/contact-links';

const API_BASE = process.env.NEXT_PUBLIC_CORE_API_URL ?? '';

/** Avatar 32x32 bulat. Fallback ke inisial pertama bila tidak ada foto. */
function JemaatAvatar({ nama, fotoUrl }: { nama: string; fotoUrl: string | null }) {
  if (fotoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`${API_BASE}${fotoUrl}`}
        alt={nama}
        className="w-8 h-8 rounded-full object-cover border border-neutral-200 shrink-0"
      />
    );
  }
  const initial = nama.trim().charAt(0).toUpperCase() || '?';
  return (
    <div
      className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-xs font-semibold shrink-0"
      title={nama}
    >
      {initial === '?' ? <UserIcon className="w-4 h-4" /> : initial}
    </div>
  );
}

interface JemaatRoleLite {
  role: { nama: string };
  subRole: { nama: string };
  subRoleStatus: { nama: string } | null;
}

interface Jemaat extends Record<string, unknown> {
  id: string;
  cabangId: string;
  namaLengkap: string;
  email: string | null;
  noHp: string | null;
  tanggalLahir: string | null;
  jenisKelamin: 'L' | 'P' | null;
  alamat: string | null;
  tanggalBergabung: string | null;
  fotoUrl: string | null;
  isActive: boolean;
  cabang?: { id: string; nama: string };
  jemaatRoles?: JemaatRoleLite[];
  homecellMembership?: Array<{
    homecell: { id: string; nama: string; area: { id: string; nama: string } | null };
  }>;
  jemaatPelayanan?: Array<{
    pelayanan: { id: string; nama: string };
    pelayananRole: { nama: string };
  }>;
  user?: { lastLoginAt: string | null } | null;
  spiritualJourney?: { stage: number; total: number; judul: string | null; next: string | null; label: string } | null;
}

/** Format waktu login jadi relatif: "2 menit lalu", "3 jam lalu", "5 hari lalu". */
function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const now = Date.now();
  const past = new Date(iso).getTime();
  if (isNaN(past)) return '';
  const diffMs = now - past;
  if (diffMs < 0) return 'baru saja';
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s lalu`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m lalu`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}j lalu`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}h lalu`;
  const mo = Math.floor(day / 30);
  if (mo < 12) return `${mo}bln lalu`;
  const yr = Math.floor(day / 365);
  return `${yr}thn lalu`;
}

/**
 * Buat config jemaat dengan callback untuk membuka modal Relasi.
 * Callback ditanam ke kolom "Relasi" sehingga klik tombol di row bisa
 * trigger state di parent page.
 */
/** Pilihan pekerjaan & pernikahan — sama dengan app (Edit Profil). */
export const PEKERJAAN_OPTIONS = [
  'Pelajar / Mahasiswa',
  'Karyawan Swasta',
  'PNS / ASN',
  'TNI / Polri',
  'Wiraswasta / Pengusaha',
  'Profesional',
  'Ibu Rumah Tangga',
  'Pensiunan',
  'Belum Bekerja',
  'Lainnya',
].map((v) => ({ value: v, label: v }));
export const PERNIKAHAN_OPTIONS = ['Single', 'Menikah', 'Janda', 'Duda', 'Cerai'].map((v) => ({ value: v, label: v }));

export function buildJemaatResource(
  onShowRelasi: (jemaat: { id: string; namaLengkap: string }) => void,
): ResourceConfig<Jemaat> {
  return {
    name: 'jemaat',
    label: 'Jemaat',
    labelPlural: 'data anggota jemaat lintas cabang',
    endpoint: '/admin/jemaat',
    displayField: 'namaLengkap',
    defaultSort: { field: 'namaLengkap', order: 'asc' },
    virtualScroll: true,
    virtualChunkSize: 50,
    virtualHeight: '70vh',
    columns: [
      {
        key: 'namaLengkap',
        label: 'Nama Lengkap',
        width: '230px',
        render: (_v, row) => (
          <div className="min-w-0">
          <Link
            href={`/dashboard/jemaat/${row.id}`}
            className="inline-flex items-center gap-2 text-brand-600 hover:underline font-medium min-w-0"
            title={row.namaLengkap}
          >
            <JemaatAvatar nama={row.namaLengkap} fotoUrl={row.fotoUrl} />
            <span className="truncate">{row.namaLengkap}</span>
          </Link>
          {row.isTamu ? (
            <span
              className="inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-px rounded-full bg-violet-100 text-violet-700"
              title="Masih berstatus tamu — buka profil untuk menjadikan jemaat"
            >
              Tamu{row.tamuKategori === 'NEW_COMER' ? ' · New Comer' : ' · Visitor'}
              {row.user ? ' · punya akun Els App' : ''}
            </span>
          ) : null}
          <JunkBadge id={String(row.id)} junk={row.junk as JunkReason[] | undefined} sumber={row.sumber as string | undefined} />
          </div>
        ),
      },
      { key: 'cabang', label: 'Cabang', render: nestedField('cabang.nama'), width: '140px' },
      {
        key: 'jemaatRoles',
        label: 'Role',
        width: '180px',
        render: (_v, row) => {
          const roles = row.jemaatRoles ?? [];
          if (roles.length === 0) return <span className="text-neutral-400">-</span>;
          return (
            <div className="flex flex-wrap gap-1">
              {roles.slice(0, 2).map((jr, i) => (
                <span
                  key={i}
                  className="inline-block px-1.5 py-0.5 bg-neutral-100 text-neutral-700 text-[10px] rounded"
                  title={
                    jr.subRoleStatus
                      ? `${jr.role.nama} → ${jr.subRole.nama} → ${jr.subRoleStatus.nama}`
                      : `${jr.role.nama} → ${jr.subRole.nama}`
                  }
                >
                  {jr.subRoleStatus?.nama ?? jr.subRole.nama}
                </span>
              ))}
              {roles.length > 2 && (
                <span className="text-[10px] text-neutral-400">+{roles.length - 2}</span>
              )}
            </div>
          );
        },
      },
      {
        key: 'homecellArea',
        label: 'Zona',
        width: '140px',
        render: (_v, row) => {
          const areas = Array.from(
            new Set(
              (row.homecellMembership ?? [])
                .map((hm) => hm.homecell.area?.nama)
                .filter((n): n is string => !!n),
            ),
          );
          if (areas.length === 0) return <span className="text-neutral-400">-</span>;
          return (
            <div className="flex flex-wrap gap-1">
              {areas.slice(0, 2).map((a, i) => (
                <span
                  key={i}
                  className="inline-block px-1.5 py-0.5 bg-purple-50 text-purple-700 text-[10px] rounded border border-purple-200"
                >
                  {a}
                </span>
              ))}
              {areas.length > 2 && (
                <span className="text-[10px] text-neutral-400">+{areas.length - 2}</span>
              )}
            </div>
          );
        },
      },
      {
        key: 'ministry',
        label: 'Ministry',
        width: '160px',
        render: (_v, row) => {
          const list = row.jemaatPelayanan ?? [];
          if (list.length === 0) return <span className="text-neutral-400">-</span>;
          return (
            <div className="flex flex-wrap gap-1">
              {list.slice(0, 2).map((jp, i) => (
                <span
                  key={i}
                  className="inline-block px-1.5 py-0.5 bg-emerald-50 text-emerald-700 text-[10px] rounded border border-emerald-200"
                  title={`${jp.pelayanan.nama} — ${jp.pelayananRole.nama}`}
                >
                  {jp.pelayanan.nama}
                </span>
              ))}
              {list.length > 2 && (
                <span className="text-[10px] text-neutral-400">+{list.length - 2}</span>
              )}
            </div>
          );
        },
      },
      {
        key: 'spiritualJourney',
        label: 'Spiritual Journey',
        width: '170px',
        render: (_v, row) => {
          const sj = row.spiritualJourney;
          if (!sj || sj.total === 0) return <span className="text-neutral-400">-</span>;
          const pct = Math.round((sj.stage / sj.total) * 100);
          return (
            <div title={sj.next ? `Berikutnya: ${sj.next}` : 'Semua tahap tercapai'}>
              <div className="text-[11px] font-medium text-neutral-800 truncate">
                {sj.stage === 0 ? 'Belum mulai' : sj.judul}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <div className="h-1.5 w-16 bg-neutral-100 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                </div>
                <span className="text-[10px] text-neutral-500">
                  {sj.stage}/{sj.total}
                </span>
              </div>
            </div>
          );
        },
      },
      {
        key: 'noHp',
        label: 'No HP',
        width: '130px',
        // Klik → WhatsApp dengan sapaan "Hi, <nama>".
        render: (v, row) => {
          const url = waUrl(v as string | null, String(row.namaLengkap ?? ''));
          return v ? (
            url ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-emerald-700 hover:underline whitespace-nowrap"
                title="Chat WhatsApp"
              >
                {String(v)}
              </a>
            ) : (
              <span className="whitespace-nowrap">{String(v)}</span>
            )
          ) : (
            <span className="text-neutral-400">—</span>
          );
        },
      },
      {
        key: 'email',
        label: 'Email',
        width: '200px',
        render: (v, row) =>
          v ? (
            <a
              href={mailUrl(String(v), String(row.namaLengkap ?? '')) ?? undefined}
              onClick={(e) => e.stopPropagation()}
              className="text-brand-700 hover:underline break-all"
              title="Kirim email"
            >
              {String(v)}
            </a>
          ) : (
            <span className="text-neutral-400">—</span>
          ),
      },
      {
        key: 'tanggalLahir',
        label: 'Usia',
        width: '60px',
        render: (v) => {
          const age = calcAge(v as string | null);
          return age !== null ? <span>{age} th</span> : <span className="text-neutral-400">-</span>;
        },
      },
      {
        key: 'jenisKelamin',
        label: 'L/P',
        width: '55px',
        render: (v) => (v === 'L' ? 'L' : v === 'P' ? 'P' : '-'),
      },
      {
        key: '_relasi',
        label: 'Relasi',
        width: '90px',
        render: (_v, row) => (
          <button
            onClick={() => onShowRelasi({ id: row.id, namaLengkap: row.namaLengkap })}
            className="flex items-center gap-1 px-2 py-1 text-xs text-pink-700 hover:bg-pink-50 rounded border border-pink-200"
            title="Lihat relasi keluarga"
          >
            <Heart className="w-3 h-3" />
            Lihat
          </button>
        ),
      },
      {
        key: 'lastLogin',
        label: 'Last Login',
        width: '110px',
        render: (_v, row) => {
          const t = row.user?.lastLoginAt;
          if (!t) {
            return (
              <span className="inline-block px-1.5 py-0.5 bg-red-50 text-red-700 text-[10px] rounded border border-red-200 font-medium">
                Belum pernah
              </span>
            );
          }
          return (
            <span
              className="text-xs text-neutral-700"
              title={new Date(t).toLocaleString('id-ID')}
            >
              {formatRelativeTime(t)}
            </span>
          );
        },
      },
      {
        key: 'followup',
        label: 'Butuh Followup',
        width: '170px',
        render: (_v, row) => <FollowupCell f={row.followup as FollowupInfo | null | undefined} />,
      },
      { key: 'isActive', label: 'Status', width: '80px', render: statusBadge },
    ],
    fields: [
      {
        name: 'cabangId',
        label: 'Cabang Home',
        type: 'relation',
        required: true,
        relation: { endpoint: '/admin/cabang', labelKey: 'nama', formatLabel: (i) => `${i.nama} (${i.kode})` },
        helperText: 'Cabang tempat jemaat terdaftar resmi.',
      },
      { name: 'namaLengkap', label: 'Nama Lengkap', type: 'text', required: true },
      {
        name: 'noHp',
        label: 'No HP (WhatsApp)',
        type: 'tel',
        required: true,
        placeholder: '+628123456789',
        helperText: 'Boleh 08… (Indonesia) atau dengan kode negara, mis. +65 9123 4567. Dipakai untuk login OTP.',
      },
      { name: 'email', label: 'Email', type: 'email' },
      {
        name: 'jenisKelamin',
        label: 'Jenis Kelamin',
        type: 'select',
        options: [
          { value: 'L', label: 'Laki-laki' },
          { value: 'P', label: 'Perempuan' },
        ],
      },
      { name: 'tanggalLahir', label: 'Tanggal Lahir', type: 'date' },
      { name: 'tanggalBergabung', label: 'Tanggal Bergabung', type: 'date' },
      { name: 'alamat', label: 'Alamat', type: 'textarea' },
      {
        name: 'statusPekerjaan',
        label: 'Pekerjaan',
        type: 'select',
        options: PEKERJAAN_OPTIONS,
      },
      { name: 'namaKantor', label: 'Nama Kantor / Usaha', type: 'text' },
      {
        name: 'statusPernikahan',
        label: 'Status Pernikahan',
        type: 'select',
        options: PERNIKAHAN_OPTIONS,
      },
      {
        name: 'tanggalPernikahan',
        label: 'Tanggal Pernikahan',
        type: 'date',
        showIf: (v) => !!v.statusPernikahan && v.statusPernikahan !== 'Single',
      },
      { name: 'isActive', label: 'Status Aktif', type: 'switch', defaultValue: true },
    ],
    createSchema: createJemaatSchema,
    updateSchema: updateJemaatSchema,
  };
}

// Default export tanpa callback (untuk backward compat — Relasi button no-op).
export const jemaatResource = buildJemaatResource(() => {});
