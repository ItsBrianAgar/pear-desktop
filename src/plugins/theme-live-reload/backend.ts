import fs from 'node:fs';

import * as config from '@/config';
import { createBackend } from '@/utils';

// How often each theme file is checked for changes
const FILE_POLL_MS = 300;
// How often the list of imported themes is checked
const LIST_POLL_MS = 1000;

type Watcher = (curr: fs.Stats, prev: fs.Stats) => void;

const watchers = new Map<string, Watcher>();
let listTimer: ReturnType<typeof setInterval> | null = null;
let notify: (() => void) | null = null;

const themeFiles = (): string[] => {
  const list = config.get('options.themes');
  return Array.isArray(list) ? list : [];
};

// Every imported theme file, joined in import order
const readThemes = async () => {
  const parts = await Promise.all(
    themeFiles().map((file) =>
      fs.promises.readFile(file, 'utf-8').catch(() => ''),
    ),
  );
  return parts.join('\n');
};

// Start watching newly imported themes and stop watching removed ones.
// Returns whether the list changed.
const syncWatchers = () => {
  const files = new Set(themeFiles());
  let changed = false;

  for (const file of files) {
    if (watchers.has(file)) continue;

    const watcher: Watcher = (curr, prev) => {
      // mtimeMs is 0 while the file doesn't exist (e.g. mid-save)
      if (curr.mtimeMs !== 0 && curr.mtimeMs !== prev.mtimeMs) notify?.();
    };
    watchers.set(file, watcher);
    fs.watchFile(file, { interval: FILE_POLL_MS }, watcher);
    changed = true;
  }

  for (const [file, watcher] of watchers) {
    if (files.has(file)) continue;
    fs.unwatchFile(file, watcher);
    watchers.delete(file);
    changed = true;
  }

  return changed;
};

export const backend = createBackend({
  start(ctx) {
    ctx.ipc.handle('theme-live-reload:get', () => readThemes());

    // Only the newest read gets sent, so quick saves can't land out of order
    let latest = 0;
    notify = () => {
      const current = ++latest;
      void readThemes().then((css) => {
        if (current !== latest || !notify) return;
        try {
          ctx.ipc.send('theme-live-reload:update', css);
        } catch {
          // Window is closing
        }
      });
    };

    syncWatchers();
    listTimer = setInterval(() => {
      if (syncWatchers()) notify?.();
    }, LIST_POLL_MS);
  },

  stop(ctx) {
    if (listTimer) clearInterval(listTimer);
    listTimer = null;
    notify = null;

    for (const [file, watcher] of watchers) fs.unwatchFile(file, watcher);
    watchers.clear();

    ctx.ipc.removeHandler('theme-live-reload:get');
  },
});
