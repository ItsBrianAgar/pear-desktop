import { t } from '@/i18n';

import type { HomeLayoutConfig } from './types';
import type { MenuContext } from '@/types/contexts';
import type { MenuItemConstructorOptions } from 'electron';

export const menu = async (
  ctx: MenuContext<HomeLayoutConfig>,
): Promise<MenuItemConstructorOptions[]> => {
  const config = await ctx.getConfig();

  // Shelves hidden with the eye button; untick to bring one back
  const hiddenItems: MenuItemConstructorOptions[] = config.hidden.map(
    (key) => ({
      label: config.labels[key] ?? key,
      type: 'checkbox',
      checked: true,
      click() {
        ctx.setConfig({ hidden: config.hidden.filter((k) => k !== key) });
      },
    }),
  );

  return [
    {
      label: t('plugins.home-layout.menu.hide-moments'),
      type: 'checkbox',
      checked: config.hideMoments,
      click(item) {
        ctx.setConfig({ hideMoments: item.checked });
      },
    },
    {
      label: t('plugins.home-layout.menu.hidden-shelves'),
      enabled: hiddenItems.length > 0,
      submenu: hiddenItems.length > 0 ? hiddenItems : undefined,
    },
    {
      label: t('plugins.home-layout.menu.reset'),
      click() {
        ctx.setConfig({ order: [], hidden: [], labels: {}, hideMoments: true });
      },
    },
    { type: 'separator' },
    {
      label: t('plugins.home-layout.menu.debug-dump'),
      type: 'checkbox',
      checked: config.debugDump,
      click(item) {
        ctx.setConfig({ debugDump: item.checked });
      },
    },
  ];
};
