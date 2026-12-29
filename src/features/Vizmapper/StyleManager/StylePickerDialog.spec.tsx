import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { FALLBACK_STYLE_ID } from '@/models/VisualStyleModel'
import { PRESET_VISUAL_STYLES } from '@/models/VisualStyleModel/impl/presetVisualStyles'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { renderStylePreview } from './preview/renderStylePreview'
import { StylePickerDialog } from './StylePickerDialog'

// jsdom cannot rasterize a canvas, so the real renderer is stubbed; the tiles'
// job here is to appear and be clickable, not to draw.
vi.mock('./preview/renderStylePreview', () => ({
  renderStylePreview: vi.fn().mockResolvedValue('data:image/png;base64,stub'),
  resetStylePreviewForTesting: vi.fn(),
}))

const NETWORK_ID: IdType = 'picker-network'
const UNOPENED_NETWORK_ID: IdType = 'never-opened-network'

const noopHandlers = {
  onClose: vi.fn(),
  onSwitch: vi.fn(),
  onRename: vi.fn(),
  onDuplicate: vi.fn(),
  onDelete: vi.fn(),
  onReset: vi.fn(),
  onToggleFavorite: vi.fn(),
}

const renderDialog = (
  overrides: Partial<typeof noopHandlers> = {},
): typeof noopHandlers => {
  const handlers = { ...noopHandlers, ...overrides }
  render(<StylePickerDialog open networkId={NETWORK_ID} {...handlers} />)
  return handlers
}

const store = () => useVisualStyleStore.getState()

/** The names on the tiles, in the order the grid shows them. */
const tileNames = (): Array<string | null> =>
  within(screen.getByTestId('style-picker-grid'))
    .getAllByTestId(/^style-picker-tile-.+-name$/)
    .map((element) => element.textContent)

const PRESET_NAMES = PRESET_VISUAL_STYLES.map((preset) => preset.name).sort(
  (a, b) => a.localeCompare(b),
)

/** A workspace style no network uses. */
const addStyle = (name: string): IdType => {
  let id: IdType | undefined
  act(() => {
    id = store().createStyle(name, createVisualStyle())
  })
  return id as IdType
}

