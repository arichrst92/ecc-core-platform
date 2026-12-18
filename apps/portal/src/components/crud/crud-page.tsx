'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Loader2, Plus, Search } from 'lucide-react';
import { DataTable } from './data-table';
import { VirtualDataTable } from './virtual-data-table';
import { FormModal } from './form-modal';
import { ConfirmDelete } from './confirm-delete';
import { useList, useInfiniteList, useCreate, useUpdate, useDelete } from '@/lib/use-crud';
import type { ResourceConfig } from '@/lib/crud-types';
import { useDebounce } from '@/lib/use-debounce';
import { usePersistentState } from '@/lib/use-persistent-state';

interface Props<T extends { id: string }> {
  config: ResourceConfig<T>;
  /**
   * Extra query params yang di-merge ke list endpoint (mis. { cabangId, sinodeId }).
   * Berguna untuk pre-filter berdasarkan URL params.
   */
  extraParams?: Record<string, string | undefined>;
  /** Banner kecil di atas tabel untuk indicate filter aktif. */
  filterBanner?: React.ReactNode;
  /**
   * Aksi massal (hanya mode virtual scroll). Bila diisi, tabel menampilkan
   * kotak centang; bar dari fungsi ini tampil saat ada baris terpilih.
   */
  bulkBar?: (ctx: BulkContext) => React.ReactNode;
}

/** Pilihan baris: daftar id, atau "semua sesuai filter" dikurangi pengecualian. */
export type BulkSelection =
  | { mode: 'ids'; ids: string[] }
  | { mode: 'all'; exclude: string[] };

export interface BulkContext {
  count: number;
  selection: BulkSelection;
  /** Param daftar yang sedang aktif (search + filter) — untuk mode 'all'. */
  query: Record<string, string>;
  clear: () => void;
}

/**
 * Generic CRUD page yang handle semua master data sederhana.
 * Dua mode: pagination klasik (default) atau virtual scroll (config.virtualScroll = true).
 */
