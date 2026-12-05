#!/usr/bin/env node
// Measure how the full app loads and draws a fixed set of NDEx networks.
//
// Serves a production build (dist folder) on a local port, with every
// unknown path rewritten to index.html as the production server does, and
// drives it with Playwright. Each scenario runs --runs times in a fresh
// browser context (empty IndexedDB, so every network comes from NDEx); the
// report gives the median of each metric.
//
// Metrics, all in ms from the start of the scenario:
//   visible  every node is in the Cytoscape.js instance (or the Cell View
//            has its circles)
//   done     every edge is in the instance, and a frame has been drawn
//   settled  the end of the last long task before 3 s without one (gives
//            up after 60 s)
//   blocked  main-thread time in tasks over 50 ms, up to `settled`
//   p95/max  frame intervals up to `settled` (for `zoom`: while zooming)
//   longest  the longest task up to `settled`
//   fetch    first NDEx request start to last NDEx response end
//
// `sars2` and `mouse` then time five edits through window.CyWebApi, the first
// four on the first node, each from the call to the first draw after it or
// the end of the last long task, whichever is later:
//   style    a discrete mapping of node fill colour on `name`
//   cell     that node's `name` cell
//   move     that node, 100 px right and down
//   delete   that node and its edges
//   add      a new node at (0, 0), not selected
//
// `drag` drags the divider between the side panel and the main pane in 20
// mouse steps once `mouse` has loaded: stepMax and stepMedian are the longest
// task per step, total the whole drag, widened the main pane's growth in px.
// `pan` drags the network itself 60 steps from a point no node covers
// (panned: how far the view moved, in px); `hover` moves the pointer over 60
// of its nodes, one move per step. Both report stepMax, stepMedian, total.
//
// `--webgl-min n` overrides config.json's webglMinElements: 0 keeps every
// network on the canvas renderer, to compare it against WebGL.
// `--stream-edges n` overrides the edges a framed load draws as it adds them
// (framedLoad.ts STREAMED_EDGES); 0 holds every edge until the end.
// `edges` is when a framed load first drew edges (EDGES_SHOWN_MARK).
// `--edge-releases s` overrides when a framed load shows its held edges
// (framedLoad.ts EDGE_RELEASES): `0.25,0.5` (shares, or edge counts above 1),
// `none` (only at the end) or `every:500` (every 500 ms).
// From the framed load's EDGE_RELEASE_MARKs, the last one included:
//   releases  how many releases ran
//   relMax    the longest frame interval after any release, up to the next
//             one (the last: up to `settled`)
//   jump      the largest share of the edges, in %, that appeared at once
//   gap       the longest time between two visible steps, from `edges`
//   dropped   frames missed at 60 Hz up to `done`: each interval of d ms
//             counts round(d / 16.7) - 1
// stderr lists each run's releases as edges@ms/longest-frame.
// `--gpu` launches full Chromium with ANGLE on Metal, so a headless run
// draws WebGL on the GPU; the script prints the WebGL backend it got.
// `--renderer r` sets the debug menu's renderer choice (auto, webgl, canvas,
// zoom). `das-zoom`, `root-zoom` and `mouse-zoom` pan and hover at the
// loaded zoom (overPan, overHover: step medians), zoom in to under 2,500
// visible elements (shown), pan and hover again (inPan, inHover), then fit.
// With `--renderer zoom`, `in` and `out` time the switch to the canvas and
// back, from the app's switch mark to the new instance's first frame, with
// the frames dropped (inDropped, outDropped) and the longest task meanwhile.
//
// Usage:
//   npx vite build --outDir /tmp/full-bench
//   node scripts/bench-full-app.mjs --dist /tmp/full-bench [--runs 3]
//     [--headless] [--only das,root] [--json out.json]
//     [--profile [--profile-dir dir]] [--shots dir]
//   node scripts/bench-full-app.mjs --help
//
// `--help` lists the scenarios and options. An unknown `--only` name, or a
// `--runs` that is not a positive integer, exits 1 before the browser starts.
//
// `--shots dir` saves the main pane as <scenario>.png once each run ends
// (the last run's image is kept), to compare framing between builds.
//
// Headed by default: headless Chromium renders WebGL in software. The
// networks are public on dev1.ndexbio.org, so NDEx latency is in `visible`;
// `fetch` shows how much. `mouse` is served from a fixture instead: the
// script downloads it from www.ndexbio.org once into test/fixtures/large/
// (git-ignored) and answers the app's NDEx requests for it. Port 5504, so a
// dev server on 5500 can keep running.
//
// `--profile` adds one run per scenario, after the timed runs, under a V8
// CPU profile (from the scenario's start to its last edit). It writes
// <scenario>.cpuprofile (open it in the DevTools Performance panel) and
// prints the functions with the most self time. Build with
// `--minify false` for readable function names.

import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

import { chromium } from 'playwright'

import { benchHelp, checkBenchArgs } from './bench-full-app/benchCli.mjs'
import {
  cx2Facts,
  ndexSummary,
  topSelfTime,
} from './bench-full-app/benchHelpers.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i === -1 ? fallback : args[i + 1]
}
const dist = option('--dist')
const headless = args.includes('--headless')
const jsonOut = option('--json')
const shotsDir = option('--shots')
const profile = args.includes('--profile')
const webglMin = option('--webgl-min')
const streamEdges = option('--stream-edges')
const edgeReleasesArg = option('--edge-releases')
const edgeReleases =
  edgeReleasesArg === undefined
    ? undefined
    : edgeReleasesArg === 'none'
      ? []
      : edgeReleasesArg.startsWith('every:')
        ? { everyMs: Number(edgeReleasesArg.slice('every:'.length)) }
        : edgeReleasesArg.split(',').map(Number)
const gpu = args.includes('--gpu')
const renderer = option('--renderer')
const profileDir = option(
  '--profile-dir',
  path.join(os.tmpdir(), 'full-bench-profiles'),
)
const PORT = 5504
const ORIGIN = `http://localhost:${PORT}`
const QUIET_MS = 3000
const MAX_SETTLE_MS = 60000
const PROFILE_TOP = 15

