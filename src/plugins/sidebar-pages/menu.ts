import { t } from '@/i18n';

import { PAGE_KEYS, type Page, type SidebarPagesConfig } from './pages';

import type { MenuItemConstructorOptions } from 'electron';

type SetConfig = (config: Pick<SidebarPagesConfig, 'hidden'>) => unknown;

export const menuItemId = (page: Page) => `sidebar-pages:${page}`;

// One tick per page (ticked = shown). Used by both the app's Plugins menu
// and the sidebar's right-click menu.
export const pageItems = (
  { hidden }: SidebarPagesConfig,
  setConfig: SetConfig,
): MenuItemConstructorOptions[] =>
  PAGE_KEYS.map((page) => ({
    id: menuItemId(page),
    label: t(`plugins.sidebar-pages.pages.${page}`),
    type: 'checkbox',
    checked: !hidden[page],
    // Only this page is written: the menu may be older than the config
    click: (item) =>
      setConfig({
        hidden: { [page]: !item.checked } as SidebarPagesConfig['hidden'],
      }),
  }));
