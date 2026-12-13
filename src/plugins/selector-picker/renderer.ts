import { t } from '@/i18n';
import { createRenderer } from '@/utils';

import {
  compareSpecificity,
  formatSpecificity,
  specificityOf,
  splitSelectorList,
  type Specificity,
} from './specificity';
import style from './style.css?inline';
import {
  filterForKey,
  STYLE_FILTERS,
  styleLines,
  type StyleFilter,
  type StyleLine,
} from './styles';

import type { SelectorPickerConfig } from './types';

type Candidate = {
  selector: string;
  specificity: Specificity;
  order: number;
  rule: CSSStyleRule;
};
type Pick = { selector: string; specificity: Specificity | null };

const COPIED_FEEDBACK_MS = 3000;
// Unpinned styles per page; ← and → page through the rest
const STYLES_PER_PAGE = 20;

// Skipped: selectors that style a pseudo-element rather than the element,
// and ones that only apply while hovered or pressed (the picker hovers everything)
const IGNORED_SELECTOR =
  /::|:(?:before|after|first-line|first-letter|hover|active)\b/i;

const BLOCKED_EVENTS = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
];

const state = {
  active: false,
  mouse: { x: 0, y: 0 },
  overUi: false,
  hovered: null as Element | null,
  selected: null as Element | null,
  // Elements climbed up from with ↑, so ↓ can go back the same way
  trail: [] as Element[],
  pick: null as Pick | null,
  candidates: [] as Candidate[],
  sheetCount: -1,
  unreadable: 0,
  frame: 0,
  copiedTimer: null as ReturnType<typeof setTimeout> | null,
  showStyles: false,
  pinnedStyles: [] as string[],
  styleLines: [] as StyleLine[],
  stylePage: 0,
  styleFilter: null as StyleFilter | null,
};

// Selector → specificity, or null if it's invalid or ignored
const selectorCache = new Map<string, Specificity | null>();

let ui: {
  root: HTMLDivElement;
  button: HTMLButtonElement;
  highlight: HTMLDivElement;
  tooltip: HTMLDivElement;
  selector: HTMLElement;
  meta: HTMLDivElement;
  styles: HTMLDivElement;
  notes: HTMLDivElement;
  hint: HTMLDivElement;
  hintKeys: HTMLDivElement;
  copied: HTMLDivElement;
} | null = null;
let uiSheet: CSSStyleSheet | null = null;
let cursorSheet: CSSStyleSheet | null = null;
let copyText: ((text: string) => Promise<unknown>) | null = null;
let loadConfig: (() => Promise<void>) | null = null;

/* ---------- Finding the selector ---------- */

const checkSelector = (selector: string) => {
  let result = selectorCache.get(selector);
  if (result !== undefined) return result;

  result = null;
  if (!IGNORED_SELECTOR.test(selector)) {
    try {
      document.documentElement.matches(selector);
      result = specificityOf(selector);
    } catch {
      // Not a selector this browser understands
    }
  }
  selectorCache.set(selector, result);
  return result;
};

const pageSheets = () =>
  [...document.styleSheets, ...document.adoptedStyleSheets].filter(
    (sheet) => sheet !== uiSheet && sheet !== cursorSheet,
  );

// Every selector currently in play, strongest first (later rules win ties)
const collectCandidates = () => {
  const candidates: Candidate[] = [];
  let order = 0;
  let unreadable = 0;

  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        if (rule.style.length === 0) continue;
        for (const selector of splitSelectorList(rule.selectorText)) {
          const specificity = checkSelector(selector);
          if (specificity) {
            candidates.push({ selector, specificity, order, rule });
          }
        }
        order++;
      } else if (rule instanceof CSSMediaRule) {
        if (window.matchMedia(rule.conditionText).matches) walk(rule.cssRules);
      } else if (rule instanceof CSSSupportsRule) {
        if (CSS.supports(rule.conditionText)) walk(rule.cssRules);
      } else if (rule instanceof CSSGroupingRule) {
        // @layer, @container, @scope
        walk(rule.cssRules);
      }
    }
  };

  const sheets = pageSheets();
  for (const sheet of sheets) {
    if (sheet.disabled) continue;
    if (sheet.media.length && !window.matchMedia(sheet.media.mediaText).matches)
      continue;

    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      unreadable++; // Cross-origin
      continue;
    }
    walk(rules);
  }

  candidates.sort(
    (a, b) =>
      compareSpecificity(b.specificity, a.specificity) || b.order - a.order,
  );

  state.candidates = candidates;
  state.unreadable = unreadable;
  state.sheetCount = sheets.length;
};

