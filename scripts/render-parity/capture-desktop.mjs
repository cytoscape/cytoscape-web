#!/usr/bin/env node
// Captures Cytoscape Desktop reference PNGs for the render-parity fixtures.
//
//   node scripts/render-parity/capture-desktop.mjs [--only id,id] [--height 600]
//        [--out test/fixtures/render-parity/baselines/desktop] [--keep]
//
// Requires Cytoscape Desktop 3.10.x with CyREST on localhost:1234 (override
// with CYREST_URL). For each manifest fixture: POST the CX2, fit the view,
// GET /v1/networks/{suid}/views/{viewSuid}.png?h=<height>, then delete the
// network unless --keep. Writes <id>.png and baselines.json (Desktop version,
// OS, image sizes, fixture hashes) to --out.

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
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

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

async function request(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body,
  })
  if (!res.ok) {
    throw new Error(`${method} ${path}: HTTP ${res.status} ${await res.text()}`)
  }
  return res
}

const getJson = async (path) => (await request('GET', path)).json()

async function importCx2(text, title) {
  const params = new URLSearchParams({
    format: 'cx2',
    title,
    collection: title,
  })
  const res = await request('POST', `/v1/networks?${params}`, text)
  const body = await res.json()
  const suid = findNetworkSuid(body)
  if (suid === undefined) {
    throw new Error(
      `No network SUID in import response ${JSON.stringify(body)}`,
    )
  }
  return suid
}

async function captureFixture(entry, { height, out, keep }) {
  const text = readFileSync(entry.path, 'utf8')
  const suid = await importCx2(text, `render-parity ${entry.id}`)
  try {
    const views = await getJson(`/v1/networks/${suid}/views`)
    const viewSuid = Array.isArray(views) ? views[0] : undefined
    if (viewSuid === undefined) throw new Error(`Network ${suid} has no view`)
    await request('GET', `/v1/apply/fit/${suid}`)
    const res = await request(
      'GET',
      `/v1/networks/${suid}/views/${viewSuid}.png?h=${height}`,
    )
    const png = Buffer.from(await res.arrayBuffer())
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
    if (!keep) await request('DELETE', `/v1/networks/${suid}`)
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
      out: { type: 'string', default: DEFAULT_OUT },
      keep: { type: 'boolean', default: false },
    },
  })
  const height = Number(values.height)
  if (!Number.isInteger(height) || height <= 0) {
    throw new Error(`--height must be a positive integer, got ${values.height}`)
  }
  return {
    only: splitIds(values.only),
    height,
    out: resolve(REPO_ROOT, values.out),
    keep: values.keep,
  }
}

export async function main(argv) {
  const opts = parseDesktopArgs(argv)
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
