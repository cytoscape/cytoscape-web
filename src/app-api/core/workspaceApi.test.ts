// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// src/app-api/core/workspaceApi.test.ts
// Plain Jest tests for workspaceApi core — no renderHook, no React context.
import { AppCodes } from '../types/ApiResult'
import { workspaceApi } from './workspaceApi'

// ── Mock: WorkspaceStore ───────────────────────────────────────────────────────

let mockWorkspace = {
  id: 'ws-1',
  name: 'Test Workspace',
  currentNetworkId: '',
  networkIds: [] as string[],
  networkModified: {} as Record<string, boolean | undefined>,
}

const mockSetCurrentNetworkId = vi.fn((id: string) => {
  mockWorkspace.currentNetworkId = id
})

const mockSetName = vi.fn((name: string) => {
  mockWorkspace.name = name
})

vi.mock('../../data/hooks/stores/WorkspaceStore', () => ({
  useWorkspaceStore: {
    getState: vi.fn(() => ({
      workspace: mockWorkspace,
      setCurrentNetworkId: mockSetCurrentNetworkId,
      setName: mockSetName,
    })),
  },
}))

// ── Mock: NetworkSummaryStore ─────────────────────────────────────────────────

let mockSummaries: Record<string, any> = {}

vi.mock('../../data/hooks/stores/NetworkSummaryStore', () => ({
  useNetworkSummaryStore: {
    getState: vi.fn(() => ({ summaries: mockSummaries })),
  },
}))

// ── Mock: TableStore / ViewModelStore (what a loaded network has) ─────────────

let mockTables: Record<string, any> = {}
let mockViewModels: Record<string, any[]> = {}

vi.mock('../../data/hooks/stores/TableStore', () => ({
  useTableStore: {
    getState: vi.fn(() => ({ tables: mockTables })),
  },
}))

vi.mock('../../data/hooks/stores/ViewModelStore', () => ({
  useViewModelStore: {
    getState: vi.fn(() => ({ viewModels: mockViewModels })),
  },
}))

// ── Mock: load requests (the editor answers them by navigating) ──────────────

const mockRequestNetworkLoad = vi.fn((_networkId: string) => true)
const mockNoteLoadedNetworkSwitch = vi.fn((_networkId: string) => undefined)

vi.mock('../../data/hooks/navigation/networkLoadRequests', () => ({
  requestNetworkLoad: (networkId: string) => mockRequestNetworkLoad(networkId),
  noteLoadedNetworkSwitch: (networkId: string) =>
    mockNoteLoadedNetworkSwitch(networkId),
}))

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeNetworkSummary(overrides: Partial<any> = {}) {
  return {
    name: 'Network A',
    description: 'A test network',
    nodeCount: 3,
    edgeCount: 2,
    ...overrides,
  }
}

// ── Tests: getWorkspaceInfo ───────────────────────────────────────────────────

describe('getWorkspaceInfo', () => {
  beforeEach(() => {
    mockWorkspace = {
      id: 'ws-1',
      name: 'My Workspace',
      currentNetworkId: 'net-1',
      networkIds: ['net-1', 'net-2'],
      networkModified: {},
    }
  })

  it('returns workspace metadata', () => {
    const result = workspaceApi.getWorkspaceInfo()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.workspaceId).toBe('ws-1')
      expect(result.data.name).toBe('My Workspace')
      expect(result.data.currentNetworkId).toBe('net-1')
      expect(result.data.networkCount).toBe(2)
    }
  })

  it('returns empty currentNetworkId when no network is selected', () => {
    mockWorkspace.currentNetworkId = ''
    mockWorkspace.networkIds = []
    const result = workspaceApi.getWorkspaceInfo()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.currentNetworkId).toBe('')
      expect(result.data.networkCount).toBe(0)
    }
  })
})

// ── Tests: getNetworkIds ──────────────────────────────────────────────────────