const generatedSelector = (el: Element) => {
  if (el.id) return `${el.localName}#${CSS.escape(el.id)}`;
  const classes = Array.from(el.classList)
    .map((c) => `.${CSS.escape(c)}`)
    .join('');
  return el.localName + classes;
};

const pickFor = (el: Element): Pick => {
  if (pageSheets().length !== state.sheetCount) collectCandidates();

  for (const candidate of state.candidates) {
    if (el.matches(candidate.selector)) {
      return {
        selector: candidate.selector,
        specificity: candidate.specificity,
      };
    }
  }
  return { selector: generatedSelector(el), specificity: null };
};

// Properties set on the element by matching rules or its inline style
// (custom properties left out; YouTube Music sets hundreds)
const declaredProperties = (el: Element) => {
  const properties = new Set<string>();
  const seen = new Set<CSSStyleRule>();

  for (const { rule, selector } of state.candidates) {
    if (seen.has(rule) || !el.matches(selector)) continue;
    seen.add(rule);
    for (const property of Array.from(rule.style)) {
      if (!property.startsWith('--')) properties.add(property);
    }
  }
  if (el instanceof HTMLElement || el instanceof SVGElement) {
    for (const property of Array.from(el.style)) {
      if (!property.startsWith('--')) properties.add(property);
    }
  }
  return [...properties].sort();
};

/* ---------- Tooltip and highlight ---------- */

const unpinnedLines = () => {
  const filter = state.styleFilter && STYLE_FILTERS[state.styleFilter].test;
  return state.styleLines.filter(
    (line) => !line.pinned && (!filter || filter.test(line.property)),
  );
};

const pageCount = () =>
  Math.max(1, Math.ceil(unpinnedLines().length / STYLES_PER_PAGE));

const styleRow = (line: StyleLine) => {
  const property = document.createElement('span');
  property.className = line.pinned ? 'psp-property psp-pinned' : 'psp-property';
  property.textContent = line.property;

  const value = document.createElement('span');
  value.className = 'psp-value';
  if (line.isColour) {
    const swatch = document.createElement('span');
    swatch.className = 'psp-swatch';
    swatch.style.background = line.value;
    value.append(swatch);
  }
  value.append(line.value || '—');
  return [property, value];
};

// Pinned rows stay on every page; the rest are split into pages
const renderStyles = () => {
  if (!ui) return;
  ui.styles.replaceChildren();
  ui.styles.hidden = !state.showStyles;
  if (!state.showStyles) return;

  const heading = div('psp-styles-heading');
  heading.textContent = t('plugins.selector-picker.styles-heading');
  ui.styles.append(heading, filterLegend());

  const pinned = state.styleLines.filter((line) => line.pinned);
  const rest = unpinnedLines();
  if (!pinned.length && !rest.length) {
    const empty = div('psp-styles-footer');
    empty.textContent = t(
      state.styleFilter
        ? 'plugins.selector-picker.styles-empty-filtered'
        : 'plugins.selector-picker.styles-empty',
    );
    ui.styles.append(empty);
    return;
  }

  for (const line of pinned) ui.styles.append(...styleRow(line));
  if (pinned.length && rest.length) ui.styles.append(div('psp-styles-divider'));

  const first = state.stylePage * STYLES_PER_PAGE;
  for (const line of rest.slice(first, first + STYLES_PER_PAGE)) {
    ui.styles.append(...styleRow(line));
  }

  const pages = pageCount();
  if (pages > 1) {
    const footer = div('psp-styles-footer psp-keys');
    footer.append(
      keysItem(
        t('plugins.selector-picker.styles-page', {
          page: state.stylePage + 1,
          pages,
        }),
        keycap(arrowIcon('left')),
        keycap(arrowIcon('right')),
      ),
    );
    ui.styles.append(footer);
  }
};

const fillStyles = (el: Element) => {
  state.styleLines = state.showStyles
    ? styleLines(el, declaredProperties(el), state.pinnedStyles)
    : [];
  state.stylePage = 0;
  renderStyles();
};

