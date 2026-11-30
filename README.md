# Personalized Dashboard

A taste-driven personalized **Dashboard** replacement for [Nuclear](https://github.com/nukeop/nuclear) — **no login, OAuth, or API keys required**.

## Features

- **Replaces Built-In Dashboard (`@nuclearplayer/ui`):** Takes over as your single **Dashboard** view built directly with Nuclear's native UI components (`ViewShell`, `Card`, `CardGrid`, `Box`, `Button`, `StatChip`, `Badge`, `EmptyState`, `Popover`, `Mosaic`) so there is no duplicate sidebar tab and no redundant Dashboard provider rows.
- **Native Playlist Provider:** Registers a `PlaylistProvider` for personalized Deezer mixes.
- **Listening Persona & Streak Banner:** Time-of-day greeting, listening persona (*Fresh Ears*, *Early Bird*, *Afternoon Cruiser*, *Night Owl*, *Midnight Dreamer*), total minutes listened, and daily streak counter.
- **Recommended for You:** 16 tracks prioritizing unheard discovery songs across your top seeds and top tracks from discovered similar artists, capped at 2 per artist for variety, with seed/track rotation on **Refresh**, plus **Play Mix**, **Queue All**, and per-track **Add to Queue**.
- **"Because You Listen to…" Artist Shelves:** Up to 3 artist radio shelves seeded from your top artists with one-click **Play Radio**.
- **Similar Artists:** Disambiguates exact Deezer artist matches by fan/album count, promotes multi-seed overlaps (`Matches A & B`), and round-robin balances artists across your seeds; click to search or play their top tracks directly.
- **Albums & Releases:** Newest releases balanced across your seed artists (up to 3 per seed) — click any album to queue and play it.
- **Mixes for You:** Title-deduplicated curated mixes balanced across your seeds with **Play** and **Save to Playlists**.
- **Quick Discovery Tools:**
  - **Forgotten Gem:** Digs through your favorites and playlists to pick a track you haven't played (or played the least) and starts it immediately.
  - **Shuffle Favorites:** One-click shuffle play across your favorited tracks.
  - **Endless Radio:** Optional mode that automatically queues 5 similar tracks when reaching the end of the queue.
- **Jump Back In, Your Playlists & Top Artists:** Quick-access grid of your most-played tracks, recent playlists, and top artist pills.

## How Recommendations Are Built

The plugin builds a local taste profile inside Nuclear from:
1. Optional **Custom Seed Artists** configured in Settings (or entered in the cold-start box).
2. Local listening stats tracked while playing music in Nuclear.
3. Your favorited artists, tracks, and albums (`api.Favorites`).
4. Your playlists (`api.Playlists`), capped per artist per playlist so one large playlist does not crowd out your other tastes.
5. Your active queue (`api.Queue`) if no other seeds are available yet.

## Settings

Configure under **Settings → Plugins → Personalized Dashboard**:

- **Shelf Layout:**
  - *Responsive Grid + Show all* (default) — fits shelves cleanly to the window width via Nuclear's native `CardGrid` (no horizontal scrolling) and expands extra items vertically with **Show all / Show less**.
  - *Single-row Carousel with Left/Right arrows* — single-row shelf with `<` and `>` stepping buttons and hidden scrollbars.
- **Custom Seed Artists:** Comma-separated artist names (e.g. `Daft Punk, Radiohead, Nujabes`) to boost or bootstrap recommendations immediately.
- **Endless Radio:** Automatically append 5 similar tracks when playback reaches the end of the queue.
- **Show Quick Actions:** Show or hide the Forgotten Gem, Shuffle Favorites, Endless Radio, Shelf layout toggle, and Refresh buttons in the greeting banner.
- **Overview & Actions Widget:** Inspect your current seed artists, listening stats, refresh recommendations, jump to **Dashboard**, or reset local stats.

## Permissions & Privacy

- `network`: Uses Nuclear's `api.Http.fetch` exclusively to query public music metadata from `https://api.deezer.com` and `https://itunes.apple.com` (fallback for indie/niche artists). Listening stats and cached feeds stay strictly inside Nuclear's plugin settings storage — nothing is ever sent to analytics or tracking servers.
