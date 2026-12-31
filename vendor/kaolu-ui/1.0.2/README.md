# Kaolu UI 1.0.2

The parts of the interface shared by the Kaolu apps. Plain CSS and one classic script, without
dependency or build step: the same files work in a web page, in Electron and in Tauri, with a strict
Content-Security-Policy (`script-src 'self'; style-src 'self'`).

## Use it

1. Copy this folder, unchanged, to `vendor/kaolu-ui/1.0.2/` of the app.
2. Load `kaolu-ui.css` after the tokens of the app (`theme-g.css`), and `kaolu-ui.js` before the code that uses it.
3. Call `KaoluUI.setWindowStyle(settings.windowStyle)` before the first paint, and `KaoluUI.tips()` once.

A change to the kit is a new version in a new folder. Never edit a copy.

### 1.0.2

- `wheel`: `compact: true` opens a smaller wheel, with lower rows and no dial marks. Without it nothing changes.

### 1.0.1

- Folded sidebar: after the first click on Quit, the question stays in the bubble and no longer spills out of the square button.
- Ctrl+B (Cmd+B) also works on keyboards without Latin letters.

`demo.html` shows every part, in dark and light, without an app around it.

## Colours

The kit reads the tokens the app already has: `--kg-tint`, `--kg-tint-ink`, `--kg-fg`, `--kg-muted`, `--kg-dim`, `--k-bg`,
and `--ku-font` for the font. Light theme: `data-theme="light"` or `"frost"`, or `data-ku-scheme="light"`, on `<html>`.

## Geometry

Inner corner = outer corner − gap. Window 28, panel 20 (gap 8), row and button 12 (padding 8).
Buttons are 38 px high, rows 34 px, the folded bar has 38 × 38 px squares.
No `backdrop-filter` on a panel: a menu that opens above it could no longer blur what it covers.

## Parts

| Part | Markup and call |
|---|---|
| Window style | `.ku-side`, `.ku-main`, `.ku-aside`; `setWindowStyle("sheet" \| "full" \| "concentric")`; choice in Settings: `windowStyle(host, …)` |
| Frosted button | `.ku-btn`, with `--accent`, `--danger`, `--icon` |
| Language wheel, theme wheel | `wheel(host, { items, value, label, bounds, compact, onTick, onChange })`, `themeChip(background, accent)` |
| Accent colour | `accents(host, …)`; `ACCENTS` starts with the colour of the theme, then Kaolu `#c4a8ff`; a saved colour that is not in the list shows as the custom one |
| Sidebar | `sidebar(side, { edge, keys })` resizes and folds, `slide(nav)` moves the glass of the chosen row, `foot(foot, { name, ask, onQuit })` |
| Bubble | `data-ku-tip="Name"`, `data-ku-tip-side="top"`; `tips()` once per page |
| Guide | `guide(button, { title, rows, tutorial, edit })`, `guideKey(open)` for the `?` key |
| Account code | `code(host, { length: 6 or 8, label, texts, verify, onDone })` |
| Settings page | `.ku-set`, `.ku-set__title`, `.ku-card`, `.ku-set__row`, `.ku-fold`, `.ku-set__last` |
| Menu bar icons, macOS | `mac-menu-icons/<app>Template.png` and `@2x`, one colour: call `setTemplateImage(true)` |

`kaolu-ui.d.ts` has the exact options. Texts always come from the app, in its languages.

## Order of the Settings page

One page, no tabs, the same order in every app:

1. Startup: open at sign-in, start minimized, keep running when closed, hide from the taskbar, pause in full screen.
2. Language, theme, window style, accent colour, animated background.
3. The settings of the app itself.
4. General: Kaolu ID account, shortcuts, then the rest.
5. Updates.
6. Report a Bug, last.

Rare settings are folded (`<details class="ku-fold">`).

## Behaviour to keep

- **Wheel**: the language changes when the wheel closes, the theme while it turns. Escape returns to the earlier choice, a click elsewhere keeps the one in the middle. The tick sound is off unless `sound` returns true.
- **Quit**: the first click fills the line with "Click again to quit" for 4 s. The second one must stop everything: window, tray icon and background programs, cleanly first.
- **Sidebar**: no Collapse button. Drag the edge past the minimum, or Ctrl+B (Cmd+B), on every keyboard layout.
- **Account code**: one real field under the circles, so automatic filling and screen readers work.
- **Less animation**: the kit follows the system. An app with its own setting replaces `KaoluUI.reducedMotion`.
