'use client';

import { useEffect, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Pencil, Trash2, Loader2 } from 'lucide-react';
import clsx from 'clsx';
import type { ColumnConfig } from '@/lib/crud-types';

interface Props<T extends { id: string }> {
  rows: T[];
  columns: ColumnConfig<T>[];
  loading?: boolean;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage?: () => void;
  total?: number;
  onEdit?: (row: T) => void;
  onDelete?: (row: T) => void;
  /** Row height estimate (px). Default 52. */
  rowHeight?: number;
  /** Container height (px atau CSS string). Default '70vh'. */
  height?: string | number;
  /** Centang baris (aksi massal). Kotak centang tampil di kolom pertama. */
  selection?: RowSelection<T>;
}

export interface RowSelection<T> {
  isSelected: (row: T) => boolean;
  toggle: (row: T) => void;
  /** Status kotak centang di header. */
  headerState: 'all' | 'some' | 'none';
  toggleAll: () => void;
}

function SelectBox({
  checked,
  indeterminate,
  onChange,
  title,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  title: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      title={title}
      aria-label={title}
      className="w-4 h-4 mr-3 shrink-0 accent-brand-600 cursor-pointer"
    />
  );
}

/**
 * Virtualized table — render hanya row yang visible di viewport.
 * Cocok untuk dataset besar (1000+ baris) supaya DOM tidak meledak.
 *
 * Strategi:
 *   - @tanstack/react-virtual untuk windowing
 *   - Append "loader row" virtual di akhir saat ada nextPage; saat row ini
 *     tervisible (user scroll ke bawah), trigger fetchNextPage()
 *   - Sticky header dengan grid layout supaya kolom alignment konsisten
 */
