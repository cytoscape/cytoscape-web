#!/usr/bin/env node
// Compare how the two embed approaches (#871) load and draw the same NDEx
// networks: the standalone viewer (embed.html, branch
// feature/871-embed-lightweight-page) and embed mode, the /embed route of the
// full app (branch feature/871-embed-full-app-mode).
//
// Serves a built dist folder on a local port the way production would, with
// gzip, and drives it with Playwright. NDEx responses are recorded on the
// first (unmeasured) run of each scenario into --cache and replayed after, so
// both targets get the same bytes with no NDEx latency. Each measured run uses
// a fresh browser context: a first visit, with a cold HTTP cache.
//
// Metrics, all in ms from navigation (or from the end of a scenario's setup):
//   boot     the first NDEx request starts: the cost of loading and starting
//            the page before it can ask for the network
//   visible  the network's canvas (or the Cell View) is in the page
//   done     every element is drawn and no layout is running, held for 1 s
//   blocked  main-thread time in tasks over 50 ms (Long Tasks API)
//   p95/max  frame intervals while the scenario runs
//   kB       bytes the page downloaded from its own server, gzipped
//   heapMB   JS heap of the page after a forced GC, at done. Excludes Web
//            Workers, so it understates the standalone viewer's worker
//
// Usage:
//   node scripts/bench-embed.mjs --target standalone|app --dist <folder>
//     [--runs 3] [--headless] [--only das,root] [--json out.json]
//     [--throttle] [--frames 3] [--cache <folder>]
//
//   --target standalone  dist holds embed.html (vite.embed.config.ts build)
//   --target app         dist holds the full app's index.html
//   --throttle           4x CPU slowdown and DevTools "Fast 4G" for the
//                        page's own files. Replayed NDEx responses bypass the
//                        network throttle; Web Workers bypass the CPU one.
//   --frames N           load each scenario in N iframes on one host page, as
//                        a UniProt entry with N embeds would. Times are from
//                        the host page's navigation; done waits for every frame
//
// Build each target with its size limit lifted so the large scenarios draw:
//   standalone: VITE_EMBED_MAX_ELEMENTS=200000 npx vite build \
//                 --config vite.embed.config.ts --outDir <dist>
//   app:        set "maxEdgeCountThreshold" in src/assets/config.json to
//               200000, then npx vite build --outDir <dist>
// Leave maxNetworkElementsThreshold alone: both targets read it to decide
// whether to run a default layout.
//
// Headed by default: headless Chromium renders WebGL in software, which
// misstates the WebGL path.

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'

import { chromium } from 'playwright'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i === -1 ? fallback : args[i + 1]
}
const target = option('--target')
const distArg = option('--dist')
const dist = distArg ? path.resolve(distArg) : null
const runs = Number(option('--runs', '3'))
const headless = args.includes('--headless')
const throttle = args.includes('--throttle')
const frames = Number(option('--frames', '0'))
const only = option('--only')?.split(',')
const jsonOut = option('--json')
const cacheDir = path.resolve(
  option('--cache', 'test-results/bench-embed-ndex'),
)
const PORT = 5503
const HOST = '127.0.0.1'
const ORIGIN = `http://${HOST}:${PORT}`
const SCENARIO_TIMEOUT = 300000
const HOLD_MS = 1000

const PAGES = {
  standalone: 'embed.html',
  app: 'index.html',
}
if (!(target in PAGES)) {
  console.error('--target must be standalone or app')
  process.exit(1)
}
if (!dist || !fs.existsSync(path.join(dist, PAGES[target]))) {
  console.error(`--dist must name a folder with a built ${PAGES[target]}`)
  process.exit(1)
}

/** Where each target puts the parts the scenarios wait for. */
const SELECTORS = {
  standalone: {
    network: '[data-testid="embed-canvas"]',
    subsystem: '[data-testid="embed-subsystem-canvas"]',
    cellView: '[data-testid="embed-cell-view"] circle',
  },
  app: {
    network: '[data-testid="embed-center-pane"] [data-testid="cyjs-renderer"]',
    subsystem: '[data-testid="subnetwork-panel"] [data-testid="cyjs-renderer"]',
    cellView: '[data-testid="circle-packing-svg"] circle',
  },
}[target]

