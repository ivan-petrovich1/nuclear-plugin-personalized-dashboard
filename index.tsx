import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AlbumRef,
  ArtistRef,
  ArtworkSet,
  CustomViewComponent,
  CustomWidgetComponent,
  DashboardProvider,
  NuclearPlugin,
  NuclearPluginAPI,
  Playlist,
  PlaylistIndexEntry,
  PlaylistItem,
  PlaylistProvider,
  PlaylistRef,
  QueueItem,
  Track,
} from '@nuclearplayer/plugin-sdk';

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

const PLUGIN_ID = 'nuclear-plugin-personalized-dashboard';
const PLUGIN_PROVIDER_ID = 'personalized-dashboard';
const PLAYLIST_PROVIDER_ID = 'personalized-dashboard-playlists';
const VIEW_ID = 'for-you';
const WIDGET_ID = 'personalized-dashboard-actions';

const ROOT_ID = 'nuclear-personalized-dashboard-root';
const STYLE_ID = 'nuclear-personalized-dashboard-styles';
const TOAST_ID = 'nuclear-personalized-dashboard-toast';
const SVG_NS = 'http://www.w3.org/2000/svg';

const FEED_STALE_MS = 20 * 60 * 1000;
const FEED_CACHE_VERSION = 2;
const STATS_TICK_MS = 5000;
const STATS_SAVE_DEBOUNCE_MS = 12_000;
const MAX_PLAYLISTS_TO_SCAN = 8;
const MAX_FORGOTTEN_GEM_PLAYLISTS = 12;
const MAX_TRACKS_PER_ARTIST_PER_PLAYLIST = 12;

const SETTING_IDS = {
  HOME_DISPLAY_MODE: 'homeDisplayMode',
  SHELF_LAYOUT: 'shelfLayout',
  CUSTOM_SEED_ARTISTS: 'customSeedArtists',
  ENDLESS_RADIO: 'endlessRadioEnabled',
  SHOW_QUICK_ACTIONS: 'showQuickActions',
  ACTIONS_PANEL: 'actionsPanel',
  STATS_JSON: 'statsJson',
  FEED_CACHE_JSON: 'feedCacheJson',
} as const;

type HomeDisplayMode = 'replace' | 'above' | 'sidebar-only';
type ShelfLayoutMode = 'grid' | 'carousel';

type PluginConfig = {
  homeDisplayMode: HomeDisplayMode;
  shelfLayout: ShelfLayoutMode;
  customSeedArtists: string;
  endlessRadioEnabled: boolean;
  showQuickActions: boolean;
};

const DEFAULT_CONFIG: PluginConfig = {
  homeDisplayMode: 'replace',
  shelfLayout: 'grid',
  customSeedArtists: '',
  endlessRadioEnabled: false,
  showQuickActions: true,
};

type ArtistStat = {
  name: string;
  plays: number;
  seconds: number;
};

type TrackStat = {
  key: string;
  title: string;
  artist: string;
  coverUrl?: string;
  plays: number;
  seconds: number;
};

type ListeningStats = {
  totalSeconds: number;
  totalPlays: number;
  artistStats: Record<string, ArtistStat>;
  trackStats: Record<string, TrackStat>;
  hourBuckets: number[];
  activeDays: string[];
};

type ListeningPersona = {
  title: string;
  icon: IconName;
  subtitle: string;
};

type PersonalizedTrackItem = {
  track: Track;
  reason: string;
  seedArtist: string;
};

type PersonalizedArtistCard = {
  id: string;
  name: string;
  imageUrl?: string;
  reason: string;
};

type PersonalizedAlbumCard = {
  id: string;
  title: string;
  artistName: string;
  coverUrl?: string;
  releaseDate?: string;
  recordType?: string;
};

type PersonalizedMixCard = {
  id: string;
  title: string;
  pictureUrl?: string;
  trackCount: number;
  seedArtist: string;
};

type ArtistSeedShelf = {
  seedArtist: string;
  seedImageUrl?: string;
  tracks: Track[];
};

type PersonalizedFeedData = {
  seedArtists: string[];
  recommendedTracks: PersonalizedTrackItem[];
  artistShelves: ArtistSeedShelf[];
  similarArtists: PersonalizedArtistCard[];
  albums: PersonalizedAlbumCard[];
  mixes: PersonalizedMixCard[];
  updatedAtMs: number;
};

type SeedProfile = {
  seedArtists: string[];
  knownTrackKeys: Set<string>;
  overplayedKeys: Set<string>;
  signature: string;
};

type DeezerArtistSearchItem = {
  id: number;
  name: string;
  nb_fan?: number;
  nb_album?: number;
  picture_medium?: string;
  picture_big?: string;
};

type DeezerTrackItem = {
  id: number;
  title?: string;
  duration?: number;
  position?: number;
  time_add?: number;
  link?: string;
  artist?: {
    id?: number;
    name?: string;
    picture_medium?: string;
    picture_big?: string;
  };
  album?: {
    id?: number;
    title?: string;
    cover_medium?: string;
    cover_big?: string;
  };
};

type DeezerRelatedArtist = {
  id: number;
  name?: string;
  picture_medium?: string;
  picture_big?: string;
  nb_fan?: number;
};

type DeezerAlbumItem = {
  id: number;
  title?: string;
  cover_medium?: string;
  cover_big?: string;
  release_date?: string;
  record_type?: string;
};

type DeezerPlaylistSearchItem = {
  id: number;
  title?: string;
  nb_tracks?: number;
  picture_medium?: string;
  picture_big?: string;
};

type ItunesSearchResult = {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  releaseDate?: string;
};

type SeedFetchBundle = {
  seedArtist: string;
  seedImageUrl?: string;
  radioTracks: Track[];
  discoveryTracks: Track[];
  relatedArtists: Array<DeezerRelatedArtist & { seedArtist: string }>;
  albums: PersonalizedAlbumCard[];
  mixes: PersonalizedMixCard[];
};

// ---------------------------------------------------------------------------
// SVG Icons (shared between DOM Home mount and React View, zero emojis)
// ---------------------------------------------------------------------------

type SvgPrimitive =
  | { tag: 'path'; attrs: Record<string, string> }
  | { tag: 'circle'; attrs: Record<string, string> }
  | { tag: 'rect'; attrs: Record<string, string> }
  | { tag: 'polygon'; attrs: Record<string, string> }
  | { tag: 'line'; attrs: Record<string, string> };

type IconName =
  | 'sparkles'
  | 'sun'
  | 'moon'
  | 'sunset'
  | 'headphones'
  | 'flame'
  | 'dices'
  | 'heart'
  | 'radio'
  | 'refresh'
  | 'play'
  | 'plus'
  | 'disc'
  | 'user'
  | 'listMusic'
  | 'bookmark'
  | 'music'
  | 'arrowRight'
  | 'chevronLeft'
  | 'chevronRight'
  | 'layers'
  | 'loader';

const ICON_SPECS: Record<IconName, SvgPrimitive[]> = {
  sparkles: [
    {
      tag: 'path',
      attrs: {
        d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z',
      },
    },
    { tag: 'path', attrs: { d: 'M20 3v4' } },
    { tag: 'path', attrs: { d: 'M22 5h-4' } },
    { tag: 'path', attrs: { d: 'M4 17v2' } },
    { tag: 'path', attrs: { d: 'M5 18H3' } },
  ],
  sun: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '4' } },
    { tag: 'path', attrs: { d: 'M12 2v2' } },
    { tag: 'path', attrs: { d: 'M12 20v2' } },
    { tag: 'path', attrs: { d: 'm4.93 4.93 1.41 1.41' } },
    { tag: 'path', attrs: { d: 'm17.66 17.66 1.41 1.41' } },
    { tag: 'path', attrs: { d: 'M2 12h2' } },
    { tag: 'path', attrs: { d: 'M20 12h2' } },
    { tag: 'path', attrs: { d: 'm6.34 17.66-1.41 1.41' } },
    { tag: 'path', attrs: { d: 'm19.07 4.93-1.41 1.41' } },
  ],
  moon: [
    {
      tag: 'path',
      attrs: { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' },
    },
  ],
  sunset: [
    { tag: 'path', attrs: { d: 'M12 10V2' } },
    { tag: 'path', attrs: { d: 'm4.93 10.93 1.41 1.41' } },
    { tag: 'path', attrs: { d: 'M2 18h2' } },
    { tag: 'path', attrs: { d: 'M20 18h2' } },
    { tag: 'path', attrs: { d: 'm19.07 10.93-1.41 1.41' } },
    { tag: 'path', attrs: { d: 'M22 22H2' } },
    { tag: 'path', attrs: { d: 'm16 6-4 4-4-4' } },
    { tag: 'path', attrs: { d: 'M16 18a4 4 0 0 0-8 0' } },
  ],
  headphones: [
    {
      tag: 'path',
      attrs: {
        d: 'M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3',
      },
    },
  ],
  flame: [
    {
      tag: 'path',
      attrs: {
        d: 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z',
      },
    },
  ],
  dices: [
    {
      tag: 'rect',
      attrs: { width: '12', height: '12', x: '2', y: '10', rx: '2', ry: '2' },
    },
    {
      tag: 'path',
      attrs: {
        d: 'm17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6',
      },
    },
    { tag: 'path', attrs: { d: 'M6 18h.01' } },
    { tag: 'path', attrs: { d: 'M10 14h.01' } },
    { tag: 'path', attrs: { d: 'M15 6h.01' } },
    { tag: 'path', attrs: { d: 'M18 9h.01' } },
  ],
  heart: [
    {
      tag: 'path',
      attrs: {
        d: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
      },
    },
  ],
  radio: [
    { tag: 'path', attrs: { d: 'M4.9 19.1C1 15.2 1 8.8 4.9 4.9' } },
    { tag: 'path', attrs: { d: 'M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5' } },
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '2' } },
    { tag: 'path', attrs: { d: 'M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5' } },
    { tag: 'path', attrs: { d: 'M19.1 4.9C23 8.8 23 15.1 19.1 19' } },
  ],
  refresh: [
    {
      tag: 'path',
      attrs: {
        d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
      },
    },
    { tag: 'path', attrs: { d: 'M21 3v5h-5' } },
    {
      tag: 'path',
      attrs: {
        d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
      },
    },
    { tag: 'path', attrs: { d: 'M8 16H3v5' } },
  ],
  play: [{ tag: 'polygon', attrs: { points: '6 3 20 12 6 21 6 3' } }],
  plus: [
    { tag: 'path', attrs: { d: 'M5 12h14' } },
    { tag: 'path', attrs: { d: 'M12 5v14' } },
  ],
  disc: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } },
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '2' } },
  ],
  user: [
    {
      tag: 'path',
      attrs: { d: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2' },
    },
    { tag: 'circle', attrs: { cx: '12', cy: '7', r: '4' } },
  ],
  listMusic: [
    { tag: 'path', attrs: { d: 'M21 15V6' } },
    {
      tag: 'path',
      attrs: { d: 'M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z' },
    },
    { tag: 'path', attrs: { d: 'M12 12H3' } },
    { tag: 'path', attrs: { d: 'M16 6H3' } },
    { tag: 'path', attrs: { d: 'M12 18H3' } },
  ],
  bookmark: [
    {
      tag: 'path',
      attrs: { d: 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z' },
    },
  ],
  music: [
    { tag: 'path', attrs: { d: 'M9 18V5l12-2v13' } },
    { tag: 'circle', attrs: { cx: '6', cy: '18', r: '3' } },
    { tag: 'circle', attrs: { cx: '18', cy: '16', r: '3' } },
  ],
  arrowRight: [
    { tag: 'path', attrs: { d: 'M5 12h14' } },
    { tag: 'path', attrs: { d: 'm12 5 7 7-7 7' } },
  ],
  layers: [
    {
      tag: 'path',
      attrs: {
        d: 'M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z',
      },
    },
    {
      tag: 'path',
      attrs: { d: 'M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12' },
    },
    {
      tag: 'path',
      attrs: { d: 'M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17' },
    },
  ],
  chevronLeft: [{ tag: 'path', attrs: { d: 'm15 18-6-6 6-6' } }],
  chevronRight: [{ tag: 'path', attrs: { d: 'm9 18 6-6-6-6' } }],
  loader: [{ tag: 'path', attrs: { d: 'M21 12a9 9 0 1 1-6.219-8.56' } }],
};

const createSvgIcon = (
  name: IconName,
  size: number,
  options?: { filled?: boolean; className?: string; color?: string },
): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', options?.filled ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.style.flexShrink = '0';
  if (options?.className) {
    svg.setAttribute('class', options.className);
  }
  if (options?.color) {
    svg.style.color = options.color;
  }
  for (const spec of ICON_SPECS[name]) {
    const child = document.createElementNS(SVG_NS, spec.tag);
    for (const [k, v] of Object.entries(spec.attrs)) {
      child.setAttribute(k, v);
    }
    svg.appendChild(child);
  }
  return svg;
};

const SvgIcon: React.FC<{
  name: IconName;
  size?: number;
  filled?: boolean;
  className?: string;
  color?: string;
}> = ({ name, size = 14, filled = false, className, color }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    style={{ flexShrink: 0, color }}
  >
    {ICON_SPECS[name].map((spec, idx) => {
      if (spec.tag === 'path') {
        return <path key={idx} {...spec.attrs} />;
      }
      if (spec.tag === 'circle') {
        return <circle key={idx} {...spec.attrs} />;
      }
      if (spec.tag === 'rect') {
        return <rect key={idx} {...spec.attrs} />;
      }
      if (spec.tag === 'polygon') {
        return <polygon key={idx} {...spec.attrs} />;
      }
      return <line key={idx} {...spec.attrs} />;
    })}
  </svg>
);

// ---------------------------------------------------------------------------
// Utility & Helper Functions
// ---------------------------------------------------------------------------

const IGNORED_ARTISTS = new Set([
  '',
  'unknown',
  'unknown artist',
  'various artists',
  'personalized',
  'offline',
]);

const normTrackKey = (title: string, artist: string): string =>
  `${title.toLowerCase().trim()}::${artist.toLowerCase().trim()}`;

const normArtistKey = (name: string): string => name.toLowerCase().trim();

const normMixTitleKey = (title: string): string =>
  title.toLowerCase().replace(/\s+/g, ' ').trim();

const sleepMs = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const isValidArtistName = (name?: string | null): name is string => {
  if (!name) {
    return false;
  }
  const normalized = normArtistKey(name);
  return normalized.length > 0 && !IGNORED_ARTISTS.has(normalized);
};

const parseCustomSeeds = (raw: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n]+/)) {
    const trimmed = part.trim();
    if (!isValidArtistName(trimmed)) {
      continue;
    }
    const key = normArtistKey(trimmed);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(trimmed);
  }
  return out;
};

const pickThumb = (artwork?: ArtworkSet): string | undefined => {
  if (!artwork?.items?.length) {
    return undefined;
  }
  return (
    artwork.items.find((i) => i.purpose === 'thumbnail' && Boolean(i.url))
      ?.url ??
    artwork.items.find((i) => i.purpose === 'cover' && Boolean(i.url))?.url ??
    artwork.items.find((i) => Boolean(i.url))?.url
  );
};

