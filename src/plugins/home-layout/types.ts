// Sections the user builds themselves, filled from YouTube Music's API
export type CustomSection =
  | { id: string; type: 'playlists' }
  | { id: string; type: 'recent-albums' }
  | {
      id: string;
      type: 'similar-artists' | 'artist-mixes';
      artistId: string;
      artistName: string;
    };

export type HomeLayoutConfig = {
  enabled: boolean;
  // Hide seasonal/editorial "moment" shelves (e.g. "Friday feeling")
  hideMoments: boolean;
  // Shelf keys (see keyOf in renderer.ts) top to bottom. Shelves not listed
  // keep their natural order below the listed ones.
  order: string[];
  // Shelf keys hidden with the eye. Moments use hideMoments instead.
  hidden: string[];
  // Display names for hidden keys, so the menu can list them
  labels: Record<string, string>;
  // "Only my sections": once on, Home shows just the YouTube shelves in
  // youtubeSections plus the custom ones, so new YouTube shelves never appear
  built: boolean;
  youtubeSections: string[];
  custom: CustomSection[];
  // Write the home page's shelf data to home-layout-dump.json in userData
  debugDump: boolean;
};
