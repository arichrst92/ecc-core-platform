/**
 * React Query hooks untuk CRUD operations terhadap resource API.
 * Dipakai oleh CrudPage factory.
 */
import {
  useQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
} from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { apiClient } from './api-client';

/**
 * 2026-12: beberapa resource (homecell, zona) menyimpan perubahan admin tanpa
 * akses approval sebagai pengajuan → server membalas 202 + `pending.message`.
 */
type PendingReply = { pending?: { id: string; message: string } };
function pendingMessage(res: { status: number; data: unknown }): string | null {
  if (res.status !== 202) return null;
  return (res.data as PendingReply)?.pending?.message ?? 'Perubahan dikirim dan menunggu persetujuan.';
}
const toastPending = (msg: string) => toast(msg, { duration: 6000 });
import type { PaginatedResponse, SingleResponse } from './crud-types';

interface ListParams {
  page?: number;
  limit?: number;
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export function useList<T>(
  resource: string,
  endpoint: string,
  params: ListParams = {},
  enabled = true,
) {
  return useQuery({
    queryKey: [resource, 'list', params],
    enabled,
    queryFn: async () => {
      const res = await apiClient.get<PaginatedResponse<T>>(endpoint, { params });
      const data = res.data as PaginatedResponse<T> & { data: T[] };
      // Backward compat: kalau endpoint return non-paginated { success, data: [] }
      // tanpa meta, bikin meta default supaya konsumer tidak crash.
      if (!data.meta && Array.isArray(data.data)) {
        return {
          ...data,
          meta: { page: 1, limit: data.data.length, total: data.data.length, totalPages: 1 },
        };
      }
      return data;
    },
    placeholderData: (prev) => prev,
  });
}

/**
 * Infinite scroll variant — fetch progressive pages.
 * Filter/search berubah → query baru (reset semua page).
 */
export function useInfiniteList<T>(
  resource: string,
  endpoint: string,
  params: Omit<ListParams, 'page'> & { limit?: number } = {},
  enabled = true,
) {
  const limit = params.limit ?? 50;
  return useInfiniteQuery({
    queryKey: [resource, 'infinite', { ...params, limit }],
    enabled,
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const res = await apiClient.get<PaginatedResponse<T>>(endpoint, {
        params: { ...params, limit, page: pageParam },
      });
      return res.data;
    },
    getNextPageParam: (lastPage) => {
      // Defensive: kalau endpoint tidak paginated, stop di page 1
      if (!lastPage?.meta) return undefined;
      return lastPage.meta.page < lastPage.meta.totalPages ? lastPage.meta.page + 1 : undefined;
    },
    placeholderData: (prev) => prev,
  });
}

export function useDetail<T>(resource: string, endpoint: string, id: string | null) {
  return useQuery({
    queryKey: [resource, 'detail', id],
    enabled: !!id,
    queryFn: async () => {
      const res = await apiClient.get<SingleResponse<T>>(`${endpoint}/${id}`);
      return res.data.data;
    },
  });
}

export function useCreate<T>(resource: string, endpoint: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Partial<T>) => {
      const res = await apiClient.post<SingleResponse<T>>(endpoint, input);
      const pending = pendingMessage(res);
      return { data: res.data.data, pending };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: [resource] });
      qc.invalidateQueries({ queryKey: ['change-requests-mine'] });
      if (r.pending) toastPending(r.pending);
      else toast.success('Berhasil ditambahkan');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error?.message ?? 'Gagal menambah data');
    },
  });
}

export function useUpdate<T>(resource: string, endpoint: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, input }: { id: string; input: Partial<T> }) => {
      const res = await apiClient.patch<SingleResponse<T>>(`${endpoint}/${id}`, input);
      const pending = pendingMessage(res);
      return { data: res.data.data, pending };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: [resource] });
      qc.invalidateQueries({ queryKey: ['change-requests-mine'] });
      if (r.pending) toastPending(r.pending);
      else toast.success('Perubahan tersimpan');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error?.message ?? 'Gagal menyimpan');
    },
  });
}

export function useDelete(resource: string, endpoint: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await apiClient.delete(`${endpoint}/${id}`);
      return pendingMessage(res);
    },
    onSuccess: (pending) => {
      qc.invalidateQueries({ queryKey: [resource] });
      qc.invalidateQueries({ queryKey: ['change-requests-mine'] });
      if (pending) toastPending(pending);
      else toast.success('Data dihapus');
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.error?.message ?? 'Gagal menghapus');
    },
  });
}

/** Hook untuk fetch options dari relation endpoint (dipakai relation-field). */
export function useRelationOptions(endpoint: string, enabled = true) {
  return useQuery({
    queryKey: ['relation-options', endpoint],
    enabled,
    queryFn: async () => {
      const res = await apiClient.get(endpoint, { params: { limit: 100 } });
      // Support kedua bentuk: paginated atau direct array
      const data = res.data.data;
      return (Array.isArray(data) ? data : []) as Record<string, unknown>[];
    },
    staleTime: 60_000,
  });
}
