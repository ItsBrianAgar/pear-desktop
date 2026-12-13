import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { backend } from './backend';
import { menu } from './menu';
import { renderer } from './renderer';

import type { SelectorPickerConfig } from './types';

export default createPlugin<
  typeof backend,
  unknown,
  typeof renderer,
  SelectorPickerConfig
>({
  name: () => t('plugins.selector-picker.name'),
  description: () => t('plugins.selector-picker.description'),
  restartNeeded: false,
  config: {
    enabled: false,
    showStyles: false,
    pinnedStyles: [],
  },
  menu,
  backend,
  renderer,
});
