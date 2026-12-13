export type StyleLine = {
  property: string;
  value: string;
  isColour: boolean;
  pinned: boolean;
};

const isColourValue = (property: string, value: string) =>
  /(?:color|^fill|^stroke)$/.test(property) && CSS.supports('color', value);

// Custom properties are case-sensitive; everything else isn't
const normalise = (property: string) => {
  const trimmed = property.trim();
  return trimmed.startsWith('--') ? trimmed : trimmed.toLowerCase();
};

// Current (computed) values: pinned properties first, in the order given,
// then every other property set on the element by a matching rule or its
// inline style. Pinned ones are kept even when empty, so typos show up.
export const styleLines = (
  el: Element,
  declared: string[],
  pinned: string[],
): StyleLine[] => {
  const style = getComputedStyle(el);
  const pinnedList = [...new Set(pinned.map(normalise).filter(Boolean))];
  const pinnedSet = new Set(pinnedList);

  const line = (property: string, isPinned: boolean): StyleLine => {
    const value = style.getPropertyValue(property).trim();
    return {
      property,
      value,
      isColour: isColourValue(property, value),
      pinned: isPinned,
    };
  };

  return [
    ...pinnedList.map((property) => line(property, true)),
    ...declared
      .filter((property) => !pinnedSet.has(property))
      .map((property) => line(property, false))
      .filter((l) => l.value),
  ];
};

// Shortcut filters for the style list, by property name. A property can be
// in more than one (e.g. text-decoration-color is font and colour).
export const STYLE_FILTERS = {
  colour: {
    key: 'c',
    test: /color|^background(?:-image|-blend-mode)?$|^(?:fill|stroke)(?:-opacity)?$|opacity$|shadow$|filter$|blend-mode$/,
  },
  font: {
    key: 'f',
    test: /^font|^text-|^-webkit-(?:font|text)|^(?:letter|word)-spacing$|^line-height$|^white-space|^word-break$|^overflow-wrap$|^hyphens$|^(?:-webkit-)?line-clamp$/,
  },
  box: {
    key: 'b',
    test: /^(?:min-|max-)?(?:width|height|inline-size|block-size)$|^margin|^padding|^border(?!.*color)|^box-sizing$|^aspect-ratio$/,
  },
  layout: {
    key: 'l',
    test: /^(?:display|position|top|right|bottom|left|z-index|float|clear|order|visibility|isolation|contain|vertical-align|table-layout|translate|rotate|scale)$|^inset|^overflow(?!-wrap)|^flex|^grid|gap$|^justify|^align|^place|^column|^transform/,
  },
} as const;

export type StyleFilter = keyof typeof STYLE_FILTERS;

export const filterForKey = (key: string) =>
  (Object.keys(STYLE_FILTERS) as StyleFilter[]).find(
    (filter) => STYLE_FILTERS[filter].key === key.toLowerCase(),
  ) ?? null;
