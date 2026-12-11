#!/usr/bin/env node
// Captures Cytoscape Web PNGs for the render-parity fixtures.
//
//   node scripts/render-parity/capture-web.mjs [--only id,id]
//        [--out test-results/render-parity/web] [--url http://localhost:5502]
//        [--no-build]
//
// Builds the app and serves it with `vite preview` on port 5502 (the manual
// screenshot port, never 5500), unless --url names a running server. For each
// manifest fixture: open a fresh headless Chromium context (fixed viewport,
// deviceScaleFactor 1), load the CX2 through window.CyWebApi, fit, and export
// through Data > Export > Network to Image with "Transparent background"
// cleared, so the PNG carries the fixture's background color. Writes <id>.png
// and web-captures.json to --out.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { arch, platform, release } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  loadManifest,
  REPO_ROOT,
  routeLocalImages,
  selectFixtures,
  splitIds,
  withDefaultStyle,
} from './fixtures.mjs'

const PORT = 5502
const DEFAULT_OUT = 'test-results/render-parity/web'
const SETTLE_MS = 1500

export function parseWebArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      only: { type: 'string' },
      out: { type: 'string', default: DEFAULT_OUT },
      url: { type: 'string' },
      'no-build': { type: 'boolean', default: false },
    },
  })
  return {
    only: splitIds(values.only),
    out: resolve(REPO_ROOT, values.out),
    url: values.url ?? `http://localhost:${PORT}`,
    startServer: values.url === undefined,
    build: values.url === undefined && !values['no-build'],
  }
}

const reachable = async (url) => {
  try {
    return (await fetch(url)).ok
  } catch {
    return false
  }
}

async function startPreview(url) {
  if (await reachable(url)) {
    throw new Error(`${url} is already serving; stop it or pass --url ${url}`)
  }
  const child = spawn(
    'npx',
    ['vite', 'preview', '--port', String(PORT), '--strictPort'],
    { cwd: REPO_ROOT, stdio: ['ignore', 'ignore', 'inherit'], detached: true },
  )
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      // Already gone.
    }
  }
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`vite preview exited with ${child.exitCode}`)
    }
    if (await reachable(url)) return stop
    await new Promise((r) => setTimeout(r, 500))
  }
  stop()
  throw new Error(`vite preview did not answer on ${url} within 60 s`)
}

/** Loads `cxData` into a fresh app page and returns its network id. */
export async function loadFixture(page, url, cxData) {
  // Remote fixture images come from committed copies, not the network.
  await routeLocalImages(page)
  await page.addInitScript(() => {
    // A fresh context is a first run: without this the welcome dialog covers
    // the menu bar and the export click times out.
    try {
      window.localStorage.setItem(
        'cyweb.onboarding',
        JSON.stringify({
          hasSeenWelcome: true,
          completedTours: [],
          dismissedHints: [],
        }),
      )
    } catch {
      // Storage unavailable: the dialog shows and the export step reports it.
    }
    window.__cywebReady = false
    window.addEventListener('cywebapi:ready', () => {
      window.__cywebReady = true
    })
  })
  await page.goto(url)
  await page.waitForFunction(() => window.__cywebReady === true, undefined, {
    timeout: 60_000,
  })
  const result = await page.evaluate(
    (cx) => window.CyWebApi.network.createNetworkFromCx2({ cxData: cx }),
    withDefaultStyle(cxData),
  )
  if (!result.success) {
    throw new Error(`createNetworkFromCx2: ${JSON.stringify(result.error)}`)
  }
  const { networkId } = result.data
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(SETTLE_MS)
  const fit = await page.evaluate(
    (id) => window.CyWebApi.viewport.fit(id),
    networkId,
  )
  if (!fit.success) throw new Error(`fit: ${JSON.stringify(fit.error)}`)
  // Images, charts and annotation images load after the first draw.
  await page.waitForTimeout(SETTLE_MS)
  return networkId
}

/** Data > Export > Network to Image, PNG, opaque background. */
export async function exportPng(page) {
  await page.getByTestId('toolbar-data-menu-menu-button').click()
  await page.getByRole('menuitem', { name: 'Export' }).click()
  await page.getByText('Network to Image...', { exact: true }).click()
  const dialog = page.getByTestId('export-network-to-image-dialog')
  await dialog.waitFor({ state: 'visible' })
  await dialog
    .getByTestId('export-network-to-image-file-type-select')
    .getByRole('combobox')
    .click()
  await page.getByRole('option', { name: 'PNG', exact: true }).click()
  await dialog.getByLabel('Transparent background').uncheck()
  const downloading = page.waitForEvent('download')
  await page.getByTestId('export-network-to-image-confirm-button').click()
  const download = await downloading
  return readFileSync(await download.path())
}

export async function main(argv) {
  const opts = parseWebArgs(argv)
  const manifest = loadManifest()
  const fixtures = selectFixtures(manifest.fixtures, opts.only)
  const viewport = manifest.viewport ?? { width: 1280, height: 800 }
  mkdirSync(opts.out, { recursive: true })

  if (opts.build) {
    const built = spawnSync('npm', ['run', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    })
    if (built.status !== 0) return built.status ?? 1
  }
  const stopServer = opts.startServer ? await startPreview(opts.url) : () => {}

  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch({ headless: true })
  const captured = []
  let failed = 0
  try {
    for (const entry of fixtures) {
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 1,
        acceptDownloads: true,
      })
      try {
        const page = await context.newPage()
        const cxData = JSON.parse(readFileSync(entry.path, 'utf8'))
        await loadFixture(page, opts.url, cxData)
        const png = await exportPng(page)
        writeFileSync(join(opts.out, `${entry.id}.png`), png)
        captured.push({
          id: entry.id,
          file: entry.file,
          png: `${entry.id}.png`,
        })
        process.stdout.write(`ok   ${entry.id}\n`)
      } catch (e) {
        failed++
        process.stderr.write(`FAIL ${entry.id}: ${e.message ?? e}\n`)
      } finally {
        await context.close()
      }
    }
    const metadata = {
      capturedAt: new Date().toISOString(),
      browser: `chromium ${browser.version()}`,
      os: { platform: platform(), release: release(), arch: arch() },
      viewport,
      deviceScaleFactor: 1,
      fixtures: captured,
    }
    writeFileSync(
      join(opts.out, 'web-captures.json'),
      `${JSON.stringify(metadata, null, 2)}\n`,
    )
  } finally {
    await browser.close()
    stopServer()
  }
  process.stdout.write(
    `${captured.length} captured, ${failed} failed → ${opts.out}\n`,
  )
  return failed > 0 ? 1 : 0
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (e) => {
      process.stderr.write(`${e?.stack ?? e}\n`)
      process.exitCode = 1
    },
  )
}
