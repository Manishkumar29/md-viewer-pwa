# MD Viewer — agile backlog

Each sprint is shippable on its own. Keep the working Sprint 1 intact.

## Sprint 1 — Read-only folder reader ✅ (current)
- Pick a folder / files, recursive `.md` scan, folder tree UI.
- Vditor read-only render, light/dark theme, outline, font size.
- IndexedDB cache + service worker + installable PWA.
- Local relative images resolved from the same folder.

## Sprint 2 — Intake & reading polish
- `share_target` in manifest so Android's **Share → MD Viewer** accepts `.md` files.
  Requires POST + `multipart/form-data` and a `fetch` handler in `sw.js`.
- Search inside the current document (highlight + next/previous).
- Print-to-PDF button already works via browser print; add print CSS refinements.
- "Recently opened" reordering; pin favourites.

## Sprint 3 — Sync with your Windows project
- Small FastAPI endpoint serving `Demoproject/**/*.md` over LAN.
- Pull / refresh button in the app; diff by `lastModified` so only changed files are fetched.
- Optional GitHub repo mode (fetch raw `.md` from a configured repo).

## Sprint 4 — Real APK (optional)
- Wrap this same web app with **Capacitor** or **Bubblewrap**.
- Adds proper Android share intents, filesystem permissions, Play Store possibility.
- No rewrite of `reader.js` / `app.js` — just a native shell.

## Sprint 5 — Editing (the full Office Viewer experience)
- Swap `method.min.js` for `index.min.js`, use `new Vditor(el, { mode: "wysiwyg" })`.
- Autosave back to IndexedDB; export MD / HTML.
- Undo history, toolbar customisation, mobile toolbar tweaks.

## Definition of done for each sprint
1. Works on desktop Chrome against `C:\Users\HP\Pictures\Demoproject`.
2. Works on installed Android Chrome PWA.
3. Still renders a previously opened file with airplane mode on.
4. README updated with the new user steps.
