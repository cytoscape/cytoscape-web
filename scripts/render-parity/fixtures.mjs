// Render-parity fixture manifest: loading, filtering, background lookup.
// Shared by capture-desktop.mjs, capture-web.mjs and build-fixtures.mjs.

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../..')
export const FIXTURE_DIR = join(REPO_ROOT, 'test/fixtures/render-parity')
export const MANIFEST_PATH = join(FIXTURE_DIR, 'manifest.json')

/** Fallback when a fixture declares no NETWORK_BACKGROUND_COLOR. */
export const DEFAULT_BACKGROUND = '#FFFFFF'

/**
 * Reads the manifest. `file` entries are repo-relative; `path` is added as
 * the absolute path.
 */
export function loadManifest(manifestPath = MANIFEST_PATH) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  return {
    ...manifest,
    fixtures: manifest.fixtures.map((entry) => ({
      ...entry,
      path: join(REPO_ROOT, entry.file),
    })),
  }
}

/** Keeps the entries named in `only`; fails on an unknown id. */
export function selectFixtures(fixtures, only) {
  if (only === undefined || only.length === 0) return fixtures
  const unknown = only.filter((id) => !fixtures.some((f) => f.id === id))
  if (unknown.length > 0) {
    throw new Error(`Unknown fixture id(s): ${unknown.join(', ')}`)
  }
  return fixtures.filter((f) => only.includes(f.id))
}

/** The fixture's default NETWORK_BACKGROUND_COLOR, uppercased. */
export function fixtureBackground(cx2) {
  for (const aspect of cx2) {
    const color =
      aspect.visualProperties?.[0]?.default?.network?.NETWORK_BACKGROUND_COLOR
    if (typeof color === 'string') return color.toUpperCase()
  }
  return DEFAULT_BACKGROUND
}

/**
 * Remote image URLs the fixtures name, each mapped to a committed copy
 * (repo-relative). Web captures serve the copy, so no capture reads the
 * network. The fixture keeps the URL: Desktop loads it, and an edit would
 * change the fixture hash and stale its Desktop baseline.
 */
export const LOCAL_IMAGES = {
  'https://raw.githubusercontent.com/cytoscape/cytoscape.js/master/documentation/img/cytoscape-logo.png':
    'test/fixtures/annotations/cytoscape-logo.png',
}

const CONTENT_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
}

/** XML namespace names are identifiers; no renderer fetches them. */
const isNamespace = (url) => url.startsWith('http://www.w3.org/')

/** The http(s) URLs in a fixture's text that a renderer would fetch. */
export function remoteUrls(text) {
  const urls = text.match(/https?:\/\/[^"'|\s\\<>)]+/g) ?? []
  return [...new Set(urls)].filter((url) => !isNamespace(url))
}

/**
 * Answers each LOCAL_IMAGES URL on `page` from its committed copy. The CORS
 * header matches what raw.githubusercontent.com sends.
 */
export async function routeLocalImages(page, images = LOCAL_IMAGES) {
  for (const [url, file] of Object.entries(images)) {
    const body = readFileSync(join(REPO_ROOT, file))
    const contentType =
      CONTENT_TYPES[file.split('.').pop().toLowerCase()] ??
      'application/octet-stream'
    await page.route(url, (route) =>
      route.fulfill({
        status: 200,
        contentType,
        headers: { 'access-control-allow-origin': '*' },
        body,
      }),
    )
  }
}

/**
 * `cx2` with an empty `visualProperties` aspect when it carries no style.
 *
 * Desktop draws a style-less file with its default style. Web binds such a
 * file to Minimal (`registerNetworkStyle.ts`, #1060). Parity compares the
 * renderers, not that product choice, so Web loads the file with an empty
 * style aspect: every property then takes the converter default, which
 * matches Desktop's default. A file that has a style is returned unchanged.
 */
export function withDefaultStyle(cx2) {
  const hasStyle = cx2.some(
    (aspect) =>
      Object.hasOwn(aspect, 'visualProperties') ||
      Object.hasOwn(aspect, 'cyWebVisualStyles'),
  )
  if (hasStyle) return cx2
  const style = {
    visualProperties: [{ default: { network: {}, node: {}, edge: {} } }],
  }
  const last = cx2[cx2.length - 1]
  // Keep `status` last, where CX2 puts it.
  return last !== undefined && Object.hasOwn(last, 'status')
    ? [...cx2.slice(0, -1), style, last]
    : [...cx2, style]
}

/** Splits a `a,b,c` option into ids. */
export const splitIds = (value) =>
  value === undefined
    ? []
    : value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
