import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import style from './style.css?inline';

// "Episodes for Later" is the saved-episodes playlist (ID "SE").
// Anything that links to its page carries browseId "VLSE".
const TARGET_BROWSE_ID = 'VLSE';
const HIDDEN_ATTR = 'data-pear-hidden-episodes-for-later';

// Sidebar entries, library grid tiles and library list rows
const CANDIDATES = [
  'ytmusic-guide-entry-renderer',
  'ytmusic-two-row-item-renderer',
  'ytmusic-responsive-list-item-renderer',
].join(',');

// Keys that hold per-item actions (e.g. "Save to Episodes for Later") rather
// than where the item itself leads, so they're never searched.
const SKIPPED_KEYS = new Set(['menu', 'serviceEndpoint', 'trackingParams']);

const linksToTarget = (value: unknown, depth = 0): boolean => {
  if (depth > 8 || !value || typeof value !== 'object') return false;

  if (Array.isArray(value)) {
    return value.some((item) => linksToTarget(item, depth + 1));
  }

  for (const [key, child] of Object.entries(value)) {
    if (SKIPPED_KEYS.has(key)) continue;
    if (key === 'browseId' && child === TARGET_BROWSE_ID) return true;
    if (linksToTarget(child, depth + 1)) return true;
  }

  return false;
};

type RendererElement = HTMLElement & { data?: unknown };

// Results per data object; YTM recycles elements and swaps their data
let results = new WeakMap<object, boolean>();
let observer: MutationObserver | null = null;
let styleSheet: CSSStyleSheet | null = null;
let scheduled = false;

const scan = () => {
  scheduled = false;

  for (const element of document.querySelectorAll<RendererElement>(
    CANDIDATES,
  )) {
    const data = element.data;
    if (!data || typeof data !== 'object') continue;

    let hide = results.get(data);
    if (hide === undefined) {
      hide = linksToTarget(data);
      results.set(data, hide);
    }

    element.toggleAttribute(HIDDEN_ATTR, hide);
  }
};

export default createPlugin({
  name: () => t('plugins.hide-episodes-for-later.name'),
  description: () => t('plugins.hide-episodes-for-later.description'),
  restartNeeded: false,
  renderer: {
    async start() {
      styleSheet = new CSSStyleSheet();
      await styleSheet.replace(style);
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        styleSheet,
      ];

      observer = new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(scan);
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });

      scan();
    },

    stop() {
      observer?.disconnect();
      observer = null;
      results = new WeakMap();

      if (styleSheet) {
        const sheet = styleSheet;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (s) => s !== sheet,
        );
        styleSheet = null;
      }

      for (const element of document.querySelectorAll(`[${HIDDEN_ATTR}]`)) {
        element.removeAttribute(HIDDEN_ATTR);
      }
    },
  },
});
