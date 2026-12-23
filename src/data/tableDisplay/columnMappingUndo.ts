/**
 * The style mappings a column delete or rename changes, recorded in the
 * DELETE_COLUMN and RENAME_COLUMN undo entries so Edit ▸ Undo puts them back
 * and Edit ▸ Redo changes them again (#1053).
 *
 * Both column edit paths (the Table Browser toolbar and the App API
 * `table.deleteColumn` / `table.renameColumn`) find the dependent mappings
 * and apply the cascade here, so they agree on which mappings a column edit
 * touches: the mappings of the network's active style whose visual property
 * belongs to the column's table (node or edge) and that read the column.
 *
 * The cascade acts on the mappings that read the column AFTER the table
 * write: the write notifies store listeners synchronously (the App API's
 * `data:changed`), and one may set, replace or add a mapping during it. So
 * the record of what to restore is taken at cascade time, not before the
 * write. The edit posts its undo entry before the write (keeping the stack
 * in causal order: an edit a listener records lands after it) with a
 * placeholder that holds only the choice (`pendingColumnMappings`), and
 * `finishColumnMappingCascade` swaps in the real record afterwards. Redo
 * returns the record of its own cascade, which the undo stack keeps.
 */
import { z } from 'zod'

import { IdType } from '../../models/IdType'
import { VisualPropertyName } from '../../models/VisualStyleModel/VisualPropertyName'
import { MappingFunctionType } from '../../models/VisualStyleModel/VisualMappingFunction/MappingFunctionType'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useVisualStyleStore } from '../hooks/stores/VisualStyleStore'
import { ColumnTableType } from './columnConfiguration'

/** What a column edit does to the mappings that read the column. */
export type ColumnMappingAction = 'delete' | 'rename'

export interface RecordedColumnMapping {
  readonly vpName: VisualPropertyName
  /** The mapping as it was just before the cascade changed it */
  readonly mapping: any
}

/**
 * The undo param for the mapping side of a column edit. Tagged with `kind`
 * so the undo handler finds it among the optional trailing params whatever
 * else the entry carries.
 */
export interface ColumnMappingUndo {
  readonly kind: 'columnMappings'
  readonly action: ColumnMappingAction
  readonly mappings: readonly RecordedColumnMapping[]
}

const VISUAL_PROPERTY_NAMES: ReadonlySet<string> = new Set(
  Object.values(VisualPropertyName),
)

// Undo stacks are persisted to IndexedDB and read back, so the record is
// validated at runtime before any of it reaches the style store. `vpName` is
// checked against the known visual property names: it becomes an object key
// in `setMapping`, and `__proto__` must never get there.
const isControlPoint = (point: unknown): boolean =>
  typeof point === 'object' && point !== null && 'value' in point

const MappingSchema = z
  .object({
    type: z.enum([
      MappingFunctionType.Passthrough,
      MappingFunctionType.Discrete,
      MappingFunctionType.Continuous,
    ]),
    attribute: z.string(),
    visualPropertyType: z.string(),
  })
  .passthrough()
  .refine(
    (m) =>
      m.type !== MappingFunctionType.Discrete ||
      (m as { vpValueMap?: unknown }).vpValueMap instanceof Map,
    { message: 'discrete mapping without a vpValueMap' },
  )
  .refine(
    (m) => {
      if (m.type !== MappingFunctionType.Continuous) return true
      const { controlPoints, min, max } = m as {
        controlPoints?: unknown
        min?: unknown
        max?: unknown
      }
      return (
        Array.isArray(controlPoints) &&
        controlPoints.every(isControlPoint) &&
        isControlPoint(min) &&
        isControlPoint(max)
      )
    },
    // The numeric mapper reads min.value, max.value and each control
    // point's value; controlPoints may be empty (visualStyleConverter
    // writes it so)
    { message: 'continuous mapping without min, max or controlPoints' },
  )

const ColumnMappingUndoSchema = z.object({
  kind: z.literal('columnMappings'),
  action: z.enum(['delete', 'rename']),
  mappings: z.array(
    z.object({
      vpName: z.string().refine((name) => VISUAL_PROPERTY_NAMES.has(name)),
      mapping: MappingSchema,
    }),
  ),
})

/**
 * The record from an undo entry's params, or undefined: entries recorded
 * before #1053 carry none, and a malformed one is ignored rather than
 * applied in part.
 */
export const findColumnMappingUndo = (
  params: readonly unknown[],
): ColumnMappingUndo | undefined => {
  for (const param of params) {
    if (
      typeof param !== 'object' ||
      param === null ||
      (param as { kind?: unknown }).kind !== 'columnMappings'
    ) {
      continue
    }
    const parsed = ColumnMappingUndoSchema.safeParse(param)
    // The parsed copy would drop nothing (passthrough), but hand back the
    // original so Maps inside the mapping keep their identity
    return parsed.success ? (param as ColumnMappingUndo) : undefined
  }
  return undefined
}