const HIERARCHY = '1366ba85-9acc-11ef-9702-005056ae6f73' // MuSIC v1, dev1
const MAIN = '[data-testid="workspace-editor-center-pane"]'
const SIDE = '[data-testid="workspace-editor-right-pane"]'

// BioGRID mouse as www.ndexbio.org served it on 2026-12-03. The same id on
// dev1 is another version (17,260 nodes, 86,296 edges).
const MOUSE = '52d57bf9-23dc-11e8-b939-0ac135e8bacf'
const MOUSE_NODES = 18630
const MOUSE_EDGES = 98465
const MOUSE_SOURCE = `https://www.ndexbio.org/v3/networks/${MOUSE}`
const MOUSE_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'test/fixtures/large',
  `${MOUSE}.biogrid-mouse.valid.cx2.gz`,
)
// Above the network: config.json's limits would skip its layout
const DRAG_STEPS = 20
const DRAG_STEP_PX = 8
const PAN_STEPS = 60
const PAN_STEP_PX = 8
const HOVER_STEPS = 60

const MOUSE_LIMITS = {
  maxNetworkElementsThreshold: 200000,
  maxEdgeCountThreshold: 200000,
}

const SCENARIOS = [
  {
    name: 'wp1742',
    about: 'WP1742 TP53 network: 57 nodes, 34 edges, annotations',
    url: `/bench/networks/8ae4896f-5c68-11ec-b3be-0ac135e8bacf`,
    run: (page) => waitForNetwork(page, MAIN, 57, 34),
  },
  {
    name: 'das',
    about: 'DAS network: 336 nodes, 11,913 edges, 1.3 MB CX2',
    url: `/bench/networks/88521140-6a12-11ef-b816-005056ae6f73`,
    run: (page) => waitForNetwork(page, MAIN, 336, 11913),
  },
  {
    name: 'sars2',
    about: 'BioGRID SARS-CoV-2: 5,781 nodes, 19,488 edges, 13.5 MB CX2',
    url: `/bench/networks/6398ce70-cee6-11ea-aaef-0ac135e8bacf`,
    run: (page) => waitForNetwork(page, MAIN, 5781, 19488),
    edits: '6398ce70-cee6-11ea-aaef-0ac135e8bacf',
  },
  {
    name: 'mouse',
    about: 'BioGRID mouse, fixture: 18,630 nodes, 98,465 edges, 35 MB CX2',
    url: `/bench/networks/${MOUSE}`,
    fixture: true,
    limits: MOUSE_LIMITS,
    timeoutMs: 900000,
    run: (page) => waitForNetwork(page, MAIN, MOUSE_NODES, MOUSE_EDGES, 600000),
    edits: MOUSE,
  },
  {
    name: 'drag',
    about: `mouse fixture: the side panel's divider dragged ${DRAG_STEPS} steps after load`,
    url: `/bench/networks/${MOUSE}`,
    fixture: true,
    limits: MOUSE_LIMITS,
    timeoutMs: 900000,
    setup: async (page) => {
      await waitForNetwork(page, MAIN, MOUSE_NODES, MOUSE_EDGES, 600000)
      await waitForQuiet(page)
    },
    run: (page) => dragDivider(page),
  },
  {
    name: 'pan',
    about: `mouse fixture: the network dragged ${PAN_STEPS} steps after load`,
    url: `/bench/networks/${MOUSE}`,
    fixture: true,
    limits: MOUSE_LIMITS,
    timeoutMs: 900000,
    debugTools: true,
    setup: async (page) => {
      await waitForNetwork(page, MAIN, MOUSE_NODES, MOUSE_EDGES, 600000)
      await waitForQuiet(page)
    },
    run: (page) => panDrag(page),
  },
  {
    name: 'hover',
    about: `mouse fixture: the pointer moved over ${HOVER_STEPS} nodes after load`,
    url: `/bench/networks/${MOUSE}`,
    fixture: true,
    limits: MOUSE_LIMITS,
    timeoutMs: 900000,
    debugTools: true,
    setup: async (page) => {
      await waitForNetwork(page, MAIN, MOUSE_NODES, MOUSE_EDGES, 600000)
      await waitForQuiet(page)
    },
    run: (page) => hoverNodes(page),
  },
  {
    name: 'zoom',
    about: 'DAS network: 20 wheel steps in, 20 out, after it settles',
    url: `/bench/networks/88521140-6a12-11ef-b816-005056ae6f73`,
    setup: async (page) => {
      await waitForNetwork(page, MAIN, 336, 11913)
      await waitForQuiet(page)
    },
    run: async (page) => {
      const box = await page.locator(MAIN).boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      for (const dy of [...Array(20).fill(-120), ...Array(20).fill(120)]) {
        await page.mouse.wheel(0, dy)
        await page.waitForTimeout(50)
      }
      const t = await now(page)
      return { visible: t, done: t, settled: t }
    },
  },
  {
    name: 'das-zoom',
    about: 'DAS network: pan, hover, zoom in, pan, hover, fit (zoomSwitch)',
    url: `/bench/networks/88521140-6a12-11ef-b816-005056ae6f73`,
    timeoutMs: 600000,
    setup: async (page) => {
      await waitForNetwork(page, MAIN, 336, 11913)
      await waitForQuiet(page)
    },
    run: (page) => zoomSwitch(page, MAIN, 336, 11913),
  },
  {
    name: 'root-zoom',
    about: 'MuSIC v1 root: pan, hover, zoom in, pan, hover, fit (zoomSwitch)',
    url: `/bench/networks/${HIERARCHY}`,
    timeoutMs: 600000,
    setup: async (page) => {
      await openCellView(page)
      await waitForQuiet(page)
      const point = await page.evaluate(() => {
        const r = document
          .querySelector('[data-testid="circle-packing-svg"] circle')
          .getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height * 0.02 }
      })
      await page.mouse.click(point.x, point.y)
      await waitForNetwork(page, SIDE, 661, 21921)
    },
    run: (page) => zoomSwitch(page, SIDE, 661, 21921),
  },
  {
    name: 'mouse-zoom',
    about: 'mouse fixture: pan, hover, zoom in, pan, hover, fit (zoomSwitch)',
    url: `/bench/networks/${MOUSE}`,
    fixture: true,
    limits: MOUSE_LIMITS,
    timeoutMs: 1500000,
    setup: async (page) => {
      await waitForNetwork(page, MAIN, MOUSE_NODES, MOUSE_EDGES, 600000)
      await waitForQuiet(page)
    },
    run: (page) => zoomSwitch(page, MAIN, MOUSE_NODES, MOUSE_EDGES),
  },
  {
    name: 'hierarchy',
    about: 'MuSIC v1 hierarchy: Cell View drawn',
    url: `/bench/networks/${HIERARCHY}`,
    run: async (page) => {
      await openCellView(page)
      const visible = await now(page)
      return { visible, done: visible, settled: await waitForQuiet(page) }
    },
  },
  {
    name: 'root',
    about: 'MuSIC v1 root clicked: 661 nodes, 21,921 edges',
    url: `/bench/networks/${HIERARCHY}`,
    shot: 'page',
    setup: async (page) => {
      await openCellView(page)
      await waitForQuiet(page)
    },
    run: async (page) => {
      // The root circle sits behind its children; click near its top edge
      const point = await page.evaluate(() => {
        const r = document
          .querySelector('[data-testid="circle-packing-svg"] circle')
          .getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height * 0.02 }
      })
      await page.mouse.click(point.x, point.y)
      return waitForNetwork(page, SIDE, 661, 21921)
    },
  },
  {
    name: 'cytoplasm',
    about: 'MuSIC v1 "Cytoplasm" clicked after the pointer rests on it 600 ms',
    url: `/bench/networks/${HIERARCHY}`,
    setup: async (page) => {
      await openCellView(page)
      await waitForQuiet(page)
      const point = await circlePoint(page, 'Cytoplasm')
      await page.mouse.move(point.x, point.y)
      await page.waitForTimeout(600)
    },
    run: async (page) => {
      const point = await circlePoint(page, 'Cytoplasm')
      await page.mouse.click(point.x, point.y)
      const counts = await expectedSubsystemCounts(page)
      return waitForNetwork(page, SIDE, counts.nodes, counts.edges)
    },
  },
]

