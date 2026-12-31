import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import type { MusicPlayerAppElement } from '@/types/music-player-app-element';

// Add to and remove from the library by right-clicking. YTM's own right-click
// menu already does this for albums, playlists and podcasts; this fills in what
// it leaves out:
//  - the big top result on a search page had no right-click menu at all
//  - artists and profiles had no such option. They're in the library when
//    you're subscribed to them, so that's what theirs does
//  - a card removed on a Library page stayed there until the page was reloaded

const ROW = 'ytmusic-responsive-list-item-renderer';
const CARD = 'ytmusic-two-row-item-renderer';
const TOP_RESULT = 'ytmusic-card-shelf-renderer';
const ENTRY = `${ROW}, ${CARD}, ${TOP_RESULT}`;
const POPUP = 'ytmusic-menu-popup-renderer';
const PAGE = 'ytmusic-browse-response';
// The library and its Playlists, Albums, Artists... filters
const LIBRARY_PAGE = /^FEmusic_(library|liked)_/;
// An artist or profile; on the library's Artists page the id has a prefix
const CHANNEL = /^(?:MPLA)?(UC.+)$/;
// How many frames a menu gets to open
const OPEN_FRAMES = 30;
// Also used by Custom Order, to leave these cards out of a drag
const REMOVED_ATTR = 'data-pear-removed';

type Runs = { runs?: { text?: string }[] };
type Endpoint = {
  browseEndpoint?: { browseId?: string };
  likeEndpoint?: { status?: string; target?: { playlistId?: string } };
  subscribeEndpoint?: { channelIds?: string[]; params?: string };
  unsubscribeEndpoint?: { channelIds?: string[] };
};
type ToggleItem = {
  defaultText?: Runs;
  defaultIcon?: { iconType?: string };
  defaultServiceEndpoint?: Endpoint;
  toggledText?: Runs;
  toggledIcon?: { iconType?: string };
  toggledServiceEndpoint?: Endpoint;
  isToggled?: boolean;
};
type MenuItem = { toggleMenuServiceItemRenderer?: ToggleItem };
// YTM copies a menu's data before showing it; `pearMenu` tells ours apart
type Menu = { items?: MenuItem[]; pearMenu?: number };
type EntryElement = HTMLElement & {
  data?: {
    navigationEndpoint?: Endpoint;
    title?: { runs?: { navigationEndpoint?: Endpoint }[] };
    menu?: { menuRenderer?: Menu };
  };
};
type PopupElement = HTMLElement & { data?: Menu };
type SubscribeButton = {
  channelId?: string;
  subscribed?: boolean;
  serviceEndpoints?: Endpoint[];
};
// What's sent along when YTM starts a request
type RequestSent = { endpoint?: Endpoint; ajaxPromise?: Promise<unknown> };

// Listeners added at startup can't be removed: add them once, and check this
let running = false;
let listening = false;
let observer: MutationObserver | null = null;
let scheduled = false;
// The entry last right-clicked, and everything its menu offered
let opened: { id: string; items: MenuItem[] } | null = null;
// Where our own popup is placed: menus open from an element, not a point
let anchor: HTMLElement | null = null;
let menuCount = 0;
const removed = new Set<string>();
// Channels subscribed to or unsubscribed from since startup: YTM keeps the
// artist pages it has loaded, so those can be out of date
const subscriptions = new Map<string, boolean>();

const idOf = ({ data }: EntryElement) =>
  (data?.navigationEndpoint ?? data?.title?.runs?.[0]?.navigationEndpoint)
    ?.browseEndpoint?.browseId;

const has = (value: unknown, key: string) =>
  !!value && JSON.stringify(value).includes(`"${key}"`);

const isSubscribeItem = ({ toggleMenuServiceItemRenderer: item }: MenuItem) =>
  !!item &&
  (item.defaultIcon?.iconType === 'SUBSCRIBE' ||
    has(item, 'subscribeEndpoint') ||
    has(item, 'unsubscribeEndpoint'));

// --- The menu ---------------------------------------------------------------

const label = (key: 'add' | 'remove'): Runs => ({
  runs: [{ text: t(`plugins.library-menu.${key}`) }],
});

// YTM's own subscribe option, saying what it does to the library. Whichever
// way it goes first is its "default".
const relabel = (menuItem: MenuItem): MenuItem => {
  const item = menuItem.toggleMenuServiceItemRenderer;
  if (!item || !isSubscribeItem(menuItem)) return menuItem;

  const subscribed = has(item.defaultServiceEndpoint, 'unsubscribeEndpoint');
  return {
    ...menuItem,
    toggleMenuServiceItemRenderer: {
      ...item,
      defaultText: label(subscribed ? 'remove' : 'add'),
      toggledText: label(subscribed ? 'add' : 'remove'),
    },
  };
};

const findSubscribeButton = (value: unknown): SubscribeButton | null => {
  if (!value || typeof value !== 'object') return null;
  for (const [key, child] of Object.entries(value)) {
    const found =
      key === 'subscribeButtonRenderer'
        ? (child as SubscribeButton)
        : findSubscribeButton(child);
    if (found) return found;
  }
  return null;
};

