#!/usr/bin/env node
// Captures Cytoscape Desktop reference PNGs for the render-parity fixtures.
//
//   node scripts/render-parity/capture-desktop.mjs [--only id,id] [--height 600]
//        [--pad-scale 0.72] [--settle-ms 250]
//        [--out test/fixtures/render-parity/baselines/desktop] [--keep]
//
// Requires Cytoscape Desktop 3.10.x with CyREST on localhost:1234 (override
// with CYREST_URL). For each manifest fixture: snapshot styles, load CX2 via
// `network/load file`, set the view current, run `view/fit content` (frames
// both nodes and annotations), zoom out slightly (`--pad-scale`) so
// overhanging graphics and badges are not clipped, run `view/update`, and poll
// `views/{viewSuid}.png?h=<height>` until two consecutive PNGs are identical.
// Deletes the network and any styles created during import unless --keep.
// Writes <id>.png and baselines.json (Desktop version, OS, image sizes,
// fixture hashes) to --out.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { arch, platform, release } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  loadManifest,
  REPO_ROOT,
  selectFixtures,
  splitIds,
} from './fixtures.mjs'

const BASE = process.env.CYREST_URL ?? 'http://127.0.0.1:1234'
const DEFAULT_OUT = 'test/fixtures/render-parity/baselines/desktop'
const DEFAULT_PAD_SCALE = 0.72
const DEFAULT_SETTLE_MS = 250
const MAX_STABLE_READS = 8
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const defaultSleep = (ms) =>
  ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve()

/**
 * The first network SUID in a CyREST import response. Desktop answers a CX2
 * POST with a bare number, `{ networkSUID }`, `[{ networkSUID: [..] }]` or a
 * `data` envelope, depending on version and format.
 */
export function findNetworkSuid(body) {
  if (typeof body === 'number') return body
  if (Array.isArray(body)) {
    for (const item of body) {
      const suid = findNetworkSuid(item)
      if (suid !== undefined) return suid
    }
    return undefined
  }
  if (body !== null && typeof body === 'object') {
    if ('networkSUID' in body) return findNetworkSuid(body.networkSUID)
    if ('networks' in body) return findNetworkSuid(body.networks)
    if ('data' in body) return findNetworkSuid(body.data)
  }
  return undefined
}

/** Width and height from a PNG's IHDR chunk. */
export function pngSize(bytes) {
  const buf = Buffer.from(bytes)
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Not a PNG')
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function makeClient(fetchImpl = fetch) {
  async function request(method, path, body) {
    const payload =
      body === undefined
        ? undefined
        : typeof body === 'string'
          ? body
          : JSON.stringify(body)
    const res = await fetchImpl(`${BASE}${path}`, {
      method,
      headers:
        payload === undefined ? {} : { 'Content-Type': 'application/json' },
      body: payload,
    })
    if (!res.ok) {
      throw new Error(
        `${method} ${path}: HTTP ${res.status} ${await res.text()}`,
      )
    }
    return res
  }
  const getJson = async (path) => (await request('GET', path)).json()
  return { request, getJson }
}

/**
 * Captures one Desktop reference PNG via CyREST. Uses synchronous CyREST
 * commands (`network/load file`, `view/set current`, `view/fit content`,
 * `view/update`), optional zoom-out padding, and stable-PNG polling so the
 * Swing EDT has finished styling and fitting before export.
 */
export async function captureFixture(
  entry,
  {
    height = 600,
    out,
    keep = false,
    padScale = DEFAULT_PAD_SCALE,
    settleMs = DEFAULT_SETTLE_MS,
    maxAttempts = MAX_STABLE_READS,
  },
  { fetch: fetchImpl = fetch, sleep = defaultSleep } = {},
) {
  const { request, getJson } = makeClient(fetchImpl)
  const text = readFileSync(entry.path, 'utf8')
  const stylesBefore = new Set(await getJson('/v1/styles'))
  const loadRes = await request('POST', '/v1/commands/network/load%20file', {
    file: entry.path,
  })
  const loadBody = await loadRes.json()
  const suid = findNetworkSuid(loadBody)
  if (suid === undefined) {
    throw new Error(
      `No network SUID in load response ${JSON.stringify(loadBody)}`,
    )
  }
  try {
    let viewSuid = loadBody?.data?.views?.[0]
    if (viewSuid === undefined) {
      const views = await getJson(`/v1/networks/${suid}/views`)
      viewSuid = Array.isArray(views) ? views[0] : undefined
    }
    if (viewSuid === undefined) throw new Error(`Network ${suid} has no view`)

    const viewArg = { view: `SUID:${viewSuid}` }
    await request('POST', '/v1/commands/view/set%20current', viewArg)
    await request('POST', '/v1/commands/view/update', viewArg)
    await sleep(settleMs)
    await request('POST', '/v1/commands/view/fit%20content', viewArg)

    const readNetVps = () =>
      getJson(`/v1/networks/${suid}/views/${viewSuid}/network`)
    const vpValue = (vps, name) =>
      Array.isArray(vps)
        ? vps.find((vp) => vp.visualProperty === name)?.value
        : undefined

    let netVps = await readNetVps()
    if (
      vpValue(netVps, 'NETWORK_CENTER_X_LOCATION') === 0 &&
      vpValue(netVps, 'NETWORK_CENTER_Y_LOCATION') === 0
    ) {
      await sleep(settleMs)
      await request('POST', '/v1/commands/view/fit%20content', viewArg)
      netVps = await readNetVps()
    }

    if (padScale > 0 && padScale < 1) {
      const scale = vpValue(netVps, 'NETWORK_SCALE_FACTOR')
      if (typeof scale === 'number' && Number.isFinite(scale) && scale > 0) {
        await request('PUT', `/v1/networks/${suid}/views/${viewSuid}/network`, [
          {
            visualProperty: 'NETWORK_SCALE_FACTOR',
            value: scale * padScale,
          },
        ])
      }
    }

    await request('POST', '/v1/commands/view/update', viewArg)

    let prev = null
    let png = null
    let settled = false
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await sleep(settleMs)
      const res = await request(
        'GET',
        `/v1/networks/${suid}/views/${viewSuid}.png?h=${height}`,
      )
      png = Buffer.from(await res.arrayBuffer())
      if (prev !== null && png.equals(prev)) {
        settled = true
        break
      }
      prev = png
    }
    if (!settled) {
      throw new Error(
        `${entry.id}: Desktop PNG did not stabilize after ${maxAttempts} reads`,
      )
    }

    const size = pngSize(png)
    writeFileSync(join(out, `${entry.id}.png`), png)
    return {
      id: entry.id,
      file: entry.file,
      fixtureSha256: createHash('sha256').update(text).digest('hex'),
      png: `${entry.id}.png`,
      ...size,
    }
  } finally {
    if (!keep) {
      await request('DELETE', `/v1/networks/${suid}`)
      const stylesAfter = await getJson('/v1/styles')
      if (Array.isArray(stylesAfter)) {
        for (const name of stylesAfter) {
          if (!stylesBefore.has(name)) {
            await request('DELETE', `/v1/styles/${encodeURIComponent(name)}`)
          }
        }
      }
    }
  }
}

