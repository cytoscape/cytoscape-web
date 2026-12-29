import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import {
  markCrossTabSyncReady,
  resetCrossTabSyncGateForTesting,
} from '@/data/sync/crossTabSyncGate'
import { createWorkspace } from '@/models/WorkspaceModel/impl/workspaceImpl'
import { ClearWorkspaceMenuItem } from './ClearWorkspaceMenuItem'

describe('ClearWorkspaceMenuItem', () => {
  beforeEach(() => {
    resetCrossTabSyncGateForTesting()
    useWorkspaceStore.setState({ workspace: createWorkspace() })
  })

  // Review on #1151: startup publishes the workspace, can then wait for an app
  // install URL, and only then navigates to the network it read
  it('does nothing until startup has ended, then works', () => {
    const onClick = vi.fn()
    render(<ClearWorkspaceMenuItem onClick={onClick} />)

    fireEvent.click(screen.getByText('Clear Workspace'))
    expect(onClick).not.toHaveBeenCalled()

    act(() => markCrossTabSyncReady())

    fireEvent.click(screen.getByText('Clear Workspace'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('is enabled at once when startup ended before the menu opened', () => {
    markCrossTabSyncReady()
    const onClick = vi.fn()
    render(<ClearWorkspaceMenuItem onClick={onClick} />)

    fireEvent.click(screen.getByText('Clear Workspace'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
