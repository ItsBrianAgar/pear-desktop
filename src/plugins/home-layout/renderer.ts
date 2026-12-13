import { t } from '@/i18n';
import { createRenderer } from '@/utils';

import { createBuilder, type SectionRow } from './builder';
import {
  SECTION_ID_ATTR,
  clearCustomCache,
  removeCustomShelves,
  sectionLabel,
  syncCustomShelves,
} from './custom';
import { shelfKey, shelfKind, shelfTitle, type ShelfData } from './shelves';
import { clearSourceCache } from './sources';
import style from './style.css?inline';

import type { HomeLayoutConfig } from './types';

type ShelfElement = HTMLElement & { data?: ShelfData };

// Each home shelf is a direct child of the section list's #contents; the
// mood chips live in its #header (both plain divs, safe to add to)
const CONTENTS =
  'ytmusic-browse-response ytmusic-section-list-renderer #contents';
const HIDDEN_ATTR = 'data-pear-home-hidden';
const MUTED_ATTR = 'data-pear-home-muted';
const EYE_HOVER_ATTR = 'data-pear-eye-hover';
// Eye at the right end of each card's mini card (style.css ::before):
// 32px icon, 10px from the 2px border
const EYE_SIZE = 32;
const EYE_INSET = 12;
const SHELF_LABEL_ATTR = 'data-pear-shelf-label';
const KIND_ATTR = 'data-pear-shelf-kind';
const LAYOUT_ATTR = 'data-pear-home-layout';
const HEADER_ATTR = 'data-pear-home-header';
const EDITING_ATTR = 'data-pear-home-editing';
const DRAGGING_ATTR = 'data-pear-dragging';
const DROP_LABEL_ATTR = 'data-pear-drop-label';
// On the home page's #content-wrapper while the builder panel is open, so
// the page makes room for it (style.css)
const PANEL_OPEN_ATTR = 'data-pear-panel-open';
// Unlisted shelves go below listed ones; the loading spinner goes last
const UNLISTED_ORDER = 10_000;
const LAST_ORDER = 100_000;

const ICON_EDIT =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25ZM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83Z"/></svg>';

const isHome = () =>
  location.pathname === '/' || location.search.includes('FEmusic_home');

// The home page's #contents. Other pages stay in the DOM when you navigate,
// so pick the one that's actually displayed.
const homeContents = () => {
  if (!isHome()) return null;
  for (const el of document.querySelectorAll<HTMLElement>(CONTENTS)) {
    if (el.offsetParent !== null) return el;
  }
  return null;
};

const isShelf = (el: Element): el is ShelfElement =>
  !!(el as ShelfElement).data && typeof (el as ShelfElement).data === 'object';

const shelvesIn = (contents: HTMLElement) =>
  [...contents.children].filter(isShelf);

// Custom sections carry their id; YouTube's shelves are keyed from their data
const customId = (shelf: Element) => shelf.getAttribute(SECTION_ID_ATTR);

const keyOf = (shelf: ShelfElement) => customId(shelf) ?? shelfKey(shelf.data!);

const customSection = (shelf: Element) => {
  const id = customId(shelf);
  return id ? config?.custom.find((s) => s.id === id) : undefined;
};

const labelOf = (shelf: ShelfElement) => {
  const custom = customSection(shelf);
  if (custom) return sectionLabel(custom);
  const key = keyOf(shelf);
  if (key === 'similar-to') return t('plugins.home-layout.similar-to');
  return shelfTitle(shelf.data!);
};

// --- Debug dump -----------------------------------------------------------

// Noise that bloats the dump without saying what a shelf or tile is
const DROPPED_KEYS = new Set([
  'trackingParams',
  'clickTrackingParams',
  'loggingContext',
  'accessibilityData',
  'thumbnails',
]);
const MAX_DEPTH = 14;

// Plain-JSON copy of renderer data, minus noise, cycles and functions
const clean = (value: unknown, depth = 0, seen = new WeakSet()): unknown => {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' ? undefined : value;
  }
  if (depth > MAX_DEPTH) return '[depth]';
  if (seen.has(value)) return '[cycle]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => clean(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (DROPPED_KEYS.has(key)) continue;
    out[key] = clean(child, depth + 1, seen);
  }
  return out;
};

// --- State ----------------------------------------------------------------

