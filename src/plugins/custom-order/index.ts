import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import { arrange, merge, type SavedOrder } from './order';
import style from './style.css?inline';

// Drag the cards on the Library pages, and in Home Layout's "Your playlists"
// section, into an order of your own. It's kept as an extra "Custom" option in
// the Library's sort menu, one order per page; "Your playlists" on Home shares
// the Library's Playlists order.
//
// Cards are moved with CSS `order` only: YTM keeps its own list of them and
// would put moved elements back.

const CARD = 'ytmusic-two-row-item-renderer';
const PAGE = 'ytmusic-browse-response';
const GRID_ITEMS = 'ytmusic-grid-renderer #items';
const SORT_BUTTON = 'ytmusic-sort-filter-button-renderer';
const SORT_MENU = 'ytmusic-multi-select-menu-renderer';
const SORT_ITEM = 'ytmusic-multi-select-menu-item-renderer';
// Set by Home Layout on its own sections
const HOME_PLAYLISTS = '[data-pear-section-type="playlists"] #items';
const HOME_EDITING = '[data-pear-home-editing]';
// The library and its Playlists, Albums, Artists... filters
const LIBRARY_PAGE = /^FEmusic_(library|liked)_/;
const PLAYLISTS_PAGE = 'FEmusic_liked_playlists';

const DRAGGING = 'pear-card-dragging';
const SLOT_ATTR = 'data-pear-order-slot';
const ORDERED_ATTR = 'data-pear-ordered';
const CUSTOM_ON_ATTR = 'data-pear-custom-on';
// Marks our option in the sort menu. YTM looks its own options up by this key;
// finding nothing for ours, it leaves the click to us.
const CUSTOM_KEY = 'pear-custom-order';

// Hidden by Library Menu once they're removed from the library
const REMOVED = '[data-pear-removed]';

const START_DISTANCE = 6;
// Space between a card and the edge of its frosted copy; matches style.css
const COPY_PADDING = 10;
const SHUFFLE = { duration: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
// How near an edge scrolls the page, and a shelf
const SCROLL_EDGE = 70;
const SHELF_EDGE = 35;
const SCROLL_STEP = 14;
const UNDO_LIMIT = 30;

type Runs = { runs?: { text?: string }[] };
type CardElement = HTMLElement & {
  data?: {
    navigationEndpoint?: { browseEndpoint?: { browseId?: string } };
    title?: Runs;
    subtitle?: Runs;
  };
};
type SortOption = {
  musicMultiSelectMenuItemRenderer?: {
    title?: Runs;
    formItemEntityKey?: string;
  };
};
type SortButtonData = {
  title?: Runs;
  accessibility?: unknown;
  menu?: { musicMultiSelectMenuRenderer?: { options?: SortOption[] } };
};
// Our version of the button's data, with YTM's own alongside
type DressedData = SortButtonData & {
  pearOriginal?: SortButtonData;
  pearActive?: boolean;
};
type SortButton = HTMLElement & { data?: DressedData };
type SortItem = HTMLElement & {
  data?: SortOption['musicMultiSelectMenuItemRenderer'];
  formBooleanEntity?: { selected?: boolean };
};
type PageElement = HTMLElement & { browseId?: string };
type Continuation = HTMLElement & { trigger?: () => void };

type Orders = Record<string, SavedOrder>;
type CustomOrderConfig = { enabled: boolean; orders: Orders };
// A list on screen: where its cards are, and whose order it follows
type List = { items: HTMLElement; key: string; page: PageElement | null };

let orders: Orders = {};
let saveOrders: ((next: Orders) => void) | null = null;
let undoStack: Orders[] = [];
let sheet: CSSStyleSheet | null = null;
let observer: MutationObserver | null = null;
let scheduled = false;
// Pear can start a plugin twice (when its settings are first saved), and
// listeners added at startup can't be removed: add them once, and check this
let running = false;
let listening = false;

const textOf = (text?: Runs) =>
  (text?.runs ?? []).map((run) => run.text ?? '').join('');

const idOf = (card: Element) =>
  (card as CardElement).data?.navigationEndpoint?.browseEndpoint?.browseId;

const childrenOf = (items: HTMLElement) => [...items.children] as HTMLElement[];

// Cards that can be moved: all but the "New playlist" tile
const cardsOf = (items: HTMLElement) =>
  childrenOf(items).filter(
    (el): el is CardElement =>
      el.matches(CARD) && !el.matches(REMOVED) && !!idOf(el),
  );

// Pages stay in the DOM when you leave them, so only take the one on screen
const visible = <T extends HTMLElement>(root: ParentNode, selector: string) =>
  [...root.querySelectorAll<T>(selector)].find(
    (el) => el.offsetParent !== null,
  ) ?? null;

const lists = (): List[] => {
  const page = visible<PageElement>(document, PAGE);
  if (!page) return [];

  if (page.browseId && LIBRARY_PAGE.test(page.browseId)) {
    const items = visible<HTMLElement>(page, GRID_ITEMS);
    return items ? [{ items, key: page.browseId, page }] : [];
  }
  const items = visible<HTMLElement>(page, HOME_PLAYLISTS);
  return items ? [{ items, key: PLAYLISTS_PAGE, page: null }] : [];
};

// --- Showing an order -----------------------------------------------------

const number = (items: HTMLElement, ordered: Element[]) => {
  const rank = new Map(ordered.map((el, i) => [el, i]));
  for (const el of childrenOf(items)) {
    // "New playlist" stays first
    const order = String(rank.get(el) ?? -1);
    if (el.style.order !== order) el.style.order = order;
  }
  items.setAttribute(ORDERED_ATTR, '');
};

const unnumber = (items: Element) => {
  if (!items.hasAttribute(ORDERED_ATTR)) return;
  for (const el of items.children) (el as HTMLElement).style.order = '';
  items.removeAttribute(ORDERED_ATTR);
};

// Cards as they're shown right now
const shownCards = (items: HTMLElement) =>
  cardsOf(items)
    .map((el, index) => ({ el, index, order: Number(el.style.order) || 0 }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ el }) => el);

