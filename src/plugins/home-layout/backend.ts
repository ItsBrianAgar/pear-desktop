import fs from 'node:fs/promises';
import path from 'node:path';

import { app } from 'electron';

import { createBackend } from '@/utils';

// Snapshot of the home page's shelf data, used to work out how shelves and
// tiles are labelled before writing rules against them.
export const DUMP_FILE = 'home-layout-dump.json';

export const backend = createBackend({
  start(ctx) {
    ctx.ipc.handle('home-layout:dump', async (json: string) => {
      await fs.writeFile(path.join(app.getPath('userData'), DUMP_FILE), json);
    });
  },

  stop(ctx) {
    ctx.ipc.removeHandler('home-layout:dump');
  },
});