const HIERARCHY = '1366ba85-9acc-11ef-9702-005056ae6f73' // MuSIC v1, dev1
const SCENARIOS = [
  {
    name: 'wp1742',
    about: 'WP1742 TP53 network: 57 nodes, 34 edges, annotations',
    url: '/embed/8ae4896f-5c68-11ec-b3be-0ac135e8bacf',
    wait: 'network',
  },
  {
    name: 'das',
    about: 'DAS network: 336 nodes, 11,913 edges, 1.3 MB CX2',
    url: '/embed/88521140-6a12-11ef-b816-005056ae6f73',
    wait: 'network',
  },
  {
    name: 'sars2',
    about: 'BioGRID SARS-CoV-2: 5,781 nodes, 19,488 edges, 13.5 MB CX2',
    url: '/embed/6398ce70-cee6-11ea-aaef-0ac135e8bacf',
    wait: 'network',
  },
  {
    name: 'celegans',
    about: 'BioGRID C. elegans: 8,790 nodes, 39,516 edges, 15 MB CX2',
    url: '/embed/eead7d32-23da-11e8-b939-0ac135e8bacf',
    wait: 'network',
  },
  {
    name: 'mouse',
    about: 'BioGRID M. musculus: 17,260 nodes, 86,296 edges, 29.5 MB CX2',
    url: '/embed/52d57bf9-23dc-11e8-b939-0ac135e8bacf',
    wait: 'network',
  },
  {
    name: 'hierarchy',
    about: 'MuSIC v1 hierarchy: Cell View built',
    url: `/embed/${HIERARCHY}`,
    wait: 'cellView',
  },
  {
    name: 'trmu',
    about: 'MuSIC v1 opened on the subsystem with TRMU (UniProt O75648)',
    url: `/embed/${HIERARCHY}?selectednodes=134&selectedSubnetworkNodes=482`,
    wait: 'subsystem',
  },
  {
    name: 'root',
    about: 'MuSIC v1 opened on the root "Cell": 661 nodes, 21,921 edges',
    url: `/embed/${HIERARCHY}?selectednodes=ROOT_ID`,
    wait: 'subsystem',
  },
]

// ---------------------------------------------------------------- server

const TYPES = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}
const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.html', '.json', '.svg'])
const gzipped = new Map()

/** The host page for --frames: N embeds stacked as on a UniProt entry. */
const hostPage = (src, n) => `<!doctype html><html><head><meta charset="utf-8">
<style>body{margin:0;font:14px system-ui}iframe{display:block;width:1100px;
height:520px;margin:12px;border:1px solid #ccc}</style></head><body>
${Array.from({ length: n }, () => `<iframe src="${src}"></iframe>`).join('\n')}
</body></html>`

const serve = () =>
  http
    .createServer((req, res) => {
      const url = new URL(req.url, ORIGIN)
      if (url.pathname === '/__host') {
        const body = hostPage(
          url.searchParams.get('src'),
          Number(url.searchParams.get('n')),
        )
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(body)
        return
      }
      let decodedPath
      try {
        decodedPath = decodeURIComponent(url.pathname)
      } catch {
        res.writeHead(400).end()
        return
      }
      let file = path.resolve(dist, `.${decodedPath}`)
      const rel = path.relative(dist, file)
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        res.writeHead(404).end()
        return
      }
      // The production rewrite: embed.html for the standalone viewer's
      // /embed/<uuid>, the SPA fallback for every other app route
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        if (target === 'app' || /^\/embed(\/[^/]*)?\/?$/.test(url.pathname)) {
          file = path.join(dist, PAGES[target])
        } else {
          res.writeHead(404).end()
          return
        }
      }
      const ext = path.extname(file)
      const headers = {
        'Content-Type': TYPES[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      }
      if (
        COMPRESSIBLE.has(ext) &&
        /gzip/.test(req.headers['accept-encoding'] ?? '')
      ) {
        if (!gzipped.has(file)) {
          gzipped.set(file, zlib.gzipSync(fs.readFileSync(file)))
        }
        res
          .writeHead(200, { ...headers, 'Content-Encoding': 'gzip' })
          .end(gzipped.get(file))
        return
      }
      res.writeHead(200, headers)
      fs.createReadStream(file).pipe(res)
    })
    .listen(PORT, HOST)

// ---------------------------------------------------- NDEx record/replay

fs.mkdirSync(cacheDir, { recursive: true })
const ndexMisses = []

