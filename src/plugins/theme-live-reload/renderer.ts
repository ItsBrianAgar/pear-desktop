import { createRenderer } from '@/utils';

// Adopted stylesheets cascade after every stylesheet in the page, so the
// theme wins ties with YouTube Music's own CSS. It's moved back to the end
// if another plugin adopts a sheet after it.
const KEEP_LAST_MS = 1000;

let sheet: CSSStyleSheet | null = null;
let keepLastTimer: ReturnType<typeof setInterval> | null = null;

const keepLast = () => {
  if (!sheet || document.adoptedStyleSheets.at(-1) === sheet) return;
  const own = sheet;
  document.adoptedStyleSheets = [
    ...document.adoptedStyleSheets.filter((s) => s !== own),
    own,
  ];
};

const apply = (css: string) => {
  if (!sheet) return;
  // Swapping the whole sheet means deleted rules disappear too
  sheet.replaceSync(css);
  keepLast();
};

export const renderer = createRenderer({
  async start(ctx) {
    sheet = new CSSStyleSheet();
    keepLast();
    keepLastTimer = setInterval(keepLast, KEEP_LAST_MS);

    ctx.ipc.on('theme-live-reload:update', (css: string) => apply(css));
    apply((await ctx.ipc.invoke('theme-live-reload:get')) as string);
  },

  stop(ctx) {
    ctx.ipc.removeAllListeners('theme-live-reload:update');

    if (keepLastTimer) clearInterval(keepLastTimer);
    keepLastTimer = null;

    if (sheet) {
      const own = sheet;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (s) => s !== own,
      );
    }
    sheet = null;
  },
});
