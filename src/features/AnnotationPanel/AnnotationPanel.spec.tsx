import { act, fireEvent, render, screen, within } from '@testing-library/react'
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
      useAnnotationStore.getState().setEditing(false)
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

  it('selects rows, turns Annotate on, and groups the selection', () => {
    seed([shape(), shape({ uuid: UUID_B, name: 'B', z: '1' })])
    render(<AnnotationPanel networkId={NET} />)
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_A}`))
    fireEvent.click(screen.getByTestId(`annotation-row-${UUID_B}`), {
      shiftKey: true,
    })
    expect(useAnnotationStore.getState().editing).toBe(true)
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
})