// An option for an artist whose menu has none. Their page knows whether you're
// subscribed, and to which channel: often not the one the page itself is for.
const subscribeItem = async (browseId: string): Promise<MenuItem | null> => {
  const response = await document
    .querySelector<MusicPlayerAppElement>('ytmusic-app')
    ?.networkManager.fetch<{ header?: unknown }, { browseId: string }>(
      '/browse?prettyPrint=false',
      { browseId },
    );
  const button = findSubscribeButton(response?.header);
  if (!button?.channelId) return null;

  const channelIds = [button.channelId];
  const add = {
    text: label('add'),
    icon: { iconType: 'BOOKMARK_BORDER' },
    endpoint: button.serviceEndpoints?.find((e) => e.subscribeEndpoint) ?? {
      subscribeEndpoint: { channelIds },
    },
  };
  const remove = {
    text: label('remove'),
    icon: { iconType: 'BOOKMARK' },
    endpoint: { unsubscribeEndpoint: { channelIds } },
  };
  const subscribed = subscriptions.get(button.channelId) ?? button.subscribed;
  const [now, after] = subscribed ? [remove, add] : [add, remove];
  return {
    toggleMenuServiceItemRenderer: {
      defaultText: now.text,
      defaultIcon: now.icon,
      defaultServiceEndpoint: now.endpoint,
      toggledText: after.text,
      toggledIcon: after.icon,
      toggledServiceEndpoint: after.endpoint,
      isToggled: false,
    },
  };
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
  const menu = entry?.data?.menu?.menuRenderer;
  if (!entry || !menu?.items) return;

  const id = idOf(entry) ?? '';
  const items = menu.items.map(relabel);
  const current = { id, items };
  opened = current;

  // YTM's own menu does the job for everything else
  const channel = CHANNEL.exec(id)?.[1];
  const subscribable = items.some(isSubscribeItem);
  if (!entry.matches(TOP_RESULT) && !channel && !subscribable) return;

  event.preventDefault();
  event.stopPropagation();
  menuCount += 1;
  const shown: Menu = { ...menu, items, pearMenu: menuCount };
  openMenu(entry, shown, event.clientX, event.clientY);
  if (!channel || subscribable) return;

  // Adds to the menu, which may still be opening, or may have been closed
  const show = (tries: number) => {
    if (opened !== current || tries === 0) return;
    const popup = [...document.querySelectorAll<PopupElement>(POPUP)].find(
      (el) => el.data?.pearMenu === shown.pearMenu,
    );
    if (popup) popup.data = { ...shown, items: current.items };
    else requestAnimationFrame(() => show(tries - 1));
  };
  subscribeItem(channel)
    .then((item) => {
      if (!item) return;
      current.items = [...items, item];
      show(OPEN_FRAMES);
    })
    .catch(() => {});
};

// --- Library pages ----------------------------------------------------------

const scan = () => {
  scheduled = false;
  for (const card of document.querySelectorAll<EntryElement>(CARD)) {
    const page = card.closest<HTMLElement & { browseId?: string }>(PAGE);
    card.toggleAttribute(
      REMOVED_ATTR,
      removed.has(idOf(card) ?? '') && LIBRARY_PAGE.test(page?.browseId ?? ''),
    );
  }
};

const schedule = () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(scan);
};

const onRequestSent = (event: Event) => {
  if (!running) return;
  const { endpoint, ajaxPromise } =
    (event as CustomEvent<RequestSent | null>).detail ?? {};
  if (!endpoint || !ajaxPromise) return;
  const like = endpoint.likeEndpoint;
  const channel = (endpoint.unsubscribeEndpoint ?? endpoint.subscribeEndpoint)
    ?.channelIds?.[0];
  const target = like?.target?.playlistId ?? channel;
  if (!target) return;
  // Only what the menu was opened for, not e.g. a like in the player bar
  const id = opened && has(opened.items, target) ? opened.id : null;
  const gone = like
    ? like.status === 'INDIFFERENT'
    : !!endpoint.unsubscribeEndpoint;
  ajaxPromise.then(
    () => {
      if (channel) subscriptions.set(channel, !gone);
      if (!id) return;
      if (gone) removed.add(id);
      else removed.delete(id);
      schedule();
    },
    () => {},
  );
};

export default createPlugin({
  name: () => t('plugins.library-menu.name'),
  description: () => t('plugins.library-menu.description'),
  restartNeeded: false,
  config: {
    enabled: true,
  },
  stylesheets: [`${CARD}[${REMOVED_ATTR}] { display: none !important; }`],
  renderer: {
    start() {
      if (running) return;
      running = true;
      if (!listening) {
        listening = true;
        window.addEventListener('contextmenu', onContextMenu, true);
        window.addEventListener('yt-service-request-sent', onRequestSent, true);
      }
      // YTM reuses cards for other items, and rebuilds pages
      observer = new MutationObserver(() => {
        if (removed.size > 0) schedule();
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    },

    stop() {
      running = false;
      observer?.disconnect();
      observer = null;
      opened = null;
      anchor?.remove();
      anchor = null;
      removed.clear();
      scan();
    },
  },
});
