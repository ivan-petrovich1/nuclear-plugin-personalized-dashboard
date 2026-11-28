# Personalized Dashboard

A taste-driven personalized home dashboard and **For You** discovery experience for [Nuclear](https://github.com/nukeop/nuclear) — **no login, OAuth, or API keys required**.

## Features

- **Home Dashboard Integration (or Optional "For You" Tab):** Renders your personalized feed directly inside Nuclear's Home **Dashboard** by default (no duplicate sidebar tab), with an option in Settings to sit above built-in charts or use a separate **For You** sidebar tab instead.
- **Native Dashboard & Playlist Providers:** Registers a `DashboardProvider` (`topTracks`, `topArtists`, `topAlbums`, `newReleases`, `editorialPlaylists`) and `PlaylistProvider` so your personalized tracks, artists, albums, and mixes integrate with Nuclear's native Dashboard widgets too.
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

- **Home Display Mode:**
  - *Replace Home Dashboard (recommended — no duplicate sidebar tab)* (default) — shows the full Personalized Dashboard on Home.
  - *Show above built-in Dashboard widgets (no duplicate sidebar tab)* — keeps other dashboard provider rows below your personalized feed.
  - *Separate "For You" sidebar tab (keep built-in Home Dashboard)* — leaves Home untouched and adds a dedicated **For You** sidebar tab instead.
- **Shelf Layout:**
  - *Responsive Grid + Show all* (default) — fits shelves cleanly to the window width (no horizontal scrolling) and expands extra items vertically with **Show all / Show less**.
  - *Single-row Carousel with Left/Right arrows* — single-row shelf with `<` and `>` stepping buttons and hidden scrollbars.
- **Custom Seed Artists:** Comma-separated artist names (e.g. `Daft Punk, Radiohead, Nujabes`) to boost or bootstrap recommendations immediately.
- **Endless Radio:** Automatically append 5 similar tracks when playback reaches the end of the queue.
- **Show Quick Actions:** Show or hide the Forgotten Gem, Shuffle Favorites, Endless Radio, and Refresh buttons in the greeting banner.
- **Overview & Actions Widget:** Inspect your current seed artists, listening stats, refresh recommendations, jump to **For You**, or reset local stats.

## Permissions & Privacy

- `network`: Uses Nuclear's `api.Http.fetch` exclusively to query public music metadata from `https://api.deezer.com` and `https://itunes.apple.com` (fallback for indie/niche artists). Listening stats and cached feeds stay strictly inside Nuclear's plugin settings storage — nothing is ever sent to analytics or tracking servers.
