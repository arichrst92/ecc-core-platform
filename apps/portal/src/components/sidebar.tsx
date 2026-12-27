'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  Church,
  Users,
  Shield,
  Calendar,
  Layers,
  Heart,
  Key,
  UserCog,
  Activity,
  HandHeart,
  HeartHandshake,
  HeartPulse,
  Ticket,
  Newspaper,
  Music,
  MonitorPlay,
  BellRing,
  BookOpen,
  Home as HomeIcon,
  UsersRound,
  MapPin,
  Megaphone,
  Handshake,
  Store,
  ShieldCheck,
  Baby,
  FileText,
  Smartphone,
  Wrench,
  Gauge,
  BookOpenCheck,
  Power,
  KeyRound,
  Stethoscope,
  DatabaseZap,
  Gift,
  LayoutTemplate,
  Sparkles,
  MapPinned,
  ChevronDown,
  MessageCircle,
  UserPlus,
  MessageSquareText,
  BarChart3,
  Footprints,
  Contact,
  ShieldAlert,
  CloudUpload,
  ClipboardList,
  UserCheck,
  Download, Library,
  ClipboardCheck,
  LayoutGrid,
} from 'lucide-react';
import clsx from 'clsx';
import { APP_NEXT, AppVersionBadge } from '@/components/ui/app-version-badge';
import { hasMenuAccess } from '@ecc/shared-types';
import { useAuthStore } from '@/lib/auth-store';

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  /**
   * menuKey RBAC. Kalau diset, item hanya ditampilkan kalau user punya
   * canRead access di menu ini. Item tanpa menuKey selalu tampil (mis. Dashboard, Profile).
   */
  menuKey?: string;
  /** External URL (open in new tab). Kalau true, href boleh https://. */
  external?: boolean;
  /** Fitur baru di Els App versi ini → penanda (hilang sendiri setelah versi published). */
  appVersion?: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const top: NavItem[] = [
  { href: '/dashboard', label: 'Elsa (Els Agentic)', icon: Sparkles },
  { href: '/dashboard/map', label: 'Map View', icon: MapPinned, menuKey: 'map-view' },
  // User Guide — top-level (di bawah Dashboard, di luar grup). Tanpa menuKey
  // supaya selalu visible untuk semua user yang sudah login portal — semua
  // butuh akses panduan.
  { href: '/dashboard/user-guide', label: 'User Guide', icon: BookOpenCheck },
];

