/**
 * Reading the per-network style rows (`cyVisualStyles`) and library templates
 * (`cyStyleLibrary`) that DB v17 replaces with shared styles (#1060), and
 * turning them into `cyStyles` / `cyStyleBindings` rows.
 *
 * Used by the v17 upgrade and by the import of a database snapshot made before
 * it. Snapshot rows come from a file, so every row is checked; one that cannot
 * be read is logged and skipped, never repaired.
 */
import { logDb } from '@/debug'
import { IdType } from '@/models/IdType'
import {
  NamedVisualStyle,
  StyleTemplate,
  VisualPropertyName,
  VisualStyle,
  VisualStyleSet,
} from '@/models/VisualStyleModel'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import {
  describeError,
  describeValue,
  getBuiltinStyle,
  isUsableRecordKey,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import {
  createStyleSet,
  isValidStyleSet,
  visualStyleProblem,
} from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import { deserializeVisualStyle } from './serialization/mapSerialization'
import {
  bindingToRow,
  SharedStyleRow,
  sharedStyleToRow,
  StyleBindingRow,
} from './serialization/sharedStyleRows'
import {
  LegacyNetworkStyles,
  migrateLegacyStyles,
} from './sharedStyleMigration'

const LABEL = 'legacyStyleRows'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A style written by an older app version, with each visual property it
 * predates (the node charts, for example) set to that property's default, as
 * the app before v17 effectively drew it. Only absent properties are filled;
 * one that is present but malformed is left for validation to reject.
 */
export const withMissingPropertiesFilled = (
  style: Record<string, unknown>,
): Record<string, unknown> => {
  const missing = Object.values(VisualPropertyName).filter(
    (vpName) => !Object.prototype.hasOwnProperty.call(style, vpName),
  )
  if (missing.length === 0) {
    return style
  }
  const defaults: VisualStyle = createVisualStyle()
  const filled: Record<string, unknown> = { ...style }
  for (const vpName of missing) {
    filled[vpName] = defaults[vpName]
  }
  return filled
}

/** A serialized style, deserialized and checked, or undefined. */
const readStyle = (value: unknown, where: string) => {
  if (!isRecord(value)) {
    logDb.warn(`[${LABEL}]: Skipped ${where}: no visual style`)
    return undefined
  }
  try {
    const style = withMissingPropertiesFilled(
      deserializeVisualStyle(value as any) as unknown as Record<
        string,
        unknown
      >,
    )
    const problem = visualStyleProblem(style)
    if (problem !== undefined) {
      logDb.warn(`[${LABEL}]: Skipped ${where}: ${problem}`)
      return undefined
    }
    // visualStyleProblem found every property present and well formed
    return style as unknown as VisualStyle
  } catch (e) {
    logDb.warn(`[${LABEL}]: Skipped ${where}: ${describeError(e)}`)
    return undefined
  }
}

/**
 * One `cyVisualStyles` row as a network's style set: the v10+ shape
 * `{ id, activeStyleId, styles }`, or the pre-v10 `{ id, visualStyle }` shape
 * as a one-entry "Default" set. An unreadable entry is dropped; a row whose
 * active entry is unreadable is skipped.
 */
export const readLegacyStyleRow = (
  row: unknown,
): LegacyNetworkStyles | undefined => {
  if (!isRecord(row) || !isUsableRecordKey(row.id)) {
    logDb.warn(
      `[${LABEL}]: Skipped a style row with network id ${describeValue(
        isRecord(row) ? row.id : row,
      )}`,
    )
    return undefined
  }
  const networkId = row.id
  if (!isRecord(row.styles) || typeof row.activeStyleId !== 'string') {
    const style = readStyle(row.visualStyle, `the style of ${networkId}`)
    return style === undefined
      ? undefined
      : { networkId, styleSet: createStyleSet(style) }
  }
  const styles: Record<IdType, NamedVisualStyle> = {}
  for (const [styleId, entry] of Object.entries(row.styles)) {
    if (
      !isRecord(entry) ||
      entry.id !== styleId ||
      typeof entry.name !== 'string'
    ) {
      logDb.warn(`[${LABEL}]: Skipped a malformed style of ${networkId}`)
      continue
    }
    const style = readStyle(
      entry.visualStyle,
      `style ${styleId} of ${networkId}`,
    )
    if (style !== undefined) {
      Object.defineProperty(styles, styleId, {
        value: { id: styleId, name: entry.name, visualStyle: style },
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  const styleSet: VisualStyleSet = { activeStyleId: row.activeStyleId, styles }
  if (!isValidStyleSet(styleSet)) {
    logDb.warn(`[${LABEL}]: Skipped the styles of ${networkId}: invalid set`)
    return undefined
  }
  return { networkId, styleSet }
}

/** One `cyStyleLibrary` row as a template, or undefined. */
export const readLegacyTemplateRow = (
  row: unknown,
): StyleTemplate | undefined => {
  if (
    !isRecord(row) ||
    typeof row.id !== 'string' ||
    typeof row.name !== 'string'
  ) {
    logDb.warn(`[${LABEL}]: Skipped a malformed library template`)
    return undefined
  }
  const style = readStyle(row.visualStyle, `template ${row.id}`)
  return style === undefined
    ? undefined
    : { id: row.id, name: row.name, visualStyle: style }
}

/**
 * The shared-style rows for a set of legacy rows. Only networks in
 * `workspaceNetworkIds` are migrated: the old table also held Hierarchy Viewer
 * subnetworks and interaction networks, which are bound again from their root
 * when viewed.
 */
export const migrateLegacyStyleRows = (
  styleRows: readonly unknown[],
  templateRows: readonly unknown[],
  workspaceNetworkIds: ReadonlySet<IdType>,
): {
  styles: SharedStyleRow[]
  bindings: StyleBindingRow[]
  styleIdMap: ReadonlyMap<IdType, IdType>
} => {
  const networks = styleRows
    .map(readLegacyStyleRow)
    .filter(
      (entry): entry is LegacyNetworkStyles =>
        entry !== undefined && workspaceNetworkIds.has(entry.networkId),
    )
  const templates = templateRows
    .map(readLegacyTemplateRow)
    .filter((template): template is StyleTemplate => template !== undefined)
  const { styles, bindings, styleIdMap } = migrateLegacyStyles(
    networks,
    templates,
  )
  return {
    styles: styles.map(sharedStyleToRow),
    bindings: bindings.map(bindingToRow),
    styleIdMap,
  }
}

/**
 * An `undoStacks` row recorded before the migration, with the style ids its
 * style assignments (`SWITCH_STYLE`) name rewritten through `styleIdMap`.
 * Legacy ids no longer exist after the migration: replaying an assignment
 * naming one would fail, and the older edits would then land on whichever
 * style the network uses. A stack naming an id the map does not know is
 * cleared for the same reason. Any other row is returned as it is.
 */
export const remapUndoStackStyleIds = (
  row: unknown,
  styleIdMap: ReadonlyMap<IdType, IdType>,
): unknown => {
  if (!isRecord(row) || !isRecord(row.undoRedoStack)) {
    return row
  }
  const stack = row.undoRedoStack
  let unknownId = false
  const remapParams = (params: unknown): unknown => {
    if (!Array.isArray(params) || typeof params[1] !== 'string') {
      unknownId = true
      return params
    }
    if (getBuiltinStyle(params[1]) !== undefined) {
      return params
    }
    const mapped = styleIdMap.get(params[1])
    if (mapped === undefined) {
      unknownId = true
      return params
    }
    return [params[0], mapped, ...params.slice(2)]
  }
  let changed = false
  const remapEdits = (edits: unknown): unknown =>
    Array.isArray(edits)
      ? edits.map((edit) => {
          if (
            !isRecord(edit) ||
            edit.undoCommand !== UndoCommandType.SWITCH_STYLE
          ) {
            return edit
          }
          changed = true
          return {
            ...edit,
            undoParams: remapParams(edit.undoParams),
            redoParams: remapParams(edit.redoParams),
          }
        })
      : edits
  const undoStack = remapEdits(stack.undoStack)
  const redoStack = remapEdits(stack.redoStack)
  if (unknownId) {
    return { ...row, undoRedoStack: { undoStack: [], redoStack: [] } }
  }
  return changed
    ? { ...row, undoRedoStack: { ...stack, undoStack, redoStack } }
    : row
}
