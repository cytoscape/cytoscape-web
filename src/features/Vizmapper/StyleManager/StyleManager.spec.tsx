import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useUndoStore } from '@/data/hooks/stores/UndoStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import { FALLBACK_STYLE_ID } from '@/models/VisualStyleModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { StyleManager } from './StyleManager'

// jsdom has no canvas, so the real renderer cannot rasterize — and spinning up
// cytoscape here would only make these tests slow and noisy.
vi.mock('./preview/renderStylePreview', () => ({
  renderStylePreview: vi.fn().mockResolvedValue('data:image/png;base64,stub'),
  resetStylePreviewForTesting: vi.fn(),
}))

const NETWORK_ID: IdType = 'style-manager-network'
const OTHER_NETWORK_ID: IdType = 'style-manager-other-network'

const store = () => useVisualStyleStore.getState()
const assignedOf = (networkId: IdType): IdType =>
  store().bindings[networkId].styleId
const modified = (networkId: IdType): boolean | undefined =>
  useWorkspaceStore.getState().workspace.networkModified[networkId]

/** A new workspace style no network uses yet. */
const addStyle = (name: string): IdType => {
  let newId: IdType | undefined
  act(() => {
    newId = store().createStyle(name, createVisualStyle())
  })
  return newId as IdType
}

