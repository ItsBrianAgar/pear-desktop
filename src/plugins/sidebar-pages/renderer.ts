import { createRenderer } from '@/utils';

import { PAGE_KEYS, PAGES, type Page, type SidebarPagesConfig } from './pages';

import type { RendererContext } from '@/types/contexts';

const HIDDEN_ATTR = 'data-pear-hidden-page';
const EMPTY_ATTR = 'data-pear-no-pages';

const ENTRY = 'ytmusic-guide-entry-renderer';
const SECTION = 'ytmusic-guide-section-renderer';
const SIDEBAR = '#guide-wrapper, #mini-guide, ytmusic-guide-renderer';

type EntryElement = HTMLElement & {
  data?: {
    navigationEndpoint?: { browseEndpoint?: { browseId?: string } };
  };
};

const pageOf = (entry: EntryElement): Page | null => {
  const id = entry.data?.navigationEndpoint?.browseEndpoint?.browseId;
  return PAGE_KEYS.find((page) => PAGES[page] === id) ?? null;
};

export const renderer = createRenderer<
  {
    /** Null while the plugin is off */
    hidden: SidebarPagesConfig['hidden'] | null;
    observer: MutationObserver | null;
    scheduled: boolean;
    listening: boolean;
    scan(): void;
    teardown(): void;
  },
  SidebarPagesConfig
>({
  hidden: null,
  observer: null,
  scheduled: false,
  listening: false,

  scan() {
    const { hidden } = this;
    if (!hidden) return;

    for (const entry of document.querySelectorAll<EntryElement>(ENTRY)) {
      const page = pageOf(entry);
      entry.toggleAttribute(HIDDEN_ATTR, page !== null && hidden[page]);
    }

    // With every page hidden, the divider under them goes too
    for (const section of document.querySelectorAll(SECTION)) {
      const entries = [...section.querySelectorAll(ENTRY)];
      section.toggleAttribute(
        EMPTY_ATTR,
        entries.length > 0 &&
          entries.every((entry) => entry.hasAttribute(HIDDEN_ATTR)),
      );
    }
  },

  teardown() {
    this.observer?.disconnect();
    this.observer = null;
    this.hidden = null;

    for (const attr of [HIDDEN_ATTR, EMPTY_ATTR]) {
      for (const element of document.querySelectorAll(`[${attr}]`)) {
        element.removeAttribute(attr);
      }
    }
  },

  async start({ getConfig, ipc }: RendererContext<SidebarPagesConfig>) {
    const { hidden } = await getConfig();

    // Pear starts a default-on plugin a second time when its config is first
    // saved, so clear anything left from an earlier start
    this.teardown();
    this.hidden = hidden;

    // Added once and ignored while the plugin is off: removing a listener
    // added this early has no effect on YouTube Music's page
    if (!this.listening) {
      this.listening = true;
      document.addEventListener('contextmenu', (event) => {
        if (!this.hidden || !(event.target instanceof Element)) return;
        if (!event.target.closest(SIDEBAR)) return;

        event.preventDefault();
        const entry = event.target.closest<EntryElement>(ENTRY);
        ipc.invoke('sidebar-pages:open-menu', entry && pageOf(entry));
      });
    }

    this.observer = new MutationObserver(() => {
      if (this.scheduled) return;
      this.scheduled = true;
      requestAnimationFrame(() => {
        this.scheduled = false;
        this.scan();
      });
    });
    this.observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    this.scan();
  },

  stop() {
    this.teardown();
  },

  onConfigChange({ hidden }) {
    this.hidden = hidden;
    this.scan();
  },
});
