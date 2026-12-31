import { Menu, type MenuItemConstructorOptions } from 'electron';

import { t } from '@/i18n';
import { createBackend } from '@/utils';

import { menuItemId, pageItems } from './menu';
import { PAGE_KEYS, type Page, type SidebarPagesConfig } from './pages';

export const backend = createBackend<unknown, SidebarPagesConfig>({
  start({ ipc, window, getConfig, setConfig }) {
    // Pear starts a default-on plugin a second time when its config is first
    // saved; registering the handler twice would throw
    ipc.removeHandler('sidebar-pages:open-menu');

    // `page` is the entry that was right-clicked, if it was one of ours
    ipc.handle('sidebar-pages:open-menu', async (page: Page | null) => {
      const template: MenuItemConstructorOptions[] = pageItems(
        await getConfig(),
        setConfig,
      );

      if (page && PAGE_KEYS.includes(page)) {
        template.unshift(
          {
            label: t('plugins.sidebar-pages.hide', {
              page: t(`plugins.sidebar-pages.pages.${page}`),
            }),
            click: () =>
              setConfig({
                hidden: { [page]: true } as SidebarPagesConfig['hidden'],
              }),
          },
          { type: 'separator' },
        );
      }

      Menu.buildFromTemplate(template).popup({ window });
    });
  },

  stop({ ipc }) {
    ipc.removeHandler('sidebar-pages:open-menu');
  },

  // Keep the Plugins menu's ticks right after a change from the sidebar
  onConfigChange({ hidden }) {
    const appMenu = Menu.getApplicationMenu();
    for (const page of PAGE_KEYS) {
      const item = appMenu?.getMenuItemById(menuItemId(page));
      if (item) item.checked = !hidden[page];
    }
  },
});
