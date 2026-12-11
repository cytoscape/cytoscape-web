import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useUndoStore } from '@/data/hooks/stores/UndoStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '@/data/hooks/useUndoStack'
import { IdType } from '@/models/IdType'
import { FALLBACK_STYLE_ID } from '@/models/VisualStyleModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { StyleManager } from './StyleManager'

vi.mock('./preview/renderStylePreview', () => ({
  renderStylePreview: vi.fn().mockResolvedValue('data:image/png;base64,stub'),
  resetStylePreviewForTesting: vi.fn(),
}))

const NETWORK_ID: IdType = 'undo-e2e-network'

/**
 * Stands in for the Edit menu: reads the undo stack and drives undo/redo exactly
 * as UndoMenuItem/RedoMenuItem do, including its own disabled calculation.
 *
 * The point is that this component infers the target network the same way the
 * real menu does, INDEPENDENTLY of the networkId prop StyleManager was given. A
 * mismatch between where an edit is filed and where undo looks for it is
 * invisible to a test that drives the store directly.
 */
const FakeEditMenu = (): React.ReactElement => {
  const { undoLastEdit, redoLastEdit } = useUndoStack()
  const activeNetworkId = useUiStateStore((state) => state.ui.activeNetworkView)
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  const targetNetworkId =
    activeNetworkId === undefined || activeNetworkId === ''
      ? currentNetworkId
      : activeNetworkId
  const stack = useUndoStore(
    (state) => state.undoRedoStacks[targetNetworkId],
  ) ?? { undoStack: [], redoStack: [] }

  return (
    <>
      <button
        data-testid="fake-undo"
        disabled={stack.undoStack.length === 0}
        onClick={() => undoLastEdit()}
      >
        {stack.undoStack[stack.undoStack.length - 1]?.description ?? 'Undo'}
      </button>
      <button
        data-testid="fake-redo"
        disabled={stack.redoStack.length === 0}
        onClick={() => redoLastEdit()}
      >
        Redo
      </button>
    </>
  )
}

/** The style the network uses (#1060: its binding in the registry). */
const activeStyleId = (): IdType =>
  useVisualStyleStore.getState().bindings[NETWORK_ID].styleId