/** One column, or the columns one edit deletes together */
type ColumnNames = string | readonly string[]

/**
 * The mappings of the network's active style that read any of `columnNames`
 * and belong to the columns' table, each as it is now.
 */
export const dependentColumnMappings = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnNames: ColumnNames,
): RecordedColumnMapping[] => {
  const names: ReadonlySet<string | undefined> = new Set(
    typeof columnNames === 'string' ? [columnNames] : columnNames,
  )
  const visualStyle = useVisualStyleStore.getState().visualStyles[networkId]
  if (visualStyle === undefined) return []
  const recorded: RecordedColumnMapping[] = []
  Object.entries(visualStyle).forEach(([vpName, vp]) => {
    if (
      vp?.group !== tableType ||
      vp.mapping === undefined ||
      !names.has(vp.mapping.attribute)
    ) {
      return
    }
    recorded.push({ vpName: vpName as VisualPropertyName, mapping: vp.mapping })
  })
  return recorded
}

const recordOf = (
  action: ColumnMappingAction,
  mappings: readonly RecordedColumnMapping[],
): ColumnMappingUndo => ({ kind: 'columnMappings', action, mappings })

/**
 * The record a column edit puts in its undo entry before the table write:
 * the dialog's choice with no mappings yet. Undefined when the edit leaves
 * mappings alone (the "Leave the mapping(s) as is" choice): nothing is then
 * recorded. Pass the same object to `finishColumnMappingCascade`.
 */
export const pendingColumnMappings = (
  action: ColumnMappingAction | undefined,
): ColumnMappingUndo | undefined =>
  action === undefined ? undefined : recordOf(action, [])

/**
 * Apply a column edit's cascade to the mappings that read the column now,
 * after the table write: delete each, or point it at `newName`. Returns the
 * record of what it changed, each mapping as it was just before, for undo;
 * it keeps the action even when nothing read the column, so redo can apply
 * it again. Undefined when the action is.
 */
export const cascadeColumnMappings = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnNames: ColumnNames,
  action: ColumnMappingAction | undefined,
  newName?: string,
): ColumnMappingUndo | undefined => {
  if (action === undefined) return undefined
  const mappings = dependentColumnMappings(networkId, tableType, columnNames)
  const { setMapping } = useVisualStyleStore.getState()
  mappings.forEach(({ vpName, mapping }) => {
    if (action === 'delete' || newName === undefined) {
      setMapping(networkId, vpName, undefined)
    } else {
      setMapping(networkId, vpName, { ...mapping, attribute: newName })
    }
  })
  return recordOf(action, mappings)
}

/** `params` with its column mapping record replaced by `record`. */
export const withColumnMappingRecord = (
  params: readonly unknown[],
  record: ColumnMappingUndo | undefined,
): any[] => {
  const rest = params.filter(
    (p) =>
      typeof p !== 'object' ||
      p === null ||
      (p as { kind?: unknown }).kind !== 'columnMappings',
  )
  return record === undefined ? rest : [...rest, record]
}

/**
 * The edit's side of the cascade, after the table write: cascade, then put
 * the record of what changed into the undo entry posted with `pending`.
 * The entry is found by that object, which the undo store keeps as it is
 * (Immer freezes it in place), so an entry a listener posted during the
 * write is never mistaken for it. With `undoStackSize: 0` there is no entry
 * and only the cascade runs.
 */
export const finishColumnMappingCascade = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnNames: ColumnNames,
  pending: ColumnMappingUndo | undefined,
  newName?: string,
): void => {
  if (pending === undefined) return
  const record = cascadeColumnMappings(
    networkId,
    tableType,
    columnNames,
    pending.action,
    newName,
  )
  // Nothing changed: the placeholder already says all there is to say
  if (record === undefined || record.mappings.length === 0) return

  const undoState = useUndoStore.getState()
  Object.entries(undoState.undoRedoStacks).forEach(([stackId, stack]) => {
    const index = stack.undoStack.findIndex((edit) =>
      edit.undoParams.includes(pending),
    )
    if (index === -1) return
    const edit = stack.undoStack[index]
    const next = [...stack.undoStack]
    next[index] = {
      ...edit,
      undoParams: withColumnMappingRecord(edit.undoParams, record),
      redoParams: withColumnMappingRecord(edit.redoParams, record),
    }
    undoState.setUndoStack(stackId, next)
  })
}

/** Undo side: put every recorded mapping back exactly as it was. */
export const restoreColumnMappings = (
  networkId: IdType,
  record: ColumnMappingUndo | undefined,
): void => {
  if (record === undefined) return
  const { setMapping } = useVisualStyleStore.getState()
  record.mappings.forEach(({ vpName, mapping }) => {
    setMapping(networkId, vpName, mapping)
  })
}
