// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { IdType } from '../../../models/IdType'
import { chartLimitMessage, chartLimitWarner } from './chartLimitWarning'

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

  it('names the pies that still draw as the Manual does', () => {
    const { message } = chartLimitMessage(1500)
    expect(message).toContain('1,500 nodes have a chart')
    expect(message).toContain(
      'the first pie or donut centered on a node with up to 16 slices',
    )
  })
})