// A bad command line ends here, before the server and the browser start
const cli = checkBenchArgs(args, SCENARIOS)
if (cli.help) {
  console.log(benchHelp(SCENARIOS))
  process.exit(0)
}
if (cli.error) {
  console.error(`${cli.error}\nRun with --help for the scenarios and options.`)
  process.exit(1)
}
const { runs, only } = cli
if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('--dist must name a folder with a built index.html')
  process.exit(1)
}

/**
 * Drag the divider between the side panel and the main pane DRAG_STEPS
 * times, DRAG_STEP_PX each to the left, one mouse move per step, waiting two
 * frames after each. Reports the longest task of each step (0 when none
 * reached 50 ms): `stepMax`, `stepMedian`, the drag's `total` time, and
 * `widened`, how far the main pane grew (0 means the drag missed the divider).
 */
const dragDivider = async (page) => {
  const before = await page.locator(MAIN).boundingBox()
  const y = before.y + before.height / 2
  await page.mouse.move(before.x, y)
  await page.mouse.down()
  const begin = await now(page)
  const steps = []
  for (let i = 1; i <= DRAG_STEPS; i++) {
    const from = await now(page)
    await page.mouse.move(before.x - i * DRAG_STEP_PX, y)
    const to = await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(performance.now())),
          ),
        ),
    )
    steps.push(
      await page.evaluate(
        ([from, to]) =>
          Math.max(
            0,
            ...window.__longTasks
              .filter(([s]) => s >= from && s <= to)
              .map(([, d]) => d),
          ),
        [from, to],
      ),
    )
  }
  await page.mouse.up()
  const end = await now(page)
  const after = await page.locator(MAIN).boundingBox()
  console.error(`  drag steps (longest task, ms): ${steps.map(Math.round)}`)
  return {
    visible: end,
    done: end,
    settled: end,
    stepMax: Math.max(...steps),
    stepMedian: median(steps),
    total: end - begin,
    widened: after.width - before.width,
  }
}

/** Wait two frames; resolves to performance.now() after them. */
const twoFrames = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(performance.now())),
        ),
      ),
  )

/** The longest task between `from` and `to`, or 0 when none reached 50 ms. */
const longestTask = (page, from, to) =>
  page.evaluate(
    ([from, to]) =>
      Math.max(
        0,
        ...window.__longTasks
          .filter(([s]) => s >= from && s <= to)
          .map(([, d]) => d),
      ),
    [from, to],
  )

/**
 * Move the mouse to each of `points` in turn, waiting two frames after each
 * move. Returns the longest task of each step and the total time.
 */
const timedMoves = async (page, points) => {
  const begin = await now(page)
  const steps = []
  for (const { x, y } of points) {
    const from = await now(page)
    await page.mouse.move(x, y)
    steps.push(await longestTask(page, from, await twoFrames(page)))
  }
  return { steps, total: (await now(page)) - begin }
}

/**
 * Page points of the main pane's Cytoscape.js instance (`window.debug.cy`):
 * `nodes` node centres inside the pane, and `empty`, a point no node covers.
 */