const toggleFilter = (filter: StyleFilter) => {
  if (!state.showStyles) return;
  state.styleFilter = state.styleFilter === filter ? null : filter;
  state.stylePage = 0;
  renderStyles();
  render();
};

const changePage = (delta: number) => {
  const pages = pageCount();
  if (!state.showStyles || pages <= 1) return;
  state.stylePage = (state.stylePage + delta + pages) % pages;
  renderStyles();
  render();
};

const showHint = () => {
  if (!ui) return;
  ui.hintKeys.hidden = false;
  ui.copied.hidden = true;
};

const showCopied = () => {
  if (!ui) return;
  ui.hintKeys.hidden = true;
  ui.copied.hidden = false;

  if (state.copiedTimer) clearTimeout(state.copiedTimer);
  state.copiedTimer = setTimeout(() => {
    state.copiedTimer = null;
    showHint();
    render();
  }, COPIED_FEEDBACK_MS);
  render();
};

const fillTooltip = (el: Element, pick: Pick) => {
  if (!ui) return;

  ui.selector.textContent = pick.selector;
  ui.meta.textContent = pick.specificity
    ? `${formatSpecificity(pick.specificity)} · <${el.localName}>`
    : `${t('plugins.selector-picker.generated')} · <${el.localName}>`;

  const notes: string[] = [];
  if (el instanceof HTMLElement) {
    const inline = Array.from(el.style).filter((p) => !p.startsWith('--'));
    if (inline.length) {
      notes.push(
        t('plugins.selector-picker.inline-style', {
          properties: inline.slice(0, 4).join(', '),
        }),
      );
    }
  }
  if (el.getRootNode() instanceof ShadowRoot) {
    notes.push(t('plugins.selector-picker.shadow-dom'));
  }
  if (state.unreadable) {
    notes.push(
      t('plugins.selector-picker.unreadable', { count: state.unreadable }),
    );
  }
  ui.notes.textContent = notes.join('\n');
  ui.notes.hidden = notes.length === 0;

  fillStyles(el);
};

const render = () => {
  if (!ui) return;
  const { highlight, tooltip } = ui;
  const el = state.selected;

  if (!state.active || state.overUi || !el || !el.isConnected) {
    highlight.hidden = true;
    tooltip.hidden = true;
    return;
  }

  const rect = el.getBoundingClientRect();
  highlight.style.left = `${rect.left}px`;
  highlight.style.top = `${rect.top}px`;
  highlight.style.width = `${rect.width}px`;
  highlight.style.height = `${rect.height}px`;
  highlight.hidden = false;
  tooltip.hidden = false;

  // Sit beside the pointer, flipping sides near the window edges
  const gap = 16;
  const margin = 8;
  const { x, y } = state.mouse;
  let left = x + gap;
  let top = y + gap;
  if (left + tooltip.offsetWidth > window.innerWidth - margin) {
    left = Math.max(margin, x - gap - tooltip.offsetWidth);
  }
  if (top + tooltip.offsetHeight > window.innerHeight - margin) {
    top = Math.max(margin, y - gap - tooltip.offsetHeight);
  }
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
};

/* ---------- Selection ---------- */

const select = (el: Element) => {
  state.selected = el;
  state.pick = pickFor(el);
  fillTooltip(el, state.pick);
  render();
};

const parentOf = (el: Element) => {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
};

const firstChildOf = (el: Element) => {
  const children = Array.from(el.children).filter(
    (child) => !ui?.root.contains(child),
  );
  return (
    children.find((child) => child.getClientRects().length > 0) ??
    children[0] ??
    null
  );
};

const moveUp = () => {
  const el = state.selected;
  const parent = el && parentOf(el);
  if (!el || !parent) return;
  state.trail.push(el);
  select(parent);
};

const moveDown = () => {
  const el = state.selected;
  if (!el) return;
  const child = state.trail.pop() ?? firstChildOf(el);
  if (child) select(child);
};

const isPickerUi = (target: EventTarget | null) =>
  target instanceof Node && !!ui?.root.contains(target);

const elementAt = (x: number, y: number) => {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
};

const update = () => {
  state.frame = 0;
  const under = elementAt(state.mouse.x, state.mouse.y);
  state.overUi = isPickerUi(under);

  // A new element under the pointer resets any ↑/↓ traversal
  if (under && !state.overUi && under !== state.hovered) {
    state.hovered = under;
    state.trail = [];
    select(under);
  } else {
    render();
  }
};

