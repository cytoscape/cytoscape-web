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

    const tile = screen.getByTestId(`style-picker-local-${ownId}`)
    expect(tile.getAttribute('aria-selected')).toBe('true')
    expect(
      screen.getByTestId(`style-picker-local-${ownId}-selected-badge`),
    ).toBeDefined()
    // Rendered through the (stubbed) preview pipeline rather than left blank.
    await waitFor(() =>
      expect(
        screen.getByTestId(`style-picker-local-${ownId}-thumbnail`),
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
    expect(screen.queryByTestId('style-picker-section-local')).toBeNull()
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

  describe('built-in presets', () => {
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
