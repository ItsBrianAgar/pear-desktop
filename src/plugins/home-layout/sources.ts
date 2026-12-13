// Fetches content for custom sections through YouTube Music's own API (the
// app's networkManager, which is already signed in).
//
// Responses are deeply nested and their exact paths shift between pages, so
// instead of walking fixed paths this collects every renderer of a given type
// and filters by what it links to (pageType / musicVideoType), the same
// signals shelves.ts uses for tiles.

import type { CustomSection } from './types';
import type { MusicPlayerAppElement } from '@/types/music-player-app-element';

type Json = Record<string, unknown>;

type BrowseEndpoint = {
  browseId?: string;
  browseEndpointContextSupportedConfigs?: {
    browseEndpointContextMusicConfig?: { pageType?: string };
  };
};

type Run = {
  text?: string;
  navigationEndpoint?: { browseEndpoint?: BrowseEndpoint };
};

type Thumbnail = { url: string; width?: number; height?: number };

export type TwoRowItem = {
  navigationEndpoint?: { browseEndpoint?: BrowseEndpoint };
  title?: { runs?: Run[] };
  subtitle?: { runs?: Run[] };
  thumbnailRenderer?: {
    musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Thumbnail[] } };
  };
  aspectRatio?: string;
  [key: string]: unknown;
};

type ListItem = {
  flexColumns?: {
    musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: Run[] } };
  }[];
  thumbnail?: {
    musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Thumbnail[] } };
  };
  navigationEndpoint?: { browseEndpoint?: BrowseEndpoint };
};

// Shelf data in the shape ytmusic-carousel-shelf-renderer expects
export type CarouselData = {
  header: {
    musicCarouselShelfBasicHeaderRenderer: {
      title: { runs: Run[] };
      headerStyle: string;
    };
  };
  contents: { musicTwoRowItemRenderer: TwoRowItem }[];
  itemSize: string;
};

export type ArtistResult = { id: string; name: string; thumbnail?: string };

const MAX_ITEMS = 20;
// The "Artists" filter on YouTube Music search
const ARTIST_SEARCH_PARAMS = 'EgWKAQIgAWoKEAkQBRAKEAMQBA%3D%3D';

const app = () => document.querySelector<MusicPlayerAppElement>('ytmusic-app');

const request = async (endpoint: string, body: Json) => {
  const ytm = app();
  if (!ytm) throw new Error('ytmusic-app not found');
  return ytm.networkManager.fetch<Json, Json>(
    `/${endpoint}?prettyPrint=false`,
    body,
  );
};

const browse = (browseId: string) => request('browse', { browseId });

// Every value stored under `key` anywhere in `value`, in document order
const collect = <T>(value: unknown, key: string, out: T[] = []): T[] => {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, key, out);
    return out;
  }
  for (const [k, child] of Object.entries(value)) {
    if (k === key) out.push(child as T);
    else collect(child, key, out);
  }
  return out;
};

const pageTypeOf = (endpoint?: BrowseEndpoint) =>
  endpoint?.browseEndpointContextSupportedConfigs
    ?.browseEndpointContextMusicConfig?.pageType;

const itemPageType = (item: TwoRowItem) =>
  pageTypeOf(item.navigationEndpoint?.browseEndpoint);

