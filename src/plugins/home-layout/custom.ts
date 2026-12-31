// Custom sections on Home: real ytmusic-carousel-shelf-renderer elements,
// added to the home page's #contents (a plain div, safe to add to) and given
// shelf data built from YouTube Music's API, so they render like YouTube's
// own shelves.

import { t } from '@/i18n';

import { sectionItems, toCarousel, type CarouselData } from './sources';

import type { CustomSection } from './types';

export const SECTION_ID_ATTR = 'data-pear-section-id';
// Read by the Custom Order plugin, to find "Your playlists"
const SECTION_TYPE_ATTR = 'data-pear-section-type';

type CustomElement = HTMLElement & { data?: CarouselData };

// Refetch after this long (e.g. new albums in your history)
const CACHE_MS = 10 * 60 * 1000;

const cache = new Map<
  string,
  { at: number; data: Promise<CarouselData | null> }
>();

export const sectionLabel = (section: CustomSection) => {
  switch (section.type) {
    case 'playlists':
      return t('plugins.home-layout.sections.playlists');
    case 'recent-albums':
      return t('plugins.home-layout.sections.recent-albums');
    case 'similar-artists':
      return t('plugins.home-layout.sections.similar-artists', {
        artist: section.artistName,
      });
    case 'artist-mixes':
      return t('plugins.home-layout.sections.artist-mixes', {
        artist: section.artistName,
      });
  }
};

const load = (section: CustomSection) => {
  const cached = cache.get(section.id);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.data;

  const data = sectionItems(section)
    .then((items) =>
      items.length > 0 ? toCarousel(sectionLabel(section), items) : null,
    )
    .catch((error: unknown) => {
      console.warn('[home-layout] could not load section', section, error);
      cache.delete(section.id);
      return null;
    });
  cache.set(section.id, { at: Date.now(), data });
  return data;
};

// Make #contents hold exactly one element per custom section. `onLoaded`
// runs when a section's data arrives, so the layout can be re-applied.
export const syncCustomShelves = (
  contents: HTMLElement,
  sections: CustomSection[],
  onLoaded: () => void,
) => {
  const wanted = new Map(sections.map((s) => [s.id, s]));

  for (const el of contents.querySelectorAll<CustomElement>(
    `:scope > [${SECTION_ID_ATTR}]`,
  )) {
    if (!wanted.has(el.getAttribute(SECTION_ID_ATTR)!)) el.remove();
  }

  for (const section of sections) {
    if (contents.querySelector(`:scope > [${SECTION_ID_ATTR}="${section.id}"]`))
      continue;

    const el = document.createElement(
      'ytmusic-carousel-shelf-renderer',
    ) as CustomElement;
    // Same classes as YouTube's own home shelves, so its CSS applies
    el.className = 'style-scope ytmusic-section-list-renderer fullbleed';
    el.setAttribute(SECTION_ID_ATTR, section.id);
    el.setAttribute(SECTION_TYPE_ATTR, section.type);
    contents.append(el);

    load(section).then(
      (data) => {
        if (!el.isConnected) return;
        if (data) el.data = data;
        else el.setAttribute('data-pear-section-empty', '');
        onLoaded();
      },
      () => {},
    );
  }
};

export const removeCustomShelves = () => {
  for (const el of document.querySelectorAll(`[${SECTION_ID_ATTR}]`)) {
    el.remove();
  }
};

export const clearCustomCache = () => cache.clear();
