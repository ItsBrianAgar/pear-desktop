import { clipboard } from 'electron';

import { createBackend } from '@/utils';

export const backend = createBackend({
  start(ctx) {
    ctx.ipc.handle('selector-picker:copy', (text: string) => {
      clipboard.writeText(text);
    });
  },

  stop(ctx) {
    ctx.ipc.removeHandler('selector-picker:copy');
  },
});
