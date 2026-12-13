// Reads YouTube Music's renderer data for home shelves and tiles.
// Field names were taken from a dump of the real home page (see backend.ts).

type Runs = { runs?: { text?: string }[] };

type BrowseEndpoint = {
  browseId?: string;
  browseEndpointContextSupportedConfigs?: {
    browseEndpointContextMusicConfig?: { pageType?: string };
  };
};

type ShelfHeader = {
  title?: Runs & {
    runs?: { navigationEndpoint?: { browseEndpoint?: BrowseEndpoint } }[];
  };
  strapline?: Runs;
  thumbnail?: unknown;
  moreContentButton?: unknown;
};

export type ShelfData = {
  header?: { musicCarouselShelfBasicHeaderRenderer?: ShelfHeader };
  contents?: TileData[];
};

export type TileData = {
  musicTwoRowItemRenderer?: {
    navigationEndpoint?: {
      browseEndpoint?: BrowseEndpoint;
      watchEndpoint?: {
        watchEndpointMusicSupportedConfigs?: {
          watchEndpointMusicConfig?: { musicVideoType?: string };
        };
      };
    };
  };
};

export type ShelfKind =
  // Seasonal/editorial picks with a tagline, e.g. "Cosy Season" / "LEAVES ARE
  // FALLING" or "Friday feeling". Strapline, but no link and no artist photo.
  | 'moment'
  // "SIMILAR TO" <artist>: strapline, artist photo, title links to the artist
  | 'similar-to'
  // Shelves whose title links to their own page (Listen again, New releases…)
  | 'linked'
  | 'other';

export type TileKind =
  | 'playlist'
  | 'album'
  | 'artist'
  | 'song'
  | 'video'
  | 'other';

const text = (runs?: Runs) =>
  runs?.runs?.map((r) => r.text ?? '').join('') ?? '';

const headerOf = (shelf: ShelfData) =>
  shelf.header?.musicCarouselShelfBasicHeaderRenderer;

export const shelfTitle = (shelf: ShelfData) => text(headerOf(shelf)?.title);

const titleBrowseEndpoint = (shelf: ShelfData) =>
  headerOf(shelf)?.title?.runs?.[0]?.navigationEndpoint?.browseEndpoint;

export const shelfKind = (shelf: ShelfData): ShelfKind => {
  const header = headerOf(shelf);
  if (!header) return 'other';

  const link = titleBrowseEndpoint(shelf);
  const linkPage =
    link?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig?.pageType;

  if (linkPage === 'MUSIC_PAGE_TYPE_ARTIST') return 'similar-to';
  if (link?.browseId) return 'linked';
  if (header.strapline && !header.thumbnail) return 'moment';
  return 'other';
};

// Survives reloads: linked shelves by where they link, similar-to shelves as
// one group (the artist rotates), anything else by its title.
export const shelfKey = (shelf: ShelfData): string => {
  const kind = shelfKind(shelf);
  if (kind === 'linked')
    return `browse:${titleBrowseEndpoint(shelf)?.browseId}`;
  if (kind === 'similar-to' || kind === 'moment') return kind;
  return `title:${shelfTitle(shelf)}`;
};

export const tileKind = (tile: TileData): TileKind => {
  const endpoint = tile.musicTwoRowItemRenderer?.navigationEndpoint;
  if (!endpoint) return 'other';

  const watch = endpoint.watchEndpoint;
  if (watch) {
    const type =
      watch.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
        ?.musicVideoType;
    // ATV = audio track with album art; OMV/UGC/OFFICIAL_SOURCE = videos
    return type === 'MUSIC_VIDEO_TYPE_ATV' ? 'song' : 'video';
  }

  switch (
    endpoint.browseEndpoint?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig?.pageType
  ) {
    case 'MUSIC_PAGE_TYPE_PLAYLIST':
      return 'playlist';
    case 'MUSIC_PAGE_TYPE_ALBUM':
      return 'album';
    case 'MUSIC_PAGE_TYPE_ARTIST':
      return 'artist';
    default:
      return 'other';
  }
};
