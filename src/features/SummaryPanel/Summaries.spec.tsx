import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import { Summaries } from './Summaries'

describe('Summaries without any summary', () => {
  beforeEach(() => {
    useNetworkSummaryStore.setState({ summaries: {} })
  })

  it.each([
    ['is still loading', '', [], 'Loading workspace...'],
    ['has no networks', 'ws', [], 'No networks in workspace'],
    [
      'has networks that did not load',
      'ws',
      ['net-1'],
      'The networks in this workspace could not be loaded',
    ],
  ])('says that the workspace %s', (_label, id, networkIds, message) => {
    useWorkspaceStore.setState({
      workspace: { ...createWorkspace(), id, networkIds },
    })
    render(<Summaries />)

    expect(screen.getByText(message)).toBeTruthy()
    expect(screen.queryByTestId('summaries-empty-state') !== null).toBe(
      id !== '',
    )
  })
})
