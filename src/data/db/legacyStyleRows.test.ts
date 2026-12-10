// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { VisualPropertyName } from '@/models/VisualStyleModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import {
  migrateLegacyStyleRows,
  readLegacyStyleRow,
  withMissingPropertiesFilled,
} from './legacyStyleRows'
import { serializeVisualStyle } from './serialization/mapSerialization'

/** A serialized style as an app from before the node charts wrote it. */
const styleWithoutCharts = (): Record<string, unknown> => {
  const style = createVisualStyle()
  style.nodeShape.defaultValue = 'diamond' as any
  const serialized: Record<string, unknown> = {
    ...(serializeVisualStyle(style) as any),
  }
  for (const vpName of Object.keys(serialized)) {
    if (vpName.startsWith('nodeImageChart')) {
      delete serialized[vpName]
    }
  }
  return serialized
}

describe('withMissingPropertiesFilled', () => {
  it('adds each absent property with its default value', () => {
    const filled = withMissingPropertiesFilled({})
    const defaults = createVisualStyle()
    for (const vpName of Object.values(VisualPropertyName)) {
      expect(filled[vpName]).toEqual(defaults[vpName])
    }
  })

  it('keeps every property that is present, even a malformed one', () => {
    const filled = withMissingPropertiesFilled({ nodeShape: 'not a property' })
    expect(filled.nodeShape).toBe('not a property')
  })

  it('returns the same object when nothing is missing', () => {
    const style = createVisualStyle() as unknown as Record<string, unknown>
    expect(withMissingPropertiesFilled(style)).toBe(style)
  })

  it('ignores inherited keys and never writes to the prototype', () => {
    const style = Object.create({ nodeShape: 'inherited' })
    const filled = withMissingPropertiesFilled(style)
    expect(Object.prototype.hasOwnProperty.call(filled, 'nodeShape')).toBe(true)
    expect(({} as Record<string, unknown>).nodeShape).toBeUndefined()
  })
})

// Review on #1063: an inherited active id used to pass the set check and
// make the migration throw, losing every other network's style
describe('a style row whose active id is not an own entry', () => {
  const row = {
    id: 'bad',
    activeStyleId: 'toString',
    styles: {
      a: { id: 'a', name: 'A', visualStyle: styleWithoutCharts() },
    },
  }

  it('is skipped', () => {
    expect(readLegacyStyleRow(row)).toBeUndefined()
  })

  it('does not stop the other rows from migrating', () => {
    const { bindings } = migrateLegacyStyleRows(
      [row, { id: 'good', visualStyle: styleWithoutCharts() }],
      [],
      new Set(['bad', 'good']),
    )
    expect(bindings.map((binding) => binding.id)).toEqual(['good'])
  })
})

describe('reading a style row written before the node charts', () => {
  it('keeps its styling and gives the newer properties their defaults', () => {
    const read = readLegacyStyleRow({
      id: 'old-network',
      visualStyle: styleWithoutCharts(),
    })
    expect(read).toBeDefined()
    const style = Object.values(read!.styleSet.styles)[0].visualStyle
    expect(style.nodeShape.defaultValue).toBe('diamond')
    expect(style.nodeImageChart1).toEqual(createVisualStyle().nodeImageChart1)
  })

  it('is migrated to a binding instead of being dropped', () => {
    const { bindings, styles } = migrateLegacyStyleRows(
      [{ id: 'old-network', visualStyle: styleWithoutCharts() }],
      [],
      new Set(['old-network']),
    )
    expect(bindings.map((row) => row.id)).toEqual(['old-network'])
    expect(styles).toHaveLength(1)
  })
})
