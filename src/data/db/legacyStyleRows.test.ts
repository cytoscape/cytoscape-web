// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import {
  migrateLegacyStyleRows,
  readLegacyStyleRow,
  clearHistoryWithStyleSwitches,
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

// #1060 phase 5: a style switch recorded before v17 (SWITCH_STYLE) names a
// legacy style id and is no longer replayed; undo would skip it and land the
// older edits on whichever style the network uses now
describe('clearHistoryWithStyleSwitches', () => {
  const legacySwitch = {
    undoCommand: 'SWITCH_STYLE',
    description: 'switch',
    undoParams: ['net', 'old-a'],
    redoParams: ['net', 'old-b'],
  }
  const shapeEdit = {
    undoCommand: UndoCommandType.SET_DEFAULT_VP_VALUE,
    description: 'shape',
    undoParams: ['net', 'nodeShape', 'ellipse'],
    redoParams: ['net', 'nodeShape', 'diamond'],
  }
  const row = (undoStack: unknown[], redoStack: unknown[] = []) => ({
    id: 'net',
    undoRedoStack: { undoStack, redoStack },
  })

  it('clears a history holding a style switch, on either stack', () => {
    expect(
      clearHistoryWithStyleSwitches(row([shapeEdit, legacySwitch])),
    ).toEqual(row([], []))
    expect(
      clearHistoryWithStyleSwitches(row([shapeEdit], [legacySwitch])),
    ).toEqual(row([], []))
  })

  it('keeps a history without style switches, and a malformed row', () => {
    const plain = row([shapeEdit])
    expect(clearHistoryWithStyleSwitches(plain)).toBe(plain)
    expect(clearHistoryWithStyleSwitches('not a row')).toBe('not a row')
  })
})
