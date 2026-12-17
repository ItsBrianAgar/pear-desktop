import { t } from '@/i18n';
import { createPlugin } from '@/utils';

import style from './style.css?inline';

import type { MusicPlayerAppElement } from '@/types/music-player-app-element';

// Drag the song in the player bar onto a playlist in the sidebar or a
// library grid to add it there. Liked Music likes the song instead.

const MIME = 'application/x-pear-video-id';
// The song's picture and title/artist in the player bar
const SOURCE =
  'ytmusic-player-bar .middle-controls :is(.thumbnail-image-wrapper, .content-info-wrapper)';
// Sidebar playlists and playlist cards (Library, Home)
const TARGET = 'ytmusic-guide-entry-renderer, ytmusic-two-row-item-renderer';
const DRAGGING = 'pear-song-dragging';
const OVER = 'pear-drop-over';
const LIKED_MUSIC = 'LM';
// Playlists that can't take songs: Episodes for Later
const NOT_DROPPABLE = new Set(['SE']);
const TOAST_MS = 2500;

type Runs = { runs?: { text?: string }[] };
type RendererData = {
  navigationEndpoint?: { browseEndpoint?: { browseId?: string } };
  formattedTitle?: Runs;
  title?: Runs;
  subtitle?: Runs;
};
type RendererElement = Element & { data?: RendererData };
type Playlist = { id: string; title: string };
type Video = { id: string; title: string };
type EditResponse = { status?: string; actions?: unknown };

let styleSheet: CSSStyleSheet | null = null;
let over: Element | null = null;
let toastEl: HTMLElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

const app = () => document.querySelector<MusicPlayerAppElement>('ytmusic-app');

const currentVideo = (): Video | null => {
  const player = document.querySelector('#movie_player') as
    | (Element & { getVideoData?: () => { video_id?: string; title?: string } })
    | null;
  const data = player?.getVideoData?.();
  return data?.video_id ? { id: data.video_id, title: data.title ?? '' } : null;
};

// The playlist a sidebar entry or card opens, if a song can go in it
const playlistOf = (el: Element | null): Playlist | null => {
  const data = (el as RendererElement | null)?.data;
  const browseId = data?.navigationEndpoint?.browseEndpoint?.browseId;
  if (!browseId?.startsWith('VL')) return null;

  const id = browseId.slice(2);
  if (NOT_DROPPABLE.has(id)) return null;

  const runs = (data?.formattedTitle ?? data?.title)?.runs ?? [];
  return { id, title: runs.map((run) => run.text ?? '').join('') };
};

const targetAt = (event: Event) =>
  (event.target as Element | null)?.closest?.(TARGET) ?? null;

// pending: a spinner, and it stays up until the add is settled
// done: a green check; error: just the message
type ToastState = 'pending' | 'done' | 'error';

const SVG = 'http://www.w3.org/2000/svg';

// Built from elements, not an HTML string: YTM only allows trusted HTML
const makeToast = () => {
  const el = document.createElement('div');
  el.className = 'pear-song-toast';

  const icon = document.createElement('span');
  icon.className = 'pear-song-toast-icon';
  const check = document.createElementNS(SVG, 'svg');
  check.setAttribute('viewBox', '0 0 18 18');
  const tick = document.createElementNS(SVG, 'path');
  tick.setAttribute('d', 'M5 9.5l2.5 2.5L13 6.5');
  check.append(tick);
  icon.append(check);

  const text = document.createElement('span');
  text.className = 'pear-song-toast-text';

  el.append(icon, text);
  document.body.append(el);
  return el;
};

const toast = (message: string, state: ToastState = 'done') => {
  toastEl ??= makeToast();
  toastEl.dataset.state = state;
  const text = toastEl.querySelector('.pear-song-toast-text');
  if (text) text.textContent = message;
  toastEl.classList.add('show');

  clearTimeout(toastTimer);
  if (state !== 'pending') {
    toastTimer = setTimeout(() => toastEl?.classList.remove('show'), TOAST_MS);
  }
};

// First bit of text in YTM's reply, e.g. why a song couldn't be added
const firstText = (value: unknown): string | null => {
  if (!value || typeof value !== 'object') return null;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'text' && typeof child === 'string' && child.trim()) {
      return child;
    }
    const found = firstText(child);
    if (found) return found;
  }
  return null;
};

