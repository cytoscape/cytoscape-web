import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useColumnTarget, UseColumnTargetProps } from './useColumnTarget'

const columns = (...ids: string[]) => ids.map((id) => ({ id }))

const setup = () => {
  const onLost = vi.fn()
  const initialProps: UseColumnTargetProps = {
    networkId: 'net',
    tableType: 'node',
    columns: columns('alpha', 'beta', 'gamma'),
    onLost,
  }
  const hook = renderHook(
    (props: UseColumnTargetProps) => useColumnTarget<string>(props),
    { initialProps },
  )
  act(() => hook.result.current.open(['beta'], 'data'))
  const change = (props: Partial<UseColumnTargetProps>): void =>
    hook.rerender({ ...initialProps, ...props })
  return { ...hook, change, onLost }
}

describe('useColumnTarget', () => {
  it('keeps its column when another one is deleted', () => {
    const { result, change, onLost } = setup()
    change({ columns: columns('beta', 'gamma') })
    expect(result.current.target?.columnIds).toEqual(['beta'])
    expect(onLost).not.toHaveBeenCalled()
  })

  it('drops the target for good when its column is gone', () => {
    const { result, change, onLost } = setup()
    change({ columns: columns('alpha', 'gamma') })
    expect(result.current.target).toBeNull()
    expect(onLost).toHaveBeenCalledTimes(1)

    change({ columns: columns('alpha', 'beta', 'gamma') })
    expect(result.current.target).toBeNull()
  })

  it.each([{ tableType: 'edge' as const }, { networkId: 'other' }])(
    'drops the target when another table is shown: %o',
    (shown) => {
      const { result, change, onLost } = setup()
      change(shown)
      expect(result.current.target).toBeNull()
      expect(onLost).toHaveBeenCalledTimes(1)
    },
  )

  it('closes without reporting a loss', () => {
    const { result, onLost } = setup()
    act(() => result.current.close())
    expect(result.current.target).toBeNull()
    expect(onLost).not.toHaveBeenCalled()
  })
})