const showOrder = (items: HTMLElement, saved: string[]) => {
  const cards = cardsOf(items);
  const ranked = new Map(
    arrange(
      cards.map((card) => idOf(card)!),
      saved,
    ).map((id, i) => [id, i]),
  );
  number(
    items,
    cards.sort((a, b) => ranked.get(idOf(a)!)! - ranked.get(idOf(b)!)!),
  );
};

// YTM loads a long library as you scroll, but a card further down may belong
// at the top, so load the rest straight away
const loadRest = (page: HTMLElement) => {
  for (const el of page.querySelectorAll<Continuation>(
    'ytmusic-grid-renderer yt-next-continuation',
  )) {
    el.trigger?.();
  }
};

// --- Sort menu ------------------------------------------------------------

const customLabel = (): Runs => ({
  runs: [{ text: t('plugins.custom-order.custom') }],
});

// Adds "Custom" to the button's menu, and shows it on the button when it's on
const dressButton = (button: SortButton, active: boolean) => {
  const { data } = button;
  if (!data || (data.pearOriginal && data.pearActive === active)) return;

  const original = data.pearOriginal ?? data;
  const menu = original.menu?.musicMultiSelectMenuRenderer;
  if (!menu?.options) return;

  const label = customLabel();
  button.data = {
    ...original,
    ...(active && {
      title: label,
      accessibility: { accessibilityData: { label: textOf(label) } },
    }),
    menu: {
      ...original.menu,
      musicMultiSelectMenuRenderer: {
        ...menu,
        options: [
          ...menu.options,
          {
            musicMultiSelectMenuItemRenderer: {
              title: label,
              formItemEntityKey: CUSTOM_KEY,
            },
          },
        ],
      },
    },
    pearOriginal: original,
    pearActive: active,
  };
};

const undressButton = (button: SortButton) => {
  if (button.data?.pearOriginal) button.data = button.data.pearOriginal;
};

const isCustomItem = (item: SortItem) =>
  item.data?.formItemEntityKey === CUSTOM_KEY;

// Tick our option instead of YTM's while it's on. The tick is drawn in
// style.css: YTM clears an icon set on an option it has no state for.
const tickMenus = (active: boolean) => {
  for (const menu of document.querySelectorAll(SORT_MENU)) {
    const custom = [...menu.querySelectorAll<SortItem>(SORT_ITEM)].find(
      isCustomItem,
    );
    menu.toggleAttribute(CUSTOM_ON_ATTR, !!custom && active);
    custom?.toggleAttribute(CUSTOM_ON_ATTR, active);
  }
};

const closeMenu = (item: Element) => {
  item
    .closest<Element & { close?: () => void }>('tp-yt-iron-dropdown')
    ?.close?.();
};

