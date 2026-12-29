import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  Network,
  NetworkSummary,
  NetworkView,
  Table,
  VisualStyle,
} from '../../models'
import { exportCyNetworkToCx2 } from '../../models/CxModel/impl'
import {
  fetchNdexSummaries,
  getNetworkValidationStatus,
  updateNdexNetwork,
} from '../external-api/ndex'
import { VisualStyleSet } from '../../models/VisualStyleModel'
import { createStyleSet } from '../../models/VisualStyleModel/impl/visualStyleSetImpl'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../models/VisualStyleModel/impl/visualStyleImpl'
import { buildWorkspaceStyles } from '../workspaceStyles/workspaceStylesDocument'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import {
  resolveEffectiveStyle,
  useVisualStyleStore,
} from './stores/VisualStyleStore'
import { useSaveCyNetworkToNDEx } from './useSaveCyNetworkToNDEx'

// Store persistence must not hit IndexedDB
vi.mock('../db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (key.startsWith('put') || key.startsWith('delete')) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

vi.mock('../external-api/ndex', () => ({
  fetchNdexSummaries: vi.fn(),
  getNetworkValidationStatus: vi.fn(),
  updateNdexNetwork: vi.fn(),
}))

vi.mock('../../models/CxModel/impl', () => ({
  exportCyNetworkToCx2: vi.fn(),
}))

const NET_ID = 'net-1'
const TOKEN = 'token-1'

const network = { id: NET_ID, nodes: [], edges: [] } as unknown as Network
const visualStyle = {} as VisualStyle
const summary = { externalId: NET_ID, name: 'Net' } as NetworkSummary
const nodeTable = { rows: new Map() } as unknown as Table
const edgeTable = { rows: new Map() } as unknown as Table
const viewModel = { id: NET_ID } as unknown as NetworkView
const exportedCx = [{ status: [] }]

// renderHook must run outside act(); the returned save function is then
// awaited inside act() because it updates the summary store.
const save = async (
  view: NetworkView | undefined,
  readStyleSet?: VisualStyleSet,
): Promise<void> => {
  const saveFn = renderHook(() => useSaveCyNetworkToNDEx()).result.current
  await act(() =>
    saveFn(
      TOKEN,
      NET_ID,
      network,
      visualStyle,
      summary,
      nodeTable,
      edgeTable,
      view,
      undefined,
      undefined,
      readStyleSet,
    ),
  )
}

describe('useSaveCyNetworkToNDEx', () => {
  beforeEach(() => {
    vi.mocked(updateNdexNetwork).mockReset().mockResolvedValue(undefined)
    vi.mocked(getNetworkValidationStatus).mockReset().mockResolvedValue(true)
    vi.mocked(fetchNdexSummaries).mockReset().mockResolvedValue([])
    vi.mocked(exportCyNetworkToCx2)
      .mockReset()
      .mockReturnValue(exportedCx as any)
    act(() => {
      useNetworkSummaryStore.getState().deleteAll()
      useNetworkSummaryStore.getState().add(NET_ID, summary)
    })
  })

  it('rejects when no view model is available, before contacting NDEx', async () => {
    await expect(save(undefined)).rejects.toThrow(
      'Could not find the current network view model.',
    )
    expect(updateNdexNetwork).not.toHaveBeenCalled()
  })

  it('exports the network as CX2 and pushes it to NDEx', async () => {
    await save(viewModel)

    expect(exportCyNetworkToCx2).toHaveBeenCalledWith(
      expect.objectContaining({
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [viewModel],
      }),
      summary,
    )
    expect(updateNdexNetwork).toHaveBeenCalledWith(NET_ID, exportedCx, TOKEN)
  })

  // #1155: its options are in the set, so without it they would be lost
  it('exports the style set read for a network with no binding', async () => {
    act(() => useVisualStyleStore.getState().deleteAll())
    const readStyleSet = createStyleSet(visualStyle, 'Read')
    await save(viewModel, readStyleSet)
    expect(vi.mocked(exportCyNetworkToCx2).mock.calls[0][0]).toMatchObject({
      visualStyleSet: readStyleSet,
    })
  })

  // #1060: the caller may pass a style read from IndexedDB or NDEx, which can
  // predate an edit of the network's shared style
  it("exports a bound network's effective style, not the one passed in", async () => {
    const edited = VisualStyleImpl.setDefault(
      createVisualStyle(),
      'nodeBackgroundColor',
      '#ABCDEF',
    )
    act(() => {
      useVisualStyleStore.getState().deleteAll()
      useVisualStyleStore.getState().bindNetworkStyle(NET_ID, {
        visualStyle: edited,
        name: 'Shared',
        fromCx2: false,
      })
    })
    try {
      await save(viewModel)

      const exported = vi.mocked(exportCyNetworkToCx2).mock.calls[0][0]
      expect(exported.visualStyle).not.toBe(visualStyle)
      expect(exported.visualStyle.nodeBackgroundColor.defaultValue).toBe(
        '#ABCDEF',
      )
      const set = exported.visualStyleSet!
      expect(set.styles[set.activeStyleId].name).toBe('Shared')
    } finally {
      act(() => {
        useVisualStyleStore.getState().deleteAll()
      })
    }
  })

  // #1072
  describe('a network of an opened workspace', () => {
    beforeEach(() => {
      vi.mocked(fetchNdexSummaries).mockResolvedValue([
        { modificationTime: new Date(3000) } as NetworkSummary,
      ])
      act(() => {
        const { deleteAll, createStyle, bindPending } =
          useVisualStyleStore.getState()
        deleteAll()
        const shared = createStyle('Shared', createVisualStyle())
        bindPending(NET_ID, shared, 1000)
      })
    })

    // Its bypasses are only in the copy the caller read
    it('is exported with its style and the bypasses passed in, if never opened', async () => {
      const read = VisualStyleImpl.setBypass(
        createVisualStyle(),
        'nodeBackgroundColor',
        ['n1'],
        '#00FF00',
      )
      const saveFn = renderHook(() => useSaveCyNetworkToNDEx()).result.current
      await act(() =>
        saveFn(
          TOKEN,
          NET_ID,
          network,
          read,
          summary,
          nodeTable,
          edgeTable,
          viewModel,
        ),
      )

      const exported = vi.mocked(exportCyNetworkToCx2).mock.calls[0][0]
      const set = exported.visualStyleSet!
      const active = set.styles[set.activeStyleId]
      expect(active.name).toBe('Shared')
      expect(active.visualStyle!.nodeBackgroundColor.bypassMap.get('n1')).toBe(
        '#00FF00',
      )
    })

    it.each([
      ['unopened', false],
      ['opened', true],
    ])('goes with the version just uploaded, %s', async (_label, opened) => {
      if (opened) {
        act(() => {
          useVisualStyleStore.getState().resolvePendingBinding(NET_ID, {})
        })
      }

      await save(viewModel)

      expect(
        useVisualStyleStore.getState().bindings[NET_ID].networkModified,
      ).toBe(3000)
    })

    it('keeps the bypasses set here over those in the copy read', async () => {
      const { setBypass } = useVisualStyleStore.getState()
      act(() => setBypass(NET_ID, 'nodeBackgroundColor', ['n1', 'n2'], '#F00'))
      const read = VisualStyleImpl.setBypass(
        createVisualStyle(),
        'nodeBackgroundColor',
        ['n1', 'n3'],
        '#0F0',
      )

      const exported = resolveEffectiveStyle(NET_ID, read)!.visualStyle

      expect([...exported.nodeBackgroundColor.bypassMap]).toEqual([
        ['n1', '#F00'],
        ['n3', '#0F0'],
        ['n2', '#F00'],
      ])
    })

    // Review on #1144: with the old version kept, the next Open Workspace would
    // take this upload for a change made elsewhere
    describe('when NDEx does not tell the time of the upload', () => {
      const version = () =>
        useVisualStyleStore.getState().bindings[NET_ID].networkModified

      it('asks again', async () => {
        vi.mocked(fetchNdexSummaries).mockResolvedValueOnce([])
        await save(viewModel)
        expect(version()).toBe(3000)
      })

      // What the next Open Workspace makes of it. NDEx made the upload at 3000
      // and saved the workspace at 4000.
      const stillShared = () => {
        const document = buildWorkspaceStyles(
          useVisualStyleStore.getState(),
          [NET_ID],
          // The summary has the time before the upload
          () => 1000,
        )
        const recorded = document.bindings[0].networkModified ?? 4000
        return 3000 <= recorded
      }

      // Hours behind NDEx, and hours ahead
      describe.each([0, 1e13])('with the clock here at %d', (now) => {
        beforeEach(() => {
          vi.spyOn(Date, 'now').mockReturnValue(now)
        })
        afterEach(() => {
          vi.restoreAllMocks()
        })

        it.each([
          ['no summary', async () => []],
          [
            'an unreadable time',
            async () => [{ modificationTime: new Date(NaN) } as NetworkSummary],
          ],
          [
            'an error',
            async () => {
              throw new Error('offline')
            },
          ],
        ])('has no known version after %s', async (_label, answer) => {
          vi.mocked(fetchNdexSummaries).mockImplementation(answer)
          await save(viewModel)
          expect(version()).toBeNull()
          expect(stillShared()).toBe(true)
        })
      })

      it('says so for a network with no version yet, whose summary is old', async () => {
        vi.mocked(fetchNdexSummaries).mockResolvedValue([])
        act(() => {
          useVisualStyleStore.getState().deleteAll()
          useVisualStyleStore.getState().bindNetworkStyle(NET_ID)
        })
        await save(viewModel)
        expect(version()).toBeNull()
        expect(stillShared()).toBe(true)
      })

      it('has a version again once a later save is told', async () => {
        vi.mocked(fetchNdexSummaries)
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
        await save(viewModel)
        expect(version()).toBeNull()
        await save(viewModel)
        expect(version()).toBe(3000)
      })
    })
  })

  it('rejects when NDEx marks the uploaded network invalid', async () => {
    vi.mocked(getNetworkValidationStatus).mockResolvedValue(false)

    await expect(save(viewModel)).rejects.toThrow(
      'The network is rejected by NDEx',
    )
  })

  it('syncs the modification time from NDEx into the summary store', async () => {
    const modificationTime = new Date('2026-07-22T00:00:00Z')
    vi.mocked(fetchNdexSummaries).mockResolvedValue([
      { externalId: NET_ID, modificationTime } as unknown as NetworkSummary,
    ])

    await save(viewModel)

    expect(
      useNetworkSummaryStore.getState().summaries[NET_ID].modificationTime,
    ).toEqual(modificationTime)
  })

  it('leaves the summary untouched when NDEx returns no updated summary', async () => {
    const before = useNetworkSummaryStore.getState().summaries[NET_ID]

    await save(viewModel)

    expect(useNetworkSummaryStore.getState().summaries[NET_ID]).toEqual(before)
  })
})