const canvasPoints = (page, nodes, sel = MAIN) =>
  page.evaluate(
    ([count, sel]) => {
      const cy = document.querySelector(`${sel} [data-testid="cyjs-renderer"]`)
        ._cyreg.cy
      const rect = cy.container().getBoundingClientRect()
      const inside = cy
        .nodes()
        .map((n) => n.renderedPosition())
        .filter(
          (p) =>
            p.x > 20 &&
            p.y > 20 &&
            p.x < rect.width - 20 &&
            p.y < rect.height - 20,
        )
      const stride = Math.max(1, Math.floor(inside.length / count))
      const picked = inside
        .filter((_, i) => i % stride === 0)
        .slice(0, count)
        .map((p) => ({ x: rect.x + p.x, y: rect.y + p.y }))
      const boxes = cy.nodes().map((n) => n.renderedBoundingBox())
      let empty = { x: rect.x + 10, y: rect.y + 10 }
      search: for (let gy = 0.1; gy < 0.95; gy += 0.05) {
        for (let gx = 0.1; gx < 0.95; gx += 0.05) {
          const x = rect.width * gx
          const y = rect.height * gy
          if (
            !boxes.some((b) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2)
          ) {
            empty = { x: rect.x + x, y: rect.y + y }
            break search
          }
        }
      }
      return { nodes: picked, empty }
    },
    [nodes, sel],
  )

/** The Cytoscape.js instance under `sel`'s pan, in the page. */
const panOf = (page, sel) =>
  page.evaluate(
    (sel) =>
      document
        .querySelector(`${sel} [data-testid="cyjs-renderer"]`)
        ._cyreg.cy.pan(),
    sel,
  )

/**
 * Drag the main network PAN_STEPS times, PAN_STEP_PX each, from a point no
 * node covers. Reports the longest task per step and whether the view moved.
 */
const panDrag = async (page, sel = MAIN) => {
  const { empty } = await canvasPoints(page, 0, sel)
  const panBefore = await panOf(page, sel)
  await page.mouse.move(empty.x, empty.y)
  await page.mouse.down()
  const points = Array.from({ length: PAN_STEPS }, (_, i) => ({
    x: empty.x + (i % 30 < 15 ? 1 : -1) * PAN_STEP_PX * ((i % 15) + 1),
    y: empty.y,
  }))
  const { steps, total } = await timedMoves(page, points)
  await page.mouse.up()
  const panAfter = await panOf(page, sel)
  const end = await now(page)
  console.error(`  pan steps (longest task, ms): ${steps.map(Math.round)}`)
  return {
    visible: end,
    done: end,
    settled: end,
    stepMax: Math.max(...steps),
    stepMedian: median(steps),
    total,
    panned: Math.round(Math.abs(panAfter.x - panBefore.x)),
  }
}

/**
 * Move the pointer over HOVER_STEPS nodes of the main network in turn.
 * Reports the longest task per step and how many moves hovered a node.
 */
const hoverNodes = async (page, sel = MAIN) => {
  const { nodes } = await canvasPoints(page, HOVER_STEPS, sel)
  const { steps, total } = await timedMoves(page, nodes)
  const end = await now(page)
  console.error(`  hover steps (longest task, ms): ${steps.map(Math.round)}`)
  return {
    visible: end,
    done: end,
    settled: end,
    stepMax: Math.max(...steps),
    stepMedian: median(steps),
    total,
    moves: nodes.length,
  }
}

/**
 * Wait for the By zoom renderer to replace the instance under `sel` after
 * the switch mark `markIndex` (zoomRenderer.ts ZOOM_SWITCH_MARK): a new
 * instance holding `nodes` and `edges`, then one frame. Resolves to
 * `{ marked, drawn, webgl, visible }`, or null when no mark comes in 2 s.
 */
const waitForSwitch = (page, sel, markIndex, nodes, edges) =>
  page.evaluate(
    ([sel, markIndex, nodes, edges]) =>
      new Promise((resolve, reject) => {
        const old = document.querySelector(
          `${sel} [data-testid="cyjs-renderer"]`,
        )._cyreg.cy
        const noMarkBy = performance.now() + 2000
        const giveUp = performance.now() + 300000
        const tick = () => {
          const mark = performance.getEntriesByName(
            'cyweb:renderer-by-zoom:switch',
          )[markIndex]
          if (mark === undefined && performance.now() > noMarkBy) {
            resolve(null)
            return
          }
          if (performance.now() > giveUp) {
            reject(new Error(`${sel}: the switched instance never drew`))
            return
          }
          const cy = document.querySelector(
            `${sel} [data-testid="cyjs-renderer"]`,
          )?._cyreg?.cy
          if (
            mark !== undefined &&
            cy !== undefined &&
            cy !== old &&
            !cy.destroyed() &&
            cy.nodes().length >= nodes &&
            cy.edges().length >= edges
          ) {
            requestAnimationFrame(() =>
              resolve({
                marked: mark.startTime,
                drawn: performance.now(),
                webgl: Boolean(cy.renderer().webgl),
                visible: mark.detail.visible,
              }),
            )
            return
          }
          requestAnimationFrame(tick)
        }
        tick()
      }),
    [sel, markIndex, nodes, edges],
  )

/** Frames missed at 60 Hz and the longest task between `from` and `to`. */
const switchCost = (page, from, to) =>
  page.evaluate(
    ([from, to]) => ({
      dropped: window.__frames
        .filter(([t]) => t > from && t <= to)
        .reduce((sum, [, d]) => sum + Math.max(0, Math.round(d / 16.7) - 1), 0),
      longest: Math.max(
        0,
        ...window.__longTasks
          .filter(([s]) => s >= from && s <= to)
          .map(([, d]) => d),
      ),
    }),
    [from, to],
  )

/**
 * The By zoom renderer on the network under `sel` (`nodes`, `edges`):
 *
 * 1. Pan and hover at the loaded (overview) zoom.
 * 2. Zoom in 1.25 times per step, about the node nearest the centre, until
 *    fewer than ZOOM_IN_BELOW nodes and edges touching them are visible.
 *    With `--renderer zoom` the app switches to the canvas renderer there.
 * 3. Pan and hover at that zoom.
 * 4. Fit the nodes; the app switches back to WebGL.
 *
 * `in` and `out` time each switch from the app's mark to the first frame of
 * the new instance with every element; `delay` is the wait from the last
 * zoom step to the mark (ZOOM_SWITCH_DELAY_MS, 300 ms, plus the count).
 * Without a switch (any other renderer) those are -1.
 */
