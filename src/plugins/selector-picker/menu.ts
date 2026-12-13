import * as appConfig from '@/config';
import { t } from '@/i18n';

import type { SelectorPickerConfig } from './types';
import type { MenuContext } from '@/types/contexts';
import type { MenuItemConstructorOptions } from 'electron';

export const menu = async (
  ctx: MenuContext<SelectorPickerConfig>,
): Promise<MenuItemConstructorOptions[]> => {
  const config = await ctx.getConfig();

  return [
    {
      label: t('plugins.selector-picker.menu.selector-only'),
      type: 'radio',
      checked: !config.showStyles,
      click() {
        ctx.setConfig({ showStyles: false });
      },
    },
    {
      label: t('plugins.selector-picker.menu.css-styles'),
      type: 'radio',
      checked: config.showStyles,
      click() {
        ctx.setConfig({ showStyles: true });
      },
    },
    { type: 'separator' },
    {
      // Pinned styles live in config.json under plugins → selector-picker
      label: t('plugins.selector-picker.menu.edit-pinned'),
      click() {
        appConfig.edit();
      },
    },
  ];
};