// Runs before YTM's own handler, for clicks and Enter alike
const onSortItem = (event: Event) => {
  if (!running) return;
  const target = event.target as Element | null;
  if (target?.closest?.(SORT_BUTTON)) schedule();

  const item = target?.closest?.<SortItem>(SORT_ITEM);
  if (!item || (event instanceof KeyboardEvent && event.key !== 'Enter')) {
    return;
  }
  const custom = item.closest(SORT_MENU)?.hasAttribute(CUSTOM_ON_ATTR) ?? false;
  const list = lists().find((l) => l.page);
  if (!list) return;

  if (isCustomItem(item)) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(item);
    if (!custom) {
      const shown = shownCards(list.items).map((card) => idOf(card)!);
      const saved = orders[list.key]?.ids ?? [];
      save(list.key, {
        active: true,
        ids: saved.length > 0 ? saved : shown,
      });
    }
    return;
  }

  if (!custom) return;
  save(list.key, { active: false, ids: orders[list.key]?.ids ?? [] });
  // YTM is already on this sort, so it wouldn't do anything: showing its order
  // again is all there is to do
  if (item.formBooleanEntity?.selected) {
    event.preventDefault();
    event.stopPropagation();
    closeMenu(item);
  }
};

// --- Keeping the page up to date ------------------------------------------

const apply = () => {
  scheduled = false;
  if (!running || drag?.copy) return;

  const current = lists();
  for (const { items, key, page } of current) {
    const saved = orders[key];
    const active = saved?.active ?? false;
    if (active) showOrder(items, saved.ids);
    else unnumber(items);

    if (!page) continue;
    if (active) loadRest(page);
    const button = visible<SortButton>(page, SORT_BUTTON);
    if (button) dressButton(button, active);
    tickMenus(active);
  }
};

const schedule = () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(apply);
};

const save = (key: string, order: SavedOrder) => {
  undoStack.push(orders);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  orders = { ...orders, [key]: order };
  saveOrders?.(orders);
  schedule();
};

// --- Dragging -------------------------------------------------------------

type Point = { x: number; y: number };
type Drag = {
  card: CardElement;
  list: List;
  from: Point;
  at: Point;
  // Set once the pointer has moved far enough for it to be a drag
  copy: HTMLElement | null;
  // Where the pointer holds the copy
  grip: Point;
  before: CardElement[];
  order: CardElement[];
  scrollFrame: number;
};
let drag: Drag | null = null;

const line = (className: string, text: string, like: Element | null) => {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  if (like) {
    const { font, color, textAlign } = getComputedStyle(like);
    Object.assign(el.style, { font, color, textAlign });
  }
  return el;
};

// The frosted copy that follows the cursor. Built by hand: a cloned YTM
// element would redraw itself, empty.
const makeCopy = (card: CardElement) => {
  const copy = document.createElement('div');
  copy.className = 'pear-card-copy';
  const cardWidth = card.getBoundingClientRect().width;
  copy.style.width = `${cardWidth + COPY_PADDING + COPY_PADDING}px`;

  const wrapper = card.querySelector('.image-wrapper');
  const image = card.querySelector<HTMLImageElement>('.image-wrapper img');
  if (wrapper) {
    const { width, height } = wrapper.getBoundingClientRect();
    const { borderRadius, border } = getComputedStyle(wrapper);
    const picture = document.createElement('div');
    picture.className = 'pear-card-copy-picture';
    Object.assign(picture.style, {
      width: `${width}px`,
      height: `${height}px`,
      borderRadius,
      border,
    });
    if (image?.src) {
      const img = document.createElement('img');
      img.src = image.src;
      picture.append(img);
    }
    copy.append(picture);
  }

  copy.append(
    line(
      'pear-card-copy-title',
      textOf(card.data?.title),
      card.querySelector('.title'),
    ),
    line(
      'pear-card-copy-subtitle',
      textOf(card.data?.subtitle),
      card.querySelector('.subtitle'),
    ),
  );
  document.body.append(copy);
  return copy;
};

const placeCopy = ({ copy, at, grip }: Drag) => {
  if (!copy) return;
  copy.style.left = `${at.x - grip.x - COPY_PADDING}px`;
  copy.style.top = `${at.y - grip.y - COPY_PADDING}px`;
};

// Where a card sits, leaving out any shuffle animation it's in the middle of.
// Measured from the dragged card, which is never animated.
const slotOf = (card: HTMLElement, anchor: HTMLElement, anchorBox: DOMRect) =>
  new DOMRect(
    anchorBox.left + card.offsetLeft - anchor.offsetLeft,
    anchorBox.top + card.offsetTop - anchor.offsetTop,
    card.offsetWidth,
    card.offsetHeight,
  );

