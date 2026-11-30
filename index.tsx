import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  CardGrid,
  EmptyState,
  Input,
  Mosaic,
  Popover,
  StatChip,
  ViewShell,
} from '@nuclearplayer/ui';
import type {
  ArtworkSet,
  CustomViewComponent,
  CustomWidgetComponent,
  NuclearPlugin,
  NuclearPluginAPI,
  Playlist,
  PlaylistIndexEntry,
  PlaylistItem,
  PlaylistProvider,
  QueueItem,
  Track,
} from '@nuclearplayer/plugin-sdk';

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

const PLUGIN_ID = 'nuclear-plugin-personalized-dashboard';
const PLUGIN_PROVIDER_ID = 'personalized-dashboard';
const PLAYLIST_PROVIDER_ID = 'personalized-dashboard-playlists';
const VIEW_ID = 'dashboard';
const CUSTOM_DASHBOARD_PATH = `/plugin/${PLUGIN_ID}/${VIEW_ID}`;
const NAV_STYLE_ID = 'nuclear-personalized-dashboard-nav-style';
const WIDGET_ID = 'personalized-dashboard-actions';

const FEED_STALE_MS = 20 * 60 * 1000;
const FEED_CACHE_VERSION = 2;
const STATS_TICK_MS = 5000;
const STATS_SAVE_DEBOUNCE_MS = 12_000;
const MAX_PLAYLISTS_TO_SCAN = 8;
const MAX_FORGOTTEN_GEM_PLAYLISTS = 12;
const MAX_TRACKS_PER_ARTIST_PER_PLAYLIST = 12;

const SETTING_IDS = {
  SHELF_LAYOUT: 'shelfLayout',
  CUSTOM_SEED_ARTISTS: 'customSeedArtists',
  ENDLESS_RADIO: 'endlessRadioEnabled',
  SHOW_QUICK_ACTIONS: 'showQuickActions',
  ACTIONS_PANEL: 'actionsPanel',
  STATS_JSON: 'statsJson',
  FEED_CACHE_JSON: 'feedCacheJson',
} as const;

type ShelfLayoutMode = 'grid' | 'carousel';

type PluginConfig = {
  shelfLayout: ShelfLayoutMode;
  customSeedArtists: string;
  endlessRadioEnabled: boolean;
  showQuickActions: boolean;
};

const DEFAULT_CONFIG: PluginConfig = {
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
// SVG Icons (for crisp inline iconography, zero emojis)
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

type StatusNotice = {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
};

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
  statusNotice: StatusNotice | null;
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
  statusNotice: null,
};

type RuntimeListener = () => void;
const runtimeListeners = new Set<RuntimeListener>();
const expandedShelves = new Set<string>();

let unsubscribers: Array<() => void> = [];
let statsTickTimer: ReturnType<typeof setInterval> | null = null;
let statsSaveTimer: ReturnType<typeof setTimeout> | null = null;
let statsDirty = false;
let feedRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let routeGuardTimer: ReturnType<typeof setInterval> | null = null;
let popstateHandler: (() => void) | null = null;
let redirectInFlight = false;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let noticeSeq = 0;
let inFlightFeedRefresh: Promise<void> | null = null;

