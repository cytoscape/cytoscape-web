import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest'

import { AppStatus } from '../../models/AppModel/AppStatus'
import { getWorkspaceFromDb } from '../db'
import { createNdexWorkspace, updateNdexWorkspace } from '../external-api/ndex'
import { useAppStore } from './stores/AppStore'
import { useSaveWorkspace } from './useSaveWorkspaceToNDEx'

vi.mock('../db', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('../db')),
  getWorkspaceFromDb: vi.fn(),
}))

vi.mock('../external-api/ndex', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('../external-api/ndex')),
  createNdexWorkspace: vi.fn(),
  updateNdexWorkspace: vi.fn(),
}))

// The workspace under test has no networks, so nothing is loaded or saved.
vi.mock('./useLoadCyNetwork', () => ({ useLoadCyNetwork: () => vi.fn() }))
vi.mock('./useSaveCyNetworkToNDEx', () => ({
  useSaveCyNetworkToNDEx: () => vi.fn(),
}))
vi.mock('./useSaveCyNetworkCopyToNDEx', () => ({
  useSaveCyNetworkCopyToNDEx: () => vi.fn(),
}))

const mockGetWorkspace = getWorkspaceFromDb as Mock
const mockCreate = createNdexWorkspace as Mock
const mockUpdate = updateNdexWorkspace as Mock

/** Run a save of an empty workspace and return the options sent to NDEx. */
const save = async (isUpdate: boolean): Promise<unknown> => {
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
      isUpdate,
      'My workspace',
      'ws-1',
    )
  })
  const calls = isUpdate ? mockUpdate.mock.calls : mockCreate.mock.calls
  // createNdexWorkspace(data, token); updateNdexWorkspace(id, data, token)
  const data = calls[0][isUpdate ? 1 : 0] as { options: unknown }
  return data.options
}

describe('useSaveWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetWorkspace.mockResolvedValue({
      id: 'ws-1',
      name: 'My workspace',
      currentNetworkId: 'net-1',
      networkIds: [],
      networkModified: {},
      creationTime: new Date(),
      localModificationTime: new Date(),
    })
    mockCreate.mockResolvedValue({ uuid: 'ndex-ws-1' })
    mockUpdate.mockResolvedValue(undefined)
    // Apps installed in this browser, which must not travel with the
    // workspace (#1026).
    useAppStore.setState({
      installedClientApps: {
        hello: {
          type: 'client',
          id: 'hello',
          entry: {
            id: 'hello',
            url: 'https://apps.cytoscape.org/web/hello/1.0.0/remoteEntry.js',
            author: 'Test',
          },
          status: AppStatus.Active,
          source: 'appstore',
          installedAt: '2026-12-01T00:00:00.000Z',
        },
      },
      serviceApps: {
        'https://service.example.org/v1': {
          url: 'https://service.example.org/v1',
          name: 'Service',
          version: '1.0.0',
          cyWebActions: [],
          cyWebMenuItem: { root: 'Apps', path: [] },
          author: null,
          citation: null,
          parameters: [],
        },
      },
    })
  })

  it('saves a new workspace with no app lists in its options', async () => {
    expect(await save(false)).toEqual({ currentNetwork: 'net-1' })
  })

  it('overwrites a workspace with no app lists in its options', async () => {
    expect(await save(true)).toEqual({ currentNetwork: 'net-1' })
  })
})