describe('StyleManager undo, end to end through the Edit menu', () => {
  let publicationId: IdType
  let defaultId: IdType

  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useVisualStyleStore.getState().deleteAll()
      useVisualStyleStore.getState().bindNetworkStyle(NETWORK_ID, {
        visualStyle: createVisualStyle(),
        name: 'Default',
        fromCx2: false,
      })
      // The app's steady state: the Vizmapper's networkId prop and the network
      // the Edit menu infers are the same.
      useWorkspaceStore.getState().setCurrentNetworkId(NETWORK_ID)
      // networkModified is a module-level singleton too, and postEdit now
      // writes it (#680) — without the reset one test's flag leaks into the
      // next and the assertions below pass vacuously.
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkModified: {},
        },
      })
      useUiStateStore.getState().setActiveNetworkView('')
      publicationId = useVisualStyleStore
        .getState()
        .createStyle('Publication', createVisualStyle())
    })
    defaultId = activeStyleId()
  })

  const switchViaPicker = (styleId: IdType): void => {
    fireEvent.click(screen.getByTestId('style-manager-picker-button'))
    fireEvent.click(screen.getByTestId(`style-picker-workspace-${styleId}`))
  }

  it('enables Undo with the switch description after switching', () => {
    render(
      <>
        <StyleManager networkId={NETWORK_ID} />
        <FakeEditMenu />
      </>,
    )
    expect(screen.getByTestId('fake-undo').hasAttribute('disabled')).toBe(true)

    switchViaPicker(publicationId)

    // If the edit were filed against a different network's stack, the menu item
    // would simply stay disabled — which reads as "undo does not work".
    expect(screen.getByTestId('fake-undo').hasAttribute('disabled')).toBe(false)
    expect(screen.getByTestId('fake-undo').textContent).toBe(
      'Use style "Publication"',
    )
  })

  const isModified = (networkId: IdType): boolean | undefined =>
    useWorkspaceStore.getState().workspace.networkModified[networkId]

  it('marks the network modified through postEdit (#680)', () => {
    // The choke point, against the real stores: StyleManager.handleSwitch no
    // longer calls setNetworkModified itself, so the flag can only come from
    // useUndoStack.postEdit.
    render(
      <>
        <StyleManager networkId={NETWORK_ID} />
        <FakeEditMenu />
      </>,
    )
    expect(isModified(NETWORK_ID)).toBeUndefined()

    switchViaPicker(publicationId)

    expect(isModified(NETWORK_ID)).toBe(true)
  })

  it('leaves the network modified after undoing a switch (#680)', () => {
    // Undo replays a store action, so the network still differs from what
    // NDEx holds. Clearing the flag here would hide unsaved work.
    render(
      <>
        <StyleManager networkId={NETWORK_ID} />
        <FakeEditMenu />
      </>,
    )

    switchViaPicker(publicationId)
    fireEvent.click(screen.getByTestId('fake-undo'))

    expect(isModified(NETWORK_ID)).toBe(true)
  })

  it('reverts the active style when Undo is clicked', () => {
    render(
      <>
        <StyleManager networkId={NETWORK_ID} />
        <FakeEditMenu />
      </>,
    )

    switchViaPicker(publicationId)
    expect(activeStyleId()).toBe(publicationId)

    fireEvent.click(screen.getByTestId('fake-undo'))

    expect(activeStyleId()).toBe(defaultId)
  })

  it('redoes the switch', () => {
    render(
      <>
        <StyleManager networkId={NETWORK_ID} />
        <FakeEditMenu />
      </>,
    )

    switchViaPicker(publicationId)
    fireEvent.click(screen.getByTestId('fake-undo'))
    fireEvent.click(screen.getByTestId('fake-redo'))

    expect(activeStyleId()).toBe(publicationId)
  })

  it('works when the Vizmapper targets a non-current network', () => {
    // A HierarchyViewer subnetwork: ui.activeNetworkView drives the Vizmapper,
    // and the Edit menu follows the same value. Both must agree on the stack.
    act(() => {
      useWorkspaceStore.getState().setCurrentNetworkId('some-other-network')
      useUiStateStore.getState().setActiveNetworkView(NETWORK_ID)
    })
    render(
      <>
        <StyleManager networkId={NETWORK_ID} />
        <FakeEditMenu />
      </>,
    )

    switchViaPicker(publicationId)
    expect(screen.getByTestId('fake-undo').hasAttribute('disabled')).toBe(false)

    fireEvent.click(screen.getByTestId('fake-undo'))

    expect(activeStyleId()).toBe(defaultId)
  })

  // #1060: a preset is assigned like any style, nothing is copied
  describe('using a built-in preset', () => {
    const usePresetViaPicker = (): void => {
      fireEvent.click(screen.getByTestId('style-manager-picker-button'))
      fireEvent.click(
        screen.getByTestId(`style-picker-preset-${FALLBACK_STYLE_ID}`),
      )
    }

    it('leaves Undo usable, not greyed out', () => {
      render(
        <>
          <StyleManager networkId={NETWORK_ID} />
          <FakeEditMenu />
        </>,
      )

      usePresetViaPicker()

      expect(screen.getByTestId('fake-undo').hasAttribute('disabled')).toBe(
        false,
      )
      expect(screen.getByTestId('fake-undo').textContent).toBe(
        'Use style "Minimal"',
      )
    })

    it('reverts to the style used before, and redoes', () => {
      render(
        <>
          <StyleManager networkId={NETWORK_ID} />
          <FakeEditMenu />
        </>,
      )

      usePresetViaPicker()
      expect(activeStyleId()).toBe(FALLBACK_STYLE_ID)

      fireEvent.click(screen.getByTestId('fake-undo'))
      expect(activeStyleId()).toBe(defaultId)

      fireEvent.click(screen.getByTestId('fake-redo'))
      expect(activeStyleId()).toBe(FALLBACK_STYLE_ID)
    })

    it('adds no style to the registry', () => {
      render(
        <>
          <StyleManager networkId={NETWORK_ID} />
          <FakeEditMenu />
        </>,
      )
      const countBefore = Object.keys(
        useVisualStyleStore.getState().styles,
      ).length

      usePresetViaPicker()

      expect(Object.keys(useVisualStyleStore.getState().styles)).toHaveLength(
        countBefore,
      )
    })
  })
})
