# Share an App Under Development

How an app author lets testers run a Cytoscape Web app (a Module Federation
remote) when the testers cannot run `npm run dev`.

## Answer

A deployed Cytoscape Web loads app code only from an allow-listed origin. Today
that list is the App Store's servers, so `web.cytoscape.org` cannot load a
build you host on GitHub Pages, Netlify or Vercel. The recommended path:

1. Host your app's build on any https static host with CORS.
2. Host one Cytoscape Web build of your own whose `apps.json` lists your app.
3. Send testers that Cytoscape Web URL. The app is on when the page opens.

Testers need no install, no npm, and no manifest URL. Each step is below.

## How a Deployment Decides Which Apps It Loads

Four paths add an app. Three of them pass the same origin gate.

| Path                                       | Who uses it                 | Origin gate                                                                                           |
| ------------------------------------------ | --------------------------- | ----------------------------------------------------------------------------------------------------- |
| The deployment's `apps.json` (core apps)   | The operator, at build time | None. The operator's own list is trusted (`src/features/AppManager/install/installGate.ts:211-218`)   |
| **Apps → Manage Apps… → Install from URL** | A user, at runtime          | `isAllowedOrigin` (`src/features/AppManager/AppSettingsDialog.tsx:190-199`)                           |
| `?installApp=<manifest URL>` link          | A user, at runtime          | `isAllowedOrigin` (`src/boot/steps/runInstallIntents.ts:99-108`)                                      |
| **Advanced → Custom manifest URL**         | A developer, at runtime     | `isCatalogEntryAllowed` with `fromDefaultManifest` false, so the same gate (`installGate.ts:211-218`) |

`isAllowedOrigin` passes a URL when (`installGate.ts:158-179`):

- its origin is in `appInstallAllowedOrigins`, or
- it is a localhost URL and the page itself is on localhost, or
- it is a localhost URL and the page's origin equals `allowsLocalhostAppsOn`.

The repository's config names (`src/assets/config.json:34-38`):

- `appInstallAllowedOrigins`: `https://apps.cytoscape.org`,
  `https://apps-stage.cytoscape.org`
- `allowsLocalhostAppsOn`: `https://dev1.ndexbio.org`

The Manual states the same rule for users
(`src/features/Manual/content/extending.mdx:70-72`). Unverified: that the live
`web.cytoscape.org` build carries the same allow-list. The README says
production builds start from this file and edit a list of fields that does not
include it (`README.md:207-233`).

The runtime paths therefore cannot load a remote from an arbitrary https
origin on a deployed instance. A feature ticket tracks a runtime path for it.

## Recommended: Your Own Cytoscape Web Build With Your App in `apps.json`

Entries in the deployment's default `apps.json` skip the origin check
(`installGate.ts:217`). They are core apps, on at startup unless the user turns
them off (`src/features/AppManager/AppManager_docs/AppManager.md:79-82`). The
catalog is fetched from `<base>apps.json` (`src/utils/baseUrl.ts:24-25`).

### 1. Build and host the app

1. Build the app: `npm run build` in the app's repository (`vite build`). The
   output folder holds `remoteEntry.js` and its chunks. The repository's test
   remote shows the build config (`test/fixtures/remote-app/vite.config.ts:39-88`).
2. Upload the whole output folder to an https static host. Cheap options:
   GitHub Pages, a Netlify or Vercel deploy, or a shared static server.
3. Note the absolute URL of `remoteEntry.js`, for example
   `https://<you>.github.io/<repo>/remoteEntry.js`.

Unverified: a host that serves the app under a subpath (a GitHub Pages project
site) needs Vite's `base` set to that subpath so chunk URLs resolve.

### 2. Serve with CORS

The host loads `remoteEntry.js` with an ES module `import()`
(`src/features/AppManager/loader/remoteModuleLoader.ts:59-64`). A cross-origin
module import needs an `Access-Control-Allow-Origin` header on
`remoteEntry.js` and on every chunk. The test remote's server sends
`Access-Control-Allow-Origin: *` for exactly this reason
(`test/fixtures/remote-app/serve.mjs:3-6`, `serve.mjs:73-74`).