describe('getNetworkIds', () => {
  beforeEach(() => {
    mockWorkspace.networkIds = ['net-1', 'net-2', 'net-3']
  })

  it('returns a shallow copy of networkIds', () => {
    const result = workspaceApi.getNetworkIds()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.networkIds).toEqual(['net-1', 'net-2', 'net-3'])
      // Shallow copy — should not be the same reference
      expect(result.data.networkIds).not.toBe(mockWorkspace.networkIds)
    }
  })

  it('returns empty array when workspace has no networks', () => {
    mockWorkspace.networkIds = []
    const result = workspaceApi.getNetworkIds()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.networkIds).toEqual([])
    }
  })
})

// ── Tests: getNetworks ────────────────────────────────────────────────────────

describe('getNetworks', () => {
  beforeEach(() => {
    mockWorkspace.networkIds = ['net-1', 'net-2', 'net-3']
    mockWorkspace.networkModified = { 'net-1': true }
    mockSummaries = {
      'net-1': makeNetworkSummary({ name: 'Alpha', description: 'First' }),
      'net-2': makeNetworkSummary({
        name: 'Beta',
        description: 'Second',
        nodeCount: 10,
        edgeCount: 5,
      }),
      // net-3 intentionally missing
    }
  })

  it('joins networkIds with summaries and returns ordered list', () => {
    const result = workspaceApi.getNetworks()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.networks).toHaveLength(2)
      expect(result.data.networks[0].networkId).toBe('net-1')
      expect(result.data.networks[0].name).toBe('Alpha')
      expect(result.data.networks[0].description).toBe('First')
      expect(result.data.networks[1].networkId).toBe('net-2')
      expect(result.data.networks[1].name).toBe('Beta')
      expect(result.data.networks[1].nodeCount).toBe(10)
    }
  })

  it('silently omits networks with missing summary', () => {
    const result = workspaceApi.getNetworks()
    expect(result.success).toBe(true)
    if (result.success) {
      const ids = result.data.networks.map((n) => n.networkId)
      expect(ids).not.toContain('net-3')
    }
  })

  it('reflects isModified from workspace.networkModified', () => {
    const result = workspaceApi.getNetworks()
    expect(result.success).toBe(true)
    if (result.success) {
      const net1 = result.data.networks.find((n) => n.networkId === 'net-1')
      const net2 = result.data.networks.find((n) => n.networkId === 'net-2')
      expect(net1?.isModified).toBe(true)
      expect(net2?.isModified).toBe(false)
    }
  })

  it('returns empty array when workspace has no networks', () => {
    mockWorkspace.networkIds = []
    const result = workspaceApi.getNetworks()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.networks).toEqual([])
    }
  })
})

// ── Tests: getNetworkSummary ──────────────────────────────────────────────────

describe('getNetworkSummary', () => {
  beforeEach(() => {
    mockWorkspace.networkIds = ['net-1', 'net-2']
    mockWorkspace.networkModified = {}
    mockSummaries = {
      'net-1': makeNetworkSummary({
        name: 'Alpha',
        description: 'Desc',
        nodeCount: 5,
        edgeCount: 4,
      }),
    }
  })

  it('returns summary for a known network', () => {
    const result = workspaceApi.getNetworkSummary('net-1')
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.networkId).toBe('net-1')
      expect(result.data.name).toBe('Alpha')
      expect(result.data.description).toBe('Desc')
      expect(result.data.nodeCount).toBe(5)
      expect(result.data.edgeCount).toBe(4)
      expect(result.data.isModified).toBe(false)
    }
  })

  it('fails with NetworkNotFound when networkId is not in workspace', () => {
    const result = workspaceApi.getNetworkSummary('net-999')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
  })

  it('fails with NetworkNotFound when summary is missing for a workspace network', () => {
    // net-2 is in workspace but has no summary
    const result = workspaceApi.getNetworkSummary('net-2')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
  })
})

// ── Tests: getCurrentNetworkId ────────────────────────────────────────────────

describe('getCurrentNetworkId', () => {
  it('returns the current network id when set', () => {
    mockWorkspace.networkIds = ['net-1']
    mockWorkspace.currentNetworkId = 'net-1'
    const result = workspaceApi.getCurrentNetworkId()
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.networkId).toBe('net-1')
    }
  })

  it('fails with NoCurrentNetwork when no networks are in the workspace', () => {
    mockWorkspace.networkIds = []
    mockWorkspace.currentNetworkId = ''
    const result = workspaceApi.getCurrentNetworkId()
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NO_CURRENT_NETWORK.code)
    }
  })

  it('fails with NoCurrentNetwork when currentNetworkId is empty string', () => {
    mockWorkspace.networkIds = ['net-1']
    mockWorkspace.currentNetworkId = ''
    const result = workspaceApi.getCurrentNetworkId()
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NO_CURRENT_NETWORK.code)
    }
  })
})

