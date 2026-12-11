import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useUndoStore } from '@/data/hooks/stores/UndoStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import { useRemoveUnusedStylesOption } from './useRemoveUnusedStylesOption'

const store = () => useVisualStyleStore.getState()

/**
 * Stands in for a removal confirmation: the option under the message, and a
 * confirm that removes the networks (unbinding them, as the orchestrator
 * does) and then applies it.
 */
const Harness = (props: { networkIds: IdType[] }): React.ReactElement => {
  const { control, apply } = useRemoveUnusedStylesOption(props.networkIds, true)
  return (
    <>
      {control}
      <button
        data-testid="confirm"
        onClick={() => {
          store().unbindNetworks(props.networkIds)
          apply()
        }}
      />
    </>
  )
}

describe('useRemoveUnusedStylesOption (#1060)', () => {
  let onlyA: IdType
  let shared: IdType

  beforeEach(() => {
    act(() => {
      store().deleteAll()
      useWorkspaceStore.setState({
        workspace: {
          ...useWorkspaceStore.getState().workspace,
          networkIds: ['a', 'b', 'c'],
        },
      })
      onlyA = store().bindNetworkStyle('a', {
        visualStyle: VisualStyleImpl.setDefault(
          createVisualStyle(),
          'nodeBackgroundColor',
          '#111111',
        ),
        fromCx2: false,
      })!
      shared = store().bindNetworkStyle('b', {
        visualStyle: createVisualStyle(),
        fromCx2: false,
      })!
      store().bindNetworkLike('c', 'b')
    })
  })

  it('offers nothing when no style would be left unused', () => {
    render(<Harness networkIds={['b']} />)
    expect(screen.queryByTestId('remove-unused-styles-checkbox')).toBeNull()
  })

  it('keeps the styles when the box is left unchecked', () => {
    render(<Harness networkIds={['a']} />)
    expect(screen.getByText(/Also remove the style/)).toBeDefined()

    fireEvent.click(screen.getByTestId('confirm'))

    expect(store().styles[onlyA]).toBeDefined()
  })

  it('removes only the styles no other network uses when checked', () => {
    render(<Harness networkIds={['a', 'b']} />)
    fireEvent.click(screen.getByTestId('remove-unused-styles-checkbox'))

    fireEvent.click(screen.getByTestId('confirm'))

    expect(store().styles[onlyA]).toBeUndefined()
    // c still uses it
    expect(store().styles[shared]).toBeDefined()
  })

  // Review on #1066: deleting through deleteSharedStyle clears the history
  // of a network that once assigned the style; older edits behind that
  // assignment would otherwise land on the style it uses now
  it('clears the undo history that assigns a removed style', () => {
    act(() => {
      useUndoStore.getState().setUndoStack('c', [
        {
          undoCommand: UndoCommandType.ASSIGN_STYLE,
          description: 'Use style',
          undoParams: ['c', onlyA],
          redoParams: ['c', shared],
        },
      ])
    })
    render(<Harness networkIds={['a']} />)
    fireEvent.click(screen.getByTestId('remove-unused-styles-checkbox'))

    fireEvent.click(screen.getByTestId('confirm'))

    expect(store().styles[onlyA]).toBeUndefined()
    expect(useUndoStore.getState().undoRedoStacks.c.undoStack).toEqual([])
  })

  // Review on #1066: a removed hierarchy's subnetworks are unbound later,
  // asynchronously; their bindings must not keep the style
  it('removes a style still bound to the removed network subnetworks', () => {
    act(() => {
      store().bindNetworkLike('a_7', 'a')
    })
    render(<Harness networkIds={['a']} />)
    fireEvent.click(screen.getByTestId('remove-unused-styles-checkbox'))

    fireEvent.click(screen.getByTestId('confirm'))

    expect(store().styles[onlyA]).toBeUndefined()
  })

  // Review on #1069: a deletion notifies listeners synchronously, and one can
  // assign a style still waiting to be deleted to a remaining network
  it('keeps a style a listener assigns while the others are deleted', () => {
    const second = store().createStyle('Second', createVisualStyle())
    act(() => {
      store().assignStyle('b', second)
    })
    // a and b go; c stays on `shared`, so onlyA and second are candidates
    const unsubscribe = useVisualStyleStore.subscribe((now, before) => {
      if (onlyA in before.styles && !(onlyA in now.styles)) {
        store().assignStyle('c', second)
      }
    })
    try {
      render(<Harness networkIds={['a', 'b']} />)
      fireEvent.click(screen.getByTestId('remove-unused-styles-checkbox'))
      fireEvent.click(screen.getByTestId('confirm'))
    } finally {
      unsubscribe()
    }

    expect(store().styles[onlyA]).toBeUndefined()
    expect(store().styles[second]).toBeDefined()
    expect(store().bindings.c.styleId).toBe(second)
  })
})