// The place in the list under the pointer; null between cards, where the
// dragged card stays put
const placeAt = ({ card, order, at }: Drag) => {
  const box = card.getBoundingClientRect();
  const inside = (r: DOMRect) =>
    at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
  if (inside(box)) return null;

  const index = order.findIndex(
    (el) => el !== card && inside(slotOf(el, card, box)),
  );
  if (index !== -1) return index;

  // Past the last card, or in the empty space below the list
  const last = slotOf(order.at(-1)!, card, box);
  const past = at.y > last.bottom || (at.y > last.top && at.x > last.right);
  return past && order.at(-1) !== card ? order.length - 1 : null;
};

// Show a new order, sliding each card from where it was
const shuffle = (items: HTMLElement, order: CardElement[], still: Element) => {
  const moving = order.filter((el) => el !== still);
  const before = moving.map((el) => el.getBoundingClientRect());
  for (const el of moving) {
    for (const animation of el.getAnimations()) {
      if (animation.id === DRAGGING) animation.cancel();
    }
  }
  number(items, order);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const after = moving.map((el) => el.getBoundingClientRect());
  moving.forEach((el, i) => {
    const x = before[i].left - after[i].left;
    const y = before[i].top - after[i].top;
    if (!x && !y) return;
    el.animate(
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
      { ...SHUFFLE, id: DRAGGING },
    );
  });
};

const moveToPointer = (current: Drag) => {
  const place = placeAt(current);
  if (place === null) return;

  const order = current.order.filter((el) => el !== current.card);
  order.splice(place, 0, current.card);
  current.order = order;
  shuffle(current.list.items, order, current.card);
};

// Near an edge, scroll the page, or a shelf sideways, towards it
const scrollNearEdge = (current: Drag) => {
  const { list, at } = current;
  if (list.page) {
    const bottom =
      document.querySelector('ytmusic-player-bar')?.getBoundingClientRect()
        .top || innerHeight;
    const top =
      document.querySelector('ytmusic-nav-bar')?.getBoundingClientRect()
        .bottom ?? 0;
    if (at.y < top + SCROLL_EDGE) scrollBy(0, -SCROLL_STEP);
    else if (at.y > bottom - SCROLL_EDGE) scrollBy(0, SCROLL_STEP);
    else return false;
    return true;
  }

  const box = list.items.getBoundingClientRect();
  if (at.x < box.left + SHELF_EDGE) list.items.scrollLeft -= SCROLL_STEP;
  else if (at.x > box.right - SHELF_EDGE) {
    list.items.scrollLeft += SCROLL_STEP;
  } else return false;
  return true;
};

const tick = () => {
  if (!drag?.copy) return;
  if (!drag.card.isConnected) {
    // The page was left or reloaded under the drag
    endDrag(false);
    return;
  }
  if (scrollNearEdge(drag)) moveToPointer(drag);
  drag.scrollFrame = requestAnimationFrame(tick);
};

const startDrag = (current: Drag) => {
  const box = current.card.getBoundingClientRect();
  current.grip = {
    x: current.from.x - box.left,
    y: current.from.y - box.top,
  };
  current.before = shownCards(current.list.items);
  current.order = current.before;
  current.copy = makeCopy(current.card);
  current.card.setAttribute(SLOT_ATTR, '');
  document.documentElement.classList.add(DRAGGING);
  number(current.list.items, current.order);
  current.scrollFrame = requestAnimationFrame(tick);
};

const stopListening = () => {
  document.removeEventListener('pointermove', onPointerMove, true);
  document.removeEventListener('pointerup', onPointerUp, true);
  document.removeEventListener('pointercancel', onPointerCancel, true);
};

const endDrag = (keep: boolean) => {
  const ended = drag;
  drag = null;
  stopListening();
  if (!ended?.copy) return;

  cancelAnimationFrame(ended.scrollFrame);
  document.documentElement.classList.remove(DRAGGING);
  const { card, copy, list, before, order } = ended;

  if (!keep && card.isConnected) shuffle(list.items, before, card);

  // Slide the copy into its place, then swap it for the real card
  const settle = () => {
    copy.remove();
    card.removeAttribute(SLOT_ATTR);
  };
  if (card.isConnected) {
    const box = card.getBoundingClientRect();
    const slide = copy.animate(
      [
        {
          left: `${box.left - COPY_PADDING}px`,
          top: `${box.top - COPY_PADDING}px`,
        },
      ],
      SHUFFLE,
    );
    slide.finished.then(settle, settle);
  } else {
    settle();
  }

  const moved = order.some((el, i) => el !== before[i]);
  if (keep && moved) {
    const shown = order.map((el) => idOf(el)!);
    const saved = orders[list.key];
    save(list.key, {
      active: true,
      // Started from one of YTM's sorts: that, plus this move, is the order
      ids: saved?.active ? merge(shown, saved.ids) : shown,
    });
  }
  schedule();
};