// Thumbnails in lists are tiny (60px); ask for a tile-sized one instead
const largeThumbnail = (url: string) =>
  url.replace(/=w\d+-h\d+/, '=w544-h544').replace(/\/s\d+\//, '/s544/');

const carousel = (title: string, items: TwoRowItem[]): CarouselData => ({
  header: {
    musicCarouselShelfBasicHeaderRenderer: {
      title: { runs: [{ text: title }] },
      headerStyle: 'MUSIC_CAROUSEL_SHELF_BASIC_HEADER_STYLE_DEFAULT',
    },
  },
  contents: items
    .slice(0, MAX_ITEMS)
    .map((item) => ({ musicTwoRowItemRenderer: item })),
  itemSize: 'COLLECTION_STYLE_ITEM_SIZE_MEDIUM',
});

// --- Sources --------------------------------------------------------------

// Your library playlists (skips the "New playlist" tile, which isn't a link
// to a playlist page)
const playlists = async () => {
  const response = await browse('FEmusic_liked_playlists');
  return collect<TwoRowItem>(response, 'musicTwoRowItemRenderer').filter(
    (item) => itemPageType(item) === 'MUSIC_PAGE_TYPE_PLAYLIST',
  );
};

// Albums of the songs in your listening history, most recent first
const recentAlbums = async () => {
  const response = await browse('FEmusic_history');
  const seen = new Set<string>();
  const albums: TwoRowItem[] = [];

  for (const song of collect<ListItem>(
    response,
    'musicResponsiveListItemRenderer',
  )) {
    const runs = (song.flexColumns ?? []).flatMap(
      (column) =>
        column.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [],
    );
    const album = runs.find(
      (run) =>
        pageTypeOf(run.navigationEndpoint?.browseEndpoint) ===
        'MUSIC_PAGE_TYPE_ALBUM',
    );
    const albumId = album?.navigationEndpoint?.browseEndpoint?.browseId;
    if (!album || !albumId || seen.has(albumId)) continue;
    seen.add(albumId);

    const artist = runs.find(
      (run) =>
        pageTypeOf(run.navigationEndpoint?.browseEndpoint) ===
        'MUSIC_PAGE_TYPE_ARTIST',
    );
    const thumbnails =
      song.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
    const thumb = thumbnails.at(-1)?.url;
    const navigationEndpoint = {
      browseEndpoint: album.navigationEndpoint!.browseEndpoint!,
    };

    albums.push({
      navigationEndpoint,
      title: { runs: [{ text: album.text, navigationEndpoint }] },
      subtitle: { runs: artist ? [{ text: artist.text }] : [] },
      aspectRatio: 'MUSIC_TWO_ROW_ITEM_THUMBNAIL_ASPECT_RATIO_SQUARE',
      thumbnailRenderer: {
        musicThumbnailRenderer: {
          thumbnail: {
            thumbnails: thumb
              ? [{ url: largeThumbnail(thumb), width: 544, height: 544 }]
              : [],
          },
        },
      },
    });
    if (albums.length >= MAX_ITEMS) break;
  }
  return albums;
};

// An artist page's carousels: the first whose tiles are all artists is
// "Fans might also like"; the first of playlists is "Featured on" & co.
const artistCarousels = async (artistId: string) => {
  const response = await browse(artistId);
  const rows = collect<{
    contents?: { musicTwoRowItemRenderer?: TwoRowItem }[];
  }>(response, 'musicCarouselShelfRenderer').map((row) =>
    (row.contents ?? [])
      .map((c) => c.musicTwoRowItemRenderer)
      .filter((item): item is TwoRowItem => !!item),
  );
  const allOf = (row: TwoRowItem[], pageType: string) =>
    row.length > 0 && row.every((item) => itemPageType(item) === pageType);

  return {
    similar: rows.find((row) => allOf(row, 'MUSIC_PAGE_TYPE_ARTIST')) ?? [],
    mixes: rows.find((row) => allOf(row, 'MUSIC_PAGE_TYPE_PLAYLIST')) ?? [],
  };
};

// Both artist rows come from one page, so share the request
const artistCache = new Map<
  string,
  Promise<Awaited<ReturnType<typeof artistCarousels>>>
>();
const artistRows = (artistId: string) => {
  let rows = artistCache.get(artistId);
  if (!rows) {
    rows = artistCarousels(artistId);
    artistCache.set(artistId, rows);
    rows.catch(() => artistCache.delete(artistId));
  }
  return rows;
};

export const sectionItems = async (section: CustomSection) => {
  switch (section.type) {
    case 'playlists':
      return playlists();
    case 'recent-albums':
      return recentAlbums();
    case 'similar-artists':
      return (await artistRows(section.artistId)).similar;
    case 'artist-mixes':
      return (await artistRows(section.artistId)).mixes;
  }
};

export const toCarousel = carousel;

export const clearSourceCache = () => artistCache.clear();

// Artists matching a search, for the "Similar to…" picker
export const searchArtists = async (query: string): Promise<ArtistResult[]> => {
  const response = await request('search', {
    query,
    params: ARTIST_SEARCH_PARAMS,
  });
  const seen = new Set<string>();
  const results: ArtistResult[] = [];

  for (const item of collect<ListItem>(
    response,
    'musicResponsiveListItemRenderer',
  )) {
    const endpoint = item.navigationEndpoint?.browseEndpoint;
    if (
      pageTypeOf(endpoint) !== 'MUSIC_PAGE_TYPE_ARTIST' ||
      !endpoint?.browseId
    )
      continue;
    if (seen.has(endpoint.browseId)) continue;
    seen.add(endpoint.browseId);

    const name =
      item.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text
        ?.runs?.[0]?.text ?? '';
    const thumbnail =
      item.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.[0]?.url;
    results.push({ id: endpoint.browseId, name, thumbnail });
    if (results.length >= 8) break;
  }
  return results;
};