describe('StyleManager', () => {
  let defaultId: IdType

  beforeEach(() => {
    // Workspace and undo state are module-level singletons too: without these
    // a test's posted edits and networkModified flags leak into the next one.
    act(() => {
      store().deleteAll()
      useUndoStore.getState().deleteAllStacks()
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          currentNetworkId: NETWORK_ID,
          networkIds: [NETWORK_ID],
          networkModified: {},
        },
      })
      defaultId = store().bindNetworkStyle(NETWORK_ID, {
        visualStyle: createVisualStyle(),
        name: 'Default',
        fromCx2: false,
      }) as IdType
    })
  })

  it('renders nothing for a network without a style', () => {
    render(<StyleManager networkId="unknown-network" />)
    expect(screen.queryByTestId('style-manager')).toBeNull()
  })

  it("shows the network's style name in the selector", () => {
    render(<StyleManager networkId={NETWORK_ID} />)
    expect(screen.getByTestId('style-manager-active-name').textContent).toBe(
      'Default',
    )
  })

  it('allows deleting a workspace style even when it is the only one', () => {
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    expect(
      screen
        .getByTestId('style-manager-delete-menu-item')
        .getAttribute('aria-disabled'),
    ).toBeNull()
  })

  it('cannot rename or delete a built-in', () => {
    act(() => {
      store().assignStyle(NETWORK_ID, FALLBACK_STYLE_ID)
    })
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    for (const item of ['rename', 'delete']) {
      expect(screen.queryByTestId(`style-manager-${item}-menu-item`)).toBeNull()
    }
  })

  // #1070
  describe('favorites', () => {
    it('toggles Favorite from the menu, checked on a favorite', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      expect(screen.queryByTestId('style-manager-favorite-star')).toBeNull()

      fireEvent.click(screen.getByTestId('style-manager-menu-button'))
      const add = screen.getByTestId('style-manager-favorite-menu-item')
      expect(add.textContent).toBe('Favorite')
      expect(add.getAttribute('role')).toBe('menuitemcheckbox')
      expect(add.getAttribute('aria-checked')).toBe('false')
      fireEvent.click(add)

      expect(store().styles[defaultId].favorite).toBe(true)
      expect(screen.getByTestId('style-manager-favorite-star')).toBeDefined()
      // The flag is not in any network's CX2
      expect(modified(NETWORK_ID)).toBeFalsy()

      fireEvent.click(screen.getByTestId('style-manager-menu-button'))
      const remove = screen.getByTestId('style-manager-favorite-menu-item')
      expect(remove.textContent).toBe('Favorite')
      expect(remove.getAttribute('aria-checked')).toBe('true')
      fireEvent.click(remove)

      expect(store().styles[defaultId].favorite).toBeFalsy()
      expect(screen.queryByTestId('style-manager-favorite-star')).toBeNull()
    })

    it('marks a built-in style with a lock', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      expect(screen.queryByTestId('style-manager-builtin-lock')).toBeNull()

      act(() => {
        store().assignStyle(NETWORK_ID, FALLBACK_STYLE_ID)
      })
      expect(screen.getByTestId('style-manager-builtin-lock')).toBeDefined()
    })

    it('offers no favorite item for a preset', () => {
      act(() => {
        store().assignStyle(NETWORK_ID, FALLBACK_STYLE_ID)
      })
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-menu-button'))

      expect(
        screen.queryByTestId('style-manager-favorite-menu-item'),
      ).toBeNull()
    })

    it('toggles a favorite from a tile of the Styles dialog', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-active-name'))
      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${defaultId}-menu-button`),
      )
      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${defaultId}-action-favorite`),
      )

      expect(store().styles[defaultId].favorite).toBe(true)
    })

    it('toggles a favorite from the star of a tile, keeping the dialog', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-active-name'))
      const star = (): HTMLElement =>
        screen.getByTestId(`style-picker-tile-${defaultId}-favorite-star`)

      fireEvent.click(star())
      expect(store().styles[defaultId].favorite).toBe(true)
      expect(star().getAttribute('aria-pressed')).toBe('true')

      fireEvent.click(star())
      expect(store().styles[defaultId].favorite).toBeFalsy()
      expect(star().getAttribute('aria-pressed')).toBe('false')
      expect(screen.getByTestId('style-picker-dialog')).toBeDefined()
    })

    it('says deleting a favorite also removes it from Favorites', () => {
      act(() => {
        store().setFavorite(defaultId, true)
      })
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-menu-button'))
      fireEvent.click(screen.getByTestId('style-manager-delete-menu-item'))

      expect(
        screen.getByTestId('style-manager-delete-dialog').textContent,
      ).toContain('It is also removed from your Favorites.')
    })
  })

  it('duplicates the style without changing what the network uses', () => {
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    fireEvent.click(screen.getByTestId('style-manager-duplicate-menu-item'))

    const names = Object.values(store().styles)
      .filter((style) => style.kind === 'workspace')
      .map((style) => style.name)
    expect(names.sort()).toEqual(['Copy of Default', 'Default'])
    expect(assignedOf(NETWORK_ID)).toBe(defaultId)
    // A style no network uses changes nothing a network draws or saves.
    expect(modified(NETWORK_ID)).toBeUndefined()
  })

  it('creates a named style via the dialog and assigns it, undoably', () => {
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    fireEvent.click(screen.getByTestId('style-manager-new-menu-item'))

    fireEvent.change(screen.getByTestId('style-name-input'), {
      target: { value: 'Publication' },
    })
    fireEvent.click(screen.getByTestId('style-name-confirm-button'))

    const assigned = store().styles[assignedOf(NETWORK_ID)]
    expect(assigned.name).toBe('Publication')
    const stack = useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack
    expect(stack[stack.length - 1].undoParams).toEqual([NETWORK_ID, defaultId])
    // Review on #1063: the stored name, not the new style's id
    expect(stack[stack.length - 1].description).toBe('Use style "Publication"')
  })

  // Review on #1063: assigning notifies listeners (style:assigned); an
  // assignment one makes in response must be undone first
  it('records an assignment before listeners can respond to it', () => {
    const otherId = addStyle('Other')
    const thenId = addStyle('Then')
    const unsubscribe = useVisualStyleStore.subscribe((state, prev) => {
      if (
        state.bindings[NETWORK_ID]?.styleId === otherId &&
        prev.bindings[NETWORK_ID]?.styleId !== otherId
      ) {
        useUndoStore.getState().setUndoStack(NETWORK_ID, [
          ...(useUndoStore.getState().undoRedoStacks[NETWORK_ID]?.undoStack ??
            []),
          {
            undoCommand: UndoCommandType.ASSIGN_STYLE,
            description: 'listener',
            undoParams: [NETWORK_ID, otherId],
            redoParams: [NETWORK_ID, thenId],
          },
        ])
        store().assignStyle(NETWORK_ID, thenId)
      }
    })
    try {
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(screen.getByTestId(`style-picker-tile-${otherId}`))
    } finally {
      unsubscribe()
    }

    const stack = useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack
    expect(stack.map((edit) => edit.redoParams[1])).toEqual([otherId, thenId])
    expect(assignedOf(NETWORK_ID)).toBe(thenId)
  })

  it('renames the style and marks every network using it modified', () => {
    act(() => {
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkIds: [NETWORK_ID, OTHER_NETWORK_ID],
        },
      })
      store().bindNetworkLike(OTHER_NETWORK_ID, NETWORK_ID)
    })
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    fireEvent.click(screen.getByTestId('style-manager-rename-menu-item'))

    fireEvent.change(screen.getByTestId('style-name-input'), {
      target: { value: 'Renamed' },
    })
    fireEvent.click(screen.getByTestId('style-name-confirm-button'))

    expect(store().styles[defaultId].name).toBe('Renamed')
    expect(modified(NETWORK_ID)).toBe(true)
    expect(modified(OTHER_NETWORK_ID)).toBe(true)
  })

  it('deletes after confirmation, moving its networks to Minimal', () => {
    act(() => {
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkIds: [NETWORK_ID, OTHER_NETWORK_ID],
        },
      })
      store().bindNetworkLike(OTHER_NETWORK_ID, NETWORK_ID)
      useUndoStore.getState().setUndoStack(NETWORK_ID, [
        {
          undoCommand: UndoCommandType.ASSIGN_STYLE,
          description: 'an older edit',
          undoParams: [NETWORK_ID, FALLBACK_STYLE_ID],
          redoParams: [NETWORK_ID, defaultId],
        },
      ])
    })
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    fireEvent.click(screen.getByTestId('style-manager-delete-menu-item'))

    // The dialog says what happens to the networks using it
    expect(
      screen.getByTestId('style-manager-delete-dialog').textContent,
    ).toContain('2 networks use it and will use “Minimal” instead.')
    fireEvent.click(screen.getByTestId('style-manager-delete-confirm-button'))

    expect(store().styles[defaultId]).toBeUndefined()
    expect(assignedOf(NETWORK_ID)).toBe(FALLBACK_STYLE_ID)
    expect(assignedOf(OTHER_NETWORK_ID)).toBe(FALLBACK_STYLE_ID)
    expect(modified(OTHER_NETWORK_ID)).toBe(true)
    // An edit naming the deleted style cannot be replayed: history cleared
    expect(
      useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack,
    ).toEqual([])
  })

  // Review on #1063: a style deleted in another tab while its Delete dialog is
  // open must not turn the dialog onto this network's style
  it('confirms nothing once the dialog style is deleted elsewhere', () => {
    const otherId = addStyle('Other')
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-picker-button'))
    fireEvent.click(
      screen.getByTestId(`style-picker-tile-${otherId}-menu-button`),
    )
    fireEvent.click(
      screen.getByTestId(`style-picker-tile-${otherId}-action-delete`),
    )
    act(() => {
      store().deleteStyle(otherId)
    })

    expect(
      screen.getByTestId('style-manager-delete-dialog').textContent,
    ).toContain('This style no longer exists.')
    const confirm = screen.getByTestId('style-manager-delete-confirm-button')
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.click(confirm)
    expect(store().styles[defaultId]).toBeDefined()
    expect(assignedOf(NETWORK_ID)).toBe(defaultId)
  })

  // #1060 phase 6
  describe('shared notice and Reset to Original', () => {
    const shareWithOther = () =>
      act(() => {
        useWorkspaceStore.setState({
          workspace: {
            ...useWorkspaceStore.getState().workspace,
            networkIds: [NETWORK_ID, OTHER_NETWORK_ID],
          },
        })
        store().bindNetworkLike(OTHER_NETWORK_ID, NETWORK_ID)
      })

    it('shows the notice only while another workspace network shares the style', () => {
      const { unmount } = render(<StyleManager networkId={NETWORK_ID} />)
      expect(screen.queryByTestId('style-manager-shared-notice')).toBeNull()
      unmount()

      shareWithOther()
      render(<StyleManager networkId={NETWORK_ID} />)
      expect(
        screen.getByTestId('style-manager-shared-notice').textContent,
      ).toBe('Used by 2 networks — changes apply to all.')
    })

    it('does not count a Hierarchy Viewer subnetwork as sharing', () => {
      act(() => {
        store().bindNetworkLike(`${NETWORK_ID}_7`, NETWORK_ID)
      })
      render(<StyleManager networkId={NETWORK_ID} />)
      expect(screen.queryByTestId('style-manager-shared-notice')).toBeNull()
    })

    it('resets an edited built-in after confirmation', () => {
      act(() => {
        store().assignStyle(NETWORK_ID, FALLBACK_STYLE_ID)
      })
      const { unmount } = render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-menu-button'))
      expect(
        screen
          .getByTestId('style-manager-reset-menu-item')
          .getAttribute('aria-disabled'),
      ).toBe('true')
      unmount()

      const original =
        store().styles[FALLBACK_STYLE_ID].visualStyle.nodeShape.defaultValue
      act(() => {
        store().setDefault(NETWORK_ID, 'nodeShape' as any, 'diamond')
      })
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-menu-button'))
      fireEvent.click(screen.getByTestId('style-manager-reset-menu-item'))
      const dialog = screen.getByTestId('style-manager-reset-dialog')
      expect(dialog.textContent).toContain('Reset Built-in Style')
      expect(dialog.textContent).toContain('This cannot be undone.')
      fireEvent.click(screen.getByTestId('style-manager-reset-confirm-button'))

      expect(
        store().styles[FALLBACK_STYLE_ID].visualStyle.nodeShape.defaultValue,
      ).toBe(original)
    })

    it('offers no Reset for a workspace style', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      fireEvent.click(screen.getByTestId('style-manager-menu-button'))
      expect(screen.queryByTestId('style-manager-reset-menu-item')).toBeNull()
    })
  })

  it('has no Save to Workspace or Apply from Workspace items', () => {
    render(<StyleManager networkId={NETWORK_ID} />)
    fireEvent.click(screen.getByTestId('style-manager-menu-button'))
    expect(
      screen.queryByTestId('style-manager-save-to-library-menu-item'),
    ).toBeNull()
    expect(
      screen.queryByTestId('style-manager-open-library-menu-item'),
    ).toBeNull()
  })

  describe('style picker', () => {
    it('opens the picker on click', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      expect(screen.queryByTestId('style-picker-dialog')).toBeNull()

      fireEvent.click(screen.getByTestId('style-manager-picker-button'))

      expect(screen.getByTestId('style-picker-dialog')).toBeDefined()
    })

    it('assigns a style from a tile and records an undoable edit', () => {
      const publicationId = addStyle('Publication')
      render(<StyleManager networkId={NETWORK_ID} />)

      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(screen.getByTestId(`style-picker-tile-${publicationId}`))

      expect(assignedOf(NETWORK_ID)).toBe(publicationId)
      // Only ids travel on the stack, never style content.
      const stack = useUndoStore.getState().undoRedoStacks[NETWORK_ID].undoStack
      const lastEdit = stack[stack.length - 1]
      expect(lastEdit.undoCommand).toBe(UndoCommandType.ASSIGN_STYLE)
      expect(lastEdit.description).toBe('Use style "Publication"')
      expect(lastEdit.redoParams).toEqual([NETWORK_ID, publicationId])
      expect(lastEdit.undoParams).toEqual([NETWORK_ID, defaultId])
    })

    it('assigns a built-in without copying it', () => {
      render(<StyleManager networkId={NETWORK_ID} />)
      const countBefore = Object.keys(store().styles).length

      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${FALLBACK_STYLE_ID}`),
      )

      expect(assignedOf(NETWORK_ID)).toBe(FALLBACK_STYLE_ID)
      expect(Object.keys(store().styles)).toHaveLength(countBefore)
    })

    it('closes the picker after assigning', async () => {
      const publicationId = addStyle('Publication')
      render(<StyleManager networkId={NETWORK_ID} />)

      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(screen.getByTestId(`style-picker-tile-${publicationId}`))

      // waitFor, not a bare assertion: the Dialog stays mounted for the length
      // of its exit transition.
      await waitFor(() =>
        expect(screen.queryByTestId('style-picker-dialog')).toBeNull(),
      )
    })

    it("renames the style a tile menu targeted, not the network's", () => {
      // The rename dialog is shared with the MoreVert menu, which always means
      // "the network's style": a tile has to be able to override that target.
      const publicationId = addStyle('Publication')
      render(<StyleManager networkId={NETWORK_ID} />)

      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${publicationId}-menu-button`),
      )
      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${publicationId}-action-rename`),
      )
      fireEvent.change(screen.getByTestId('style-name-input'), {
        target: { value: 'Renamed From Tile' },
      })
      fireEvent.click(screen.getByTestId('style-name-confirm-button'))

      expect(store().styles[publicationId].name).toBe('Renamed From Tile')
      expect(store().styles[defaultId].name).toBe('Default')
    })

    describe('keeps the picker open around tile Rename / Delete', () => {
      // Both dialogs close with the same exit transition, so once the
      // rename/delete dialog has unmounted a closed picker would have too.
      const expectPickerStillOpen = async (dialogTestId: string) => {
        await waitFor(() =>
          expect(screen.queryByTestId(dialogTestId)).toBeNull(),
        )
        expect(screen.getByTestId('style-picker-dialog')).toBeDefined()
      }

      const chooseTileAction = (styleId: IdType, action: string): void => {
        fireEvent.click(screen.getByTestId('style-manager-picker-button'))
        fireEvent.click(
          screen.getByTestId(`style-picker-tile-${styleId}-menu-button`),
        )
        fireEvent.click(
          screen.getByTestId(`style-picker-tile-${styleId}-action-${action}`),
        )
      }

      it('after renaming, showing the new name', async () => {
        const publicationId = addStyle('Publication')
        render(<StyleManager networkId={NETWORK_ID} />)

        chooseTileAction(publicationId, 'rename')
        fireEvent.change(screen.getByTestId('style-name-input'), {
          target: { value: 'Renamed In Place' },
        })
        fireEvent.click(screen.getByTestId('style-name-confirm-button'))

        await expectPickerStillOpen('style-name-dialog')
        expect(
          screen.getByTestId(`style-picker-tile-${publicationId}-name`)
            .textContent,
        ).toBe('Renamed In Place')
      })

      it('after cancelling a rename', async () => {
        const publicationId = addStyle('Publication')
        render(<StyleManager networkId={NETWORK_ID} />)

        chooseTileAction(publicationId, 'rename')
        fireEvent.click(screen.getByTestId('style-name-cancel-button'))

        await expectPickerStillOpen('style-name-dialog')
      })

      it('after deleting, without the deleted tile', async () => {
        const publicationId = addStyle('Publication')
        render(<StyleManager networkId={NETWORK_ID} />)

        chooseTileAction(publicationId, 'delete')
        fireEvent.click(
          screen.getByTestId('style-manager-delete-confirm-button'),
        )

        await expectPickerStillOpen('style-manager-delete-dialog')
        expect(
          screen.queryByTestId(`style-picker-tile-${publicationId}`),
        ).toBeNull()
      })

      it('after cancelling a delete', async () => {
        const publicationId = addStyle('Publication')
        render(<StyleManager networkId={NETWORK_ID} />)

        chooseTileAction(publicationId, 'delete')
        fireEvent.click(
          screen.getByTestId('style-manager-delete-cancel-button'),
        )

        await expectPickerStillOpen('style-manager-delete-dialog')
        expect(
          screen.getByTestId(`style-picker-tile-${publicationId}`),
        ).toBeDefined()
      })
    })

    it('does not assign a style when a tile menu is opened', () => {
      const publicationId = addStyle('Publication')
      render(<StyleManager networkId={NETWORK_ID} />)

      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${publicationId}-menu-button`),
      )

      // Without stopPropagation on the menu button the tile's own click handler
      // would assign the style as a side effect of opening its menu.
      expect(assignedOf(NETWORK_ID)).toBe(defaultId)
    })
  })
})