const generateId = (): string => {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const todayKey = (dt = new Date()): string => {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const createEmptyStats = (): ListeningStats => ({
  totalSeconds: 0,
  totalPlays: 0,
  artistStats: {},
  trackStats: {},
  hourBuckets: Array.from({ length: 24 }, () => 0),
  activeDays: [],
});

const parseStatsJson = (raw: string | undefined): ListeningStats => {
  if (!raw) {
    return createEmptyStats();
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ListeningStats>;
    if (!parsed || typeof parsed !== 'object') {
      return createEmptyStats();
    }
    const hourBuckets =
      Array.isArray(parsed.hourBuckets) && parsed.hourBuckets.length === 24
        ? parsed.hourBuckets.map((n) => (typeof n === 'number' && n >= 0 ? n : 0))
        : Array.from({ length: 24 }, () => 0);
    return {
      totalSeconds:
        typeof parsed.totalSeconds === 'number' && parsed.totalSeconds >= 0
          ? parsed.totalSeconds
          : 0,
      totalPlays:
        typeof parsed.totalPlays === 'number' && parsed.totalPlays >= 0
          ? parsed.totalPlays
          : 0,
      artistStats:
        parsed.artistStats && typeof parsed.artistStats === 'object'
          ? parsed.artistStats
          : {},
      trackStats:
        parsed.trackStats && typeof parsed.trackStats === 'object'
          ? parsed.trackStats
          : {},
      hourBuckets,
      activeDays: Array.isArray(parsed.activeDays)
        ? parsed.activeDays.filter((d): d is string => typeof d === 'string').slice(-365)
        : [],
    };
  } catch {
    return createEmptyStats();
  }
};

const pruneStatsMaps = (stats: ListeningStats) => {
  const artistEntries = Object.entries(stats.artistStats);
  if (artistEntries.length > 120) {
    artistEntries.sort(
      (a, b) =>
        b[1].plays * 4 + b[1].seconds / 45 - (a[1].plays * 4 + a[1].seconds / 45),
    );
    stats.artistStats = Object.fromEntries(artistEntries.slice(0, 120));
  }
  const trackEntries = Object.entries(stats.trackStats);
  if (trackEntries.length > 200) {
    trackEntries.sort(
      (a, b) =>
        b[1].plays * 4 + b[1].seconds / 45 - (a[1].plays * 4 + a[1].seconds / 45),
    );
    stats.trackStats = Object.fromEntries(trackEntries.slice(0, 200));
  }
};

const computeListeningStreak = (activeDays: string[]): number => {
  if (activeDays.length === 0) {
    return 0;
  }
  const set = new Set(activeDays);
  const d = new Date();
  if (!set.has(todayKey(d))) {
    d.setDate(d.getDate() - 1);
    if (!set.has(todayKey(d))) {
      return 0;
    }
  }
  let streak = 0;
  while (set.has(todayKey(d))) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  return streak;
};

const computeListeningPersona = (hourBuckets: number[]): ListeningPersona => {
  const total = hourBuckets.reduce((a, b) => a + b, 0);
  if (total < 30) {
    return {
      title: 'Fresh Ears',
      icon: 'headphones',
      subtitle: 'Play a few tracks to unlock your listening profile',
    };
  }
  let peakHour = 0;
  for (let h = 1; h < 24; h++) {
    if ((hourBuckets[h] ?? 0) > (hourBuckets[peakHour] ?? 0)) {
      peakHour = h;
    }
  }
  if (peakHour >= 0 && peakHour < 5) {
    return {
      title: 'Midnight Dreamer',
      icon: 'moon',
      subtitle: `Peak vibe around ${peakHour}:00`,
    };
  }
  if (peakHour >= 5 && peakHour < 11) {
    return {
      title: 'Early Bird',
      icon: 'sunset',
      subtitle: `Peak vibe around ${peakHour}:00`,
    };
  }
  if (peakHour >= 11 && peakHour < 17) {
    return {
      title: 'Afternoon Cruiser',
      icon: 'sun',
      subtitle: `Peak vibe around ${peakHour}:00`,
    };
  }
  return {
    title: 'Night Owl',
    icon: 'moon',
    subtitle: `Peak vibe around ${peakHour}:00`,
  };
};

const greetingForHour = (hour: number): { text: string; icon: IconName } => {
  if (hour >= 0 && hour < 5) {
    return { text: 'Late Night Session', icon: 'moon' };
  }
  if (hour >= 5 && hour < 12) {
    return { text: 'Good Morning', icon: 'sunset' };
  }
  if (hour >= 12 && hour < 18) {
    return { text: 'Good Afternoon', icon: 'sun' };
  }
  return { text: 'Good Evening', icon: 'moon' };
};

// ---------------------------------------------------------------------------
// Network & Mapping Helpers (strictly via api.Http.fetch)
// ---------------------------------------------------------------------------

const fetchJson = async <T,>(
  api: NuclearPluginAPI,
  url: string,
  attempt = 0,
): Promise<T | null> => {
  try {
    const res = await api.Http.fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok || res.status < 200 || res.status >= 300) {
      return null;
    }
    const text = await res.text();
    if (!text) {
      return null;
    }
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && 'error' in parsed) {
      const errObj = (parsed as { error?: { code?: number } }).error;
      if (errObj?.code === 4 && attempt === 0) {
        await sleepMs(350);
        return fetchJson<T>(api, url, 1);
      }
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
};

const mapDeezerTrack = (
  item: DeezerTrackItem,
  fallbackCover?: string,
  fallbackAlbumTitle?: string,
  fallbackAlbumId?: string,
): Track | null => {
  const title = item.title?.trim();
  const artistName = item.artist?.name?.trim();
  if (!title || !artistName) {
    return null;
  }
  const coverUrl =
    item.album?.cover_big ?? item.album?.cover_medium ?? fallbackCover;
  const albumTitle = item.album?.title ?? fallbackAlbumTitle;
  const albumId = item.album?.id ? String(item.album.id) : fallbackAlbumId;

  return {
    title,
    artists: [
      {
        name: artistName,
        roles: ['main'],
        source: {
          provider: 'deezer',
          id: String(item.artist?.id ?? normArtistKey(artistName)),
        },
      },
    ],
    album: albumTitle
      ? {
          title: albumTitle,
          artwork: coverUrl
            ? { items: [{ url: coverUrl, purpose: 'cover' }] }
            : undefined,
          source: {
            provider: 'deezer',
            id: albumId ?? `album:${albumTitle}`,
          },
        }
      : undefined,
    durationMs:
      typeof item.duration === 'number' && item.duration > 0
        ? item.duration * 1000
        : undefined,
    trackNumber: typeof item.position === 'number' ? item.position : undefined,
    artwork: coverUrl
      ? {
          items: [
            {
              url: item.album?.cover_medium ?? coverUrl,
              purpose: 'thumbnail',
            },
            { url: coverUrl, purpose: 'cover' },
          ],
        }
      : undefined,
    source: {
      provider: 'deezer',
      id: String(item.id),
      url: item.link,
    },
  };
};

const mapItunesTrack = (item: ItunesSearchResult): Track | null => {
  const title = item.trackName?.trim();
  const artistName = item.artistName?.trim();
  if (!title || !artistName) {
    return null;
  }
  const coverUrl = item.artworkUrl100?.replace('100x100', '512x512');
  return {
    title,
    artists: [
      {
        name: artistName,
        roles: ['main'],
        source: { provider: 'itunes', id: `artist:${artistName}` },
      },
    ],
    album: item.collectionName
      ? {
          title: item.collectionName,
          artwork: coverUrl
            ? { items: [{ url: coverUrl, purpose: 'cover' }] }
            : undefined,
          source: {
            provider: 'itunes',
            id: `album:${item.collectionName}`,
          },
        }
      : undefined,
    durationMs: item.trackTimeMillis,
    artwork: coverUrl
      ? { items: [{ url: coverUrl, purpose: 'thumbnail' }] }
      : undefined,
    source: {
      provider: 'itunes',
      id: `itunes:${item.trackId ?? normTrackKey(title, artistName)}`,
    },
  };
};

// ---------------------------------------------------------------------------
// Runtime State & Notifications
// ---------------------------------------------------------------------------

type RuntimeState = {
  api: NuclearPluginAPI | null;
  config: PluginConfig;
  stats: ListeningStats;
  feed: PersonalizedFeedData | null;
  lastSignature: string;
  refreshNonce: number;
  loading: boolean;
  playingArtistId: string | null;
  playlists: PlaylistIndexEntry[];
  favoriteTracksCount: number;
  favoriteArtistsCount: number;
  endlessRadioActive: boolean;
};

const runtime: RuntimeState = {
  api: null,
  config: { ...DEFAULT_CONFIG },
  stats: createEmptyStats(),
  feed: null,
  lastSignature: '',
  refreshNonce: 0,
  loading: false,
  playingArtistId: null,
  playlists: [],
  favoriteTracksCount: 0,
  favoriteArtistsCount: 0,
  endlessRadioActive: false,
};

type RuntimeListener = () => void;
const runtimeListeners = new Set<RuntimeListener>();
const expandedShelves = new Set<string>();

let unsubscribers: Array<() => void> = [];
let statsTickTimer: ReturnType<typeof setInterval> | null = null;
let statsSaveTimer: ReturnType<typeof setTimeout> | null = null;
let statsDirty = false;
let feedRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let mountObserver: MutationObserver | null = null;
let homeResizeObserver: ResizeObserver | null = null;
let homeObservedRoot: HTMLElement | null = null;
let homeContainerWidth = 0;
let mountRafId: number | null = null;
let inFlightFeedRefresh: Promise<void> | null = null;

const computeGridCols = (
  width: number,
  minCardWidth: number,
  gap = 10,
): number => {
  if (!Number.isFinite(width) || width <= 0) {
    return 5;
  }
  return Math.max(2, Math.floor((width + gap) / (minCardWidth + gap)));
};

const toggleShelfExpanded = (key: string) => {
  if (expandedShelves.has(key)) {
    expandedShelves.delete(key);
  } else {
    expandedShelves.add(key);
  }
  notifyUi();
};

let lastStartedTrackKey = '';
let lastStartedAtMs = 0;
let lastPlaybackStatus: 'playing' | 'paused' | 'stopped' = 'stopped';
let lastTickTrack: Track | null = null;
let lastTickAtMs = 0;
let lastEndlessSeedKey = '';
let radioFetching = false;
let viewRegistered = false;

const notifyUi = () => {
  for (const listener of runtimeListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
  scheduleDomSync();
};

const showToast = (
  message: string,
  tone: 'info' | 'success' | 'error' = 'info',
) => {
  if (typeof document === 'undefined') {
    return;
  }
  let el = document.getElementById(TOAST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = TOAST_ID;
    document.body.appendChild(el);
  }
  el.className = `npd-toast npd-toast-${tone}`;
  el.textContent = message;
  el.style.display = 'flex';
  if (toastTimer) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => {
    const existing = document.getElementById(TOAST_ID);
    if (existing) {
      existing.style.display = 'none';
    }
    toastTimer = null;
  }, 3200);
};

// ---------------------------------------------------------------------------
// Listening Stats Persistence & Tracking
// ---------------------------------------------------------------------------

const flushStatsToSettings = async () => {
  if (!statsDirty || !runtime.api) {
    return;
  }
  statsDirty = false;
  if (statsSaveTimer) {
    clearTimeout(statsSaveTimer);
    statsSaveTimer = null;
  }
  pruneStatsMaps(runtime.stats);
  try {
    await runtime.api.Settings.set(
      SETTING_IDS.STATS_JSON,
      JSON.stringify(runtime.stats),
    );
  } catch {
    // Ignore settings persistence errors during shutdown
  }
};

const scheduleStatsSave = () => {
  statsDirty = true;
  if (statsSaveTimer) {
    return;
  }
  statsSaveTimer = setTimeout(() => {
    statsSaveTimer = null;
    void flushStatsToSettings();
  }, STATS_SAVE_DEBOUNCE_MS);
};

const recordTrackPlay = (track: Track) => {
  const title = track.title?.trim();
  if (!title) {
    return;
  }
  const primaryArtist = track.artists?.[0]?.name?.trim() || 'Unknown Artist';
  const artistDisplay =
    track.artists?.map((a) => a.name).filter(Boolean).join(', ') ||
    'Unknown Artist';
  const tKey = normTrackKey(title, primaryArtist);
  const now = Date.now();
  if (tKey === lastStartedTrackKey && now - lastStartedAtMs < 3500) {
    return;
  }
  lastStartedTrackKey = tKey;
  lastStartedAtMs = now;

  const aKey = normArtistKey(primaryArtist);
  const coverUrl = pickThumb(track.artwork) ?? pickThumb(track.album?.artwork);
  const today = todayKey();

  const stats = runtime.stats;
  stats.totalPlays += 1;
  if (!stats.activeDays.includes(today)) {
    stats.activeDays = [...stats.activeDays, today].slice(-365);
  }

  if (isValidArtistName(primaryArtist)) {
    const prevArtist = stats.artistStats[aKey] ?? {
      name: primaryArtist,
      plays: 0,
      seconds: 0,
    };
    stats.artistStats[aKey] = {
      ...prevArtist,
      plays: prevArtist.plays + 1,
    };
  }

  const prevTrack = stats.trackStats[tKey] ?? {
    key: tKey,
    title,
    artist: artistDisplay,
    coverUrl,
    plays: 0,
    seconds: 0,
  };
  stats.trackStats[tKey] = {
    ...prevTrack,
    coverUrl: prevTrack.coverUrl ?? coverUrl,
    plays: prevTrack.plays + 1,
  };

  scheduleStatsSave();
  notifyUi();
  scheduleFeedRefresh(false, 800);
};

const recordListeningSeconds = (track: Track, deltaSec: number) => {
  if (deltaSec <= 0 || deltaSec > 15) {
    return;
  }
  const title = track.title?.trim();
  if (!title) {
    return;
  }
  const primaryArtist = track.artists?.[0]?.name?.trim() || 'Unknown Artist';
  const artistDisplay =
    track.artists?.map((a) => a.name).filter(Boolean).join(', ') ||
    'Unknown Artist';
  const tKey = normTrackKey(title, primaryArtist);
  const aKey = normArtistKey(primaryArtist);
  const coverUrl = pickThumb(track.artwork) ?? pickThumb(track.album?.artwork);
  const today = todayKey();
  const hour = new Date().getHours();

  const stats = runtime.stats;
  stats.totalSeconds += deltaSec;
  stats.hourBuckets[hour] = (stats.hourBuckets[hour] ?? 0) + deltaSec;
  if (!stats.activeDays.includes(today)) {
    stats.activeDays = [...stats.activeDays, today].slice(-365);
  }

  if (isValidArtistName(primaryArtist)) {
    const prevArtist = stats.artistStats[aKey] ?? {
      name: primaryArtist,
      plays: 1,
      seconds: 0,
    };
    stats.artistStats[aKey] = {
      ...prevArtist,
      seconds: prevArtist.seconds + deltaSec,
    };
  }

  const prevTrack = stats.trackStats[tKey] ?? {
    key: tKey,
    title,
    artist: artistDisplay,
    coverUrl,
    plays: 1,
    seconds: 0,
  };
  stats.trackStats[tKey] = {
    ...prevTrack,
    coverUrl: prevTrack.coverUrl ?? coverUrl,
    seconds: prevTrack.seconds + deltaSec,
  };

  scheduleStatsSave();
};

const resetListeningStats = async (api: NuclearPluginAPI) => {
  runtime.stats = createEmptyStats();
  statsDirty = false;
  if (statsSaveTimer) {
    clearTimeout(statsSaveTimer);
    statsSaveTimer = null;
  }
  await api.Settings.set(
    SETTING_IDS.STATS_JSON,
    JSON.stringify(runtime.stats),
  );
  showToast('Listening stats reset', 'info');
  notifyUi();
  void refreshFeed(api, true);
};

// ---------------------------------------------------------------------------
// Seed Profile & Personalized Feed Engine
// ---------------------------------------------------------------------------

const collectSeedProfile = async (
  api: NuclearPluginAPI,
): Promise<SeedProfile> => {
  const artistScores = new Map<string, { name: string; score: number }>();
  const knownTrackKeys = new Set<string>();
  const overplayedKeys = new Set<string>();

  const bumpArtist = (rawName: string | undefined | null, delta: number) => {
    if (!isValidArtistName(rawName)) {
      return;
    }
    const key = normArtistKey(rawName);
    const prev = artistScores.get(key);
    if (prev) {
      prev.score += delta;
    } else {
      artistScores.set(key, { name: rawName.trim(), score: delta });
    }
  };

  // 1. Optional custom seeds configured by the user
  const customSeeds = parseCustomSeeds(runtime.config.customSeedArtists);
  for (const name of customSeeds) {
    bumpArtist(name, 25);
  }

  // 2. Local listening stats
  const stats = runtime.stats;
  for (const stat of Object.values(stats.artistStats)) {
    bumpArtist(stat.name, stat.plays * 4 + stat.seconds / 45);
  }
  for (const trackStat of Object.values(stats.trackStats)) {
    const primary = trackStat.artist.split(',')[0]?.trim() || trackStat.artist;
    const k = normTrackKey(trackStat.title, primary);
    knownTrackKeys.add(k);
    if (trackStat.plays >= 2) {
      overplayedKeys.add(k);
    }
  }

  // 3. Favorites
  try {
    const [favArtists, favTracks, favAlbums] = await Promise.all([
      api.Favorites.getArtists(),
      api.Favorites.getTracks(),
      api.Favorites.getAlbums(),
    ]);
    runtime.favoriteArtistsCount = favArtists.length;
    runtime.favoriteTracksCount = favTracks.length;

    for (const favArtist of favArtists) {
      bumpArtist(favArtist.ref.name, 10);
    }
    for (const favTrack of favTracks) {
      const primaryArtist = favTrack.ref.artists?.[0]?.name;
      bumpArtist(primaryArtist, 8);
      if (favTrack.ref.title && primaryArtist) {
        knownTrackKeys.add(normTrackKey(favTrack.ref.title, primaryArtist));
      }
    }
    for (const favAlbum of favAlbums) {
      const primaryArtist = favAlbum.ref.artists?.[0]?.name;
      bumpArtist(primaryArtist, 6);
    }
  } catch {
    // Favorites host may still be loading
  }

  // 4. Playlists (most recently modified first, capped per artist per playlist)
  try {
    const index = await api.Playlists.getIndex();
    const sorted = [...index]
      .filter((entry) => entry.itemCount > 0)
      .sort((a, b) =>
        (b.lastModifiedIso ?? '').localeCompare(a.lastModifiedIso ?? ''),
      );
    runtime.playlists = sorted;

    const toScan = sorted.slice(0, MAX_PLAYLISTS_TO_SCAN);
    const loadedPlaylists = await Promise.all(
      toScan.map((entry) => api.Playlists.getPlaylist(entry.id).catch(() => null)),
    );

    for (const pl of loadedPlaylists) {
      if (!pl) {
        continue;
      }
      const perPlaylistArtistScore = new Map<string, number>();
      for (const item of pl.items) {
        const primaryArtist = item.track.artists?.[0]?.name;
        if (item.track.title && primaryArtist) {
          knownTrackKeys.add(normTrackKey(item.track.title, primaryArtist));
        }
        if (!isValidArtistName(primaryArtist)) {
          continue;
        }
        const aKey = normArtistKey(primaryArtist);
        const used = perPlaylistArtistScore.get(aKey) ?? 0;
        if (used >= MAX_TRACKS_PER_ARTIST_PER_PLAYLIST * 2) {
          continue;
        }
        perPlaylistArtistScore.set(aKey, used + 2);
        bumpArtist(primaryArtist, 2);
      }
    }
  } catch {
    // Playlist store may still be loading
  }

  // 5. Queue fallback if little else is present
  if (artistScores.size < 5) {
    try {
      const queue = await api.Queue.getQueue();
      for (const item of queue.items.slice(0, 20)) {
        const primaryArtist = item.track.artists?.[0]?.name;
        bumpArtist(primaryArtist, 3);
        if (item.track.title && primaryArtist) {
          knownTrackKeys.add(normTrackKey(item.track.title, primaryArtist));
        }
      }
    } catch {
      // Ignore queue fallback error
    }
  }

  const rankedArtists = Array.from(artistScores.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((a) => a.name);

  const signature = [
    ...rankedArtists.slice(0, 5).map(normArtistKey),
    ...customSeeds.map((s) => `c:${normArtistKey(s)}`),
  ].join('|');

  return {
    seedArtists: rankedArtists,
    knownTrackKeys,
    overplayedKeys,
    signature,
  };
};

const findBestDeezerArtistMatches = async (
  api: NuclearPluginAPI,
  artistName: string,
  maxMatches = 2,
): Promise<DeezerArtistSearchItem[]> => {
  const artistSearch = await fetchJson<{ data?: DeezerArtistSearchItem[] }>(
    api,
    `https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=8`,
  );
  const candidates = artistSearch?.data ?? [];
  const exactMatches = candidates
    .filter((a) => normArtistKey(a.name) === normArtistKey(artistName))
    .sort(
      (a, b) =>
        (b.nb_fan ?? 0) - (a.nb_fan ?? 0) ||
        (b.nb_album ?? 0) - (a.nb_album ?? 0),
    );
  if (exactMatches.length > 0) {
    return exactMatches.slice(0, maxMatches);
  }
  return candidates[0] ? [candidates[0]] : [];
};

const fetchSeedBundle = async (
  api: NuclearPluginAPI,
  seedArtist: string,
): Promise<SeedFetchBundle> => {
  const orderedMatches = await findBestDeezerArtistMatches(api, seedArtist, 2);

  for (const matched of orderedMatches) {
    if (!matched?.id) {
      continue;
    }

    const [radioRes, relatedRes, albumsRes, mixesRes] = await Promise.all([
      fetchJson<{ data?: DeezerTrackItem[] }>(
        api,
        `https://api.deezer.com/artist/${matched.id}/radio?limit=16`,
      ),
      fetchJson<{ data?: DeezerRelatedArtist[] }>(
        api,
        `https://api.deezer.com/artist/${matched.id}/related?limit=8`,
      ),
      fetchJson<{ data?: DeezerAlbumItem[] }>(
        api,
        `https://api.deezer.com/artist/${matched.id}/albums?limit=6`,
      ),
      fetchJson<{ data?: DeezerPlaylistSearchItem[] }>(
        api,
        `https://api.deezer.com/search/playlist?q=${encodeURIComponent(seedArtist)}&limit=4`,
      ),
    ]);

    let rawTracks = radioRes?.data ?? [];
    if (rawTracks.length === 0) {
      const topRes = await fetchJson<{ data?: DeezerTrackItem[] }>(
        api,
        `https://api.deezer.com/artist/${matched.id}/top?limit=12`,
      );
      rawTracks = topRes?.data ?? [];
    }

    const radioTracks = rawTracks
      .map((item) => mapDeezerTrack(item))
      .filter((track): track is Track => track !== null);

    if (radioTracks.length === 0) {
      continue;
    }

    const seedNorm = normArtistKey(matched.name || seedArtist);
    const nonSeedTracks = radioTracks.filter(
      (t) => normArtistKey(t.artists?.[0]?.name ?? '') !== seedNorm,
    );
    const sameSeedTracks = radioTracks.filter(
      (t) => normArtistKey(t.artists?.[0]?.name ?? '') === seedNorm,
    );
    const discoveryTracks = [...nonSeedTracks, ...sameSeedTracks];

    const relatedArtists = (relatedRes?.data ?? []).map((rel) => ({
      ...rel,
      seedArtist,
    }));

    const albums: PersonalizedAlbumCard[] = [];
    for (const alb of albumsRes?.data ?? []) {
      if (!alb.id || !alb.title) {
        continue;
      }
      albums.push({
        id: String(alb.id),
        title: alb.title,
        artistName: matched.name || seedArtist,
        coverUrl: alb.cover_big ?? alb.cover_medium,
        releaseDate: alb.release_date,
        recordType: alb.record_type,
      });
    }

    const mixes: PersonalizedMixCard[] = [];
    for (const pl of mixesRes?.data ?? []) {
      if (!pl.id || !pl.title || (pl.nb_tracks ?? 0) < 8) {
        continue;
      }
      mixes.push({
        id: String(pl.id),
        title: pl.title,
        pictureUrl: pl.picture_big ?? pl.picture_medium,
        trackCount: pl.nb_tracks ?? 0,
        seedArtist,
      });
    }

    return {
      seedArtist,
      seedImageUrl: matched.picture_big ?? matched.picture_medium,
      radioTracks,
      discoveryTracks,
      relatedArtists,
      albums,
      mixes,
    };
  }

  // Fallback to iTunes Search for niche/indie artists missing from Deezer
  const itunesRes = await fetchJson<{ results?: ItunesSearchResult[] }>(
    api,
    `https://itunes.apple.com/search?term=${encodeURIComponent(seedArtist)}&entity=song&limit=15`,
  );
  const radioTracks: Track[] = [];
  const albumMap = new Map<string, PersonalizedAlbumCard>();

  for (const item of itunesRes?.results ?? []) {
    const track = mapItunesTrack(item);
    if (track) {
      radioTracks.push(track);
      if (item.collectionName) {
        const albumKey = normTrackKey(
          item.collectionName,
          item.artistName ?? seedArtist,
        );
        if (!albumMap.has(albumKey)) {
          albumMap.set(albumKey, {
            id: `itunes:${albumKey}`,
            title: item.collectionName,
            artistName: item.artistName ?? seedArtist,
            coverUrl: item.artworkUrl100?.replace('100x100', '512x512'),
            releaseDate: item.releaseDate?.slice(0, 10),
            recordType: 'album',
          });
        }
      }
    }
  }

  return {
    seedArtist,
    radioTracks,
    discoveryTracks: radioTracks,
    relatedArtists: [],
    albums: Array.from(albumMap.values()).slice(0, 4),
    mixes: [],
  };
};

const selectActiveSeeds = (
  seedArtists: string[],
  refreshOffset: number,
): string[] => {
  if (seedArtists.length <= 5) {
    return seedArtists;
  }
  const anchored = seedArtists.slice(0, 2);
  const pool = seedArtists.slice(2);
  const chosen: string[] = [...anchored];
  const start = (Math.max(0, refreshOffset) * 3) % pool.length;
  for (let i = 0; i < 3 && i < pool.length; i++) {
    chosen.push(pool[(start + i) % pool.length]!);
  }
  return chosen;
};

const rotateSlice = <T,>(items: T[], offset: number): T[] => {
  if (items.length <= 1 || offset <= 0) {
    return items;
  }
  const shift = offset % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
};

const fetchPersonalizedFeedFromSeeds = async (
  api: NuclearPluginAPI,
  profile: SeedProfile,
  refreshOffset = 0,
): Promise<PersonalizedFeedData> => {
  const activeSeeds = selectActiveSeeds(profile.seedArtists, refreshOffset);
  const bundles: SeedFetchBundle[] = [];

  // Pace seed fetches in batches of 2 to avoid Deezer burst rate limits
  for (let i = 0; i < activeSeeds.length; i += 2) {
    const batch = activeSeeds.slice(i, i + 2);
    const results = await Promise.all(
      batch.map((seed) =>
        fetchSeedBundle(api, seed).catch(
          (): SeedFetchBundle => ({
            seedArtist: seed,
            radioTracks: [],
            discoveryTracks: [],
            relatedArtists: [],
            albums: [],
            mixes: [],
          }),
        ),
      ),
    );
    bundles.push(...results);
    if (i + 2 < activeSeeds.length) {
      await sleepMs(100);
    }
  }

  // Enrich recommended tracks with top songs from up to 4 discovered similar artists
  const topThreeSeedKeys = new Set(
    profile.seedArtists.slice(0, 3).map(normArtistKey),
  );
  const similarArtistSeeds: Array<{
    id: string;
    name: string;
    imageUrl?: string;
    seedArtist: string;
  }> = [];
  const seenSimSeedIds = new Set<string>();

  for (const bundle of bundles) {
    for (const rel of bundle.relatedArtists) {
      if (!rel.id || !rel.name) {
        continue;
      }
      if (topThreeSeedKeys.has(normArtistKey(rel.name))) {
        continue;
      }
      const relId = String(rel.id);
      if (seenSimSeedIds.has(relId)) {
        continue;
      }
      seenSimSeedIds.add(relId);
      similarArtistSeeds.push({
        id: relId,
        name: rel.name,
        imageUrl: rel.picture_big ?? rel.picture_medium,
        seedArtist: rel.seedArtist,
      });
      break;
    }
    if (similarArtistSeeds.length >= 4) {
      break;
    }
  }

  const similarTopTrackEntries: PersonalizedTrackItem[] = [];
  for (let i = 0; i < similarArtistSeeds.length; i += 2) {
    const batch = similarArtistSeeds.slice(i, i + 2);
    const batchTracks = await Promise.all(
      batch.map(async (sim) => {
        const res = await fetchJson<{ data?: DeezerTrackItem[] }>(
          api,
          `https://api.deezer.com/artist/${encodeURIComponent(sim.id)}/top?limit=4`,
        );
        return (res?.data ?? [])
          .map((item) => mapDeezerTrack(item, sim.imageUrl))
          .filter((t): t is Track => t !== null)
          .map(
            (track): PersonalizedTrackItem => ({
              track,
              seedArtist: sim.seedArtist,
              reason: `Recommended via ${sim.name}`,
            }),
          );
      }),
    );
    for (const list of batchTracks) {
      similarTopTrackEntries.push(...list);
    }
    if (i + 2 < similarArtistSeeds.length) {
      await sleepMs(80);
    }
  }

  // Build candidate streams rotated on refresh, prioritizing unheard discovery tracks
  const candidateSources: PersonalizedTrackItem[][] = bundles.map((bundle) =>
    rotateSlice(bundle.discoveryTracks, refreshOffset * 2).map((track) => ({
      track,
      seedArtist: bundle.seedArtist,
      reason: `Inspired by ${bundle.seedArtist}`,
    })),
  );
  if (similarTopTrackEntries.length > 0) {
    candidateSources.push(rotateSlice(similarTopTrackEntries, refreshOffset));
  }

  const interleavedCandidates: PersonalizedTrackItem[] = [];
  const maxSourceLen = Math.max(0, ...candidateSources.map((s) => s.length));
  for (let i = 0; i < maxSourceLen; i++) {
    for (const source of candidateSources) {
      const entry = source[i];
      if (entry) {
        interleavedCandidates.push(entry);
      }
    }
  }

  const recommendedTracks: PersonalizedTrackItem[] = [];
  const seenRecommendedKeys = new Set<string>();
  const artistCounts = new Map<string, number>();

  const tryAddCandidates = (
    allowKnown: boolean,
    enforceArtistCap: boolean,
    targetCount: number,
  ) => {
    for (const item of interleavedCandidates) {
      if (recommendedTracks.length >= targetCount) {
        break;
      }
      const primaryArtist = item.track.artists?.[0]?.name ?? '';
      const k = normTrackKey(item.track.title, primaryArtist);
      if (profile.overplayedKeys.has(k) || seenRecommendedKeys.has(k)) {
        continue;
      }
      if (!allowKnown && profile.knownTrackKeys.has(k)) {
        continue;
      }
      const aKey = normArtistKey(primaryArtist);
      const count = artistCounts.get(aKey) ?? 0;
      if (enforceArtistCap && count >= 2) {
        continue;
      }
      seenRecommendedKeys.add(k);
      artistCounts.set(aKey, count + 1);
      recommendedTracks.push(item);
    }
  };

  tryAddCandidates(false, true, 16);
  if (recommendedTracks.length < 16) {
    tryAddCandidates(true, true, 16);
  }
  if (recommendedTracks.length < 8) {
    tryAddCandidates(true, false, 16);
  }

  // "Because You Listen to <Artist>" shelves (up to 3 seeds with >= 4 tracks)
  const artistShelves: ArtistSeedShelf[] = [];
  for (const bundle of bundles) {
    if (artistShelves.length >= 3) {
      break;
    }
    const dedupedTracks: Track[] = [];
    const seenShelfKeys = new Set<string>();
    for (const track of bundle.radioTracks) {
      const k = normTrackKey(track.title, track.artists?.[0]?.name ?? '');
      if (seenShelfKeys.has(k)) {
        continue;
      }
      seenShelfKeys.add(k);
      dedupedTracks.push(track);
      if (dedupedTracks.length >= 10) {
        break;
      }
    }
    if (dedupedTracks.length >= 4) {
      artistShelves.push({
        seedArtist: bundle.seedArtist,
        seedImageUrl: bundle.seedImageUrl,
        tracks: dedupedTracks,
      });
    }
  }

  // Similar artists: prioritize multi-seed overlaps, then round-robin interleave across seeds
  const similarByKey = new Map<
    string,
    {
      id: string;
      name: string;
      imageUrl?: string;
      seeds: string[];
      fanScore: number;
    }
  >();

  for (const bundle of bundles) {
    for (const rel of bundle.relatedArtists) {
      if (!rel.name || !rel.id) {
        continue;
      }
      const key = normArtistKey(rel.name);
      if (topThreeSeedKeys.has(key)) {
        continue;
      }
      const fanScore = rel.nb_fan ? Math.log10(Math.max(1, rel.nb_fan)) : 0;
      const existing = similarByKey.get(key);
      if (existing) {
        if (!existing.seeds.includes(rel.seedArtist)) {
          existing.seeds.push(rel.seedArtist);
        }
        existing.fanScore = Math.max(existing.fanScore, fanScore);
        existing.imageUrl =
          existing.imageUrl ?? rel.picture_big ?? rel.picture_medium;
      } else {
        similarByKey.set(key, {
          id: String(rel.id),
          name: rel.name,
          imageUrl: rel.picture_big ?? rel.picture_medium,
          seeds: [rel.seedArtist],
          fanScore,
        });
      }
    }
  }

  const multiSeedMatches: PersonalizedArtistCard[] = [];
  const perSeedBuckets = new Map<
    string,
    Array<{ card: PersonalizedArtistCard; fanScore: number }>
  >();

  for (const entry of similarByKey.values()) {
    if (entry.seeds.length >= 2) {
      multiSeedMatches.push({
        id: entry.id,
        name: entry.name,
        imageUrl: entry.imageUrl,
        reason: `Matches ${entry.seeds.slice(0, 2).join(' & ')}`,
      });
    } else {
      const seed = entry.seeds[0]!;
      const list = perSeedBuckets.get(seed) ?? [];
      list.push({
        card: {
          id: entry.id,
          name: entry.name,
          imageUrl: entry.imageUrl,
          reason: `Similar to ${seed}`,
        },
        fanScore: entry.fanScore,
      });
      perSeedBuckets.set(seed, list);
    }
  }

  multiSeedMatches.sort((a, b) => {
    const aEntry = similarByKey.get(normArtistKey(a.name));
    const bEntry = similarByKey.get(normArtistKey(b.name));
    return (
      (bEntry?.seeds.length ?? 0) - (aEntry?.seeds.length ?? 0) ||
      (bEntry?.fanScore ?? 0) - (aEntry?.fanScore ?? 0)
    );
  });

  const bucketLists = Array.from(perSeedBuckets.values()).map((bucket) =>
    bucket.sort((a, b) => b.fanScore - a.fanScore).map((item) => item.card),
  );
  const similarArtists: PersonalizedArtistCard[] = [...multiSeedMatches];
  const maxBucketLen = Math.max(0, ...bucketLists.map((b) => b.length));
  for (let i = 0; i < maxBucketLen && similarArtists.length < 12; i++) {
    for (const bucket of bucketLists) {
      if (similarArtists.length >= 12) {
        break;
      }
      const card = bucket[i];
      if (card) {
        similarArtists.push(card);
      }
    }
  }

  // Albums & Releases: sort each seed's newest first, cap 3 per seed, round-robin interleave
  const sortedAlbumsPerSeed = bundles.map((b) =>
    [...b.albums]
      .sort((a, c) => (c.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))
      .slice(0, 3),
  );
  const albumMap = new Map<string, PersonalizedAlbumCard>();
  const maxAlbumLen = Math.max(0, ...sortedAlbumsPerSeed.map((l) => l.length));
  for (let i = 0; i < maxAlbumLen && albumMap.size < 12; i++) {
    for (const list of sortedAlbumsPerSeed) {
      if (albumMap.size >= 12) {
        break;
      }
      const alb = list[i];
      if (!alb) {
        continue;
      }
      const k = normTrackKey(alb.title, alb.artistName);
      if (!albumMap.has(k)) {
        albumMap.set(k, alb);
      }
    }
  }
  const albums = Array.from(albumMap.values());

  // Mixes: deduplicate by id & normalized title, cap max 2 per seed, round-robin interleave
  const mixes: PersonalizedMixCard[] = [];
  const seenMixIds = new Set<string>();
  const seenMixTitles = new Set<string>();
  const mixCountPerSeed = new Map<string, number>();

  const collectMixesPass = (enforceSeedCap: boolean) => {
    const maxMixLen = Math.max(0, ...bundles.map((b) => b.mixes.length));
    for (let i = 0; i < maxMixLen && mixes.length < 8; i++) {
      for (const bundle of bundles) {
        if (mixes.length >= 8) {
          break;
        }
        const mix = bundle.mixes[i];
        if (!mix) {
          continue;
        }
        const titleKey = normMixTitleKey(mix.title);
        if (seenMixIds.has(mix.id) || seenMixTitles.has(titleKey)) {
          continue;
        }
        const seedUsed = mixCountPerSeed.get(bundle.seedArtist) ?? 0;
        if (enforceSeedCap && seedUsed >= 2) {
          continue;
        }
        seenMixIds.add(mix.id);
        seenMixTitles.add(titleKey);
        mixCountPerSeed.set(bundle.seedArtist, seedUsed + 1);
        mixes.push(mix);
      }
    }
  };

  collectMixesPass(true);
  if (mixes.length < 8) {
    collectMixesPass(false);
  }

  return {
    seedArtists: profile.seedArtists,
    recommendedTracks,
    artistShelves,
    similarArtists: similarArtists.slice(0, 12),
    albums,
    mixes,
    updatedAtMs: Date.now(),
  };
};

const refreshFeed = async (
  api: NuclearPluginAPI,
  force = false,
): Promise<void> => {
  if (inFlightFeedRefresh) {
    if (!force) {
      return inFlightFeedRefresh;
    }
    await inFlightFeedRefresh;
  }

  const task = (async () => {
    const profile = await collectSeedProfile(api);
    if (profile.seedArtists.length === 0) {
      runtime.feed = null;
      runtime.lastSignature = '';
      runtime.loading = false;
      notifyUi();
      return;
    }

    const isFresh =
      Boolean(runtime.feed) &&
      runtime.lastSignature === profile.signature &&
      Date.now() - (runtime.feed?.updatedAtMs ?? 0) < FEED_STALE_MS &&
      (runtime.feed?.recommendedTracks.length ?? 0) > 0;

    if (!force && isFresh) {
      notifyUi();
      return;
    }

    if (force) {
      runtime.refreshNonce += 1;
    }
    runtime.loading = true;
    notifyUi();

    try {
      const nextFeed = await fetchPersonalizedFeedFromSeeds(
        api,
        profile,
        runtime.refreshNonce,
      );
      runtime.feed = nextFeed;
      runtime.lastSignature = profile.signature;
      runtime.loading = false;
      try {
        await api.Settings.set(
          SETTING_IDS.FEED_CACHE_JSON,
          JSON.stringify({
            cacheVersion: FEED_CACHE_VERSION,
            signature: profile.signature,
            feed: nextFeed,
          }),
        );
      } catch {
        // Ignore feed cache persistence errors
      }
    } catch (err) {
      runtime.loading = false;
      api.Logger.warn(
        `Personalized feed fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      notifyUi();
    }
  })();

  inFlightFeedRefresh = task;
  try {
    await task;
  } finally {
    if (inFlightFeedRefresh === task) {
      inFlightFeedRefresh = null;
    }
  }
};

const scheduleFeedRefresh = (force = false, delayMs = 400) => {
  if (!runtime.api) {
    return;
  }
  if (feedRefreshTimer) {
    clearTimeout(feedRefreshTimer);
  }
  feedRefreshTimer = setTimeout(() => {
    feedRefreshTimer = null;
    if (runtime.api) {
      void refreshFeed(runtime.api, force);
    }
  }, delayMs);
};

// ---------------------------------------------------------------------------
// Playback & Discovery Actions
// ---------------------------------------------------------------------------

const playTrackNow = async (api: NuclearPluginAPI, track: Track) => {
  const queue = await api.Queue.getQueue();
  const idx = queue.items.length;
  await api.Queue.addToQueue([track]);
  if (idx > 0) {
    await api.Queue.goToIndex(idx);
  }
  await api.Playback.play();
};

const queueSingleTrack = async (api: NuclearPluginAPI, track: Track) => {
  await api.Queue.addToQueue([track]);
  showToast(`Added "${track.title}" to queue`, 'success');
};

const playTrackList = async (
  api: NuclearPluginAPI,
  tracks: Track[],
  label: string,
) => {
  if (tracks.length === 0) {
    return;
  }
  await api.Queue.clearQueue();
  await api.Queue.addToQueue(tracks);
  await api.Playback.play();
  showToast(`Playing ${label} (${tracks.length} tracks)`, 'success');
};

const queueTrackList = async (
  api: NuclearPluginAPI,
  tracks: Track[],
  label: string,
) => {
  if (tracks.length === 0) {
    return;
  }
  await api.Queue.addToQueue(tracks);
  showToast(`Queued ${tracks.length} tracks from ${label}`, 'success');
};

const playRecommendedAlbum = async (
  api: NuclearPluginAPI,
  album: PersonalizedAlbumCard,
) => {
  if (album.id && !album.id.startsWith('itunes:')) {
    const data = await fetchJson<{ data?: DeezerTrackItem[] }>(
      api,
      `https://api.deezer.com/album/${encodeURIComponent(album.id)}/tracks?limit=50`,
    );
    const tracks = (data?.data ?? [])
      .map((item) =>
        mapDeezerTrack(
          {
            ...item,
            artist: item.artist?.name
              ? item.artist
              : { name: album.artistName },
          },
          album.coverUrl,
          album.title,
          album.id,
        ),
      )
      .filter((t): t is Track => t !== null);

    if (tracks.length > 0) {
      await playTrackList(api, tracks, `"${album.title}"`);
      return;
    }
  }
  await api.Navigation.navigate(
    `/search?q=${encodeURIComponent(`${album.artistName} ${album.title}`)}`,
  );
};

const fetchDeezerPlaylistById = async (
  api: NuclearPluginAPI,
  playlistId: string,
): Promise<{
  title?: string;
  description?: string;
  pictureUrl?: string;
  creationDate?: string;
  tracks: Track[];
  rawItems: DeezerTrackItem[];
} | null> => {
  const data = await fetchJson<{
    id?: number;
    title?: string;
    description?: string;
    creation_date?: string;
    picture_big?: string;
    picture_medium?: string;
    tracks?: { data?: DeezerTrackItem[] };
  }>(api, `https://api.deezer.com/playlist/${encodeURIComponent(playlistId)}`);
  if (!data) {
    return null;
  }
  const rawItems = data.tracks?.data ?? [];
  const tracks = rawItems
    .map((item) => mapDeezerTrack(item))
    .filter((t): t is Track => t !== null);
  return {
    title: data.title,
    description: data.description,
    pictureUrl: data.picture_big ?? data.picture_medium,
    creationDate: data.creation_date,
    tracks,
    rawItems,
  };
};

const playOrSaveRecommendedMix = async (
  api: NuclearPluginAPI,
  mix: PersonalizedMixCard,
  mode: 'play' | 'save',
) => {
  const fetched = await fetchDeezerPlaylistById(api, mix.id);
  const tracks = fetched?.tracks ?? [];
  if (tracks.length === 0) {
    showToast(`Could not load tracks for "${mix.title}"`, 'error');
    return;
  }
  if (mode === 'play') {
    await playTrackList(api, tracks, `"${mix.title}"`);
    return;
  }
  const now = new Date().toISOString();
  const artworkUrl = fetched?.pictureUrl ?? mix.pictureUrl;
  const items: PlaylistItem[] = tracks.map((track, idx) => ({
    id: `${mix.id}-${idx}-${Date.now()}`,
    track,
    addedAtIso: now,
  }));
  await api.Playlists.importPlaylist({
    id: generateId(),
    name: mix.title,
    description: `Recommended mix based on ${mix.seedArtist}`,
    artwork: artworkUrl
      ? { items: [{ url: artworkUrl, purpose: 'cover' }] }
      : undefined,
    createdAtIso: now,
    lastModifiedIso: now,
    isReadOnly: false,
    items,
  });
  showToast(`Saved "${mix.title}" to your playlists`, 'success');
};

const playSimilarArtistMix = async (
  api: NuclearPluginAPI,
  artist: PersonalizedArtistCard,
) => {
  if (runtime.playingArtistId === artist.id) {
    return;
  }
  runtime.playingArtistId = artist.id;
  notifyUi();
  try {
    let tracks: Track[] = [];
    if (/^\d+$/.test(artist.id)) {
      const data = await fetchJson<{ data?: DeezerTrackItem[] }>(
        api,
        `https://api.deezer.com/artist/${encodeURIComponent(artist.id)}/top?limit=15`,
      );
      tracks = (data?.data ?? [])
        .map((item) => mapDeezerTrack(item, artist.imageUrl))
        .filter((t): t is Track => t !== null);
    }

    if (tracks.length === 0 && artist.name.trim()) {
      const itunes = await fetchJson<{ results?: ItunesSearchResult[] }>(
        api,
        `https://itunes.apple.com/search?term=${encodeURIComponent(artist.name)}&entity=song&limit=15`,
      );
      const targetName = normArtistKey(artist.name);
      const mapped = (itunes?.results ?? [])
        .map((item) => mapItunesTrack(item))
        .filter((t): t is Track => t !== null);
      const artistMatched = mapped.filter((t) =>
        t.artists.some((a) => normArtistKey(a.name).includes(targetName)),
      );
      tracks = (artistMatched.length > 0 ? artistMatched : mapped).slice(0, 15);
    }

    if (tracks.length > 0) {
      await playTrackList(api, tracks, `top tracks by ${artist.name}`);
      return;
    }
    await api.Navigation.navigate(
      `/search?q=${encodeURIComponent(artist.name)}`,
    );
  } finally {
    runtime.playingArtistId = null;
    notifyUi();
  }
};

const spinForgottenGem = async (api: NuclearPluginAPI) => {
  const poolMap = new Map<string, Track>();
  try {
    const favTracks = await api.Favorites.getTracks();
    for (const fav of favTracks) {
      const key = normTrackKey(
        fav.ref.title,
        fav.ref.artists?.[0]?.name ?? '',
      );
      poolMap.set(key, fav.ref);
    }
  } catch {
    // Ignore favorites error
  }

  try {
    const index = await api.Playlists.getIndex();
    const toScan = index
      .filter((e) => e.itemCount > 0)
      .slice(0, MAX_FORGOTTEN_GEM_PLAYLISTS);
    const loaded = await Promise.all(
      toScan.map((e) => api.Playlists.getPlaylist(e.id).catch(() => null)),
    );
    for (const pl of loaded) {
      if (!pl) {
        continue;
      }
      for (const item of pl.items) {
        const key = normTrackKey(
          item.track.title,
          item.track.artists?.[0]?.name ?? '',
        );
        if (!poolMap.has(key)) {
          poolMap.set(key, item.track);
        }
      }
    }
  } catch {
    // Ignore playlist error
  }

  const allTracks = Array.from(poolMap.values());
  if (allTracks.length === 0) {
    showToast(
      'Add some playlists or favorite tracks first to spin Forgotten Gem',
      'info',
    );
    return;
  }

  const currentItem = await api.Queue.getCurrentItem().catch(() => undefined);
  const currentTitle = currentItem?.track.title.toLowerCase();
  const trackStats = runtime.stats.trackStats;

  const ranked = allTracks
    .filter((t) => t.title.toLowerCase() !== currentTitle)
    .map((track) => {
      const k = normTrackKey(track.title, track.artists?.[0]?.name ?? '');
      return { track, plays: trackStats[k]?.plays ?? 0 };
    })
    .sort((a, b) => a.plays - b.plays);

  const candidates =
    ranked.length > 0 ? ranked : [{ track: allTracks[0], plays: 0 }];
  const sliceLen = Math.max(1, Math.ceil(candidates.length * 0.4));
  const chosen =
    candidates[Math.floor(Math.random() * sliceLen)]?.track ?? allTracks[0];

  await playTrackNow(api, chosen);
  const artist =
    chosen.artists?.map((a) => a.name).join(', ') || 'Unknown Artist';
  showToast(`Forgotten Gem: ${chosen.title} - ${artist}`, 'success');
};

const shuffleFavorites = async (api: NuclearPluginAPI) => {
  const favTracks = await api.Favorites.getTracks();
  if (favTracks.length === 0) {
    showToast('Heart some songs first to shuffle your favorites', 'info');
    return;
  }
  const shuffled = favTracks.map((f) => f.ref);
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  await playTrackList(api, shuffled, `${shuffled.length} favorite tracks`);
};

const triggerEndlessRadio = async (
  api: NuclearPluginAPI,
  seedTrack: Track,
) => {
  if (!runtime.config.endlessRadioEnabled || radioFetching) {
    return;
  }
  const artist = seedTrack.artists?.[0]?.name?.trim();
  if (!isValidArtistName(artist)) {
    return;
  }
  const seedKey = normTrackKey(seedTrack.title, artist);
  if (seedKey === lastEndlessSeedKey) {
    return;
  }
  radioFetching = true;
  lastEndlessSeedKey = seedKey;

  try {
    const queue = await api.Queue.getQueue();
    const existingKeys = new Set(
      queue.items.map((item) =>
        normTrackKey(item.track.title, item.track.artists?.[0]?.name ?? ''),
      ),
    );

    let candidates: Track[] = [];
    const matches = await findBestDeezerArtistMatches(api, artist, 2);
    for (const matched of matches) {
      if (!matched?.id) {
        continue;
      }
      const radioRes = await fetchJson<{ data?: DeezerTrackItem[] }>(
        api,
        `https://api.deezer.com/artist/${matched.id}/radio?limit=20`,
      );
      candidates = (radioRes?.data ?? [])
        .map((item) => mapDeezerTrack(item))
        .filter((t): t is Track => t !== null);
      if (candidates.length > 0) {
        break;
      }
    }

    if (candidates.length === 0) {
      const itunesRes = await fetchJson<{ results?: ItunesSearchResult[] }>(
        api,
        `https://itunes.apple.com/search?term=${encodeURIComponent(artist)}&entity=song&limit=20`,
      );
      candidates = (itunesRes?.results ?? [])
        .map((item) => mapItunesTrack(item))
        .filter((t): t is Track => t !== null);
    }

    const fresh: Track[] = [];
    for (const track of candidates) {
      const k = normTrackKey(track.title, track.artists?.[0]?.name ?? '');
      if (existingKeys.has(k)) {
        continue;
      }
      existingKeys.add(k);
      fresh.push(track);
    }

    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }

    const picked = fresh.slice(0, 5);
    if (picked.length > 0) {
      await api.Queue.addToQueue(picked);
      showToast(
        `Endless Radio: Queued ${picked.length} tracks inspired by ${artist}`,
        'info',
      );
    }
  } catch {
    // Silent fallback when offline
  } finally {
    radioFetching = false;
  }
};

const maybeTriggerEndlessRadioFromQueue = async (api: NuclearPluginAPI) => {
  if (!runtime.config.endlessRadioEnabled || radioFetching) {
    return;
  }
  try {
    const queue = await api.Queue.getQueue();
    const order = queue.playOrder;
    if (!order.itemIds.length) {
      return;
    }
    if (order.currentIndex < order.itemIds.length - 1) {
      return;
    }
    const activeId = order.itemIds[order.currentIndex];
    const currentItem =
      queue.items.find((it) => it.id === activeId) ??
      queue.items[queue.currentIndex];
    if (currentItem) {
      await triggerEndlessRadio(api, currentItem.track);
    }
  } catch {
    // Ignore queue inspection error
  }
};

// ---------------------------------------------------------------------------
// Shared Stylesheet (used by both Home DOM mount and React For You view)
// ---------------------------------------------------------------------------

const ensureStyles = () => {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    #${ROOT_ID} {
      width: 100%;
      flex-shrink: 0;
      margin-bottom: 24px;
    }
    #${ROOT_ID}.npd-hide-siblings ~ * {
      display: none !important;
    }
    .npd-container {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 20px;
      color: var(--foreground, inherit);
      box-sizing: border-box;
    }
    .npd-view-page {
      width: 100%;
      height: 100%;
      overflow-y: auto;
      padding: 24px;
      box-sizing: border-box;
      background: var(--background, transparent);
    }
    .npd-view-header {
      margin: 0 0 20px 0;
      font-size: 28px;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    .npd-banner {
      border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
      border-radius: 16px;
      padding: 18px;
      background: linear-gradient(
        135deg,
        color-mix(in srgb, var(--primary, #22c55e) 18%, transparent) 0%,
        var(--card, rgba(255, 255, 255, 0.04)) 85%
      );
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .npd-banner-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .npd-greeting {
      margin: 0;
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 19px;
      font-weight: 800;
      letter-spacing: -0.015em;
    }
    .npd-subtitle {
      margin: 4px 0 0 0;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      opacity: 0.8;
    }
    .npd-streak-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      border-radius: 999px;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 800;
      background: rgba(245, 158, 11, 0.18);
      color: #fbbf24;
      border: 1px solid rgba(245, 158, 11, 0.3);
    }
    .npd-actions-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .npd-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
      background: var(--background, rgba(0, 0, 0, 0.25));
      color: inherit;
      transition: transform 0.12s ease, opacity 0.12s ease, background 0.15s ease;
    }
    .npd-pill:hover {
      opacity: 0.92;
    }
    .npd-pill:active {
      transform: scale(0.96);
    }
    .npd-pill:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .npd-pill-primary {
      background: var(--primary, #22c55e);
      color: var(--primary-foreground, #09090b);
      border-color: transparent;
    }
    .npd-pill-active {
      border-color: rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.18);
      color: #34d399;
    }
    .npd-status-box {
      border: 1px solid var(--border, rgba(255, 255, 255, 0.12));
      border-radius: 12px;
      padding: 14px 16px;
      background: var(--card, rgba(255, 255, 255, 0.03));
      font-size: 12px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 10px;
      opacity: 0.85;
    }
    .npd-empty {
      border: 1px solid var(--border, rgba(255, 255, 255, 0.12));
      border-radius: 16px;
      padding: 28px 20px;
      background: var(--card, rgba(255, 255, 255, 0.03));
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 12px;
    }
    .npd-empty h3 {
      margin: 0;
      font-size: 16px;
      font-weight: 800;
    }
    .npd-empty p {
      margin: 0;
      max-width: 440px;
      font-size: 12px;
      opacity: 0.72;
      line-height: 1.5;
    }
    .npd-seed-form {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      width: 100%;
      max-width: 460px;
      margin-top: 4px;
    }
    .npd-seed-input {
      flex: 1;
      min-width: 210px;
      padding: 8px 12px;
      border-radius: 999px;
      border: 1px solid var(--border, rgba(255, 255, 255, 0.16));
      background: var(--background, rgba(0, 0, 0, 0.25));
      color: inherit;
      font-size: 12px;
      outline: none;
    }
    .npd-section {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .npd-section-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .npd-section-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .npd-section-title {
      margin: 0;
      font-size: 15px;
      font-weight: 800;
      letter-spacing: -0.01em;
    }
    .npd-section-sub {
      margin: 2px 0 0 0;
      font-size: 11px;
      opacity: 0.65;
    }
    .npd-avatar-sm {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      object-fit: cover;
      flex-shrink: 0;
    }
    .npd-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    @media (max-width: 1100px) {
      .npd-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 600px) {
      .npd-grid {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .npd-track-tile {
      border: 1px solid var(--border, rgba(255, 255, 255, 0.12));
      border-radius: 12px;
      background: var(--card, rgba(255, 255, 255, 0.04));
      padding: 8px;
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .npd-track-tile:hover {
      background: var(--muted, rgba(255, 255, 255, 0.08));
    }
    .npd-track-main {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: 1;
      min-width: 0;
      background: transparent;
      border: none;
      color: inherit;
      padding: 0;
      text-align: left;
      cursor: pointer;
    }
    .npd-thumb-44 {
      width: 44px;
      height: 44px;
      border-radius: 8px;
      overflow: hidden;
      flex-shrink: 0;
      position: relative;
      background: var(--background, rgba(0, 0, 0, 0.28));
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .npd-thumb-44 img,
    .npd-card-img img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .npd-thumb-hover {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(0, 0, 0, 0.45);
      color: #ffffff;
      opacity: 0;
      transition: opacity 0.15s ease;
    }
    .npd-track-tile:hover .npd-thumb-hover {
      opacity: 1;
    }
    .npd-text-col {
      flex: 1;
      min-width: 0;
    }
    .npd-title-sm {
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .npd-sub-sm {
      font-size: 11px;
      opacity: 0.72;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .npd-reason {
      font-size: 10px;
      opacity: 0.55;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .npd-icon-btn {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      border: none;
      background: transparent;
      color: inherit;
      opacity: 0.7;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      cursor: pointer;
      transition: background 0.12s ease, opacity 0.12s ease;
    }
    .npd-icon-btn:hover {
      background: var(--background, rgba(255, 255, 255, 0.12));
      opacity: 1;
    }
    .npd-card-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 10px;
      width: 100%;
    }
    .npd-card-grid-wide {
      grid-template-columns: repeat(auto-fill, minmax(164px, 1fr));
    }
    .npd-card-grid .npd-card {
      width: auto;
      min-width: 0;
    }
    .npd-row {
      display: flex;
      gap: 10px;
      overflow-x: auto;
      scroll-behavior: smooth;
      padding-bottom: 2px;
      scrollbar-width: none;
      -ms-overflow-style: none;
    }
    .npd-row::-webkit-scrollbar {
      display: none;
    }
    .npd-arrow-group {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .npd-arrow-btn {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
      background: var(--background, rgba(0, 0, 0, 0.25));
      color: inherit;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.12s ease, opacity 0.12s ease, transform 0.12s ease;
    }
    .npd-arrow-btn:hover:not(:disabled) {
      background: var(--muted, rgba(255, 255, 255, 0.12));
    }
    .npd-arrow-btn:active:not(:disabled) {
      transform: scale(0.94);
    }
    .npd-arrow-btn:disabled {
      opacity: 0.35;
      cursor: default;
    }
    .npd-card {
      width: 150px;
      flex-shrink: 0;
      border: 1px solid var(--border, rgba(255, 255, 255, 0.12));
      border-radius: 12px;
      background: var(--card, rgba(255, 255, 255, 0.04));
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      text-align: left;
      color: inherit;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.12s ease;
    }
    .npd-card-wide {
      width: 164px;
    }
    .npd-card:hover {
      background: var(--muted, rgba(255, 255, 255, 0.08));
    }
    .npd-card-static {
      cursor: default;
    }
    .npd-card-img {
      width: 100%;
      aspect-ratio: 1 / 1;
      border-radius: 8px;
      overflow: hidden;
      position: relative;
      background: var(--background, rgba(0, 0, 0, 0.28));
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .npd-card-img-round {
      border-radius: 999px;
    }
    .npd-play-badge {
      position: absolute;
      right: 6px;
      bottom: 6px;
      width: 28px;
      height: 28px;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.72);
      color: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .npd-artist-play-btn {
      position: absolute;
      right: 2px;
      bottom: 2px;
      width: 32px;
      height: 32px;
      border-radius: 999px;
      border: 2px solid var(--background, #09090b);
      background: var(--primary, #22c55e);
      color: var(--primary-foreground, #09090b);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      transition: transform 0.12s ease;
    }
    .npd-artist-play-btn:hover {
      transform: scale(1.06);
    }
    .npd-year-badge {
      position: absolute;
      top: 6px;
      left: 6px;
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 10px;
      font-weight: 700;
      font-family: monospace;
      background: rgba(0, 0, 0, 0.72);
      color: #ffffff;
    }
    .npd-mix-actions {
      margin-top: auto;
      display: flex;
      align-items: center;
      gap: 6px;
      padding-top: 2px;
    }
    .npd-mix-play {
      flex: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      border: none;
      border-radius: 8px;
      padding: 6px 8px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      background: var(--primary, #22c55e);
      color: var(--primary-foreground, #09090b);
    }
    .npd-mix-save {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--border, rgba(255, 255, 255, 0.14));
      border-radius: 8px;
      padding: 6px 8px;
      background: var(--background, rgba(0, 0, 0, 0.25));
      color: inherit;
      cursor: pointer;
    }
    .npd-link-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: none;
      background: transparent;
      color: inherit;
      font-size: 12px;
      font-weight: 700;
      opacity: 0.72;
      cursor: pointer;
      padding: 0;
    }
    .npd-link-btn:hover {
      opacity: 1;
    }
    .npd-artist-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    @keyframes npd-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    .npd-spin {
      animation: npd-spin 0.9s linear infinite;
    }
    #${TOAST_ID}.npd-toast {
      position: fixed;
      right: 20px;
      bottom: 92px;
      z-index: 99999;
      display: none;
      align-items: center;
      max-width: 360px;
      padding: 10px 14px;
      border-radius: 10px;
      border: 1px solid var(--border, rgba(255, 255, 255, 0.16));
      background: var(--card, #18181b);
      color: var(--foreground, #fafafa);
      font-size: 12px;
      font-weight: 700;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
      pointer-events: none;
    }
    #${TOAST_ID}.npd-toast-success {
      border-color: rgba(34, 197, 94, 0.45);
    }
    #${TOAST_ID}.npd-toast-error {
      border-color: rgba(239, 68, 68, 0.55);
    }
  `;
  document.head.appendChild(style);
};

// ---------------------------------------------------------------------------
// Derived Dashboard Snapshot (shared by React view & DOM Home mount)
// ---------------------------------------------------------------------------

type JumpBackItem = {
  key: string;
  title: string;
  artist: string;
  coverUrl?: string;
};

type DashboardSnapshot = {
  greeting: { text: string; icon: IconName };
  persona: ListeningPersona;
  minutes: number;
  streak: number;
  topTracks: JumpBackItem[];
  topArtists: ArtistStat[];
  playlists: PlaylistIndexEntry[];
  hasSeeds: boolean;
  feed: PersonalizedFeedData | null;
  loading: boolean;
  playingArtistId: string | null;
  favoriteTracksCount: number;
  config: PluginConfig;
};

const getSnapshot = (): DashboardSnapshot => {
  const { stats, feed, loading, playingArtistId, playlists, config } = runtime;
  const topTracks = Object.values(stats.trackStats)
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
    .slice(0, 8);
  const topArtists = Object.values(stats.artistStats)
    .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
    .slice(0, 6);
  const customSeeds = parseCustomSeeds(config.customSeedArtists);
  const hasSeeds =
    customSeeds.length > 0 ||
    topArtists.length > 0 ||
    runtime.favoriteTracksCount > 0 ||
    runtime.favoriteArtistsCount > 0 ||
    playlists.length > 0 ||
    Boolean(feed && feed.seedArtists.length > 0);

  return {
    greeting: greetingForHour(new Date().getHours()),
    persona: computeListeningPersona(stats.hourBuckets),
    minutes: Math.round(stats.totalSeconds / 60),
    streak: computeListeningStreak(stats.activeDays),
    topTracks,
    topArtists,
    playlists: playlists.slice(0, 8),
    hasSeeds,
    feed,
    loading,
    playingArtistId,
    favoriteTracksCount: runtime.favoriteTracksCount,
    config,
  };
};

const toggleEndlessRadio = async (api: NuclearPluginAPI) => {
  const next = !runtime.config.endlessRadioEnabled;
  runtime.config.endlessRadioEnabled = next;
  await api.Settings.set(SETTING_IDS.ENDLESS_RADIO, next);
  showToast(next ? 'Endless Radio ON' : 'Endless Radio OFF', 'info');
  notifyUi();
  if (next) {
    void maybeTriggerEndlessRadioFromQueue(api);
  }
};

const applyQuickSeedInput = async (api: NuclearPluginAPI, rawValue: string) => {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return;
  }
  const existing = parseCustomSeeds(runtime.config.customSeedArtists);
  const added = parseCustomSeeds(trimmed);
  const merged = Array.from(new Set([...existing, ...added])).join(', ');
  runtime.config.customSeedArtists = merged;
  await api.Settings.set(SETTING_IDS.CUSTOM_SEED_ARTISTS, merged);
  showToast(`Added seed artists: ${added.join(', ')}`, 'success');
  void refreshFeed(api, true);
};

// ---------------------------------------------------------------------------
// Imperative DOM Renderer for Home /dashboard Mount (zero innerHTML)
// ---------------------------------------------------------------------------

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

const makeImgBox = (
  url: string | undefined,
  boxClass: string,
  fallbackIcon: IconName,
  fallbackSize: number,
  overlayIcon?: IconName,
): HTMLDivElement => {
  const box = el('div', boxClass);
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    img.loading = 'lazy';
    box.appendChild(img);
  } else {
    const placeholder = el('div');
    placeholder.style.opacity = '0.42';
    placeholder.style.display = 'flex';
    placeholder.appendChild(createSvgIcon(fallbackIcon, fallbackSize));
    box.appendChild(placeholder);
  }
  if (overlayIcon) {
    const hover = el('div', 'npd-thumb-hover');
    hover.appendChild(createSvgIcon(overlayIcon, 14, { filled: true }));
    box.appendChild(hover);
  }
  return box;
};

let activeCarouselSyncs: Array<() => void> = [];

type DomShelfOptions<T> = {
  shelfKey: string;
  titleText: string;
  avatarUrl?: string;
  items: T[];
  wide?: boolean;
  layoutMode: ShelfLayoutMode;
  containerWidth: number;
  headerExtras?: HTMLElement[];
  renderCard: (item: T) => HTMLElement;
};

const renderDomShelf = <T,>(options: DomShelfOptions<T>): HTMLElement => {
  const sec = el('section', 'npd-section');
  const head = el('div', 'npd-section-head');
  const left = el('div', 'npd-section-title-wrap');

  if (options.avatarUrl) {
    const avatar = document.createElement('img');
    avatar.src = options.avatarUrl;
    avatar.alt = '';
    avatar.className = 'npd-avatar-sm';
    left.appendChild(avatar);
  }
  left.appendChild(el('h3', 'npd-section-title', options.titleText));
  head.appendChild(left);

  const rightControls = el('div', 'npd-actions-row');
  if (options.headerExtras) {
    for (const extra of options.headerExtras) {
      rightControls.appendChild(extra);
    }
  }

  if (options.layoutMode === 'carousel') {
    const row = el('div', 'npd-row');
    row.dataset.npdRow = options.shelfKey;
    for (const item of options.items) {
      row.appendChild(options.renderCard(item));
    }

    const arrowGroup = el('div', 'npd-arrow-group');
    const leftBtn = el('button', 'npd-arrow-btn');
    leftBtn.type = 'button';
    leftBtn.title = 'Previous';
    leftBtn.setAttribute('aria-label', `Scroll ${options.titleText} left`);
    leftBtn.appendChild(createSvgIcon('chevronLeft', 15));

    const rightBtn = el('button', 'npd-arrow-btn');
    rightBtn.type = 'button';
    rightBtn.title = 'Next';
    rightBtn.setAttribute('aria-label', `Scroll ${options.titleText} right`);
    rightBtn.appendChild(createSvgIcon('chevronRight', 15));

    const updateArrows = () => {
      leftBtn.disabled = row.scrollLeft <= 2;
      rightBtn.disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
    };

    leftBtn.addEventListener('click', () => {
      const step = Math.max(240, Math.floor(row.clientWidth * 0.8));
      row.scrollBy({ left: -step, behavior: 'smooth' });
    });
    rightBtn.addEventListener('click', () => {
      const step = Math.max(240, Math.floor(row.clientWidth * 0.8));
      row.scrollBy({ left: step, behavior: 'smooth' });
    });
    row.addEventListener('scroll', updateArrows, { passive: true });
    activeCarouselSyncs.push(updateArrows);

    arrowGroup.appendChild(leftBtn);
    arrowGroup.appendChild(rightBtn);
    rightControls.appendChild(arrowGroup);

    if (rightControls.childElementCount > 0) {
      head.appendChild(rightControls);
    }
    sec.appendChild(head);
    sec.appendChild(row);
    return sec;
  }

  const minCardWidth = options.wide ? 164 : 150;
  const rowLimit = computeGridCols(options.containerWidth, minCardWidth);
  const isExpanded = expandedShelves.has(options.shelfKey);
  const canExpand = options.items.length > rowLimit;
  const visibleItems =
    canExpand && !isExpanded ? options.items.slice(0, rowLimit) : options.items;

  if (canExpand) {
    const toggleBtn = el(
      'button',
      'npd-link-btn',
      isExpanded ? 'Show less' : `Show all (${options.items.length})`,
    );
    toggleBtn.type = 'button';
    toggleBtn.addEventListener('click', () =>
      toggleShelfExpanded(options.shelfKey),
    );
    rightControls.appendChild(toggleBtn);
  }

  if (rightControls.childElementCount > 0) {
    head.appendChild(rightControls);
  }
  sec.appendChild(head);

  const grid = el(
    'div',
    options.wide ? 'npd-card-grid npd-card-grid-wide' : 'npd-card-grid',
  );
  for (const item of visibleItems) {
    grid.appendChild(options.renderCard(item));
  }
  sec.appendChild(grid);
  return sec;
};

const buildDashboardDom = (
  api: NuclearPluginAPI,
  snap: DashboardSnapshot,
  isHomeDashboard: boolean,
  containerWidth = 0,
): HTMLDivElement => {
  activeCarouselSyncs = [];
  const container = el('div', 'npd-container');

  // 1. Greeting + Persona Banner
  const banner = el('div', 'npd-banner');
  const bannerTop = el('div', 'npd-banner-top');
  const bannerLeft = el('div');

  const heading = el('h2', 'npd-greeting');
  heading.appendChild(createSvgIcon(snap.greeting.icon, 19));
  heading.appendChild(document.createTextNode(snap.greeting.text));
  bannerLeft.appendChild(heading);

  const sub = el('p', 'npd-subtitle');
  sub.appendChild(createSvgIcon(snap.persona.icon, 13));
  const personaStrong = el('strong', undefined, snap.persona.title);
  sub.appendChild(personaStrong);
  const statsSpan = el(
    'span',
    undefined,
    `• ${snap.minutes} min listened${snap.streak > 0 ? ` • ${snap.streak}d streak` : ''}`,
  );
  sub.appendChild(statsSpan);
  bannerLeft.appendChild(sub);
  bannerTop.appendChild(bannerLeft);

  if (snap.streak > 0) {
    const badge = el('span', 'npd-streak-badge');
    badge.appendChild(createSvgIcon('flame', 13));
    badge.appendChild(document.createTextNode(`${snap.streak}d`));
    bannerTop.appendChild(badge);
  }
  banner.appendChild(bannerTop);

  if (snap.config.showQuickActions) {
    const actionsRow = el('div', 'npd-actions-row');

    const gemBtn = el('button', 'npd-pill npd-pill-primary');
    gemBtn.type = 'button';
    gemBtn.appendChild(createSvgIcon('dices', 14));
    gemBtn.appendChild(document.createTextNode('Forgotten Gem'));
    gemBtn.addEventListener('click', () => void spinForgottenGem(api));
    actionsRow.appendChild(gemBtn);

    if (snap.favoriteTracksCount > 0) {
      const favBtn = el('button', 'npd-pill');
      favBtn.type = 'button';
      favBtn.appendChild(
        createSvgIcon('heart', 13, { filled: true, color: '#f43f5e' }),
      );
      favBtn.appendChild(
        document.createTextNode(
          `Shuffle Favorites (${snap.favoriteTracksCount})`,
        ),
      );
      favBtn.addEventListener('click', () => void shuffleFavorites(api));
      actionsRow.appendChild(favBtn);
    }

    const radioBtn = el(
      'button',
      `npd-pill${snap.config.endlessRadioEnabled ? ' npd-pill-active' : ''}`,
    );
    radioBtn.type = 'button';
    radioBtn.appendChild(createSvgIcon('radio', 13));
    radioBtn.appendChild(
      document.createTextNode(
        `Endless Radio ${snap.config.endlessRadioEnabled ? 'ON' : 'OFF'}`,
      ),
    );
    radioBtn.addEventListener('click', () => void toggleEndlessRadio(api));
    actionsRow.appendChild(radioBtn);

    if (snap.hasSeeds) {
      const refreshBtn = el('button', 'npd-pill');
      refreshBtn.type = 'button';
      refreshBtn.disabled = snap.loading;
      refreshBtn.appendChild(
        createSvgIcon('refresh', 13, {
          className: snap.loading ? 'npd-spin' : undefined,
        }),
      );
      refreshBtn.appendChild(document.createTextNode('Refresh Feed'));
      refreshBtn.addEventListener('click', () => void refreshFeed(api, true));
      actionsRow.appendChild(refreshBtn);
    }

    if (isHomeDashboard && snap.config.homeDisplayMode !== 'sidebar-only') {
      const nextMode: HomeDisplayMode =
        snap.config.homeDisplayMode === 'replace' ? 'above' : 'replace';
      const modeBtn = el('button', 'npd-pill');
      modeBtn.type = 'button';
      modeBtn.appendChild(createSvgIcon('layers', 13));
      modeBtn.appendChild(
        document.createTextNode(
          nextMode === 'above' ? 'Show Other Charts' : 'Focus For You',
        ),
      );
      modeBtn.addEventListener('click', () => {
        runtime.config.homeDisplayMode = nextMode;
        void api.Settings.set(SETTING_IDS.HOME_DISPLAY_MODE, nextMode);
        notifyUi();
      });
      actionsRow.appendChild(modeBtn);
    }

    banner.appendChild(actionsRow);
  }
  container.appendChild(banner);

  // 2. Loading indicator
  if (snap.loading && !snap.feed) {
    const statusBox = el('div', 'npd-status-box');
    statusBox.appendChild(createSvgIcon('loader', 15, { className: 'npd-spin' }));
    statusBox.appendChild(
      document.createTextNode(
        'Building recommendations from your listening library...',
      ),
    );
    container.appendChild(statusBox);
  }

  // 3. Cold-start Empty State
  if (!snap.hasSeeds && !snap.loading) {
    const empty = el('div', 'npd-empty');
    const emptyIcon = el('div');
    emptyIcon.style.opacity = '0.5';
    emptyIcon.appendChild(createSvgIcon('music', 34));
    empty.appendChild(emptyIcon);

    empty.appendChild(
      el('h3', undefined, 'Start listening to build your feed'),
    );
    empty.appendChild(
      el(
        'p',
        undefined,
        'Play a few songs, favorite tracks, import a playlist, or enter favorite artists below to generate recommendations right away.',
      ),
    );

    const form = el('form', 'npd-seed-form');
    const input = el('input', 'npd-seed-input');
    input.type = 'text';
    input.placeholder = 'Enter artists (e.g. Daft Punk, Radiohead, Nujabes)';
    const seedSubmit = el('button', 'npd-pill npd-pill-primary');
    seedSubmit.type = 'submit';
    seedSubmit.appendChild(createSvgIcon('sparkles', 13));
    seedSubmit.appendChild(document.createTextNode('Build Feed'));
    form.appendChild(input);
    form.appendChild(seedSubmit);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void applyQuickSeedInput(api, input.value);
    });
    empty.appendChild(form);

    const navRow = el('div', 'npd-actions-row');
    navRow.style.justifyContent = 'center';
    const searchBtn = el('button', 'npd-pill');
    searchBtn.type = 'button';
    searchBtn.textContent = 'Search Music';
    searchBtn.addEventListener(
      'click',
      () => void api.Navigation.navigate('/search'),
    );
    const plBtn = el('button', 'npd-pill');
    plBtn.type = 'button';
    plBtn.textContent = 'Playlists';
    plBtn.addEventListener(
      'click',
      () => void api.Navigation.navigate('/playlists'),
    );
    navRow.appendChild(searchBtn);
    navRow.appendChild(plBtn);
    empty.appendChild(navRow);

    container.appendChild(empty);
  }

  // 4. Recommended for You
  if (snap.feed && snap.feed.recommendedTracks.length > 0) {
    const sec = el('section', 'npd-section');
    const head = el('div', 'npd-section-head');
    const titleWrap = el('div');
    titleWrap.appendChild(el('h3', 'npd-section-title', 'Recommended for You'));
    if (snap.feed.seedArtists.length > 0) {
      titleWrap.appendChild(
        el(
          'p',
          'npd-section-sub',
          `Based on ${snap.feed.seedArtists.slice(0, 3).join(', ')}`,
        ),
      );
    }
    head.appendChild(titleWrap);

    const btns = el('div', 'npd-actions-row');
    const playMixBtn = el('button', 'npd-pill npd-pill-primary');
    playMixBtn.type = 'button';
    playMixBtn.appendChild(createSvgIcon('play', 12, { filled: true }));
    playMixBtn.appendChild(document.createTextNode('Play Mix'));
    playMixBtn.addEventListener('click', () => {
      if (snap.feed) {
        void playTrackList(
          api,
          snap.feed.recommendedTracks.map((i) => i.track),
          'Recommended Mix',
        );
      }
    });
    const queueAllBtn = el('button', 'npd-pill');
    queueAllBtn.type = 'button';
    queueAllBtn.appendChild(createSvgIcon('plus', 12));
    queueAllBtn.appendChild(document.createTextNode('Queue All'));
    queueAllBtn.addEventListener('click', () => {
      if (snap.feed) {
        void queueTrackList(
          api,
          snap.feed.recommendedTracks.map((i) => i.track),
          'Recommended Mix',
        );
      }
    });
    btns.appendChild(playMixBtn);
    btns.appendChild(queueAllBtn);
    head.appendChild(btns);
    sec.appendChild(head);

    const grid = el('div', 'npd-grid');
    for (const item of snap.feed.recommendedTracks) {
      const tile = el('div', 'npd-track-tile');
      const mainBtn = el('button', 'npd-track-main');
      mainBtn.type = 'button';
      const coverUrl =
        pickThumb(item.track.artwork) ?? pickThumb(item.track.album?.artwork);
      mainBtn.appendChild(
        makeImgBox(coverUrl, 'npd-thumb-44', 'music', 16, 'play'),
      );
      const col = el('div', 'npd-text-col');
      col.appendChild(el('div', 'npd-title-sm', item.track.title));
      col.appendChild(
        el(
          'div',
          'npd-sub-sm',
          item.track.artists?.map((a) => a.name).join(', ') || 'Unknown Artist',
        ),
      );
      col.appendChild(el('div', 'npd-reason', item.reason));
      mainBtn.appendChild(col);
      mainBtn.addEventListener(
        'click',
        () => void playTrackNow(api, item.track),
      );

      const addBtn = el('button', 'npd-icon-btn');
      addBtn.type = 'button';
      addBtn.title = 'Add to queue';
      addBtn.setAttribute('aria-label', `Add ${item.track.title} to queue`);
      addBtn.appendChild(createSvgIcon('plus', 14));
      addBtn.addEventListener(
        'click',
        () => void queueSingleTrack(api, item.track),
      );

      tile.appendChild(mainBtn);
      tile.appendChild(addBtn);
      grid.appendChild(tile);
    }
    sec.appendChild(grid);
    container.appendChild(sec);
  }

  // 5. "Because You Listen to <Artist>" Shelves
  if (snap.feed) {
    for (const shelf of snap.feed.artistShelves) {
      const radioBtn = el('button', 'npd-pill');
      radioBtn.type = 'button';
      radioBtn.appendChild(createSvgIcon('play', 11, { filled: true }));
      radioBtn.appendChild(document.createTextNode('Play Radio'));
      radioBtn.addEventListener(
        'click',
        () => void playTrackList(api, shelf.tracks, `${shelf.seedArtist} Radio`),
      );

      container.appendChild(
        renderDomShelf({
          shelfKey: `shelf:${shelf.seedArtist}`,
          titleText: `Because You Listen to ${shelf.seedArtist}`,
          avatarUrl: shelf.seedImageUrl,
          items: shelf.tracks,
          layoutMode: snap.config.shelfLayout,
          containerWidth,
          headerExtras: [radioBtn],
          renderCard: (track) => {
            const card = el('button', 'npd-card');
            card.type = 'button';
            const coverUrl =
              pickThumb(track.artwork) ?? pickThumb(track.album?.artwork);
            const box = makeImgBox(coverUrl, 'npd-card-img', 'music', 26);
            const badge = el('div', 'npd-play-badge');
            badge.appendChild(createSvgIcon('play', 12, { filled: true }));
            box.appendChild(badge);
            card.appendChild(box);
            card.appendChild(el('div', 'npd-title-sm', track.title));
            card.appendChild(
              el(
                'div',
                'npd-sub-sm',
                track.artists?.map((a) => a.name).join(', ') || '',
              ),
            );
            card.addEventListener('click', () => void playTrackNow(api, track));
            return card;
          },
        }),
      );
    }
  }

  // 6. Similar Artists
  if (snap.feed && snap.feed.similarArtists.length > 0) {
    container.appendChild(
      renderDomShelf({
        shelfKey: 'similar-artists',
        titleText: 'Similar Artists',
        items: snap.feed.similarArtists,
        layoutMode: snap.config.shelfLayout,
        containerWidth,
        renderCard: (artist) => {
          const card = el('div', 'npd-card npd-card-static');
          const imgWrap = el('div');
          imgWrap.style.position = 'relative';
          imgWrap.style.width = '100%';
          imgWrap.style.aspectRatio = '1 / 1';

          const navBtn = el('button', 'npd-card-img npd-card-img-round');
          navBtn.type = 'button';
          navBtn.style.border = 'none';
          navBtn.style.padding = '0';
          navBtn.style.cursor = 'pointer';
          navBtn.setAttribute('aria-label', `Search ${artist.name}`);
          if (artist.imageUrl) {
            const img = document.createElement('img');
            img.src = artist.imageUrl;
            img.alt = artist.name;
            img.loading = 'lazy';
            navBtn.appendChild(img);
          } else {
            const placeholder = el('div');
            placeholder.style.opacity = '0.42';
            placeholder.appendChild(createSvgIcon('user', 28));
            navBtn.appendChild(placeholder);
          }
          navBtn.addEventListener(
            'click',
            () =>
              void api.Navigation.navigate(
                `/search?q=${encodeURIComponent(artist.name)}`,
              ),
          );
          imgWrap.appendChild(navBtn);

          const isPlayingThis = snap.playingArtistId === artist.id;
          const playBtn = el('button', 'npd-artist-play-btn');
          playBtn.type = 'button';
          playBtn.disabled = isPlayingThis;
          playBtn.setAttribute('aria-label', `Play ${artist.name}`);
          playBtn.appendChild(
            isPlayingThis
              ? createSvgIcon('loader', 13, { className: 'npd-spin' })
              : createSvgIcon('play', 13, { filled: true }),
          );
          playBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void playSimilarArtistMix(api, artist);
          });
          imgWrap.appendChild(playBtn);
          card.appendChild(imgWrap);

          const labelBtn = el('button');
          labelBtn.type = 'button';
          labelBtn.style.background = 'transparent';
          labelBtn.style.border = 'none';
          labelBtn.style.padding = '0';
          labelBtn.style.textAlign = 'left';
          labelBtn.style.color = 'inherit';
          labelBtn.style.cursor = 'pointer';
          labelBtn.appendChild(el('div', 'npd-title-sm', artist.name));
          labelBtn.appendChild(el('div', 'npd-sub-sm', artist.reason));
          labelBtn.addEventListener(
            'click',
            () =>
              void api.Navigation.navigate(
                `/search?q=${encodeURIComponent(artist.name)}`,
              ),
          );
          card.appendChild(labelBtn);
          return card;
        },
      }),
    );
  }

  // 7. Albums & Releases
  if (snap.feed && snap.feed.albums.length > 0) {
    container.appendChild(
      renderDomShelf({
        shelfKey: 'albums',
        titleText: 'Albums & Releases',
        items: snap.feed.albums,
        layoutMode: snap.config.shelfLayout,
        containerWidth,
        renderCard: (album) => {
          const card = el('button', 'npd-card');
          card.type = 'button';
          const box = makeImgBox(album.coverUrl, 'npd-card-img', 'disc', 28);
          const releaseYear = album.releaseDate?.slice(0, 4);
          if (releaseYear) {
            box.appendChild(el('span', 'npd-year-badge', releaseYear));
          }
          card.appendChild(box);
          card.appendChild(el('div', 'npd-title-sm', album.title));
          card.appendChild(el('div', 'npd-sub-sm', album.artistName));
          card.addEventListener(
            'click',
            () => void playRecommendedAlbum(api, album),
          );
          return card;
        },
      }),
    );
  }

  // 8. Mixes for You
  if (snap.feed && snap.feed.mixes.length > 0) {
    container.appendChild(
      renderDomShelf({
        shelfKey: 'mixes',
        titleText: 'Mixes for You',
        items: snap.feed.mixes,
        wide: true,
        layoutMode: snap.config.shelfLayout,
        containerWidth,
        renderCard: (mix) => {
          const card = el('div', 'npd-card npd-card-wide npd-card-static');
          card.appendChild(
            makeImgBox(mix.pictureUrl, 'npd-card-img', 'listMusic', 28),
          );
          card.appendChild(el('div', 'npd-title-sm', mix.title));
          card.appendChild(
            el(
              'div',
              'npd-sub-sm',
              `${mix.trackCount} tracks • ${mix.seedArtist}`,
            ),
          );

          const mixActions = el('div', 'npd-mix-actions');
          const playBtn = el('button', 'npd-mix-play');
          playBtn.type = 'button';
          playBtn.appendChild(createSvgIcon('play', 11, { filled: true }));
          playBtn.appendChild(document.createTextNode('Play'));
          playBtn.addEventListener(
            'click',
            () => void playOrSaveRecommendedMix(api, mix, 'play'),
          );

          const saveBtn = el('button', 'npd-mix-save');
          saveBtn.type = 'button';
          saveBtn.title = 'Save to Playlists';
          saveBtn.setAttribute('aria-label', `Save ${mix.title}`);
          saveBtn.appendChild(createSvgIcon('bookmark', 12));
          saveBtn.addEventListener(
            'click',
            () => void playOrSaveRecommendedMix(api, mix, 'save'),
          );

          mixActions.appendChild(playBtn);
          mixActions.appendChild(saveBtn);
          card.appendChild(mixActions);
          return card;
        },
      }),
    );
  }

  // 9. Jump Back In
  if (snap.topTracks.length > 0) {
    const sec = el('section', 'npd-section');
    sec.appendChild(el('h3', 'npd-section-title', 'Jump Back In'));
    const grid = el('div', 'npd-grid');
    for (const item of snap.topTracks) {
      const tile = el('div', 'npd-track-tile');
      const btn = el('button', 'npd-track-main');
      btn.type = 'button';
      btn.appendChild(
        makeImgBox(item.coverUrl, 'npd-thumb-44', 'music', 16, 'play'),
      );
      const col = el('div', 'npd-text-col');
      col.appendChild(el('div', 'npd-title-sm', item.title));
      col.appendChild(el('div', 'npd-sub-sm', item.artist));
      btn.appendChild(col);
      btn.addEventListener(
        'click',
        () =>
          void playTrackNow(api, {
            title: item.title,
            artists: [
              {
                name: item.artist,
                roles: ['main'],
                source: { provider: PLUGIN_PROVIDER_ID, id: item.artist },
              },
            ],
            artwork: item.coverUrl
              ? { items: [{ url: item.coverUrl, purpose: 'thumbnail' }] }
              : undefined,
            source: { provider: PLUGIN_PROVIDER_ID, id: item.key },
          }),
      );
      tile.appendChild(btn);
      grid.appendChild(tile);
    }
    sec.appendChild(grid);
    container.appendChild(sec);
  }

  // 10. Your Playlists
  if (snap.playlists.length > 0) {
    const seeAllBtn = el('button', 'npd-link-btn');
    seeAllBtn.type = 'button';
    seeAllBtn.appendChild(document.createTextNode('See all'));
    seeAllBtn.appendChild(createSvgIcon('arrowRight', 13));
    seeAllBtn.addEventListener(
      'click',
      () => void api.Navigation.navigate('/playlists'),
    );

    container.appendChild(
      renderDomShelf({
        shelfKey: 'your-playlists',
        titleText: 'Your Playlists',
        items: snap.playlists,
        layoutMode: snap.config.shelfLayout,
        containerWidth,
        headerExtras: [seeAllBtn],
        renderCard: (pl) => {
          const card = el('button', 'npd-card');
          card.type = 'button';
          const thumbUrl = pl.thumbnails?.[0] ?? pickThumb(pl.artwork);
          card.appendChild(makeImgBox(thumbUrl, 'npd-card-img', 'listMusic', 28));
          card.appendChild(el('div', 'npd-title-sm', pl.name));
          card.appendChild(
            el(
              'div',
              'npd-sub-sm',
              `${pl.itemCount} track${pl.itemCount === 1 ? '' : 's'}`,
            ),
          );
          card.addEventListener(
            'click',
            () => void api.Navigation.navigate(`/playlists/${pl.id}`),
          );
          return card;
        },
      }),
    );
  }

  // 11. Your Top Artists
  if (snap.topArtists.length > 0) {
    const sec = el('section', 'npd-section');
    sec.appendChild(el('h3', 'npd-section-title', 'Your Top Artists'));
    const pills = el('div', 'npd-artist-pills');
    for (const artist of snap.topArtists) {
      const btn = el('button', 'npd-pill');
      btn.type = 'button';
      btn.appendChild(document.createTextNode(`${artist.name} `));
      const count = el('span', undefined, `(${artist.plays})`);
      count.style.opacity = '0.65';
      count.style.fontFamily = 'monospace';
      count.style.fontSize = '11px';
      btn.appendChild(count);
      btn.addEventListener(
        'click',
        () =>
          void api.Navigation.navigate(
            `/search?q=${encodeURIComponent(artist.name)}`,
          ),
      );
      pills.appendChild(btn);
    }
    sec.appendChild(pills);
    container.appendChild(sec);
  }

  return container;
};

const findDashboardViewport = (): HTMLElement | null => {
  if (typeof document === 'undefined') {
    return null;
  }
  const view = document.querySelector('[data-testid="dashboard-view"]');
  if (!(view instanceof HTMLElement)) {
    return null;
  }
  const viewport =
    view.querySelector('.scrollbar-hide') ?? view.lastElementChild?.firstElementChild;
  return viewport instanceof HTMLElement ? viewport : null;
};

const syncHomeDashboardDom = () => {
  if (typeof document === 'undefined' || !runtime.api) {
    return;
  }
  ensureStyles();

  const mode = runtime.config.homeDisplayMode;
  const existingRoot = document.getElementById(ROOT_ID);

  if (mode === 'sidebar-only') {
    existingRoot?.remove();
    return;
  }

  const viewport = findDashboardViewport();
  if (!viewport) {
    return;
  }

  let root = existingRoot;
  if (!root) {
    root = document.createElement('div');
    root.id = ROOT_ID;
  }
  if (root.parentElement !== viewport || viewport.firstChild !== root) {
    viewport.insertBefore(root, viewport.firstChild);
  }

  root.className = mode === 'replace' ? 'npd-hide-siblings' : '';

  // Skip re-render if user is actively typing in the cold-start seed input
  const activeEl = document.activeElement;
  if (activeEl instanceof HTMLInputElement && root.contains(activeEl)) {
    return;
  }

  if (homeResizeObserver && homeObservedRoot !== root) {
    homeResizeObserver.disconnect();
    homeResizeObserver = null;
    homeObservedRoot = null;
  }
  if (!homeResizeObserver && typeof ResizeObserver !== 'undefined') {
    homeObservedRoot = root;
    homeResizeObserver = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width ?? root?.clientWidth ?? 0;
      if (nextWidth <= 0) {
        return;
      }
      const prevWidth = homeContainerWidth;
      homeContainerWidth = nextWidth;
      if (
        runtime.config.shelfLayout === 'grid' &&
        (computeGridCols(prevWidth, 150) !== computeGridCols(nextWidth, 150) ||
          computeGridCols(prevWidth, 164) !== computeGridCols(nextWidth, 164))
      ) {
        scheduleDomSync();
      } else if (runtime.config.shelfLayout === 'carousel') {
        for (const fn of activeCarouselSyncs) {
          fn();
        }
      }
    });
    homeResizeObserver.observe(root);
  }

  if (homeContainerWidth <= 0) {
    homeContainerWidth =
      root.clientWidth || Math.max(0, viewport.clientWidth - 48);
  }

  // Save horizontal scroll offsets before refreshing DOM
  const scrollPositions = new Map<string, number>();
  for (const row of root.querySelectorAll<HTMLElement>('[data-npd-row]')) {
    const key = row.dataset.npdRow;
    if (key) {
      scrollPositions.set(key, row.scrollLeft);
    }
  }

  const snap = getSnapshot();
  const content = buildDashboardDom(
    runtime.api,
    snap,
    true,
    homeContainerWidth,
  );
  root.replaceChildren(content);

  for (const row of root.querySelectorAll<HTMLElement>('[data-npd-row]')) {
    const key = row.dataset.npdRow;
    if (key) {
      const saved = scrollPositions.get(key);
      if (typeof saved === 'number' && saved > 0) {
        row.scrollLeft = saved;
      }
    }
  }

  if (activeCarouselSyncs.length > 0 && typeof requestAnimationFrame === 'function') {
    const syncs = [...activeCarouselSyncs];
    requestAnimationFrame(() => {
      for (const fn of syncs) {
        fn();
      }
    });
  } else {
    for (const fn of activeCarouselSyncs) {
      fn();
    }
  }
};

function scheduleDomSync() {
  if (typeof document === 'undefined' || !runtime.api) {
    return;
  }
  if (mountRafId !== null) {
    return;
  }
  if (typeof requestAnimationFrame === 'function') {
    mountRafId = requestAnimationFrame(() => {
      mountRafId = null;
      syncHomeDashboardDom();
    });
  } else {
    syncHomeDashboardDom();
  }
}

const ensureDomObserver = () => {
  if (typeof document === 'undefined') {
    return;
  }
  ensureStyles();
  syncHomeDashboardDom();
  if (mountObserver) {
    return;
  }
  mountObserver = new MutationObserver(() => {
    if (!runtime.api || runtime.config.homeDisplayMode === 'sidebar-only') {
      return;
    }
    const viewport = findDashboardViewport();
    const root = document.getElementById(ROOT_ID);
    if (
      viewport &&
      (!root ||
        root.parentElement !== viewport ||
        viewport.firstChild !== root)
    ) {
      scheduleDomSync();
    }
  });
  mountObserver.observe(document.body, { childList: true, subtree: true });
};

const unmountDom = () => {
  if (mountObserver) {
    mountObserver.disconnect();
    mountObserver = null;
  }
  if (homeResizeObserver) {
    homeResizeObserver.disconnect();
    homeResizeObserver = null;
  }
  homeObservedRoot = null;
  homeContainerWidth = 0;
  activeCarouselSyncs = [];
  if (mountRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(mountRafId);
    mountRafId = null;
  }
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  if (typeof document !== 'undefined') {
    document.getElementById(ROOT_ID)?.remove();
    document.getElementById(TOAST_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
  }
};

// ---------------------------------------------------------------------------
// React Hook & Views (Sidebar "For You" View + Settings Widget)
// ---------------------------------------------------------------------------

const useRuntimeSnapshot = (): DashboardSnapshot => {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((n) => n + 1);
    runtimeListeners.add(listener);
    return () => {
      runtimeListeners.delete(listener);
    };
  }, []);
  return getSnapshot();
};

type ShelfSectionProps<T> = {
  shelfKey: string;
  titleText: string;
  avatarUrl?: string;
  items: T[];
  wide?: boolean;
  layoutMode: ShelfLayoutMode;
  containerWidth: number;
  headerExtras?: React.ReactNode;
  renderCard: (item: T) => React.ReactNode;
};

function ShelfSection<T>({
  shelfKey,
  titleText,
  avatarUrl,
  items,
  wide = false,
  layoutMode,
  containerWidth,
  headerExtras,
  renderCard,
}: ShelfSectionProps<T>) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateArrows = useCallback(() => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    setCanLeft(row.scrollLeft > 2);
    setCanRight(row.scrollLeft + row.clientWidth < row.scrollWidth - 2);
  }, []);

  useEffect(() => {
    if (layoutMode !== 'carousel') {
      return;
    }
    updateArrows();
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver(updateArrows);
    ro.observe(row);
    return () => ro.disconnect();
  }, [layoutMode, items.length, containerWidth, updateArrows]);

  const scrollStep = useCallback((dir: -1 | 1) => {
    const row = rowRef.current;
    if (!row) {
      return;
    }
    const step = Math.max(240, Math.floor(row.clientWidth * 0.8));
    row.scrollBy({ left: dir * step, behavior: 'smooth' });
  }, []);

  const minCardWidth = wide ? 164 : 150;
  const rowLimit = computeGridCols(containerWidth, minCardWidth);
  const isExpanded = expandedShelves.has(shelfKey);
  const canExpand = layoutMode === 'grid' && items.length > rowLimit;
  const visibleItems =
    canExpand && !isExpanded ? items.slice(0, rowLimit) : items;

  return (
    <section className="npd-section">
      <div className="npd-section-head">
        <div className="npd-section-title-wrap">
          {avatarUrl && (
            <img src={avatarUrl} alt="" className="npd-avatar-sm" />
          )}
          <h3 className="npd-section-title">{titleText}</h3>
        </div>
        {(headerExtras || canExpand || layoutMode === 'carousel') && (
          <div className="npd-actions-row">
            {headerExtras}
            {canExpand && (
              <button
                type="button"
                className="npd-link-btn"
                onClick={() => toggleShelfExpanded(shelfKey)}
              >
                {isExpanded ? 'Show less' : `Show all (${items.length})`}
              </button>
            )}
            {layoutMode === 'carousel' && (
              <div className="npd-arrow-group">
                <button
                  type="button"
                  className="npd-arrow-btn"
                  title="Previous"
                  disabled={!canLeft}
                  aria-label={`Scroll ${titleText} left`}
                  onClick={() => scrollStep(-1)}
                >
                  <SvgIcon name="chevronLeft" size={15} />
                </button>
                <button
                  type="button"
                  className="npd-arrow-btn"
                  title="Next"
                  disabled={!canRight}
                  aria-label={`Scroll ${titleText} right`}
                  onClick={() => scrollStep(1)}
                >
                  <SvgIcon name="chevronRight" size={15} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      {layoutMode === 'carousel' ? (
        <div ref={rowRef} className="npd-row" onScroll={updateArrows}>
          {items.map(renderCard)}
        </div>
      ) : (
        <div
          className={
            wide ? 'npd-card-grid npd-card-grid-wide' : 'npd-card-grid'
          }
        >
          {visibleItems.map(renderCard)}
        </div>
      )}
    </section>
  );
}

const ForYouView: CustomViewComponent = ({ api }) => {
  const snap = useRuntimeSnapshot();
  const [seedInput, setSeedInput] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    ensureStyles();
    if (!runtime.feed && !runtime.loading) {
      void refreshFeed(api, false);
    }
  }, [api]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) {
      return;
    }
    const updateWidth = (next: number) => {
      if (next <= 0) {
        return;
      }
      setContainerWidth((prev) => {
        if (
          prev === 0 ||
          computeGridCols(prev, 150) !== computeGridCols(next, 150) ||
          computeGridCols(prev, 164) !== computeGridCols(next, 164)
        ) {
          return next;
        }
        return prev;
      });
    };
    updateWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver((entries) => {
      updateWidth(entries[0]?.contentRect.width ?? node.clientWidth);
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const handleSeedSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (!seedInput.trim()) {
        return;
      }
      const value = seedInput;
      setSeedInput('');
      void applyQuickSeedInput(api, value);
    },
    [api, seedInput],
  );

  return (
    <div className="surface-background npd-view-page">
      <h1 className="npd-view-header">For You</h1>
      <div ref={containerRef} className="npd-container">
        {/* Greeting + Persona Banner */}
        <div className="npd-banner">
          <div className="npd-banner-top">
            <div>
              <h2 className="npd-greeting">
                <SvgIcon name={snap.greeting.icon} size={19} />
                <span>{snap.greeting.text}</span>
              </h2>
              <p className="npd-subtitle">
                <SvgIcon name={snap.persona.icon} size={13} />
                <strong>{snap.persona.title}</strong>
                <span>
                  • {snap.minutes} min listened
                  {snap.streak > 0 ? ` • ${snap.streak}d streak` : ''}
                </span>
              </p>
            </div>
            {snap.streak > 0 && (
              <span className="npd-streak-badge">
                <SvgIcon name="flame" size={13} />
                {snap.streak}d
              </span>
            )}
          </div>

          {snap.config.showQuickActions && (
            <div className="npd-actions-row">
              <button
                type="button"
                className="npd-pill npd-pill-primary"
                onClick={() => void spinForgottenGem(api)}
              >
                <SvgIcon name="dices" size={14} />
                Forgotten Gem
              </button>
              {snap.favoriteTracksCount > 0 && (
                <button
                  type="button"
                  className="npd-pill"
                  onClick={() => void shuffleFavorites(api)}
                >
                  <SvgIcon name="heart" size={13} filled color="#f43f5e" />
                  Shuffle Favorites ({snap.favoriteTracksCount})
                </button>
              )}
              <button
                type="button"
                className={`npd-pill${snap.config.endlessRadioEnabled ? ' npd-pill-active' : ''}`}
                onClick={() => void toggleEndlessRadio(api)}
              >
                <SvgIcon name="radio" size={13} />
                Endless Radio {snap.config.endlessRadioEnabled ? 'ON' : 'OFF'}
              </button>
              {snap.hasSeeds && (
                <button
                  type="button"
                  disabled={snap.loading}
                  className="npd-pill"
                  onClick={() => void refreshFeed(api, true)}
                >
                  <SvgIcon
                    name="refresh"
                    size={13}
                    className={snap.loading ? 'npd-spin' : undefined}
                  />
                  Refresh Feed
                </button>
              )}
            </div>
          )}
        </div>

        {snap.loading && !snap.feed && (
          <div className="npd-status-box">
            <SvgIcon name="loader" size={15} className="npd-spin" />
            <span>Building recommendations from your listening library...</span>
          </div>
        )}

        {!snap.hasSeeds && !snap.loading && (
          <div className="npd-empty">
            <div style={{ opacity: 0.5 }}>
              <SvgIcon name="music" size={34} />
            </div>
            <h3>Start listening to build your feed</h3>
            <p>
              Play a few songs, favorite tracks, import a playlist, or enter
              favorite artists below to generate recommendations right away.
            </p>
            <form className="npd-seed-form" onSubmit={handleSeedSubmit}>
              <input
                type="text"
                className="npd-seed-input"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                placeholder="Enter artists (e.g. Daft Punk, Radiohead, Nujabes)"
              />
              <button type="submit" className="npd-pill npd-pill-primary">
                <SvgIcon name="sparkles" size={13} />
                Build Feed
              </button>
            </form>
            <div className="npd-actions-row" style={{ justifyContent: 'center' }}>
              <button
                type="button"
                className="npd-pill"
                onClick={() => void api.Navigation.navigate('/search')}
              >
                Search Music
              </button>
              <button
                type="button"
                className="npd-pill"
                onClick={() => void api.Navigation.navigate('/playlists')}
              >
                Playlists
              </button>
            </div>
          </div>
        )}

        {/* Recommended for You */}
        {snap.feed && snap.feed.recommendedTracks.length > 0 && (
          <section className="npd-section">
            <div className="npd-section-head">
              <div>
                <h3 className="npd-section-title">Recommended for You</h3>
                {snap.feed.seedArtists.length > 0 && (
                  <p className="npd-section-sub">
                    Based on {snap.feed.seedArtists.slice(0, 3).join(', ')}
                  </p>
                )}
              </div>
              <div className="npd-actions-row">
                <button
                  type="button"
                  className="npd-pill npd-pill-primary"
                  onClick={() =>
                    void playTrackList(
                      api,
                      snap.feed!.recommendedTracks.map((i) => i.track),
                      'Recommended Mix',
                    )
                  }
                >
                  <SvgIcon name="play" size={12} filled />
                  Play Mix
                </button>
                <button
                  type="button"
                  className="npd-pill"
                  onClick={() =>
                    void queueTrackList(
                      api,
                      snap.feed!.recommendedTracks.map((i) => i.track),
                      'Recommended Mix',
                    )
                  }
                >
                  <SvgIcon name="plus" size={12} />
                  Queue All
                </button>
              </div>
            </div>

            <div className="npd-grid">
              {snap.feed.recommendedTracks.map((item) => {
                const coverUrl =
                  pickThumb(item.track.artwork) ??
                  pickThumb(item.track.album?.artwork);
                const artistLabel =
                  item.track.artists?.map((a) => a.name).join(', ') ||
                  'Unknown Artist';
                return (
                  <div
                    key={`${item.track.source.provider}-${item.track.source.id}`}
                    className="npd-track-tile"
                  >
                    <button
                      type="button"
                      className="npd-track-main"
                      onClick={() => void playTrackNow(api, item.track)}
                    >
                      <div className="npd-thumb-44">
                        {coverUrl ? (
                          <img src={coverUrl} alt="" loading="lazy" />
                        ) : (
                          <div style={{ opacity: 0.45 }}>
                            <SvgIcon name="music" size={16} />
                          </div>
                        )}
                        <div className="npd-thumb-hover">
                          <SvgIcon name="play" size={14} filled />
                        </div>
                      </div>
                      <div className="npd-text-col">
                        <div className="npd-title-sm">{item.track.title}</div>
                        <div className="npd-sub-sm">{artistLabel}</div>
                        <div className="npd-reason">{item.reason}</div>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="npd-icon-btn"
                      title="Add to queue"
                      aria-label={`Add ${item.track.title} to queue`}
                      onClick={() => void queueSingleTrack(api, item.track)}
                    >
                      <SvgIcon name="plus" size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Because You Listen to <Artist> */}
        {snap.feed?.artistShelves.map((shelf) => (
          <ShelfSection
            key={shelf.seedArtist}
            shelfKey={`shelf:${shelf.seedArtist}`}
            titleText={`Because You Listen to ${shelf.seedArtist}`}
            avatarUrl={shelf.seedImageUrl}
            items={shelf.tracks}
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            headerExtras={
              <button
                type="button"
                className="npd-pill"
                onClick={() =>
                  void playTrackList(
                    api,
                    shelf.tracks,
                    `${shelf.seedArtist} Radio`,
                  )
                }
              >
                <SvgIcon name="play" size={11} filled />
                Play Radio
              </button>
            }
            renderCard={(track) => {
              const coverUrl =
                pickThumb(track.artwork) ?? pickThumb(track.album?.artwork);
              const artistLabel =
                track.artists?.map((a) => a.name).join(', ') || '';
              return (
                <button
                  key={`${shelf.seedArtist}-${track.source.id}`}
                  type="button"
                  className="npd-card"
                  onClick={() => void playTrackNow(api, track)}
                >
                  <div className="npd-card-img">
                    {coverUrl ? (
                      <img src={coverUrl} alt="" loading="lazy" />
                    ) : (
                      <div style={{ opacity: 0.42 }}>
                        <SvgIcon name="music" size={26} />
                      </div>
                    )}
                    <div className="npd-play-badge">
                      <SvgIcon name="play" size={12} filled />
                    </div>
                  </div>
                  <div className="npd-title-sm">{track.title}</div>
                  <div className="npd-sub-sm">{artistLabel}</div>
                </button>
              );
            }}
          />
        ))}

        {/* Similar Artists */}
        {snap.feed && snap.feed.similarArtists.length > 0 && (
          <ShelfSection
            shelfKey="similar-artists"
            titleText="Similar Artists"
            items={snap.feed.similarArtists}
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            renderCard={(artist) => {
              const isPlaying = snap.playingArtistId === artist.id;
              return (
                <div key={artist.id} className="npd-card npd-card-static">
                  <div
                    style={{
                      position: 'relative',
                      width: '100%',
                      aspectRatio: '1 / 1',
                    }}
                  >
                    <button
                      type="button"
                      className="npd-card-img npd-card-img-round"
                      style={{ border: 'none', padding: 0, cursor: 'pointer' }}
                      aria-label={`Search ${artist.name}`}
                      onClick={() =>
                        void api.Navigation.navigate(
                          `/search?q=${encodeURIComponent(artist.name)}`,
                        )
                      }
                    >
                      {artist.imageUrl ? (
                        <img
                          src={artist.imageUrl}
                          alt={artist.name}
                          loading="lazy"
                        />
                      ) : (
                        <div style={{ opacity: 0.42 }}>
                          <SvgIcon name="user" size={28} />
                        </div>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isPlaying}
                      className="npd-artist-play-btn"
                      aria-label={`Play ${artist.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void playSimilarArtistMix(api, artist);
                      }}
                    >
                      <SvgIcon
                        name={isPlaying ? 'loader' : 'play'}
                        size={13}
                        filled={!isPlaying}
                        className={isPlaying ? 'npd-spin' : undefined}
                      />
                    </button>
                  </div>
                  <button
                    type="button"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      textAlign: 'left',
                      color: 'inherit',
                      cursor: 'pointer',
                    }}
                    onClick={() =>
                      void api.Navigation.navigate(
                        `/search?q=${encodeURIComponent(artist.name)}`,
                      )
                    }
                  >
                    <div className="npd-title-sm">{artist.name}</div>
                    <div className="npd-sub-sm">{artist.reason}</div>
                  </button>
                </div>
              );
            }}
          />
        )}

        {/* Albums & Releases */}
        {snap.feed && snap.feed.albums.length > 0 && (
          <ShelfSection
            shelfKey="albums"
            titleText="Albums & Releases"
            items={snap.feed.albums}
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            renderCard={(album) => {
              const year = album.releaseDate?.slice(0, 4);
              return (
                <button
                  key={`${album.id}-${album.title}`}
                  type="button"
                  className="npd-card"
                  onClick={() => void playRecommendedAlbum(api, album)}
                >
                  <div className="npd-card-img">
                    {album.coverUrl ? (
                      <img src={album.coverUrl} alt="" loading="lazy" />
                    ) : (
                      <div style={{ opacity: 0.42 }}>
                        <SvgIcon name="disc" size={28} />
                      </div>
                    )}
                    {year && <span className="npd-year-badge">{year}</span>}
                  </div>
                  <div className="npd-title-sm">{album.title}</div>
                  <div className="npd-sub-sm">{album.artistName}</div>
                </button>
              );
            }}
          />
        )}

        {/* Mixes for You */}
        {snap.feed && snap.feed.mixes.length > 0 && (
          <ShelfSection
            shelfKey="mixes"
            titleText="Mixes for You"
            items={snap.feed.mixes}
            wide
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            renderCard={(mix) => (
              <div
                key={mix.id}
                className="npd-card npd-card-wide npd-card-static"
              >
                <div className="npd-card-img">
                  {mix.pictureUrl ? (
                    <img src={mix.pictureUrl} alt="" loading="lazy" />
                  ) : (
                    <div style={{ opacity: 0.42 }}>
                      <SvgIcon name="listMusic" size={28} />
                    </div>
                  )}
                </div>
                <div className="npd-title-sm">{mix.title}</div>
                <div className="npd-sub-sm">
                  {mix.trackCount} tracks • {mix.seedArtist}
                </div>
                <div className="npd-mix-actions">
                  <button
                    type="button"
                    className="npd-mix-play"
                    onClick={() =>
                      void playOrSaveRecommendedMix(api, mix, 'play')
                    }
                  >
                    <SvgIcon name="play" size={11} filled />
                    Play
                  </button>
                  <button
                    type="button"
                    className="npd-mix-save"
                    title="Save to Playlists"
                    aria-label={`Save ${mix.title}`}
                    onClick={() =>
                      void playOrSaveRecommendedMix(api, mix, 'save')
                    }
                  >
                    <SvgIcon name="bookmark" size={12} />
                  </button>
                </div>
              </div>
            )}
          />
        )}

        {/* Jump Back In */}
        {snap.topTracks.length > 0 && (
          <section className="npd-section">
            <h3 className="npd-section-title">Jump Back In</h3>
            <div className="npd-grid">
              {snap.topTracks.map((t) => (
                <div key={t.key} className="npd-track-tile">
                  <button
                    type="button"
                    className="npd-track-main"
                    onClick={() =>
                      void playTrackNow(api, {
                        title: t.title,
                        artists: [
                          {
                            name: t.artist,
                            roles: ['main'],
                            source: {
                              provider: PLUGIN_PROVIDER_ID,
                              id: t.artist,
                            },
                          },
                        ],
                        artwork: t.coverUrl
                          ? {
                              items: [
                                { url: t.coverUrl, purpose: 'thumbnail' },
                              ],
                            }
                          : undefined,
                        source: { provider: PLUGIN_PROVIDER_ID, id: t.key },
                      })
                    }
                  >
                    <div className="npd-thumb-44">
                      {t.coverUrl ? (
                        <img src={t.coverUrl} alt="" loading="lazy" />
                      ) : (
                        <div style={{ opacity: 0.45 }}>
                          <SvgIcon name="music" size={16} />
                        </div>
                      )}
                      <div className="npd-thumb-hover">
                        <SvgIcon name="play" size={14} filled />
                      </div>
                    </div>
                    <div className="npd-text-col">
                      <div className="npd-title-sm">{t.title}</div>
                      <div className="npd-sub-sm">{t.artist}</div>
                    </div>
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Your Playlists */}
        {snap.playlists.length > 0 && (
          <ShelfSection
            shelfKey="your-playlists"
            titleText="Your Playlists"
            items={snap.playlists}
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            headerExtras={
              <button
                type="button"
                className="npd-link-btn"
                onClick={() => void api.Navigation.navigate('/playlists')}
              >
                See all
                <SvgIcon name="arrowRight" size={13} />
              </button>
            }
            renderCard={(pl) => {
              const thumb = pl.thumbnails?.[0] ?? pickThumb(pl.artwork);
              return (
                <button
                  key={pl.id}
                  type="button"
                  className="npd-card"
                  onClick={() =>
                    void api.Navigation.navigate(`/playlists/${pl.id}`)
                  }
                >
                  <div className="npd-card-img">
                    {thumb ? (
                      <img src={thumb} alt="" loading="lazy" />
                    ) : (
                      <div style={{ opacity: 0.42 }}>
                        <SvgIcon name="listMusic" size={28} />
                      </div>
                    )}
                  </div>
                  <div className="npd-title-sm">{pl.name}</div>
                  <div className="npd-sub-sm">
                    {pl.itemCount} track{pl.itemCount === 1 ? '' : 's'}
                  </div>
                </button>
              );
            }}
          />
        )}

        {/* Your Top Artists */}
        {snap.topArtists.length > 0 && (
          <section className="npd-section">
            <h3 className="npd-section-title">Your Top Artists</h3>
            <div className="npd-artist-pills">
              {snap.topArtists.map((a) => (
                <button
                  key={a.name}
                  type="button"
                  className="npd-pill"
                  onClick={() =>
                    void api.Navigation.navigate(
                      `/search?q=${encodeURIComponent(a.name)}`,
                    )
                  }
                >
                  <span>{a.name}</span>
                  <span
                    style={{
                      opacity: 0.65,
                      fontFamily: 'monospace',
                      fontSize: '11px',
                    }}
                  >
                    ({a.plays})
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Settings Custom Widget
// ---------------------------------------------------------------------------

const ActionsWidgetInner: React.FC<{ api: NuclearPluginAPI }> = ({ api }) => {
  const snap = useRuntimeSnapshot();
  const seeds = useMemo(
    () => snap.feed?.seedArtists ?? [],
    [snap.feed?.seedArtists],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div
        style={{
          borderRadius: '10px',
          padding: '10px 12px',
          fontSize: '12px',
          border: '1px solid var(--border, rgba(255,255,255,0.12))',
          background: 'var(--card, rgba(255,255,255,0.03))',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
        }}
      >
        <div style={{ fontWeight: 700 }}>
          {snap.persona.title} • {snap.minutes} min •{' '}
          {runtime.stats.totalPlays} plays
          {snap.streak > 0 ? ` • ${snap.streak}d streak` : ''}
        </div>
        <div style={{ opacity: 0.72 }}>
          {seeds.length > 0
            ? `Active seeds: ${seeds.join(', ')}`
            : 'No seed artists detected yet — play music, add favorites, or enter Custom Seed Artists above.'}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        <button
          type="button"
          disabled={snap.loading}
          onClick={() => void refreshFeed(api, true)}
          style={{
            padding: '8px 12px',
            borderRadius: '8px',
            border: 'none',
            fontWeight: 700,
            fontSize: '12px',
            cursor: snap.loading ? 'not-allowed' : 'pointer',
            opacity: snap.loading ? 0.6 : 1,
            background: 'var(--primary, #22c55e)',
            color: 'var(--primary-foreground, #09090b)',
          }}
        >
          {snap.loading ? 'Refreshing...' : 'Refresh Recommendations'}
        </button>

        <button
          type="button"
          onClick={() =>
            void api.Navigation.navigate(
              snap.config.homeDisplayMode === 'sidebar-only'
                ? `/plugin/${PLUGIN_ID}/${VIEW_ID}`
                : '/dashboard',
            )
          }
          style={{
            padding: '8px 12px',
            borderRadius: '8px',
            border: '1px solid var(--border, rgba(255,255,255,0.16))',
            fontWeight: 700,
            fontSize: '12px',
            cursor: 'pointer',
            background: 'transparent',
            color: 'inherit',
          }}
        >
          {snap.config.homeDisplayMode === 'sidebar-only'
            ? 'Open For You View'
            : 'Open Dashboard'}
        </button>

        <button
          type="button"
          onClick={() => void resetListeningStats(api)}
          style={{
            padding: '8px 12px',
            borderRadius: '8px',
            border: '1px solid var(--border, rgba(255,255,255,0.16))',
            fontWeight: 600,
            fontSize: '12px',
            cursor: 'pointer',
            background: 'transparent',
            color: 'inherit',
            opacity: 0.85,
          }}
        >
          Reset Listening Stats
        </button>
      </div>
    </div>
  );
};

const ActionsWidget: CustomWidgetComponent<NuclearPluginAPI> = ({ api }) => {
  if (!api) {
    return null;
  }
  return <ActionsWidgetInner api={api} />;
};

// ---------------------------------------------------------------------------
// Native Dashboard & Playlist Providers
// ---------------------------------------------------------------------------

const ensureFeedReady = async (
  api: NuclearPluginAPI,
): Promise<PersonalizedFeedData | null> => {
  if (!runtime.feed) {
    await refreshFeed(api, false);
  }
  return runtime.feed;
};

const createDashboardProvider = (
  api: NuclearPluginAPI,
): DashboardProvider => ({
  id: PLUGIN_PROVIDER_ID,
  kind: 'dashboard',
  name: 'For You',
  capabilities: [
    'topTracks',
    'topArtists',
    'topAlbums',
    'newReleases',
    'editorialPlaylists',
  ],

  async fetchTopTracks(): Promise<Track[]> {
    const feed = await ensureFeedReady(api);
    return (feed?.recommendedTracks ?? []).map((item) => item.track);
  },

  async fetchTopArtists(): Promise<ArtistRef[]> {
    const feed = await ensureFeedReady(api);
    return (feed?.similarArtists ?? []).map((artist) => ({
      name: artist.name,
      artwork: artist.imageUrl
        ? {
            items: [
              { url: artist.imageUrl, purpose: 'cover' as const },
              { url: artist.imageUrl, purpose: 'thumbnail' as const },
            ],
          }
        : undefined,
      source: { provider: 'deezer', id: artist.id },
    }));
  },

  async fetchTopAlbums(): Promise<AlbumRef[]> {
    const feed = await ensureFeedReady(api);
    return (feed?.albums ?? []).map((album) => ({
      title: album.title,
      artists: [
        {
          name: album.artistName,
          source: { provider: 'deezer', id: normArtistKey(album.artistName) },
        },
      ],
      artwork: album.coverUrl
        ? {
            items: [
              { url: album.coverUrl, purpose: 'cover' as const },
              { url: album.coverUrl, purpose: 'thumbnail' as const },
            ],
          }
        : undefined,
      source: { provider: 'deezer', id: album.id },
    }));
  },

  async fetchNewReleases(): Promise<AlbumRef[]> {
    const feed = await ensureFeedReady(api);
    return (feed?.albums ?? []).slice(0, 8).map((album) => ({
      title: album.title,
      artists: [
        {
          name: album.artistName,
          source: { provider: 'deezer', id: normArtistKey(album.artistName) },
        },
      ],
      artwork: album.coverUrl
        ? {
            items: [
              { url: album.coverUrl, purpose: 'cover' as const },
              { url: album.coverUrl, purpose: 'thumbnail' as const },
            ],
          }
        : undefined,
      source: { provider: 'deezer', id: album.id },
    }));
  },

  async fetchEditorialPlaylists(): Promise<PlaylistRef[]> {
    const feed = await ensureFeedReady(api);
    return (feed?.mixes ?? []).map((mix) => ({
      id: mix.id,
      name: mix.title,
      artwork: mix.pictureUrl
        ? {
            items: [
              { url: mix.pictureUrl, purpose: 'cover' as const },
              { url: mix.pictureUrl, purpose: 'thumbnail' as const },
            ],
          }
        : undefined,
      source: {
        provider: 'deezer',
        id: mix.id,
        url: `https://www.deezer.com/playlist/${encodeURIComponent(mix.id)}`,
      },
    }));
  },
});

const extractDeezerPlaylistId = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname !== 'www.deezer.com' &&
      parsed.hostname !== 'deezer.com'
    ) {
      return null;
    }
    const segments = parsed.pathname.split('/').filter(Boolean);
    const idx = segments.indexOf('playlist');
    if (idx === -1) {
      return null;
    }
    const id = segments[idx + 1];
    return id && /^\d+$/.test(id) ? id : null;
  } catch {
    return null;
  }
};

const createPlaylistProvider = (api: NuclearPluginAPI): PlaylistProvider => ({
  id: PLAYLIST_PROVIDER_ID,
  kind: 'playlists',
  name: 'Personalized Mixes',
  matchesUrl: (url: string) => extractDeezerPlaylistId(url) !== null,
  async fetchPlaylistByUrl(url: string): Promise<Playlist> {
    const id = extractDeezerPlaylistId(url);
    if (!id) {
      throw new Error(`Unsupported playlist URL: ${url}`);
    }
    const fetched = await fetchDeezerPlaylistById(api, id);
    if (!fetched) {
      throw new Error(`Failed to fetch playlist ${id}`);
    }
    const createdAtIso = fetched.creationDate
      ? new Date(fetched.creationDate.replace(' ', 'T') + 'Z').toISOString()
      : new Date().toISOString();
    const items: PlaylistItem[] = fetched.rawItems
      .map((raw, idx) => {
        const track = mapDeezerTrack(raw);
        if (!track) {
          return null;
        }
        const addedAtIso = raw.time_add
          ? new Date(raw.time_add * 1000).toISOString()
          : createdAtIso;
        return {
          id: String(raw.id || idx),
          addedAtIso,
          track,
        } as PlaylistItem;
      })
      .filter((item): item is PlaylistItem => item !== null);

    return {
      id,
      name: fetched.title ?? `Mix ${id}`,
      description: fetched.description || undefined,
      artwork: fetched.pictureUrl
        ? { items: [{ url: fetched.pictureUrl, purpose: 'cover' }] }
        : undefined,
      createdAtIso,
      lastModifiedIso: createdAtIso,
      origin: { provider: 'deezer', id },
      isReadOnly: true,
      items,
    };
  },
});

// ---------------------------------------------------------------------------
// Settings Registration & Lifecycle
// ---------------------------------------------------------------------------

const registerSettings = async (api: NuclearPluginAPI) => {
  await api.Settings.register([
    {
      id: SETTING_IDS.HOME_DISPLAY_MODE,
      title: 'Home Dashboard Display Mode',
      description:
        'Choose whether Personalized Dashboard replaces Home, sits above other dashboard widgets, or lives in the For You sidebar tab only',
      category: 'plugins',
      kind: 'enum',
      default: DEFAULT_CONFIG.homeDisplayMode,
      options: [
        {
          value: 'replace',
          label: 'Replace Home Dashboard (recommended — no duplicate sidebar tab)',
        },
        {
          value: 'above',
          label: 'Show above built-in Dashboard widgets (no duplicate sidebar tab)',
        },
        {
          value: 'sidebar-only',
          label: 'Separate "For You" sidebar tab (keep built-in Home Dashboard)',
        },
      ],
      widget: { type: 'select' },
    },
    {
      id: SETTING_IDS.SHELF_LAYOUT,
      title: 'Shelf Layout',
      description:
        'Choose between a responsive grid with Show all (no horizontal scroll) or a single-row carousel with left/right arrows',
      category: 'plugins',
      kind: 'enum',
      default: DEFAULT_CONFIG.shelfLayout,
      options: [
        {
          value: 'grid',
          label: 'Responsive Grid + Show all (no horizontal scroll)',
        },
        {
          value: 'carousel',
          label: 'Single-row Carousel with Left/Right arrows',
        },
      ],
      widget: { type: 'select' },
    },
    {
      id: SETTING_IDS.CUSTOM_SEED_ARTISTS,
      title: 'Custom Seed Artists',
      description:
        'Optional comma-separated artist names to boost or bootstrap your recommendations immediately',
      category: 'plugins',
      kind: 'string',
      default: DEFAULT_CONFIG.customSeedArtists,
      widget: {
        type: 'text',
        placeholder: 'e.g. Daft Punk, Radiohead, Nujabes',
      },
    },
    {
      id: SETTING_IDS.ENDLESS_RADIO,
      title: 'Endless Radio',
      description:
        'Automatically queue 5 similar tracks when playback reaches the end of the queue',
      category: 'plugins',
      kind: 'boolean',
      default: DEFAULT_CONFIG.endlessRadioEnabled,
      widget: { type: 'toggle' },
    },
    {
      id: SETTING_IDS.SHOW_QUICK_ACTIONS,
      title: 'Show quick discovery actions',
      description:
        'Display Forgotten Gem, Shuffle Favorites, Endless Radio, and Refresh buttons in the greeting banner',
      category: 'plugins',
      kind: 'boolean',
      default: DEFAULT_CONFIG.showQuickActions,
      widget: { type: 'toggle' },
    },
    {
      id: SETTING_IDS.ACTIONS_PANEL,
      title: 'Overview & Actions',
      description:
        'Inspect active taste seeds, refresh recommendations, or reset local listening stats',
      category: 'plugins',
      kind: 'custom',
      widgetId: WIDGET_ID,
    },
    {
      id: SETTING_IDS.STATS_JSON,
      title: 'Listening Stats Data',
      category: 'plugins',
      kind: 'string',
      default: '{}',
      hidden: true,
    },
    {
      id: SETTING_IDS.FEED_CACHE_JSON,
      title: 'Cached Personalized Feed',
      category: 'plugins',
      kind: 'string',
      default: '',
      hidden: true,
    },
  ]);

  api.Settings.registerWidget(
    WIDGET_ID,
    ActionsWidget as CustomWidgetComponent,
  );
};

const loadPersistedState = async (api: NuclearPluginAPI) => {
  const [
    homeDisplayMode,
    shelfLayout,
    customSeedArtists,
    endlessRadioEnabled,
    showQuickActions,
    statsJson,
    feedCacheJson,
  ] = await Promise.all([
    api.Settings.get<HomeDisplayMode>(SETTING_IDS.HOME_DISPLAY_MODE),
    api.Settings.get<ShelfLayoutMode>(SETTING_IDS.SHELF_LAYOUT),
    api.Settings.get<string>(SETTING_IDS.CUSTOM_SEED_ARTISTS),
    api.Settings.get<boolean>(SETTING_IDS.ENDLESS_RADIO),
    api.Settings.get<boolean>(SETTING_IDS.SHOW_QUICK_ACTIONS),
    api.Settings.get<string>(SETTING_IDS.STATS_JSON),
    api.Settings.get<string>(SETTING_IDS.FEED_CACHE_JSON),
  ]);

  runtime.config = {
    homeDisplayMode:
      homeDisplayMode === 'replace' ||
      homeDisplayMode === 'above' ||
      homeDisplayMode === 'sidebar-only'
        ? homeDisplayMode
        : DEFAULT_CONFIG.homeDisplayMode,
    shelfLayout:
      shelfLayout === 'grid' || shelfLayout === 'carousel'
        ? shelfLayout
        : DEFAULT_CONFIG.shelfLayout,
    customSeedArtists:
      typeof customSeedArtists === 'string'
        ? customSeedArtists
        : DEFAULT_CONFIG.customSeedArtists,
    endlessRadioEnabled:
      typeof endlessRadioEnabled === 'boolean'
        ? endlessRadioEnabled
        : DEFAULT_CONFIG.endlessRadioEnabled,
    showQuickActions:
      typeof showQuickActions === 'boolean'
        ? showQuickActions
        : DEFAULT_CONFIG.showQuickActions,
  };

  runtime.stats = parseStatsJson(statsJson);

  if (typeof feedCacheJson === 'string' && feedCacheJson) {
    try {
      const parsed = JSON.parse(feedCacheJson) as {
        cacheVersion?: number;
        signature?: string;
        feed?: PersonalizedFeedData;
      };
      if (
        parsed?.cacheVersion === FEED_CACHE_VERSION &&
        parsed?.feed &&
        Array.isArray(parsed.feed.recommendedTracks)
      ) {
        runtime.feed = parsed.feed;
        runtime.lastSignature = parsed.signature ?? '';
      }
    } catch {
      // Ignore malformed cache
    }
  }
};

const syncSidebarView = (api: NuclearPluginAPI) => {
  const shouldRegister = runtime.config.homeDisplayMode === 'sidebar-only';
  if (shouldRegister && !viewRegistered) {
    api.Views.register({
      id: VIEW_ID,
      title: 'For You',
      icon: 'Sparkles',
      routes: [{ path: '/', component: ForYouView }],
    });
    viewRegistered = true;
  } else if (!shouldRegister && viewRegistered) {
    try {
      api.Views.unregister(VIEW_ID);
    } catch {
      // Ignore if not registered
    }
    viewRegistered = false;
  }
};

const teardown = (api?: NuclearPluginAPI) => {
  if (statsTickTimer) {
    clearInterval(statsTickTimer);
    statsTickTimer = null;
  }
  if (feedRefreshTimer) {
    clearTimeout(feedRefreshTimer);
    feedRefreshTimer = null;
  }
  void flushStatsToSettings();

  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {
      // Ignore cleanup errors
    }
  }
  unsubscribers = [];

  if (api) {
    try {
      api.Providers.unregister(PLUGIN_PROVIDER_ID);
    } catch {
      // Ignore if not registered
    }
    try {
      api.Providers.unregister(PLAYLIST_PROVIDER_ID);
    } catch {
      // Ignore if not registered
    }
    try {
      api.Views.unregister(VIEW_ID);
    } catch {
      // Ignore if not registered
    }
  }
  viewRegistered = false;

  unmountDom();
  expandedShelves.clear();
  runtime.api = null;
  lastTickTrack = null;
  lastTickAtMs = 0;
  lastPlaybackStatus = 'stopped';
};

const personalizedDashboardPlugin: NuclearPlugin = {
  async onLoad(api: NuclearPluginAPI) {
    await registerSettings(api);
  },

  async onEnable(api: NuclearPluginAPI) {
    teardown(api);
    runtime.api = api;

    await loadPersistedState(api);

    // Register sidebar "For You" view (only in sidebar-only mode) & native providers
    syncSidebarView(api);
    api.Providers.register(createDashboardProvider(api));
    api.Providers.register(createPlaylistProvider(api));

    // Watch Settings changes
    unsubscribers.push(
      api.Settings.subscribe<HomeDisplayMode>(
        SETTING_IDS.HOME_DISPLAY_MODE,
        (val) => {
          runtime.config.homeDisplayMode =
            val === 'replace' || val === 'above' || val === 'sidebar-only'
              ? val
              : DEFAULT_CONFIG.homeDisplayMode;
          syncSidebarView(api);
          notifyUi();
        },
      ),
    );
    unsubscribers.push(
      api.Settings.subscribe<ShelfLayoutMode>(
        SETTING_IDS.SHELF_LAYOUT,
        (val) => {
          runtime.config.shelfLayout =
            val === 'grid' || val === 'carousel'
              ? val
              : DEFAULT_CONFIG.shelfLayout;
          notifyUi();
        },
      ),
    );
    unsubscribers.push(
      api.Settings.subscribe<string>(
        SETTING_IDS.CUSTOM_SEED_ARTISTS,
        (val) => {
          runtime.config.customSeedArtists = typeof val === 'string' ? val : '';
          scheduleFeedRefresh(false, 500);
          notifyUi();
        },
      ),
    );
    unsubscribers.push(
      api.Settings.subscribe<boolean>(SETTING_IDS.ENDLESS_RADIO, (val) => {
        runtime.config.endlessRadioEnabled =
          typeof val === 'boolean' ? val : DEFAULT_CONFIG.endlessRadioEnabled;
        notifyUi();
      }),
    );
    unsubscribers.push(
      api.Settings.subscribe<boolean>(
        SETTING_IDS.SHOW_QUICK_ACTIONS,
        (val) => {
          runtime.config.showQuickActions =
            typeof val === 'boolean'
              ? val
              : DEFAULT_CONFIG.showQuickActions;
          notifyUi();
        },
      ),
    );

    // Watch library updates
    unsubscribers.push(
      api.Playlists.subscribe((index) => {
        runtime.playlists = [...index]
          .filter((entry) => entry.itemCount > 0)
          .sort((a, b) =>
            (b.lastModifiedIso ?? '').localeCompare(a.lastModifiedIso ?? ''),
          );
        notifyUi();
        scheduleFeedRefresh(false, 1200);
      }),
    );
    unsubscribers.push(
      api.Favorites.subscribe((favs) => {
        runtime.favoriteTracksCount = favs.tracks.length;
        runtime.favoriteArtistsCount = favs.artists.length;
        notifyUi();
        scheduleFeedRefresh(false, 1200);
      }),
    );

    // Watch playback events for stats + Endless Radio
    unsubscribers.push(
      api.Events.on('trackStarted', async (track) => {
        recordTrackPlay(track);
        lastTickTrack = track;
        lastTickAtMs = Date.now();
        await maybeTriggerEndlessRadioFromQueue(api);
      }),
    );
    unsubscribers.push(
      api.Events.on('trackFinished', async () => {
        await maybeTriggerEndlessRadioFromQueue(api);
      }),
    );

    const handleQueueItem = (item: QueueItem | undefined) => {
      lastTickTrack = item?.track ?? null;
      lastTickAtMs = Date.now();
      void maybeTriggerEndlessRadioFromQueue(api);
    };
    unsubscribers.push(api.Queue.subscribeToCurrentItem(handleQueueItem));

    unsubscribers.push(
      api.Playback.subscribe((state) => {
        if (lastPlaybackStatus === 'playing' && state.status !== 'playing') {
          if (lastTickTrack && lastTickAtMs > 0) {
            const delta = Math.floor((Date.now() - lastTickAtMs) / 1000);
            if (delta > 0 && delta <= 15) {
              recordListeningSeconds(lastTickTrack, delta);
            }
          }
        }
        if (state.status === 'playing' && lastPlaybackStatus !== 'playing') {
          lastTickAtMs = Date.now();
        }
        lastPlaybackStatus = state.status;
      }),
    );

    statsTickTimer = setInterval(() => {
      if (lastPlaybackStatus !== 'playing' || !lastTickTrack) {
        return;
      }
      const now = Date.now();
      const delta = Math.floor((now - lastTickAtMs) / 1000);
      lastTickAtMs = now;
      if (delta > 0 && delta <= 15) {
        recordListeningSeconds(lastTickTrack, delta);
      }
    }, STATS_TICK_MS);

    // Seed initial queue / playback state + mount Home dashboard
    try {
      const [currentItem, playbackState] = await Promise.all([
        api.Queue.getCurrentItem(),
        api.Playback.getState(),
      ]);
      lastTickTrack = currentItem?.track ?? null;
      lastPlaybackStatus = playbackState.status;
      lastTickAtMs = Date.now();
    } catch {
      // Ignore startup query failure
    }

    ensureDomObserver();
    void refreshFeed(api, false);
  },

  onDisable(api: NuclearPluginAPI) {
    teardown(api);
  },

  onUnload(api: NuclearPluginAPI) {
    try {
      api.Settings.unregisterWidget(WIDGET_ID);
    } catch {
      // Ignore if not registered
    }
    teardown(api);
  },
};

export default personalizedDashboardPlugin;