const scheduleUpdate = () => {
  if (!state.frame) state.frame = requestAnimationFrame(update);
};

const copyPick = async () => {
  if (!state.pick || !copyText) return;
  await copyText(state.pick.selector);
  showCopied();
};

/* ---------- Events (only while picking) ---------- */

const onMouseMove = (event: MouseEvent) => {
  state.mouse = { x: event.clientX, y: event.clientY };
  scheduleUpdate();
};

// Stop clicks reaching the page while picking; a click copies instead
const onBlockedEvent = (event: Event) => {
  if (isPickerUi(event.target)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.type === 'click') void copyPick();
};

const onKeyDown = (event: KeyboardEvent) => {
  const isCopy =
    (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c';
  const plainKey = !event.metaKey && !event.ctrlKey && !event.altKey;

  if (event.key === 'ArrowUp') moveUp();
  else if (event.key === 'ArrowDown') moveDown();
  else if (event.key === 'ArrowLeft') changePage(-1);
  else if (event.key === 'ArrowRight') changePage(1);
  else if (plainKey && filterForKey(event.key)) {
    toggleFilter(filterForKey(event.key) as StyleFilter);
  } else if (event.key === 'Escape') setActive(false);
  else if (isCopy) void copyPick();
  else return;

  event.preventDefault();
  event.stopImmediatePropagation();
};

// Backup for ⌘C when the app menu handles the shortcut before the page sees it
const onCopy = (event: ClipboardEvent) => {
  if (!state.pick || !event.clipboardData) return;
  event.clipboardData.setData('text/plain', state.pick.selector);
  event.preventDefault();
  showCopied();
};

const listeners: [string, EventListener, AddEventListenerOptions][] = [
  ['mousemove', onMouseMove as EventListener, { capture: true, passive: true }],
  ['scroll', scheduleUpdate, { capture: true, passive: true }],
  ['resize', scheduleUpdate, { passive: true }],
  ['keydown', onKeyDown as EventListener, { capture: true }],
  ['copy', onCopy as EventListener, { capture: true }],
  ...BLOCKED_EVENTS.map(
    (type): [string, EventListener, AddEventListenerOptions] => [
      type,
      onBlockedEvent,
      { capture: true },
    ],
  ),
];

const setActive = (active: boolean) => {
  if (!ui || state.active === active) return;
  state.active = active;
  ui.button.setAttribute('aria-pressed', String(active));

  if (active) {
    state.sheetCount = -1; // Re-read stylesheets each time picking starts
    // config.json edits (like pinned styles) don't notify plugins, so re-read
    void loadConfig?.();
    for (const [type, listener, options] of listeners) {
      window.addEventListener(type, listener, options);
    }
    if (cursorSheet) {
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        cursorSheet,
      ];
    }
    showHint();
  } else {
    for (const [type, listener, options] of listeners) {
      window.removeEventListener(type, listener, options);
    }
    if (cursorSheet) {
      const sheet = cursorSheet;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== sheet,
      );
    }
    if (state.frame) cancelAnimationFrame(state.frame);
    if (state.copiedTimer) clearTimeout(state.copiedTimer);
    state.frame = 0;
    state.copiedTimer = null;
    state.hovered = null;
    state.selected = null;
    state.trail = [];
    state.pick = null;
    state.styleFilter = null;
  }
  render();
};

/* ---------- Building the UI ---------- */

// Built with DOM calls because YouTube Music blocks innerHTML (Trusted Types)
// Built with DOM calls because YouTube Music blocks innerHTML (Trusted Types)
const svgIcon = (paths: string[]) => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
};

// Three corners of a selection box, and a pointer in the fourth
const pickerIcon = () =>
  svgIcon([
    'M9 3H5a2 2 0 0 0-2 2v4',
    'M15 3h4a2 2 0 0 1 2 2v4',
    'M3 15v4a2 2 0 0 0 2 2h4',
    'M12 12l3 9 2-4 4-2z',
  ]);

const ARROWS = {
  up: ['M12 19V5', 'M5 12l7-7 7 7'],
  down: ['M12 5v14', 'M19 12l-7 7-7-7'],
  left: ['M19 12H5', 'M12 19l-7-7 7-7'],
  right: ['M5 12h14', 'M12 5l7 7-7 7'],
};
const arrowIcon = (direction: keyof typeof ARROWS) =>
  svgIcon(ARROWS[direction]);