/** Answer NDEx from the cache; fetch and record on a miss. */
const replayNdex = async (route) => {
  const request = route.request()
  const key = crypto
    .createHash('sha1')
    .update(`${request.method()} ${request.url()} ${request.postData() ?? ''}`)
    .digest('hex')
  const file = path.join(cacheDir, key)
  if (!fs.existsSync(file)) {
    ndexMisses.push(request.url())
    const response = await route.fetch()
    fs.writeFileSync(
      `${file}.json`,
      JSON.stringify({
        url: request.url(),
        status: response.status(),
        contentType: response.headers()['content-type'],
      }),
    )
    fs.writeFileSync(file, await response.body())
  }
  const meta = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'))
  await route.fulfill({
    status: meta.status,
    contentType: meta.contentType,
    headers: { 'Access-Control-Allow-Origin': '*' },
    body: fs.readFileSync(file),
  })
}

// ------------------------------------------------------------- measuring

/**
 * Collect the epoch-ms `visible` and `done` timestamps recorded by the
 * readiness observer installed via `addInitScript` before navigation.
 */
const watchFrame = async (frame, expectedUrl) => {
  await frame.waitForURL(expectedUrl, {
    waitUntil: 'commit',
    timeout: SCENARIO_TIMEOUT,
  })
  return frame.evaluate(() => window.__readyPromise)
}

/** The embed frames of a page: the page itself, or its iframes. */
const embedFrames = async (page) => {
  if (frames === 0) return [page.mainFrame()]
  await page.waitForFunction(
    (n) => document.querySelectorAll('iframe').length === n,
    frames,
  )
  return page.mainFrame().childFrames()
}

const firstNdexRequest = (frame) =>
  frame.evaluate(() => {
    const starts = performance
      .getEntriesByType('resource')
      .filter((e) => /ndexbio/.test(e.name))
      .map((e) => e.startTime)
    return starts.length === 0
      ? null
      : performance.timeOrigin + Math.min(...starts)
  })

const median = (values) => {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b)
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)]
}

const runOnce = async (browser, scenario) => {
  const context = await browser.newContext({
    viewport:
      frames === 0
        ? { width: 1200, height: 800 }
        : { width: 1200, height: 560 * frames + 40 },
  })
  try {
    await context.route(/ndexbio\.org/, replayNdex)
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    if (throttle) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 60,
        downloadThroughput: (9 * 1024 * 1024) / 8,
        uploadThroughput: (1.5 * 1024 * 1024) / 8,
      })
    }
    const urls = new Map()
    let ownBytes = 0
    cdp.on('Network.requestWillBeSent', (e) =>
      urls.set(e.requestId, e.request.url),
    )
    cdp.on('Network.loadingFinished', (e) => {
      if (urls.get(e.requestId)?.startsWith(ORIGIN))
        ownBytes += e.encodedDataLength
    })
    await page.addInitScript(
      ([selector, kind, holdMs, timeout, isFramed]) => {
        if (window === window.top) {
          window.__longTasks = []
          new PerformanceObserver((list) =>
            list
              .getEntries()
              .forEach((e) =>
                window.__longTasks.push([e.startTime, e.duration]),
              ),
          ).observe({ type: 'longtask', buffered: true })
          window.__frames = []
          let last = performance.now()
          const tickFrame = (t) => {
            window.__frames.push(t - last)
            last = t
            requestAnimationFrame(tickFrame)
          }
          requestAnimationFrame(tickFrame)
          if (isFramed) return
        }
        if (isFramed && window.location.href === 'about:blank') return
        // Start readiness observation before `load` so early canvases are not
        // clamped to the `load` timestamp.
        window.__readyPromise = new Promise((resolve, reject) => {
          const epoch = () => performance.timeOrigin + performance.now()
          const started = epoch()
          let visible = null
          let doneAt = null
          let lastCount = -1
          const tick = () => {
            const t = epoch()
            if (t - started > timeout) {
              reject(new Error(`timed out waiting for ${selector}`))
              return
            }
            if (kind === 'cellView') {
              if (document.querySelector(selector) !== null) {
                resolve({ visible: t, done: t })
                return
              }
              requestAnimationFrame(tick)
              return
            }
            const container = document.querySelector(selector)
            if (visible === null && container?.querySelector('canvas')) {
              visible = t
            }
            const count = container?._cyreg?.cy?.elements().length ?? 0
            const busy =
              document.querySelector('[role="progressbar"]') !== null ||
              (document.body !== null &&
                /Applying layout/.test(document.body.innerText))
            if (count !== lastCount) {
              lastCount = count
              doneAt = null
            }
            if (count > 0 && !busy) {
              doneAt ??= t
            } else {
              doneAt = null
            }
            if (visible !== null && doneAt !== null && t - doneAt >= holdMs) {
              resolve({ visible, done: doneAt })
              return
            }
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        })
      },
      [
        SELECTORS[scenario.wait],
        scenario.wait,
        HOLD_MS,
        SCENARIO_TIMEOUT,
        frames > 0,
      ],
    )

    const url =
      frames === 0
        ? scenario.url
        : `/__host?n=${frames}&src=${encodeURIComponent(scenario.url)}`
    await page.goto(`${ORIGIN}${url}`, {
      waitUntil: 'domcontentloaded',
      timeout: SCENARIO_TIMEOUT,
    })
    const origin = await page.evaluate(() => performance.timeOrigin)
    const embeds = await embedFrames(page)
    const embedUrl = `${ORIGIN}${scenario.url}`
    const marks = await Promise.all(embeds.map((f) => watchFrame(f, embedUrl)))
    const visible = Math.max(...marks.map((m) => m.visible)) - origin
    const done = Math.max(...marks.map((m) => m.done)) - origin
    const bootStarts = (await Promise.all(embeds.map(firstNdexRequest))).filter(
      (t) => t !== null,
    )
    const boot =
      bootStarts.length === 0 ? null : Math.max(...bootStarts) - origin

    const stats = await page.evaluate((to) => {
      const sorted = [...window.__frames].sort((a, b) => a - b)
      const blocked = window.__longTasks
        .filter(([s]) => s <= to)
        .reduce((sum, [, d]) => sum + d, 0)
      return {
        blocked,
        p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        max: sorted[sorted.length - 1] ?? 0,
      }
    }, done)
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    return {
      boot,
      visible,
      done,
      ...stats,
      kB: ownBytes / 1024,
      heapMB: usedSize / (1024 * 1024),
    }
  } finally {
    await context.close()
  }
}

