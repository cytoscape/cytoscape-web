import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useCredentialStore } from '../../../data/hooks/stores/CredentialStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { FALLBACK_STYLE_ID } from '../../../models/VisualStyleModel'
import { setDefault } from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { LoadWorkspaceDialog, TOKEN_TIMEOUT_MS } from './LoadWorkspaceDialog'

const { mockLoad, workspace } = vi.hoisted(() => ({
  mockLoad: vi.fn(),
  workspace: {
    workspaceId: 'ws-1',
    name: 'Mine',
    networkIDs: ['net-1'],
    creationTime: 1000,
    modificationTime: 2000,
  },
}))
vi.mock('../../../data/hooks/useLoadWorkspace', () => ({
  useLoadWorkspace: () => mockLoad,
}))
vi.mock('../../../data/external-api/ndex', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  fetchMyNdexWorkspaces: async () => [workspace],
}))

describe('LoadWorkspaceDialog', () => {
  beforeEach(() => {
    // Rejects, so that the dialog does not go on to reload the page
    mockLoad.mockReset().mockRejectedValue(new Error('stop here'))
    useCredentialStore.setState({ getToken: async () => 'token' })
    useVisualStyleStore.getState().deleteAll()
    useVisualStyleStore.getState().resetBuiltinStyle(FALLBACK_STYLE_ID)
  })

  // #1072: built-in styles go back to the originals, which matters only to a
  // user who changed one
  it.each([
    ['a changed built-in style', 'changed', true],
    ['no changed built-in style', 'original', false],
    ['stored styles that were not read', 'unread', true],
  ])('says what is replaced, with %s', async (_label, builtins, warns) => {
    useVisualStyleStore.setState({ initialized: builtins !== 'unread' })
    if (builtins === 'changed') {
      const { styles } = useVisualStyleStore.getState()
      const style = styles[FALLBACK_STYLE_ID]
      useVisualStyleStore.setState({
        styles: {
          ...styles,
          [FALLBACK_STYLE_ID]: {
            ...style,
            visualStyle: setDefault(
              style.visualStyle,
              'nodeBackgroundColor',
              '#123456',
            ),
          },
        },
      })
    }
    render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
    fireEvent.click(await screen.findByText('Mine'))
    fireEvent.click(screen.getByRole('button', { name: 'Open Workspace' }))

    const message = await screen.findByText(/load the workspace "Mine"/)
    expect(message.textContent).toBe(
      'Are you sure you want to load the workspace "Mine"? This will replace all existing networks in your workspace' +
        (warns ? ' and reset your changes to built-in styles' : '') +
        '. This action cannot be undone.',
    )
  })

  it('opens the workspace once confirmed', async () => {
    render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
    fireEvent.click(await screen.findByText('Mine'))
    fireEvent.click(screen.getByRole('button', { name: 'Open Workspace' }))

    expect(await screen.findByRole('button', { name: /Load/ })).toBeTruthy()
    expect(mockLoad).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Load/ }))

    await waitFor(() =>
      expect(mockLoad).toHaveBeenCalledWith(workspace, 'token'),
    )
  })

  // Only the times of the networks need it, and those are optional
  it('opens the workspace without a token that cannot be refreshed', async () => {
    const getToken = vi.fn(async () => 'token')
    useCredentialStore.setState({ getToken })
    render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
    fireEvent.click(await screen.findByText('Mine'))
    getToken.mockRejectedValue(new Error('expired'))
    fireEvent.click(screen.getByRole('button', { name: 'Open Workspace' }))
    fireEvent.click(await screen.findByRole('button', { name: /Load/ }))

    await waitFor(() =>
      expect(mockLoad).toHaveBeenCalledWith(workspace, undefined),
    )
  })

  // Review on #1144: with every button disabled, there is no way out meanwhile
  it('opens the workspace without a token that never comes', async () => {
    const getToken = vi.fn(async () => 'token')
    useCredentialStore.setState({ getToken })
    render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
    fireEvent.click(await screen.findByText('Mine'))
    getToken.mockReturnValue(new Promise(() => {}))
    fireEvent.click(screen.getByRole('button', { name: 'Open Workspace' }))
    const confirm = await screen.findByRole('button', { name: /Load/ })
    vi.useFakeTimers()
    try {
      fireEvent.click(confirm)
      await vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS - 1)
      expect(mockLoad).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(mockLoad).toHaveBeenCalledWith(workspace, undefined)
    } finally {
      vi.useRealTimers()
    }
  })

  // It reads from NDEx before it replaces the database: until then another
  // workspace could be opened, or the user could leave and go on editing
  it('can only wait while a workspace is opening, and again be used if it fails', async () => {
    let fail: (e: Error) => void = () => {}
    mockLoad.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject
      }),
    )
    const handleClose = vi.fn()
    render(<LoadWorkspaceDialog open handleClose={handleClose} />)
    fireEvent.click(await screen.findByText('Mine'))
    fireEvent.click(screen.getByTestId('load-workspace-open-button'))
    const confirm = await screen.findByTestId('confirmation-dialog-confirm')
    fireEvent.click(confirm)
    // A second click while the confirmation fades out
    fireEvent.click(confirm)

    expect(await screen.findByRole('progressbar')).toBeTruthy()
    expect(
      screen.getByTestId('load-workspace-opening-status').textContent,
    ).toBe('Opening workspace...')
    const buttons = ['open', 'cancel', 'delete'].map(
      (name) =>
        screen.getByTestId(
          `load-workspace-${name}-button`,
        ) as HTMLButtonElement,
    )
    expect(buttons.map((button) => button.disabled)).toEqual([true, true, true])
    const radio = screen
      .getByTestId('load-workspace-radio-ws-1')
      .querySelector('input') as HTMLInputElement
    fireEvent.click(screen.getByText('Mine'))
    expect(radio.checked).toBe(true)
    await waitFor(() => expect(mockLoad).toHaveBeenCalledTimes(1))

    fail(new Error('stop here'))

    await waitFor(() =>
      expect(buttons.map((button) => button.disabled)).toEqual([
        false,
        false,
        false,
      ]),
    )
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(handleClose).not.toHaveBeenCalled()
  })
})