let config: HomeLayoutConfig | null = null;
let saveConfig: ((next: Partial<HomeLayoutConfig>) => void) | null = null;
let sendDump: ((json: string) => void) | null = null;

let observer: MutationObserver | null = null;
let sheet: CSSStyleSheet | null = null;
let scheduled = false;
let dumpTimer: ReturnType<typeof setTimeout> | null = null;
let lastDump = '';

// Hint shown in the page header while editing
let hint: HTMLElement | null = null;
let editing = false;
let dragging: ShelfElement | null = null;
let dragImage: HTMLElement | null = null;

// --- Layout ---------------------------------------------------------------

const isHidden = (key: string, cfg: HomeLayoutConfig) =>
  key === 'moment' ? cfg.hideMoments : cfg.hidden.includes(key);

// "Only my sections": anything not chosen in the builder never shows, not
// even (faded) in edit mode
const isExcluded = (key: string, cfg: HomeLayoutConfig) =>
  cfg.built &&
  !cfg.youtubeSections.includes(key) &&
  !cfg.custom.some((s) => s.id === key);

const rankOf = (key: string, naturalIndex: number, cfg: HomeLayoutConfig) => {
  const rank = cfg.order.indexOf(key);
  return rank === -1 ? UNLISTED_ORDER + naturalIndex : rank;
};

// While editing the hint shows in the page header and the builder panel is
// open (it has its own Reset and Done, so the floating button steps aside)
const syncBar = () => {
  if (hint) hint.hidden = !editing;
  if (fab) {
    fab.innerHTML = ICON_EDIT;
    const label = t('plugins.home-layout.edit');
    fab.title = label;
    fab.setAttribute('aria-label', label);
  }
};

// Edit button in the top bar, just before the account avatar. The top bar is
// the window's drag handle, but YTM's right-hand cluster is no-drag, so the
// button lives inside it rather than floating over the bar
let fab: HTMLButtonElement | null = null;
let builder: ReturnType<typeof createBuilder> | null = null;

// The builder panel sits below the top bar's measured bottom edge (the bar is
// the window's drag handle, and macOS swallows real clicks on it)
const placeFab = () => {
  const navBottom =
    document.querySelector('ytmusic-nav-bar')?.getBoundingClientRect().bottom ??
    0;

  // Builder panel: between the top bar and the player bar (whose height the
  // theme changes, so it's measured rather than read from YTM's variable)
  if (builder) {
    const player = document
      .querySelector('ytmusic-app-layout > [slot="player-bar"]')
      ?.getBoundingClientRect();
    const playerTop = player && player.height > 0 ? player.top : innerHeight;
    builder.root.style.setProperty(
      '--phl-panel-top',
      `${Math.round(navBottom)}px`,
    );
    builder.root.style.setProperty(
      '--phl-panel-bottom',
      `${Math.round(innerHeight - playerTop)}px`,
    );
  }

  if (!fab) return;
  const avatar = document.querySelector<HTMLElement>(
    'ytmusic-nav-bar ytmusic-settings-button',
  );
  const cluster = avatar?.parentElement;
  // Only move it when it isn't already in place: the move is itself a
  // mutation, which schedules another pass
  if (avatar && cluster && fab.nextElementSibling !== avatar) {
    cluster.insertBefore(fab, avatar);
  }
  fab.hidden = !avatar || !homeContents() || editing;
};

// Keep the hint at the top of the home page's #header (a plain div, safe to
// add to), where the mood chips were
const placeHint = (contents: HTMLElement) => {
  const header =
    contents.parentElement?.querySelector<HTMLElement>(':scope > #header');
  if (!header || !hint) return;
  header.setAttribute(HEADER_ATTR, '');
  if (hint.parentElement !== header || header.firstChild !== hint) {
    header.prepend(hint);
  }
};

