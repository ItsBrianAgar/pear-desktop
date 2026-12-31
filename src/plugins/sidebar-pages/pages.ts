import type { PluginConfig } from '@/types/plugins';

// Sidebar entries that can be hidden, by the page each one opens
export const PAGES = {
  home: 'FEmusic_home',
  explore: 'FEmusic_explore',
  library: 'FEmusic_library_landing',
} as const;

export type Page = keyof typeof PAGES;

export const PAGE_KEYS = Object.keys(PAGES) as Page[];

export type SidebarPagesConfig = PluginConfig & {
  hidden: Record<Page, boolean>;
};