const ZOOM_IN_BELOW = 2500
const zoomSwitch = async (page, sel, nodes, edges) => {
  const overPan = await panDrag(page, sel)
  await waitForQuiet(page)
  const overHover = await hoverNodes(page, sel)
  await page.mouse.move(0, 0)
  await waitForQuiet(page)
  const marksBefore = await page.evaluate(
    () => performance.getEntriesByName('cyweb:renderer-by-zoom:switch').length,
  )
  const zoomed = await page.evaluate(
    async ([sel, below]) => {
      const cy = document.querySelector(`${sel} [data-testid="cyjs-renderer"]`)
        ._cyreg.cy
      const centre = { x: cy.width() / 2, y: cy.height() / 2 }
      let anchor = centre
      let best = Infinity
      cy.nodes().forEach((n) => {
        const p = n.renderedPosition()
        const d = (p.x - centre.x) ** 2 + (p.y - centre.y) ** 2
        if (d < best) {
          best = d
          anchor = p
        }
      })
      const visible = () => {
        const e = cy.extent()
        const inside = new Set()
        cy.nodes().forEach((n) => {
          const p = n.position()
          if (p.x >= e.x1 && p.x <= e.x2 && p.y >= e.y1 && p.y <= e.y2) {
            inside.add(n.id())
          }
        })
        let count = inside.size
        cy.edges().forEach((edge) => {
          if (
            inside.has(edge.data('source')) ||
            inside.has(edge.data('target'))
          ) {
            count++
          }
        })
        return count
      }
      let steps = 0
      while (visible() >= below && steps < 60) {
        cy.zoom({ level: cy.zoom() * 1.25, renderedPosition: anchor })
        steps++
        await new Promise((r) => requestAnimationFrame(r))
      }
      return { at: performance.now(), steps, visible: visible() }
    },
    [sel, ZOOM_IN_BELOW],
  )
  const into = await waitForSwitch(page, sel, marksBefore, nodes, edges)
  const intoCost = into
    ? await switchCost(page, into.marked, into.drawn)
    : { dropped: -1, longest: -1 }
  await waitForQuiet(page)
  const inPan = await panDrag(page, sel)
  await waitForQuiet(page)
  const inHover = await hoverNodes(page, sel)
  await page.mouse.move(0, 0)
  await waitForQuiet(page)
  await page.evaluate((sel) => {
    const cy = document.querySelector(`${sel} [data-testid="cyjs-renderer"]`)
      ._cyreg.cy
    cy.fit(cy.nodes())
  }, sel)
  const back = into
    ? await waitForSwitch(page, sel, marksBefore + 1, nodes, edges)
    : null
  const backCost = back
    ? await switchCost(page, back.marked, back.drawn)
    : { dropped: -1, longest: -1 }
  const end = await now(page)
  console.error(
    `  zoom: ${zoomed.steps} steps to ${zoomed.visible} visible; ` +
      `in ${into ? `${Math.round(into.drawn - into.marked)} ms, webgl ${into.webgl}` : 'no switch'}; ` +
      `back ${back ? `${Math.round(back.drawn - back.marked)} ms, webgl ${back.webgl}` : 'no switch'}`,
  )
  return {
    visible: end,
    done: end,
    settled: end,
    overPan: overPan.stepMedian,
    overHover: overHover.stepMedian,
    inPan: inPan.stepMedian,
    inHover: inHover.stepMedian,
    hovered: inHover.moves,
    shown: zoomed.visible,
    delay: into ? into.marked - zoomed.at : -1,
    in: into ? into.drawn - into.marked : -1,
    inDropped: intoCost.dropped,
    inLongest: intoCost.longest,
    out: back ? back.drawn - back.marked : -1,
    outDropped: backCost.dropped,
    outLongest: backCost.longest,
  }
}

/** Show the hierarchy's Cell View tab and wait for its circles. */
const openCellView = async (page) => {
  const tab = page.getByRole('tab', { name: 'Cell View' })
  await tab.waitFor({ timeout: 120000 })
  await tab.click()
  await page
    .locator('[data-testid="circle-packing-svg"] circle')
    .first()
    .waitFor({ timeout: 120000 })
}

/**
 * A point inside the Cell View circle whose subsystem is named `name`, above
 * its label: the label takes the clicks at the centre.
 */
const circlePoint = (page, name) =>
  page.evaluate((name) => {
    const circle = [
      ...document.querySelectorAll('[data-testid="circle-packing-svg"] circle'),
    ].find((c) => c.__data__?.data?.name === name)
    const r = circle.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height * 0.2 }
  }, name)

/**
 * The size of a subsystem network is not known up front: wait until the
 * side panel's instance has nodes, then until its counts stop changing.
 */
const expectedSubsystemCounts = async (page) => {
  let last = ''
  const start = Date.now()
  for (;;) {
    if (Date.now() - start > 120000) throw new Error('no subsystem network')
    const counts = await page.evaluate((sel) => {
      const cy = document.querySelector(`${sel} [data-testid="cyjs-renderer"]`)
        ?._cyreg?.cy
      return { nodes: cy?.nodes().length ?? 0, edges: cy?.edges().length ?? 0 }
    }, SIDE)
    const key = JSON.stringify(counts)
    if (counts.nodes > 0 && key === last) return counts
    last = key
    await page.waitForTimeout(250)
  }
}

const now = (page) => page.evaluate(() => performance.now())

/**
 * Times at which the instance under `container` first holds every node,
 * and every edge plus one drawn frame. Polled once per frame in the page.
 */
