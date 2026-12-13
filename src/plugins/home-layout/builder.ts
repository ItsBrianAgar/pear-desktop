// "Build your home page" panel. Slides in from the right while editing and
// takes its room from the page (the renderer narrows the home page by the
// panel's width), rather than floating over it.

import { t } from '@/i18n';

import { sectionLabel } from './custom';
import { searchArtists, type ArtistResult } from './sources';

import type { CustomSection, HomeLayoutConfig } from './types';

export type SectionRow = { key: string; label: string; source: Source };
type Source = 'youtube' | 'library' | 'artist';
type Shelf = { key: string; label: string };

type BuilderOptions = {
  getConfig: () => HomeLayoutConfig | null;
  // What Home shows, top to bottom (chosen sections, or what's on screen
  // before anything has been chosen)
  sections: () => SectionRow[];
  // YouTube's shelves on the home page right now, shown or not
  youtubeShelves: () => Shelf[];
  save: (next: Partial<HomeLayoutConfig>) => void;
  onDone: () => void;
  onReset: () => void;
  onUndo: () => void;
  canUndo: () => boolean;
};

const SEARCH_DELAY_MS = 300;

const GRIP =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M9 5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm0 7a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm-1.5 8.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM18 5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm-1.5 8.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM18 19a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z"/></svg>';
const ICON_ADD =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z"/></svg>';
const ICON_REMOVE =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M5 11h14v2H5v-2Z"/></svg>';
const ICON_UNDO =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8Z"/></svg>';
const ICON_CHECK =
  '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z"/></svg>';

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const iconButton = (icon: string, label: string, className: string) => {
  const node = el('button', className);
  node.type = 'button';
  node.innerHTML = icon;
  node.title = label;
  node.setAttribute('aria-label', label);
  return node;
};