export function VirtualDataTable<T extends { id: string } & Record<string, unknown>>({
  rows,
  columns,
  loading,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  total,
  onEdit,
  onDelete,
  rowHeight = 52,
  height = '70vh',
  selection,
}: Props<T>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const hasActions = !!(onEdit || onDelete);

  // +1 untuk loader row kalau masih ada page berikutnya
  const itemCount = hasNextPage ? rows.length + 1 : rows.length;

  const rowVirtualizer = useVirtualizer({
    count: itemCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 8,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();

  // Auto-fetch next page saat loader row tervisible
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || !fetchNextPage) return;
    const last = virtualItems[virtualItems.length - 1];
    if (last && last.index >= rows.length - 1) {
      fetchNextPage();
    }
  }, [virtualItems, hasNextPage, isFetchingNextPage, fetchNextPage, rows.length]);

  // Grid template columns berdasarkan config — pakai width hint atau auto
  const gridTemplate = [
    ...columns.map((c) => c.width ?? 'minmax(140px, 1fr)'),
    ...(hasActions ? ['100px'] : []),
  ].join(' ');

  // Min width total supaya tabel tidak squash di mobile — pakai sum fallback.
  // Angka ini approx; grid akan kerja selama > viewport width.
  const minTableWidth = `${columns.length * 160 + (hasActions ? 100 : 0)}px`;

  return (
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
      {/* Single scroll container (horizontal + vertical). Supaya sticky left-0
          pada cell kolom pertama bisa anchor ke scroll yg sama dgn horizontal
          scroll. Header di dalam dgn sticky top-0. */}
      <div
        ref={parentRef}
        className="overflow-auto"
        style={{ height: typeof height === 'number' ? `${height}px` : height }}
      >
        <div style={{ minWidth: minTableWidth }}>
          {/* Header — sticky top supaya tetap terlihat saat scroll vertical.
              Kolom pertama sticky left supaya tetap terlihat saat scroll horizontal. */}
          <div
            className="grid bg-neutral-50 border-b border-neutral-200 text-neutral-600 uppercase text-xs font-medium sticky top-0 z-30"
            style={{ gridTemplateColumns: gridTemplate }}
          >
            {columns.map((col, idx) => (
              <div
                key={String(col.key)}
                className={clsx(
                  'px-4 py-3 text-left truncate',
                  idx === 0 &&
                    'sticky left-0 z-40 bg-neutral-50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]',
                  col.className,
                )}
              >
                {idx === 0 && selection ? (
                  <span className="flex items-center">
                    <SelectBox
                      checked={selection.headerState === 'all'}
                      indeterminate={selection.headerState === 'some'}
                      onChange={selection.toggleAll}
                      title="Pilih semua sesuai filter"
                    />
                    <span className="truncate">{col.label}</span>
                  </span>
                ) : (
                  col.label
                )}
              </div>
            ))}
            {hasActions && <div className="px-4 py-3 text-right">Aksi</div>}
          </div>

          <div>
        {loading && rows.length === 0 ? (
          <div className="flex items-center justify-center py-20 text-neutral-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-20 text-neutral-400 text-sm">Belum ada data</div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualItems.map((vRow) => {
              const isLoaderRow = vRow.index >= rows.length;
              const row = rows[vRow.index];
              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  // Tinggi baris diukur (mis. kolom nama dengan badge tambahan).
                  ref={rowVirtualizer.measureElement}
                  className={clsx(
                    'absolute top-0 left-0 w-full grid border-b border-neutral-100 text-sm',
                    !isLoaderRow && 'hover:bg-neutral-50',
                    !isLoaderRow && selection?.isSelected(row as T) && 'bg-brand-50/40',
                  )}
                  style={{
                    transform: `translateY(${vRow.start}px)`,
                    minHeight: `${rowHeight}px`,
                    gridTemplateColumns: gridTemplate,
                  }}
                >
                  {isLoaderRow ? (
                    <div
                      className="col-span-full flex items-center justify-center text-neutral-400"
                    >
                      {isFetchingNextPage ? (
                        <span className="flex items-center gap-2 text-xs">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Memuat lebih banyak...
                        </span>
                      ) : (
                        <span className="text-xs">— akhir —</span>
                      )}
                    </div>
                  ) : (
                    <>
                      {columns.map((col, idx) => {
                        const value = (row as Record<string, unknown>)[col.key as string];
                        return (
                          <div
                            key={String(col.key)}
                            className={clsx(
                              'px-4 py-3 text-neutral-900 truncate flex items-center',
                              idx === 0 &&
                                'sticky left-0 z-10 bg-white shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]',
                              col.className,
                            )}
                          >
                            {idx === 0 && selection ? (
                              <SelectBox
                                checked={selection.isSelected(row as T)}
                                onChange={() => selection.toggle(row as T)}
                                title="Pilih baris ini"
                              />
                            ) : null}
                            {col.render ? col.render(value, row as T) : (value as string) ?? '-'}
                          </div>
                        );
                      })}
                      {hasActions && (
                        <div className="px-4 py-3 flex items-center justify-end gap-1">
                          {onEdit && (
                            <button
                              onClick={() => onEdit(row as T)}
                              className="p-1.5 rounded hover:bg-brand-50 text-neutral-600 hover:text-brand-600"
                              title="Edit"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          )}
                          {onDelete && (
                            <button
                              onClick={() => onDelete(row as T)}
                              className="p-1.5 rounded hover:bg-red-50 text-neutral-600 hover:text-red-600"
                              title="Hapus"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
          </div>
        </div>
      </div>

      {/* Footer status */}
      <div className="flex flex-wrap items-center justify-between px-4 py-2.5 border-t border-neutral-100 text-xs text-neutral-500 gap-2">
        <span>
          Menampilkan <strong>{rows.length}</strong>
          {total !== undefined && (
            <> dari <strong>{total}</strong></>
          )}{' '}
          baris
        </span>
        {isFetchingNextPage && (
          <span className="flex items-center gap-1 text-brand-600">
            <Loader2 className="w-3 h-3 animate-spin" />
            Loading next...
          </span>
        )}
      </div>
    </div>
  );
}