/** MuSIC's root subsystem: the node no other node points to as child. */
const findRootId = () => {
  for (const name of fs.readdirSync(cacheDir)) {
    if (!name.endsWith('.json')) continue
    const meta = JSON.parse(fs.readFileSync(path.join(cacheDir, name), 'utf8'))
    if (!meta.url.includes(`networks/${HIERARCHY}`)) continue
    const body = fs.readFileSync(path.join(cacheDir, name.slice(0, -5)), 'utf8')
    if (!body.trimStart().startsWith('[')) continue
    const cx2 = JSON.parse(body)
    const nodes = cx2.find((a) => a.nodes)?.nodes ?? []
    const edges = cx2.find((a) => a.edges)?.edges ?? []
    const targets = new Set(edges.map((e) => e.t))
    const roots = nodes.filter((n) => !targets.has(n.id))
    if (roots.length === 1) return String(roots[0].id)
  }
  return undefined
}

const server = serve()
const browser = await chromium.launch({ headless })
const results = {}
const label = `${target}${throttle ? ', throttled' : ''}${frames ? `, ${frames} frames` : ''}`
console.log(`# ${label}: median of ${runs}, after one recording run`)
try {
  for (const scenario of SCENARIOS) {
    if (only && !only.includes(scenario.name)) continue
    if (scenario.url.includes('ROOT_ID')) {
      const rootId = findRootId()
      if (rootId === undefined) {
        console.log(
          `${scenario.name.padEnd(10)} skipped: run "hierarchy" first`,
        )
        continue
      }
      scenario.url = scenario.url.replace('ROOT_ID', rootId)
    }
    const samples = []
    try {
      await runOnce(browser, scenario)
      for (let i = 0; i < runs; i++) {
        samples.push(await runOnce(browser, scenario))
      }
    } catch (error) {
      console.log(`${scenario.name.padEnd(10)} failed: ${error.message}`)
      results[scenario.name] = { error: error.message }
      continue
    }
    const keys = Object.keys(samples[0])
    results[scenario.name] = Object.fromEntries(
      keys.map((k) => {
        const m = median(samples.map((s) => s[k]))
        return [k, m === null ? null : Math.round(m)]
      }),
    )
    console.log(
      scenario.name.padEnd(10),
      keys.map((k) => `${k} ${results[scenario.name][k]}`).join('  '),
      `  (${scenario.about})`,
    )
  }
} finally {
  await browser.close()
  server.close()
}
if (ndexMisses.length > 0) {
  console.log(`recorded ${ndexMisses.length} NDEx responses into ${cacheDir}`)
}
if (jsonOut) {
  fs.writeFileSync(
    jsonOut,
    JSON.stringify({ target, throttle, frames, runs, results }, null, 2),
  )
}
