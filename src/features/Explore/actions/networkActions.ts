/**
 * What the generated UI can do to the network. Every action goes through the
 * same validated paths the rest of the app (and the App API) uses, takes an
 * explicit network id, and reports back in a plain result rather than
 * throwing into a generated component.
 */
import { panelApi } from '../../../app-api/core/panelApi'
import { selectionApi } from '../../../app-api/core/selectionApi'
import { corePostEdit } from '../../../app-api/core/undo'
import { visualStyleApi } from '../../../app-api/core/visualStyleApi'
import { useFilterStore } from '../../../data/hooks/stores/FilterStore'
import { useNetworkStore } from '../../../data/hooks/stores/NetworkStore'
import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { logUi } from '../../../debug'
import type { IdType } from '../../../models/IdType'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { Panel } from '../../../models/UiModel/Panel'
import { LeftPanelTabId } from '../../../models/UiModel/PanelTab'
import type { VisualPropertyName } from '../../../models/VisualStyleModel/VisualPropertyName'
import type { VisualPropertyValueTypeName } from '../../../models/VisualStyleModel/VisualPropertyValueTypeName'
import {
  findColumn,
  isNumericType,
  readCategoricalColumn,
  readNumericColumn,
} from '../model/columnData'
import type {
  Rule,
  StyleKind,
  StyleTarget,
  TableKind,
} from '../model/exploreTypes'
import {
  describeRule,
  evaluateRule,
  ruleProblem,
  ruleToFilterRoot,
} from '../model/rules'
import { DISCRETE_PALETTE, discreteSizes } from '../model/stylePalette'

export type ActionResult =
  | { readonly ok: true; readonly message: string }
  | { readonly ok: false; readonly message: string }

const done = (message: string): ActionResult => ({ ok: true, message })
const failed = (message: string): ActionResult => ({ ok: false, message })

const plural = (n: number, kind: TableKind): string =>
  `${n} ${kind}${n === 1 ? '' : 's'}`

/** Select exactly `ids` of one table; everything else is deselected. */
export const selectElements = (
  networkId: IdType,
  kind: TableKind,
  ids: readonly IdType[],
): ActionResult => {
  const result = selectionApi.exclusiveSelect(
    networkId,
    kind === 'node' ? [...ids] : [],
    kind === 'edge' ? [...ids] : [],
  )
  return result.success
    ? done(`Selected ${plural(ids.length, kind)}`)
    : failed(result.error.message)
}

/** Select the elements that pass a rule. */
export const selectByRule = (networkId: IdType, rule: Rule): ActionResult => {
  const problem = ruleProblem(rule)
  if (problem !== undefined) return failed(problem)
  const network = useNetworkStore.getState().networks.get(networkId)
  const tables = useTableStore.getState().tables[networkId]
  if (network === undefined || tables === undefined) {
    return failed('The network is not loaded')
  }
  const table = rule.table === 'node' ? tables.nodeTable : tables.edgeTable
  if (findColumn(table, rule.column) === undefined) {
    return failed(`No ${rule.table} column "${rule.column}"`)
  }
  const ids = evaluateRule(rule, network, tables.nodeTable, tables.edgeTable)
  return selectElements(networkId, rule.table, ids)
}

/**
 * Add a FILTER tab filter holding the rule and show the tab. The filter is
 * not applied: the user reviews and applies it there.
 */
export const createFilterFromRule = (
  rule: Rule,
  name: string,
): ActionResult => {
  const problem = ruleProblem(rule)
  if (problem !== undefined) return failed(problem)
  const store = useFilterStore.getState()
  const filter = store.createWorkspaceFilter(name.trim() || describeRule(rule))
  store.setWorkspaceFilterRoot(filter.id, ruleToFilterRoot(rule))
  // Show it: the FILTER tab displays the selected filter, not the newest
  store.setSelectedWorkspaceFilterId(filter.id)
  panelApi.open(Panel.LEFT, LeftPanelTabId.FILTER)
  return done(`Created filter "${filter.name}" in the FILTER tab`)
}

interface StyleProperty {
  readonly vpName: VisualPropertyName
  readonly vpType: VisualPropertyValueTypeName
  readonly table: TableKind
  readonly label: string
}