const checkIcon = () => svgIcon(['M20 6 9 17l-5-5']);

const div = (className: string) => {
  const el = document.createElement('div');
  el.className = className;
  return el;
};

const keycap = (content: string | SVGElement) => {
  const key = document.createElement('kbd');
  key.className = 'psp-key';
  key.append(content);
  return key;
};

// Keycaps followed by a label, e.g. [↑] parent
const keysItem = (label: string, ...keys: HTMLElement[]) => {
  const item = document.createElement('span');
  item.className = 'psp-keys-item';
  const text = document.createElement('span');
  text.textContent = label;
  item.append(...keys, text);
  return item;
};

const filterLegend = () => {
  const legend = div('psp-filters psp-keys');
  for (const filter of Object.keys(STYLE_FILTERS) as StyleFilter[]) {
    const item = keysItem(
      t(`plugins.selector-picker.filters.${filter}`),
      keycap(STYLE_FILTERS[filter].key.toUpperCase()),
    );
    if (state.styleFilter === filter) item.classList.add('psp-filter-active');
    legend.append(item);
  }
  return legend;
};

const createUi = () => {
  const root = div('psp-root');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'psp-button';
  button.title = t('plugins.selector-picker.button');
  button.setAttribute('aria-label', t('plugins.selector-picker.button'));
  button.setAttribute('aria-pressed', 'false');
  button.append(pickerIcon());
  button.addEventListener('click', () => setActive(!state.active));

  const highlight = div('psp-highlight');
  const tooltip = div('psp-tooltip');
  const selector = document.createElement('code');
  selector.className = 'psp-selector';
  const meta = div('psp-meta');
  const styles = div('psp-styles');
  const notes = div('psp-note');
  notes.style.whiteSpace = 'pre-line';
  const hint = div('psp-hint');
  const hintKeys = div('psp-keys');
  hintKeys.append(
    keysItem(t('plugins.selector-picker.hint.parent'), keycap(arrowIcon('up'))),
    keysItem(
      t('plugins.selector-picker.hint.child'),
      keycap(arrowIcon('down')),
    ),
    keysItem(
      t('plugins.selector-picker.hint.copy'),
      keycap(t('plugins.selector-picker.hint.click')),
      keycap('⌘C'),
    ),
    keysItem(t('plugins.selector-picker.hint.stop'), keycap('Esc')),
  );
  const copied = div('psp-copied');
  copied.append(checkIcon(), t('plugins.selector-picker.copied'));
  copied.hidden = true;
  hint.append(hintKeys, copied);
  highlight.hidden = true;
  tooltip.hidden = true;
  styles.hidden = true;
  tooltip.append(selector, meta, styles, notes, hint);

  root.append(button, highlight, tooltip);
  (document.body ?? document.documentElement).append(root);

  return {
    root,
    button,
    highlight,
    tooltip,
    selector,
    meta,
    styles,
    notes,
    hint,
    hintKeys,
    copied,
  };
};

const applyConfig = (config: Partial<SelectorPickerConfig>) => {
  state.showStyles = config.showStyles === true;
  state.pinnedStyles = Array.isArray(config.pinnedStyles)
    ? config.pinnedStyles.filter((p): p is string => typeof p === 'string')
    : [];
  if (state.selected && state.pick) {
    fillTooltip(state.selected, state.pick);
    render();
  }
};

export const renderer = createRenderer<unknown, SelectorPickerConfig>({
  async start(ctx) {
    copyText = (text) => ctx.ipc.invoke('selector-picker:copy', text);

    uiSheet = new CSSStyleSheet();
    uiSheet.replaceSync(style);
    cursorSheet = new CSSStyleSheet();
    cursorSheet.replaceSync(
      '* { cursor: crosshair !important; } .psp-button { cursor: pointer !important; }',
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, uiSheet];

    ui = createUi();
    loadConfig = async () => applyConfig(await ctx.getConfig());
    await loadConfig();
  },

  onConfigChange(config) {
    applyConfig(config);
  },

  stop() {
    setActive(false);
    ui?.root.remove();
    ui = null;

    if (uiSheet) {
      const sheet = uiSheet;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== sheet,
      );
    }
    uiSheet = null;
    cursorSheet = null;
    copyText = null;
    loadConfig = null;
    state.candidates = [];
    selectorCache.clear();
  },
});