export const createBuilder = ({
  getConfig,
  sections,
  youtubeShelves,
  save,
  onDone,
  onReset,
  onUndo,
  canUndo,
}: BuilderOptions) => {
  const root = el('aside', 'phl-builder');
  root.setAttribute('aria-label', t('plugins.home-layout.builder.title'));
  root.inert = true;

  let isOpen = false;
  let query = '';
  let results: ArtistResult[] = [];
  let searchState: 'idle' | 'loading' | 'error' = 'idle';
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchToken = 0;

  // --- Changes --------------------------------------------------------------

  // The first change switches Home to "only my sections", starting from what
  // is on screen, so nothing disappears unexpectedly
  const ensureBuilt = (cfg: HomeLayoutConfig): Partial<HomeLayoutConfig> => {
    if (cfg.built) return {};
    const shown = sections().filter((s) => s.source === 'youtube');
    return {
      built: true,
      youtubeSections: shown.map((s) => s.key),
      labels: {
        ...cfg.labels,
        ...Object.fromEntries(shown.map((s) => [s.key, s.label])),
      },
    };
  };

  const addCustom = (added: CustomSection[]) => {
    const cfg = getConfig();
    if (!cfg) return;
    const existing = new Set(cfg.custom.map((s) => s.id));
    const fresh = added.filter((s) => !existing.has(s.id));
    if (fresh.length === 0) return;
    // New sections go to the top so they're easy to spot
    save({
      ...ensureBuilt(cfg),
      custom: [...cfg.custom, ...fresh],
      order: [...fresh.map((s) => s.id), ...cfg.order],
    });
  };

  const addYoutube = (shelf: Shelf) => {
    const cfg = getConfig();
    if (!cfg) return;
    const base = ensureBuilt(cfg);
    const current = base.youtubeSections ?? cfg.youtubeSections;
    if (current.includes(shelf.key)) return;
    save({
      ...base,
      youtubeSections: [...current, shelf.key],
      labels: { ...(base.labels ?? cfg.labels), [shelf.key]: shelf.label },
    });
  };

  const remove = (key: string) => {
    const cfg = getConfig();
    if (!cfg) return;
    const base = ensureBuilt(cfg);
    save({
      ...base,
      custom: cfg.custom.filter((s) => s.id !== key),
      youtubeSections: (base.youtubeSections ?? cfg.youtubeSections).filter(
        (k) => k !== key,
      ),
      order: cfg.order.filter((k) => k !== key),
    });
  };

  // Same order list the page's drag-to-reorder uses
  const saveOrder = (keys: string[]) => {
    const cfg = getConfig();
    if (!cfg) return;
    const moved = new Set(keys);
    save({ order: [...keys, ...cfg.order.filter((k) => !moved.has(k))] });
  };

  const runSearch = () => {
    const token = ++searchToken;
    if (!query.trim()) {
      results = [];
      searchState = 'idle';
      render();
      return;
    }
    searchState = 'loading';
    render();
    searchArtists(query.trim())
      .then((found) => {
        if (token !== searchToken) return;
        results = found;
        searchState = 'idle';
        render();
      })
      .catch(() => {
        if (token !== searchToken) return;
        searchState = 'error';
        render();
      });
  };

  // --- Drag to reorder "Your sections" -------------------------------------

  let draggingRow: HTMLElement | null = null;
  let lastOverRow: HTMLElement | null = null;

  const listDragStart = (event: DragEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '.phl-b-row',
    );
    if (!row?.draggable) return;
    draggingRow = row;
    lastOverRow = row;
    row.setAttribute('data-dragging', '');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', '');
    }
  };

  const listDragOver = (event: DragEvent) => {
    if (!draggingRow) return;
    event.preventDefault();
    const over = (event.target as HTMLElement).closest<HTMLElement>(
      '.phl-b-row',
    );
    if (
      !over ||
      over === lastOverRow ||
      over.parentElement !== draggingRow.parentElement
    )
      return;
    lastOverRow = over;
    if (over === draggingRow) return;
    // Jump past the row as soon as the pointer enters it, like the page does
    const rows = [...over.parentElement!.children];
    const movingDown = rows.indexOf(draggingRow) < rows.indexOf(over);
    if (movingDown) over.after(draggingRow);
    else over.before(draggingRow);
  };

  const listDragEnd = () => {
    if (!draggingRow) return;
    const list = draggingRow.parentElement;
    draggingRow.removeAttribute('data-dragging');
    draggingRow = null;
    lastOverRow = null;
    if (!list) return;
    saveOrder(
      [...list.querySelectorAll<HTMLElement>('.phl-b-row')].map(
        (row) => row.dataset.key!,
      ),
    );
  };

  // --- Rendering ------------------------------------------------------------

  let undoButton: HTMLButtonElement | null = null;

  const header = () => {
    const head = el('header', 'phl-b-head');
    head.append(
      el('h2', 'phl-b-title', t('plugins.home-layout.builder.title')),
    );

    undoButton = iconButton(
      ICON_UNDO,
      `${t('plugins.home-layout.undo')} (⌘Z)`,
      'phl-b-icon',
    );
    undoButton.addEventListener('click', onUndo);

    const reset = el('button', 'phl-b-pill', t('plugins.home-layout.reset'));
    reset.type = 'button';
    reset.addEventListener('click', onReset);

    const done = iconButton(
      ICON_CHECK,
      t('plugins.home-layout.done'),
      'phl-b-icon phl-b-icon-primary',
    );
    done.addEventListener('click', onDone);

    const actions = el('div', 'phl-b-actions');
    actions.append(undoButton, reset, done);
    head.append(actions);
    return head;
  };

  const group = (title: string, help?: string) => {
    const section = el('section', 'phl-b-group');
    section.append(el('h3', 'phl-b-heading', title));
    if (help) section.append(el('p', 'phl-b-help', help));
    return section;
  };

  const yourSections = () => {
    const section = group(
      t('plugins.home-layout.builder.yours'),
      t('plugins.home-layout.builder.yours-help'),
    );
    const rows = sections();
    if (rows.length === 0) {
      section.append(
        el('p', 'phl-b-help', t('plugins.home-layout.builder.none-yet')),
      );
      return section;
    }

    const list = el('ol', 'phl-b-list');
    for (const item of rows) {
      const row = el('li', 'phl-b-row phl-b-row-draggable');
      row.draggable = true;
      row.dataset.key = item.key;

      const grip = el('span', 'phl-b-grip');
      grip.innerHTML = GRIP;

      const text = el('span', 'phl-b-text');
      text.append(el('span', 'phl-b-label', item.label));

      const removeButton = iconButton(
        ICON_REMOVE,
        `${t('plugins.home-layout.builder.remove')}: ${item.label}`,
        'phl-b-icon',
      );
      removeButton.addEventListener('click', () => remove(item.key));

      row.append(grip, text, removeButton);
      list.append(row);
    }
    list.addEventListener('dragstart', listDragStart);
    list.addEventListener('dragover', listDragOver);
    list.addEventListener('drop', (event) => event.preventDefault());
    list.addEventListener('dragend', listDragEnd);
    section.append(list);
    return section;
  };

  const addRow = (
    label: string,
    added: boolean,
    onAdd: () => void,
    thumbnail?: string,
  ) => {
    const row = el('li', 'phl-b-row');
    if (thumbnail) {
      const img = el('img', 'phl-b-thumb');
      img.src = thumbnail;
      img.alt = '';
      row.append(img);
    }
    const text = el('span', 'phl-b-text');
    text.append(el('span', 'phl-b-label', label));
    row.append(text);

    if (added) {
      row.append(
        el('span', 'phl-b-added', t('plugins.home-layout.builder.added')),
      );
    } else {
      const add = iconButton(
        ICON_ADD,
        `${t('plugins.home-layout.builder.add')}: ${label}`,
        'phl-b-icon',
      );
      add.addEventListener('click', onAdd);
      row.append(add);
    }
    return row;
  };

  const shownKeys = () => new Set(sections().map((s) => s.key));

  const library = () => {
    const section = group(t('plugins.home-layout.builder.from-library'));
    const shown = shownKeys();
    const list = el('ul', 'phl-b-list');
    const options: CustomSection[] = [
      { id: 'playlists', type: 'playlists' },
      { id: 'recent-albums', type: 'recent-albums' },
    ];
    for (const option of options) {
      list.append(
        addRow(sectionLabel(option), shown.has(option.id), () =>
          addCustom([option]),
        ),
      );
    }
    section.append(list);
    return section;
  };

  const similarTo = () => {
    const section = group(
      t('plugins.home-layout.builder.similar-to'),
      t('plugins.home-layout.builder.similar-help'),
    );

    const input = el('input', 'phl-b-search');
    input.type = 'search';
    input.placeholder = t('plugins.home-layout.builder.search-artist');
    input.value = query;
    input.addEventListener('input', () => {
      query = input.value;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, SEARCH_DELAY_MS);
    });
    section.append(input);

    const status =
      searchState === 'loading'
        ? 'searching'
        : searchState === 'error'
          ? 'search-failed'
          : query.trim() && results.length === 0
            ? 'no-results'
            : null;
    if (status) {
      section.append(
        el('p', 'phl-b-help', t(`plugins.home-layout.builder.${status}`)),
      );
    }

    if (results.length > 0) {
      const shown = shownKeys();
      const list = el('ul', 'phl-b-list');
      for (const artist of results) {
        const pair: CustomSection[] = [
          {
            id: `similar-artists:${artist.id}`,
            type: 'similar-artists',
            artistId: artist.id,
            artistName: artist.name,
          },
          {
            id: `artist-mixes:${artist.id}`,
            type: 'artist-mixes',
            artistId: artist.id,
            artistName: artist.name,
          },
        ];
        list.append(
          addRow(
            artist.name,
            pair.every((s) => shown.has(s.id)),
            () => addCustom(pair),
            artist.thumbnail,
          ),
        );
      }
      section.append(list);
    }
    return section;
  };

  const fromYoutube = () => {
    const section = group(t('plugins.home-layout.builder.from-youtube'));
    const shown = shownKeys();
    const available = youtubeShelves().filter((s) => !shown.has(s.key));
    if (available.length === 0) {
      section.append(
        el('p', 'phl-b-help', t('plugins.home-layout.builder.all-added')),
      );
      return section;
    }
    const list = el('ul', 'phl-b-list');
    for (const shelf of available) {
      list.append(addRow(shelf.label, false, () => addYoutube(shelf)));
    }
    section.append(list);
    return section;
  };

  const footer = (cfg: HomeLayoutConfig) => {
    const foot = el('footer', 'phl-b-foot');
    foot.append(
      el(
        'p',
        'phl-b-help',
        t(
          cfg.built
            ? 'plugins.home-layout.builder.built-on'
            : 'plugins.home-layout.builder.built-off',
        ),
      ),
    );
    if (cfg.built) {
      const off = el(
        'button',
        'phl-b-pill',
        t('plugins.home-layout.builder.show-everything'),
      );
      off.type = 'button';
      off.addEventListener('click', () => save({ built: false }));
      foot.append(off);
    }
    return foot;
  };

  function render() {
    if (undoButton) undoButton.disabled = !canUndo();
    const cfg = getConfig();
    // Don't rebuild under a drag in progress
    if (!cfg || !isOpen || draggingRow) return;
    const searching =
      document.activeElement?.classList.contains('phl-b-search');
    const scroll = body.scrollTop;

    body.replaceChildren(
      yourSections(),
      library(),
      similarTo(),
      fromYoutube(),
      footer(cfg),
    );
    body.scrollTop = scroll;

    if (searching) {
      const input = body.querySelector<HTMLInputElement>('.phl-b-search');
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  }

  const body = el('div', 'phl-b-body');
  root.append(header(), body);
  document.body.append(root);

  return {
    root,
    render,
    open() {
      if (isOpen) return;
      isOpen = true;
      root.inert = false;
      root.setAttribute('data-open', '');
      render();
    },
    close() {
      if (!isOpen) return;
      isOpen = false;
      root.inert = true;
      root.removeAttribute('data-open');
    },
    get isOpen() {
      return isOpen;
    },
    destroy() {
      if (searchTimer) clearTimeout(searchTimer);
      root.remove();
    },
  };
};