// Matches @nuclearplayer/ui CardGrid (minmax(10rem, 1fr), gap-4 = 16px, pr-2 = 8px)
const computeGridCols = (width: number, minCardWidth = 160, gap = 16): number => {
  if (!Number.isFinite(width) || width <= 0) {
    return 5;
  }
  const usable = Math.max(0, width - 8);
  return Math.max(2, Math.floor((usable + gap) / (minCardWidth + gap)));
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

const installDashboardNavStyle = () => {
  if (typeof document === 'undefined' || document.getElementById(NAV_STYLE_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = NAV_STYLE_ID;
  style.textContent = [
    '[data-testid="sidebar-navigation"] a[href="/dashboard"] { display: none !important; }',
    `[data-testid="sidebar-navigation"] a[href="${CUSTOM_DASHBOARD_PATH}"] { order: -1; }`,
  ].join('\n');
  document.head?.appendChild(style);
};

const removeDashboardNavStyle = () => {
  if (typeof document !== 'undefined') {
    document.getElementById(NAV_STYLE_ID)?.remove();
  }
};

const redirectIfOnBuiltInDashboard = (api: NuclearPluginAPI) => {
  if (!viewRegistered || redirectInFlight) {
    return;
  }
  try {
    const pathname = api.Navigation.current().pathname;
    if (pathname === '/' || pathname === '/dashboard') {
      redirectInFlight = true;
      void api.Navigation.navigate(CUSTOM_DASHBOARD_PATH).finally(() => {
        redirectInFlight = false;
      });
    }
  } catch {
    // Ignore if navigation router is not mounted yet
  }
};

const notifyUi = () => {
  for (const listener of runtimeListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
};

const dismissNotice = () => {
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  if (runtime.statusNotice) {
    runtime.statusNotice = null;
    notifyUi();
  }
};

const showToast = (
  message: string,
  tone: 'info' | 'success' | 'error' = 'info',
) => {
  noticeSeq += 1;
  const noticeId = noticeSeq;
  runtime.statusNotice = { id: noticeId, message, tone };
  runtime.api?.Logger.info(message);
  notifyUi();
  if (noticeTimer) {
    clearTimeout(noticeTimer);
  }
  noticeTimer = setTimeout(() => {
    if (runtime.statusNotice?.id === noticeId) {
      runtime.statusNotice = null;
      notifyUi();
    }
    noticeTimer = null;
  }, 3600);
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
// Derived Dashboard Snapshot (shared by React For You View & Settings Widget)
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
  statusNotice: StatusNotice | null;
};

const getSnapshot = (): DashboardSnapshot => {
  const {
    stats,
    feed,
    loading,
    playingArtistId,
    playlists,
    config,
    statusNotice,
  } = runtime;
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
    statusNotice,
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

const toggleShelfLayout = async (api: NuclearPluginAPI) => {
  const next: ShelfLayoutMode =
    runtime.config.shelfLayout === 'grid' ? 'carousel' : 'grid';
  runtime.config.shelfLayout = next;
  await api.Settings.set(SETTING_IDS.SHELF_LAYOUT, next);
  notifyUi();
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
// React Hook & Views (@nuclearplayer/ui native components)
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
  subtitleText?: string;
  avatarUrl?: string;
  items: T[];
  layoutMode: ShelfLayoutMode;
  containerWidth: number;
  headerExtras?: React.ReactNode;
  renderCard: (item: T, isCarousel: boolean) => React.ReactNode;
};

function ShelfSection<T>({
  shelfKey,
  titleText,
  subtitleText,
  avatarUrl,
  items,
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

  const rowLimit = computeGridCols(containerWidth, 160, 16);
  const isExpanded = expandedShelves.has(shelfKey);
  const canExpand = layoutMode === 'grid' && items.length > rowLimit;
  const visibleItems =
    canExpand && !isExpanded ? items.slice(0, rowLimit) : items;

  return (
    <section className="flex w-full flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {avatarUrl && (
            <img
              src={avatarUrl}
              alt=""
              className="rounded-full object-cover"
              style={{ width: '28px', height: '28px', flexShrink: 0 }}
            />
          )}
          <div className="min-w-0">
            <h2 className="truncate text-xl font-bold">{titleText}</h2>
            {subtitleText && (
              <p className="truncate text-xs opacity-60">{subtitleText}</p>
            )}
          </div>
        </div>

        {(headerExtras || canExpand || layoutMode === 'carousel') && (
          <div className="flex flex-wrap items-center gap-2">
            {headerExtras}
            {canExpand && (
              <Button
                variant="tertiary"
                size="xs"
                onClick={() => toggleShelfExpanded(shelfKey)}
              >
                {isExpanded ? 'Show less' : `Show all (${items.length})`}
              </Button>
            )}
            {layoutMode === 'carousel' && (
              <div className="flex items-center gap-2">
                <Button
                  variant="noShadow"
                  size="icon-sm"
                  disabled={!canLeft}
                  aria-label={`Scroll ${titleText} left`}
                  onClick={() => scrollStep(-1)}
                >
                  <SvgIcon name="chevronLeft" size={16} />
                </Button>
                <Button
                  variant="noShadow"
                  size="icon-sm"
                  disabled={!canRight}
                  aria-label={`Scroll ${titleText} right`}
                  onClick={() => scrollStep(1)}
                >
                  <SvgIcon name="chevronRight" size={16} />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {layoutMode === 'carousel' ? (
        <div
          ref={rowRef}
          className="flex gap-4 overflow-x-auto pb-4"
          style={{ scrollbarWidth: 'none' }}
          onScroll={updateArrows}
        >
          {items.map((item) => renderCard(item, true))}
        </div>
      ) : (
        <CardGrid>
          {visibleItems.map((item) => renderCard(item, false))}
        </CardGrid>
      )}
    </section>
  );
}

const PersonalizedDashboardView: CustomViewComponent = ({ api }) => {
  const snap = useRuntimeSnapshot();
  const [seedInput, setSeedInput] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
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
          computeGridCols(prev, 160, 16) !== computeGridCols(next, 160, 16)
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

  const seedCount = snap.feed?.seedArtists.length ?? 0;

  return (
    <ViewShell data-testid="personalized-dashboard-view" title="Dashboard">
      <div ref={containerRef} className="flex w-full flex-col gap-6 pb-8">
        {/* Greeting + Persona Banner */}
        <Box variant="secondary" className="h-auto flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center gap-2 text-lg font-bold">
                <SvgIcon name={snap.greeting.icon} size={18} />
                <span>{snap.greeting.text}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs opacity-70">
                <SvgIcon name={snap.persona.icon} size={13} />
                <span className="font-bold">{snap.persona.title}</span>
                <span>{snap.persona.subtitle}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <StatChip
                value={snap.minutes}
                label="min"
                icon={<SvgIcon name="headphones" size={14} />}
              />
              {snap.streak > 0 && (
                <StatChip
                  value={`${snap.streak}d`}
                  label="streak"
                  icon={<SvgIcon name="flame" size={14} />}
                />
              )}
              {seedCount > 0 && (
                <StatChip
                  value={seedCount}
                  label="seeds"
                  icon={<SvgIcon name="sparkles" size={14} />}
                />
              )}
            </div>
          </div>

          {snap.config.showQuickActions && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="default"
                size="sm"
                className="gap-2"
                onClick={() => void spinForgottenGem(api)}
              >
                <SvgIcon name="dices" size={14} />
                <span>Forgotten Gem</span>
              </Button>
              {snap.favoriteTracksCount > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="gap-2"
                  onClick={() => void shuffleFavorites(api)}
                >
                  <SvgIcon name="heart" size={13} filled />
                  <span>Shuffle Favorites ({snap.favoriteTracksCount})</span>
                </Button>
              )}
              <Button
                variant={snap.config.endlessRadioEnabled ? 'default' : 'secondary'}
                size="sm"
                className="gap-2"
                onClick={() => void toggleEndlessRadio(api)}
              >
                <SvgIcon name="radio" size={13} />
                <span>
                  Endless Radio {snap.config.endlessRadioEnabled ? 'ON' : 'OFF'}
                </span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="gap-2"
                onClick={() => void toggleShelfLayout(api)}
              >
                <SvgIcon name="layers" size={13} />
                <span>
                  {snap.config.shelfLayout === 'grid'
                    ? 'Shelf: Grid'
                    : 'Shelf: Arrows'}
                </span>
              </Button>
              {snap.hasSeeds && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={snap.loading}
                  className="gap-2"
                  onClick={() => void refreshFeed(api, true)}
                >
                  <SvgIcon
                    name={snap.loading ? 'loader' : 'refresh'}
                    size={13}
                  />
                  <span>{snap.loading ? 'Refreshing...' : 'Refresh Feed'}</span>
                </Button>
              )}
            </div>
          )}

          {snap.feed && snap.feed.seedArtists.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold opacity-60">Seeds:</span>
              {snap.feed.seedArtists.slice(0, 6).map((artist) => (
                <Button
                  key={artist}
                  variant="tertiary"
                  size="xs"
                  onClick={() =>
                    void api.Navigation.navigate(
                      `/search?q=${encodeURIComponent(artist)}`,
                    )
                  }
                >
                  {artist}
                </Button>
              ))}
            </div>
          )}
        </Box>

        {/* Status Feedback Banner */}
        {snap.statusNotice && (
          <Box
            variant="tertiary"
            shadow="none"
            className="h-auto flex-row items-center justify-between gap-3 py-2"
          >
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <Badge
                variant="pill"
                color={
                  snap.statusNotice.tone === 'error'
                    ? 'red'
                    : snap.statusNotice.tone === 'success'
                      ? 'green'
                      : 'cyan'
                }
              >
                {snap.statusNotice.tone === 'error'
                  ? 'Error'
                  : snap.statusNotice.tone === 'success'
                    ? 'Done'
                    : 'Info'}
              </Badge>
              <span className="truncate">{snap.statusNotice.message}</span>
            </div>
            <Button variant="text" size="xs" onClick={dismissNotice}>
              Dismiss
            </Button>
          </Box>
        )}

        {/* Loading Skeleton */}
        {snap.loading && !snap.feed && <CardGrid.Skeleton count={8} />}

        {/* Cold-Start Empty State */}
        {!snap.hasSeeds && !snap.loading && (
          <EmptyState
            icon={<SvgIcon name="music" size={32} />}
            title="Start listening to build your feed"
            description="Play a few songs, favorite tracks, import a playlist, or enter favorite artists below to generate recommendations right away."
            action={
              <div className="flex flex-col items-center gap-3">
                <form
                  className="flex flex-wrap items-center justify-center gap-2"
                  onSubmit={handleSeedSubmit}
                >
                  <div style={{ width: '260px', maxWidth: '100%' }}>
                    <Input
                      size="sm"
                      tone="secondary"
                      value={seedInput}
                      onChange={(e) => setSeedInput(e.target.value)}
                      placeholder="Enter artists (e.g. Daft Punk, Radiohead, Nujabes)"
                    />
                  </div>
                  <Button type="submit" size="sm" className="gap-2">
                    <SvgIcon name="sparkles" size={13} />
                    <span>Build Feed</span>
                  </Button>
                </form>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void api.Navigation.navigate('/search')}
                  >
                    Search Music
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void api.Navigation.navigate('/playlists')}
                  >
                    Playlists
                  </Button>
                </div>
              </div>
            }
          />
        )}

        {/* Recommended for You */}
        {snap.feed && snap.feed.recommendedTracks.length > 0 && (
          <ShelfSection
            shelfKey="recommended-tracks"
            titleText="Recommended for You"
            subtitleText={
              snap.feed.seedArtists.length > 0
                ? `Based on ${snap.feed.seedArtists.slice(0, 3).join(', ')}`
                : undefined
            }
            items={snap.feed.recommendedTracks}
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            headerExtras={
              <>
                <Button
                  variant="default"
                  size="xs"
                  className="gap-1"
                  onClick={() =>
                    void playTrackList(
                      api,
                      snap.feed!.recommendedTracks.map((i) => i.track),
                      'Recommended Mix',
                    )
                  }
                >
                  <SvgIcon name="play" size={12} filled />
                  <span>Play Mix</span>
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  className="gap-1"
                  onClick={() =>
                    void queueTrackList(
                      api,
                      snap.feed!.recommendedTracks.map((i) => i.track),
                      'Recommended Mix',
                    )
                  }
                >
                  <SvgIcon name="plus" size={12} />
                  <span>Queue All</span>
                </Button>
              </>
            }
            renderCard={(item, isCarousel) => {
              const coverUrl =
                pickThumb(item.track.artwork) ??
                pickThumb(item.track.album?.artwork);
              const artistLabel =
                item.track.artists?.map((a) => a.name).join(', ') ||
                'Unknown Artist';
              return (
                <Card
                  key={`${item.track.source.provider}-${item.track.source.id}`}
                  className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                  src={coverUrl}
                  title={item.track.title}
                  subtitle={`${artistLabel} - ${item.reason}`}
                  onClick={() => void playTrackNow(api, item.track)}
                  onPlay={() => void playTrackNow(api, item.track)}
                  labels={{ play: 'Play', menu: 'Track actions' }}
                  menuItems={
                    <Popover.Item
                      icon={<SvgIcon name="plus" size={14} />}
                      onClick={() => void queueSingleTrack(api, item.track)}
                    >
                      Add to Queue
                    </Popover.Item>
                  }
                />
              );
            }}
          />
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
              <Button
                variant="secondary"
                size="xs"
                className="gap-1"
                onClick={() =>
                  void playTrackList(
                    api,
                    shelf.tracks,
                    `${shelf.seedArtist} Radio`,
                  )
                }
              >
                <SvgIcon name="play" size={12} filled />
                <span>Play Radio</span>
              </Button>
            }
            renderCard={(track, isCarousel) => {
              const coverUrl =
                pickThumb(track.artwork) ?? pickThumb(track.album?.artwork);
              const artistLabel =
                track.artists?.map((a) => a.name).join(', ') ||
                'Unknown Artist';
              return (
                <Card
                  key={`${shelf.seedArtist}-${track.source.id}`}
                  className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                  src={coverUrl}
                  title={track.title}
                  subtitle={artistLabel}
                  onClick={() => void playTrackNow(api, track)}
                  onPlay={() => void playTrackNow(api, track)}
                  labels={{ play: 'Play', menu: 'Track actions' }}
                  menuItems={
                    <Popover.Item
                      icon={<SvgIcon name="plus" size={14} />}
                      onClick={() => void queueSingleTrack(api, track)}
                    >
                      Add to Queue
                    </Popover.Item>
                  }
                />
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
            renderCard={(artist, isCarousel) => (
              <Card
                key={artist.id}
                className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                src={artist.imageUrl}
                title={artist.name}
                subtitle={artist.reason}
                isLoading={snap.playingArtistId === artist.id}
                onClick={() =>
                  void api.Navigation.navigate(
                    `/search?q=${encodeURIComponent(artist.name)}`,
                  )
                }
                onPlay={() => void playSimilarArtistMix(api, artist)}
                labels={{ play: `Play ${artist.name}`, menu: 'Artist actions' }}
                menuItems={
                  <Popover.Item
                    icon={<SvgIcon name="arrowRight" size={14} />}
                    onClick={() =>
                      void api.Navigation.navigate(
                        `/search?q=${encodeURIComponent(artist.name)}`,
                      )
                    }
                  >
                    Search Artist
                  </Popover.Item>
                }
              />
            )}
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
            renderCard={(album, isCarousel) => {
              const year = album.releaseDate?.slice(0, 4);
              const subtitle = year
                ? `${album.artistName} (${year})`
                : album.artistName;
              return (
                <Card
                  key={`${album.id}-${album.title}`}
                  className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                  src={album.coverUrl}
                  title={album.title}
                  subtitle={subtitle}
                  onClick={() => void playRecommendedAlbum(api, album)}
                  onPlay={() => void playRecommendedAlbum(api, album)}
                  labels={{ play: 'Play album' }}
                />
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
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            renderCard={(mix, isCarousel) => (
              <Card
                key={mix.id}
                className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                src={mix.pictureUrl}
                title={mix.title}
                subtitle={`${mix.trackCount} tracks · ${mix.seedArtist}`}
                onClick={() => void playOrSaveRecommendedMix(api, mix, 'play')}
                onPlay={() => void playOrSaveRecommendedMix(api, mix, 'play')}
                labels={{ play: 'Play mix', menu: 'Mix actions' }}
                menuItems={
                  <Popover.Item
                    icon={<SvgIcon name="bookmark" size={14} />}
                    onClick={() =>
                      void playOrSaveRecommendedMix(api, mix, 'save')
                    }
                  >
                    Save to Playlists
                  </Popover.Item>
                }
              />
            )}
          />
        )}

        {/* Jump Back In */}
        {snap.topTracks.length > 0 && (
          <ShelfSection
            shelfKey="jump-back-in"
            titleText="Jump Back In"
            items={snap.topTracks}
            layoutMode={snap.config.shelfLayout}
            containerWidth={containerWidth}
            renderCard={(t, isCarousel) => {
              const trackObj: Track = {
                title: t.title,
                artists: [
                  {
                    name: t.artist,
                    roles: ['main'],
                    source: { provider: PLUGIN_PROVIDER_ID, id: t.artist },
                  },
                ],
                artwork: t.coverUrl
                  ? { items: [{ url: t.coverUrl, purpose: 'thumbnail' }] }
                  : undefined,
                source: { provider: PLUGIN_PROVIDER_ID, id: t.key },
              };
              return (
                <Card
                  key={t.key}
                  className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                  src={t.coverUrl}
                  title={t.title}
                  subtitle={t.artist}
                  onClick={() => void playTrackNow(api, trackObj)}
                  onPlay={() => void playTrackNow(api, trackObj)}
                  labels={{ play: 'Play', menu: 'Track actions' }}
                  menuItems={
                    <Popover.Item
                      icon={<SvgIcon name="plus" size={14} />}
                      onClick={() => void queueSingleTrack(api, trackObj)}
                    >
                      Add to Queue
                    </Popover.Item>
                  }
                />
              );
            }}
          />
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
              <Button
                variant="tertiary"
                size="xs"
                className="gap-1"
                onClick={() => void api.Navigation.navigate('/playlists')}
              >
                <span>See all</span>
                <SvgIcon name="arrowRight" size={13} />
              </Button>
            }
            renderCard={(pl, isCarousel) => {
              const thumbs = pl.thumbnails ?? [];
              const singleThumb = thumbs[0] ?? pickThumb(pl.artwork);
              return (
                <Card
                  key={pl.id}
                  className={isCarousel ? 'w-42 shrink-0' : 'w-full'}
                  src={thumbs.length >= 4 ? undefined : singleThumb}
                  image={
                    thumbs.length >= 4 ? (
                      <Mosaic urls={thumbs} className="h-full w-full" />
                    ) : undefined
                  }
                  title={pl.name}
                  subtitle={`${pl.itemCount} track${pl.itemCount === 1 ? '' : 's'}`}
                  onClick={() =>
                    void api.Navigation.navigate(`/playlists/${pl.id}`)
                  }
                />
              );
            }}
          />
        )}

        {/* Your Top Artists */}
        {snap.topArtists.length > 0 && (
          <section className="flex w-full flex-col gap-3">
            <h2 className="text-xl font-bold">Your Top Artists</h2>
            <div className="flex flex-wrap gap-2">
              {snap.topArtists.map((a) => (
                <Button
                  key={a.name}
                  variant="secondary"
                  size="sm"
                  className="gap-2"
                  onClick={() =>
                    void api.Navigation.navigate(
                      `/search?q=${encodeURIComponent(a.name)}`,
                    )
                  }
                >
                  <span>{a.name}</span>
                  <Badge variant="pill" color="secondary">
                    {a.plays}
                  </Badge>
                </Button>
              ))}
            </div>
          </section>
        )}
      </div>
    </ViewShell>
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
    <div className="flex w-full flex-col gap-3">
      <Box variant="secondary" shadow="none" className="h-auto flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
          <span>{snap.persona.title}</span>
          <Badge variant="pill" color="secondary">
            {snap.minutes} min
          </Badge>
          <Badge variant="pill" color="secondary">
            {runtime.stats.totalPlays} plays
          </Badge>
          {snap.streak > 0 && (
            <Badge variant="pill" color="green">
              {snap.streak}d streak
            </Badge>
          )}
        </div>
        <div className="text-xs opacity-70">
          {seeds.length > 0
            ? `Active seeds: ${seeds.join(', ')}`
            : 'No seed artists detected yet — play music, add favorites, or enter Custom Seed Artists above.'}
        </div>
      </Box>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="default"
          size="sm"
          disabled={snap.loading}
          onClick={() => void refreshFeed(api, true)}
        >
          {snap.loading ? 'Refreshing...' : 'Refresh Recommendations'}
        </Button>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => void api.Navigation.navigate(CUSTOM_DASHBOARD_PATH)}
        >
          Open Dashboard
        </Button>

        <Button
          variant="secondary"
          size="sm"
          intent="danger"
          onClick={() => void resetListeningStats(api)}
        >
          Reset Listening Stats
        </Button>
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
// Native Playlist Provider
// ---------------------------------------------------------------------------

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
        'Display Forgotten Gem, Shuffle Favorites, Endless Radio, Shelf toggle, and Refresh buttons in the greeting banner',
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
    shelfLayout,
    customSeedArtists,
    endlessRadioEnabled,
    showQuickActions,
    statsJson,
    feedCacheJson,
  ] = await Promise.all([
    api.Settings.get<ShelfLayoutMode>(SETTING_IDS.SHELF_LAYOUT),
    api.Settings.get<string>(SETTING_IDS.CUSTOM_SEED_ARTISTS),
    api.Settings.get<boolean>(SETTING_IDS.ENDLESS_RADIO),
    api.Settings.get<boolean>(SETTING_IDS.SHOW_QUICK_ACTIONS),
    api.Settings.get<string>(SETTING_IDS.STATS_JSON),
    api.Settings.get<string>(SETTING_IDS.FEED_CACHE_JSON),
  ]);

  runtime.config = {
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
  if (!viewRegistered) {
    api.Views.register({
      id: VIEW_ID,
      title: 'Dashboard',
      icon: 'Gauge',
      routes: [{ path: '/', component: PersonalizedDashboardView }],
    });
    viewRegistered = true;
  }
};

const teardown = (api?: NuclearPluginAPI) => {
  if (routeGuardTimer) {
    clearInterval(routeGuardTimer);
    routeGuardTimer = null;
  }
  if (popstateHandler && typeof window !== 'undefined') {
    window.removeEventListener('popstate', popstateHandler);
    popstateHandler = null;
  }
  redirectInFlight = false;
  removeDashboardNavStyle();

  if (statsTickTimer) {
    clearInterval(statsTickTimer);
    statsTickTimer = null;
  }
  if (feedRefreshTimer) {
    clearTimeout(feedRefreshTimer);
    feedRefreshTimer = null;
  }
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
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
  runtime.statusNotice = null;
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

    // Replace built-in Dashboard cleanly with our single native "Dashboard" view
    installDashboardNavStyle();
    syncSidebarView(api);
    api.Providers.register(createPlaylistProvider(api));
    redirectIfOnBuiltInDashboard(api);

    if (typeof window !== 'undefined') {
      popstateHandler = () => redirectIfOnBuiltInDashboard(api);
      window.addEventListener('popstate', popstateHandler);
    }
    routeGuardTimer = setInterval(
      () => redirectIfOnBuiltInDashboard(api),
      250,
    );

    // Watch Settings changes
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

    // Seed initial queue / playback state & refresh feed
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