const onPointerMove = (event: PointerEvent) => {
  if (!drag) return;
  drag.at = { x: event.clientX, y: event.clientY };
  if (!drag.copy) {
    const { from, at } = drag;
    if (Math.hypot(at.x - from.x, at.y - from.y) < START_DISTANCE) return;
    startDrag(drag);
  }
  event.preventDefault();
  placeCopy(drag);
  moveToPointer(drag);
};

// The click that follows a drag would open the card
const swallowClick = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

const onPointerUp = () => {
  if (drag?.copy) {
    window.addEventListener('click', swallowClick, true);
    setTimeout(() => window.removeEventListener('click', swallowClick, true));
  }
  endDrag(true);
};

const onPointerCancel = () => endDrag(false);

const onPointerDown = (event: PointerEvent) => {
  endDrag(false);
  if (
    !running ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.pointerType === 'touch'
  ) {
    return;
  }
  const card = (event.target as Element | null)?.closest?.<CardElement>(CARD);
  if (!card || !idOf(card) || card.closest(HOME_EDITING)) return;
  const list = lists().find(({ items }) => items.contains(card));
  if (!list) return;

  const from = { x: event.clientX, y: event.clientY };
  drag = {
    card,
    list,
    from,
    at: from,
    copy: null,
    grip: from,
    before: [],
    order: [],
    scrollFrame: 0,
  };
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerCancel, true);
};

// Cards are links with pictures, which the browser would drag itself
const onDragStart = (event: DragEvent) => {
  if (!drag) return;
  event.preventDefault();
  event.stopImmediatePropagation();
};

const onKeyDown = (event: KeyboardEvent) => {
  if (!running) return;
  if (event.key === 'Escape' && drag?.copy) {
    event.preventDefault();
    event.stopPropagation();
    endDrag(false);
    return;
  }

  // ⌘Z / Ctrl+Z puts the last move back
  const typing = (event.target as Element | null)?.closest?.(
    'input, textarea, [contenteditable]',
  );
  if (
    typing ||
    drag ||
    !(event.metaKey || event.ctrlKey) ||
    event.shiftKey ||
    event.key.toLowerCase() !== 'z' ||
    lists().length === 0 ||
    document.querySelector(HOME_EDITING)
  ) {
    return;
  }
  const previous = undoStack.pop();
  if (!previous) return;
  event.preventDefault();
  // Pear merges what's saved into what it has, so a list that had no order yet
  // needs an empty one written over it
  const cleared = Object.keys(orders).map((key): [string, SavedOrder] => [
    key,
    { active: false, ids: [] },
  ]);
  orders = { ...Object.fromEntries(cleared), ...previous };
  saveOrders?.(orders);
  schedule();
};

// --- Plugin ---------------------------------------------------------------

const listeners = [
  ['pointerdown', onPointerDown],
  ['dragstart', onDragStart],
  ['keydown', onKeyDown],
  ['keydown', onSortItem],
  ['click', onSortItem],
] as const;

export default createPlugin<unknown, unknown, unknown, CustomOrderConfig>({
  name: () => t('plugins.custom-order.name'),
  description: () => t('plugins.custom-order.description'),
  restartNeeded: false,
  config: {
    enabled: true,
    orders: {},
  },
  renderer: {
    async start(ctx) {
      if (running) return;
      running = true;
      orders = (await ctx.getConfig()).orders ?? {};
      saveOrders = (next) => {
        Promise.resolve(ctx.setConfig({ orders: next })).catch(() => {});
      };

      sheet = new CSSStyleSheet();
      sheet.replaceSync(style);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

      if (!listening) {
        listening = true;
        for (const [type, listener] of listeners) {
          window.addEventListener(type, listener as EventListener, true);
        }
      }
      observer = new MutationObserver(schedule);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
      schedule();
    },

    onConfigChange(config) {
      orders = config.orders ?? {};
      schedule();
    },

    stop() {
      endDrag(false);
      observer?.disconnect();
      observer = null;
      running = false;
      saveOrders = null;
      undoStack = [];
      // Nothing left on: puts every list, button and menu back
      orders = {};
      document.querySelectorAll(`[${ORDERED_ATTR}]`).forEach(unnumber);
      document.querySelectorAll<SortButton>(SORT_BUTTON).forEach(undressButton);
      tickMenus(false);

      if (sheet) {
        const own = sheet;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (s) => s !== own,
        );
        sheet = null;
      }
    },
  },
});
