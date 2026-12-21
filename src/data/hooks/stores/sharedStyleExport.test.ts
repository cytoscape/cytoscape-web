/**
 * #1060, phase 4: the CX2 a network is saved as does not change.
 *
 * For every valid CX2 fixture, the export of the CyNetwork straight from the
 * converter (what the app wrote before shared styles) is compared with the
 * export through the registry: the network bound as on import, and its style
 * read back with `resolveEffectiveStyle`, as every save path does now.
 *
 * Two kinds of file change on purpose, and are checked for that instead:
 * - a file with no style is bound to Minimal (SHARED_VISUAL_STYLES.md §3.2);
 * - a legacy file with several named styles is written back with the applied
 *   one only (§4).
 */
import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createCyNetworkFromCx2 } from '@/models/CxModel/impl'
import { exportCyNetworkToCx2 } from '@/models/CxModel/impl/exporter'
import { CyNetwork } from '@/models/CyNetworkModel'
import {
  FALLBACK_STYLE_ID,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import { bindStyleLike, bindStylesOfCyNetwork } from './registerNetworkStyle'
import { resolveEffectiveStyle, useVisualStyleStore } from './VisualStyleStore'

// The store writes through to IndexedDB; this test is about what it exports
vi.mock('@/data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/db')>()
  const mocked: Record<string, unknown> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (key.startsWith('put') || key.startsWith('delete')) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const FIXTURES = resolve(__dirname, '../../../../test/fixtures')

const collect = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return collect(path)
    }
    return name.endsWith('.valid.cx2') ? [path] : []
  })

const fixtures = collect(FIXTURES).map((path) => relative(FIXTURES, path))

const read = (fixture: string): CyNetwork =>
  createCyNetworkFromCx2(
    'net',
    JSON.parse(readFileSync(join(FIXTURES, fixture), 'utf8')),
  )

/** The network bound as on import, exported as every save path does now. */
const exportThroughRegistry = (networkId: string, cyNetwork: CyNetwork) => {
  const effective = resolveEffectiveStyle(networkId)
  expect(effective).toBeDefined()
  return exportCyNetworkToCx2({ ...cyNetwork, ...effective! })
}

/** A plain-data copy, so Maps and key order compare as the file would. */
const asJson = (cx2: unknown): unknown => JSON.parse(JSON.stringify(cx2))

const isMultiStyle = (cyNetwork: CyNetwork): boolean =>
  Object.keys(cyNetwork.visualStyleSet?.styles ?? {}).length > 1

