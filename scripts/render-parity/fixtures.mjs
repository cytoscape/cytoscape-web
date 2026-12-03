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

/** Splits a `a,b,c` option into ids. */
export const splitIds = (value) =>
  value === undefined
    ? []
    : value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
