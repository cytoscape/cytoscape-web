import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useNetworkStore } from '@/data/hooks/stores/NetworkStore'
import { seedNetworkStyles } from '@/data/hooks/stores/seedNetworkStyles.testing'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { hideSelected } from '@/data/select/selectCommands'
import type { IdType } from '@/models/IdType'
import type { Network } from '@/models/NetworkModel'
import ViewModelFn from '@/models/ViewModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { NodeVisualPropertyName } from '@/models/VisualStyleModel/VisualPropertyName'
import { VisibilityType } from '@/models/VisualStyleModel/VisualPropertyValue/VisibilityType'

import { HiddenElementsButton } from './HiddenElementsButton'

const NET = 'net_1'
const OTHER = 'net_2'

// n1 -e1-> n2 -e2-> n3
const networkOf = (id: IdType): Network => ({
  id,
  nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
  edges: [
    { id: 'e1', s: 'n1', t: 'n2' },
    { id: 'e2', s: 'n2', t: 'n3' },
  ],
})

const select = (networkId: IdType, nodes: IdType[], edges: IdType[] = []) =>
  act(() => {
    useViewModelStore.getState().exclusiveSelect(networkId, nodes, edges)
  })

const hide = (networkId: IdType, nodes: IdType[], edges: IdType[] = []) => {
  select(networkId, nodes, edges)
  act(() => {
    hideSelected(networkId)
  })
}

const button = (): HTMLButtonElement =>
  screen.getByTestId('hidden-elements-button')

const label = (): string | null => button().getAttribute('aria-label')

const hasDot = (): boolean =>
  screen
    .getByTestId('hidden-elements-badge')
    .querySelector('.MuiBadge-badge:not(.MuiBadge-invisible)') !== null

const isRowDisabled = (testId: string): boolean =>
  screen.getByTestId(testId).getAttribute('aria-disabled') === 'true'

const clickRow = async (testId: string): Promise<void> => {
  fireEvent.click(screen.getByTestId(testId))
  await waitFor(() => expect(screen.queryByTestId(testId)).toBeNull())
}

describe('HiddenElementsButton', () => {
  beforeEach(() => {
    const networks = [networkOf(NET), networkOf(OTHER)]
    useNetworkStore.setState({
      networks: new Map(networks.map((network) => [network.id, network])),
    })
    useViewModelStore.setState({
      viewModels: Object.fromEntries(
        networks.map((network) => [
          network.id,
          [ViewModelFn.createViewModel(network)],
        ]),
      ),
    })
    seedNetworkStyles({
      [NET]: createVisualStyle(),
      [OTHER]: createVisualStyle(),
    })
    useWorkspaceStore.setState((state) => ({
      workspace: {
        ...state.workspace,
        currentNetworkId: NET,
        networkIds: [NET, OTHER],
        networkModified: {},
      },
    }))
    useUiStateStore.setState((state) => ({
      ui: { ...state.ui, activeNetworkView: '' },
    }))
  })

  it('is disabled, with no dot, when nothing is hidden or selected', () => {
    render(<HiddenElementsButton networkId={NET} />)
    expect(button().disabled).toBe(true)
    expect(label()).toBe('No hidden nodes or edges')
    expect(hasDot()).toBe(false)
  })

  it('is disabled without a network', () => {
    render(<HiddenElementsButton networkId={undefined} />)
    expect(button().disabled).toBe(true)
  })

  it('offers to hide the selection when nothing is hidden', async () => {
    render(<HiddenElementsButton networkId={NET} />)
    select(NET, ['n2'])
    expect(button().disabled).toBe(false)
    expect(label()).toBe('Hide nodes and edges')
    expect(hasDot()).toBe(false)

    fireEvent.click(button())
    expect(screen.queryByTestId('hidden-elements-counts')).toBeNull()
    expect(isRowDisabled('hidden-elements-hide-selected')).toBe(false)
    expect(isRowDisabled('hidden-elements-show-all')).toBe(true)

    await clickRow('hidden-elements-hide-selected')
    expect(label()).toBe('1 node and 2 edges hidden')
    expect(hasDot()).toBe(true)
  })

  it('reports what is hidden, and opens the menu rather than acting', async () => {
    hide(NET, ['n1', 'n3'])
    render(<HiddenElementsButton networkId={NET} />)
    expect(label()).toBe('2 nodes and 2 edges hidden')

    fireEvent.click(button())
    expect(label()).toBe('2 nodes and 2 edges hidden')
    expect(screen.getByTestId('hidden-elements-counts').textContent).toBe(
      '2 nodes and 2 edges hidden',
    )
    expect(isRowDisabled('hidden-elements-hide-selected')).toBe(true)
    expect(isRowDisabled('hidden-elements-show-all')).toBe(false)

    await clickRow('hidden-elements-show-all')
    expect(label()).toBe('No hidden nodes or edges')
    expect(hasDot()).toBe(false)
    expect(button().disabled).toBe(true)
  })

  it('keeps reporting hidden elements while something is selected', () => {
    hide(NET, [], ['e1'])
    render(<HiddenElementsButton networkId={NET} />)
    select(NET, ['n3'])
    expect(label()).toBe('1 edge hidden')
    expect(hasDot()).toBe(true)

    fireEvent.click(button())
    expect(isRowDisabled('hidden-elements-hide-selected')).toBe(false)
    expect(isRowDisabled('hidden-elements-show-all')).toBe(false)
  })

  it('counts edges a node filter hides through their nodes', () => {
    render(<HiddenElementsButton networkId={NET} />)
    act(() => {
      useVisualStyleStore
        .getState()
        .setBypassMap(
          NET,
          NodeVisualPropertyName.NodeVisibility,
          new Map([['n1', VisibilityType.None]]),
        )
    })
    expect(label()).toBe('1 node and 1 edge hidden')
  })

  it('acts on its own network, not on the active view', async () => {
    hide(NET, ['n1'])
    hide(OTHER, ['n2'])
    act(() => {
      useUiStateStore.setState((state) => ({
        ui: { ...state.ui, activeNetworkView: NET },
      }))
    })
    render(<HiddenElementsButton networkId={OTHER} />)
    expect(label()).toBe('1 node and 2 edges hidden')

    fireEvent.click(button())
    await clickRow('hidden-elements-show-all')
    const bypasses = (id: IdType): number =>
      useVisualStyleStore.getState().visualStyles[id].nodeVisibility.bypassMap
        .size
    expect(bypasses(OTHER)).toBe(0)
    expect(bypasses(NET)).toBe(1)
  })
})
