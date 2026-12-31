// The artists and profiles you've added to or removed from the Library. YTM
// only puts one there if you subscribe to it, so these are kept by the app
// instead, and subscriptions are left alone.

export type Runs = { runs?: { text?: string }[] };
export type Endpoint = {
  browseEndpoint?: {
    browseId?: string;
    browseEndpointContextSupportedConfigs?: {
      browseEndpointContextMusicConfig?: { pageType?: string };
    };
  };
  likeEndpoint?: { status?: string; target?: { playlistId?: string } };
};
type Thumbnail = {
  musicThumbnailRenderer?: {
    thumbnail?: { thumbnails?: { url?: string }[] };
    thumbnailCrop?: string;
  };
};
export type MenuItem = {
  menuServiceItemRenderer?: {
    text?: Runs;
    icon?: { iconType?: string };
    pearLibrary?: Action;
  };
};
// YTM copies a menu's data before showing it; `pearMenu` tells ours apart
export type Menu = { items?: MenuItem[]; pearMenu?: number };
export type Action = 'add' | 'remove';

// A card, a row or the top search result: each keeps things elsewhere
export type EntryData = {
  navigationEndpoint?: Endpoint;
  title?: { runs?: { text?: string; navigationEndpoint?: Endpoint }[] };
  subtitle?: Runs;
  flexColumns?: {
    musicResponsiveListItemFlexColumnRenderer?: { text?: Runs };
  }[];
  thumbnail?: Thumbnail;
  thumbnailRenderer?: Thumbnail;
  menu?: { menuRenderer?: Menu };
  // Set on the ones we put on a page
  pearAdded?: boolean;
};

// What's needed to show an artist on a Library page
export type Artist = {
  id: string;
  profile: boolean;
  title: string;
  subtitle: string;
  picture?: string;
  endpoint: Endpoint;
  menu?: Menu;
};

const PROFILE_PAGE = 'MUSIC_PAGE_TYPE_USER_CHANNEL';
const CIRCLE = 'MUSIC_THUMBNAIL_CROP_CIRCLE';

const textOf = (text?: Runs) =>
  (text?.runs ?? []).map((run) => run.text ?? '').join('');

const endpointOf = (data?: EntryData) =>
  data?.navigationEndpoint ?? data?.title?.runs?.[0]?.navigationEndpoint;

export const idOf = (data?: EntryData) =>
  endpointOf(data)?.browseEndpoint?.browseId;

// An artist's or profile's id. On the Library's Artists page it has a prefix.
export const artistIdOf = (data?: EntryData) =>
  /^(?:MPLA)?(UC.+)$/.exec(idOf(data) ?? '')?.[1] ?? null;

export const artistOf = (data: EntryData): Artist | null => {
  const id = artistIdOf(data);
  const endpoint = endpointOf(data);
  if (!id || !endpoint) return null;

  const [title, subtitle] = data.flexColumns
    ? data.flexColumns.map((column) =>
        textOf(column.musicResponsiveListItemFlexColumnRenderer?.text),
      )
    : [textOf(data.title), textOf(data.subtitle)];
  const picture = (
    data.thumbnail ?? data.thumbnailRenderer
  )?.musicThumbnailRenderer?.thumbnail?.thumbnails?.at(-1)?.url;
  const config =
    endpoint.browseEndpoint?.browseEndpointContextSupportedConfigs
      ?.browseEndpointContextMusicConfig;

  return {
    id,
    profile: config?.pageType === PROFILE_PAGE,
    title,
    subtitle: subtitle ?? '',
    // A search result's picture is too small for a card
    picture: picture?.replace(/=w\d+-h\d+/, '=w544-h544'),
    endpoint,
    menu: data.menu?.menuRenderer,
  };
};

const runs = (text: string): Runs => ({ runs: [{ text }] });

const pictureOf = ({ picture }: Artist): Thumbnail => ({
  musicThumbnailRenderer: {
    thumbnail: { thumbnails: picture ? [{ url: picture }] : [] },
    thumbnailCrop: CIRCLE,
  },
});

export const cardFor = (artist: Artist) => ({
  musicTwoRowItemRenderer: {
    thumbnailRenderer: pictureOf(artist),
    aspectRatio: 'MUSIC_TWO_ROW_ITEM_THUMBNAIL_ASPECT_RATIO_SQUARE',
    title: runs(artist.title),
    subtitle: runs(artist.subtitle),
    navigationEndpoint: artist.endpoint,
    menu: { menuRenderer: artist.menu },
    pearAdded: true,
  },
});

export const rowFor = (artist: Artist) => ({
  musicResponsiveListItemRenderer: {
    thumbnail: pictureOf(artist),
    flexColumns: [artist.title, artist.subtitle].map((text) => ({
      musicResponsiveListItemFlexColumnRenderer: {
        text: runs(text),
        displayPriority:
          'MUSIC_RESPONSIVE_LIST_ITEM_COLUMN_DISPLAY_PRIORITY_HIGH',
      },
    })),
    navigationEndpoint: artist.endpoint,
    menu: { menuRenderer: artist.menu },
    pearAdded: true,
  },
});
