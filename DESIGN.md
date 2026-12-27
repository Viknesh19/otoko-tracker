# Design System: Otoko Tracker

## 1. Idea

The next thing to watch stands in a dark room and lights it. Covers are the only colour source, the interface around them stays neutral, and one number says where you are.

## 2. Colour: 60 / 30 / 10

| Share | Token | Dark | Light |
| --- | --- | --- | --- |
| 60% | `--base` | Zero Black `#050505` | Porcelain `#F8F7F4` |
| 30% | `--raised` | Graphite `#1F2329` | White `#FFFFFF` |
| 10% | `--accent` | Lime `#B6FF2E` | Signal Blue `#0057FF` |

- `--text`, plus steps mixed from it (`--text-soft`, `--line`, `--glass`), cover every other neutral. Do not add a grey by hand.
- Accent is for the primary action, progress, focus, and the active state only.
- `--danger` is reserved for errors and destructive actions. It never doubles as an accent.

## 3. Type: four sizes

Archivo, one variable family. Hierarchy comes from size and width, not from more sizes.

- `--type-number`: the one number on the page.
- `--type-title`: page and section titles, search input.
- `--type-body`: everything else.
- `--type-note`: metadata.

## 4. Space

8 point grid through `--s1` (8px) to `--s12` (96px). Controls are 48px tall. Radii are 16px for covers and inputs, 24px for containers and pills.

## 5. Hierarchy

Each page leads with one thing: next episode on Home and Details, title count on Library, the search field on Discover, stored size on Settings.

## 6. The stage (`src/stage.js`)

- Full bleed behind the hero, subject to the right of the text, or above it on a phone.
- The queue is real data: active titles, most recently updated first. Ink posters appear only when there is no library.
- Cover light, floor spill, and reflection are all sampled from the cover itself.
- It pauses off screen, draws still frames with reduced motion, and falls back to a flat cover without WebGL.

## 7. Glass

Only for things floating over the stage: navigation and the hero side panel. Cards on ordinary pages are solid.

## 8. Motion

Transforms and opacity only. Entrances run once per page load, never on a progress change. Marking an episode advances the number and pulses the cover light.

## 9. Avoid

Emoji, gradient text, a second accent, labels in small capitals above headings, glass on glass, content that depends on animation.
