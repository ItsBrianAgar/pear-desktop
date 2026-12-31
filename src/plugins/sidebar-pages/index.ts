import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { backend } from './backend';
import { pageItems } from './menu';
import { renderer } from './renderer';
import style from './style.css?inline';

import type { SidebarPagesConfig } from './pages';

export default createPlugin<
  typeof backend,
  unknown,
  typeof renderer,
  SidebarPagesConfig
>({
  name: () => t('plugins.sidebar-pages.name'),
  description: () => t('plugins.sidebar-pages.description'),
  restartNeeded: false,
  config: {
    enabled: true,
    hidden: { home: false, explore: false, library: false },
  },
  stylesheets: [style],
  menu: async ({ getConfig, setConfig }) =>
    pageItems(await getConfig(), setConfig),
  backend,
  renderer,
});
