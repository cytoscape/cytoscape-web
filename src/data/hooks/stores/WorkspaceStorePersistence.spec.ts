import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  deleteDb,
  getDb,
  getWorkspaceFromDb,
  initializeDb,
  putWorkspaceToDb,
} from '@/data/db'
import {
  createNdexWorkspace,
  updateNdexWorkspace,
} from '@/data/external-api/ndex'
import { clearWorkspace } from '@/data/hooks/clearWorkspace'
import { useSaveWorkspace } from '@/data/hooks/useSaveWorkspaceToNDEx'
import type { Workspace } from '@/models/WorkspaceModel'
import {
  createWorkspace,
  DEF_WORKSPACE_NAME,
} from '@/models/WorkspaceModel/impl/workspaceImpl'
import { setHydrating } from './hydrationContext'
import { setStartupWorkspace, useWorkspaceStore } from './WorkspaceStore'

vi.mock('@/data/external-api/ndex', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('@/data/external-api/ndex')),
  createNdexWorkspace: vi.fn(),
  updateNdexWorkspace: vi.fn(),
}))

// Needs a router, and no network is saved here
vi.mock('@/data/hooks/useSaveCyNetworkCopyToNDEx', () => ({
  useSaveCyNetworkCopyToNDEx: () => vi.fn(),
}))

const OLD_ID = 'm-old'
const CREATED = new Date('2026-01-01')

const store = () => useWorkspaceStore.getState()
const storedRows = async (): Promise<Workspace[]> =>
  await (await getDb()).workspace.toArray()

/** Store writes are fire-and-forget; wait until the database shows them. */
const eventually = (assertion: () => Promise<void>) =>
  vi.waitFor(assertion, { timeout: 900, interval: 10 })

/** Every write issued so far has finished: transactions run in order. */
const settled = async () => {
  const db = await getDb()
  await db.transaction('rw', db.workspace, () => db.workspace.count())
}

/** What another tab leaves in the database, without touching this store. */
const otherTabWrites = async (rows: Workspace[]) => {
  const db = await getDb()
  await db.transaction('rw', db.workspace, async () => {
    await db.workspace.clear()
    await db.workspace.bulkPut(rows)
  })
}

