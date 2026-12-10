import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  deleteDb,
  getStyleBindingFromDb,
  initializeDb,
  putStyleBindingToDb,
} from '@/data/db'
import {
  FALLBACK_STYLE_ID,
  VisualPropertyName,
  VisualStyle,
  VisualStyleSet,
} from '@/models/VisualStyleModel'
import { createBuiltinStyles } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import * as db from '@/data/db'
import {
  bindFallbackStyle,
  bindStyleLike,
  bindStylesOfCyNetwork,
  bindLoadedNetworkStyle,
  bindToStyleOf,
  waitForStoredStyles,
} from './registerNetworkStyle'
import { useSharedStyleStore } from './SharedStyleStore'

const BG = VisualPropertyName.NodeBackgroundColor

const colored = (color: string): VisualStyle =>
  VisualStyleImpl.setDefault(createVisualStyle(), BG, color)

const store = () => useSharedStyleStore.getState()

const resetStore = (): void => {
  useSharedStyleStore.setState({
    styles: Object.fromEntries(createBuiltinStyles().map((s) => [s.id, s])),
    bindings: {},
    visualStyles: {},
    initialized: false,
  })
}

describe('registerNetworkStyle', () => {
  beforeEach(async () => {
    await deleteDb()
    ;(window as any).debug = {}
    await initializeDb()
    resetStore()
  })

  afterEach(async () => {
    await closeDb()
  })

  describe('bindStylesOfCyNetwork', () => {
    it('binds a single CX2 style, merging identical ones', () => {
      let a: string | undefined
      let b: string | undefined
      act(() => {
        a = bindStylesOfCyNetwork(
          'a',
          { visualStyle: colored('#111111') },
          { fromCx2: true },
        )
        b = bindStylesOfCyNetwork(
          'b',
          { visualStyle: colored('#111111') },
          { fromCx2: true },
        )
      })
      expect(b).toBe(a)
      expect(store().visualStyles.a[BG].defaultValue).toBe('#111111')
    })

    it('registers every inactive entry and binds the active one', () => {
      const withBypass = VisualStyleImpl.setBypass(
        colored('#111111'),
        BG,
        ['n1'],
        '#FF0000',
      )
      const set: VisualStyleSet = {
        activeStyleId: 'active',
        styles: {
          active: { id: 'active', name: 'Active', visualStyle: withBypass },
          other: {
            id: 'other',
            name: 'Other',
            visualStyle: colored('#222222'),
          },
        },
      }
      act(() => {
        bindStylesOfCyNetwork(
          'net',
          { visualStyle: withBypass, visualStyleSet: set },
          { fromCx2: true },
        )
      })
      expect(store().bindings.net.styleId).toBe('active')
      expect(store().styles.active.name).toBe('Active')
      expect(store().styles.other.name).toBe('Other')
      expect(store().visualStyles.net[BG].bypassMap.get('n1')).toBe('#FF0000')
      expect(store().styles.active.visualStyle[BG].bypassMap.size).toBe(0)
    })
  })

  // Review on #1063: the converter gives a CX2 with no style its default
  // style, which must not become a workspace style of its own
  describe('a CX2 source that carried no style', () => {
    it('binds to Minimal', () => {
      act(() => {
        bindStylesOfCyNetwork(
          'plain',
          { visualStyle: colored('#ABCDEF'), sourceHasStyle: false },
          { fromCx2: true },
        )
      })
      expect(store().bindings.plain.styleId).toBe(FALLBACK_STYLE_ID)
      expect(
        Object.values(store().styles).filter((s) => s.kind === 'workspace'),
      ).toEqual([])
    })

    it('binds to Minimal and keeps its bypasses', () => {
      act(() => {
        bindStylesOfCyNetwork(
          'plain',
          {
            visualStyle: VisualStyleImpl.setBypass(
              colored('#ABCDEF'),
              BG,
              ['n1'],
              '#FF0000',
            ),
            sourceHasStyle: false,
          },
          { fromCx2: true },
        )
      })
      expect(store().bindings.plain.styleId).toBe(FALLBACK_STYLE_ID)
      expect(store().bindings.plain.bypasses[BG]?.get('n1')).toBe('#FF0000')
    })
  })

  // Review on #1063: a Hierarchy Viewer subnetwork shares its root's style
  // even after that style was edited, when content no longer matches
  describe('bindToStyleOf', () => {
    it("shares the source's edited style, with its own bypasses", () => {
      let rootStyleId: string | undefined
      act(() => {
        rootStyleId = bindStylesOfCyNetwork(
          'root',
          { visualStyle: colored('#111111') },
          { fromCx2: true },
        )
        store().setDefault('root', BG, '#222222')
        bindToStyleOf(
          'sub',
          'root',
          VisualStyleImpl.setBypass(colored('#111111'), BG, ['n1'], '#FF0000'),
        )
      })
      expect(store().bindings.sub.styleId).toBe(rootStyleId)
      expect(store().bindings.sub.bypasses[BG]?.get('n1')).toBe('#FF0000')
      expect(store().bindings.root.bypasses).toEqual({})
    })

    it('binds the fetched style when the source has none', () => {
      act(() => {
        bindToStyleOf('sub', 'not-loaded', colored('#333333'))
      })
      expect(store().bindings.sub.styleId).not.toBe(FALLBACK_STYLE_ID)
    })
  })

  it('binds a style-less network to Minimal', () => {
    act(() => {
      bindFallbackStyle('sif')
    })
    expect(store().bindings.sif.styleId).toBe(FALLBACK_STYLE_ID)
  })

  describe('bindStyleLike', () => {
    it('shares the source style and keeps only kept bypasses', () => {
      act(() => {
        bindStylesOfCyNetwork(
          'src',
          {
            visualStyle: VisualStyleImpl.setBypass(
              colored('#111111'),
              BG,
              ['keep', 'drop'],
              '#FF0000',
            ),
          },
          { fromCx2: true },
        )
        bindStyleLike('copy', 'src', new Set(['keep']))
      })
      expect(store().bindings.copy.styleId).toBe(store().bindings.src.styleId)
      expect(store().bindings.copy.bypasses[BG]?.has('drop')).toBe(false)
    })

    it('falls back to Minimal when the source has no style', () => {
      act(() => {
        bindStyleLike('copy', 'not-loaded')
      })
      expect(store().bindings.copy.styleId).toBe(FALLBACK_STYLE_ID)
    })
  })

  describe('bindLoadedNetworkStyle', () => {
    it('waits for the boot read and keeps a stored binding', async () => {
      await putStyleBindingToDb({
        networkId: 'stored',
        styleId: 'preset-dark',
        bypasses: {},
      })
      // A deep link loads the network before the boot read has finished; the
      // network's CX2 says something else, but the stored binding is newer.
      const boot = store().hydrate()
      await act(async () => {
        await waitForStoredStyles()
        bindLoadedNetworkStyle('stored', { visualStyle: colored('#123456') })
        await boot
      })
      expect(store().bindings.stored.styleId).toBe('preset-dark')
      expect((await getStyleBindingFromDb('stored'))?.styleId).toBe(
        'preset-dark',
      )
    })

    it('binds an unbound network to the style it carries, merged', async () => {
      let first: string | undefined
      act(() => {
        first = bindStylesOfCyNetwork(
          'other',
          { visualStyle: colored('#123456') },
          { fromCx2: true },
        )
      })
      await act(async () => {
        await waitForStoredStyles()
        bindLoadedNetworkStyle('fetched', { visualStyle: colored('#123456') })
      })
      expect(store().bindings.fetched.styleId).toBe(first)
    })

    it('refuses an id that cannot key a record', async () => {
      await act(async () => {
        await waitForStoredStyles()
        bindLoadedNetworkStyle('constructor', {
          visualStyle: colored('#123456'),
        })
      })
      expect(Object.keys(store().bindings)).toEqual([])
    })
  })

  // Review on #1063: a loader must not bind over a binding it never read
  it('waitForStoredStyles reports a failed read', async () => {
    const read = vi
      .spyOn(db, 'getSharedStyleTablesFromDb')
      .mockRejectedValueOnce(new Error('read failed'))
    try {
      expect(await waitForStoredStyles()).toBe(false)
      expect(await waitForStoredStyles()).toBe(true)
    } finally {
      read.mockRestore()
    }
  })

  it('hydrate() shares one read between concurrent callers', async () => {
    const first = store().hydrate()
    const second = store().hydrate()
    expect(second).toBe(first)
    await act(async () => {
      await first
    })
    expect(store().initialized).toBe(true)
  })

  // Review on #1063: after a failed hydrate memory has no bindings, and a
  // removed network's stored binding must not come back with a later read
  describe('unbinding a network memory does not hold', () => {
    const stored = (networkId: string) =>
      putStyleBindingToDb({ networkId, styleId: 'preset-dark', bypasses: {} })

    it('unbindNetwork deletes the stored row', async () => {
      await stored('gone')
      act(() => {
        store().unbindNetwork('gone')
      })
      await vi.waitFor(async () => {
        expect(await getStyleBindingFromDb('gone')).toBeUndefined()
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().bindings.gone).toBeUndefined()
    })

    it('unbindNetworks and unbindAll delete the stored rows', async () => {
      await stored('x')
      await stored('y')
      await stored('z')
      act(() => {
        store().unbindNetworks(['x'])
      })
      await vi.waitFor(async () => {
        expect(await getStyleBindingFromDb('x')).toBeUndefined()
      })
      expect(await getStyleBindingFromDb('y')).toBeDefined()
      act(() => {
        store().unbindAll()
      })
      await vi.waitFor(async () => {
        expect(await getStyleBindingFromDb('y')).toBeUndefined()
        expect(await getStyleBindingFromDb('z')).toBeUndefined()
      })
    })

    it('unbindAll during a read keeps the read from restoring rows', async () => {
      await stored('y')
      const read = store().hydrate()
      act(() => {
        store().unbindAll()
      })
      await act(async () => {
        await read
      })
      expect(store().bindings).toEqual({})
    })
  })

  describe('unbindNetworks / unbindAll', () => {
    it('remove bindings, keep styles and delete the rows', async () => {
      let styleId: string | undefined
      act(() => {
        styleId = bindStylesOfCyNetwork(
          'a',
          { visualStyle: colored('#111111') },
          { fromCx2: true },
        )
        bindStyleLike('b', 'a')
        bindFallbackStyle('c')
      })
      await vi.waitFor(async () => {
        expect(await getStyleBindingFromDb('c')).toBeDefined()
      })
      act(() => {
        store().unbindNetworks(['a', 'b', 'missing'])
      })
      expect(Object.keys(store().bindings)).toEqual(['c'])
      expect(store().styles[styleId!]).toBeDefined()
      act(() => {
        store().unbindAll()
      })
      expect(store().bindings).toEqual({})
      expect(store().visualStyles).toEqual({})
      await vi.waitFor(async () => {
        expect(await getStyleBindingFromDb('c')).toBeUndefined()
        expect(await getStyleBindingFromDb('a')).toBeUndefined()
      })
    })
  })
})