// ── Tests: switchCurrentNetwork ───────────────────────────────────────────────

describe('switchCurrentNetwork', () => {
  beforeEach(() => {
    mockWorkspace.networkIds = ['net-1', 'net-2']
    mockWorkspace.currentNetworkId = 'net-1'
    mockSetCurrentNetworkId.mockClear()
    mockRequestNetworkLoad.mockClear()
    mockNoteLoadedNetworkSwitch.mockClear()
    mockTables = {}
    mockViewModels = {}
  })

  it('switches to a valid network and calls setCurrentNetworkId', () => {
    const result = workspaceApi.switchCurrentNetwork('net-2')
    expect(result.success).toBe(true)
    expect(mockSetCurrentNetworkId).toHaveBeenCalledWith('net-2')
  })

  it('fails with InvalidInput for an empty string', () => {
    const result = workspaceApi.switchCurrentNetwork('')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
    }
    expect(mockSetCurrentNetworkId).not.toHaveBeenCalled()
  })

  it('fails with NetworkNotFound when networkId is not in the workspace', () => {
    const result = workspaceApi.switchCurrentNetwork('net-999')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
    expect(mockSetCurrentNetworkId).not.toHaveBeenCalled()
  })

  // Regression: after a reload a workspace network has no data until it is
  // loaded, and only the editor's route loads one. Switching made it current
  // and nothing loaded it.
  it('asks for a load when the network is not loaded yet', () => {
    const result = workspaceApi.switchCurrentNetwork('net-2')
    expect(result.success).toBe(true)
    expect(mockRequestNetworkLoad).toHaveBeenCalledWith('net-2')
    // Made current first, so the editor can check it is still the one wanted
    expect(mockSetCurrentNetworkId.mock.invocationCallOrder[0]).toBeLessThan(
      mockRequestNetworkLoad.mock.invocationCallOrder[0],
    )
  })

  it('asks for a load when only part of the network is loaded', () => {
    mockTables = { 'net-2': { nodeTable: {}, edgeTable: {} } }
    workspaceApi.switchCurrentNetwork('net-2')
    expect(mockRequestNetworkLoad).toHaveBeenCalledWith('net-2')
  })

  // A load reads IndexedDB over the stores and would replace what an app
  // writes to the network right after switching.
  it('does not ask for a load when the network is already loaded', () => {
    mockTables = { 'net-2': { nodeTable: {}, edgeTable: {} } }
    mockViewModels = { 'net-2': [{ id: 'net-2' }] }
    const result = workspaceApi.switchCurrentNetwork('net-2')
    expect(result.success).toBe(true)
    expect(mockRequestNetworkLoad).not.toHaveBeenCalled()
    // A load still running must not take over from this switch
    expect(mockNoteLoadedNetworkSwitch).toHaveBeenCalledWith('net-2')
  })

  it('does not ask for a load when the switch fails', () => {
    workspaceApi.switchCurrentNetwork('net-999')
    expect(mockRequestNetworkLoad).not.toHaveBeenCalled()
  })
})

// ── Tests: setWorkspaceName ───────────────────────────────────────────────────

describe('setWorkspaceName', () => {
  beforeEach(() => {
    mockSetName.mockClear()
  })

  it('sets the workspace name with trimmed value', () => {
    const result = workspaceApi.setWorkspaceName('  My New Name  ')
    expect(result.success).toBe(true)
    expect(mockSetName).toHaveBeenCalledWith('My New Name')
  })

  it('fails with InvalidInput for an empty string', () => {
    const result = workspaceApi.setWorkspaceName('')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
    }
    expect(mockSetName).not.toHaveBeenCalled()
  })

  it('fails with InvalidInput for a whitespace-only string', () => {
    const result = workspaceApi.setWorkspaceName('   ')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
    }
    expect(mockSetName).not.toHaveBeenCalled()
  })
})
