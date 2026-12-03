// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { IdType } from '../../../models/IdType'
import { chartLimitWarner } from './chartLimitWarning'

describe('chartLimitWarner', () => {
  it('warns once per network', () => {
    const addMessage = vi.fn()
    const warned = new Set<IdType>()

    chartLimitWarner('a', warned, addMessage)(1500)
    chartLimitWarner('a', warned, addMessage)(1500)
    chartLimitWarner('b', warned, addMessage)(2000)

    expect(addMessage).toHaveBeenCalledTimes(2)
    expect(addMessage.mock.calls[0][0]).toMatchObject({ severity: 'warning' })
    expect(addMessage.mock.calls[0][0].message).toContain('1,500 nodes')
    expect(addMessage.mock.calls[0][0].message).toContain('1,000-node')
  })
})
