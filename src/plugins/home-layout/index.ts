import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { backend } from './backend';
import { menu } from './menu';
import { renderer } from './renderer';

import type { HomeLayoutConfig } from './types';

export default createPlugin<
  typeof backend,
  unknown,
  typeof renderer,
  HomeLayoutConfig
>({
  name: () => t('plugins.home-layout.name'),
  description: () => t('plugins.home-layout.description'),
  restartNeeded: false,
  config: {
    enabled: false,
    hideMoments: true,
    order: [],
    hidden: [],
    labels: {},
    built: false,
    youtubeSections: [],
    custom: [],
    debugDump: false,
  },
  menu,
  backend,
  renderer,
});
