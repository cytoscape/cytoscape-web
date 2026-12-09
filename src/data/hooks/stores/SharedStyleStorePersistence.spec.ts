import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  deleteDb,
  getAllSharedStylesFromDb,
  getAllStyleBindingsFromDb,
  getDb,
  getSharedStyleFromDb,
  getStyleBindingFromDb,
  initializeDb,
  putSharedStyleToDb,
  putStyleBindingToDb,
} from '../../db'
import {
  FALLBACK_STYLE_ID,
  IncomingStyle,
  SharedStyle,
  VisualPropertyName,
  VisualStyle,
} from '../../../models/VisualStyleModel'
import { createBuiltinStyles } from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { createVisualStyle } from '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { setHydrating } from './hydrationContext'
import { useSharedStyleStore } from './SharedStyleStore'

const BG = VisualPropertyName.NodeBackgroundColor

const red = (): VisualStyle =>
  VisualStyleImpl.setDefault(createVisualStyle(), BG, '#FF0000')

const fromCx2 = (
  visualStyle: VisualStyle,
  extra: Partial<IncomingStyle> = {},
): IncomingStyle => ({ visualStyle, fromCx2: true, ...extra })

/** The store as a freshly loaded page has it: built-ins, nothing read yet. */
const resetStore = (): void => {
  useSharedStyleStore.setState({
    styles: Object.fromEntries(createBuiltinStyles().map((s) => [s.id, s])),
    bindings: {},
    visualStyles: {},
    initialized: false,
  })
}

const store = () => useSharedStyleStore.getState()

/** Writes are fire-and-forget; wait until the database shows the result. */
const eventually = (assertion: () => Promise<void>) =>
  vi.waitFor(assertion, { timeout: 2000, interval: 10 })