describe('StylePickerDialog', () => {
  let ownId: IdType

  beforeEach(() => {
    vi.clearAllMocks()
    act(() => {
      store().deleteAll()
      ownId = store().bindNetworkStyle(NETWORK_ID, {
        visualStyle: createVisualStyle(),
        name: 'Default',
        fromCx2: false,
      }) as IdType
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          currentNetworkId: NETWORK_ID,
          networkIds: [NETWORK_ID],
        },
      })
    })
  })

  it("shows the network's style and marks it selected", async () => {
    renderDialog()

    const tile = screen.getByTestId(`style-picker-tile-${ownId}`)
    expect(tile.getAttribute('aria-selected')).toBe('true')
    expect(
      screen.getByTestId(`style-picker-tile-${ownId}-selected-badge`),
    ).toBeDefined()
    // Rendered through the (stubbed) preview pipeline rather than left blank.
    await waitFor(() =>
      expect(
        screen.getByTestId(`style-picker-tile-${ownId}-thumbnail`),
      ).toBeDefined(),
    )
  })

  // #1154
  it('draws each thumbnail with the options of its own style', async () => {
    const render = vi.mocked(renderStylePreview)
    render.mockClear()
    renderDialog()
    const { visualStyle, dependencies } = store().styles[ownId]
    await waitFor(() =>
      expect(render).toHaveBeenCalledWith(visualStyle, dependencies),
    )

    act(() =>
      store().setStyleDependencies(NETWORK_ID, { nodeSizeLocked: true }),
    )

    await waitFor(() =>
      expect(render).toHaveBeenLastCalledWith(visualStyle, {
        ...dependencies,
        nodeSizeLocked: true,
      }),
    )
  })

  // An option of a listbox hides the buttons inside it from screen readers
  it('is a grid, whose cells may hold the star and menu buttons', () => {
    renderDialog()

    const grid = screen.getByRole('grid', { name: 'Styles' })
    const cells = within(within(grid).getByRole('row')).getAllByRole('gridcell')
    expect(cells).toHaveLength(Object.keys(store().styles).length)
    expect(within(cells[0]).getAllByRole('button')).toHaveLength(2)
  })

  // #1094: one grid, no sections
  it('lists every style by name, with the presets last', () => {
    addStyle('Zulu')
    const favorite = addStyle('Mike')
    addStyle('alpha')
    act(() => {
      store().setFavorite(favorite, true)
    })
    renderDialog()

    expect(tileNames()).toEqual([
      'alpha',
      'Default',
      'Mike',
      'Zulu',
      ...PRESET_NAMES,
    ])
  })

  it('assigns on click, never copies', () => {
    const otherId = addStyle('Publication')
    const handlers = renderDialog()
    const countBefore = Object.keys(store().styles).length

    fireEvent.click(screen.getByTestId(`style-picker-tile-${otherId}`))
    fireEvent.click(
      screen.getByTestId(`style-picker-tile-${FALLBACK_STYLE_ID}`),
    )

    expect(handlers.onSwitch).toHaveBeenNthCalledWith(1, otherId)
    expect(handlers.onSwitch).toHaveBeenNthCalledWith(2, FALLBACK_STYLE_ID)
    expect(Object.keys(store().styles)).toHaveLength(countBefore)
  })

  it('filters the styles by the search query', () => {
    addStyle('Publication')
    renderDialog()

    fireEvent.change(screen.getByTestId('style-picker-search'), {
      target: { value: 'publi' },
    })

    expect(tileNames()).toEqual(['Publication'])
  })

  it('reports when nothing matches instead of showing an empty grid', () => {
    renderDialog()

    fireEvent.change(screen.getByTestId('style-picker-search'), {
      target: { value: 'nothing-like-this' },
    })

    expect(screen.getByTestId('style-picker-no-matches')).toBeDefined()
    expect(screen.queryByTestId('style-picker-grid')).toBeNull()
    expect(screen.queryByTestId('style-picker-click-hint')).toBeNull()
  })

  it('says once, above the grid, what a click does', () => {
    renderDialog()

    expect(screen.getByTestId('style-picker-click-hint').textContent).toContain(
      'Click to use',
    )
    expect(screen.getByTestId('style-picker-grid').textContent).not.toContain(
      'Click to use',
    )
  })

  // A browser with nothing to lose: DIALOG_DISMISS_POLICY.md exception
  it('closes on Escape and on its Close button', () => {
    const handlers = renderDialog()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(handlers.onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('style-picker-close-button'))
    expect(handlers.onClose).toHaveBeenCalledTimes(2)
  })

  it('badges each style with how many workspace networks use it', () => {
    act(() => {
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkIds: [NETWORK_ID, 'second'],
        },
      })
      store().bindNetworkLike('second', NETWORK_ID)
      // A Hierarchy Viewer subnetwork: not a workspace network, not counted
      store().bindNetworkLike(`${NETWORK_ID}_42`, NETWORK_ID)
    })
    const unused = addStyle('Unused')
    renderDialog()

    const badge = screen.getByTestId(`style-picker-tile-${ownId}-usage-badge`)
    expect(badge.textContent).toBe('2')
    expect(badge.getAttribute('aria-label')).toBe('Used by 2 networks')
    expect(
      screen.queryByTestId(`style-picker-tile-${unused}-usage-badge`),
    ).toBeNull()
  })

  it('caps the count on the usage badge, not in its label', () => {
    act(() => {
      const others = Array.from({ length: 100 }, (_, i) => `other-${i}`)
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkIds: [NETWORK_ID, ...others],
        },
      })
      others.forEach((id) => store().bindNetworkLike(id, NETWORK_ID))
    })
    renderDialog()

    const badge = screen.getByTestId(`style-picker-tile-${ownId}-usage-badge`)
    expect(badge.textContent).toBe('99+')
    expect(badge.getAttribute('aria-label')).toBe('Used by 101 networks')
  })

  describe('workspace style tile menu', () => {
    it('offers Rename, Duplicate and Delete for the style', () => {
      const otherId = addStyle('Publication')
      const handlers = renderDialog()

      fireEvent.click(
        screen.getByTestId(`style-picker-tile-${otherId}-menu-button`),
      )
      for (const action of ['rename', 'duplicate', 'delete']) {
        fireEvent.click(
          screen.getByTestId(`style-picker-tile-${otherId}-action-${action}`),
        )
        fireEvent.click(
          screen.getByTestId(`style-picker-tile-${otherId}-menu-button`),
        )
      }

      expect(handlers.onRename).toHaveBeenCalledWith(otherId)
      expect(handlers.onDuplicate).toHaveBeenCalledWith(otherId)
      expect(handlers.onDelete).toHaveBeenCalledWith(otherId)
      expect(handlers.onSwitch).not.toHaveBeenCalled()
    })
  })

  // #1070
  describe('favorites', () => {
    const favorite = (name: string): IdType => {
      const id = addStyle(name)
      act(() => {
        store().setFavorite(id, true)
      })
      return id
    }

    it('fills the star of favorite tiles only', () => {
      const favId = favorite('Lab style')
      renderDialog()

      const star = screen.getByTestId(
        `style-picker-tile-${favId}-favorite-star`,
      )
      expect(within(star).getByTestId('StarIcon')).toBeDefined()
      // Read out by a screen reader, not only drawn (review on #1106)
      expect(star.getAttribute('aria-pressed')).toBe('true')
      expect(star.getAttribute('aria-label')).toBe(
        'Favorite — keeps the style in this browser when you open another workspace',
      )

      const outline = screen.getByTestId(
        `style-picker-tile-${ownId}-favorite-star`,
      )
      expect(within(outline).getByTestId('StarOutlineIcon')).toBeDefined()
      expect(outline.getAttribute('aria-pressed')).toBe('false')

      // Presets are never favorites: a lock instead
      expect(
        screen.queryByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-favorite-star`,
        ),
      ).toBeNull()
    })

    it('toggles on a click on the star, without using the style', () => {
      const favId = favorite('Lab style')
      const handlers = renderDialog()

      for (const id of [ownId, favId]) {
        const star = screen.getByTestId(`style-picker-tile-${id}-favorite-star`)
        // Enter on the star bubbles to the tile, which must ignore it
        fireEvent.keyDown(star, { key: 'Enter' })
        fireEvent.click(star)
      }

      expect(handlers.onToggleFavorite).toHaveBeenNthCalledWith(1, ownId)
      expect(handlers.onToggleFavorite).toHaveBeenNthCalledWith(2, favId)
      expect(handlers.onSwitch).not.toHaveBeenCalled()
    })

    it('filters favorites by the search query too', () => {
      const favId = favorite('Lab style')
      renderDialog()

      fireEvent.change(screen.getByTestId('style-picker-search'), {
        target: { value: 'nothing like it' },
      })
      expect(screen.queryByTestId(`style-picker-tile-${favId}`)).toBeNull()
      fireEvent.change(screen.getByTestId('style-picker-search'), {
        target: { value: 'lab' },
      })
      expect(screen.getByTestId(`style-picker-tile-${favId}`)).toBeDefined()
    })

    it('toggles Favorite from the tile menu, checked on a favorite', () => {
      const favId = favorite('Lab style')
      const handlers = renderDialog()
      const favoriteItem = (id: IdType): HTMLElement => {
        fireEvent.click(
          screen.getByTestId(`style-picker-tile-${id}-menu-button`),
        )
        return screen.getByTestId(`style-picker-tile-${id}-action-favorite`)
      }

      const off = favoriteItem(ownId)
      expect(off.getAttribute('role')).toBe('menuitemcheckbox')
      expect(off.getAttribute('aria-checked')).toBe('false')
      fireEvent.click(off)

      const on = favoriteItem(favId)
      expect(on.getAttribute('aria-checked')).toBe('true')
      for (const action of ['rename', 'duplicate', 'delete']) {
        expect(
          screen.getByTestId(`style-picker-tile-${favId}-action-${action}`),
        ).toBeDefined()
      }
      fireEvent.click(on)

      expect(handlers.onToggleFavorite).toHaveBeenNthCalledWith(1, ownId)
      expect(handlers.onToggleFavorite).toHaveBeenNthCalledWith(2, favId)
      expect(handlers.onSwitch).not.toHaveBeenCalled()
    })

    it('offers no favorite action on a preset', () => {
      renderDialog()

      fireEvent.click(
        screen.getByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-menu-button`,
        ),
      )
      expect(
        screen.queryByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-action-favorite`,
        ),
      ).toBeNull()
    })
  })

  describe('built-in presets', () => {
    it('marks presets, and only presets, with a lock', () => {
      renderDialog()

      const lock = screen.getByTestId(
        `style-picker-tile-${FALLBACK_STYLE_ID}-builtin-lock`,
      )
      expect(lock.getAttribute('aria-hidden')).not.toBe('true')
      expect(lock.getAttribute('aria-label')).toBe(
        'Built-in — cannot be renamed or deleted',
      )
      expect(
        screen.queryByTestId(`style-picker-tile-${ownId}-builtin-lock`),
      ).toBeNull()
    })

    it('always offers the shipped catalogue', () => {
      renderDialog()

      PRESET_VISUAL_STYLES.forEach((preset) => {
        expect(
          screen.getByTestId(`style-picker-tile-${preset.id}`),
        ).toBeDefined()
      })
    })

    it('matches a preset on its description as well as its name', () => {
      renderDialog()

      fireEvent.change(screen.getByTestId('style-picker-search'), {
        target: { value: 'projector' },
      })

      expect(
        screen.getByTestId('style-picker-tile-preset-high-contrast'),
      ).toBeDefined()
      expect(screen.queryByTestId('style-picker-no-matches')).toBeNull()
    })

    it('offers only Duplicate on a preset tile: built-ins keep their name', () => {
      const handlers = renderDialog()

      fireEvent.click(
        screen.getByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-menu-button`,
        ),
      )
      expect(
        screen.queryByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-action-rename`,
        ),
      ).toBeNull()
      expect(
        screen.queryByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-action-delete`,
        ),
      ).toBeNull()
      fireEvent.click(
        screen.getByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-action-duplicate`,
        ),
      )
      expect(handlers.onDuplicate).toHaveBeenCalledWith(FALLBACK_STYLE_ID)
    })

    it('offers Reset to Original only once the built-in is edited', () => {
      const resetItem = () =>
        screen.getByTestId(
          `style-picker-tile-${FALLBACK_STYLE_ID}-action-reset`,
        )
      const openMenu = () =>
        fireEvent.click(
          screen.getByTestId(
            `style-picker-tile-${FALLBACK_STYLE_ID}-menu-button`,
          ),
        )
      act(() => {
        store().assignStyle(NETWORK_ID, FALLBACK_STYLE_ID)
      })
      const { unmount } = render(
        <StylePickerDialog open networkId={NETWORK_ID} {...noopHandlers} />,
      )
      openMenu()
      expect(resetItem().getAttribute('aria-disabled')).toBe('true')
      unmount()

      act(() => {
        store().setDefault(NETWORK_ID, 'nodeShape' as any, 'diamond')
      })
      const handlers = renderDialog()
      openMenu()
      expect(resetItem().getAttribute('aria-disabled')).toBeNull()
      fireEvent.click(resetItem())
      expect(handlers.onReset).toHaveBeenCalledWith(FALLBACK_STYLE_ID)
    })
  })

  it('reports networks that have never been opened', () => {
    act(() => {
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkIds: [NETWORK_ID, UNOPENED_NETWORK_ID],
        },
      })
    })
    renderDialog()

    expect(
      screen.getByTestId('style-picker-unopened-note').textContent,
    ).toContain('1 network')
  })
})
