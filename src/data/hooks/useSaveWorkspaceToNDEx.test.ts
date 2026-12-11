import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest'

import { AppStatus } from '../../models/AppModel/AppStatus'
import { getWorkspaceFromDb } from '../db'
import { createNdexWorkspace, updateNdexWorkspace } from '../external-api/ndex'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../models/VisualStyleModel/impl/visualStyleImpl'
import { useAppStore } from './stores/AppStore'
import { useMessageStore } from './stores/MessageStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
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

const { mockLoad, mockSaveNetwork } = vi.hoisted(() => ({
  mockLoad: vi.fn(),
  mockSaveNetwork: vi.fn(),
}))
vi.mock('./useLoadCyNetwork', () => ({ useLoadCyNetwork: () => mockLoad }))
vi.mock('./useSaveCyNetworkToNDEx', () => ({
  useSaveCyNetworkToNDEx: () => mockSaveNetwork,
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

  // #1060: a network not in memory is read back for the save, and that copy
  // of its style can predate an edit of its shared style made through
  // another network. The style saved is the effective one.
  it('saves a network not in memory with its effective style', async () => {
    const edited = VisualStyleImpl.setDefault(
      createVisualStyle(),
      'nodeBackgroundColor',
      '#ABCDEF',
    )
    act(() => {
      useVisualStyleStore.getState().deleteAll()
      useVisualStyleStore.getState().bindNetworkStyle('net-2', {
        visualStyle: edited,
        fromCx2: false,
      })
    })
    const stale = createVisualStyle()
    mockLoad.mockResolvedValue({
      network: { id: 'net-2', nodes: [], edges: [] },
      nodeTable: { rows: new Map() },
      edgeTable: { rows: new Map() },
      visualStyle: stale,
      networkViews: [{ id: 'net-2' }],
      visualStyleOptions: {},
    })
    mockSaveNetwork.mockResolvedValue(undefined)

    const { result } = renderHook(() => useSaveWorkspace())
    await act(async () => {
      await result.current(
        'token',
        ['net-2'],
        { 'net-2': true },
        new Map(),
        {},
        { 'net-2': { externalId: 'net-2', isNdex: true, name: 'Two' } as any },
        {},
        {},
        {},
        {},
        false,
        'My workspace',
        'ws-1',
      )
    })

    expect(mockLoad).toHaveBeenCalledWith('net-2', 'token')
    const savedStyle = mockSaveNetwork.mock.calls[0][3]
    expect(savedStyle.nodeBackgroundColor.defaultValue).toBe('#ABCDEF')
  })

  // #541: one failed workspace save showed two error banners, one from
  // saveWorkspace and one from its caller. Callers word the message for their
  // action, so saveWorkspace reports a failure only by rejecting.
  it.each([
    ['creating', false],
    ['updating', true],
  ])(
    'rejects without its own error banner when %s the workspace fails',
    async (_action, isUpdate) => {
      const ndexCall = isUpdate ? mockUpdate : mockCreate
      ndexCall.mockRejectedValue(new Error('NDEx is down'))
      useMessageStore.getState().resetMessages()

      await expect(save(isUpdate)).rejects.toThrow('NDEx is down')

      expect(useMessageStore.getState().messages).toHaveLength(0)
    },
  )

  it('does not store a missing workspace id from NDEx', async () => {
    mockCreate.mockResolvedValue({ uuid: '' })
    const before = useWorkspaceStore.getState().workspace

    await expect(save(false)).rejects.toThrow(
      'NDEx did not return a valid workspace id',
    )

    const after = useWorkspaceStore.getState().workspace
    expect(after.id).toBe(before.id)
    expect(after.isRemote).toBe(before.isRemote)
  })

  it('stores the new workspace id and reports success', async () => {
    useMessageStore.getState().resetMessages()

    await save(false)

    expect(useWorkspaceStore.getState().workspace.id).toBe('ndex-ws-1')
    const messages = useMessageStore.getState().messages
    expect(messages).toHaveLength(1)
    expect(messages[0].message).toBe('Saved workspace to NDEx successfully.')
  })
})