/**
 * Replaces `previous` records with `captured` ones of the same id, so a
 * `--only` run keeps the other fixtures' metadata. Sorted by id.
 */
export function mergeById(previous, captured) {
  const byId = new Map(previous.map((record) => [record.id, record]))
  for (const record of captured) byId.set(record.id, record)
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export function parseDesktopArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      only: { type: 'string' },
      height: { type: 'string', default: '600' },
      'pad-scale': { type: 'string', default: String(DEFAULT_PAD_SCALE) },
      'settle-ms': { type: 'string', default: String(DEFAULT_SETTLE_MS) },
      out: { type: 'string', default: DEFAULT_OUT },
      keep: { type: 'boolean', default: false },
    },
  })
  const height = Number(values.height)
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`--height must be a positive integer, got ${values.height}`)
  }
  const padScale = Number(values['pad-scale'])
  if (!Number.isFinite(padScale) || padScale <= 0 || padScale > 1) {
    throw new Error(`--pad-scale must be in (0, 1], got ${values['pad-scale']}`)
  }
  const settleMs = Number(values['settle-ms'])
  if (!Number.isFinite(settleMs) || settleMs < 0) {
    throw new Error(
      `--settle-ms must be a non-negative number, got ${values['settle-ms']}`,
    )
  }
  return {
    only: splitIds(values.only),
    height,
    padScale,
    settleMs,
    out: resolve(REPO_ROOT, values.out),
    keep: values.keep,
  }
}

export async function main(argv) {
  const opts = parseDesktopArgs(argv)
  const { getJson } = makeClient()
  let version
  try {
    version = await getJson('/v1/version')
  } catch (e) {
    process.stderr.write(
      `Cannot reach Cytoscape Desktop at ${BASE}: ${e.message ?? e}\n` +
        'Start Desktop 3.10.x with CyREST, or set CYREST_URL.\n',
    )
    return 1
  }
  const fixtures = selectFixtures(loadManifest().fixtures, opts.only)
  mkdirSync(opts.out, { recursive: true })
  const captured = []
  let failed = 0
  for (const entry of fixtures) {
    try {
      const result = await captureFixture(entry, opts)
      captured.push(result)
      process.stdout.write(
        `ok   ${entry.id} ${result.width}x${result.height}\n`,
      )
    } catch (e) {
      failed++
      process.stderr.write(`FAIL ${entry.id}: ${e.message ?? e}\n`)
    }
  }
  const metadataPath = join(opts.out, 'baselines.json')
  const previous = existsSync(metadataPath)
    ? (JSON.parse(readFileSync(metadataPath, 'utf8')).fixtures ?? [])
    : []
  const metadata = {
    capturedAt: new Date().toISOString(),
    cyrest: version,
    os: { platform: platform(), release: release(), arch: arch() },
    exportHeight: opts.height,
    fixtures: mergeById(previous, captured),
  }
  writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`)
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