// "26 tracks" -> "27 tracks" ("1 track" -> "2 tracks"), or back with -1
const COUNT = /(\d[\d,]*)(\s+)(\w+?)(s?)\b/;
const bump = (text: string, by: number) =>
  text.replace(
    COUNT,
    (_, count: string, gap: string, noun: string, _plural: string) => {
      const next = Math.max(0, Number(count.replace(/,/g, '')) + by);
      return `${next.toLocaleString('en-US')}${gap}${noun}${next === 1 ? '' : 's'}`;
    },
  );

// YTM doesn't update a playlist card's track count after an add, so bump it
// on every card of that playlist that's showing. The run is changed in place
// so YTM's stored copy of the page is right too (e.g. going back to it); the
// card gets a new subtitle object so it redraws.
const bumpCount = (playlistId: string, by: number) => {
  const cards = document.querySelectorAll<RendererElement>(
    'ytmusic-two-row-item-renderer',
  );
  for (const card of cards) {
    const data = card.data;
    const runs = data?.subtitle?.runs;
    if (
      !data ||
      !runs ||
      data.navigationEndpoint?.browseEndpoint?.browseId !== `VL${playlistId}`
    ) {
      continue;
    }

    const i = runs.findIndex((run) => COUNT.test(run.text ?? ''));
    if (i < 0) continue;

    runs[i] = { ...runs[i], text: bump(runs[i].text ?? '', by) };
    card.data = { ...data, subtitle: { ...data.subtitle, runs: [...runs] } };
  }
};

const like = async (video: Video) => {
  const playing = currentVideo()?.id === video.id;
  const buttons = document.querySelector(
    'ytmusic-player-bar ytmusic-like-button-renderer',
  );

  if (playing && buttons?.getAttribute('like-status') === 'LIKE') {
    toast(t('plugins.drag-to-playlist.toast.already-liked'), 'error');
    return;
  }

  // Through the player bar's own button when it's still this song, so the
  // thumb lights up too
  const likeButton = buttons?.querySelector<HTMLButtonElement>(
    '.like-button-wrapper button',
  );
  toast(t('plugins.drag-to-playlist.toast.added', { playlist: 'Liked Music' }));
  if (playing && likeButton) {
    likeButton.click();
  } else {
    await app()?.networkManager.fetch('/like/like?prettyPrint=false', {
      target: { videoId: video.id },
    });
  }
};

const add = async (video: Video, playlist: Playlist) => {
  if (playlist.id === LIKED_MUSIC) return like(video);

  // YouTube takes about a second to reply: say it's on its way straight
  // away, then confirm (and update the track count) once it's in
  toast(
    t('plugins.drag-to-playlist.toast.adding', { playlist: playlist.title }),
    'pending',
  );

  const failed = t('plugins.drag-to-playlist.toast.failed', {
    playlist: playlist.title,
  });
  try {
    const response = await app()?.networkManager.fetch<
      EditResponse,
      { playlistId: string; actions: unknown[] }
    >('/browse/edit_playlist?prettyPrint=false', {
      playlistId: playlist.id,
      actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: video.id }],
    });

    if (response?.status?.includes('SUCCEEDED')) {
      bumpCount(playlist.id, 1);
      toast(
        t('plugins.drag-to-playlist.toast.added', { playlist: playlist.title }),
      );
      return;
    }

    // e.g. the song is already in it: show YTM's own message
    toast(firstText(response?.actions) ?? failed, 'error');
  } catch {
    toast(failed, 'error');
  }
};

let dragged: Video | null = null;
let picture: HTMLElement | null = null;

// A see-through picture stands in for the browser's own drag picture, which
// is a flat snapshot and can't blur what's behind it. Made in start(): this
// file also loads in the main process, where there's no Image.
const BLANK_GIF =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
let blank: HTMLImageElement | null = null;

const highlight = (target: Element | null) => {
  if (target === over) return;
  over?.classList.remove(OVER);
  target?.classList.add(OVER);
  over = target;
};

const finish = () => {
  document.documentElement.classList.remove(DRAGGING);
  highlight(null);
  picture?.remove();
  picture = null;
  dragged = null;
};

