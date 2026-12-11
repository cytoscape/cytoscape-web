// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { validateCX2 } from '../../src/models/CxModel/impl/validator'
import { encodePng, createImage } from './diff-png.mjs'
import { findNetworkSuid, mergeById, pngSize } from './capture-desktop.mjs'
import { loadFixture, parseWebArgs } from './capture-web.mjs'
import {
  fixtureBackground,
  loadManifest,
  LOCAL_IMAGES,
  MANIFEST_PATH,
  remoteUrls,
  REPO_ROOT,
  routeLocalImages,
  withDefaultStyle,
} from './fixtures.mjs'
import { syntheticFixtures } from './build-fixtures.mjs'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

const manifest = loadManifest()
const readJson = (file: string): any =>
  JSON.parse(readFileSync(join(REPO_ROOT, file), 'utf8'))

describe('render-parity manifest', () => {
  it('lists the 18 starter fixtures with unique ids', () => {
    const ids = manifest.fixtures.map((f: any) => f.id)
    expect(ids).toHaveLength(18)
    expect(new Set(ids).size).toBe(18)
  })

  it('includes every annotation fixture and 10 render-parity fixtures', () => {
    const files = manifest.fixtures.map((f: any) => f.file)
    const annotations = files.filter((f: string) =>
      f.startsWith('test/fixtures/annotations/'),
    )
    const own = files.filter((f: string) =>
      f.startsWith('test/fixtures/render-parity/'),
    )
    expect(annotations).toHaveLength(8)
    expect(own).toHaveLength(10)
  })

  it('names files that exist', () => {
    for (const { file } of manifest.fixtures) {
      expect(existsSync(join(REPO_ROOT, file)), file).toBe(true)
    }
  })

  it('carries no private ids or NDEx references', () => {
    const text = readFileSync(MANIFEST_PATH, 'utf8')
    expect(text).not.toMatch(UUID)
    expect(text).not.toMatch(/ndexbio|\/Users\//i)
  })

  it('declares each fixture background as the fixture does', () => {
    for (const entry of manifest.fixtures) {
      expect(entry.background, entry.id).toBe(
        fixtureBackground(readJson(entry.file)),
      )
    }
  })
})

describe('render-parity fixtures', () => {
  it.each(manifest.fixtures.map((f: any) => [f.id, f.file]))(
    '%s passes validateCX2',
    (_id, file) => {
      const result = validateCX2(readJson(file as string))
      expect(result.errorMessage).toBeUndefined()
      expect(result.isValid).toBe(true)
    },
  )

  it('starter fixtures carry no private ids and no relative image URLs', () => {
    for (const { file } of manifest.fixtures) {
      if (!file.startsWith('test/fixtures/render-parity/')) continue
      const text = readFileSync(join(REPO_ROOT, file), 'utf8')
      expect(text, file).not.toMatch(UUID)
      expect(text, file).not.toMatch(/ndexbio|"demos\//i)
    }
  })

  it('commits the synthetic grids exactly as the builder writes them', () => {
    const synthetic = syntheticFixtures()
    expect(Object.keys(synthetic).sort()).toEqual([
      'edge-arrows-curves-bends',
      'gradient-positions',
      'node-shapes-borders',
      'zorder-background',
    ])
    for (const [id, cx2] of Object.entries(synthetic)) {
      const entry = manifest.fixtures.find((f: any) => f.id === id)
      expect(entry, id).toBeDefined()
      expect(readJson(entry.file)).toEqual(cx2)
    }
  })
})

describe('remote fixture images', () => {
  const fakePage = () => {
    const routes = new Map<string, (route: any) => unknown>()
    return {
      routes,
      route: async (url: string, handler: (route: any) => unknown) => {
        routes.set(url, handler)
      },
      addInitScript: async () => {},
      goto: async () => {
        throw new Error('stop at goto')
      },
    }
  }

  it('finds fetched URLs and skips XML namespace names', () => {
    const text = JSON.stringify([
      'type=Image|URL=https://example.org/a.png|x=1',
      "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>",
      'https://example.org/a.png',
    ])
    expect(remoteUrls(text)).toEqual(['https://example.org/a.png'])
  })

  it('maps every remote URL in a fixture to a committed file', () => {
    for (const { file } of manifest.fixtures) {
      const text = readFileSync(join(REPO_ROOT, file), 'utf8')
      for (const url of remoteUrls(text)) {
        const local = (LOCAL_IMAGES as Record<string, string>)[url]
        expect(local, `${file}: ${url}`).toBeDefined()
        expect(existsSync(join(REPO_ROOT, local)), local).toBe(true)
      }
    }
  })

  it('answers each mapped URL with the committed bytes', async () => {
    const page = fakePage()
    await routeLocalImages(page)
    expect([...page.routes.keys()]).toEqual(Object.keys(LOCAL_IMAGES))
    for (const [url, file] of Object.entries(LOCAL_IMAGES)) {
      let response: any
      await page.routes.get(url)!({
        fulfill: (r: any) => {
          response = r
        },
      })
      expect(response.status).toBe(200)
      expect(response.contentType).toBe('image/png')
      expect(response.headers['access-control-allow-origin']).toBe('*')
      expect(
        response.body.equals(readFileSync(join(REPO_ROOT, file as string))),
      ).toBe(true)
    }
  })

  it('loadFixture routes the images before it opens the app', async () => {
    const page = fakePage()
    await expect(loadFixture(page, '/', [])).rejects.toThrow('stop at goto')
    expect([...page.routes.keys()]).toEqual(Object.keys(LOCAL_IMAGES))
  })
})

describe('capture-desktop helpers', () => {
  it('finds the network SUID in each CyREST response shape', () => {
    expect(findNetworkSuid(52)).toBe(52)
    expect(findNetworkSuid({ networkSUID: 52 })).toBe(52)
    expect(findNetworkSuid({ networkSUID: [52] })).toBe(52)
    expect(findNetworkSuid([{ networkSUID: [52, 60] }])).toBe(52)
    expect(findNetworkSuid({ data: { networkSUID: 52 } })).toBe(52)
    expect(findNetworkSuid({ errors: ['boom'] })).toBeUndefined()
  })

  it('keeps other fixtures when a run captures only some', () => {
    const merged = mergeById(
      [
        { id: 'b', width: 1 },
        { id: 'a', width: 1 },
      ],
      [{ id: 'b', width: 2 }],
    )
    expect(merged).toEqual([
      { id: 'a', width: 1 },
      { id: 'b', width: 2 },
    ])
  })

  it('reads a PNG size from its header', () => {
    const png = encodePng(createImage(7, 3, [0, 0, 0, 255]))
    expect(pngSize(png)).toEqual({ width: 7, height: 3 })
    expect(() => pngSize(Buffer.from('not a png'))).toThrow()
  })
})

describe('capture-web arguments', () => {
  it('defaults to a build on port 5502 at scale 1', () => {
    const opts = parseWebArgs([])
    expect(opts.url).toBe('http://localhost:5502')
    expect(opts.startServer).toBe(true)
    expect(opts.build).toBe(true)
    expect(opts.out).toBe(resolve(REPO_ROOT, 'test-results/render-parity/web'))
  })

  it('reuses a running server and filters fixtures', () => {
    const opts = parseWebArgs(['--url', 'http://localhost:9', '--only', 'a,b'])
    expect(opts.startServer).toBe(false)
    expect(opts.only).toEqual(['a', 'b'])
  })
})

describe('withDefaultStyle', () => {
  // Since #1060 Web draws a style-less file with Minimal; Desktop's
  // baselines show its default. Every annotation fixture has no style.
  it('gives every style-less fixture an empty style aspect that validates', () => {
    const styleless = manifest.fixtures.filter(
      (entry: { file: string }) =>
        !readJson(entry.file).some(
          (a: object) => 'visualProperties' in a || 'cyWebVisualStyles' in a,
        ),
    )
    expect(styleless.length).toBeGreaterThan(0)
    for (const entry of styleless) {
      const styled = withDefaultStyle(readJson(entry.file))
      expect(styled.some((a: object) => 'visualProperties' in a)).toBe(true)
      expect(Object.keys(styled[styled.length - 1])).toEqual(['status'])
      expect(validateCX2(styled).isValid, entry.id).toBe(true)
    }
  })

  it('leaves a fixture that has a style unchanged', () => {
    const styled = manifest.fixtures.find((entry: { file: string }) =>
      readJson(entry.file).some((a: object) => 'visualProperties' in a),
    )
    const cx2 = readJson(styled.file)
    expect(withDefaultStyle(cx2)).toBe(cx2)
  })
})
