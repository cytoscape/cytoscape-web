import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { shape } from '../../models/AnnotationModel/impl/testFixtures'
import { CYTOSCAPE_DESKTOP_UNAVAILABLE_MESSAGE } from '../../models/CxModel/impl/desktopRequirement'
import { MessageSeverity } from '../../models/MessageModel'
import { useAnnotationStore } from './stores/AnnotationStore'
import { useOpenNetworkInCytoscape } from './useOpenInCytoscapeDesktop'

const mockExport = vi.fn((..._args: unknown[]) => [] as unknown[])
const addMessage = vi.fn()

vi.mock('../../models/CxModel/impl', () => ({
  exportCyNetworkToCx2: (...args: unknown[]) => mockExport(...args),
}))

vi.mock('./stores/MessageStore', () => ({
  useMessageStore: (selector: (state: unknown) => unknown) =>
    selector({ addMessage }),
}))

const open = async (
  network: { id: string; nodes: unknown[]; edges: unknown[] },
  cyndex: { postCX2NetworkToCytoscape: ReturnType<typeof vi.fn> },
): Promise<void> => {
  const { result } = renderHook(() => useOpenNetworkInCytoscape())
  await act(async () => {
    await result.current(
      network as any,
      {} as any,
      undefined,
      { nodeTable: {}, edgeTable: {} } as any,
      {} as any,
      {} as any,
      undefined,
      cyndex as any,
      'Interaction Network',
    )
  })
}

describe('useOpenNetworkInCytoscape', () => {
  beforeEach(() => {
    mockExport.mockClear()
    addMessage.mockReset()
  })

  // An HCX subnetwork has no summary, so the export summary is built here.
  // It used to have no properties, and Desktop received no annotations.
  it('sends the annotations of a network with no summary', async () => {
    act(() => {
      useAnnotationStore.getState().load('sub-1', [shape()])
    })
    const cyndex = { postCX2NetworkToCytoscape: vi.fn() }

    await open({ id: 'sub-1', nodes: [], edges: [] }, cyndex)

    const summary = mockExport.mock.calls[0][1] as any
    expect(summary.properties).toEqual([
      {
        predicateString: '__Annotations',
        value: [shape()],
        dataType: 'list_of_string',
        subNetworkId: null,
      },
    ])
    expect(cyndex.postCX2NetworkToCytoscape).toHaveBeenCalled()
  })

  it('reports the shared Cytoscape Desktop requirement when the import fails (#844)', async () => {
    const cyndex = {
      postCX2NetworkToCytoscape: vi
        .fn()
        .mockRejectedValue(new Error('connection refused')),
    }

    await open({ id: 'n1', nodes: [], edges: [] }, cyndex)

    expect(addMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: MessageSeverity.ERROR,
        message: CYTOSCAPE_DESKTOP_UNAVAILABLE_MESSAGE,
      }),
    )
  })
})
