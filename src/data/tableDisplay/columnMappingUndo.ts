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
 */
import { z } from 'zod'

import { IdType } from '../../models/IdType'
import { VisualPropertyName } from '../../models/VisualStyleModel/VisualPropertyName'
import { MappingFunctionType } from '../../models/VisualStyleModel/VisualMappingFunction/MappingFunctionType'
import { useVisualStyleStore } from '../hooks/stores/VisualStyleStore'
import { ColumnTableType } from './columnConfiguration'

/** What a column edit does to the mappings that read the column. */
export type ColumnMappingAction = 'delete' | 'rename'

export interface RecordedColumnMapping {
  readonly vpName: VisualPropertyName
  /** The mapping as it was before the column edit */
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
    (m) =>
      m.type !== MappingFunctionType.Continuous ||
      (Array.isArray((m as { controlPoints?: unknown }).controlPoints) &&
        isControlPoint((m as { min?: unknown }).min) &&
        isControlPoint((m as { max?: unknown }).max)),
    // The numeric mapper reads min.value and max.value; controlPoints may
    // be empty (visualStyleConverter writes it so)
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

/**
 * The mappings of the network's active style that read `columnName` and
 * belong to the column's table, each as it is now.
 */
export const dependentColumnMappings = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnName: string,
): RecordedColumnMapping[] => {
  const visualStyle = useVisualStyleStore.getState().visualStyles[networkId]
  if (visualStyle === undefined) return []
  const recorded: RecordedColumnMapping[] = []
  Object.entries(visualStyle).forEach(([vpName, vp]) => {
    if (vp?.group !== tableType || vp?.mapping?.attribute !== columnName) {
      return
    }
    recorded.push({ vpName: vpName as VisualPropertyName, mapping: vp.mapping })
  })
  return recorded
}

/**
 * Record the dependent mappings of a column edit, for its undo entry.
 * Returns undefined only when the edit leaves mappings alone (the "Leave the
 * mapping(s) as is" choice). When no mapping reads the column the record
 * lists none but keeps the action: redo applies it to the mappings that read
 * the column after the write, and a store listener may add one during it.
 */
export const recordColumnMappings = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnName: string,
  action: ColumnMappingAction | undefined,
): ColumnMappingUndo | undefined => {
  if (action === undefined) return undefined
  const mappings = dependentColumnMappings(networkId, tableType, columnName)
  return { kind: 'columnMappings', action, mappings }
}

/**
 * Apply the cascade a record describes: delete each mapping, or point it at
 * `newName`. Called by `cascadeColumnMappings` with a fresh record.
 */
const applyColumnMappings = (
  networkId: IdType,
  record: ColumnMappingUndo | undefined,
  newName?: string,
): void => {
  if (record === undefined) return
  const { setMapping } = useVisualStyleStore.getState()
  record.mappings.forEach(({ vpName, mapping }) => {
    if (record.action === 'delete' || newName === undefined) {
      setMapping(networkId, vpName, undefined)
    } else {
      setMapping(networkId, vpName, { ...mapping, attribute: newName })
    }
  })
}

/**
 * Apply a column edit's cascade to the mappings that read the column NOW:
 * the edit itself and redo call this after the table write. The write
 * notifies store listeners synchronously (the App API's `data:changed`), and
 * one may set a mapping first; writing back a copy recorded before the write
 * would undo that. The record taken before the write is for undo only.
 */
export const cascadeColumnMappings = (
  networkId: IdType,
  tableType: ColumnTableType,
  columnName: string,
  action: ColumnMappingAction | undefined,
  newName?: string,
): void => {
  applyColumnMappings(
    networkId,
    recordColumnMappings(networkId, tableType, columnName, action),
    newName,
  )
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