| Host         | CORS                                                                   |
| ------------ | ---------------------------------------------------------------------- |
| GitHub Pages | Sends `Access-Control-Allow-Origin: *` (unverified, GitHub's behavior) |
| Netlify      | Add the header in `_headers` or `netlify.toml`                         |
| Vercel       | Add the header in `vercel.json` `headers`                              |
| Own server   | Add the header for `.js` and `.json`                                   |

### 3. Control caching

- Serve `remoteEntry.js` with `Cache-Control: no-cache`. It keeps one URL
  across deploys, so a cached copy loads old code.
- Hashed chunk files can be cached long-term.
- After a redeploy, testers reload the page. A failed load is not retried in
  the tab: the federation runtime memoizes the failed entry
  (`AppManager.md:231-233`).

### 4. Build Cytoscape Web with your app listed

1. Clone `cytoscape-web` and run `npm install`.
2. Replace `src/assets/apps.json` (`[]` in the repository) with an
   `AppCatalogEntry[]` naming your app:

   ```json
   [
     {
       "id": "myApp",
       "name": "My App",
       "url": "https://<you>.github.io/<repo>/remoteEntry.js",
       "author": "Your Lab",
       "version": "0.1.0"
     }
   ]
   ```

   `id` is the federation `name` in the app's Vite config. It must equal the
   `id` the app's `AppConfig` exports, or the load fails with `id-mismatch`
   (`src/features/AppManager/loader/loadRemoteApp.ts:45-62`). Fields:
   `src/models/AppModel/AppCatalogEntry.ts:7-41`.

3. Set `urlBaseName` in `src/assets/config.json` to the path you deploy under
   (`README.md:226`).
4. Run `npm run build` and upload `dist/` to a static host.
5. Send testers the deployment URL.

This build is a one-time cost. Redeploying the app does not require rebuilding
Cytoscape Web, because `apps.json` points at a fixed `remoteEntry.js` URL.

Unverified: NDEx sign-in on the new origin. Keycloak accepts registered
redirect origins only (`AGENTS.md` §5, port 5500), so testers may be unable to
sign in. Networks opened from files and public NDEx URLs need no sign-in.

## Alternatives

| Audience                                 | Path                                                                                                                                                                                                               | What it needs                                                                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Testers who must use the public instance | Publish a pre-release through the App Store to `apps-stage.cytoscape.org`, then send `https://web.cytoscape.org/?installApp=<manifest URL>`. The link opens an install confirmation dialog (`extending.mdx:78-92`) | App Store review before publishing (`docs/design/module-federation/specifications/app-store-design.md:39-53`). Unverified: whether staging accepts pre-review builds |
| Testers who can run a static server      | Serve the app's build on `localhost` with CORS, open `https://dev1.ndexbio.org/cytoscape/`, and install from the localhost manifest URL (`installGate.ts:99-139`)                                                  | A local static server (Node or Python). Unverified: that the live dev1 build carries `allowsLocalhostAppsOn`                                                         |
| A team that runs its own deployment      | Add the app's host to `appInstallAllowedOrigins` in that deployment's `config.json`. Testers then install from any URL on that host, for example per-branch preview URLs                                           | Operator access. Every app on that origin can then run as code in the host's origin                                                                                  |

## Versions When the App URL Changes

When the catalog and an install carry the same app, the newer loadable
version wins. An install keeps a newer or equal installed version
(`AppManager.md:90-97`). So:

- A manifest that moves an installed app to a new `remoteEntry.js` URL, such
  as a per-branch preview, must raise `version`. Otherwise testers keep
  loading the old URL.
- On the `apps.json` path, the URL stays fixed and redeploys need no version
  change. A tester who earlier installed the same `id` at a higher `version`
  keeps that install; they uninstall it from **Manage Apps…**.
