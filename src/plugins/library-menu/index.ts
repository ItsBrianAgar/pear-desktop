import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import {
  artistIdOf,
  artistOf,
  cardFor,
  idOf,
  rowFor,
  type Action,
  type Artist,
  type Endpoint,
  type EntryData,
  type Menu,
  type MenuItem,
} from './artists';

import type { MusicPlayerAppElement } from '@/types/music-player-app-element';

// Add to and remove from the library by right-clicking. YTM's own right-click
// menu already does this for albums, playlists and podcasts; this fills in what
// it leaves out:
//  - the big top result on a search page had no right-click menu at all
//  - artists and profiles only had "Subscribe". Theirs is kept in the app: see
//    artists.ts
//  - a card removed on a Library page stayed there until the page was reloaded

const ROW = 'ytmusic-responsive-list-item-renderer';
const CARD = 'ytmusic-two-row-item-renderer';
const TOP_RESULT = 'ytmusic-card-shelf-renderer';
const ENTRY = `${ROW}, ${CARD}, ${TOP_RESULT}`;
const GRID = 'ytmusic-grid-renderer';
const SHELF = 'ytmusic-shelf-renderer';
const POPUP = 'ytmusic-menu-popup-renderer';
const OUR_ITEM = 'ytmusic-menu-service-item-renderer';
const PAGE = 'ytmusic-browse-response';
// The library and its Playlists, Albums, Artists... filters
const LIBRARY_PAGE = /^FEmusic_(library|liked)_/;
const WHOLE_LIBRARY = 'FEmusic_library_landing';
const ARTISTS_PAGE = /artists$/;
const PROFILES_PAGE = /profile|user_channel/;
// How many frames a menu gets to open
const OPEN_FRAMES = 30;
// Also used by Custom Order, to leave these cards out of a drag
const REMOVED_ATTR = 'data-pear-removed';

type LibraryMenuConfig = {
  enabled: boolean;
  // Artists shown in the Library without being subscribed to
  added: Artist[];
  // Ids of artists left out of it
  hidden: string[];
};
type EntryElement = HTMLElement & { data?: EntryData };
type PageElement = HTMLElement & { browseId?: string };
type ListItem = {
  musicTwoRowItemRenderer?: EntryData;
  musicResponsiveListItemRenderer?: EntryData;
};
type ListElement = HTMLElement & {
  data?: { items?: ListItem[]; contents?: ListItem[] };
};
type PopupElement = HTMLElement & { data?: Menu };
type MenuItemElement = HTMLElement & {
  data?: MenuItem['menuServiceItemRenderer'];
};
// What's sent along when YTM starts a request
type RequestSent = { endpoint?: Endpoint; ajaxPromise?: Promise<unknown> };

let added: Artist[] = [];
let hidden: string[] = [];
let saveArtists: (() => void) | null = null;
// Listeners added at startup can't be removed: add them once, and check this
let running = false;
let listening = false;
let observer: MutationObserver | null = null;
let scheduled = false;
// The entry last right-clicked, as it was then
let opened: EntryData | null = null;
// Where our own popup is placed: menus open from an element, not a point
let anchor: HTMLElement | null = null;
let menuCount = 0;
// Albums and playlists removed since startup: YTM keeps showing them
const removed = new Set<string>();

// --- The menu ---------------------------------------------------------------

const itemFor = (action: Action): MenuItem => ({
  menuServiceItemRenderer: {
    text: { runs: [{ text: t(`plugins.library-menu.${action}`) }] },
    icon: { iconType: action === 'add' ? 'BOOKMARK_BORDER' : 'BOOKMARK' },
    // Without an endpoint YTM only closes the menu; onMenuItem does the rest
    pearLibrary: action,
  },
});

const findSubscribed = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) =>
    key === 'subscribeButtonRenderer'
      ? !!(child as { subscribed?: boolean }).subscribed
      : findSubscribed(child),
  );
};

// Subscribed artists are in the library already. Only their page tells.
const isSubscribed = async (browseId: string) => {
  const response = await document
    .querySelector<MusicPlayerAppElement>('ytmusic-app')
    ?.networkManager.fetch<{ header?: unknown }, { browseId: string }>(
      '/browse?prettyPrint=false',
      { browseId },
    );
  return findSubscribed(response?.header);
};

