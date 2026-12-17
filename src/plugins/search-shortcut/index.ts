import { t } from '@/i18n';
import { createPlugin } from '@/utils';

type SearchBox = HTMLElement & { opened?: boolean };

// ⌘K (Ctrl+K on Windows/Linux) opens YTM's search from anywhere, the same
// way its own "/" shortcut does, but also while typing somewhere else.
// What's already in the box is selected, so you can type straight over it.
const onKeyDown = (event: KeyboardEvent) => {
  if (
    !(event.metaKey || event.ctrlKey) ||
    event.shiftKey ||
    event.altKey ||
    event.key.toLowerCase() !== 'k'
  ) {
    return;
  }

  const box = document.querySelector<SearchBox>('ytmusic-search-box');
  const input = box?.querySelector('input');
  if (!box || !input) return;

  event.preventDefault();
  event.stopPropagation();
  box.opened = true;
  input.focus();
  input.select();
};

export default createPlugin({
  name: () => t('plugins.search-shortcut.name'),
  description: () => t('plugins.search-shortcut.description'),
  restartNeeded: false,
  config: {
    enabled: true,
  },
  renderer: {
    start() {
      window.addEventListener('keydown', onKeyDown, true);
    },
    stop() {
      window.removeEventListener('keydown', onKeyDown, true);
    },
  },
});
