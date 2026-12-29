import { act, fireEvent, render, screen } from '@testing-library/react'
import { ComponentType } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'

import { visualStyleApi } from '../../../app-api/core/visualStyleApi'
import { useUndoStore } from '../../../data/hooks/stores/UndoStore'
import {
  getStyleDependencies,
  useVisualStyleStore,
} from '../../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { StyleDependencyName } from '../../../models/VisualStyleModel'
import { DEFAULT_STYLE_DEPENDENCIES } from '../../../models/VisualStyleModel/impl/styleDependenciesImpl'
import {
  LockColorCheckbox,
  LockCustomGraphicsSizeCheckbox,
  LockSizeCheckbox,
} from './Checkbox'

const dependenciesOf = (networkId: string) =>
  getStyleDependencies(useVisualStyleStore.getState(), networkId)

// #1155: an option of the shared style, not of the network
describe('style option checkboxes', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.setState({ undoRedoStacks: {} })
      useVisualStyleStore.getState().deleteAll()
      useVisualStyleStore.getState().bindNetworkStyle('net-1')
      useVisualStyleStore.getState().bindNetworkStyle('net-2')
      const { workspace } = useWorkspaceStore.getState()
      useWorkspaceStore.setState({
        workspace: {
          ...workspace,
          currentNetworkId: 'net-1',
          networkIds: ['net-1', 'net-2'],
          networkModified: {},
        },
      })
    })
  })

  it.each<
    [StyleDependencyName, string, ComponentType<{ currentNetworkId: string }>]
  >([
    ['nodeSizeLocked', 'Lock node width and height', LockSizeCheckbox],
    ['arrowColorMatchesEdge', 'Edge color to arrows', LockColorCheckbox],
    [
      'nodeCustomGraphicsSizeSync',
      'Lock Size to Node',
      LockCustomGraphicsSizeCheckbox,
    ],
  ])(
    '%s changes for every network on the style, as one undoable edit',
    (name, label, Option) => {
      const before = DEFAULT_STYLE_DEPENDENCIES[name]
      render(<Option currentNetworkId="net-1" />)
      const box = screen.getByLabelText(label) as HTMLInputElement
      expect(box.checked).toBe(before)

      fireEvent.click(box)

      expect(box.checked).toBe(!before)
      const expected = { ...DEFAULT_STYLE_DEPENDENCIES, [name]: !before }
      expect(dependenciesOf('net-1')).toEqual(expected)
      expect(dependenciesOf('net-2')).toEqual(expected)
      expect(useUndoStore.getState().undoRedoStacks['net-1'].undoStack).toEqual(
        [
          {
            undoCommand: UndoCommandType.SET_STYLE_DEPENDENCY,
            description: `Turn ${before ? 'off' : 'on'} "${label}"`,
            undoParams: ['net-1', name, before],
            redoParams: ['net-1', name, !before],
          },
        ],
      )
      expect(useWorkspaceStore.getState().workspace.networkModified).toEqual({
        'net-1': true,
        'net-2': true,
      })
    },
  )

  // The store ignores the change: another tab gave the network a style that
  // has not arrived here yet. An undo step would change that style later.
  it('records nothing when the change is ignored', () => {
    act(() => {
      useVisualStyleStore.getState().applyStoredBinding('net-1', {
        networkId: 'net-1',
        styleId: 'not-here-yet',
        bypasses: {},
      })
    })
    render(<LockSizeCheckbox currentNetworkId="net-1" />)
    const box = screen.getByRole('checkbox') as HTMLInputElement

    fireEvent.click(box)

    expect(box.checked).toBe(false)
    expect(useUndoStore.getState().undoRedoStacks['net-1']).toBeUndefined()
    expect(useWorkspaceStore.getState().workspace.networkModified).toEqual({})
  })

  // Undo takes the newest entry first, so what an app does in answer to the
  // change must come after it
  it('records the edit before a listener can record another', () => {
    const other = useVisualStyleStore
      .getState()
      .createStyle(
        'Other',
        useVisualStyleStore.getState().visualStyles['net-1'],
        { ...DEFAULT_STYLE_DEPENDENCIES, nodeSizeLocked: true },
      )
    render(<LockSizeCheckbox currentNetworkId="net-1" />)
    const unsubscribe = useVisualStyleStore.subscribe(() => {
      unsubscribe()
      visualStyleApi.assignStyle('net-1', other)
    })

    fireEvent.click(screen.getByRole('checkbox'))

    expect(
      useUndoStore
        .getState()
        .undoRedoStacks['net-1'].undoStack.map((edit) => edit.undoCommand),
    ).toEqual([
      UndoCommandType.SET_STYLE_DEPENDENCY,
      UndoCommandType.ASSIGN_STYLE,
    ])
  })

  it('records on its own network, not on the focused one', () => {
    render(<LockSizeCheckbox currentNetworkId="net-2" />)

    fireEvent.click(screen.getByRole('checkbox'))

    const { undoRedoStacks } = useUndoStore.getState()
    expect(undoRedoStacks['net-1']).toBeUndefined()
    expect(undoRedoStacks['net-2'].undoStack).toHaveLength(1)
    expect(useWorkspaceStore.getState().workspace.networkModified).toEqual({
      'net-1': true,
      'net-2': true,
    })
  })
})
