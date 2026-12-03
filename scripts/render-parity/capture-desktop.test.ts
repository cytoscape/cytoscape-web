// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { captureFixture, parseDesktopArgs } from './capture-desktop.mjs'
import { createImage, encodePng } from './diff-png.mjs'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'capture-desktop-test-'))
  tempDirs.push(dir)
  const file = join(dir, 'sample.valid.cx2')
  writeFileSync(file, '[{"CXVersion":"2.0"},{"status":[{"success":true}]}]\n')
  return {
    dir,
    entry: {
      id: 'sample',
      file: 'test/fixtures/render-parity/sample.valid.cx2',
      path: file,
    },
  }
}

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  }
}

function bytesResponse(buf: Buffer, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () =>
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    text: async () => '',
  }
}

describe('captureFixture CyREST workflow', () => {
  it('loads via network/load file, sets current, fits, pads scale, waits for stable PNG, and cleans up created styles', async () => {
    const { dir, entry } = makeTempFixture()
    const pngPending = encodePng(createImage(10, 6, [255, 0, 0, 255]))
    const pngStable = encodePng(createImage(12, 8, [0, 128, 255, 255]))
    const calls: Array<{ method: string; path: string; body?: unknown }> = []
    let pngReads = 0
    let styles = ['default', 'Sample1']

    const mockFetch = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname + new URL(url).search
      const method = init?.method ?? 'GET'
      const body =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      calls.push({ method, path, body })

      if (method === 'GET' && path === '/v1/styles') {
        return jsonResponse([...styles])
      }
      if (method === 'POST' && path === '/v1/commands/network/load%20file') {
        styles = ['default', 'Sample1', 'new-Style-1']
        return jsonResponse({ data: { networks: [101], views: [202] } })
      }
      if (
        method === 'POST' &&
        (path === '/v1/commands/view/set%20current' ||
          path === '/v1/commands/view/fit%20content' ||
          path === '/v1/commands/view/update')
      ) {
        return jsonResponse({ data: {} })
      }
      if (method === 'GET' && path === '/v1/networks/101/views/202/network') {
        return jsonResponse([
          { visualProperty: 'NETWORK_CENTER_X_LOCATION', value: 120 },
          { visualProperty: 'NETWORK_CENTER_Y_LOCATION', value: 80 },
          { visualProperty: 'NETWORK_SCALE_FACTOR', value: 1.0 },
        ])
      }
      if (method === 'PUT' && path === '/v1/networks/101/views/202/network') {
        return jsonResponse({})
      }
      if (method === 'GET' && path === '/v1/networks/101/views/202.png?h=600') {
        pngReads++
        // First read still reflects pre-style frame; reads 2 & 3 settle identically.
        return bytesResponse(pngReads === 1 ? pngPending : pngStable)
      }
      if (method === 'DELETE' && path === '/v1/networks/101') {
        return jsonResponse({})
      }
      if (method === 'DELETE' && path === '/v1/styles/new-Style-1') {
        styles = styles.filter((s) => s !== 'new-Style-1')
        return jsonResponse({})
      }
      throw new Error(`Unexpected CyREST call: ${method} ${path}`)
    }

    const result = await captureFixture(
      entry,
      { height: 600, out: dir, keep: false, padScale: 0.72, settleMs: 0 },
      { fetch: mockFetch as typeof fetch, sleep: async () => {} },
    )

    expect(result.width).toBe(12)
    expect(result.height).toBe(8)
    expect(readFileSync(join(dir, 'sample.png')).equals(pngStable)).toBe(true)
    expect(pngReads).toBe(3)

    // Must load via synchronous command (not legacy POST /v1/networks?format=cx2)
    expect(calls).toContainEqual({
      method: 'POST',
      path: '/v1/commands/network/load%20file',
      body: { file: entry.path },
    })
    expect(calls).toContainEqual({
      method: 'POST',
      path: '/v1/commands/view/set%20current',
      body: { view: 'SUID:202' },
    })
    expect(calls).toContainEqual({
      method: 'POST',
      path: '/v1/commands/view/fit%20content',
      body: { view: 'SUID:202' },
    })
    expect(calls).toContainEqual({
      method: 'PUT',
      path: '/v1/networks/101/views/202/network',
      body: [{ visualProperty: 'NETWORK_SCALE_FACTOR', value: 0.72 }],
    })
    expect(calls).toContainEqual({
      method: 'POST',
      path: '/v1/commands/view/update',
      body: { view: 'SUID:202' },
    })
    expect(calls).toContainEqual({
      method: 'DELETE',
      path: '/v1/networks/101',
      body: undefined,
    })
    expect(calls).toContainEqual({
      method: 'DELETE',
      path: '/v1/styles/new-Style-1',
      body: undefined,
    })
    expect(styles).toEqual(['default', 'Sample1'])
  })

  it('deletes the network and created styles even when PNG export fails', async () => {
    const { dir, entry } = makeTempFixture()
    const deleted: string[] = []
    let styles = ['default']

    const mockFetch = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname + new URL(url).search
      const method = init?.method ?? 'GET'
      if (method === 'GET' && path === '/v1/styles')
        return jsonResponse([...styles])
      if (method === 'POST' && path === '/v1/commands/network/load%20file') {
        styles = ['default', 'leaked-style']
        return jsonResponse({ data: { networks: [7], views: [8] } })
      }
      if (method === 'POST' && path.startsWith('/v1/commands/view/')) {
        return jsonResponse({ data: {} })
      }
      if (method === 'GET' && path === '/v1/networks/7/views/8/network') {
        return jsonResponse([])
      }
      if (method === 'GET' && path.includes('.png')) {
        return {
          ok: false,
          status: 500,
          text: async () => 'export failed',
        }
      }
      if (method === 'DELETE') {
        deleted.push(path)
        return jsonResponse({})
      }
      throw new Error(`Unexpected call: ${method} ${path}`)
    }

    await expect(
      captureFixture(
        entry,
        { height: 600, out: dir, keep: false, padScale: 0.72, settleMs: 0 },
        { fetch: mockFetch as typeof fetch, sleep: async () => {} },
      ),
    ).rejects.toThrow(/500/)

    expect(deleted).toEqual(['/v1/networks/7', '/v1/styles/leaked-style'])
  })

  it('retries view/fit content once when Desktop still reports center (0, 0)', async () => {
    const { dir, entry } = makeTempFixture()
    const png = encodePng(createImage(10, 6, [10, 20, 30, 255]))
    let fitCalls = 0
    let scalePut: number | undefined

    const mockFetch = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname + new URL(url).search
      const method = init?.method ?? 'GET'
      if (method === 'GET' && path === '/v1/styles') return jsonResponse([])
      if (method === 'POST' && path === '/v1/commands/network/load%20file') {
        return jsonResponse({ data: { networks: [11], views: [22] } })
      }
      if (method === 'POST' && path === '/v1/commands/view/fit%20content') {
        fitCalls++
        return jsonResponse({ data: {} })
      }
      if (method === 'POST' && path.startsWith('/v1/commands/view/')) {
        return jsonResponse({ data: {} })
      }
      if (method === 'GET' && path === '/v1/networks/11/views/22/network') {
        return jsonResponse(
          fitCalls === 1
            ? [
                { visualProperty: 'NETWORK_CENTER_X_LOCATION', value: 0 },
                { visualProperty: 'NETWORK_CENTER_Y_LOCATION', value: 0 },
                { visualProperty: 'NETWORK_SCALE_FACTOR', value: 1.0 },
              ]
            : [
                { visualProperty: 'NETWORK_CENTER_X_LOCATION', value: 150 },
                { visualProperty: 'NETWORK_CENTER_Y_LOCATION', value: 90 },
                { visualProperty: 'NETWORK_SCALE_FACTOR', value: 2.0 },
              ],
        )
      }
      if (method === 'PUT' && path === '/v1/networks/11/views/22/network') {
        const body = JSON.parse(String(init?.body))
        scalePut = body[0]?.value
        return jsonResponse({})
      }
      if (method === 'GET' && path.includes('.png')) return bytesResponse(png)
      if (method === 'DELETE') return jsonResponse({})
      throw new Error(`Unexpected call: ${method} ${path}`)
    }

    await captureFixture(
      entry,
      { height: 600, out: dir, keep: false, padScale: 0.72, settleMs: 0 },
      { fetch: mockFetch as typeof fetch, sleep: async () => {} },
    )

    expect(fitCalls).toBe(2)
    expect(scalePut).toBeCloseTo(1.44)
  })

  it('throws when the Desktop PNG never stabilizes across maxAttempts', async () => {
    const { dir, entry } = makeTempFixture()
    let read = 0

    const mockFetch = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname + new URL(url).search
      const method = init?.method ?? 'GET'
      if (method === 'GET' && path === '/v1/styles') return jsonResponse([])
      if (method === 'POST' && path === '/v1/commands/network/load%20file') {
        return jsonResponse({ data: { networks: [3], views: [4] } })
      }
      if (method === 'POST' && path.startsWith('/v1/commands/view/')) {
        return jsonResponse({ data: {} })
      }
      if (method === 'GET' && path === '/v1/networks/3/views/4/network') {
        return jsonResponse([])
      }
      if (method === 'GET' && path.includes('.png')) {
        read++
        return bytesResponse(encodePng(createImage(4, 4, [read, 0, 0, 255])))
      }
      if (method === 'DELETE') return jsonResponse({})
      throw new Error(`Unexpected call: ${method} ${path}`)
    }

    await expect(
      captureFixture(
        entry,
        {
          height: 600,
          out: dir,
          keep: false,
          padScale: 0.72,
          settleMs: 0,
          maxAttempts: 3,
        },
        { fetch: mockFetch as typeof fetch, sleep: async () => {} },
      ),
    ).rejects.toThrow(/did not stabilize after 3 reads/)
  })
})

describe('parseDesktopArgs', () => {
  it('applies default pad-scale and settle-ms values', () => {
    const opts = parseDesktopArgs([])
    expect(opts.padScale).toBe(0.72)
    expect(opts.settleMs).toBe(250)
  })

  it('accepts valid custom pad-scale and settle-ms values', () => {
    const opts = parseDesktopArgs(['--pad-scale', '1', '--settle-ms', '0'])
    expect(opts.padScale).toBe(1)
    expect(opts.settleMs).toBe(0)
  })

  it('rejects out-of-range pad-scale and negative settle-ms', () => {
    expect(() => parseDesktopArgs(['--pad-scale', '0'])).toThrow(/--pad-scale/)
    expect(() => parseDesktopArgs(['--pad-scale', '-0.5'])).toThrow(
      /--pad-scale/,
    )
    expect(() => parseDesktopArgs(['--pad-scale', '1.1'])).toThrow(
      /--pad-scale/,
    )
    expect(() => parseDesktopArgs(['--settle-ms', '-1'])).toThrow(/--settle-ms/)
  })
})
