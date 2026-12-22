# Seance as a Chrome PWA

What makes a Seance deploy installable from Chrome/Edge (desktop, Android,
ChromeOS), how the installed app behaves, and how to check a deploy. The
app shell (`shells/tauri`) is separate; this is the
zero-install path where the network just hosts `public/`.

## Deploy requirements

Chrome's install criteria, and what satisfies them here:

| Requirement                                | Where it comes from                                                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Served from a secure context               | **Your job**: `https://` with a certificate the browser trusts. `http://localhost` also counts (dev). A self-signed cert blocks service-worker registration and install. |
| Web app manifest linked from the page      | `client/manifest.webmanifest` → `public/manifest.webmanifest`, `<link rel="manifest">` in `index.html`; `name`/`short_name`/colours filled from `config.json` at build   |
| `start_url`/`scope` inside the deploy path | Both `./`, relative to the manifest, so a deploy under `https://irc.example.org/chat/` scopes to `/chat/`                                                                |
| 192×192 and 512×512 PNG icons, purpose any | `img/icon-192.png`, `img/icon-512.png`; separate `img/icon-maskable-*.png` files are declared `maskable` (Chrome warns on a combined `"maskable any"`)                   |
| `display` standalone/minimal-ui/fullscreen | `standalone`                                                                                                                                                             |
| A service worker (offline fallback)        | `client/service-worker.js`, registered by `client/js/pwa.ts` in any secure context. Chrome no longer strictly requires one to install, but the offline shell needs it    |

No server-side piece is needed. The static host must serve
`manifest.webmanifest` with a JSON content type (`application/manifest+json`
or `application/json`) — most do by extension; nginx needs
`types { application/manifest+json webmanifest; }` if it doesn't already.

A plain `pnpm build` is a production build: `vite build` sets
`NODE_ENV=production` when it is unset, before `vite.config.mts` reads it.
`NODE_ENV=development pnpm build` is a **dev** build: the service worker's
cache name is `dev`, it caches nothing and never precaches, so the app is
installable but not offline-capable and no update is ever detected. Never
ship one.

## What the installed app does

- **One window.** The manifest's `launch_handler: {client_mode: "focus-existing"}`
  makes Chrome focus the running window for any later launch (taskbar/app
  icon, `web+irc://` link, `?uri=` URL) and hand the URL to
  `window.launchQueue`. `pwa.ts` feeds that into the same `handleQueryParams`
  path `boot.ts` uses for a fresh open, so a `web+irc://host/#chan` link joins
  the channel on an already-approved (saved) network — or opens the connect
  form pre-filled for approval — **without reloading** and dropping live IRC
  connections. Without this, every launch was a reload.
- **`web+irc:` links.** `protocol_handlers` in the manifest registers the app
  for the scheme at install time (Chrome asks once, on first use). The
  Settings → Tools "Open web+irc:// links with …" button is the pre-install
  equivalent (`navigator.registerProtocolHandler`) and still works in a tab.
  We deliberately do not claim `irc:`/`ircs:` — those name a TCP port we
  cannot dial, and a web app may only register `web+…` schemes of its own; see
  `irc-links.md`.
- **Install entry point.** Chrome shows its own install icon in the address
  bar; in addition, when `beforeinstallprompt` fires, `pwa.ts` sets
  `store.state.installPromptAvailable` and Settings → Tools shows
  "Install _App_ as an app". The button disappears once the prompt is shown
  or the app is installed (`appinstalled`).