const waitForNetwork = async (
  page,
  container,
  nodes,
  edges,
  timeoutMs = 180000,
) => {
  const times = await page.evaluate(
    ([sel, nodes, edges, timeoutMs]) =>
      new Promise((resolve, reject) => {
        let visible
        const giveUp = performance.now() + timeoutMs
        const tick = () => {
          if (performance.now() > giveUp) {
            reject(new Error(`${sel}: not every node and edge drawn`))
            return
          }
          const cy = document.querySelector(
            `${sel} [data-testid="cyjs-renderer"]`,
          )?._cyreg?.cy
          const t = performance.now()
          if (cy !== undefined && !cy.destroyed()) {
            if (visible === undefined && cy.nodes().length >= nodes) visible = t
            if (visible !== undefined && cy.edges().length >= edges) {
              requestAnimationFrame(() =>
                resolve({ visible, done: performance.now() }),
              )
              return
            }
          }
          requestAnimationFrame(tick)
        }
        tick()
      }),
    [container, nodes, edges, timeoutMs],
  )
  return { ...times, settled: await waitForQuiet(page) }
}

const EDITS = ['style', 'cell', 'move', 'delete', 'add']

/**
 * Time each of EDITS on the first node of `networkId` in the main pane: from
 * the call to the first Cytoscape.js draw after it (for `delete` and `add`,
 * the frame after the node leaves or joins the instance), or to the end of
 * the last long task,
 * whichever is later. Waits for quiet between edits.
 */
const runEdits = async (page, networkId) => {
  await page.waitForFunction(() => window.CyWebApi !== undefined)
  const times = {}
  for (const edit of EDITS) {
    const { start, drawn } = await page.evaluate(
      ([sel, networkId, edit]) =>
        new Promise((resolve, reject) => {
          const cy = document.querySelector(
            `${sel} [data-testid="cyjs-renderer"]`,
          )._cyreg.cy
          const api = window.CyWebApi
          const node = cy.nodes()[0].id()
          const check = (result) => {
            if (!result.success) {
              throw new Error(`${edit}: ${result.error.message}`)
            }
            return result.data
          }
          const name = () =>
            String(
              check(api.table.getValue(networkId, 'node', node, 'name')).value,
            )
          const run = {
            style: () =>
              check(
                api.visualStyle.createDiscreteMapping(
                  networkId,
                  'nodeBackgroundColor',
                  'name',
                  'string',
                  { [name()]: '#E53935' },
                ),
              ),
            cell: () =>
              check(
                api.table.setValue(
                  networkId,
                  'node',
                  node,
                  'name',
                  `${name()} (edited)`,
                ),
              ),
            move: () => {
              const { positions } = check(
                api.viewport.getNodePositions(networkId, [node]),
              )
              const [x, y] = positions[node]
              check(
                api.viewport.updateNodePositions(networkId, {
                  [node]: [x + 100, y + 100],
                }),
              )
            },
            delete: () => check(api.element.deleteNodes(networkId, [node])),
            add: () =>
              check(
                api.element.createNode(networkId, [0, 0], {
                  autoSelect: false,
                }),
              ),
          }[edit]
          const timer = setTimeout(
            () => reject(new Error(`${edit}: nothing drawn in 120 s`)),
            120000,
          )
          let start
          const drawn = () => {
            clearTimeout(timer)
            resolve({ start, drawn: performance.now() })
          }
          if (edit === 'delete' || edit === 'add') {
            // Watch for the node to go (or a node to arrive), then take the
            // next frame. Before incremental topology updates, a topology
            // change rebuilt every element and called cy.removeAllListeners(), which dropped a `render`
            // listener.
            const count = cy.nodes().length
            const isDone = () =>
              edit === 'delete'
                ? cy.getElementById(node).empty()
                : cy.nodes().length > count
            const wait = () =>
              isDone()
                ? requestAnimationFrame(drawn)
                : requestAnimationFrame(wait)
            requestAnimationFrame(wait)
          } else if (cy.renderer().webgl) {
            // The WebGL renderer emits no `render`; take the second frame
            requestAnimationFrame(() => requestAnimationFrame(drawn))
          } else {
            cy.one('render', drawn)
          }
          start = performance.now()
          try {
            run()
          } catch (error) {
            clearTimeout(timer)
            reject(error)
          }
        }),
      [MAIN, networkId, edit],
    )
    const lastEnd = await waitForQuiet(page)
    times[edit] = Math.max(drawn, lastEnd) - start
  }
  return times
}

/**
 * The end of the last long task, once none has started for QUIET_MS, or
 * after MAX_SETTLE_MS of waiting.
 */
const waitForQuiet = async (page) => {
  const start = Date.now()
  for (;;) {
    const [t, lastEnd] = await page.evaluate(() => {
      const ends = window.__longTasks.map(([s, d]) => s + d)
      return [performance.now(), Math.max(0, ...ends)]
    })
    if (t - lastEnd >= QUIET_MS || Date.now() - start > MAX_SETTLE_MS) {
      return lastEnd
    }
    await page.waitForTimeout(500)
  }
}

const serve = () =>
  http
    .createServer((req, res) => {
      let file = path.join(dist, decodeURIComponent(req.url.split('?')[0]))
      if (
        !file.startsWith(path.resolve(dist)) ||
        !fs.existsSync(file) ||
        fs.statSync(file).isDirectory()
      ) {
        file = path.join(dist, 'index.html')
      }
      const type =
        {
          '.js': 'text/javascript',
          '.css': 'text/css',
          '.html': 'text/html',
          '.json': 'application/json',
          '.svg': 'image/svg+xml',
          '.wasm': 'application/wasm',
        }[path.extname(file)] ?? 'application/octet-stream'
      res.writeHead(200, { 'Content-Type': type })
      fs.createReadStream(file).pipe(res)
    })
    .listen(PORT)

/**
 * The mouse CX2 and its NDEx summary. Downloads and gzips it into
 * MOUSE_FILE the first time; fails when the counts are not the pinned ones.
 */