describe('WorkspaceStore persistence', () => {
  let original: Workspace

  beforeEach(async () => {
    vi.clearAllMocks()
    await deleteDb()
    await initializeDb()
    original = {
      ...createWorkspace(),
      id: OLD_ID,
      creationTime: CREATED,
      networkIds: ['n1'],
    }
    // As publishWorkspace does at boot, with a row that is already stored
    await putWorkspaceToDb(original)
    setHydrating(true)
    act(() => store().set(original))
    setHydrating(false)
  })

  afterEach(async () => {
    await settled()
    await closeDb()
  })

  // Boot reads the row with the lowest id, so both orders matter
  describe.each([
    ['lower', 'a-new'],
    ['higher', 'z-new'],
  ])('when the new id sorts %s than the old one', (_label, newId) => {
    const save = async (overwrite: boolean) => {
      vi.mocked(createNdexWorkspace).mockResolvedValue({ uuid: newId } as any)
      vi.mocked(updateNdexWorkspace).mockResolvedValue(undefined as any)
      const { result } = renderHook(() => useSaveWorkspace())
      await act(async () => {
        await result.current(
          'token',
          [],
          {},
          new Map(),
          {},
          {},
          {},
          {},
          {},
          {},
          overwrite,
          'Saved',
          OLD_ID,
          overwrite ? newId : undefined,
        )
      })
    }

    it.each([
      ['Save Workspace As', false],
      ['saving over another NDEx workspace', true],
    ])('%s leaves only the saved workspace', async (_action, overwrite) => {
      await save(overwrite)
      await settled()

      expect(await getWorkspaceFromDb()).toMatchObject({
        id: newId,
        name: 'Saved',
        isRemote: true,
        networkIds: ['n1'],
      })
      expect(await storedRows()).toHaveLength(1)
    })
  })

  it('an id change also removes rows left by earlier versions', async () => {
    await putWorkspaceToDb({ ...original, id: 'a-stale' })

    act(() => store().setId('b-new'))

    await eventually(async () => {
      expect((await storedRows()).map(({ id }) => id)).toEqual(['b-new'])
    })
  })

  it('an ordinary edit leaves the other rows alone', async () => {
    await putWorkspaceToDb({ ...original, id: 'z-other' })

    act(() => store().setName('Edited'))
    await settled()

    expect((await storedRows()).map(({ id, name }) => [id, name])).toEqual([
      [OLD_ID, 'Edited'],
      ['z-other', original.name],
    ])
  })

  it('stores a workspace that has no row yet', async () => {
    await otherTabWrites([])
    act(() => store().setName('Edited'))
    await settled()
    expect((await storedRows()).map(({ id }) => id)).toEqual([OLD_ID])
  })

  describe('when another tab changed the id and this tab has not heard yet', () => {
    const saved = () => ({
      ...original,
      id: 'z-saved',
      name: 'Saved',
      isRemote: true,
    })

    it('an edit goes to the row of the new id', async () => {
      await otherTabWrites([saved()])

      act(() => store().addNetworkIds('n2'))
      await settled()

      expect(await storedRows()).toMatchObject([
        {
          id: 'z-saved',
          name: 'Saved',
          isRemote: true,
          networkIds: ['n2', 'n1'],
        },
      ])
    })

    // Save Workspace As uploads local networks, which get new ids
    it('an edit keeps the networks the other tab changed', async () => {
      await otherTabWrites([
        {
          ...saved(),
          networkIds: ['n1-uploaded', 'n3'],
          networkModified: { n3: true },
        },
      ])

      act(() => store().addNetworkIds('n2'))
      act(() => store().setNetworkModified('n2', true))
      // Gone from the saved workspace, so its flag is not written
      act(() => store().setNetworkModified('n1', true))
      await settled()

      expect(await storedRows()).toMatchObject([
        {
          id: 'z-saved',
          networkIds: ['n2', 'n1-uploaded', 'n3'],
          networkModified: { n2: true, n3: true },
        },
      ])
      expect((await storedRows())[0].networkModified).not.toHaveProperty('n1')
    })

    it('a removed network is removed from the new row', async () => {
      await otherTabWrites([
        {
          ...saved(),
          networkIds: ['n1', 'n3'],
          networkModified: { n1: true },
        },
      ])

      act(() => store().deleteNetwork('n1'))
      await settled()

      expect(await storedRows()).toMatchObject([
        { id: 'z-saved', networkIds: ['n3'], networkModified: {} },
      ])
      expect((await storedRows())[0].networkModified).not.toHaveProperty('n1')
    })

    it('a rename is kept', async () => {
      await otherTabWrites([saved()])

      act(() => store().setName('Renamed here'))
      await settled()

      expect(await storedRows()).toMatchObject([
        { id: 'z-saved', name: 'Renamed here', isRemote: true },
      ])
    })

    it('Clear Workspace empties the row of the new id', async () => {
      await otherTabWrites([{ ...saved(), networkIds: ['n1', 'n3'] }])

      act(() => clearWorkspace())
      await settled()
      await settled()

      expect(await storedRows()).toMatchObject([
        {
          id: 'z-saved',
          name: DEF_WORKSPACE_NAME,
          isRemote: false,
          networkIds: [],
        },
      ])
    })

    describe('and is still starting', () => {
      beforeEach(async () => {
        setHydrating(true)
        act(() => store().set({ ...original, id: '' }))
        setHydrating(false)
        await otherTabWrites([{ ...saved(), networkIds: ['n1-uploaded'] }])
      })

      it('does not write the old row back', async () => {
        act(() => setStartupWorkspace(original, original))
        await settled()

        expect(await storedRows()).toEqual([
          { ...saved(), networkIds: ['n1-uploaded'] },
        ])
      })

      it('adds a network its URL opened to the row of the new id', async () => {
        act(() =>
          setStartupWorkspace(
            { ...original, networkIds: ['n1', 'imported'] },
            original,
          ),
        )
        await settled()

        expect(await storedRows()).toMatchObject([
          { id: 'z-saved', networkIds: ['imported', 'n1-uploaded'] },
        ])
      })
    })
  })

  it('an edit keeps what another tab changed in the same row', async () => {
    await otherTabWrites([{ ...original, networkIds: ['n2', 'n1'] }])

    act(() => store().setName('Renamed'))
    await settled()

    expect(await storedRows()).toMatchObject([
      { id: OLD_ID, name: 'Renamed', networkIds: ['n2', 'n1'] },
    ])
  })

  it('stores the new id after a failed first attempt', async () => {
    const db = await getDb()
    const put = vi
      .spyOn(db.workspace, 'put')
      .mockRejectedValueOnce(new Error('transaction failed'))

    // As useSaveWorkspace does, before the failure is known
    act(() => {
      store().setId('z-new')
      store().setIsRemote(true)
      store().setName('Saved')
    })

    await eventually(async () => {
      expect(await storedRows()).toMatchObject([
        { id: 'z-new', name: 'Saved', isRemote: true },
      ])
    })
    expect(await storedRows()).toHaveLength(1)
    put.mockRestore()
  })

  it('an edit is not written over a different workspace opened in another tab', async () => {
    const opened = {
      ...createWorkspace(),
      id: 'z-opened',
      creationTime: new Date('2025-05-05'),
      networkIds: ['other'],
    }
    await otherTabWrites([opened])

    act(() => store().addNetworkIds('n2'))
    await settled()

    expect(await storedRows()).toEqual([opened])

    act(() => clearWorkspace())
    await settled()
    await settled()

    expect(await storedRows()).toEqual([opened])
  })
})
