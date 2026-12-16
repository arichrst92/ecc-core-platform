'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { Upload, Trash2, Loader2, ImageOff, X, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import type { FieldConfig } from '@/lib/crud-types';
import { useRelationOptions } from '@/lib/use-crud';
import { resolveMediaUrl } from '@/lib/media-url';
import { apiClient } from '@/lib/api-client';

interface Props {
  field: FieldConfig;
}

/**
 * Single FieldRenderer yang switch berdasarkan field.type.
 * Disengaja kept di satu file supaya gampang scan & extend.
 */
export function FieldRenderer({ field }: Props) {
  const {
    register,
    watch,
    formState: { errors },
  } = useFormContext();
  const error = errors[field.name];

  return (
    <div>
      <label className="block">
        <span className="text-sm font-medium text-neutral-700">
          {field.label}
          {field.required && <span className="text-red-500 ml-1">*</span>}
        </span>

        {field.type === 'textarea' ? (
          <>
            <textarea
              {...register(field.name)}
              placeholder={field.placeholder}
              rows={3}
              maxLength={field.textLimit?.maxChars}
              className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
            />
            {field.textLimit ? <TextLimitCounter limit={field.textLimit} value={String(watch(field.name) ?? '')} /> : null}
          </>
        ) : field.type === 'select' ? (
          <select
            {...register(field.name)}
            className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none bg-white"
          >
            {/* Kalau opsi kosong ('') sudah ada di daftar, jangan dobel. */}
            {field.options?.some((o) => o.value === '') ? null : <option value="">— pilih —</option>}
            <MissingOption field={field} />
            {field.options?.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : field.type === 'relation' ? (
          field.relation?.searchable ? <RelationSearchPicker field={field} /> : <RelationSelect field={field} />
        ) : field.type === 'jemaat-single' ? (
          <JemaatSinglePicker field={field} />
        ) : field.type === 'jemaat-multi' ? (
          <JemaatMultiPicker field={field} />
        ) : field.type === 'image' ? (
          <ImageUploader field={field} />
        ) : field.type === 'switch' ? (
          <div className="mt-1 flex items-center gap-2">
            <input
              type="checkbox"
              {...register(field.name)}
              className="w-4 h-4 accent-brand-500"
            />
            <span className="text-sm text-neutral-600">{field.helperText ?? 'Aktif'}</span>
          </div>
        ) : (
          <input
            {...register(
              field.name,
              // 'number' → valueAsNumber (RHF parse ke number).
              // 'decimal' → biarkan string, normalize + coerce di Zod (accept koma).
              field.type === 'number' ? { valueAsNumber: true } : undefined,
            )}
            type={
              field.type === 'number'
                ? 'number'
                : field.type === 'date'
                  ? 'date'
                  : field.type === 'time'
                    ? 'time'
                    : field.type === 'email'
                      ? 'email'
                      : field.type === 'tel'
                        ? 'tel'
                        : field.type === 'url'
                          ? 'url'
                          : 'text'
            }
            // 'decimal' = text input dengan numeric keypad di mobile.
            // Tidak pakai type='number' supaya browser tidak block koma.
            inputMode={field.type === 'decimal' ? 'decimal' : undefined}
            placeholder={field.placeholder}
            className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
          />
        )}

        {field.helperText && field.type !== 'switch' && (
          <span className="block mt-1 text-xs text-neutral-500">{field.helperText}</span>
        )}
        {error && (
          <span className="block mt-1 text-xs text-red-600">{String(error.message)}</span>
        )}
      </label>
    </div>
  );
}

/**
 * Nilai existing yang tidak ada di opsi select (mis. radius 150 m) tetap
 * ditampilkan, supaya saat edit tidak berubah diam-diam ke opsi lain.
 */
function MissingOption({ field }: { field: FieldConfig }) {
  const { watch } = useFormContext();
  const v = watch(field.name) as unknown;
  if (v == null || v === '' || field.options?.some((o) => o.value === String(v))) return null;
  return <option value={String(v)}>{String(v)} (data saat ini)</option>;
}

function RelationSelect({ field }: { field: FieldConfig }) {
  const { register, setValue, getValues, watch } = useFormContext();
  const { data, isLoading } = useRelationOptions(field.relation!.endpoint);
  const current = watch(field.name) as string | null | undefined;

  const valueKey = field.relation?.valueKey ?? 'id';
  const labelKey = field.relation?.labelKey ?? 'nama';

  // Opsi dimuat async: saat form di-reset nilainya belum ada di <select>,
  // jadi browser menampilkan "— pilih —". Setelah opsi tiba, pasang ulang
  // nilai existing supaya dropdown menampilkan data yang sedang diedit.
  useEffect(() => {
    if (!data) return;
    const v = getValues(field.name);
    if (v != null && v !== '') setValue(field.name, String(v), { shouldDirty: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const has = (v: unknown) => (data ?? []).some((item) => String(item[valueKey]) === String(v));
  // Nilai existing di luar daftar (mis. > 100 data / data nonaktif) tetap ditampilkan.
  const missing = !isLoading && current != null && current !== '' && !has(current);

  return (
    <select
      {...register(field.name)}
      disabled={isLoading}
      className="mt-1 w-full px-3 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none bg-white disabled:opacity-50"
    >
      <option value="">{isLoading ? 'Memuat...' : (field.placeholder ?? '— pilih —')}</option>
      {missing ? <option value={String(current)}>(data saat ini)</option> : null}
      {data?.map((item) => (
        <option key={String(item[valueKey])} value={String(item[valueKey])}>
          {field.relation?.formatLabel ? field.relation.formatLabel(item) : String(item[labelKey])}
        </option>
      ))}
    </select>
  );
}

/**
 * ImageUploader — file picker + preview + upload/delete.
 *
 * Behavior:
 * - Kalau row belum ada `id` (create mode): field disabled dgn helper text
 *   "Simpan dulu, baru upload foto". Alasan: upload endpoint biasanya butuh
 *   `:id` row → belum ada sampai row ter-create.
 * - Kalau row punya `id` (edit mode): tampil preview foto existing + tombol
 *   Upload (pilih file) + Delete (kalau ada value).
 * - Value di-store di RHF state pakai `fotoUrl` (string) — sama seperti `url`.
 * - Upload success → set value via setValue, refresh preview.
 */
function ImageUploader({ field }: { field: FieldConfig }) {
  const { setValue, watch, getValues } = useFormContext();
  const currentValue = watch(field.name) as string | null | undefined;
  const rowId = getValues('id') as string | undefined;
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const config = field.imageUpload;
  const maxBytes = config?.maxBytes ?? 5 * 1024 * 1024;
  const accept = config?.accept ?? 'image/*';
  const fieldName = config?.fieldName ?? 'file';

  const disabled = !rowId;

  const resolveEndpoint = (tpl: string): string => tpl.replace(':id', rowId ?? '');

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!config?.uploadEndpoint) {
      toast.error('Upload endpoint tidak dikonfigurasi');
      return;
    }
    if (!rowId) {
      toast.error('Simpan row dulu sebelum upload foto');
      return;
    }
    if (file.size > maxBytes) {
      toast.error(`File terlalu besar (max ${Math.round(maxBytes / 1024 / 1024)}MB)`);
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append(fieldName, file);
      const res = await apiClient.post<{ data: { fotoUrl: string } }>(
        resolveEndpoint(config.uploadEndpoint),
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      );
      const newUrl = res.data?.data?.fotoUrl;
      if (newUrl) {
        setValue(field.name, newUrl, { shouldDirty: true, shouldValidate: true });
        toast.success('Foto ter-upload');
      } else {
        toast.error('Response upload tidak mengandung fotoUrl');
      }
    } catch (err) {
      const anyErr = err as { response?: { data?: { error?: { message?: string } } } };
      toast.error(anyErr.response?.data?.error?.message ?? 'Upload gagal');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleDelete() {
    if (!config?.deleteEndpoint || !rowId) return;
    if (!window.confirm('Hapus foto ini?')) return;
    setDeleting(true);
    try {
      await apiClient.delete(resolveEndpoint(config.deleteEndpoint));
      setValue(field.name, null, { shouldDirty: true, shouldValidate: true });
      toast.success('Foto dihapus');
    } catch (err) {
      const anyErr = err as { response?: { data?: { error?: { message?: string } } } };
      toast.error(anyErr.response?.data?.error?.message ?? 'Delete gagal');
    } finally {
      setDeleting(false);
    }
  }

  const previewUrl = resolveMediaUrl(currentValue);

  return (
    <div className="mt-1">
      <div className="flex items-start gap-3">
        {/* Preview */}
        <div className="w-24 h-24 rounded-lg border border-neutral-300 bg-neutral-50 flex items-center justify-center overflow-hidden shrink-0">
          {previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt="preview" className="w-full h-full object-cover" />
          ) : (
            <ImageOff className="w-6 h-6 text-neutral-400" />
          )}
        </div>

        {/* Actions */}
        <div className="flex-1 flex flex-col gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={accept}
            onChange={handleFile}
            disabled={disabled || uploading}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || uploading}
            className="flex items-center justify-center gap-2 px-3 py-2 border border-brand-300 text-brand-700 text-sm font-medium rounded-lg hover:bg-brand-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Mengupload...
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" /> {currentValue ? 'Ganti Foto' : 'Upload Foto'}
              </>
            )}
          </button>
          {currentValue && config?.deleteEndpoint && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={disabled || deleting}
              className="flex items-center justify-center gap-2 px-3 py-2 border border-red-300 text-red-700 text-sm font-medium rounded-lg hover:bg-red-50 disabled:opacity-50"
            >
              {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              Hapus
            </button>
          )}
          {disabled && (
            <span className="text-xs text-neutral-500 italic">
              Simpan {field.label.toLowerCase().includes('foto') ? 'data' : 'row'} dulu, baru bisa upload foto.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

interface JemaatLite {
  id: string;
  namaLengkap: string;
}

/**
 * Pilih beberapa jemaat (mis. pastor zona) dengan cari nama. Boleh kosong.
 * Nilai form = array id; label chip diambil dari data row (`multiSource`) atau hasil cari.
 */
function JemaatMultiPicker({ field }: { field: FieldConfig }) {
  const { setValue, watch, getValues } = useFormContext();
  const ids = (watch(field.name) as string[] | undefined) ?? [];
  const [names, setNames] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<JemaatLite[]>([]);
  const [busy, setBusy] = useState(false);

  // Label awal dari data yang sedang diedit.
  useEffect(() => {
    const src = field.multiSource ? (getValues(field.multiSource) as JemaatLite[] | undefined) : undefined;
    if (Array.isArray(src)) setNames((m) => ({ ...m, ...Object.fromEntries(src.map((j) => [j.id, j.namaLengkap])) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const res = await apiClient.get<{ data: JemaatLite[] }>('/admin/jemaat', {
          params: { search: term, limit: 8, isActive: 'true' },
        });
        if (alive) setHits(res.data.data ?? []);
      } catch {
        if (alive) setHits([]);
      } finally {
        if (alive) setBusy(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const add = (j: JemaatLite) => {
    if (!ids.includes(j.id)) setValue(field.name, [...ids, j.id], { shouldDirty: true });
    setNames((m) => ({ ...m, [j.id]: j.namaLengkap }));
    setQ('');
    setHits([]);
  };
  const remove = (id: string) =>
    setValue(
      field.name,
      ids.filter((x) => x !== id),
      { shouldDirty: true },
    );

  return (
    <div className="mt-1" onClick={(e) => e.preventDefault()}>
      {ids.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {ids.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-brand-50 text-brand-700 text-xs font-medium">
              {names[id] ?? 'Jemaat'}
              <button type="button" onClick={() => remove(id)} className="p-0.5 rounded-full hover:bg-brand-100" aria-label="Hapus">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          placeholder={field.placeholder ?? 'Cari nama jemaat…'}
          className="w-full pl-9 pr-9 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
        />
        {busy && <Loader2 className="w-4 h-4 animate-spin text-neutral-400 absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>
      {q.trim().length >= 2 && !busy && (
        <div className="mt-1 border border-neutral-200 rounded-lg bg-white shadow-sm max-h-56 overflow-y-auto">
          {hits.length === 0 ? (
            <div className="px-3 py-2 text-xs text-neutral-500">Tidak ada jemaat dengan nama tersebut.</div>
          ) : (
            hits.map((j) => {
              const picked = ids.includes(j.id);
              return (
                <button
                  key={j.id}
                  type="button"
                  disabled={picked}
                  onClick={() => add(j)}
                  className="w-full text-left px-3 py-2 text-sm hover:bg-neutral-50 disabled:text-neutral-400"
                >
                  {j.namaLengkap}
                  {picked ? ' · sudah dipilih' : ''}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

interface JemaatHit {
  id: string;
  namaLengkap: string;
  noHp?: string | null;
  kode?: string | null;
  cabang?: { nama: string } | null;
}

/** Pilih satu jemaat (mis. PIC) — cari nama, no HP, email, atau kode. Boleh dikosongkan. */
/** Relation dengan kotak cari (untuk data > 100, mis. parent group). */
function RelationSearchPicker({ field }: { field: FieldConfig }) {
  const { setValue, watch, getValues } = useFormContext();
  const rel = field.relation!;
  const labelKey = rel.labelKey ?? 'nama';
  const valueKey = rel.valueKey ?? 'id';
  const fmt = (i: Record<string, unknown>) => (rel.formatLabel ? rel.formatLabel(i) : String(i[labelKey] ?? ''));
  const value = (watch(field.name) as string | null | undefined) || '';
  const selfId = getValues('id') as string | undefined;
  const [label, setLabel] = useState<string>('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Record<string, unknown>[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const src = field.multiSource ? (getValues(field.multiSource) as Record<string, unknown> | null | undefined) : undefined;
    if (src && src[labelKey]) setLabel(fmt(src));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setBusy(true);
    const tm = setTimeout(async () => {
      try {
        const res = await apiClient.get<{ data: Record<string, unknown>[] }>(rel.endpoint, { params: { search: term, limit: 20 } });
        const list = Array.isArray(res.data.data) ? res.data.data : [];
        if (alive) setHits(rel.excludeSelf && selfId ? list.filter((i) => String(i[valueKey]) !== selfId) : list);
      } catch {
        if (alive) setHits([]);
      } finally {
        if (alive) setBusy(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(tm);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div className="mt-1" onClick={(e) => e.preventDefault()}>
      {value ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-brand-200 bg-brand-50 rounded-lg mb-2">
          <span className="text-sm font-medium text-brand-800 truncate">{label || '(data saat ini)'}</span>
          <button
            type="button"
            onClick={() => {
              setValue(field.name, '', { shouldDirty: true });
              setLabel('');
            }}
            className="p-0.5 rounded hover:bg-brand-100 text-brand-700"
            aria-label="Kosongkan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}
      <div className="relative">
        <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          placeholder={field.placeholder ?? 'Ketik minimal 2 huruf untuk mencari…'}
          className="w-full pl-9 pr-9 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
        />
        {busy && <Loader2 className="w-4 h-4 animate-spin text-neutral-400 absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>
      {q.trim().length >= 2 && !busy && (
        <div className="mt-1 border border-neutral-200 rounded-lg bg-white shadow-sm max-h-56 overflow-y-auto">
          {hits.length === 0 ? (
            <div className="px-3 py-2 text-xs text-neutral-500">Tidak ada yang cocok.</div>
          ) : (
            hits.map((i) => (
              <button
                key={String(i[valueKey])}
                type="button"
                onClick={() => {
                  setValue(field.name, String(i[valueKey]), { shouldDirty: true });
                  setLabel(fmt(i));
                  setQ('');
                  setHits([]);
                }}
                className="w-full text-left px-3 py-2 hover:bg-neutral-50 text-sm text-neutral-900"
              >
                {fmt(i)}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function JemaatSinglePicker({ field }: { field: FieldConfig }) {
  const { setValue, watch, getValues } = useFormContext();
  const value = (watch(field.name) as string | null | undefined) || '';
  const [label, setLabel] = useState<string>('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<JemaatHit[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const src = field.multiSource ? (getValues(field.multiSource) as JemaatHit | null | undefined) : undefined;
    if (src?.namaLengkap) setLabel(src.namaLengkap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setBusy(true);
    const tm = setTimeout(async () => {
      try {
        const res = await apiClient.get<{ data: JemaatHit[] }>('/admin/jemaat', { params: { search: term, limit: 8, isActive: 'true' } });
        if (alive) setHits(res.data.data ?? []);
      } catch {
        if (alive) setHits([]);
      } finally {
        if (alive) setBusy(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(tm);
    };
  }, [q]);

  return (
    <div className="mt-1" onClick={(e) => e.preventDefault()}>
      {value ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-brand-200 bg-brand-50 rounded-lg mb-2">
          <span className="text-sm font-medium text-brand-800 truncate">{label || 'Jemaat terpilih'}</span>
          <button
            type="button"
            onClick={() => {
              setValue(field.name, '', { shouldDirty: true });
              setLabel('');
            }}
            className="p-0.5 rounded hover:bg-brand-100 text-brand-700"
            aria-label="Kosongkan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}
      <div className="relative">
        <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          placeholder={field.placeholder ?? 'Cari nama, no HP, email, atau kode…'}
          className="w-full pl-9 pr-9 py-2 border border-neutral-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 outline-none"
        />
        {busy && <Loader2 className="w-4 h-4 animate-spin text-neutral-400 absolute right-3 top-1/2 -translate-y-1/2" />}
      </div>
      {q.trim().length >= 2 && !busy && (
        <div className="mt-1 border border-neutral-200 rounded-lg bg-white shadow-sm max-h-56 overflow-y-auto">
          {hits.length === 0 ? (
            <div className="px-3 py-2 text-xs text-neutral-500">Tidak ada jemaat yang cocok.</div>
          ) : (
            hits.map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => {
                  setValue(field.name, j.id, { shouldDirty: true });
                  setLabel(j.namaLengkap);
                  setQ('');
                  setHits([]);
                }}
                className="w-full text-left px-3 py-2 hover:bg-neutral-50"
              >
                <div className="text-sm text-neutral-900">{j.namaLengkap}</div>
                <div className="text-xs text-neutral-500">{[j.kode, j.noHp, j.cabang?.nama].filter(Boolean).join(' · ')}</div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}


/** Penghitung karakter (+ perkiraan baris di HP) di bawah textarea ber-`textLimit`. */
function TextLimitCounter({ limit, value }: { limit: NonNullable<FieldConfig['textLimit']>; value: string }) {
  const chars = value.length;
  const lines = limit.countLines && value.trim() ? limit.countLines(value) : 0;
  const overLines = !!limit.maxLines && lines > limit.maxLines;
  const nearChars = chars >= limit.maxChars * 0.9;
  return (
    <span className={`mt-1 flex justify-end gap-3 text-[11px] tabular-nums ${overLines ? 'text-red-600' : nearChars ? 'text-amber-700' : 'text-neutral-400'}`}>
      {limit.maxLines && limit.countLines ? (
        <span>
          ±{lines}/{limit.maxLines} baris di HP
        </span>
      ) : null}
      <span>
        {chars}/{limit.maxChars} karakter
      </span>
    </span>
  );
}