export function CrudPage<T extends { id: string } & Record<string, unknown>>({
  config,
  extraParams,
  filterBanner,
  bulkBar,
}: Props<T>) {
  const isVirtual = !!config.virtualScroll;

  // Halaman & kata kunci disimpan per tab → tetap terisi saat kembali dari detail.
  const pathname = usePathname();
  const stateKey = `crud:${pathname}:${config.name}`;
  const [page, setPage] = usePersistentState(`${stateKey}:page`, 1);
  const [search, setSearch] = usePersistentState(`${stateKey}:search`, '');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<T | null>(null);
  const [deleting, setDeleting] = useState<T | null>(null);

  const debouncedSearch = useDebounce(search, 300);
  const cleanExtra = Object.fromEntries(
    Object.entries(extraParams ?? {}).filter(([, v]) => v !== undefined && v !== ''),
  ) as Record<string, string>;

  // Filter luar (extraParams) berubah → kembali ke halaman 1. Bukan saat mount
  // (supaya halaman yang tersimpan tidak tertimpa saat kembali dari detail).
  const extraKey = JSON.stringify(cleanExtra);
  const prevExtra = useRef<string | null>(null);
  useEffect(() => {
    if (prevExtra.current !== null && prevExtra.current !== extraKey) setPage(1);
    prevExtra.current = extraKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extraKey]);

  // Paginated mode — disabled saat virtual scroll aktif
  const list = useList<T>(
    config.name,
    config.endpoint,
    {
      page,
      limit: 20,
      search: debouncedSearch || undefined,
      sortBy: config.defaultSort?.field,
      sortOrder: config.defaultSort?.order,
      ...cleanExtra,
    },
    !isVirtual,
  );

  // Virtual / infinite mode — disabled saat pagination klasik
  const infinite = useInfiniteList<T>(
    config.name,
    config.endpoint,
    {
      limit: config.virtualChunkSize ?? 50,
      search: debouncedSearch || undefined,
      sortBy: config.defaultSort?.field,
      sortOrder: config.defaultSort?.order,
      ...cleanExtra,
    },
    isVirtual,
  );

  const createMut = useCreate<T>(config.name, config.endpoint);
  const updateMut = useUpdate<T>(config.name, config.endpoint);
  const deleteMut = useDelete(config.name, config.endpoint);

  const virtualRows = infinite.data?.pages.flatMap((p) => p.data) ?? [];
  const virtualTotal = infinite.data?.pages[0]?.meta?.total ?? 0;

  // ---- Aksi massal: pilihan baris (reset saat filter / pencarian berubah)
  const [selAll, setSelAll] = useState(false);
  const [selIds, setSelIds] = useState<Set<string>>(() => new Set());
  const clearSel = () => {
    setSelAll(false);
    setSelIds(new Set());
  };
  const selKey = `${extraKey}|${debouncedSearch}`;
  useEffect(() => {
    clearSel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey]);
  // selAll → selIds = pengecualian; selain itu selIds = yang dipilih.
  const isSelected = (row: T) => (selAll ? !selIds.has(row.id) : selIds.has(row.id));
  const selCount = selAll ? Math.max(0, virtualTotal - selIds.size) : selIds.size;
  const selection =
    bulkBar && isVirtual
      ? {
          isSelected,
          toggle: (row: T) =>
            setSelIds((prev) => {
              const next = new Set(prev);
              if (next.has(row.id)) next.delete(row.id);
              else next.add(row.id);
              return next;
            }),
          headerState: (selAll && selIds.size === 0
            ? 'all'
            : selCount > 0
              ? 'some'
              : 'none') as 'all' | 'some' | 'none',
          toggleAll: () => {
            if (selAll && selIds.size === 0) clearSel();
            else {
              setSelAll(true);
              setSelIds(new Set());
            }
          },
        }
      : undefined;
  const bulkQuery: Record<string, string> = {
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(config.defaultSort?.field ? { sortBy: config.defaultSort.field } : {}),
    ...cleanExtra,
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between mb-6 gap-2">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">{config.label}</h1>
          {config.labelPlural && (
            <p className="text-neutral-500 mt-1">Kelola {config.labelPlural}</p>
          )}
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className="flex items-center gap-2 bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg font-medium text-sm"
        >
          <Plus className="w-4 h-4" />
          Tambah {config.label}
        </button>
      </div>

      {filterBanner && <div className="mb-4">{filterBanner}</div>}

      {config.searchable !== false && (
        <div className="mb-4 flex items-center gap-2 max-w-md">
          <div className="flex-1 flex items-center gap-2 bg-white border border-neutral-300 rounded-lg px-3 focus-within:ring-2 focus-within:ring-brand-500">
            <Search className="w-4 h-4 text-neutral-400" />
            <input
              type="text"
              placeholder="Cari..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="flex-1 py-2 outline-none text-sm"
            />
          </div>
        </div>
      )}

      {selection && selCount > 0 && bulkBar
        ? bulkBar({
            count: selCount,
            selection: selAll ? { mode: 'all', exclude: [...selIds] } : { mode: 'ids', ids: [...selIds] },
            query: bulkQuery,
            clear: clearSel,
          })
        : null}

      {isVirtual ? (
        <VirtualDataTable<T>
          selection={selection}
          rows={virtualRows}
          columns={config.columns}
          loading={infinite.isLoading}
          hasNextPage={infinite.hasNextPage}
          isFetchingNextPage={infinite.isFetchingNextPage}
          fetchNextPage={infinite.fetchNextPage}
          total={virtualTotal}
          height={config.virtualHeight ?? '70vh'}
          onEdit={(row) => setEditing(row)}
          onDelete={(row) => setDeleting(row)}
        />
      ) : config.gridCard ? (
        <CardGrid<T>
          rows={list.data?.data ?? []}
          loading={list.isLoading}
          render={(row) => config.gridCard!(row, { onEdit: () => setEditing(row), onDelete: () => setDeleting(row) })}
          page={list.data?.meta.page ?? 1}
          totalPages={list.data?.meta.totalPages ?? 1}
          total={list.data?.meta.total ?? 0}
          emptyText={`Belum ada ${config.labelPlural ?? config.label}.`}
          onPageChange={setPage}
        />
      ) : (
        <DataTable<T>
          data={list.data?.data ?? []}
          columns={config.columns}
          loading={list.isLoading}
          onEdit={(row) => setEditing(row)}
          onDelete={(row) => setDeleting(row)}
          page={list.data?.meta.page ?? 1}
          totalPages={list.data?.meta.totalPages ?? 1}
          total={list.data?.meta.total ?? 0}
          limit={list.data?.meta.limit ?? 20}
          onPageChange={setPage}
        />
      )}

      <FormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`Tambah ${config.label}`}
        schema={config.createSchema}
        fields={config.fields}
        // Merge (field defaults) + (extraParams from URL — mis. ?cabangId=X auto-fill
        // dropdown cabang di form). ExtraParams menang atas field.defaultValue supaya
        // context filter list otomatis carry-over ke create form.
        defaultValues={{
          ...Object.fromEntries(
            config.fields
              .filter((f) => f.defaultValue !== undefined)
              .map((f) => [f.name, f.defaultValue]),
          ),
          ...Object.fromEntries(
            Object.entries(extraParams ?? {}).filter(([, v]) => v !== undefined && v !== ''),
          ),
        }}
        loading={createMut.isPending}
        onSubmit={async (values) => {
          await createMut.mutateAsync(values as Partial<T>);
          setCreateOpen(false);
        }}
      />

      <FormModal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={`Edit ${config.label}`}
        schema={config.updateSchema}
        fields={config.fields}
        defaultValues={editing ?? undefined}
        isEdit
        loading={updateMut.isPending}
        onSubmit={async (values) => {
          if (!editing) return;
          await updateMut.mutateAsync({ id: editing.id, input: values as Partial<T> });
          setEditing(null);
        }}
      />

      <ConfirmDelete
        open={!!deleting}
        onClose={() => setDeleting(null)}
        loading={deleteMut.isPending}
        itemName={deleting ? String(deleting[config.displayField ?? 'nama'] ?? deleting.id) : undefined}
        onConfirm={async () => {
          if (!deleting) return;
          await deleteMut.mutateAsync(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
}

/** Grid kartu + paginasi (config.gridCard). */
function CardGrid<T extends { id: string }>({
  rows,
  loading,
  render,
  page,
  totalPages,
  total,
  emptyText,
  onPageChange,
}: {
  rows: T[];
  loading: boolean;
  render: (row: T) => React.ReactNode;
  page: number;
  totalPages: number;
  total: number;
  emptyText: string;
  onPageChange: (p: number) => void;
}) {
  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="w-6 h-6 animate-spin text-neutral-400" />
      </div>
    );
  }
  if (!rows.length) {
    return <div className="bg-white border border-neutral-200 rounded-xl text-center py-16 text-sm text-neutral-400 italic">{emptyText}</div>;
  }
  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {rows.map((r) => (
          <div key={r.id} className="min-w-0">
            {render(r)}
          </div>
        ))}
      </div>
      {totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between mt-4 text-xs text-neutral-500 gap-2">
          <div>
            Halaman {page} dari {totalPages} · {total} total
          </div>
          <div className="flex gap-1">
            <button
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="px-3 py-1 border border-neutral-300 rounded disabled:opacity-50 hover:bg-neutral-50 bg-white"
            >
              ←
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="px-3 py-1 border border-neutral-300 rounded disabled:opacity-50 hover:bg-neutral-50 bg-white"
            >
              →
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
