import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { shape } from '../../models/AnnotationModel/impl/testFixtures'
import { useAnnotationStore } from './stores/AnnotationStore'
import { useOpenNetworkInCytoscape } from './useOpenInCytoscapeDesktop'

const mockExport = vi.fn((..._args: unknown[]) => [] as unknown[])

vi.mock('../../models/CxModel/impl', () => ({
  exportCyNetworkToCx2: (...args: unknown[]) => mockExport(...args),
}))

describe('useOpenNetworkInCytoscape', () => {
  // An HCX subnetwork has no summary, so the export summary is built here.
  // It used to have no properties, and Desktop received no annotations.
  it('sends the annotations of a network with no summary', async () => {
    const network = { id: 'sub-1', nodes: [], edges: [] }
    act(() => {
      useAnnotationStore.getState().load('sub-1', [shape()])
    })
    const cyndex = { postCX2NetworkToCytoscape: vi.fn() }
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
})
