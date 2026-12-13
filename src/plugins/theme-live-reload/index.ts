import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { backend } from './backend';
import { renderer } from './renderer';

export default createPlugin<typeof backend, unknown, typeof renderer>({
  name: () => t('plugins.theme-live-reload.name'),
  description: () => t('plugins.theme-live-reload.description'),
  restartNeeded: false,
  backend,
  renderer,
});
