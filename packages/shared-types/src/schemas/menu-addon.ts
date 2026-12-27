import { z } from 'zod';

/**
 * Menu Add-on (Els App 2.5.3): tile tambahan di Akses Cepat yang dibuat admin di Portal
 * (nama + ikon + link). Ikon dipilih dari daftar baku di bawah — nama ikon Lucide yang
 * ada di Portal (lucide-react) DAN di app (lucide-react-native, `src/features/quickaccess/addonIcons.ts`).
 * Menambah ikon → tambahkan di KEDUA tempat; ikon yang tidak dikenal app tampil sebagai "link".
 */
export const MENU_ADDON_ICONS = [
  'link', 'globe', 'book-open', 'book-marked', 'calendar-days', 'church', 'heart-handshake', 'hand-heart', 'heart',
  'users', 'user-plus', 'baby', 'graduation-cap', 'music', 'mic', 'video', 'radio', 'camera', 'image',
  'megaphone', 'newspaper', 'file-text', 'clipboard-list', 'clipboard-check', 'gift', 'ticket', 'qr-code',
  'wallet', 'store', 'shopping-bag', 'map-pin', 'phone', 'mail', 'message-circle', 'info', 'circle-help',
  'star', 'sparkles', 'trophy', 'handshake', 'house', 'bus', 'utensils', 'coffee', 'briefcase', 'shield-check',
  // Media sosial (umum, tanpa logo merek): bagikan, @, #, suka, putar video, siaran, kirim, HP, obrolan, TV
  'share-2', 'at-sign', 'hash', 'thumbs-up', 'circle-play', 'podcast', 'rss', 'send', 'smartphone', 'messages-square', 'tv',
] as const;
export type MenuAddonIcon = (typeof MENU_ADDON_ICONS)[number];

export const MENU_ADDON_GRUP = ['GEREJA', 'PRIBADI'] as const;

export const menuAddonInputSchema = z.object({
  nama: z.string().trim().min(2, 'Nama menu minimal 2 karakter.').max(30, 'Nama menu maksimal 30 karakter (tampil di bawah ikon).'),
  ikon: z.enum(MENU_ADDON_ICONS),
  url: z
    .string()
    .trim()
    .max(2000)
    .regex(/^https:\/\/\S+$/i, 'Link harus diawali https:// (halaman aman).'),
  grup: z.enum(MENU_ADDON_GRUP).default('GEREJA'),
  // Kosong = semua cabang (hanya pemegang akses "semua cabang").
  cabangIds: z.array(z.string().uuid()).max(200).default([]),
  tampilDepan: z.boolean().default(false),
  isActive: z.boolean().default(true),
  urutan: z.coerce.number().int().min(0).max(999).default(0),
});
export type MenuAddonInput = z.infer<typeof menuAddonInputSchema>;