- **Offline cold start.** On install the service worker precaches the shell:
  `index.html`, the manifest, `config.json`, the JS entry and what it imports
  statically (Rolldown's runtime chunk), the loading-error handlers, the push
  module, `style.css`, every theme's stylesheet (each one file, under the
  build's `?v=`), the FontAwesome woff2 and the splash logos. One failed fetch
  does not cut the install short: every path settles first. Offline, a theme
  is matched without its `?v=`, so a tab left open across a deploy still gets
  its theme (the new build's copy) after it switches theme. So an installed
  app launched with no connectivity still opens to the UI (saved networks show
  as disconnected and reconnect with backoff when the host comes back) instead
  of Chrome's error page. Runtime fetches are network-first with a cache
  fallback for everything else under the scope; WebSocket traffic never touches
  the worker. A page load falls back to the cached shell only when the server
  is unreachable or answers an error other than 401 or 403: a redirect goes to
  the browser to follow and a 401 or 403 is shown as it is, so a sign-in proxy
  in front of the app (Cloudflare Access, oauth2-proxy, Authelia) still gets to
  show its login page once its session expires. Only the app's own page (the
  scope or its `index.html`) is stored as the shell, never a sign-in page the
  redirect led to on the same origin.
- **Updates.** Every build carries a _build token_ (`resolveBuild` in
  `scripts/build-info.mts`: a hash of the version and the commit, so two builds of
  different commits never share one; a dirty tree or a checkout without git
  makes every build distinct): `?v=` on the asset URLs, the worker's cache
  name (`<scope>|<token>`), and `process.env.SEANCE_BUILD` in the bundle (`client/js/build.ts`).
  The one exception is the entry, `js/bundle-<hash>.js`: it is named by its
  content instead, because lazy chunks import it by its plain name and a
  page that had loaded `bundle.js?v=…` would run a second copy of the app.
  A deploy is a byte-different `service-worker.js`, which the browser
  installs when it next looks: on a page load, or when the app asks —
  `pwa.ts` `checkForUpdate()`, from the foreground hooks (throttled to one
  check per five minutes) and hourly while a window stays open, because
  browsers never look on their own for a page that stays put. The new worker
  precaches its shell, `skipWaiting`s, deletes its own older builds' caches
  (never another deploy's, and never the translation engines' model caches —
  `transformers-cache` and `webllm/*`, see `docs/resources/translation.md`
  § Weights), claims every window and announces
  `{type: "build", build}` to them; a page whose own token differs commits
  `updateAvailable`, which lights the Help icon ("update available") and
  shows "Reload to update" at the top of Help (it loads the page without the
  `#/help` hash, so the fresh page opens on the conversation, not on Help
  again). A page that has just loaded already runs the new bundle (runtime
  fetches are network-first) and its token matches, so it stays quiet —
  `controllerchange` alone could not tell the two apart. Installed windows
  have no reload button, hence the in-app one (Ctrl/Cmd+R also works).
  Browser check:
  `tools/scenarios/update-signal.mjs` (needs a production build). The
  per-network **push-only workers** (`push/<uuid>/`, see
  `client/js/webpush.ts`) get none of that for free: no navigation ever lands
  inside their scope, a push event re-checks the script at most once a day,
  and `register()` with the same URL checks nothing — so the page calls
  `registration.update()` on every stored network's registration as it boots
  (`syncStoredWithBrowser`) and whenever a subscribe reuses one
  (`ensureRegistration`). Browser check:
  `tools/scenarios/push-worker-update.mjs`.
- **Notifications.** In-page `Notification`s are routed through the worker
  (`socket-events/msg.ts` → `{type: "notification"}` → `showNotification`), so
  clicking one focuses the app window, or reopens it on `#/chan-<id>` if it was
  closed. Web Push (`draft/webpush`, the ircd holds the subscriptions) covers
  the app when it is closed or the OS has suspended its WebSocket — one
  push-only registration per network; see `docs/projects/push-subscription.md`
  and `push-per-network.md`.
- **Several deploys on one origin.** GitHub Pages serves the release at
  `/seance/` and develop and every PR preview in directories inside it
  (`.github/workflows/pages.yml`). Each registers its own worker, but Cache
  Storage and the worker's list of windows are per origin, so the worker
  names its shell cache after its scope (`<scope>|<token>`, the `|` keeping
  `/seance/|` from matching `/seance/develop/|`) and deletes only its own
  older builds, plus once the bare-token names shells had before; and
  `appWindows()` counts a window as its own only when nothing but a file name
  follows the deploy's directory, for every message to the app and every
  "is the app open?". Pages ignore a message from a worker that runs another
  directory's `service-worker.js` (`client/js/helpers/ownWorker.ts`), for
  workers installed before that.

## The install guide

A browser tab is the worst way to run a chat client — it gets closed, it has
no icon, it cannot be woken by a push — so the first thing a new visitor sees
in a browser that can install the app is a short guide to doing that
(`client/components/InstallGuide.vue`, opened by `pwa.ts`
`openInstallGuideAtStart()` from `boot.ts` once the page has its route). It
is a modal over the connect form: an introduction, then the platform's own
route as two or three illustrated steps, and a "Don't show this again"
checkbox that is honoured on every way out (Done, ✕, Escape, the backdrop).
Without the box ticked it opens again on the next start; Settings → Tools
→ "How to install …" brings it back after a dismissal.

What it shows is decided in `client/js/helpers/installGuide.ts` (Vue-free,
`test/helpers/installGuide.ts`) from the user agent, the client-hints brands
and `maxTouchPoints` (an iPad asking for the desktop site says it is a Mac):

| Platform                           | Route shown                                                       |
| ---------------------------------- | ----------------------------------------------------------------- |
| iOS — Safari and every WebKit view | Share (bottom toolbar; top right on an iPad) → Add to Home Screen |
| iOS — Chrome, Edge                 | Share at the right of the address bar → Add to Home Screen        |
| iOS — Firefox                      | Menu → Share → Add to Home Screen                                 |
| Android — Chrome                   | ⋮ → Install app (older: Add to Home screen)                       |
| Android — Samsung Internet         | Menu → Add page to → Home screen                                  |
| Android — Edge, Firefox            | Menu → Add to phone / Install                                     |
| Desktop — Chrome, Edge             | The install icon at the end of the address bar, or the menu route |
| macOS — Safari 17+                 | File → Add to Dock                                                |
| Firefox desktop, anything else     | Nothing: the guide never opens                                    |

When Chrome or Edge has already fired `beforeinstallprompt`, the introduction
carries the real Install button (`promptInstall`) and the manual steps stay
as the fallback; `appinstalled` closes the guide and dismisses it for good.
The guide never opens in an installed window, in the app shell,
or on a page that arrived with `?uri=`/connect parameters (that path has its
own approval flow to show).

The illustrations are inline SVG schematics (`InstallGuideArt.vue`), not
screenshots: they take the theme's colours, the accent marks the one control
the step is about, and the app's own icon stands in where the OS would show
it. Real screenshots would date with every OS release and never match the
theme.

Automation: the guide would open over every fresh headless profile, so
`tools/browser-drive.mjs` starts with it dismissed unless the scenario
exports `installGuide = true`, and the Playwright suite loads
`test/e2e/storage-state.json` for the same reason. Browser check:
`tools/scenarios/install-guide.mjs` (desktop; `--mobile --platform=android`
and `--platform=ios` override the user agent to walk the phone routes).

## Verifying a deploy

```sh
NODE_ENV=production pnpm build
python3 -m http.server -d public 8000 &
node tools/pwa-check.mjs http://localhost:8000/
```

`pwa-check.mjs` launches headless Chromium, loads the page, and prints the
manifest parse errors, `Page.getInstallabilityErrors` (the same list DevTools
→ Application → Manifest shows), the service-worker state and any console
errors; exit code 1 if anything is wrong. Point it at the real host once
deployed (`--chrome=/path/to/chrome` if the binary is not `chromium`).

Manual: DevTools → Application → Manifest ("Installability" section) and →
Service workers. `chrome://web-app-internals` lists installed apps with their
resolved manifest, protocol handlers and launch handler.

## Not done / ideas

- `screenshots` (with `form_factor`) would give Chrome's richer install
  dialog; they are deploy-specific artwork, so a network adds them to its own
  `manifest.webmanifest` copy.
- No explicit manifest `id`: Chrome derives it from `start_url`, which is
  right per deploy path. Set one only if `start_url` must change later.
- `display_override: ["window-controls-overlay"]` (custom title bar on
  desktop) needs layout work in `App.vue`.
- Web Push (plan item D.11) needs a relay; see `client/js/webpush.ts`.
- Badging API (`navigator.setAppBadge`) for unread/mention counts on the
  taskbar icon.