const apply = () => {
  scheduled = false;
  // Don't fight the live preview mid-drag
  if (!config || dragging) return;

  const contents = homeContents();
  placeFab();
  if (!contents) {
    if (editing) stopEditing();
    return;
  }

  placeHint(contents);
  // #contents → ytmusic-section-list-renderer → #content-wrapper
  const wrapper = contents.parentElement?.parentElement;
  for (const el of document.querySelectorAll(`[${PANEL_OPEN_ATTR}]`)) {
    if (el !== wrapper || !editing) el.removeAttribute(PANEL_OPEN_ATTR);
  }
  if (editing) wrapper?.setAttribute(PANEL_OPEN_ATTR, '');
  syncCustomShelves(contents, config.built ? config.custom : [], schedule);
  contents.setAttribute(LAYOUT_ATTR, '');
  contents.toggleAttribute(EDITING_ATTR, editing);

  [...contents.children].forEach((el, index) => {
    const html = el as HTMLElement;
    if (!isShelf(el)) {
      html.style.order = String(LAST_ORDER);
      return;
    }

    const key = keyOf(el);
    const hidden = isHidden(key, config!);
    const excluded = isExcluded(key, config!);
    el.setAttribute(KIND_ATTR, customId(el) ? 'custom' : shelfKind(el.data!));
    el.style.order = String(rankOf(key, index, config!));
    // While editing, hidden shelves stay on screen (faded) so they can be
    // brought back with a click; excluded ones never show
    el.toggleAttribute(HIDDEN_ATTR, excluded || (hidden && !editing));
    el.toggleAttribute(MUTED_ATTR, hidden && editing && !excluded);
    el.setAttribute(SHELF_LABEL_ATTR, cardLabel(el));
    el.draggable = editing;
  });
};

const schedule = () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(apply);
};

// --- Edit mode ------------------------------------------------------------

// Opening/closing the panel narrows/widens the home page. Animating the width
// itself re-lays out every shelf each frame (janky), so this uses FLIP: apply
// the new layout at once, then animate a transform from how the page looked
// before to how it looks now. Only transform changes while it plays.
const PANEL_DURATION_MS = 300;
const PANEL_EASING = 'cubic-bezier(0.2, 0, 0, 1)';

