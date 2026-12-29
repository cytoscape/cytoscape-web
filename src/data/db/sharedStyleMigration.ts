/**
 * Migration from per-network style sets to shared styles (#1060).
 *
 * Turns what the old tables hold — each network's style set (`cyVisualStyles`)
 * and the library templates (`cyStyleLibrary`) — into registry styles and one
 * binding per network. Pure: it takes the deserialized rows and returns the new
 * ones. It ships before it runs: the Dexie version that calls it lands with the
 * switch-over (phase 3), when the old store stops reading the old tables.
 *
 * Merging follows origin, which old rows do not record
 * (`docs/design/shared-visual-styles/implementation-plan.md` §5):
 *
 * - Across networks, identical entries merge (bypasses and names ignored).
 *   Copies between networks came from copy-in or from CX2 imports — the
 *   duplication #1060 removes. Accepted trade-off: two networks that each
 *   built an identical style in the app merge too.
 * - Within one network's set, entries never merge with each other: two
 *   identical entries there were made on purpose (Duplicate, New Style).
 * - Library templates are in-app styles: added as they are, never merged.
 * - Entries that differ only in their dependencies (#1155) are different styles.
 * - An entry identical to a built-in binds to the built-in (a copy of a
 *   preset applied through the picker).
 *
 * The active entry becomes the network's binding and keeps its bypasses;
 * bypasses of inactive entries have no binding to live in and are dropped.
 */
import {
  styleFingerprint,
  bypassedChartSlots,
} from '@/models/CxModel/impl/styleFingerprint'
import { IdType } from '@/models/IdType'
import {
  DEFAULT_STYLE_NAME,
  NetworkStyleBinding,
  SharedStyle,
  StyleDependencies,
  StyleTemplate,
  VisualStyleSet,
} from '@/models/VisualStyleModel'
import {
  createBuiltinStyles,
  describeValue,
  isReusableStyleId,
  isUsableRecordKey,
  pickMergeCandidate,
  splitBypasses,
  uniqueRegistryStyleName,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'
import {
  createStyleId,
  isValidStyleSet,
} from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import { logDb } from '@/debug'

/** One `cyVisualStyles` row, deserialized. */
export interface LegacyNetworkStyles {
  readonly networkId: IdType
  readonly styleSet: VisualStyleSet
}

export interface MigratedStyles {
  /** Workspace styles, in creation order. Built-ins are never returned. */
  readonly styles: SharedStyle[]
  readonly bindings: NetworkStyleBinding[]
}

/**
 * Shared-style rows already in the database when the migration runs: a build
 * with the shared-style tables wrote them after the legacy rows. They win over
 * the legacy rows.
 */
export interface ExistingSharedStyles {
  /** Readable `cyStyles` rows. Legacy entries merge into them by content. */
  readonly styles: readonly SharedStyle[]
  /** Every `cyStyles` id, readable or not. A migrated style never reuses one. */
  readonly styleIds: ReadonlySet<IdType>
  /** Networks with a `cyStyleBindings` row. Their binding is kept. */
  readonly boundNetworkIds: ReadonlySet<IdType>
}

const NO_EXISTING_STYLES: ExistingSharedStyles = {
  styles: [],
  styleIds: new Set(),
  boundNetworkIds: new Set(),
}

/**
 * @param existing shared-style rows already stored. A legacy entry merges
 *   into one only when the content matches; a clashing id gets a new id. A
 *   network already bound keeps its binding: its active legacy entry is
 *   older than the bound style and is not migrated. `styles` returns only the
 *   new styles.
 */
export const migrateLegacyStyles = (
  networks: readonly LegacyNetworkStyles[],
  templates: readonly StyleTemplate[],
  existing: ExistingSharedStyles = NO_EXISTING_STYLES,
): MigratedStyles => {
  // A stored built-in row is that built-in as edited: it replaces the original
  const registry: SharedStyle[] = [
    ...createBuiltinStyles().filter(
      (builtin) => !existing.styles.some((style) => style.id === builtin.id),
    ),
    ...existing.styles,
  ]
  const stored = new Set<SharedStyle>(registry)
  const bindings: NetworkStyleBinding[] = []
  // Row order is creation order; every migrated style predates anything
  // created after the migration (those use Date.now()).
  let createdAt = 0

  const addStyle = (
    preferredId: IdType,
    name: string,
    visualStyle: SharedStyle['visualStyle'],
    dependencies: StyleDependencies,
  ): SharedStyle => {
    const taken =
      existing.styleIds.has(preferredId) ||
      registry.some((style) => style.id === preferredId)
    const style: SharedStyle = {
      id:
        isReusableStyleId(preferredId) && !taken
          ? preferredId
          : createStyleId(),
      name: uniqueRegistryStyleName(name, registry, DEFAULT_STYLE_NAME),
      kind: 'workspace',
      visualStyle,
      dependencies,
      createdAt: (createdAt += 1),
    }
    registry.push(style)
    return style
  }

  for (const { networkId, styleSet } of networks) {
    if (!isUsableRecordKey(networkId) || !isValidStyleSet(styleSet)) {
      logDb.warn(
        `[migrateLegacyStyles] Skipped the styles of network ${describeValue(networkId)}: invalid row`,
      )
      continue
    }
    // Styles this network's entries already use: a second identical entry of
    // the same set must not land on the same style.
    const claimed = new Set<IdType>()
    const active = styleSet.styles[styleSet.activeStyleId]
    const inactive = Object.values(styleSet.styles).filter(
      (entry) => entry !== active,
    )
    const entries = existing.boundNetworkIds.has(networkId)
      ? inactive
      : [active, ...inactive]
    for (const entry of entries) {
      const isActive = entry === active
      const { visualStyle, bypasses } = splitBypasses(entry.visualStyle)
      // Same rule as the store: the bound network's chart bypasses count.
      const options = {
        bypassedChartSlots: isActive ? bypassedChartSlots(bypasses) : [],
      }
      const dependencies = entry.dependencies ?? DEFAULT_STYLE_DEPENDENCIES
      const fingerprint = styleFingerprint(visualStyle, {
        ...options,
        dependencies,
      })
      const match = pickMergeCandidate(
        registry.filter(
          (style) =>
            !claimed.has(style.id) &&
            styleFingerprint(style.visualStyle, {
              ...options,
              dependencies: style.dependencies,
            }) === fingerprint,
        ),
        entry.id,
      )
      const style =
        match ?? addStyle(entry.id, entry.name, visualStyle, dependencies)
      claimed.add(style.id)
      if (isActive) {
        bindings.push({ networkId, styleId: style.id, bypasses })
      }
    }
  }

  for (const template of templates) {
    addStyle(
      template.id,
      template.name,
      splitBypasses(template.visualStyle).visualStyle,
      DEFAULT_STYLE_DEPENDENCIES,
    )
  }

  return {
    styles: registry.filter(
      (style) => style.kind === 'workspace' && !stored.has(style),
    ),
    bindings,
  }
}