describe('SharedStyleStore persistence', () => {
  beforeEach(async () => {
    await deleteDb()
    ;(window as any).debug = {}
    await initializeDb()
    resetStore()
  })

  afterEach(async () => {
    await closeDb()
  })

  it('writes new styles and bindings through', async () => {
    let styleId: string | undefined
    act(() => {
      styleId = store().bindNetworkStyle(
        'net-1',
        fromCx2(red(), { name: 'Red' }),
      )
      store().setBypass('net-1', BG, ['n1'], '#00FF00')
    })
    await eventually(async () => {
      expect((await getSharedStyleFromDb(styleId!))?.name).toBe('Red')
      const binding = await getStyleBindingFromDb('net-1')
      expect(binding?.styleId).toBe(styleId)
      expect(binding?.bypasses[BG]?.get('n1')).toBe('#00FF00')
    })
  })

  it('writes an edited shared style once, not per network', async () => {
    let styleId = ''
    act(() => {
      styleId = store().createStyle('Shared', red())
      store().bindNetworkStyle('a')
      store().bindNetworkStyle('b')
      store().assignStyle('a', styleId)
      store().assignStyle('b', styleId)
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      const stored = await getSharedStyleFromDb(styleId)
      expect(stored?.visualStyle[BG].defaultValue).toBe('#123456')
    })
    expect(await getAllSharedStylesFromDb()).toHaveLength(1)
  })

  it('stores a built-in only while it is edited', async () => {
    act(() => {
      store().bindNetworkStyle('a')
      store().setDefault('a', BG, '#123456')
    })
    await eventually(async () => {
      expect(await getSharedStyleFromDb(FALLBACK_STYLE_ID)).toBeDefined()
    })
    act(() => {
      store().resetBuiltinStyle(FALLBACK_STYLE_ID)
    })
    await eventually(async () => {
      expect(await getSharedStyleFromDb(FALLBACK_STYLE_ID)).toBeUndefined()
    })
  })

  it('deletes rows with the style and rewrites the moved bindings', async () => {
    let styleId = ''
    act(() => {
      styleId = store().createStyle('Doomed', red())
      store().bindNetworkStyle('a')
      store().assignStyle('a', styleId)
    })
    await eventually(async () => {
      expect((await getStyleBindingFromDb('a'))?.styleId).toBe(styleId)
    })
    act(() => {
      store().deleteStyle(styleId)
    })
    await eventually(async () => {
      expect(await getSharedStyleFromDb(styleId)).toBeUndefined()
      expect((await getStyleBindingFromDb('a'))?.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })
  })

  it('deletes the binding row when a network is unbound', async () => {
    act(() => {
      store().bindNetworkStyle('a')
    })
    await eventually(async () => {
      expect(await getStyleBindingFromDb('a')).toBeDefined()
    })
    act(() => {
      store().unbindNetwork('a')
    })
    await eventually(async () => {
      expect(await getStyleBindingFromDb('a')).toBeUndefined()
    })
  })

  it('writes nothing while another tab’s change is applied', async () => {
    setHydrating(true)
    try {
      act(() => {
        store().createStyle('Echo', red())
        store().bindNetworkStyle('a')
      })
    } finally {
      setHydrating(false)
    }
    // A later write is queued behind any the guarded calls could have made.
    act(() => {
      store().bindNetworkStyle('marker')
    })
    await eventually(async () => {
      expect(await getStyleBindingFromDb('marker')).toBeDefined()
    })
    expect(await getAllSharedStylesFromDb()).toEqual([])
    expect(await getStyleBindingFromDb('a')).toBeUndefined()
  })

  describe('hydrate', () => {
    const storedStyle = (
      overrides: Partial<SharedStyle> = {},
    ): SharedStyle => ({
      id: 'stored-1',
      name: 'Stored',
      kind: 'workspace',
      visualStyle: red(),
      createdAt: 5,
      ...overrides,
    })

    it('restores styles, bindings and projections', async () => {
      await putSharedStyleToDb(storedStyle())
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: 'stored-1',
        bypasses: { [BG]: new Map([['n1', '#00FF00']]) },
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().initialized).toBe(true)
      expect(store().styles['stored-1'].name).toBe('Stored')
      expect(store().visualStyles['net-1'][BG].defaultValue).toBe('#FF0000')
      expect(store().visualStyles['net-1'][BG].bypassMap.get('n1')).toBe(
        '#00FF00',
      )
    })

    it('restores an edited built-in, keeping its name', async () => {
      await putSharedStyleToDb(
        storedStyle({
          id: FALLBACK_STYLE_ID,
          kind: 'builtin',
          name: 'Renamed in a file',
        }),
      )
      await act(async () => {
        await store().hydrate()
      })
      const minimal = store().styles[FALLBACK_STYLE_ID]
      expect(minimal.name).toBe('Minimal')
      expect(minimal.visualStyle[BG].defaultValue).toBe('#FF0000')
    })

    it('keeps what changed in memory during the read', async () => {
      await putSharedStyleToDb(storedStyle({ name: 'From the database' }))
      act(() => {
        useSharedStyleStore.setState((state) => {
          state.styles['stored-1'] = storedStyle({ name: 'In memory' })
        })
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles['stored-1'].name).toBe('In memory')
    })

    it('moves a binding whose style is missing to the fallback', async () => {
      await putStyleBindingToDb({
        networkId: 'orphan',
        styleId: 'gone',
        bypasses: {},
      })
      await act(async () => {
        await store().hydrate()
      })
      expect(store().bindings.orphan.styleId).toBe(FALLBACK_STYLE_ID)
      await eventually(async () => {
        expect((await getStyleBindingFromDb('orphan'))?.styleId).toBe(
          FALLBACK_STYLE_ID,
        )
      })
    })

    it('skips unreadable rows', async () => {
      const db = await getDb()
      await db.cyStyles.put({ id: '__proto__', name: 'x' } as any)
      await db.cyStyleBindings.put({ id: 'net-1', styleId: 7 } as any)
      await putSharedStyleToDb(storedStyle())
      await act(async () => {
        await store().hydrate()
      })
      expect(Object.keys(store().styles)).toContain('stored-1')
      expect(Object.getPrototypeOf(store().styles)).toBe(Object.prototype)
      expect(store().bindings['net-1']).toBeUndefined()
      expect(await getAllStyleBindingsFromDb()).toEqual([])
    })

    it('runs once', async () => {
      await act(async () => {
        await store().hydrate()
      })
      await putSharedStyleToDb(storedStyle())
      await act(async () => {
        await store().hydrate()
      })
      expect(store().styles['stored-1']).toBeUndefined()
    })
  })

  describe('rows from another tab', () => {
    it('apply a style and re-project its networks without writing', async () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Shared', red())
        store().bindNetworkStyle('a')
        store().assignStyle('a', styleId)
      })
      const peerVersion: SharedStyle = {
        ...store().styles[styleId],
        visualStyle: VisualStyleImpl.setDefault(red(), BG, '#0000FF'),
      }
      act(() => {
        store().applyStoredStyle(styleId, peerVersion)
      })
      expect(store().visualStyles.a[BG].defaultValue).toBe('#0000FF')
      // The local row still has this tab's own last write.
      await eventually(async () => {
        expect(
          (await getSharedStyleFromDb(styleId))?.visualStyle[BG].defaultValue,
        ).toBe('#FF0000')
      })
    })

    it('treat a deleted built-in row as a reset', () => {
      act(() => {
        store().bindNetworkStyle('a')
        store().setDefault('a', BG, '#123456')
        store().applyStoredStyle(FALLBACK_STYLE_ID, undefined)
      })
      expect(store().visualStyles.a[BG].defaultValue).not.toBe('#123456')
    })

    it('move networks of a deleted workspace style to the fallback', () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Gone', red())
        store().bindNetworkStyle('a')
        store().assignStyle('a', styleId)
        store().applyStoredStyle(styleId, undefined)
      })
      expect(store().styles[styleId]).toBeUndefined()
      expect(store().bindings.a.styleId).toBe(FALLBACK_STYLE_ID)
    })

    it('apply and remove a binding', () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Shared', red())
        store().applyStoredBinding('peer-net', {
          networkId: 'peer-net',
          styleId,
          bypasses: {},
        })
      })
      expect(store().visualStyles['peer-net'][BG].defaultValue).toBe('#FF0000')
      act(() => {
        store().applyStoredBinding('peer-net', undefined)
      })
      expect(store().bindings['peer-net']).toBeUndefined()
      expect(store().visualStyles['peer-net']).toBeUndefined()
    })

    it('draw a binding to an unknown style with the fallback', () => {
      act(() => {
        store().applyStoredBinding('peer-net', {
          networkId: 'peer-net',
          styleId: 'not-here-yet',
          bypasses: {},
        })
      })
      expect(store().bindings['peer-net'].styleId).toBe(FALLBACK_STYLE_ID)
    })
  })
})
