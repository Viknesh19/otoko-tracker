# Otoko Tracker

A lightweight multi-page tracker for anime, movies, manga, and manhwa with dark/light themes and local-first persistence.

## Project shape

Otoko Tracker is a static ES module website. There is no build step, package manager, backend, or server database. The browser loads thin HTML page shells that all share the same source modules:

- `index.html` for the home and local sign-in experience.
- `library.html` for saved titles and progress controls.
- `discover.html` for AniList search.
- `details.html` for selected title metadata, including `details.html?id=<anilist-id>`.
- `settings.html` for profile, theme, privacy, and local data controls.
- `src/main.js` for shared state, rendering, routing, navigation, and UI events.
- `src/progress.js` for the "what comes next" rules (tested in `test/progress.test.js`).
- `src/stage.js` for the Three.js hero, loaded only on pages that show it.
- `src/vendor/` for Three.js 0.188 (MIT), kept local so the hero needs no CDN.
- `src/anilist.js` for AniList GraphQL search and detail lookups.
- `src/storage.js` for localStorage persistence.
- `src/styles.css` for the responsive light/dark UI.

## Getting started

No build step is required, but browsers block ES modules on `file://`, so serve the folder locally:

```bash
python -m http.server 4173
# then open http://localhost:4173
```

## Features

- Email/name sign-in (local only) with settings for theme and profile.
- Live search backed by the AniList GraphQL API with detail view.
- Home opens on the next episode or chapter of what you are watching, with one button to mark it done.
- 3D "up next" queue built from your own covers. Click a slab or a row to switch title.
- Add titles to your library with progress sliders, status, and filtering by media type.
- "Add title" in the header jumps to search from any page.
- Without WebGL the hero shows a flat cover. With reduced motion it shows a still frame.
- Data is stored locally in your browser so you can pick up where you left off.

## Data and privacy

All profile, library, theme, filter, cache, and progress data is stored in browser localStorage under the `otoko-tracker:state` key. AniList receives search terms, the ID of a title you open, and the IDs of saved titles when their data is refreshed. A saved title is refreshed when its next episode has aired, or once a day while it is unfinished.

## Manual checks

After changes, run `node --test`, then start the local server and check:

- Sign in with an email and optional display name.
- Navigate between Home, Library, Discover, Details, and Settings with normal page URLs.
- Search AniList from `discover.html`, open `details.html?id=<id>`, and add an entry to the library.
- Change progress/status and reload to confirm persistence.
- Switch light/dark theme and clear local data from Settings.