const pageIdOf = (el: Element) => el.closest<PageElement>(PAGE)?.browseId ?? '';

// What the menu should offer, when that's known without asking YTM
const actionFor = (id: string, entry: Element): Action | null => {
  if (LIBRARY_PAGE.test(pageIdOf(entry))) return 'remove';
  if (hidden.includes(id)) return 'add';
  if (added.some((artist) => artist.id === id)) return 'remove';
  return null;
};

const openMenu = (from: HTMLElement, menu: Menu, x: number, y: number) => {
  anchor?.remove();
  anchor = document.createElement('div');
  Object.assign(anchor.style, {
    position: 'fixed',
    left: `${x}px`,
    top: `${y}px`,
  });
  document.body.append(anchor);
  from.dispatchEvent(
    new CustomEvent('yt-action', {
      bubbles: true,
      composed: true,
      detail: {
        actionName: 'yt-open-popup-action',
        args: [
          {
            openPopupAction: {
              popupType: 'DROPDOWN',
              popup: { menuPopupRenderer: menu },
            },
          },
          anchor,
        ],
        // YTM collects its handlers' results here
        returnValue: [],
      },
    }),
  );
};

const onContextMenu = (event: MouseEvent) => {
  // Shift is YTM's way to get the browser's menu
  if (!running || event.shiftKey) return;
  const entry = (event.target as Element | null)?.closest?.<EntryElement>(
    ENTRY,
  );
  const data = entry?.data;
  if (!entry || !data) return;
  const menu = data.menu?.menuRenderer ?? {};
  const items = menu.items ?? [];
  opened = data;

  // YTM's own menu does the job for everything else
  const id = artistIdOf(data);
  if (!id && (!entry.matches(TOP_RESULT) || items.length === 0)) return;

  event.preventDefault();
  event.stopPropagation();
  menuCount += 1;
  const known = id && actionFor(id, entry);
  const shown: Menu = {
    ...menu,
    items: known ? [...items, itemFor(known)] : items,
    pearMenu: menuCount,
  };
  openMenu(entry, shown, event.clientX, event.clientY);
  if (!id || known) return;

  // Adds to the menu, which may still be opening, or may have been closed
  const show = (item: MenuItem, tries: number) => {
    if (opened !== data || tries === 0) return;
    const popup = [...document.querySelectorAll<PopupElement>(POPUP)].find(
      (el) => el.data?.pearMenu === shown.pearMenu,
    );
    if (!popup) {
      requestAnimationFrame(() => show(item, tries - 1));
      return;
    }
    popup.data = { ...shown, items: [...items, item] };
    // It keeps the height it opened with otherwise
    requestAnimationFrame(() =>
      popup
        .closest<HTMLElement & { refit?: () => void }>('tp-yt-iron-dropdown')
        ?.refit?.(),
    );
  };
  isSubscribed(id)
    .catch(() => false)
    .then((subscribed) =>
      show(itemFor(subscribed ? 'remove' : 'add'), OPEN_FRAMES),
    );
};

const onMenuItem = (event: Event) => {
  if (!running || !opened) return;
  if (event instanceof KeyboardEvent && event.key !== 'Enter') return;
  const action = (event.target as Element | null)?.closest?.<MenuItemElement>(
    OUR_ITEM,
  )?.data?.pearLibrary;
  const artist = action && artistOf(opened);
  if (!artist) return;

  opened = null;
  added = added.filter(({ id }) => id !== artist.id);
  hidden = hidden.filter((id) => id !== artist.id);
  if (action === 'add') added = [artist, ...added];
  else hidden = [...hidden, artist.id];
  saveArtists?.();
  schedule();
};

// --- Library pages ----------------------------------------------------------

const dataOf = (item: ListItem) =>
  item.musicTwoRowItemRenderer ?? item.musicResponsiveListItemRenderer;

// The added artists that belong on a page
const addedFor = (pageId: string) => {
  if (pageId === WHOLE_LIBRARY) return added;
  if (ARTISTS_PAGE.test(pageId)) return added.filter((a) => !a.profile);
  if (PROFILES_PAGE.test(pageId)) return added.filter((a) => a.profile);
  return [];
};

