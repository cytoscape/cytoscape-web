import { act } from '@testing-library/react'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  DB_NAME,
  deleteDb,
  getAllSharedStylesFromDb,
  getAllStyleBindingsFromDb,
  getDb,
  getNetworkStyleFromDb,
  getSharedStyleFromDb,
  getStyleBindingFromDb,
  initializeDb,
  keepAppTablesThisSession,
  putSharedStyleToDb,
  putStyleBindingToDb,
  repairStyleBindingInDb,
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
import * as profileDb from '../../db/profileDb'
import {
  deleteProfileDb,
  readKeptStyles,
  saveKeptStyles,
} from '../../db/profileDb'
import { sharedStyleToRow } from '../../db/serialization/sharedStyleRows'
import { setHydrating } from './hydrationContext'
import { getStyleDependencies, useSharedStyleStore } from './SharedStyleStore'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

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
    await deleteProfileDb()
    ;(window as any).debug = {}
    await initializeDb()
    resetStore()
  })

  afterEach(async () => {
    await closeDb()
  })

  // A session held at v14 has no shared-style tables: a network's style goes
  // to its legacy row, which that session reads and the v17 upgrade migrates
  it('writes a network style to its legacy row in a session held at v14', async () => {
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      let styleId: string | undefined
      act(() => {
        styleId = store().bindNetworkStyle(
          'net-1',
          fromCx2(red(), { name: 'Red' }),
        )
        store().setBypass('net-1', BG, ['n1'], '#00FF00')
      })
      await eventually(async () => {
        const { visualStyle, visualStyleSet } =
          await getNetworkStyleFromDb('net-1')
        expect(visualStyleSet?.activeStyleId).toBe(styleId)
        expect(visualStyle[BG].defaultValue).toBe('#FF0000')
        expect(visualStyle[BG].bypassMap.get('n1')).toBe('#00FF00')
      })
      act(() => {
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        const { visualStyle } = await getNetworkStyleFromDb('net-1')
        expect(visualStyle[BG].defaultValue).toBe('#123456')
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  // #1072: a legacy row cannot say that the bypasses are not known, so the
  // upgrade would make it a binding without them. With no row, the network
  // takes its CX2 whole when it is opened.
  it('writes no legacy row for a network whose bypasses are not known', async () => {
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      const rows = async () =>
        (await getDb()).table('cyVisualStyles').toCollection().primaryKeys()
      act(() => {
        const styleId = store().createStyle('Shared', red())
        store().bindPending('copy', styleId)
        store().bindNetworkStyle('net-1')
        store().assignStyle('net-1', styleId)
        // Written for every network on the style
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        const { visualStyle } = await getNetworkStyleFromDb('net-1')
        expect(visualStyle[BG].defaultValue).toBe('#123456')
      })
      expect(await rows()).toEqual(['net-1'])

      act(() => {
        store().resolvePendingBinding('copy', {})
      })
      await eventually(async () => {
        expect(await rows()).toEqual(['copy', 'net-1'])
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  // Review on #1106: the legacy rows belong to the networks, so removing them
  // all would take the edit of a preset along
  it('keeps an edited preset of a session held at v14 for the next start', async () => {
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      act(() => {
        store().bindNetworkStyle('net-1')
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        expect(await readKeptStyles()).toHaveLength(1)
      })
      act(() => {
        store().unbindAll()
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }

    // The next start, which finishes the upgrade
    await initializeDb()
    resetStore()
    await store().hydrate()

    expect(store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue).toBe(
      '#123456',
    )
    expect(await readKeptStyles()).toEqual([])
  }, 5000)

  it('shows the edited preset again when the next start is held at v14 too', async () => {
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      act(() => {
        store().bindNetworkStyle('net-1')
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        expect(await readKeptStyles()).toHaveLength(1)
      })

      resetStore()
      await store().hydrate()

      expect(
        store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
      ).toBe('#123456')
      // Still kept: this session has no table to put it in either
      expect(await readKeptStyles()).toHaveLength(1)
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  // The profile database failing is what holds a session at v14
  it('starts a session held at v14 whose kept presets cannot be read', async () => {
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    const read = vi
      .spyOn(profileDb, 'readKeptStyles')
      .mockRejectedValue(new Error('no profile database'))
    try {
      await initializeDb()
      await store().hydrate()
      expect(store().initialized).toBe(true)
    } finally {
      read.mockRestore()
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  it('drops the kept edit of a preset that is reset in a session held at v14', async () => {
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      act(() => {
        store().bindNetworkStyle('net-1')
        store().setDefault('net-1', BG, '#123456')
      })
      await eventually(async () => {
        expect(await readKeptStyles()).toHaveLength(1)
      })
      act(() => {
        store().resetBuiltinStyle(FALLBACK_STYLE_ID)
      })
      await eventually(async () => {
        expect(await readKeptStyles()).toEqual([])
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

  it('deleteAllButFavorites empties the legacy tables and the kept presets of a session held at v14', async () => {
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      act(() => {
        store().bindNetworkStyle('net-1')
        store().setDefault('net-1', BG, '#123456')
      })
      const legacyRows = async () =>
        await (await getDb()).table('cyVisualStyles').count()
      await eventually(async () => {
        expect(await readKeptStyles()).toHaveLength(1)
        expect(await legacyRows()).toBe(1)
      })
      act(() => {
        store().deleteAllButFavorites()
      })
      await eventually(async () => {
        expect(await readKeptStyles()).toEqual([])
        expect(await legacyRows()).toBe(0)
      })
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  }, 5000)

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

  // #1155
  it('stores a changed dependency, of a built-in too, and reads it back', async () => {
    let styleId = ''
    act(() => {
      styleId = store().createStyle('Mine', red())
      store().bindNetworkStyle('a')
      store().bindNetworkStyle('b')
      store().assignStyle('a', styleId)
      store().setStyleDependencies('a', { nodeSizeLocked: true })
      store().setStyleDependencies('b', { arrowColorMatchesEdge: true })
    })
    await eventually(async () => {
      expect(
        (await getSharedStyleFromDb(styleId))?.dependencies.nodeSizeLocked,
      ).toBe(true)
      expect(await getSharedStyleFromDb(FALLBACK_STYLE_ID)).toBeDefined()
      expect(await getAllStyleBindingsFromDb()).toHaveLength(2)
    })

    resetStore()
    await act(() => store().hydrate())
    expect(getStyleDependencies(store(), 'a')).toEqual({
      ...DEFAULT_STYLE_DEPENDENCIES,
      nodeSizeLocked: true,
    })
    expect(getStyleDependencies(store(), 'b')).toEqual({
      ...DEFAULT_STYLE_DEPENDENCIES,
      arrowColorMatchesEdge: true,
    })

    // Turned off again, the preset is as shipped: no row
    act(() =>
      store().setStyleDependencies('b', { arrowColorMatchesEdge: false }),
    )
    await eventually(async () => {
      expect(await getSharedStyleFromDb(FALLBACK_STYLE_ID)).toBeUndefined()
    })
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

  // #1070: a flag on the row, so nothing moves between databases
  describe('favorites', () => {
    it('are stored in the style row, with later edits and renames', async () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Mine', red())
        store().setFavorite(styleId, true)
        store().renameStyle(styleId, 'Renamed')
      })
      await eventually(async () => {
        const stored = await getSharedStyleFromDb(styleId)
        expect(stored?.favorite).toBe(true)
        expect(stored?.name).toBe('Renamed')
      })

      act(() => {
        store().setFavorite(styleId, false)
      })
      await eventually(async () => {
        const stored = await getSharedStyleFromDb(styleId)
        expect(stored).toBeDefined()
        expect(stored?.favorite).toBeUndefined()
      })
    })

    it('keep their carried-over marker through edits, until unmarked', async () => {
      let styleId = ''
      act(() => {
        styleId = store().createStyle('Mine', red())
      })
      await eventually(async () => {
        expect(await getSharedStyleFromDb(styleId)).toBeDefined()
      })
      const db = await getDb()
      await db.cyStyles.update(styleId, { favorite: true, carriedOver: true })

      act(() => {
        store().renameStyle(styleId, 'Renamed')
      })
      await eventually(async () => {
        const stored = await getSharedStyleFromDb(styleId)
        expect(stored?.name).toBe('Renamed')
        expect(stored?.carriedOver).toBe(true)
      })

      act(() => {
        store().applyStoredStyle(styleId, {
          ...store().styles[styleId],
          favorite: true,
          carriedOver: true,
        })
        store().setFavorite(styleId, false)
      })
      await eventually(async () => {
        expect((await getSharedStyleFromDb(styleId))?.favorite).toBeUndefined()
      })
      expect('carriedOver' in (await db.cyStyles.get(styleId))!).toBe(false)
    })

    // Another tab's change is in the database before this tab hears of it
    // (review on #1106)
    describe('changed while this tab is behind another', () => {
      let styleId = ''
      beforeEach(async () => {
        act(() => {
          styleId = store().createStyle('Mine', red())
          store().bindNetworkStyle('a')
          store().assignStyle('a', styleId)
        })
        await eventually(async () => {
          expect(await getSharedStyleFromDb(styleId)).toBeDefined()
        })
      })

      it('do not undo its edit of the style', async () => {
        const db = await getDb()
        await db.cyStyles.update(styleId, { name: 'Renamed there' })

        act(() => {
          store().setFavorite(styleId, true)
        })

        await eventually(async () => {
          const stored = await getSharedStyleFromDb(styleId)
          expect(stored?.favorite).toBe(true)
          expect(stored?.name).toBe('Renamed there')
        })
      })

      it('stay favorites when this tab edits the style', async () => {
        const db = await getDb()
        await db.cyStyles.update(styleId, { favorite: true })

        act(() => {
          store().setDefault('a', BG, '#123456')
        })

        await eventually(async () => {
          const stored = await getSharedStyleFromDb(styleId)
          expect(stored?.visualStyle[BG].defaultValue).toBe('#123456')
          expect(stored?.favorite).toBe(true)
        })
      })
    })

    // That session has no table for the flag, so it would be lost
    it('cannot be changed in a session held at v14', async () => {
      await closeDb()
      await Dexie.delete(DB_NAME)
      await keepAppTablesThisSession(true)
      try {
        await initializeDb()
        let styleId = ''
        let changed = true
        act(() => {
          styleId = store().createStyle('Mine', red())
          changed = store().setFavorite(styleId, true)
        })
        expect(changed).toBe(false)
        expect(store().styles[styleId].favorite).toBeUndefined()
      } finally {
        await closeDb()
        await keepAppTablesThisSession(false)
      }
    }, 5000)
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

  // A subscriber runs synchronously inside createStyle's set(); a style:created
  // listener that renames or deletes the style writes before createStyle does,
  // and the original row must not overwrite that (review on #1067).
  describe('a listener that changes a style as it is created', () => {
    const onCreated = (act_: (styleId: string) => void) =>
      useSharedStyleStore.subscribe((now, before) => {
        for (const id of Object.keys(now.styles)) {
          if (!(id in before.styles)) act_(id)
        }
      })

    it('keeps the rename it made', async () => {
      const unsubscribe = onCreated((id) =>
        store().renameStyle(id, 'Renamed by a listener'),
      )
      let styleId = ''
      try {
        act(() => {
          styleId = store().createStyle('Original', red())
        })
      } finally {
        unsubscribe()
      }
      act(() => {
        store().bindNetworkStyle('marker')
      })
      await eventually(async () => {
        expect(await getStyleBindingFromDb('marker')).toBeDefined()
      })
      expect((await getSharedStyleFromDb(styleId))?.name).toBe(
        'Renamed by a listener',
      )
    })

    it('does not put back a style it deleted', async () => {
      const unsubscribe = onCreated((id) => store().deleteStyle(id))
      let styleId = ''
      try {
        act(() => {
          styleId = store().createStyle('Doomed', red())
        })
      } finally {
        unsubscribe()
      }
      act(() => {
        store().bindNetworkStyle('marker')
      })
      await eventually(async () => {
        expect(await getStyleBindingFromDb('marker')).toBeDefined()
      })
      expect(store().styles[styleId]).toBeUndefined()
      expect(await getSharedStyleFromDb(styleId)).toBeUndefined()
    })
  })

  describe('hydrate', () => {
    const storedStyle = (
      overrides: Partial<SharedStyle> = {},
    ): SharedStyle => ({
      id: 'stored-1',
      name: 'Stored',
      kind: 'workspace',
      dependencies: DEFAULT_STYLE_DEPENDENCIES,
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

    // Review on #1062: changes made while the tables were being read must not
    // be undone by the rows, which are older.
    describe('changes made during the read', () => {
      it('keep a built-in reset', async () => {
        await putSharedStyleToDb(
          storedStyle({ id: FALLBACK_STYLE_ID, kind: 'builtin', name: 'x' }),
        )
        const original =
          store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().resetBuiltinStyle(FALLBACK_STYLE_ID)
        })
        await act(async () => {
          await reading
        })
        expect(
          store().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
        ).toBe(original)
      })

      it('keep a style deletion', async () => {
        let styleId = ''
        act(() => {
          styleId = store().createStyle('Doomed', red())
        })
        await eventually(async () => {
          expect(await getSharedStyleFromDb(styleId)).toBeDefined()
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().deleteStyle(styleId)
        })
        await act(async () => {
          await reading
        })
        expect(store().styles[styleId]).toBeUndefined()
      })

      it('keep an unbind', async () => {
        act(() => {
          store().bindNetworkStyle('a')
        })
        await eventually(async () => {
          expect(await getStyleBindingFromDb('a')).toBeDefined()
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().unbindNetwork('a')
        })
        await act(async () => {
          await reading
        })
        expect(store().bindings.a).toBeUndefined()
      })

      // Review on #1062: bound and unbound again during the read, the network
      // has no binding before or after, so identity alone missed it.
      it('keep a network bound and unbound again', async () => {
        await putStyleBindingToDb({
          networkId: 'n',
          styleId: FALLBACK_STYLE_ID,
          bypasses: {},
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().bindNetworkStyle('n')
          store().unbindNetwork('n')
        })
        await act(async () => {
          await reading
        })
        expect(store().bindings.n).toBeUndefined()
        expect(store().visualStyles.n).toBeUndefined()
      })

      it('keep what deleteAllButFavorites removed, and read the favorites', async () => {
        await putSharedStyleToDb(storedStyle())
        await putSharedStyleToDb(storedStyle({ id: 'fav', favorite: true }))
        await putStyleBindingToDb({
          networkId: 'net-1',
          styleId: 'stored-1',
          bypasses: {},
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().deleteAllButFavorites()
        })
        await act(async () => {
          await reading
        })
        expect(store().styles['stored-1']).toBeUndefined()
        expect(store().styles.fav).toBeDefined()
        expect(store().bindings['net-1']).toBeUndefined()
      })

      // Review on #1151: unmarked, the favorite would be saved with the new
      // workspace even when no network uses it
      it('mark a favorite read before deleteAllButFavorites as carried over', async () => {
        await putSharedStyleToDb(storedStyle())
        await putSharedStyleToDb(storedStyle({ id: 'fav', favorite: true }))
        // Hold the rows as they were before the clear
        const db = await getDb()
        const transaction = db.transaction.bind(db) as any
        let rowsRead = (): void => {}
        const read = new Promise<void>((resolve) => (rowsRead = resolve))
        let release = (): void => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        const spy = vi.spyOn(db, 'transaction').mockImplementation((async (
          ...args: unknown[]
        ) => {
          const result = await transaction(...args)
          if (args[0] === 'r') {
            rowsRead()
            await held
          }
          return result
        }) as any)
        try {
          const reading = store().hydrate()
          await read
          act(() => {
            store().deleteAllButFavorites()
          })
          release()
          await act(async () => {
            await reading
          })
        } finally {
          spy.mockRestore()
        }
        expect(store().styles['stored-1']).toBeUndefined()
        expect(store().styles.fav?.carriedOver).toBe(true)
      })

      it('keep everything deleteAll removed', async () => {
        await putSharedStyleToDb(storedStyle())
        await putStyleBindingToDb({
          networkId: 'net-1',
          styleId: 'stored-1',
          bypasses: {},
        })
        let reading: Promise<void> | undefined
        act(() => {
          reading = store().hydrate()
          store().deleteAll()
        })
        await act(async () => {
          await reading
        })
        expect(store().styles['stored-1']).toBeUndefined()
        expect(store().bindings['net-1']).toBeUndefined()
        expect(store().initialized).toBe(true)
      })
    })

    // Review on #1062: a network bound before the read kept its projection of
    // the original built-in after the stored edited one replaced it.
    it('re-projects networks already bound to a built-in it replaces', async () => {
      act(() => {
        store().bindNetworkStyle('a')
      })
      const db = await getDb()
      await db.cyStyles.put(
        sharedStyleToRow(
          storedStyle({ id: FALLBACK_STYLE_ID, kind: 'builtin', name: 'x' }),
        ),
      )
      await act(async () => {
        await store().hydrate()
      })
      expect(store().visualStyles.a[BG].defaultValue).toBe('#FF0000')
    })

    // The tab closed after Open Workspace deleted the database
    it('restores the styles an interrupted Open Workspace left behind', async () => {
      const mine: SharedStyle = {
        id: 'mine',
        name: 'Mine',
        kind: 'workspace',
        dependencies: DEFAULT_STYLE_DEPENDENCIES,
        visualStyle: red(),
        createdAt: 1,
        favorite: true,
      }
      await saveKeptStyles([mine])

      await act(async () => {
        await store().hydrate()
      })

      expect(store().styles.mine?.favorite).toBe(true)
      expect((await getSharedStyleFromDb('mine'))?.name).toBe('Mine')
      expect(await readKeptStyles()).toEqual([])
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

  // Review on #1062: the repair of an orphaned binding must not overwrite a
  // binding or style another tab wrote after the orphan was found.
  describe('repairStyleBindingInDb', () => {
    it('repairs a binding that still names a style with no row', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'gone',
        bypasses: {},
      })
      expect(await repairStyleBindingInDb('n', 'gone', FALLBACK_STYLE_ID)).toBe(
        true,
      )
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })

    it('leaves a binding another tab has rebound', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'other',
        bypasses: {},
      })
      expect(await repairStyleBindingInDb('n', 'gone', FALLBACK_STYLE_ID)).toBe(
        false,
      )
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe('other')
    })

    it('leaves a binding whose style has been written since', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'late',
        bypasses: {},
      })
      await putSharedStyleToDb({
        id: 'late',
        name: 'Late',
        kind: 'workspace',
        dependencies: DEFAULT_STYLE_DEPENDENCIES,
        createdAt: 1,
        visualStyle: red(),
      })
      expect(await repairStyleBindingInDb('n', 'late', FALLBACK_STYLE_ID)).toBe(
        false,
      )
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe('late')
    })

    it('repairs a binding whose style row is unreadable', async () => {
      await putStyleBindingToDb({
        networkId: 'n',
        styleId: 'corrupt',
        bypasses: {},
      })
      const db = await getDb()
      await db.cyStyles.put({ id: 'corrupt', name: 'x' } as any)
      expect(
        await repairStyleBindingInDb('n', 'corrupt', FALLBACK_STYLE_ID),
      ).toBe(true)
      expect((await getStyleBindingFromDb('n'))?.styleId).toBe(
        FALLBACK_STYLE_ID,
      )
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

    // Review on #1062: same rule as hydrate().
    it('keep a built-in’s name whatever its row says', () => {
      act(() => {
        store().applyStoredStyle(FALLBACK_STYLE_ID, {
          id: FALLBACK_STYLE_ID,
          name: 'Renamed in a file',
          kind: 'builtin',
          dependencies: DEFAULT_STYLE_DEPENDENCIES,
          createdAt: 0,
          visualStyle: red(),
        })
      })
      const minimal = store().styles[FALLBACK_STYLE_ID]
      expect(minimal.name).toBe('Minimal')
      expect(minimal.visualStyle[BG].defaultValue).toBe('#FF0000')
    })

    // Review on #1062: a binding waiting for its style is drawn with the
    // fallback, so it must follow the fallback's changes.
    it('redraw a binding waiting for its style when the fallback changes', () => {
      act(() => {
        store().applyStoredBinding('waiting', {
          networkId: 'waiting',
          styleId: 'not-here-yet',
          bypasses: {},
        })
        store().bindNetworkStyle('on-minimal')
        store().setDefault('on-minimal', BG, '#ABCDEF')
      })
      expect(store().visualStyles.waiting[BG].defaultValue).toBe('#ABCDEF')
      expect(store().bindings.waiting.styleId).toBe('not-here-yet')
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

    // Review on #1062: the binding kept the fallback's id, so the style
    // arriving in a later batch found no binding to re-project.
    it('keep a binding to a style that has not arrived, drawn with the fallback', () => {
      act(() => {
        store().applyStoredBinding('peer-net', {
          networkId: 'peer-net',
          styleId: 'not-here-yet',
          bypasses: {},
        })
      })
      expect(store().bindings['peer-net'].styleId).toBe('not-here-yet')
      expect(store().visualStyles['peer-net']).toBe(
        store().styles[FALLBACK_STYLE_ID].visualStyle,
      )
      act(() => {
        store().applyStoredStyle('not-here-yet', {
          id: 'not-here-yet',
          name: 'Late',
          kind: 'workspace',
          dependencies: DEFAULT_STYLE_DEPENDENCIES,
          createdAt: 1,
          visualStyle: red(),
        })
      })
      expect(store().visualStyles['peer-net'][BG].defaultValue).toBe('#FF0000')
    })
  })
})
