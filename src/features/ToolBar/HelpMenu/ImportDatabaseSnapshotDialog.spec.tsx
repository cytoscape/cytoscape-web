import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ImportDatabaseSnapshotDialog } from './ImportDatabaseSnapshotDialog'

const { mockImport } = vi.hoisted(() => ({ mockImport: vi.fn() }))
vi.mock('@/data/db/snapshot', () => ({
  importDatabaseSnapshotFromFile: mockImport,
}))
vi.mock('./snapshotProfileSettings', () => ({ SNAPSHOT_PROFILE_SETTINGS: [] }))
vi.mock('@/features/ToolBar/DatabaseSnapshotFileUpload', () => ({
  DatabaseSnapshotFileUpload: ({
    show,
    onFileSelect,
  }: {
    show: boolean
    onFileSelect: (file: File) => void
  }) =>
    show ? (
      <button onClick={() => onFileSelect(new File(['{}'], 'snapshot.json'))}>
        Choose
      </button>
    ) : null,
}))

describe('ImportDatabaseSnapshotDialog', () => {
  const replace = vi.fn()
  const reload = vi.fn()

  beforeEach(() => {
    replace.mockReset()
    reload.mockReset()
    vi.stubGlobal('location', { ...window.location, replace, reload })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const importSnapshot = async (): Promise<void> => {
    render(<ImportDatabaseSnapshotDialog open onClose={vi.fn()} />)
    fireEvent.click(await screen.findByText('Choose'))
    fireEvent.click(await screen.findByTestId('confirmation-dialog-confirm'))
    await waitFor(() => expect(mockImport).toHaveBeenCalled())
  }

  // The address names a network of the replaced workspace, and startup would
  // add it to the imported one
  it('loads the app root after an import, not the current address', async () => {
    mockImport.mockReset().mockResolvedValue({
      success: true,
      importedCounts: { workspace: 1 },
    })
    await importSnapshot()

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
    expect(reload).not.toHaveBeenCalled()
  })

  it('stays on the page when the import fails', async () => {
    mockImport.mockReset().mockResolvedValue({
      success: false,
      importedCounts: {},
      errors: ['bad file'],
    })
    await importSnapshot()

    expect(replace).not.toHaveBeenCalled()
  })
})