const setPanelOpen = (open: boolean) => {
  const wrapper = homeContents()?.parentElement?.parentElement;
  if (!wrapper) return;

  const first = wrapper.getBoundingClientRect();
  wrapper.toggleAttribute(PANEL_OPEN_ATTR, open);
  const last = wrapper.getBoundingClientRect();
  if (
    !first.width ||
    !last.width ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return;

  const scale = first.width / last.width;
  const dx = first.left - last.left;
  const dy = first.top - last.top;
  wrapper.animate(
    [
      {
        transformOrigin: 'top left',
        transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
      },
      { transformOrigin: 'top left', transform: 'none' },
    ],
    { duration: PANEL_DURATION_MS, easing: PANEL_EASING },
  );
};

const startEditing = () => {
  editing = true;
  syncBar();
  placeFab();
  setPanelOpen(true);
  builder?.open();
  schedule();
};

const stopEditing = () => {
  editing = false;
  syncBar();
  setPanelOpen(false);
  builder?.close();
  schedule();
};

// --- Undo -----------------------------------------------------------------
//
// Every layout change (drag, eye, add/remove, reset…) goes through
// saveConfig, which first records the previous state here. Kept for the
// session only.
type Snapshot = Pick<
  HomeLayoutConfig,
  | 'order'
  | 'hidden'
  | 'labels'
  | 'hideMoments'
  | 'built'
  | 'youtubeSections'
  | 'custom'
>;
const UNDO_LIMIT = 30;
let undoStack: Snapshot[] = [];
// Writes config without recording an undo step (used by undo itself)
let writeConfig: ((next: Partial<HomeLayoutConfig>) => void) | null = null;

const snapshotOf = (cfg: HomeLayoutConfig): Snapshot =>
  structuredClone({
    order: cfg.order,
    hidden: cfg.hidden,
    labels: cfg.labels,
    hideMoments: cfg.hideMoments,
    built: cfg.built,
    youtubeSections: cfg.youtubeSections,
    custom: cfg.custom,
  });

const undo = () => {
  const previous = undoStack.pop();
  if (previous) writeConfig?.(previous);
};

const resetLayout = () =>
  saveConfig?.({ order: [], hidden: [], labels: {}, hideMoments: true });

const toggleHidden = (shelf: ShelfElement) => {
  if (!config) return;
  const key = keyOf(shelf);
  if (key === 'moment') {
    saveConfig?.({ hideMoments: !config.hideMoments });
    return;
  }
  const hidden = config.hidden.includes(key)
    ? config.hidden.filter((k) => k !== key)
    : [...config.hidden, key];
  saveConfig?.({ hidden, labels: { ...config.labels, [key]: labelOf(shelf) } });
};

const createBar = () => {
  hint = document.createElement('p');
  hint.className = 'phl-hint';
  hint.textContent = t('plugins.home-layout.hint');

  fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'phl-fab';
  fab.hidden = true;
  fab.addEventListener('click', () =>
    editing ? stopEditing() : startEditing(),
  );
  // placeFab puts it in the top bar once the bar exists

  syncBar();
};

// Whether a point is on the eye at the right end of the mini card. The mini
// card is the shelf's ::before, centred with translate(-50%, -50%), so its
// edges come from its computed position and size.
const onEye = (shelf: ShelfElement, x: number, y: number) => {
  const box = shelf.getBoundingClientRect();
  const card = getComputedStyle(shelf, '::before');
  const centreX = box.left + parseFloat(card.left);
  const centreY = box.top + parseFloat(card.top);
  const halfWidth = parseFloat(card.width) / 2;
  const right = centreX + halfWidth - EYE_INSET;
  const half = EYE_SIZE / 2;
  return (
    x >= right - EYE_SIZE &&
    x <= right &&
    y >= centreY - half &&
    y <= centreY + half
  );
};

// Name shown in the mini card
const cardLabel = (shelf: ShelfElement) => {
  const custom = customSection(shelf);
  if (custom) return sectionLabel(custom);
  return keyOf(shelf) === 'similar-to'
    ? t('plugins.home-layout.similar-to-artist', {
        artist: shelfTitle(shelf.data!),
      })
    : shelfTitle(shelf.data!);
};

// YouTube's own shelves on the home page right now, one per key, for the
// builder's "From YouTube" list (moments are handled by their own setting)
const youtubeShelves = () => {
  const contents = homeContents();
  if (!contents) return [];
  const seen = new Map<string, string>();
  for (const el of shelvesIn(contents)) {
    if (customId(el)) continue;
    const key = keyOf(el);
    if (key === 'moment' || seen.has(key)) continue;
    seen.set(key, labelOf(el));
  }
  return [...seen].map(([key, label]) => ({ key, label }));
};

// What Home shows, top to bottom, for the builder's "Your sections": the
// chosen sections, or (before anything is chosen) what's on screen
const sectionRows = (): SectionRow[] => {
  if (!config) return [];
  const cfg = config;
  const youtube = youtubeShelves();
  const natural = new Map(youtube.map((s, i) => [s.key, i]));
  const youtubeLabel = new Map(youtube.map((s) => [s.key, s.label]));

  const keys = cfg.built
    ? [...cfg.custom.map((s) => s.id), ...cfg.youtubeSections]
    : youtube.map((s) => s.key).filter((key) => !isHidden(key, cfg));

  return keys
    .map((key, index) => {
      const custom = cfg.custom.find((s) => s.id === key);
      const row: SectionRow = custom
        ? {
            key,
            label: sectionLabel(custom),
            source:
              custom.type === 'playlists' || custom.type === 'recent-albums'
                ? 'library'
                : 'artist',
          }
        : {
            key,
            label: youtubeLabel.get(key) ?? cfg.labels[key] ?? key,
            source: 'youtube',
          };
      const rank = rankOf(key, natural.get(key) ?? 5000 + index, cfg);
      return { row, rank, index };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row);
};

const editableShelfAt = (event: Event) => {
  if (!editing) return null;
  const el = (event.target as HTMLElement).closest?.(
    `[${EDITING_ATTR}] > [${KIND_ATTR}]`,
  );
  return el && isShelf(el) ? el : null;
};

// While editing, clicks never reach the shelf's tiles; the eye hides or
// shows the shelf
const onClick = (event: MouseEvent) => {
  const shelf = editableShelfAt(event);
  if (!shelf) return;
  event.preventDefault();
  event.stopPropagation();
  if (onEye(shelf, event.clientX, event.clientY)) toggleHidden(shelf);
};

// Highlight the eye (and show a pointer) while hovering it
let eyeHover: ShelfElement | null = null;
const onPointerMove = (event: PointerEvent) => {
  const shelf = editableShelfAt(event);
  const next =
    shelf && onEye(shelf, event.clientX, event.clientY) ? shelf : null;
  if (next === eyeHover) return;
  eyeHover?.removeAttribute(EYE_HOVER_ATTR);
  next?.setAttribute(EYE_HOVER_ATTR, '');
  eyeHover = next;
};

const onKeyDown = (event: KeyboardEvent) => {
  if (!editing) return;
  if (event.key === 'Escape') stopEditing();

  // ⌘Z / Ctrl+Z undoes the last layout change (not while typing a search)
  const typing = (event.target as HTMLElement).closest?.('input, textarea');
  if (
    !typing &&
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'z'
  ) {
    event.preventDefault();
    undo();
  }
};

// --- Dragging -------------------------------------------------------------

// Shelves top to bottom as currently displayed
const displayed = (contents: HTMLElement) =>
  shelvesIn(contents)
    .map((el, index) => ({ el, index, order: Number(el.style.order) || 0 }))
    .sort((a, b) => a.order - b.order || a.index - b.index)
    .map(({ el }) => el);

const shelfFromEvent = (event: Event) => {
  const el = (event.target as HTMLElement).closest?.(
    `[${EDITING_ATTR}] > [${KIND_ATTR}]`,
  );
  return el && isShelf(el) ? el : null;
};

// Marker left where the dragged shelf came from, and the shelf that was
// below it (null = it was last), so the marker can stay in that gap
let origin: HTMLElement | null = null;
let originNext: ShelfElement | null = null;
// Last shelf the pointer entered during this drag
let lastOver: ShelfElement | null = null;

// Number shelves 0, 2, 4… so the origin marker fits in the odd slot
const renumber = (list: ShelfElement[]) => {
  list.forEach((el, i) => {
    el.style.order = String(i * 2);
  });
  if (!origin || !dragging) return;

  const draggedAt = list.indexOf(dragging);
  const nextAt = originNext ? list.indexOf(originNext) : list.length;
  // Hide the marker while the shelf is still in its original spot
  origin.hidden = nextAt === draggedAt + 1;
  const nextOrder = nextAt * 2;
  origin.style.order = String(nextOrder - 1);
};

const onDragStart = (event: DragEvent) => {
  if (!editing) return;
  const shelf = shelfFromEvent(event);
  const contents = shelf?.parentElement;
  if (!shelf || !contents) return;

  const list = displayed(contents);
  dragging = shelf;
  lastOver = shelf;
  originNext = list[list.indexOf(shelf) + 1] ?? null;
  shelf.setAttribute(DRAGGING_ATTR, '');
  shelf.setAttribute(DROP_LABEL_ATTR, t('plugins.home-layout.drop-here'));

  origin = document.createElement('div');
  origin.className = 'phl-origin';
  origin.textContent = t('plugins.home-layout.moved-from', {
    shelf: labelOf(shelf),
  });
  contents.append(origin);
  renumber(list);

  // Drag a small card rather than a picture of the whole shelf
  dragImage = document.createElement('div');
  dragImage.className = 'phl-drag-image';
  dragImage.textContent = labelOf(shelf);
  document.body.append(dragImage);
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', '');
    event.dataTransfer.setDragImage(dragImage, 24, 32);
  }
};

const onDragOver = (event: DragEvent) => {
  if (!dragging) return;
  // Accept the drop anywhere (gaps between cards included), so letting go
  // never silently cancels the move
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

  const contents = dragging.parentElement;
  const over = shelfFromEvent(event);
  if (!contents || !over || over.parentElement !== contents) return;

  // Act once per shelf entered. Without this, swapping two shelves of
  // different heights can leave the pointer over the same shelf again and
  // they'd flip back and forth.
  if (over === lastOver) return;
  lastOver = over;
  if (over === dragging) return;

  // Live preview: as soon as the pointer enters another shelf, jump past it
  // (above it when dragging up, below it when dragging down)
  const current = displayed(contents);
  const movingDown = current.indexOf(dragging) < current.indexOf(over);
  const list = current.filter((el) => el !== dragging);
  const target = list.indexOf(over);
  list.splice(movingDown ? target + 1 : target, 0, dragging);
  renumber(list);
};

const onDrop = (event: DragEvent) => {
  if (!dragging || !config) return;
  event.preventDefault();

  const contents = dragging.parentElement;
  if (!contents) return;

  // Every key on the page in its new position, then saved keys for shelves
  // that aren't on the page today
  const keys = [...new Set(displayed(contents).map((el) => keyOf(el)))];
  const present = new Set(keys);
  saveConfig?.({
    order: [...keys, ...config.order.filter((key) => !present.has(key))],
  });
};

const onDragEnd = () => {
  if (!dragging) return;
  dragging.removeAttribute(DRAGGING_ATTR);
  dragging.removeAttribute(DROP_LABEL_ATTR);
  dragging = null;
  lastOver = null;
  originNext = null;
  origin?.remove();
  origin = null;
  dragImage?.remove();
  dragImage = null;
  // Re-apply the saved order: the new one after a drop, or the old one if
  // the drag was cancelled
  schedule();
};

// --- Debug dump -----------------------------------------------------------

const dump = () => {
  dumpTimer = null;
  const contents = homeContents();
  if (!config?.debugDump || !contents || !sendDump) return;

  const shelves = shelvesIn(contents).map((el, index) => ({
    index,
    key: keyOf(el),
    kind: customId(el) ? 'custom' : shelfKind(el.data!),
    tag: el.tagName.toLowerCase(),
    data: clean(el.data),
  }));
  if (shelves.length === 0) return;

  const json = JSON.stringify({ url: location.href, shelves }, null, 2);
  if (json === lastDump) return;
  lastDump = json;
  sendDump(json);
};

const onMutation = () => {
  schedule();

  // Shelves load in batches as you scroll, so dump once things settle
  if (config?.debugDump) {
    if (dumpTimer) clearTimeout(dumpTimer);
    dumpTimer = setTimeout(dump, 1500);
  }
};

// --- Plugin ---------------------------------------------------------------

const LISTENERS = [
  ['click', onClick, true],
  ['keydown', onKeyDown, false],
  ['pointermove', onPointerMove, false],
  ['dragstart', onDragStart, false],
  ['dragover', onDragOver, false],
  ['drop', onDrop, false],
  ['dragend', onDragEnd, false],
] as const;

export const renderer = createRenderer<unknown, HomeLayoutConfig>({
  async start(ctx) {
    sendDump = (json) => {
      ctx.ipc.invoke('home-layout:dump', json).catch(() => {});
    };
    writeConfig = (next) => {
      // Apply straight away rather than waiting for the round trip
      if (config) config = { ...config, ...next };
      schedule();
      builder?.render();
      Promise.resolve(ctx.setConfig(next)).catch(() => {});
    };
    saveConfig = (next) => {
      if (config) {
        undoStack.push(snapshotOf(config));
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      }
      writeConfig?.(next);
    };
    config = await ctx.getConfig();

    sheet = new CSSStyleSheet();
    sheet.replaceSync(style);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

    createBar();
    builder = createBuilder({
      getConfig: () => config,
      sections: sectionRows,
      youtubeShelves,
      save: (next) => saveConfig?.(next),
      onDone: stopEditing,
      onReset: resetLayout,
      onUndo: undo,
      canUndo: () => undoStack.length > 0,
    });
    window.addEventListener('resize', placeFab);
    for (const [type, listener, capture] of LISTENERS) {
      document.addEventListener(type, listener as EventListener, capture);
    }

    observer = new MutationObserver(onMutation);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    apply();
    dump();
  },

  onConfigChange(newConfig) {
    config = newConfig;
    lastDump = '';
    schedule();
    builder?.render();
    dump();
  },

  stop() {
    observer?.disconnect();
    observer = null;
    onDragEnd();
    editing = false;
    eyeHover = null;
    for (const [type, listener, capture] of LISTENERS) {
      document.removeEventListener(type, listener as EventListener, capture);
    }
    hint?.remove();
    hint = null;
    fab?.remove();
    fab = null;
    builder?.destroy();
    builder = null;
    removeCustomShelves();
    clearCustomCache();
    clearSourceCache();
    window.removeEventListener('resize', placeFab);

    if (dumpTimer) clearTimeout(dumpTimer);
    dumpTimer = null;
    lastDump = '';
    sendDump = null;
    saveConfig = null;
    writeConfig = null;
    undoStack = [];
    config = null;

    if (sheet) {
      const own = sheet;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== own,
      );
      sheet = null;
    }

    const attrs = [
      HIDDEN_ATTR,
      MUTED_ATTR,
      EYE_HOVER_ATTR,
      SHELF_LABEL_ATTR,
      KIND_ATTR,
      LAYOUT_ATTR,
      HEADER_ATTR,
      EDITING_ATTR,
      PANEL_OPEN_ATTR,
    ];
    for (const el of document.querySelectorAll<HTMLElement>(
      attrs.map((a) => `[${a}]`).join(','),
    )) {
      for (const a of attrs) el.removeAttribute(a);
      el.style.order = '';
      el.draggable = false;
    }
  },
});
