// Selector specificity as (ids, classes/attributes/pseudo-classes, types/pseudo-elements)
export type Specificity = [number, number, number];

const LEGACY_PSEUDO_ELEMENTS = new Set([
  'before',
  'after',
  'first-line',
  'first-letter',
]);
// Pseudo-classes that take the specificity of their most specific argument
const MOST_SPECIFIC_ARGUMENT = new Set([
  'is',
  'not',
  'has',
  'matches',
  '-webkit-any',
]);
const NTH_WITH_OF = new Set(['nth-child', 'nth-last-child']);

export const compareSpecificity = (a: Specificity, b: Specificity) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export const formatSpecificity = (s: Specificity) => `(${s.join(',')})`;

const isIdentChar = (ch: string) => /[\w-]/.test(ch) || ch.charCodeAt(0) > 127;

// Index just past the identifier starting at `i`
const identEnd = (text: string, i: number) => {
  while (i < text.length) {
    if (text[i] === '\\') i += 2;
    else if (isIdentChar(text[i])) i++;
    else break;
  }
  return Math.min(i, text.length);
};

// Index just past the ( or [ block that opens at `open`
const blockEnd = (text: string, open: number) => {
  const opener = text[open];
  const closer = opener === '(' ? ')' : ']';
  let depth = 0;
  let quote: string | null = null;

  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === opener) depth++;
    else if (ch === closer && --depth === 0) return i + 1;
  }
  return text.length;
};

// Split a selector list on its top-level commas
export const splitSelectorList = (text: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
};

const mostSpecific = (list: string): Specificity =>
  splitSelectorList(list)
    .map(specificityOf)
    .reduce<Specificity>(
      (max, s) => (compareSpecificity(s, max) > 0 ? s : max),
      [0, 0, 0],
    );

// Specificity of a single complex selector (no top-level commas)
export const specificityOf = (selector: string): Specificity => {
  const result: Specificity = [0, 0, 0];
  const add = (s: Specificity) => {
    result[0] += s[0];
    result[1] += s[1];
    result[2] += s[2];
  };

  let i = 0;
  while (i < selector.length) {
    const ch = selector[i];

    if (ch === '#') {
      result[0]++;
      i = identEnd(selector, i + 1);
    } else if (ch === '.') {
      result[1]++;
      i = identEnd(selector, i + 1);
    } else if (ch === '[') {
      result[1]++;
      i = blockEnd(selector, i);
    } else if (ch === ':') {
      const isElement = selector[i + 1] === ':';
      const nameStart = i + (isElement ? 2 : 1);
      const nameEnd = identEnd(selector, nameStart);
      const name = selector.slice(nameStart, nameEnd).toLowerCase();
      const hasArgs = selector[nameEnd] === '(';
      const argsEnd = hasArgs ? blockEnd(selector, nameEnd) : nameEnd;
      const args = hasArgs ? selector.slice(nameEnd + 1, argsEnd - 1) : '';
      i = argsEnd;

      if (isElement || LEGACY_PSEUDO_ELEMENTS.has(name)) {
        result[2]++;
      } else if (name === 'where') {
        // Always zero
      } else if (MOST_SPECIFIC_ARGUMENT.has(name)) {
        add(mostSpecific(args));
      } else if (NTH_WITH_OF.has(name)) {
        result[1]++;
        const of = /\sof\s/i.exec(args);
        if (of) add(mostSpecific(args.slice(of.index + of[0].length)));
      } else {
        result[1]++;
      }
    } else if (isIdentChar(ch) || ch === '\\') {
      const end = identEnd(selector, i);
      // `ns|` is a namespace prefix, not a type selector
      if (selector[end] !== '|') result[2]++;
      i = end;
    } else {
      // Combinators, whitespace, *, | and &
      i++;
    }
  }

  return result;
};
