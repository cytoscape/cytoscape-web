import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useUndoStore } from '../../data/hooks/stores/UndoStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import {
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import { AnnotationPanel } from './AnnotationPanel'

vi.mock('../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (
      key.startsWith('put') ||
      key.startsWith('delete') ||
      key.startsWith('clear')
    ) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const NET = 'annotation-panel-net'

const seed = (strings: string[]): void => {
  act(() => {
    useNetworkSummaryStore.getState().add(
      NET,
      createNetworkSummary({
        networkId: NET,
        name: 'n',
        nodeCount: 0,
        edgeCount: 0,
        properties: [
          {
            predicateString: '__Annotations',
            value: strings,
            dataType: ValueTypeName.ListString,
            subNetworkId: null,
          },
        ],
      }),
    )
  })
}

const list = () => useAnnotationStore.getState().get(NET)
const stack = () => useUndoStore.getState().undoRedoStacks[NET]

describe('AnnotationPanel', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.setState({ selected: {}, propertiesOpen: false })
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
    })
  })

  it('lists each layer front-most first', () => {
    seed([
      shape({ name: 'back', z: '1' }),
      shape({ uuid: UUID_B, name: 'front', z: '0' }),
    ])
    render(<AnnotationPanel networkId={NET} />)
    const fg = screen.getByTestId('annotation-layer-foreground')
    const rows = fg.querySelectorAll('[role="treeitem"]')
    expect([...rows].map((r) => r.textContent)).toEqual(['front', 'back'])
  })

  it('selects rows and groups the selection', () => {
    seed([shape(), shape({ uuid: UUID_B, name: 'B', z: '1' })])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_B}`), {
      shiftKey: true,
    })
    expect(useAnnotationStore.getState().selected[NET]).toEqual([
      UUID_A,
      UUID_B,
    ])
    fireEvent.click(screen.getByTestId('annotation-group'))
    expect(list().filter((a) => a.type === 'Group')).toHaveLength(1)
    expect(screen.getByText('Group 1')).toBeTruthy()
    expect(stack().undoStack.at(-1)?.description).toBe('Group Annotations')
  })

  it('renames a row on double-click and Enter', () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.doubleClick(screen.getByTestId(`annotation-row-${UUID_A}`))
    const input = screen.getByTestId('annotation-rename-input')
    fireEvent.change(input, { target: { value: 'Box' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(list()[0].fields['name']).toBe('Box')
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Rename Annotation')
  })

  it('Esc cancels a rename', () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.doubleClick(screen.getByTestId(`annotation-row-${UUID_A}`))
    const input = screen.getByTestId('annotation-rename-input')
    fireEvent.change(input, { target: { value: 'Box' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(list()[0].fields['name']).toBe('Rectangle')
  })

  it('an unchanged rename of an unnamed row writes nothing', () => {
    seed([shape({ name: undefined })])
    act(() => {
      useWorkspaceStore.getState().setNetworkModified(NET, false)
    })
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.doubleClick(screen.getByTestId(`annotation-row-${UUID_A}`))
    const input = screen.getByTestId('annotation-rename-input')
    expect((input as HTMLInputElement).value).toBe('Shape')
    fireEvent.blur(input)
    expect(screen.queryByTestId('annotation-rename-input')).toBeNull()
    expect(list()[0].fields['name']).toBeUndefined()
    expect(stack()?.undoStack ?? []).toHaveLength(0)
    expect(
      useWorkspaceStore.getState().workspace.networkModified[NET],
    ).toBeFalsy()
  })

  it('a name with | or = keeps the rename box open with an error', async () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.doubleClick(screen.getByTestId(`annotation-row-${UUID_A}`))
    const input = screen.getByTestId('annotation-rename-input')
    fireEvent.change(input, { target: { value: 'a=b' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByTestId('annotation-rename-input')).toBe(input)
    expect((input as HTMLInputElement).value).toBe('a=b')
    expect(screen.getByTestId('annotation-rename-error').textContent).toBe(
      'Desktop annotations cannot store | or =.',
    )
    expect(list()[0].fields['name']).toBe('Rectangle')
    expect(stack()?.undoStack ?? []).toHaveLength(0)
    fireEvent.change(input, { target: { value: 'ab' } })
    await waitFor(() =>
      expect(screen.queryByTestId('annotation-rename-error')).toBeNull(),
    )
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(list()[0].fields['name']).toBe('ab')
  })

  it('leaving a rename box holding | or = closes it unwritten', async () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.doubleClick(screen.getByTestId(`annotation-row-${UUID_A}`))
    const input = screen.getByTestId('annotation-rename-input')
    fireEvent.change(input, { target: { value: 'a=b' } })
    expect(screen.getByTestId('annotation-rename-error')).toBeTruthy()
    fireEvent.blur(input)
    expect(screen.queryByTestId('annotation-rename-input')).toBeNull()
    await waitFor(() =>
      expect(screen.queryByTestId('annotation-rename-error')).toBeNull(),
    )
    expect(list()[0].fields['name']).toBe('Rectangle')
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })

  const groupAcrossLayers = () =>
    pipe({
      type: `${CLASS}.GroupAnnotation`,
      uuid: UUID_C,
      canvas: 'foreground',
      name: 'G',
      x: '0',
      y: '0',
      z: '2',
      memberUUIDs: `${UUID_A},${UUID_B}`,
    })

  it('renames a group shown in both layers in one row only', () => {
    seed([
      shape({ parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', canvas: 'background', parent: UUID_C }),
      groupAcrossLayers(),
    ])
    render(<AnnotationPanel networkId={NET} />)
    const fg = screen.getByTestId('annotation-layer-foreground')
    const bg = screen.getByTestId('annotation-layer-background')
    expect(within(bg).getByTestId(`annotation-row-${UUID_C}`)).toBeTruthy()
    fireEvent.doubleClick(within(fg).getByTestId(`annotation-row-${UUID_C}`))
    expect(screen.getAllByTestId('annotation-rename-input')).toHaveLength(1)
    const input = within(fg).getByTestId('annotation-rename-input')
    fireEvent.change(input, { target: { value: 'Pair' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(list().find((a) => a.uuid === UUID_C)?.fields['name']).toBe('Pair')
  })

  it('layer reorder buttons act only on that layer', () => {
    seed([
      shape({ z: '0' }),
      shape({ uuid: UUID_B, name: 'B2', canvas: 'background', z: '1' }),
      shape({ uuid: UUID_C, name: 'B1', canvas: 'background', z: '0' }),
    ])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_B}`))
    const fgForward = screen.getByTestId(
      'annotation-forward-foreground',
    ) as HTMLButtonElement
    expect(fgForward.disabled).toBe(true)
    fireEvent.click(fgForward)
    expect(list().find((a) => a.uuid === UUID_B)?.fields['z']).toBe(1)
    fireEvent.click(screen.getByTestId('annotation-forward-background'))
    expect(list().find((a) => a.uuid === UUID_B)?.fields['z']).toBe(0)
  })

  it('Group is disabled when the selection does not share a parent', () => {
    seed([
      shape({ parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', parent: UUID_C }),
      groupAcrossLayers(),
    ])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_C}`))
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_A}`), {
      shiftKey: true,
    })
    const group = screen.getByTestId('annotation-group') as HTMLButtonElement
    expect(group.disabled).toBe(true)
  })

  it('shows an empty message for a network with no annotations', () => {
    seed([])
    render(<AnnotationPanel networkId={NET} />)
    expect(screen.getByText('This network has no annotations.')).toBeTruthy()
  })

  it.each(['Text', 'Shape', 'Image', 'Arrow', 'BoundedText'])(
    'Add enters create mode for %s, as the floating toolbar does',
    (type) => {
      seed([])
      render(<AnnotationPanel networkId={NET} />)
      fireEvent.click(screen.getByTestId('annotation-panel-add-button'))
      fireEvent.click(screen.getByTestId(`annotation-panel-add-${type}`))
      expect(useAnnotationStore.getState().creating).toEqual({ type })
      // A second press cancels the pending create
      fireEvent.click(screen.getByTestId('annotation-panel-add-button'))
      expect(useAnnotationStore.getState().creating).toBeUndefined()
    },
  )

  it('Edit opens the properties editor for the selection', () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    const edit = screen.getByTestId('annotation-edit') as HTMLButtonElement
    expect(edit.disabled).toBe(true)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(edit)
    expect(useAnnotationStore.getState().propertiesOpen).toBe(true)
  })

  it('focuses the first row menu item when the menu opens', async () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.contextMenu(screen.getByTestId(`annotation-row-${UUID_A}`))

    // Menu picks the focused item from its direct children, so a Fragment
    // around the items leaves the arrow keys dead.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByTestId('annotation-row-menu-edit'),
      ),
    )
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(
      screen.getByTestId('annotation-row-menu-delete'),
    )
  })

  it('the row menu edits, duplicates and deletes, one undo entry each', () => {
    seed([shape(), shape({ uuid: UUID_B, name: 'B', z: '1' })])
    render(<AnnotationPanel networkId={NET} />)
    const row = screen.getByTestId(`annotation-row-${UUID_B}`)

    fireEvent.contextMenu(row)
    expect(useAnnotationStore.getState().selected[NET]).toEqual([UUID_B])
    fireEvent.click(screen.getByTestId('annotation-row-menu-edit'))
    expect(useAnnotationStore.getState().propertiesOpen).toBe(true)

    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByTestId('annotation-row-menu-duplicate'))
    expect(list()).toHaveLength(3)
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Duplicate Annotation(s)')

    fireEvent.contextMenu(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(screen.getByTestId('annotation-row-menu-delete'))
    expect(list().map((a) => a.uuid)).not.toContain(UUID_A)
    expect(list()).toHaveLength(2)
    expect(stack().undoStack).toHaveLength(2)
    expect(stack().undoStack[1].description).toBe('Remove Annotation(s)')
  })

  it('the row menu Rename keeps its box open until Enter', async () => {
    seed([shape()])
    render(<AnnotationPanel networkId={NET} />)
    const row = screen.getByTestId(`annotation-row-${UUID_A}`)
    // The right-clicked row holds focus, so the menu restores focus to it.
    act(() => row.focus())
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByTestId('annotation-row-menu-rename'))
    const input = await screen.findByTestId('annotation-rename-input')
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect(screen.getByTestId('annotation-rename-input')).toBe(input)
    fireEvent.change(input, { target: { value: 'Box' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(list()[0].fields['name']).toBe('Box')
    expect(stack().undoStack).toHaveLength(1)
    expect(screen.getByText('Box')).toBeTruthy()
  })

  it('a menu reopened before Rename exits drops that Rename', async () => {
    seed([shape(), shape({ uuid: UUID_B, name: 'B', z: '1' })])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.contextMenu(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(screen.getByTestId('annotation-row-menu-rename'))
    // Reopening cancels the exit, so its onExited never fires.
    fireEvent.contextMenu(screen.getByTestId(`annotation-row-${UUID_B}`))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByTestId('annotation-row-menu')).toBeNull(),
    )
    expect(screen.queryByTestId('annotation-rename-input')).toBeNull()
  })

  it('the row menu acts on the whole selection when the row is in it', () => {
    seed([shape(), shape({ uuid: UUID_B, name: 'B', z: '1' })])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_B}`), {
      shiftKey: true,
    })
    fireEvent.contextMenu(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(screen.getByTestId('annotation-row-menu-delete'))
    expect(list()).toHaveLength(0)
    expect(stack().undoStack).toHaveLength(1)
  })

  it('disables every edit control for a Sub Network Viewer network', () => {
    seed([shape()])
    act(() => {
      useWorkspaceStore.getState().setCurrentNetworkId('the-hierarchy')
    })
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_A}`))
    for (const id of [
      'annotation-panel-add-button',
      'annotation-edit',
      'annotation-delete',
      'annotation-push-background',
    ]) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true)
    }
    fireEvent.contextMenu(screen.getByTestId(`annotation-row-${UUID_A}`))
    expect(screen.queryByTestId('annotation-row-menu-delete')).toBeNull()
    fireEvent.doubleClick(screen.getByTestId(`annotation-row-${UUID_A}`))
    expect(screen.queryByTestId('annotation-rename-input')).toBeNull()
  })

  it('scrolls the row a canvas selection picks into view', () => {
    seed([shape(), shape({ uuid: UUID_B, name: 'B', z: '1' })])
    // jsdom has no scrollIntoView
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    try {
      render(<AnnotationPanel networkId={NET} />)
      act(() => {
        useAnnotationStore.getState().setSelected(NET, [UUID_B])
      })
      expect(scrolled).toHaveBeenCalledTimes(1)
      expect(scrolled.mock.contexts[0]).toBe(
        screen.getByTestId(`annotation-row-${UUID_B}`),
      )
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })
})