const loadMouseFixture = async () => {
  const expectCounts = (facts, where) => {
    if (facts.nodes !== MOUSE_NODES || facts.edges !== MOUSE_EDGES) {
      throw new Error(
        `${where}: ${facts.nodes} nodes, ${facts.edges} edges; expected ${MOUSE_NODES}, ${MOUSE_EDGES}`,
      )
    }
  }
  if (!fs.existsSync(MOUSE_FILE)) {
    console.error(`downloading ${MOUSE_SOURCE}`)
    const response = await fetch(MOUSE_SOURCE)
    if (!response.ok) {
      throw new Error(`${MOUSE_SOURCE}: HTTP ${response.status}`)
    }
    const raw = Buffer.from(await response.arrayBuffer())
    expectCounts(cx2Facts(JSON.parse(raw)), MOUSE_SOURCE)
    fs.mkdirSync(path.dirname(MOUSE_FILE), { recursive: true })
    fs.writeFileSync(MOUSE_FILE, gzipSync(raw))
  }
  const body = gunzipSync(fs.readFileSync(MOUSE_FILE))
  const facts = cx2Facts(JSON.parse(body))
  expectCounts(facts, MOUSE_FILE)
  return { body, summary: ndexSummary(MOUSE, facts, body.length) }
}

const CORS = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

/** Answer the app's NDEx requests for the mouse network from the fixture. */
const routeMouse = async (context, fixture) => {
  await context.route(`**/v3/networks/${MOUSE}**`, (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: CORS })
      : route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: CORS,
          body: fixture.body,
        }),
  )
  await context.route('**/v2/batch/network/summary**', (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS })
    }
    if (!(request.postData() ?? '').includes(MOUSE)) return route.continue()
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify([fixture.summary]),
    })
  })
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * One run of `scenario` in a fresh context. With `profiled`, a V8 CPU
 * profile from the scenario's start to its last edit comes back as
 * `cpuProfile`.
 */
const runOnce = async (browser, scenario, { fixture, profiled = false }) => {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
  })
  if (scenario.fixture) await routeMouse(context, fixture)
  const page = await context.newPage()
  const overrides = {
    ...(webglMin === undefined ? {} : { webglMinElements: Number(webglMin) }),
    ...(streamEdges === undefined
      ? {}
      : { framedLoadStreamedEdges: Number(streamEdges) }),
    ...(edgeReleases === undefined
      ? {}
      : { framedLoadEdgeReleases: edgeReleases }),
  }
  const limits =
    Object.keys(overrides).length === 0
      ? scenario.limits
      : { ...scenario.limits, ...overrides }
  if (scenario.debugTools) {
    // window.debug.cy exists only with debugging on; a namespace no logger
    // uses keeps the logs silent
    await page.addInitScript(() => {
      localStorage.setItem('cyweb-debug-enabled', 'true')
      localStorage.setItem('debug', 'bench:none')
    })
  }
  if (renderer !== undefined) {
    // The debug menu's renderer choice (rendererOverride.ts), which applies
    // only with debugging on; a namespace no logger uses keeps logs silent
    await page.addInitScript((renderer) => {
      localStorage.setItem('cyweb-debug-enabled', 'true')
      if (localStorage.getItem('debug') === null) {
        localStorage.setItem('debug', 'bench:none')
      }
      localStorage.setItem('cyweb.debug.renderer', renderer)
    }, renderer)
  }
  if (limits) {
    await page.addInitScript((limits) => {
      window.__cywebBenchLimits = limits
    }, limits)
  }
  await page.addInitScript(() => {
    localStorage.setItem(
      'cyweb.onboarding',
      JSON.stringify({
        hasSeenWelcome: true,
        completedTours: [],
        dismissedHints: [],
      }),
    )
    window.__longTasks = []
    new PerformanceObserver((list) =>
      list
        .getEntries()
        .forEach((e) => window.__longTasks.push([e.startTime, e.duration])),
    ).observe({ type: 'longtask', buffered: true })
  })
  const start = Date.now()
  await page.goto(`http://localhost:${PORT}${scenario.url}`)
  // The consent banner covers the bottom of the page
  page
    .locator('[data-testid="cookie-consent-decline-button"]')
    .click({ timeout: 60000 })
    .catch(() => {})
  if (scenario.setup) await scenario.setup(page)
  // Scenario time starts here: at navigation, or after setup
  const t0 = scenario.setup ? await now(page) : 0
  let cdp
  if (profiled) {
    cdp = await context.newCDPSession(page)
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
    await cdp.send('Profiler.start')
  }
  await page.evaluate(() => {
    window.__frames = []
    let last = performance.now()
    const tick = (t) => {
      window.__frames.push([t, t - last])
      last = t
      window.__raf = requestAnimationFrame(tick)
    }
    window.__raf = requestAnimationFrame(tick)
  })
  const { visible, done, settled, ...measured } = await scenario.run(page)
  if (shotsDir && !profiled) {
    fs.mkdirSync(shotsDir, { recursive: true })
    const shotPath = path.join(shotsDir, `${scenario.name}.png`)
    // `root` draws in the side panel, beside the Cell View
    await (scenario.shot === 'page'
      ? page.screenshot({ path: shotPath })
      : page.locator(MAIN).screenshot({ path: shotPath }))
  }
  const end = Math.max(done, settled)
  const { releaseList, ...stats } = await page.evaluate(
    ([from, to, doneAt]) => {
      cancelAnimationFrame(window.__raf)
      const timed = window.__frames.filter(([t]) => t <= to)
      const frames = timed.map(([, d]) => d).sort((a, b) => a - b)
      const tasks = window.__longTasks
        .filter(([s]) => s >= from && s <= to)
        .map(([, d]) => d)
      const blocked = tasks.reduce((sum, d) => sum + d, 0)
      const ndex = performance
        .getEntriesByType('resource')
        .filter((e) => /ndexbio/.test(e.name) && e.startTime >= from)
      const fetch =
        ndex.length === 0
          ? 0
          : Math.max(...ndex.map((e) => e.responseEnd)) -
            Math.min(...ndex.map((e) => e.startTime))
      // Stages of opening a subnetwork (measureSubnetworkStage.ts): each one's
      // duration, and `ready`, when the pipeline ended, from the scenario start
      const stages = {}
      for (const e of performance.getEntriesByType('measure')) {
        if (!e.name.startsWith('subnetwork:') || e.startTime < from) continue
        const stage = e.name.slice('subnetwork:'.length)
        stages[stage] = e.duration
        if (stage === 'pipeline') stages.ready = e.startTime + e.duration - from
      }
      // A framed load's first drawn edges (framedLoad.ts EDGES_SHOWN_MARK)
      const shown = performance
        .getEntriesByName('cyweb:framed-load:edges-shown')
        .find((e) => e.startTime >= from)
      // A framed load's releases of held edges (framedLoad.ts
      // EDGE_RELEASE_MARK): each one's longest frame up to the next
      const marks = performance
        .getEntriesByName('cyweb:framed-load:release')
        .filter((e) => e.startTime >= from)
      const releaseList = marks.map((e, i) => {
        const until = marks[i + 1]?.startTime ?? to
        const longestFrame = Math.max(
          0,
          ...timed
            .filter(([t]) => t > e.startTime && t <= until)
            .map(([, d]) => d),
        )
        return { at: e.startTime - from, edges: e.detail.edges, longestFrame }
      })
      const released = {}
      if (shown && marks.length > 0) {
        const totalEdges = marks[marks.length - 1].detail.edges
        let jump = 0
        let gap = 0
        // The streamed edges appeared as they were added
        let lastEdges = marks[0].detail.streamed ?? 0
        let lastAt = shown.startTime
        for (const e of marks) {
          jump = Math.max(jump, (e.detail.edges - lastEdges) / totalEdges)
          gap = Math.max(gap, e.startTime - lastAt)
          lastEdges = e.detail.edges
          lastAt = e.startTime
        }
        released.releases = marks.length
        released.relMax = Math.max(...releaseList.map((r) => r.longestFrame))
        released.jump = 100 * jump
        released.gap = gap
      }
      const dropped = timed
        .filter(([t]) => t <= doneAt)
        .reduce((sum, [, d]) => sum + Math.max(0, Math.round(d / 16.7) - 1), 0)
      return {
        ...(shown ? { edges: shown.startTime - from } : {}),
        ...released,
        dropped,
        releaseList,
        blocked,
        p95: frames[Math.floor(frames.length * 0.95)] ?? 0,
        max: frames[frames.length - 1] ?? 0,
        longest: Math.max(0, ...tasks),
        fetch,
        ...stages,
      }
    },
    [t0, end, done],
  )
  if (releaseList.length > 0) {
    console.error(
      `  releases (edges@ms/longest frame): ${releaseList
        .map(
          (r) => `${r.edges}@${Math.round(r.at)}/${Math.round(r.longestFrame)}`,
        )
        .join(' ')}`,
    )
  }
  const edits = scenario.edits ? await runEdits(page, scenario.edits) : {}
  const cpuProfile = cdp ? (await cdp.send('Profiler.stop')).profile : undefined
  await context.close()
  if (Date.now() - start > (scenario.timeoutMs ?? 240000)) {
    throw new Error('scenario timed out')
  }
  return {
    metrics: {
      visible: visible - t0,
      done: done - t0,
      settled: Math.max(0, end - t0),
      ...stats,
      ...measured,
      ...edits,
    },
    cpuProfile,
  }
}

