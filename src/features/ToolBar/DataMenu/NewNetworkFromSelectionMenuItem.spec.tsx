import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useNetworkStore } from '../../../data/hooks/stores/NetworkStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { useCreateNetworkFromSelection } from '../../../data/hooks/useCreateNetworkFromSelection'
import { SubnetworkEdgeMode } from '../../../models/CyNetworkModel/impl/subnetwork'
import { NewNetworkFromSelectionMenuItem } from './NewNetworkFromSelectionMenuItem'

vi.mock('../../../data/hooks/stores/NetworkStore')
vi.mock('../../../data/hooks/stores/UiStateStore')
vi.mock('../../../data/hooks/stores/ViewModelStore')
vi.mock('../../../data/hooks/stores/WorkspaceStore')
vi.mock('../../../data/hooks/useCreateNetworkFromSelection')

type Mock = import('vitest').Mock

const createMock = vi.fn()
const onClickMock = vi.fn()

const ALL = 'From Selected Nodes, All Edges'
const SELECTED = 'From Selected Nodes, Selected Edges'

const setupStores = ({
  currentNetworkId = 'net1',
  activeNetworkView = '',
  selectedNodes = [] as string[],
  selectedEdges = [] as string[],
} = {}): void => {
  ;(useCreateNetworkFromSelection as unknown as Mock).mockReturnValue(
    createMock,
  )
  ;(useWorkspaceStore as unknown as Mock).mockImplementation((selector) =>
    selector({ workspace: { currentNetworkId } }),
  )
  // n1 —e1— n2
  const network = {
    id: currentNetworkId,
    nodes: [{ id: 'n1' }, { id: 'n2' }],
    edges: [{ id: 'e1', s: 'n1', t: 'n2' }],
  }
  ;(useNetworkStore as unknown as Mock).mockImplementation((selector) =>
    selector({ networks: new Map([[currentNetworkId, network]]) }),
  )
  ;(useUiStateStore as unknown as Mock).mockImplementation((selector) =>
    selector({ ui: { activeNetworkView } }),
  )
  ;(useViewModelStore as unknown as Mock).mockImplementation((selector) =>
    selector({
      getViewModel: (id: string) =>
        id === currentNetworkId && id !== ''
          ? { selectedNodes, selectedEdges }
          : undefined,
    }),
  )
}

const renderItem = (mode: SubnetworkEdgeMode): void => {
  render(<NewNetworkFromSelectionMenuItem mode={mode} onClick={onClickMock} />)
}

describe('NewNetworkFromSelectionMenuItem (#1056)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('creates the network from the selected nodes, all edges', () => {
    setupStores({ selectedNodes: ['n1'] })
    renderItem(SubnetworkEdgeMode.AllEdges)

    fireEvent.click(screen.getByText(ALL))

    expect(onClickMock).toHaveBeenCalledTimes(1)
    expect(createMock).toHaveBeenCalledWith('net1', SubnetworkEdgeMode.AllEdges)
  })

  it('creates the network from the selected nodes, selected edges', () => {
    setupStores({ selectedNodes: ['n1'], selectedEdges: ['e1'] })
    renderItem(SubnetworkEdgeMode.SelectedEdges)

    fireEvent.click(screen.getByText(SELECTED))

    expect(createMock).toHaveBeenCalledWith(
      'net1',
      SubnetworkEdgeMode.SelectedEdges,
    )
  })

  it('needs a selected node for All Edges', () => {
    setupStores({ selectedEdges: ['e1'] })
    renderItem(SubnetworkEdgeMode.AllEdges)

    fireEvent.click(screen.getByText(ALL))

    expect(createMock).not.toHaveBeenCalled()
    expect(
      screen
        .getByTestId('new-network-selected-nodes-all-edges')
        .getAttribute('aria-disabled'),
    ).toBe('true')
  })

  it('accepts selected edges alone for Selected Edges', () => {
    setupStores({ selectedEdges: ['e1'] })
    renderItem(SubnetworkEdgeMode.SelectedEdges)

    fireEvent.click(screen.getByText(SELECTED))

    expect(createMock).toHaveBeenCalledTimes(1)
  })

  it('is disabled with nothing selected', () => {
    setupStores()
    renderItem(SubnetworkEdgeMode.SelectedEdges)

    fireEvent.click(screen.getByText(SELECTED))

    expect(createMock).not.toHaveBeenCalled()
  })

  it('is disabled with no network loaded', () => {
    setupStores({ currentNetworkId: '', selectedNodes: ['n1'] })
    renderItem(SubnetworkEdgeMode.AllEdges)

    fireEvent.click(screen.getByText(ALL))

    expect(createMock).not.toHaveBeenCalled()
  })

  it('is disabled while a subsystem view of a hierarchy is active', () => {
    setupStores({ activeNetworkView: 'sub-net', selectedNodes: ['n1'] })
    renderItem(SubnetworkEdgeMode.AllEdges)

    fireEvent.click(screen.getByText(ALL))

    expect(createMock).not.toHaveBeenCalled()
  })

  it('ignores selected ids that are no longer in the network', () => {
    // A selection restored from the database can still name deleted elements.
    setupStores({ selectedNodes: ['gone'], selectedEdges: ['e-gone'] })
    renderItem(SubnetworkEdgeMode.SelectedEdges)

    fireEvent.click(screen.getByText(SELECTED))

    expect(createMock).not.toHaveBeenCalled()
    expect(
      screen
        .getByTestId('new-network-selected-nodes-selected-edges')
        .getAttribute('aria-disabled'),
    ).toBe('true')
  })
})