describe('CX2 export through the shared-style registry', () => {
  beforeEach(() => {
    act(() => {
      useVisualStyleStore.getState().deleteAll()
    })
  })

  it('has fixtures to compare', () => {
    expect(fixtures.length).toBeGreaterThan(20)
  })

  it.each(fixtures)('%s exports as it did before', (fixture) => {
    const cyNetwork = read(fixture)
    act(() => {
      bindStylesOfCyNetwork('net', cyNetwork, { fromCx2: true })
    })

    if (cyNetwork.sourceHasStyle === false) {
      // No style in the file: the network uses Minimal
      expect(useVisualStyleStore.getState().bindings.net.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
      return
    }
    const viaRegistry = asJson(exportThroughRegistry('net', cyNetwork))
    if (isMultiStyle(cyNetwork)) {
      // Written back with the applied style only: the standard aspects match
      const direct = asJson(exportCyNetworkToCx2(cyNetwork)) as object[]
      const aspect = (cx2: object[], tag: string) =>
        cx2.find((entry) => Object.prototype.hasOwnProperty.call(entry, tag))
      for (const tag of ['visualProperties', 'nodeBypasses', 'edgeBypasses']) {
        expect(aspect(viaRegistry as object[], tag)).toEqual(
          aspect(direct, tag),
        )
      }
      return
    }
    expect(viaRegistry).toEqual(asJson(exportCyNetworkToCx2(cyNetwork)))
  })

  it('exports an edit made through another network on the same style', () => {
    const fixture = fixtures.find((f) =>
      f.endsWith('with-visual-style.valid.cx2'),
    )!
    const cyNetwork = read(fixture)
    act(() => {
      bindStylesOfCyNetwork('a', cyNetwork, { fromCx2: true })
      bindStyleLike('b', 'a', new Set())
      useVisualStyleStore
        .getState()
        .setDefault('a', VisualPropertyName.NodeBackgroundColor, '#ABCDEF')
    })

    // The id only selects the style; the data is the same network's
    const exported = exportThroughRegistry('b', cyNetwork) as object[]
    const visualProperties = exported.find((entry) =>
      Object.prototype.hasOwnProperty.call(entry, 'visualProperties'),
    ) as {
      visualProperties: Array<{ default: { node: Record<string, unknown> } }>
    }
    expect(
      visualProperties.visualProperties[0].default.node.NODE_BACKGROUND_COLOR,
    ).toBe('#ABCDEF')
  })

  it('exports a network merged into an identical style with that style', () => {
    const fixture = fixtures.find((f) =>
      f.endsWith('with-visual-style.valid.cx2'),
    )!
    const first = read(fixture)
    const second = read(fixture)
    act(() => {
      bindStylesOfCyNetwork('a', first, { fromCx2: true })
      useVisualStyleStore
        .getState()
        .renameStyle(
          useVisualStyleStore.getState().bindings.a.styleId,
          'Publication',
        )
      bindStylesOfCyNetwork('b', second, { fromCx2: true })
    })
    expect(useVisualStyleStore.getState().bindings.b.styleId).toBe(
      useVisualStyleStore.getState().bindings.a.styleId,
    )

    const viaRegistry = asJson(exportThroughRegistry('b', second)) as object[]
    const direct = asJson(exportCyNetworkToCx2(second)) as object[]
    // The style-name aspect, and its line in the metadata aspect
    const without = (cx2: object[]) =>
      cx2
        .filter(
          (entry) =>
            !Object.prototype.hasOwnProperty.call(entry, 'cyWebVisualStyles'),
        )
        .map((entry) =>
          Object.prototype.hasOwnProperty.call(entry, 'metaData')
            ? {
                metaData: (
                  entry as { metaData: Array<{ name: string }> }
                ).metaData.filter((item) => item.name !== 'cyWebVisualStyles'),
              }
            : entry,
        )
    // Identical but for the style's name, which the shared style carries
    expect(without(viaRegistry)).toEqual(without(direct))
    const named = viaRegistry.find((entry) =>
      Object.prototype.hasOwnProperty.call(entry, 'cyWebVisualStyles'),
    ) as { cyWebVisualStyles: Array<{ styles: Array<{ name: string }> }> }
    expect(JSON.stringify(named)).toContain('Publication')
  })

  describe('a style aspect this version cannot read', () => {
    const TAG = 'cyWebVisualStyles'
    const unreadable = {
      version: '2.0',
      activeStyleId: 'future',
      styles: [{ id: 'future', name: 'Future', visualProperties: {} }],
    }

    /** Networks with the same look; "Second" may carry the given aspect. */
    const network = (name: string, aspect?: unknown): CyNetwork =>
      createCyNetworkFromCx2(name, [
        { CXVersion: '2.0', hasFragments: false },
        { networkAttributes: [{ name }] },
        { nodes: [{ id: 1, x: 0, y: 0, v: {} }] },
        { edges: [] },
        {
          visualProperties: [
            {
              default: {
                network: {},
                edge: {},
                node: { NODE_BACKGROUND_COLOR: '#123456' },
              },
              nodeMapping: {},
              edgeMapping: {},
            },
          ],
        },
        ...(aspect === undefined ? [] : [{ [TAG]: [aspect] }]),
      ] as unknown as Parameters<typeof createCyNetworkFromCx2>[1])

    const store = () => useVisualStyleStore.getState()

    const bind = (cyNetwork: CyNetwork) =>
      act(() => {
        bindStylesOfCyNetwork(cyNetwork.network.id, cyNetwork, {
          fromCx2: true,
        })
      })

    const rename = (networkId: string, name: string) =>
      act(() => {
        store().renameStyle(store().bindings[networkId].styleId, name)
      })

    /** Every style aspect in the file `cyNetwork` is saved as. */
    const savedAspects = (cyNetwork: CyNetwork, savedName?: string) => {
      const cx2 = exportCyNetworkToCx2(
        { ...cyNetwork, ...resolveEffectiveStyle(cyNetwork.network.id)! },
        undefined,
        savedName,
      ) as Record<string, unknown[]>[]
      return cx2.filter((entry) => TAG in entry).map((entry) => entry[TAG])
    }

    it.each([undefined, 'Copy of Second'])(
      "survives a merge into another network's style (saved as %s)",
      (savedName) => {
        const second = network('Second', unreadable)
        bind(network('First'))
        bind(second)
        expect(store().bindings.Second.styleId).toBe(
          store().bindings.First.styleId,
        )
        expect(savedAspects(second, savedName)).toEqual([[unreadable]])
      },
    )

    it('survives a name that was already taken', () => {
      const second = network('Second', unreadable)
      bind(network('First'))
      act(() => {
        store().setDefault(
          'First',
          VisualPropertyName.NodeBackgroundColor,
          '#ABCDEF',
        )
      })
      rename('First', 'Second Style')
      bind(second)
      expect(store().styles[store().bindings.Second.styleId].name).toBe(
        'Second Style 2',
      )
      expect(savedAspects(second)).toEqual([[unreadable]])
    })

    it('survives renaming the style', () => {
      const second = network('Second', unreadable)
      bind(second)
      rename('Second', 'Publication')
      expect(savedAspects(second)).toEqual([[unreadable]])
    })

    it('is replaced when it is only an old copy this version can read', () => {
      const second = network('Second')
      bind(second)
      rename('Second', 'Publication')
      const stale = { ...unreadable, version: '1.0' }
      const saved = savedAspects({
        ...second,
        otherAspects: [{ [TAG]: [stale] }],
      })
      expect(saved).toHaveLength(1)
      expect(JSON.stringify(saved)).toContain('Publication')
      expect(JSON.stringify(saved)).not.toContain('Future')
    })
  })
})