/** Write the profile and print its top self-time functions. */
const reportProfile = (name, cpuProfile) => {
  fs.mkdirSync(profileDir, { recursive: true })
  const file = path.join(profileDir, `${name}.cpuprofile`)
  fs.writeFileSync(file, JSON.stringify(cpuProfile))
  const { busyMs, top } = topSelfTime(cpuProfile, PROFILE_TOP)
  console.log(`\n${name}: ${Math.round(busyMs)} ms sampled, not idle (${file})`)
  console.log('self ms      %  function')
  for (const { name: fn, ms, share } of top) {
    console.log(
      `${String(Math.round(ms)).padStart(7)}  ${(100 * share).toFixed(1).padStart(5)}  ${fn}`,
    )
  }
}

const chosen = SCENARIOS.filter((s) => !only || only.includes(s.name))
const fixture = chosen.some((s) => s.fixture)
  ? await loadMouseFixture()
  : undefined
const server = serve()
const browser = await chromium.launch(
  gpu
    ? {
        headless,
        channel: 'chromium',
        args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
      }
    : { headless },
)
{
  // Which WebGL backend the runs get: SwiftShader means software
  const probe = await browser.newPage()
  const backend = await probe.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl?.getExtension('WEBGL_debug_renderer_info')
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'no WebGL 2'
  })
  await probe.close()
  console.error(`WebGL backend: ${backend}`)
}
const results = {}
const profiles = []
try {
  for (const scenario of chosen) {
    const samples = []
    console.error(`${scenario.name}...`)
    for (let i = 0; i < runs; i++) {
      samples.push((await runOnce(browser, scenario, { fixture })).metrics)
    }
    if (profile) {
      console.error(`${scenario.name}, profiled...`)
      const { cpuProfile } = await runOnce(browser, scenario, {
        fixture,
        profiled: true,
      })
      profiles.push([scenario.name, cpuProfile])
    }
    if (samples.length === 0) continue
    const keys = Object.keys(samples[0])
    results[scenario.name] = Object.fromEntries(
      keys.map((k) => [k, Math.round(median(samples.map((s) => s[k])))]),
    )
    console.log(
      scenario.name.padEnd(10),
      keys.map((k) => `${k} ${results[scenario.name][k]}`).join('  '),
      `  (${scenario.about})`,
    )
  }
  for (const [name, cpuProfile] of profiles) reportProfile(name, cpuProfile)
} finally {
  await browser.close()
  server.close()
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2))
