import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  deleteDb,
  getStyleBindingFromDb,
  initializeDb,
  putStyleBindingToDb,
} from '@/data/db'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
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
  bindMergedNetworkStyle,
  bindSavedCopy,
  bindToStyleOf,
  resolvePendingStyle,
  waitForStoredStyles,
  withBoundStyle,
} from './registerNetworkStyle'
import { getStyleUsage, useSharedStyleStore } from './SharedStyleStore'
import { resolveEffectiveStyle } from './VisualStyleStore'
import { useUndoStore } from './UndoStore'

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

  // Review on #1063: a merge whose first network was never opened
  // Review on #1069: edits are replayed on the style the network uses then, so
  // one recorded under its old style would change the new one, and with it
  // every other network using that
  describe('rebinding a network that has undo history', () => {
    const edit = {
      undoCommand: UndoCommandType.SET_DEFAULT_VP_VALUE,
      description: 'Set default',
      undoParams: ['a', BG, '#000000'],
      redoParams: ['a', BG, '#111111'],
    }
    const historyOf = (networkId: string) =>
      useUndoStore.getState().undoRedoStacks[networkId]
    const bind = (networkId: string, color: string) =>
      bindStylesOfCyNetwork(
        networkId,
        { visualStyle: colored(color) },
        { fromCx2: true },
      )

    beforeEach(() => {
      act(() => {
        bind('a', '#111111')
        bind('b', '#222222')
        useUndoStore
          .getState()
          .addStack('a', { undoStack: [edit], redoStack: [edit] })
      })
    })

    it('clears it when the network moves to a style another one uses', async () => {
      await db.putUndoRedoStackToDb('a', historyOf('a'))
      act(() => {
        bind('a', '#222222')
      })
      expect(store().bindings.a.styleId).toBe(store().bindings.b.styleId)
      expect(historyOf('a')).toEqual({ undoStack: [], redoStack: [] })
      await vi.waitFor(async () => {
        const stored = await db.getUndoRedoStackFromDb('a')
        expect(stored?.undoRedoStack.undoStack).toEqual([])
      })
    })

    it('clears it when the network gets a new style, Minimal or another network style', () => {
      const rebind = [
        () => bind('a', '#333333'),
        () => bindFallbackStyle('a'),
        () => bindToStyleOf('a', 'b', colored('#222222')),
      ]
      for (const move of rebind) {
        act(() => {
          bind('a', '#111111')
          useUndoStore
            .getState()
            .addStack('a', { undoStack: [edit], redoStack: [] })
          move()
        })
        expect(historyOf('a').undoStack).toEqual([])
      }
    })

    it('keeps it when the network keeps its style', () => {
      act(() => {
        bind('a', '#111111')
      })
      expect(historyOf('a')).toEqual({ undoStack: [edit], redoStack: [edit] })
    })

    it('keeps what a listener records in response', () => {
      const before = store().bindings.a.styleId
      const assigned = { ...edit, undoCommand: UndoCommandType.ASSIGN_STYLE }
      const unsubscribe = useSharedStyleStore.subscribe((now, prev) => {
        if (
          prev.bindings.a.styleId === before &&
          now.bindings.a.styleId !== before
        ) {
          useUndoStore.getState().setUndoStack('a', [assigned])
        }
      })
      try {
        act(() => {
          bind('a', '#222222')
        })
      } finally {
        unsubscribe()
      }
      expect(historyOf('a').undoStack).toEqual([assigned])
    })
  })

  describe('bindMergedNetworkStyle', () => {
    it('binds an unopened first source, and the merge shares its style', () => {
      const sourceStyle = VisualStyleImpl.setBypass(
        colored('#111111'),
        BG,
        ['n1'],
        '#FF0000',
      )
      act(() => {
        bindMergedNetworkStyle(
          'merged',
          'source',
          { visualStyle: sourceStyle },
          sourceStyle,
        )
      })
      const sourceStyleId = store().bindings.source.styleId
      expect(store().bindings.merged.styleId).toBe(sourceStyleId)
      // The source keeps its bypasses, the merge gets none
      expect(store().bindings.source.bypasses[BG]?.get('n1')).toBe('#FF0000')
      expect(store().bindings.merged.bypasses).toEqual({})

      // Opening the source later keeps that binding, even once edited
      act(() => {
        store().setDefault('merged', BG, '#222222')
        bindLoadedNetworkStyle('source', { visualStyle: sourceStyle })
      })
      expect(store().bindings.source.styleId).toBe(sourceStyleId)
    })

    it('shares a bound source style without touching its binding', () => {
      let sourceStyleId: string | undefined
      act(() => {
        sourceStyleId = bindStylesOfCyNetwork(
          'source',
          { visualStyle: colored('#111111') },
          { fromCx2: true },
        )
        bindMergedNetworkStyle(
          'merged',
          'source',
          undefined,
          colored('#999999'),
        )
      })
      expect(store().bindings.merged.styleId).toBe(sourceStyleId)
    })

    it('binds the merged style when there is no source style', () => {
      act(() => {
        bindMergedNetworkStyle('merged', 'gone', undefined, colored('#333333'))
      })
      expect(store().bindings.gone).toBeUndefined()
      expect(store().visualStyles.merged.nodeBackgroundColor.defaultValue).toBe(
        '#333333',
      )
    })
  })

  // Review on #1063: callers get the style the network was bound to
  // #1072: Open Workspace restores which style a network uses, but its bypasses
  // are in its CX2 until the network is opened
  describe('a pending binding', () => {
    const cx2 = {
      visualStyle: VisualStyleImpl.setBypass(
        colored('#111111'),
        BG,
        ['n1'],
        '#00FF00',
      ),
    }
    let shared = ''

    beforeEach(() => {
      act(() => {
        shared = store().createStyle('Shared', colored('#111111'))
        store().bindNetworkStyle('a')
        store().assignStyle('a', shared)
        store().bindPending('b', shared)
      })
    })

    it('keeps the style, edited since, and takes the bypasses of the CX2', () => {
      act(() => {
        store().setDefault('a', BG, '#222222')
        bindLoadedNetworkStyle('b', cx2)
      })
      expect(store().bindings.b.styleId).toBe(shared)
      expect('pending' in store().bindings.b).toBe(false)
      expect(store().visualStyles.b[BG].defaultValue).toBe('#222222')
      expect(store().visualStyles.b[BG].bypassMap.get('n1')).toBe('#00FF00')
      expect(
        Object.values(store().styles).filter((s) => s.kind === 'workspace'),
      ).toHaveLength(1)
    })

    it('is not exported before its bypasses are known', () => {
      expect(resolveEffectiveStyle('b')).toBeUndefined()
      act(() => resolvePendingStyle('b', cx2))
      const exported = resolveEffectiveStyle('b')!.visualStyle
      expect(exported[BG].bypassMap.get('n1')).toBe('#00FF00')
    })

    it('counts as a use of the style', () => {
      expect(getStyleUsage(store(), ['a', 'b'])[shared]).toBe(2)
    })

    it('stays pending when its style is deleted or replaced', () => {
      act(() => {
        store().deleteStyle(shared)
      })
      expect(store().bindings.b).toEqual({
        networkId: 'b',
        styleId: FALLBACK_STYLE_ID,
        bypasses: {},
        pending: true,
      })
      act(() => {
        bindLoadedNetworkStyle('b', cx2)
      })
      expect(store().bindings.b.styleId).toBe(FALLBACK_STYLE_ID)
      expect(store().visualStyles.b[BG].bypassMap.get('n1')).toBe('#00FF00')
    })

    it('is stored, and stored again once resolved', async () => {
      await vi.waitFor(async () => {
        expect((await getStyleBindingFromDb('b'))?.pending).toBe(true)
      })
      act(() => {
        bindLoadedNetworkStyle('b', cx2)
      })
      await vi.waitFor(async () => {
        const stored = await getStyleBindingFromDb('b')
        expect(stored?.pending).toBeUndefined()
        expect(stored?.bypasses[BG]?.get('n1')).toBe('#00FF00')
      })
    })

    // The merge does not open it, and it can change on NDEx until it is
    it('gives its style to a merge, and stays pending', () => {
      act(() => {
        bindMergedNetworkStyle('merged', 'b', cx2, colored('#333333'))
      })
      expect(store().bindings.merged).toEqual({
        networkId: 'merged',
        styleId: shared,
        bypasses: {},
      })
      expect(store().bindings.b.pending).toBe(true)
    })

    it('keeps the version it goes with, opened or moved to another style', () => {
      act(() => {
        store().bindPending('b', shared, 1000)
        bindLoadedNetworkStyle('b', cx2)
        store().assignStyle('b', FALLBACK_STYLE_ID)
      })
      expect(store().bindings.b.networkModified).toBe(1000)
      act(() => {
        store().noteNetworkSaved('b', 3000)
        // Never opened from a workspace: its summary has the version
        store().noteNetworkSaved('a', 3000)
      })
      expect(store().bindings.b.networkModified).toBe(3000)
      expect('networkModified' in store().bindings.a).toBe(false)
    })

    // Saving a local network gives it a new id on NDEx
    it('gives a copy saved to NDEx the style of its source', () => {
      act(() => {
        bindSavedCopy('copy', 'a')
        bindSavedCopy('orphan', 'unknown')
      })
      expect(store().bindings.copy).toMatchObject({
        styleId: shared,
        pending: true,
      })
      expect(store().bindings.orphan).toBeUndefined()
    })

    it('leaves other networks alone', () => {
      act(() => {
        resolvePendingStyle('a', cx2)
        resolvePendingStyle('unknown', cx2)
      })
      expect(store().visualStyles.a[BG].bypassMap.size).toBe(0)
      expect(store().bindings.unknown).toBeUndefined()
      let bound = true
      act(() => {
        bound =
          store().bindPending('__proto__', shared) ||
          store().bindPending('c', 'no-such-style')
      })
      expect(bound).toBe(false)
    })
  })

  describe('withBoundStyle', () => {
    it('returns Minimal for a CX2 that carried no style', () => {
      const read = {
        visualStyle: colored('#ABCDEF'),
        sourceHasStyle: false as const,
        other: 'kept',
      }
      act(() => {
        bindStylesOfCyNetwork('plain', read, { fromCx2: true })
      })
      const bound = withBoundStyle('plain', read)
      expect(bound.visualStyle.nodeBackgroundColor.defaultValue).toBe(
        store().styles[FALLBACK_STYLE_ID].visualStyle.nodeBackgroundColor
          .defaultValue,
      )
      expect(bound.visualStyleSet?.activeStyleId).toBe(FALLBACK_STYLE_ID)
      expect(bound.other).toBe('kept')
      // A detached copy, which the caller may change
      expect(Object.isFrozen(bound.visualStyle)).toBe(false)
    })

    it('returns an unbound network as it is', () => {
      const read = { visualStyle: colored('#ABCDEF') }
      expect(withBoundStyle('unbound', read)).toBe(read)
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
