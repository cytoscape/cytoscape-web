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
  StyleDependencies,
  StyleTemplate,
  VisualStyle,
  VisualStyleSet,
} from '@/models/VisualStyleModel'
import {
  describeError,
  describeValue,
  isUsableRecordKey,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import {
  readStyleDependencies,
  STYLE_DEPENDENCY_NAMES,
} from '@/models/VisualStyleModel/impl/styleDependenciesImpl'
import {
  createStyleSet,
  isValidStyleSet,
  visualStyleProblem,
} from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import { deserializeVisualStyle } from './serialization/mapSerialization'
import {
  bindingToRow,
  SharedStyleRow,
  sharedStyleToRow,
  StyleBindingRow,
  withMissingPropertiesFilled,
} from './serialization/sharedStyleRows'
import {
  ExistingSharedStyles,
  LegacyNetworkStyles,
  migrateLegacyStyles,
} from './sharedStyleMigration'

const LABEL = 'legacyStyleRows'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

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

const own = (value: unknown, key: string): unknown =>
  isRecord(value) && Object.prototype.hasOwnProperty.call(value, key)
    ? value[key]
    : undefined

/**
 * The dependencies a network's styles had before v17, when they were options
 * of the network in the `uiState` row (#1155).
 */
const dependenciesOfNetwork = (
  uiStateRow: unknown,
  networkId: IdType,
): StyleDependencies =>
  readStyleDependencies(
    own(
      own(own(uiStateRow, 'visualStyleOptions'), networkId),
      'visualEditorProperties',
    ),
  )

/**
 * A `uiState` row without the style dependencies of its networks, which the
 * migration moved into their styles (#1155). Everything else is kept, the
 * table display configuration included.
 */
export const withoutStyleDependencies = (row: unknown): unknown => {
  const allOptions = own(row, 'visualStyleOptions')
  if (!isRecord(row) || !isRecord(allOptions)) {
    return row
  }
  const names: readonly string[] = STYLE_DEPENDENCY_NAMES
  return {
    ...row,
    // fromEntries defines own properties, so no network id is a special key
    visualStyleOptions: Object.fromEntries(
      Object.entries(allOptions).map(([networkId, options]) => {
        const properties = own(options, 'visualEditorProperties')
        return [
          networkId,
          isRecord(options) && isRecord(properties)
            ? {
                ...options,
                visualEditorProperties: Object.fromEntries(
                  Object.entries(properties).filter(
                    ([name]) => !names.includes(name),
                  ),
                ),
              }
            : options,
        ]
      }),
    ),
  }
}

/**
 * One `cyVisualStyles` row as a network's style set: the v10+ shape
 * `{ id, activeStyleId, styles }`, or the pre-v10 `{ id, visualStyle }` shape
 * as a one-entry "Default" set. An unreadable entry is dropped; a row whose
 * active entry is unreadable is skipped.
 *
 * Each entry gets the dependencies (#1155) stored with it by a session held at
 * v14, else those of the network in `uiStateRow`: all the styles of a network
 * were drawn with the network's options.
 */
export const readLegacyStyleRow = (
  row: unknown,
  uiStateRow?: unknown,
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
  const ofNetwork = dependenciesOfNetwork(uiStateRow, networkId)
  if (!isRecord(row.styles) || typeof row.activeStyleId !== 'string') {
    const style = readStyle(row.visualStyle, `the style of ${networkId}`)
    return style === undefined
      ? undefined
      : { networkId, styleSet: createStyleSet(style, undefined, ofNetwork) }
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
        value: {
          id: styleId,
          name: entry.name,
          visualStyle: style,
          dependencies: readStyleDependencies(entry.dependencies, ofNetwork),
        },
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
 * when viewed. `uiStateRow` holds the networks' options (#1155).
 */
export const migrateLegacyStyleRows = (
  styleRows: readonly unknown[],
  templateRows: readonly unknown[],
  workspaceNetworkIds: ReadonlySet<IdType>,
  existing?: ExistingSharedStyles,
  uiStateRow?: unknown,
): { styles: SharedStyleRow[]; bindings: StyleBindingRow[] } => {
  const networks = styleRows
    .map((row) => readLegacyStyleRow(row, uiStateRow))
    .filter(
      (entry): entry is LegacyNetworkStyles =>
        entry !== undefined && workspaceNetworkIds.has(entry.networkId),
    )
  const templates = templateRows
    .map(readLegacyTemplateRow)
    .filter((template): template is StyleTemplate => template !== undefined)
  const { styles, bindings } = migrateLegacyStyles(
    networks,
    templates,
    existing,
  )
  return {
    styles: styles.map(sharedStyleToRow),
    bindings: bindings.map(bindingToRow),
  }
}

/**
 * The command pre-v17 builds recorded a style assignment with, replaced by
 * `ASSIGN_STYLE` (#1060). Kept only to find it in stored history.
 */
const LEGACY_STYLE_SWITCH = 'SWITCH_STYLE'

/**
 * An `undoStacks` row with its history cleared when either stack holds a
 * style switch recorded before v17 (`SWITCH_STYLE`), else the row as it is.
 *
 * The switch names a legacy style id that no longer exists, and no build
 * replays the command any more: undo discards an unknown entry and goes on,
 * so the older edits behind it would land on whichever style the network
 * uses now. History without style switches is kept: its edits name only the
 * network, which the migration bound to the equivalent of its style.
 */
export const clearHistoryWithStyleSwitches = (row: unknown): unknown => {
  if (!isRecord(row) || !isRecord(row.undoRedoStack)) {
    return row
  }
  const hasSwitch = (edits: unknown): boolean =>
    Array.isArray(edits) &&
    edits.some(
      (edit) => isRecord(edit) && edit.undoCommand === LEGACY_STYLE_SWITCH,
    )
  const stack = row.undoRedoStack
  return hasSwitch(stack.undoStack) || hasSwitch(stack.redoStack)
    ? { ...row, undoRedoStack: { undoStack: [], redoStack: [] } }
    : row
}