// Puts added artists in the page's own list, so that they're real cards. A new
// list from YTM (another sort or filter) comes without them again.
const fill = (list: ListElement, key: 'items' | 'contents') => {
  const { data } = list;
  const all = data?.[key];
  if (!all) return;

  const pageId = pageIdOf(list);
  const own = all.filter((item) => !dataOf(item)?.pearAdded);
  const present = new Set(own.map((item) => artistIdOf(dataOf(item))));
  const wanted = LIBRARY_PAGE.test(pageId)
    ? addedFor(pageId).filter(({ id }) => !present.has(id))
    : [];
  const current = all.filter((item) => dataOf(item)?.pearAdded);
  if (
    wanted.length === current.length &&
    wanted.every(({ id }, i) => artistIdOf(dataOf(current[i])) === id)
  ) {
    return;
  }

  // "New playlist" stays first
  const first = own.findIndex((item) => idOf(dataOf(item)));
  const start = first === -1 ? own.length : first;
  const ours = wanted.map(
    (artist): ListItem => (key === 'items' ? cardFor(artist) : rowFor(artist)),
  );
  list.data = {
    ...data,
    [key]: [...own.slice(0, start), ...ours, ...own.slice(start)],
  };
};

const scan = () => {
  scheduled = false;
  document.querySelectorAll<ListElement>(GRID).forEach((el) => {
    fill(el, 'items');
  });
  document.querySelectorAll<ListElement>(SHELF).forEach((el) => {
    fill(el, 'contents');
  });

  for (const entry of document.querySelectorAll<EntryElement>(
    `${PAGE} :is(${CARD}, ${ROW})`,
  )) {
    const id = idOf(entry.data);
    const gone =
      !!id &&
      (removed.has(id) || hidden.includes(artistIdOf(entry.data) ?? '')) &&
      LIBRARY_PAGE.test(pageIdOf(entry));
    entry.toggleAttribute(REMOVED_ATTR, gone);
  }
};

const schedule = () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(scan);
};

// Albums and playlists, which YTM itself saves and removes
const onRequestSent = (event: Event) => {
  if (!running || !opened) return;
  const { endpoint, ajaxPromise } =
    (event as CustomEvent<RequestSent | null>).detail ?? {};
  const like = endpoint?.likeEndpoint;
  const playlistId = like?.target?.playlistId;
  const id = idOf(opened);
  // Only what the menu was opened for
  if (
    !id ||
    !playlistId ||
    !JSON.stringify(opened.menu ?? {}).includes(`"${playlistId}"`)
  ) {
    return;
  }
  ajaxPromise?.then(
    () => {
      if (like?.status === 'INDIFFERENT') removed.add(id);
      else removed.delete(id);
      schedule();
    },
    () => {},
  );
};

const listeners = [
  ['contextmenu', onContextMenu],
  ['click', onMenuItem],
  ['keydown', onMenuItem],
  ['yt-service-request-sent', onRequestSent],
] as const;

export default createPlugin<unknown, unknown, unknown, LibraryMenuConfig>({
  name: () => t('plugins.library-menu.name'),
  description: () => t('plugins.library-menu.description'),
  restartNeeded: false,
  config: {
    enabled: true,
    added: [],
    hidden: [],
  },
  stylesheets: [
    `:is(${CARD}, ${ROW})[${REMOVED_ATTR}] { display: none !important; }`,
  ],
  renderer: {
    async start(ctx) {
      if (running) return;
      running = true;
      ({ added = [], hidden = [] } = await ctx.getConfig());
      saveArtists = () => {
        Promise.resolve(ctx.setConfig({ added, hidden })).catch(() => {});
      };

      if (!listening) {
        listening = true;
        for (const [type, listener] of listeners) {
          window.addEventListener(type, listener as EventListener, true);
        }
      }
      // YTM reuses cards for other items, and rebuilds pages
      observer = new MutationObserver(schedule);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
      schedule();
    },

    onConfigChange(config) {
      ({ added = [], hidden = [] } = config);
      schedule();
    },

    stop() {
      running = false;
      saveArtists = null;
      observer?.disconnect();
      observer = null;
      opened = null;
      anchor?.remove();
      anchor = null;
      // Nothing left on: puts every page back
      added = [];
      hidden = [];
      removed.clear();
      scan();
    },
  },
});