/** The visual properties each Style target writes. */
export const STYLE_PROPERTIES: Record<StyleTarget, readonly StyleProperty[]> = {
  nodeColor: [
    {
      vpName: 'nodeBackgroundColor',
      vpType: 'color',
      table: 'node',
      label: 'node fill color',
    },
  ],
  nodeBorderColor: [
    {
      vpName: 'nodeBorderColor',
      vpType: 'color',
      table: 'node',
      label: 'node border color',
    },
  ],
  nodeSize: [
    {
      vpName: 'nodeWidth',
      vpType: 'number',
      table: 'node',
      label: 'node width',
    },
    {
      vpName: 'nodeHeight',
      vpType: 'number',
      table: 'node',
      label: 'node height',
    },
  ],
  edgeColor: [
    {
      vpName: 'edgeLineColor',
      vpType: 'color',
      table: 'edge',
      label: 'edge color',
    },
  ],
  edgeWidth: [
    {
      vpName: 'edgeWidth',
      vpType: 'number',
      table: 'edge',
      label: 'edge width',
    },
  ],
}

/** Most distinct values a discrete Style action maps; the rest keep the default. */
export const MAX_DISCRETE_VALUES = DISCRETE_PALETTE.length

/** What a Style action would change, for the confirmation dialog. */
export const describeStyleChange = (
  networkId: IdType,
  target: StyleTarget,
  column: string,
  kind: StyleKind,
): { lines: string[]; replaces: string[] } => {
  const styles = useVisualStyleStore.getState().visualStyles[networkId]
  const lines = STYLE_PROPERTIES[target].map(
    (p) => `Map ${p.label} to "${column}" (${kind})`,
  )
  const replaces = STYLE_PROPERTIES[target]
    .filter((p) => styles?.[p.vpName]?.mapping !== undefined)
    .map((p) => p.label)
  return { lines, replaces }
}

/**
 * Map a column onto a visual property, replacing any mapping it has. Each
 * property written gets its own undo entry holding the full previous and new
 * mapping, so undo and redo restore exactly what was there.
 */
export const applyStyleMapping = (
  networkId: IdType,
  target: StyleTarget,
  column: string,
  kind: StyleKind,
): ActionResult => {
  const properties = STYLE_PROPERTIES[target]
  const tableKind = properties[0].table
  const tables = useTableStore.getState().tables[networkId]
  const table = tableKind === 'node' ? tables?.nodeTable : tables?.edgeTable
  if (table === undefined) return failed('The network is not loaded')
  const col = findColumn(table, column)
  if (col === undefined) return failed(`No ${tableKind} column "${column}"`)
  if (kind === 'continuous' && !isNumericType(col.type)) {
    return failed(`"${column}" is not numeric; use a discrete mapping`)
  }

  for (const p of properties) {
    const before =
      useVisualStyleStore.getState().visualStyles[networkId]?.[p.vpName]
        ?.mapping
    let result
    if (kind === 'continuous') {
      result = visualStyleApi.createContinuousMapping(networkId, p.vpName, {
        vpType: p.vpType,
        attribute: col.name,
        attributeValues: readNumericColumn(table, col.name).values,
        attributeType: col.type,
      })
    } else {
      const counts = new Map<string, number>()
      readCategoricalColumn(table, col.name).values.forEach((v) =>
        counts.set(v, (counts.get(v) ?? 0) + 1),
      )
      const top = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_DISCRETE_VALUES)
        .map(([value]) => value)
      const sizes = discreteSizes(top.length)
      const map: Record<string, string | number> = {}
      top.forEach((value, i) => {
        map[value] = p.vpType === 'color' ? DISCRETE_PALETTE[i] : sizes[i]
      })
      result = visualStyleApi.createDiscreteMapping(
        networkId,
        p.vpName,
        col.name,
        col.type,
        map,
      )
    }
    if (!result.success) {
      logUi.warn('[Explore] style mapping refused', result.error)
      return failed(result.error.message)
    }
    const after =
      useVisualStyleStore.getState().visualStyles[networkId]?.[p.vpName]
        ?.mapping
    corePostEdit(
      networkId,
      UndoCommandType.SET_CONTINUOUS_MAPPING,
      `Explore: map ${p.label} to ${col.name}`,
      [networkId, p.vpName, before],
      [networkId, p.vpName, after],
    )
  }
  return done(
    `Mapped ${properties.map((p) => p.label).join(' and ')} to "${col.name}"`,
  )
}
