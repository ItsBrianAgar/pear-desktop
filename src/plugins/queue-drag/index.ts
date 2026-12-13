import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import style from './style.css?inline';

// A song row in the queue or the autoplay list
const ROW = 'ytmusic-player-queue :is(#contents, #automix-contents) > *';
// The copy YTM appends to <body> while that row is dragged
const COPY =
  'body > :is(ytmusic-playlist-panel-video-wrapper-renderer, ytmusic-player-queue-item)';

let styleSheet: CSSStyleSheet | null = null;
let cursorSheet: CSSStyleSheet | null = null;
let cursorRule: CSSStyleDeclaration | null = null;

// Puts the copy's left/top (its middle, after style.css's translate) on the
// cursor. Kept in a stylesheet rule rather than on the copy, so it holds
// however YTM rewrites the copy's inline style.
const follow = (event: PointerEvent) => {
  cursorRule?.setProperty('left', `${event.clientX}px`, 'important');
  cursorRule?.setProperty('top', `${event.clientY}px`, 'important');
};

// Only track the pointer while a song is being dragged
const onPointerUp = () => {
  document.removeEventListener('pointermove', follow, true);
  document.removeEventListener('pointerup', onPointerUp, true);
  document.removeEventListener('pointercancel', onPointerUp, true);
};

const onPointerDown = (event: PointerEvent) => {
  if (!(event.target as Element | null)?.closest?.(ROW)) return;

  follow(event);
  document.addEventListener('pointermove', follow, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);
};

const adopt = (...sheets: CSSStyleSheet[]) => {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, ...sheets];
};

export default createPlugin({
  name: () => t('plugins.queue-drag.name'),
  description: () => t('plugins.queue-drag.description'),
  restartNeeded: false,
  config: {
    enabled: true,
  },
  renderer: {
    async start() {
      styleSheet = new CSSStyleSheet();
      await styleSheet.replace(style);

      cursorSheet = new CSSStyleSheet();
      cursorSheet.replaceSync(`${COPY} {}`);
      cursorRule = (cursorSheet.cssRules[0] as CSSStyleRule).style;

      adopt(styleSheet, cursorSheet);
      document.addEventListener('pointerdown', onPointerDown, true);
    },

    stop() {
      document.removeEventListener('pointerdown', onPointerDown, true);
      onPointerUp();

      const ours = [styleSheet, cursorSheet];
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => !ours.includes(s),
      );
      styleSheet = null;
      cursorSheet = null;
      cursorRule = null;
    },
  },
});
