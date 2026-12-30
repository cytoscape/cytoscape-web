import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useCredentialStore } from '../../../data/hooks/stores/CredentialStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { FALLBACK_STYLE_ID } from '../../../models/VisualStyleModel'
import { setDefault } from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { LoadWorkspaceDialog, TOKEN_TIMEOUT_MS } from './LoadWorkspaceDialog'

const { mockLoad, mockFetch, mockDelete, workspace } = vi.hoisted(() => ({
  mockLoad: vi.fn(),
  mockFetch: vi.fn(),
  mockDelete: vi.fn(),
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
  fetchMyNdexWorkspaces: mockFetch,
  deleteNdexWorkspace: mockDelete,
}))

describe('LoadWorkspaceDialog', () => {
  beforeEach(() => {
    // Rejects, so that the dialog does not go on to reload the page
    mockLoad.mockReset().mockRejectedValue(new Error('stop here'))
    mockFetch.mockReset().mockResolvedValue([workspace])
    mockDelete.mockReset().mockResolvedValue(undefined)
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
      'Are you sure you want to load the workspace "Mine"? This will replace all existing networks, styles and filters in your workspace' +
        (warns ? ' and reset your changes to built-in styles' : '') +
        '. Your favorite styles are kept. This action cannot be undone.',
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

  // It used to reload the page, which closed the dialog after each deletion
  describe('deleting a workspace', () => {
    const other = { ...workspace, workspaceId: 'ws-2', name: 'Other' }
    const reload = vi.fn()

    const confirmDelete = async (name: string): Promise<HTMLElement> => {
      fireEvent.click(await screen.findByText(name))
      fireEvent.click(screen.getByTestId('load-workspace-delete-button'))
      const confirm = await screen.findByTestId(
        'load-workspace-delete-confirm-button',
      )
      fireEvent.click(confirm)
      return confirm
    }

    beforeEach(() => {
      // As NDEx does, a list requested after a deletion does not have it
      let saved = [workspace, other]
      mockFetch.mockImplementation(async () => saved)
      mockDelete.mockImplementation(async (id: string) => {
        saved = saved.filter((w) => w.workspaceId !== id)
      })
      reload.mockReset()
      vi.stubGlobal('location', { ...window.location, reload })
      useWorkspaceStore.setState((state) => ({
        workspace: { ...state.workspace, id: 'ws-1', isRemote: true },
      }))
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('removes each one from the list and stays open for the next', async () => {
      const handleClose = vi.fn()
      render(<LoadWorkspaceDialog open handleClose={handleClose} />)

      await confirmDelete('Other')
      await waitFor(() => expect(screen.queryByText('Other')).toBeNull())
      expect(screen.getByText('Mine')).toBeTruthy()
      expect(
        (
          screen.getByTestId(
            'load-workspace-delete-button',
          ) as HTMLButtonElement
        ).disabled,
      ).toBe(true)
      // Not the current workspace, which is still the one on NDEx
      expect(useWorkspaceStore.getState().workspace.isRemote).toBe(true)
      await waitFor(() =>
        expect(
          screen.queryByTestId('load-workspace-delete-confirm-button'),
        ).toBeNull(),
      )

      await confirmDelete('Mine')
      expect(await screen.findByText(/No workspaces available/)).toBeTruthy()

      expect(mockDelete.mock.calls.map(([id]) => id)).toEqual(['ws-2', 'ws-1'])
      expect(reload).not.toHaveBeenCalled()
      expect(handleClose).not.toHaveBeenCalled()
    })

    it('makes the current workspace a local one, without a reload', async () => {
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
      await confirmDelete('Mine')

      await waitFor(() => expect(screen.queryByText('Mine')).toBeNull())
      const current = useWorkspaceStore.getState().workspace
      expect(current.id).toBe('ws-1')
      expect(current.isRemote).toBe(false)
      expect(reload).not.toHaveBeenCalled()
    })

    it('keeps the workspace when the deletion fails', async () => {
      mockDelete.mockRejectedValue(new Error('x'))
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
      await confirmDelete('Mine')

      await waitFor(() =>
        expect(
          screen.queryByTestId('load-workspace-delete-confirm-button'),
        ).toBeNull(),
      )
      expect(screen.getByText('Mine')).toBeTruthy()
      expect(useWorkspaceStore.getState().workspace.isRemote).toBe(true)
    })

    it('sends one request for two clicks', async () => {
      let finish: () => void = () => {}
      mockDelete.mockReturnValue(new Promise<void>((r) => (finish = r)))
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
      const confirm = await confirmDelete('Mine')
      fireEvent.click(confirm)
      await waitFor(() => expect(mockDelete).toHaveBeenCalled())
      mockFetch.mockResolvedValue([other])
      await act(async () => finish())

      await waitFor(() => expect(screen.queryByText('Mine')).toBeNull())
      expect(mockDelete).toHaveBeenCalledTimes(1)
    })

    // Review on #1148: with both buttons disabled, there is no way out meanwhile
    it('gives up on a token that never comes', async () => {
      const getToken = vi.fn(async () => 'token')
      useCredentialStore.setState({ getToken })
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)
      fireEvent.click(await screen.findByText('Mine'))
      fireEvent.click(screen.getByTestId('load-workspace-delete-button'))
      const confirm = (await screen.findByTestId(
        'load-workspace-delete-confirm-button',
      )) as HTMLButtonElement
      getToken.mockReturnValue(new Promise(() => {}))
      vi.useFakeTimers()
      try {
        fireEvent.click(confirm)
        await act(() => vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS - 1))
        expect(confirm.disabled).toBe(true)
        await act(() => vi.advanceTimersByTimeAsync(1))
        expect(confirm.disabled).toBe(false)
      } finally {
        vi.useRealTimers()
      }
      expect(mockDelete).not.toHaveBeenCalled()
      expect(screen.getByText('Mine')).toBeTruthy()
    })

    // A reopened dialog shows the list it had while it asks for a new one
    it('replaces a list requested before with a newer one', async () => {
      const handleClose = vi.fn()
      const { rerender } = render(
        <LoadWorkspaceDialog open handleClose={handleClose} />,
      )
      await screen.findByText('Mine')
      let answerOld: (workspaces: unknown[]) => void = () => {}
      mockFetch.mockReturnValueOnce(new Promise((r) => (answerOld = r)))
      rerender(<LoadWorkspaceDialog open={false} handleClose={handleClose} />)
      rerender(<LoadWorkspaceDialog open handleClose={handleClose} />)
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
      let answerNew: (workspaces: unknown[]) => void = () => {}
      mockFetch.mockReturnValueOnce(new Promise((r) => (answerNew = r)))

      // Gone at once, before the new list arrives
      await confirmDelete('Mine')
      await waitFor(() => expect(screen.queryByText('Mine')).toBeNull())
      await act(async () => answerOld([workspace, other]))
      expect(screen.queryByText('Mine')).toBeNull()
      expect(screen.getByText('Other')).toBeTruthy()

      // Saved from elsewhere since the first list
      await act(async () =>
        answerNew([other, { ...other, workspaceId: 'ws-3', name: 'Third' }]),
      )
      expect(await screen.findByText('Third')).toBeTruthy()
      expect(screen.queryByText('Mine')).toBeNull()
    })
  })

  // #1145: an empty list means "no workspaces" only once NDEx has said so
  describe('while the list is not known', () => {
    const EMPTY = /No workspaces available/
    const FAILED = /could not be loaded/

    it('shows a spinner until the workspaces arrive', async () => {
      let resolve: (workspaces: unknown[]) => void = () => {}
      mockFetch.mockReturnValue(new Promise((r) => (resolve = r)))
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)

      expect(screen.getByRole('progressbar')).toBeTruthy()
      expect(screen.queryByText(EMPTY)).toBeNull()

      await waitFor(() => expect(mockFetch).toHaveBeenCalled())
      resolve([workspace])

      expect(await screen.findByText('Mine')).toBeTruthy()
      expect(screen.queryByRole('progressbar')).toBeNull()
    })

    it('says there are no workspaces once NDEx returns none', async () => {
      mockFetch.mockResolvedValue([])
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)

      expect(screen.queryByText(EMPTY)).toBeNull()
      expect(await screen.findByText(EMPTY)).toBeTruthy()
      expect(screen.queryByRole('progressbar')).toBeNull()
    })

    it.each([
      ['the request fails', () => mockFetch.mockRejectedValue(new Error('x'))],
      [
        'there is no token',
        () =>
          useCredentialStore.setState({
            getToken: async () => {
              throw new Error('expired')
            },
          }),
      ],
    ])('does not say there are none when %s', async (_label, arrange) => {
      arrange()
      render(<LoadWorkspaceDialog open handleClose={vi.fn()} />)

      expect(await screen.findByText(FAILED)).toBeTruthy()
      expect(screen.queryByText(EMPTY)).toBeNull()
      expect(screen.queryByRole('progressbar')).toBeNull()
    })

    // The dialog stays mounted between openings
    it('loads again when reopened, ignoring an earlier request', async () => {
      let failFirst: (e: Error) => void = () => {}
      mockFetch.mockReturnValueOnce(
        new Promise((_resolve, reject) => (failFirst = reject)),
      )
      let resolveSecond: (workspaces: unknown[]) => void = () => {}
      mockFetch.mockReturnValueOnce(new Promise((r) => (resolveSecond = r)))
      const handleClose = vi.fn()
      const { rerender } = render(
        <LoadWorkspaceDialog open handleClose={handleClose} />,
      )
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
      rerender(<LoadWorkspaceDialog open={false} handleClose={handleClose} />)
      rerender(<LoadWorkspaceDialog open handleClose={handleClose} />)
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))

      await act(async () => failFirst(new Error('x')))
      expect(screen.getByRole('progressbar')).toBeTruthy()
      expect(screen.queryByText(FAILED)).toBeNull()

      resolveSecond([workspace])
      expect(await screen.findByText('Mine')).toBeTruthy()
    })
  })
})
