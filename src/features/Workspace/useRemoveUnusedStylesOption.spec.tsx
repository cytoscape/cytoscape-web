import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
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
})
