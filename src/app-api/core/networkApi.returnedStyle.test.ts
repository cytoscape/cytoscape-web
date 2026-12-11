// src/app-api/core/networkApi.returnedStyle.test.ts
//
// Runs against the real stores: the registry's styles are Immer-frozen, and
// only a real store shows whether the style handed back to the app is one.

import { beforeEach, describe, expect, it } from 'vitest'

import { useVisualStyleStore } from '../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { VisualStyle } from '../../models/VisualStyleModel'
import { networkApi } from './networkApi'

const editStyle = (style: VisualStyle): void => {
  style.nodeBackgroundColor.defaultValue = '#123456'
  style.nodeBackgroundColor.bypassMap.set('a', '#654321')
}

describe('networkApi returns an editable visual style', () => {
  beforeEach(() => {
    useWorkspaceStore.setState((state) => ({
      workspace: { ...state.workspace, networkIds: [], currentNetworkId: '' },
    }))
  })

  it('createNetworkFromEdgeList returns a copy of the bound style', () => {
    const result = networkApi.createNetworkFromEdgeList({
      name: 'Edges',
      edgeList: [['a', 'b']],
      addToWorkspace: false,
    })
    if (!result.success) throw new Error(result.error.message)
    const { networkId, cyNetwork } = result.data

    expect(() => editStyle(cyNetwork.visualStyle)).not.toThrow()
    const stored = useVisualStyleStore.getState().visualStyles[networkId]
    expect(stored.nodeBackgroundColor.defaultValue).not.toBe('#123456')
    expect(stored.nodeBackgroundColor.bypassMap.has('a')).toBe(false)
  })

  it('createNetworkFromNodeList returns a copy of the bound style', () => {
    const source = networkApi.createNetworkFromEdgeList({
      name: 'Source',
      edgeList: [['a', 'b']],
      addToWorkspace: false,
    })
    if (!source.success) throw new Error(source.error.message)

    const result = networkApi.createNetworkFromNodeList(
      source.data.networkId,
      source.data.cyNetwork.network.nodes.map((node) => node.id),
      'all',
      { addToWorkspace: false },
    )
    if (!result.success) throw new Error(result.error.message)
    const { networkId, cyNetwork } = result.data

    expect(() => editStyle(cyNetwork.visualStyle)).not.toThrow()
    const stored = useVisualStyleStore.getState().visualStyles[networkId]
    expect(stored.nodeBackgroundColor.defaultValue).not.toBe('#123456')
    expect(stored.nodeBackgroundColor.bypassMap.has('a')).toBe(false)
  })
})