const groups: NavGroup[] = [
  {
    label: 'Sinode',
    items: [
      { href: '/dashboard/sinode', label: 'Gereja', icon: Building2, menuKey: 'sinode' },
      { href: '/dashboard/cabang', label: 'Cabang Gereja', icon: Church, menuKey: 'cabang' },
    ],
  },
  {
    label: 'Service',
    items: [
      { href: '/dashboard/ibadah', label: 'Ibadah', icon: Calendar, menuKey: 'ibadah' },
      { href: '/dashboard/kategori-ibadah', label: 'Kategori Ibadah', icon: Layers, menuKey: 'kategori-ibadah' },
      { href: '/dashboard/pelayanan', label: 'Pelayanan', icon: HandHeart, menuKey: 'pelayanan' },
      { href: '/dashboard/pelayanan/join-requests', label: 'Permintaan Volunteer', icon: UserPlus, menuKey: 'ministry-join-requests' },
      { href: '/dashboard/kehadiran', label: 'Kehadiran', icon: Ticket, menuKey: 'kehadiran' },
      { href: '/dashboard/laporan-ibadah', label: 'Laporan Ibadah', icon: BarChart3, menuKey: 'laporan-ibadah' },
    ],
  },
  {
    label: 'People',
    items: [
      { href: '/dashboard/jemaat', label: 'Jemaat', icon: Users, menuKey: 'jemaat' },
      { href: '/dashboard/role', label: 'Role Jemaat', icon: Shield, menuKey: 'role-jemaat' },
      { href: '/dashboard/tipe-relasi', label: 'Relasi Jemaat', icon: Heart, menuKey: 'tipe-relasi' },
      { href: '/dashboard/feedback', label: 'Kritik & Saran', icon: MessageSquareText, menuKey: 'feedback' },
      { href: '/dashboard/prayer-request', label: 'Prayer Request', icon: HandHeart, menuKey: 'prayer-request' },
      { href: '/dashboard/konseling', label: 'Konseling', icon: HeartHandshake, menuKey: 'konseling' },
      { href: '/dashboard/kabar-jemaat', label: 'Kabar Jemaat', icon: HeartPulse, menuKey: 'kabar-jemaat', appVersion: APP_NEXT },
      { href: '/dashboard/bible365', label: 'Bible 365', icon: BookOpen, menuKey: 'bible365' },
      { href: '/dashboard/tamu', label: 'Tamu', icon: Contact, menuKey: 'tamu' },
    ],
  },
  {
    label: 'Community',
    items: [
      { href: '/dashboard/homecell-area', label: 'Zona', icon: MapPin, menuKey: 'homecell-area' },
      { href: '/dashboard/homecell', label: 'Homecell', icon: HomeIcon, menuKey: 'homecell' },
      { href: '/dashboard/homecell-material', label: 'Homecell Material', icon: Library, menuKey: 'homecell-material' },
      { href: '/dashboard/homecell-approval', label: 'Approval Homecell & Zona', icon: ClipboardCheck, menuKey: 'homecell-approval' },
      { href: '/dashboard/group', label: 'Group', icon: UsersRound, menuKey: 'group' },
    ],
  },
  {
    label: 'Movement',
    items: [
      { href: '/dashboard/event', label: 'Event', icon: Megaphone, menuKey: 'event' },
      { href: '/dashboard/laporan-event', label: 'Laporan Event', icon: BarChart3, menuKey: 'laporan-event' },
      { href: '/dashboard/visit', label: 'Visit', icon: Handshake, menuKey: 'visit' },
      { href: '/dashboard/spiritual-journey', label: 'Spiritual Journey', icon: Footprints, menuKey: 'spiritual-journey' },
      { href: '/dashboard/local-business', label: 'Local Market', icon: Store, menuKey: 'local-business' },
    ],
  },
  {
    label: 'Broadcast',
    items: [
      { href: '/dashboard/news', label: 'News', icon: Newspaper, menuKey: 'news' },
      { href: '/dashboard/renungan', label: 'Renungan', icon: BookOpen, menuKey: 'renungan' },
      { href: '/dashboard/worship', label: 'ECC Worship', icon: Music, menuKey: 'ecc-worship' },
      { href: '/dashboard/video-channel', label: 'Video Channel', icon: MonitorPlay, menuKey: 'video-channel' },
      { href: '/dashboard/announcement', label: 'Announcement', icon: BellRing, menuKey: 'announcement' },
      { href: '/dashboard/push-notifikasi', label: 'Push Notifikasi', icon: Smartphone, menuKey: 'push-notifikasi', appVersion: APP_NEXT },
      { href: '/dashboard/menu-addon', label: 'Menu Add-on', icon: LayoutGrid, menuKey: 'menu-addon', appVersion: '2.5.3' },
      { href: '/dashboard/chat', label: 'Chat', icon: MessageCircle, menuKey: 'chat', appVersion: APP_NEXT },
      { href: '/dashboard/universal-form', label: 'Universal Form', icon: ClipboardList, menuKey: 'universal-form' },
    ],
  },
  {
    label: 'Compliance',
    items: [
      { href: '/dashboard/compliance/sop', label: 'SOP Compliance', icon: ShieldAlert, menuKey: 'compliance-sop' },
      { href: '/dashboard/compliance/pemrosesan', label: 'Catatan Pemrosesan & Risiko', icon: ClipboardList, menuKey: 'compliance-ropa' },
      { href: '/dashboard/compliance/backup-email', label: 'Kirim Backup Bulanan', icon: CloudUpload, menuKey: 'compliance-backup' },
    ],
  },
  {
    label: 'App Settings',
    items: [
      { href: '/dashboard/legal', label: 'Legal Docs', icon: FileText, menuKey: 'legal' },
      { href: '/dashboard/app-version', label: 'App Versions', icon: Smartphone, menuKey: 'app-version' },
      { href: '/dashboard/maintenance-mode', label: 'Maintenance Mode', icon: Power, menuKey: 'maintenance-mode' },
      { href: '/dashboard/onboarding-config', label: 'Onboarding Config', icon: UserCheck, menuKey: 'onboarding-config' },
    ],
  },
  {
    label: 'Website',
    items: [
      { href: '/dashboard/website/content', label: 'Konten Website', icon: LayoutTemplate, menuKey: 'website-content' },
    ],
  },
  {
    label: 'CKids',
    items: [
      { href: '/dashboard/hadiah', label: 'Katalog Hadiah', icon: Gift, menuKey: 'hadiah' },
      // Gift Stall di subdomain terpisah — external link, tidak menuKey (guard tidak berlaku)
      { href: 'https://ckids.eccchurch.global', label: 'Gift Stall (CKids)', icon: Store, menuKey: 'gift-stall' },
      { href: '/dashboard/data-anak', label: 'Data Anak', icon: Baby, menuKey: 'data-anak' },
      { href: '/dashboard/ckids-access', label: 'Akses CKids', icon: ShieldCheck, menuKey: 'ckids-access' },
    ],
  },
  {
    label: 'Developer Tools',
    items: [
      { href: '/dashboard/role-access', label: 'Role Access', icon: Shield, menuKey: 'role-access' },
      { href: '/dashboard/api-key', label: 'API Keys', icon: Key, menuKey: 'api-key' },
      { href: '/dashboard/audit-log', label: 'Audit Log', icon: Activity, menuKey: 'audit-log' },
      { href: '/dashboard/maintenance', label: 'Maintenance', icon: Wrench, menuKey: 'maintenance' },
      { href: '/dashboard/server-health', label: 'Server Health', icon: Gauge, menuKey: 'server-health' },
      { href: '/dashboard/analitik', label: 'Analitik App', icon: BarChart3, menuKey: 'analitik' },
      { href: '/dashboard/credential', label: 'Credential', icon: KeyRound, menuKey: 'credential' },
      { href: '/dashboard/diagnostics', label: 'Diagnostics', icon: Stethoscope, menuKey: 'diagnostics' },
      { href: '/dashboard/shiftsoft-sync', label: 'Shiftsoft Sync', icon: DatabaseZap, menuKey: 'shiftsoft-sync' },
      { href: '/dashboard/wa-config', label: 'Message Provider', icon: MessageCircle, menuKey: 'wa-config' },
      { href: '/dashboard/tech-docs', label: 'Technical Documentation', icon: BookOpen, menuKey: 'tech-docs' },
      { href: '/dashboard/dev-download', label: 'Download', icon: Download, menuKey: 'dev-download' },
      { href: '/dashboard/api-access', label: 'API Access', icon: KeyRound, menuKey: 'api-access' },
      { href: '/dashboard/it-minister-team', label: 'Team IT Minister', icon: UsersRound, menuKey: 'it-minister-team' },
      // Ticketing Tools (dulu Planning Backlog) — di-mount sebagai path /planning di portal.eccchurch.global
      // via nginx reverse proxy ke apps/planning (port 3300). Same-origin → localStorage
      // auto-shared, tidak perlu SSO handoff.
      { href: '/planning', label: 'Ticketing Tools', icon: Ticket, menuKey: 'planning-backlog', external: true },
      // Operations Tickets — DISEMBUNYIKAN sampai apps/operations dibangun (2026-10-11).
      // { href: '/operations', label: 'Operations Tickets', icon: Ticket, menuKey: 'ops-tickets', external: true },
    ],
  },
];