const follow = (event: DragEvent) => {
  // The last drag event can come with 0, 0
  if (!picture || (event.clientX === 0 && event.clientY === 0)) return;
  picture.style.left = `${event.clientX}px`;
  picture.style.top = `${event.clientY}px`;
  picture.style.visibility = '';
};

// What follows the cursor: a frosted pill with the song's picture and title
const dragPicture = (video: Video) => {
  const pill = document.createElement('div');
  pill.className = 'pear-song-drag-picture';

  const src = document.querySelector<HTMLImageElement>(
    'ytmusic-player-bar .thumbnail-image-wrapper img',
  )?.src;
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    pill.append(img);
  }

  const title = document.createElement('span');
  title.textContent = video.title;
  pill.append(title);

  document.body.append(pill);
  return pill;
};

// The player bar's song info isn't draggable by default; make it so just
// before a drag could start
const onPointerDown = (event: PointerEvent) => {
  (event.target as Element | null)
    ?.closest?.(SOURCE)
    ?.setAttribute('draggable', 'true');
};

const onDragStart = (event: DragEvent) => {
  if (!(event.target as Element | null)?.closest?.(SOURCE)) return;

  const video = currentVideo();
  if (!video || !event.dataTransfer) {
    event.preventDefault();
    return;
  }

  // Only our own data: a dropped artist/album link would otherwise navigate
  event.dataTransfer.clearData();
  event.dataTransfer.setData(MIME, video.id);
  // copy onto a playlist, "move" (a plain cursor) anywhere else
  event.dataTransfer.effectAllowed = 'copyMove';

  if (blank) event.dataTransfer.setDragImage(blank, 0, 0);
  picture?.remove();
  picture = dragPicture(video);
  follow(event);

  dragged = video;
  document.documentElement.classList.add(DRAGGING);
};

const onDragOver = (event: DragEvent) => {
  if (!event.dataTransfer?.types.includes(MIME)) return;
  follow(event);

  const target = targetAt(event);
  const droppable = playlistOf(target) ? target : null;
  highlight(droppable);

  // The whole window takes the drop, so letting go anywhere ends the drag at
  // once. A drop nowhere would otherwise be cancelled, and macOS slides the
  // (invisible) drag picture back first, holding up dragend for a second or
  // two. Off a playlist the drop does nothing and the cursor stays plain.
  event.preventDefault();
  event.dataTransfer.dropEffect = droppable ? 'copy' : 'move';
};

// Leaving the window: hide the pill, so letting go out there (where the
// slide-back can't be avoided) doesn't leave it hanging
const onDragLeave = (event: DragEvent) => {
  if (picture && !event.relatedTarget) picture.style.visibility = 'hidden';
};

const onDrop = (event: DragEvent) => {
  if (!event.dataTransfer?.types.includes(MIME)) return;

  event.preventDefault();
  event.stopPropagation();

  const playlist = playlistOf(targetAt(event));
  const video = dragged;
  finish();
  if (playlist && video) void add(video, playlist);
};

const listeners = [
  ['pointerdown', onPointerDown],
  ['dragstart', onDragStart],
  ['dragover', onDragOver],
  ['dragleave', onDragLeave],
  ['drop', onDrop],
  ['dragend', finish],
] as const;

export default createPlugin({
  name: () => t('plugins.drag-to-playlist.name'),
  description: () => t('plugins.drag-to-playlist.description'),
  restartNeeded: false,
  config: {
    enabled: true,
  },
  renderer: {
    async start() {
      blank = new Image();
      blank.src = BLANK_GIF;

      styleSheet = new CSSStyleSheet();
      await styleSheet.replace(style);
      document.adoptedStyleSheets = [
        ...document.adoptedStyleSheets,
        styleSheet,
      ];
      for (const [type, listener] of listeners) {
        document.addEventListener(type, listener as EventListener, true);
      }
    },

    stop() {
      for (const [type, listener] of listeners) {
        document.removeEventListener(type, listener as EventListener, true);
      }
      finish();
      document
        .querySelectorAll(`${SOURCE}[draggable]`)
        .forEach((el) => el.removeAttribute('draggable'));
      toastEl?.remove();
      toastEl = null;

      if (styleSheet) {
        const sheet = styleSheet;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
          (s) => s !== sheet,
        );
        styleSheet = null;
      }
    },
  },
});
