import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { FALLBACK_STYLE_ID } from '@/models/VisualStyleModel'
import { PRESET_VISUAL_STYLES } from '@/models/VisualStyleModel/impl/presetVisualStyles'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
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

    const tile = screen.getByTestId(`style-picker-workspace-${ownId}`)
    expect(tile.getAttribute('aria-selected')).toBe('true')
    expect(
      screen.getByTestId(`style-picker-workspace-${ownId}-selected-badge`),
    ).toBeDefined()
    // Rendered through the (stubbed) preview pipeline rather than left blank.
    await waitFor(() =>
      expect(
        screen.getByTestId(`style-picker-workspace-${ownId}-thumbnail`),
      ).toBeDefined(),
    )
  })

  it('lists the other workspace styles, by name', () => {
    const b = addStyle('Bravo')
    const a = addStyle('Alpha')
    renderDialog()

    const section = screen.getByTestId('style-picker-section-workspace')
    const order = Array.from(
      section.querySelectorAll('[data-testid^="style-picker-workspace-"]'),
    )
      .map((element) => element.getAttribute('data-testid'))
      .filter(
        (testId) =>
          testId === `style-picker-workspace-${a}` ||
          testId === `style-picker-workspace-${b}`,
      )
    expect(order).toEqual([
      `style-picker-workspace-${a}`,
      `style-picker-workspace-${b}`,
    ])
  })

  it('assigns on click, never copies', () => {
    const otherId = addStyle('Publication')
    const handlers = renderDialog()
    const countBefore = Object.keys(store().styles).length

    fireEvent.click(screen.getByTestId(`style-picker-workspace-${otherId}`))
    fireEvent.click(
      screen.getByTestId(`style-picker-preset-${FALLBACK_STYLE_ID}`),
    )

    expect(handlers.onSwitch).toHaveBeenNthCalledWith(1, otherId)
    expect(handlers.onSwitch).toHaveBeenNthCalledWith(2, FALLBACK_STYLE_ID)
    expect(Object.keys(store().styles)).toHaveLength(countBefore)
  })

  it('filters every section by the search query', () => {
    addStyle('Publication')
    renderDialog()

    fireEvent.change(screen.getByTestId('style-picker-search'), {
      target: { value: 'publi' },
    })

    expect(screen.getByText('Publication')).toBeDefined()
    expect(screen.queryByText('Default')).toBeNull()
  })

  it('reports when nothing matches instead of showing an empty grid', () => {
    renderDialog()

    fireEvent.change(screen.getByTestId('style-picker-search'), {
      target: { value: 'nothing-like-this' },
    })

    expect(screen.getByTestId('style-picker-no-matches')).toBeDefined()
    expect(screen.queryByTestId('style-picker-section-workspace')).toBeNull()
  })

  // #1060 phase 6: the workspace styles with no header, then Presets; the
  // network's style is marked by its badge wherever it sits
  it('shows two groups and no This Network section', () => {
    addStyle('Other')
    renderDialog()

    expect(screen.queryByTestId('style-picker-section-local')).toBeNull()
    const workspace = screen.getByTestId('style-picker-section-workspace')
    expect(workspace.textContent).not.toContain('This Network')
    expect(
      workspace.querySelector(
        `[data-testid="style-picker-workspace-${ownId}-selected-badge"]`,
      ),
    ).not.toBeNull()
    expect(
      screen.getByTestId('style-picker-section-presets').textContent,
    ).toContain('Presets')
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

    const badge = screen.getByTestId(
      `style-picker-workspace-${ownId}-usage-badge`,
    )
    expect(badge.textContent).toBe('2')
    expect(badge.getAttribute('aria-label')).toBe('Used by 2 networks')
    expect(
      screen.queryByTestId(`style-picker-workspace-${unused}-usage-badge`),
    ).toBeNull()
  })

  it('has no library or per-network copy sections', () => {
    renderDialog()
    expect(screen.queryByTestId('style-picker-section-library')).toBeNull()
    expect(screen.queryByTestId('style-picker-section-foreign')).toBeNull()
  })

  describe('workspace style tile menu', () => {
    it('offers Rename, Duplicate and Delete for the style', () => {
      const otherId = addStyle('Publication')
      const handlers = renderDialog()

      fireEvent.click(
        screen.getByTestId(`style-picker-workspace-${otherId}-menu-button`),
      )
      for (const label of ['Rename', 'Duplicate', 'Delete']) {
        fireEvent.click(
          screen.getByTestId(
            `style-picker-workspace-${otherId}-action-${label}`,
          ),
        )
        fireEvent.click(
          screen.getByTestId(`style-picker-workspace-${otherId}-menu-button`),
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

    it('groups favorites in their own section, between the workspace styles and the presets', () => {
      const favId = favorite('Lab style')
      renderDialog()

      const workspace = screen.getByTestId('style-picker-section-workspace')
      const favorites = screen.getByTestId('style-picker-section-favorites')
      const presets = screen.getByTestId('style-picker-section-presets')
      expect(favorites.textContent).toContain('Favorites')
      expect(favorites.textContent).toContain(
        'Kept in this browser when you open another workspace.',
      )
      expect(favorites.textContent).not.toContain('Click to use')
      expect(
        favorites.querySelector(
          `[data-testid="style-picker-favorite-${favId}"]`,
        ),
      ).not.toBeNull()
      expect(
        workspace.querySelector(
          `[data-testid="style-picker-workspace-${favId}"]`,
        ),
      ).toBeNull()
      expect(
        workspace.compareDocumentPosition(favorites) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        favorites.compareDocumentPosition(presets) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('stars favorite tiles only', () => {
      const favId = favorite('Lab style')
      renderDialog()

      const star = screen.getByTestId(
        `style-picker-favorite-${favId}-favorite-star`,
      )
      // Read out by a screen reader, not only drawn (review on #1106)
      expect(star.getAttribute('aria-hidden')).toBeNull()
      expect(star.querySelector('title')?.textContent).toBe('Favorite')
      expect(
        screen.queryByTestId(`style-picker-workspace-${ownId}-favorite-star`),
      ).toBeNull()
      expect(
        screen.queryByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-favorite-star`,
        ),
      ).toBeNull()
    })

    // The workspace section's hint says what a click does, for every
    // section. With no plain workspace style shown, it stands on its own.
    it('keeps the click hint when only favorites and presets are listed', () => {
      act(() => {
        store().setFavorite(ownId, true)
      })
      renderDialog()

      expect(screen.queryByTestId('style-picker-section-workspace')).toBeNull()
      expect(
        screen.getByTestId('style-picker-click-hint').textContent,
      ).toContain('Click to use')
      expect(
        screen.getByTestId('style-picker-section-favorites').textContent,
      ).not.toContain('Click to use')
    })

    it('shows no Favorites section until there is a favorite', () => {
      renderDialog()

      expect(screen.queryByTestId('style-picker-section-favorites')).toBeNull()
    })

    it('filters favorites by the search query too', () => {
      const favId = favorite('Lab style')
      renderDialog()

      fireEvent.change(screen.getByTestId('style-picker-search'), {
        target: { value: 'nothing like it' },
      })
      expect(screen.queryByTestId(`style-picker-favorite-${favId}`)).toBeNull()
      fireEvent.change(screen.getByTestId('style-picker-search'), {
        target: { value: 'lab' },
      })
      expect(screen.getByTestId(`style-picker-favorite-${favId}`)).toBeDefined()
    })

    it('offers Add to Favorites on a workspace style and Remove from Favorites on a favorite', () => {
      const favId = favorite('Lab style')
      const handlers = renderDialog()

      fireEvent.click(
        screen.getByTestId(`style-picker-workspace-${ownId}-menu-button`),
      )
      fireEvent.click(
        screen.getByTestId(
          `style-picker-workspace-${ownId}-action-Add to Favorites`,
        ),
      )
      fireEvent.click(
        screen.getByTestId(`style-picker-favorite-${favId}-menu-button`),
      )
      for (const label of ['Rename', 'Duplicate', 'Delete']) {
        expect(
          screen.getByTestId(`style-picker-favorite-${favId}-action-${label}`),
        ).toBeDefined()
      }
      fireEvent.click(
        screen.getByTestId(
          `style-picker-favorite-${favId}-action-Remove from Favorites`,
        ),
      )

      expect(handlers.onToggleFavorite).toHaveBeenNthCalledWith(1, ownId)
      expect(handlers.onToggleFavorite).toHaveBeenNthCalledWith(2, favId)
      expect(handlers.onSwitch).not.toHaveBeenCalled()
    })

    it('offers no favorite action on a preset', () => {
      renderDialog()

      fireEvent.click(
        screen.getByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-menu-button`,
        ),
      )
      expect(
        screen.queryByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-action-Add to Favorites`,
        ),
      ).toBeNull()
    })
  })

  describe('built-in presets', () => {
    // One "Click to use" is enough: the first section's hint says it for all
    it('says what presets are without repeating "Click to use"', () => {
      renderDialog()

      const presets = screen.getByTestId('style-picker-section-presets')
      expect(presets.textContent).toContain(
        'Styles that come with Cytoscape Web.',
      )
      expect(presets.textContent).not.toContain('Click to use')
    })

    it('always offers the shipped catalogue', () => {
      renderDialog()

      expect(screen.getByTestId('style-picker-section-presets')).toBeDefined()
      PRESET_VISUAL_STYLES.forEach((preset) => {
        expect(
          screen.getByTestId(`style-picker-preset-${preset.id}`),
        ).toBeDefined()
      })
    })

    it('matches a preset on its description as well as its name', () => {
      renderDialog()

      fireEvent.change(screen.getByTestId('style-picker-search'), {
        target: { value: 'projector' },
      })

      expect(
        screen.getByTestId('style-picker-preset-preset-high-contrast'),
      ).toBeDefined()
      expect(screen.queryByTestId('style-picker-no-matches')).toBeNull()
    })

    it('offers only Duplicate on a preset tile: built-ins keep their name', () => {
      const handlers = renderDialog()

      fireEvent.click(
        screen.getByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-menu-button`,
        ),
      )
      expect(
        screen.queryByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-action-Rename`,
        ),
      ).toBeNull()
      expect(
        screen.queryByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-action-Delete`,
        ),
      ).toBeNull()
      fireEvent.click(
        screen.getByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-action-Duplicate`,
        ),
      )
      expect(handlers.onDuplicate).toHaveBeenCalledWith(FALLBACK_STYLE_ID)
    })

    it('offers Reset to Original only once the built-in is edited', () => {
      const resetItem = () =>
        screen.getByTestId(
          `style-picker-preset-${FALLBACK_STYLE_ID}-action-Reset to Original`,
        )
      const openMenu = () =>
        fireEvent.click(
          screen.getByTestId(
            `style-picker-preset-${FALLBACK_STYLE_ID}-menu-button`,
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