const bottom: NavItem[] = [
  { href: '/dashboard/profile', label: 'Profil & Keamanan', icon: UserCog },
];

const COLLAPSE_STORAGE_KEY = 'ecc-portal-sidebar-collapsed-groups';

function isItemActive(pathname: string | null, href: string) {
  if (!pathname) return false;
  if (pathname === href) return true;
  if (href === '/dashboard') return false;
  // Match nested routes (e.g. /dashboard/homecell/123) but avoid prefix
  // collisions like /dashboard/homecell-area matching /dashboard/homecell.
  return pathname.startsWith(href + '/');
}

export function Sidebar() {
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);

  // RBAC filter: item dengan menuKey hanya tampil kalau user punya canRead.
  // Item tanpa menuKey selalu tampil. Selama menuAccess belum tersedia
  // (mis. cache lama), tampilkan semua supaya tidak kosong total.
  function isItemVisible(item: NavItem): boolean {
    if (!item.menuKey) return true;
    if (!user?.menuAccess) return true;
    return hasMenuAccess(user.menuAccess, item.menuKey, 'read');
  }

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [hydrated, setHydrated] = useState(false);

  // Load persisted collapse state on mount.
  useEffect(() => {
    try {
      const raw =
        typeof window !== 'undefined'
          ? window.localStorage.getItem(COLLAPSE_STORAGE_KEY)
          : null;
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, boolean>;
        setCollapsed(parsed ?? {});
      }
    } catch {
      // Ignore malformed storage values.
    }
    setHydrated(true);
  }, []);

  // Persist whenever the collapse state changes (after hydration).
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(collapsed));
    } catch {
      // Storage might be unavailable (e.g. private mode); ignore.
    }
  }, [collapsed, hydrated]);

  function toggleGroup(label: string) {
    setCollapsed((prev) => ({ ...prev, [label]: !prev[label] }));
  }

  return (
    <aside className="w-64 bg-white border-r border-neutral-200 flex flex-col">
      <div className="p-6 flex items-center gap-3">
        <Image src="/logo-ecc-church.webp" alt="ECC Church" width={27} height={36} style={{ width: 'auto', height: 36 }} />
        <div>
          <div className="font-bold text-neutral-900">ECC Portal</div>
          <div className="text-[10px] text-neutral-500 uppercase tracking-wider">Master Data</div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-2 space-y-4 overflow-y-auto">
        {/* Top items (Dashboard) */}
        <div className="space-y-1">
          {top.filter(isItemVisible).map((item) => (
            <NavLink key={item.href} item={item} active={isItemActive(pathname, item.href)} />
          ))}
        </div>

        {/* Grouped items — kalau grup tidak punya item yang visible setelah
            RBAC filter, jangan render header-nya sama sekali. */}
        {groups.map((group) => {
          const visibleItems = group.items.filter(isItemVisible);
          if (visibleItems.length === 0) return null;
          const isCollapsed = Boolean(collapsed[group.label]);

          return (
            <div key={group.label}>
              <button
                type="button"
                onClick={() => toggleGroup(group.label)}
                aria-expanded={!isCollapsed}
                className="w-full flex items-center justify-between px-3 mb-1.5 text-[10px] uppercase tracking-wider text-neutral-400 font-semibold hover:text-neutral-600 transition"
              >
                <span>{group.label}</span>
                <ChevronDown
                  className={clsx(
                    'w-3 h-3 transition-transform',
                    isCollapsed && '-rotate-90',
                  )}
                />
              </button>
              <div
                className={clsx(
                  'space-y-0.5 overflow-hidden transition-all',
                  isCollapsed ? 'max-h-0' : 'max-h-[1000px]',
                )}
              >
                {visibleItems.map((item) => (
                  <NavLink
                    key={item.href}
                    item={item}
                    active={isItemActive(pathname, item.href)}
                  />
                ))}
              </div>
            </div>
          );
        })}

        {/* Bottom items (Profile) */}
        <div className="pt-2 mt-2 border-t border-neutral-100 space-y-1">
          {bottom.map((item) => (
            <NavLink key={item.href} item={item} active={isItemActive(pathname, item.href)} />
          ))}
        </div>
      </nav>

      <div className="p-4 border-t border-neutral-100">
        <div className="flex items-center gap-2 opacity-60">
          <span className="text-[10px] text-neutral-500">Powered by</span>
          <Image
            src="/logo-idea.webp"
            alt="IDEA"
            width={36}
            height={14}
            style={{ width: 'auto', height: '14px' }}
          />
        </div>
      </div>
    </aside>
  );
}

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  const { href, label, icon: Icon, external } = item;
  const isExternal = external || href.startsWith('http');
  const className = clsx(
    'flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition',
    active
      ? 'bg-brand-500 text-white shadow-sm'
      : 'text-neutral-600 hover:bg-neutral-100',
  );

  if (isExternal) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        <Icon className="w-4 h-4" />
        {label}
      </a>
    );
  }

  return (
    <Link href={href} className={className}>
      <Icon className="w-4 h-4" />
      <span className="flex-1 truncate">{label}</span>
      {item.appVersion ? <AppVersionBadge version={item.appVersion} compact /> : null}
    </Link>
  );
}
