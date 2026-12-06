/**
 * Classification and chart data for custom graphics values.
 *
 * Ported from `cx2/src/style/customGraphics.ts`, adapted to Cytoscape Web's
 * table model (a row is a `Record<AttributeName, ValueType>`, a column type is
 * a `ValueTypeName`). Field names and defaults follow Cytoscape Desktop's
 * `org.cytoscape.cg.internal` package.
 */
import { AttributeName, Column, ValueType } from '../../../TableModel'
import { ContinuousMappingFunction } from '../../VisualMappingFunction/ContinuousMappingFunction'
import { DiscreteMappingFunction } from '../../VisualMappingFunction/DiscreteMappingFunction'
import { MappingFunctionType } from '../../VisualMappingFunction/MappingFunctionType'
import { VisualProperty } from '../../VisualProperty'
import { VisualPropertyValueType } from '../../VisualPropertyValue'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
  CustomGraphicsTypeType,
} from '../../VisualPropertyValue/CustomGraphicsType'
import type { ChartLabels } from './chartSvg'

/** What a custom graphics value draws, read from its `name`. */
export type CustomGraphicsKind =
  | 'none'
  | 'pie'
  | 'ring'
  | 'bar'
  | 'box'
  | 'heatMap'
  | 'line'
  | 'linearGradient'
  | 'radialGradient'
  | 'image'
  | 'unknown'

const KIND_BY_NAME: Readonly<Record<string, CustomGraphicsKind>> = {
  [CustomGraphicsNameType.None]: 'none',
  // Desktop's null graphic. CX2 import turns it into None; a stored style may
  // still hold it.
  'org.cytoscape.cg.model.NullCustomGraphics': 'none',
  'org.cytoscape.ding.customgraphics.NullCustomGraphics': 'none',
  [CustomGraphicsNameType.PieChart]: 'pie',
  [CustomGraphicsNameType.RingChart]: 'ring',
  [CustomGraphicsNameType.BarChart]: 'bar',
  [CustomGraphicsNameType.BoxChart]: 'box',
  [CustomGraphicsNameType.HeatMapChart]: 'heatMap',
  [CustomGraphicsNameType.LineChart]: 'line',
  [CustomGraphicsNameType.LinearGradient]: 'linearGradient',
  [CustomGraphicsNameType.RadialGradient]: 'radialGradient',
  [CustomGraphicsNameType.Image]: 'image',
  [CustomGraphicsNameType.SVGImage]: 'image',
}

/**
 * The kind of `value`. An unlisted name with `type` `image` is an image.
 * Any other unlisted name is `unknown`.
 */
export const customGraphicsKind = (
  value: CustomGraphicsType,
): CustomGraphicsKind =>
  (Object.hasOwn(KIND_BY_NAME, value.name)
    ? KIND_BY_NAME[value.name]
    : undefined) ??
  (value.type === CustomGraphicsTypeType.Image ? 'image' : 'unknown')

/**
 * The `properties` of `value`, or `{}` when they are missing or not a plain
 * object. A CX2 file or stored style may hold a value without properties.
 */
export const customGraphicsProperties = (
  value: CustomGraphicsType,
): Readonly<Record<string, unknown>> => {
  const properties: unknown = value.properties
  return typeof properties === 'object' &&
    properties !== null &&
    !Array.isArray(properties)
    ? (properties as Record<string, unknown>)
    : {}
}

// A chart or gradient in the `<class>:<json>` form Cytoscape Desktop reads
// from a column and CX1 stores as a visual property value:
// org.cytoscape.BarChart:{"cy_dataColumns":["a","b"]}
const DESKTOP_GRAPHIC_PATTERN = /^(org\.cytoscape\.[\w.$]+)\s*:([\s\S]*)$/

// The kinds the `<class>:<json>` form may name: every chart and gradient
// Desktop ships. Images come from a URL, not from this form.
const DESKTOP_GRAPHIC_TEXT_KINDS: ReadonlySet<CustomGraphicsKind> = new Set([
  'bar',
  'box',
  'heatMap',
  'line',
  'pie',
  'ring',
  'linearGradient',
  'radialGradient',
])

/** The plain object `json` holds, or `undefined` for bad JSON or a non-object. */
export const parseJsonObject = (
  json: string,
): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(json)
    return typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** What a `<class>:<json>` text holds. */
export type DesktopGraphicText =
  | { readonly status: 'ok'; readonly graphic: CustomGraphicsType }
  | {
      readonly status: 'unknownClass' | 'badJson'
      readonly name: string
    }

/**
 * Read a `<class>:<json>` text. Returns `undefined` when `text` is not in that
 * form. `unknownClass` names a class that is not a chart or gradient Desktop
 * ships; `badJson` means the part after the class is not a JSON object.
 */
export const parseDesktopGraphicText = (
  text: string,
): DesktopGraphicText | undefined => {
  const match = DESKTOP_GRAPHIC_PATTERN.exec(text.trim())
  if (match === null) {
    return undefined
  }
  const [, name, json] = match
  // Desktop writes gradients with `type: 'chart'` too.
  const graphic = {
    type: CustomGraphicsTypeType.Chart,
    name,
    properties: {},
  } as CustomGraphicsType
  if (!DESKTOP_GRAPHIC_TEXT_KINDS.has(customGraphicsKind(graphic))) {
    return { status: 'unknownClass', name }
  }
  const properties = parseJsonObject(json)
  if (properties === undefined) {
    return { status: 'badJson', name }
  }
  return {
    status: 'ok',
    graphic: { ...graphic, properties } as CustomGraphicsType,
  }
}

/**
 * Whether `value` is a Linear or Radial gradient. Desktop draws a gradient
 * centred on the node whatever its slot's Position.
 */
export const isGradientGraphic = (value: CustomGraphicsType): boolean => {
  const kind = customGraphicsKind(value)
  return kind === 'linearGradient' || kind === 'radialGradient'
}

/**
 * Whether a custom graphics slot can draw a gradient on some node: its
 * default, a bypass, a discrete mapping value, or a continuous mapping step
 * value is one.
 */
export const slotHoldsGradient = (
  slot: VisualProperty<VisualPropertyValueType>,
): boolean => slotGraphics(slot).some(isGradientGraphic)

/**
 * Whether a custom graphics slot can draw an image on some node: its default,
 * a bypass, or a discrete or continuous mapping value is one, or a passthrough
 * mapping reads image URLs from a column.
 */
export const slotHoldsImage = (
  slot: VisualProperty<VisualPropertyValueType>,
): boolean =>
  slot.mapping?.type === MappingFunctionType.Passthrough ||
  slotGraphics(slot).some((value) => customGraphicsKind(value) === 'image')

/**
 * The custom graphics values a slot names: its default, its bypasses, and its
 * discrete or continuous mapping values.
 */
const slotGraphics = (
  slot: VisualProperty<VisualPropertyValueType>,
): CustomGraphicsType[] => {
  const values: unknown[] = [slot.defaultValue, ...slot.bypassMap.values()]
  if (slot.mapping?.type === MappingFunctionType.Discrete) {
    values.push(
      ...(slot.mapping as DiscreteMappingFunction).vpValueMap.values(),
    )
  } else if (slot.mapping?.type === MappingFunctionType.Continuous) {
    const mapping = slot.mapping as ContinuousMappingFunction
    values.push(
      mapping.ltMinVpValue,
      mapping.gtMaxVpValue,
      mapping.min?.vpValue,
      mapping.max?.vpValue,
      ...(mapping.controlPoints ?? []).map((point) => point.vpValue),
    )
  }
  return values.filter(
    (value): value is CustomGraphicsType =>
      typeof value === 'object' &&
      value !== null &&
      typeof (value as CustomGraphicsType).name === 'string',
  )
}

/** The chart kinds. Each reads `cy_values` or `cy_dataColumns`. */
export const CHART_KINDS: ReadonlySet<CustomGraphicsKind> = new Set([
  'pie',
  'ring',
  'bar',
  'box',
  'heatMap',
  'line',
])

type Properties = Readonly<Record<string, unknown>>

/** A finite number property, or `undefined`. */
export const numberProperty = (
  properties: Properties,
  key: string,
): number | undefined => {
  const value = properties[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A string property, or `undefined`. */
export const stringProperty = (
  properties: Properties,
  key: string,
): string | undefined => {
  const value = properties[key]
  return typeof value === 'string' ? value : undefined
}

/** The string entries of a list property. Other entries are left out. */
export const stringsProperty = (
  properties: Properties,
  key: string,
): string[] => {
  const value = properties[key]
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

/** The finite number entries of a list property. Other entries are left out. */
export const numbersProperty = (
  properties: Properties,
  key: string,
): number[] => {
  const value = properties[key]
  return Array.isArray(value)
    ? value.filter(
        (item): item is number =>
          typeof item === 'number' && Number.isFinite(item),
      )
    : []
}

/**
 * The columns a chart reads its values from. Empty when `cy_values` states
 * the values.
 */
export const chartColumns = (properties: Properties): string[] =>
  numbersProperty(properties, 'cy_values').length > 0
    ? []
    : stringsProperty(properties, 'cy_dataColumns')

const SCALAR_NUMBER_TYPES: ReadonlySet<string> = new Set([
  'double',
  'integer',
  'long',
])

/**
 * A chart's data series for one row, as Desktop's
 * `AbstractChart.getDataFromColumns` builds them:
 *
 * - A non-empty `cy_values` is the only series.
 * - Each list column of `cy_dataColumns` is one series of its numbers.
 * - The scalar number columns together are one series, placed where the first
 *   of them stands. An absent cell is `NaN`.
 * - A missing column, and a column of another type, are skipped.
 */
export const chartSeries = (
  properties: Properties,
  columns: readonly Column[],
  row: Readonly<Record<AttributeName, ValueType>>,
): number[][] => {
  const values = numbersProperty(properties, 'cy_values')
  if (values.length > 0) {
    return [values]
  }
  const typeByName = new Map(columns.map((c) => [c.name, c.type]))
  const series: number[][] = []
  let scalars: number[] | undefined
  for (const name of stringsProperty(properties, 'cy_dataColumns')) {
    const type = typeByName.get(name)
    if (type === undefined) {
      continue
    }
    const cell: unknown = row[name]
    if (type.startsWith('list_of_')) {
      series.push(
        Array.isArray(cell)
          ? cell.filter((item): item is number => typeof item === 'number')
          : [],
      )
      continue
    }
    if (!SCALAR_NUMBER_TYPES.has(type)) {
      continue
    }
    if (scalars === undefined) {
      scalars = []
      series.push(scalars)
    }
    scalars.push(typeof cell === 'number' ? cell : Number.NaN)
  }
  return series
}

/**
 * The labels in a list column named by `key`, as Desktop's
 * `AbstractChart.getLabelsFromColumn` reads them. `undefined` when the
 * property is absent or the column is missing or not a list.
 */
const columnLabels = (
  properties: Properties,
  key: string,
  columns: readonly Column[],
  row: Readonly<Record<AttributeName, ValueType>>,
): string[] | undefined => {
  const name = stringProperty(properties, key)
  if (name === undefined) {
    return undefined
  }
  const column = columns.find((c) => c.name === name)
  if (column === undefined || !column.type.startsWith('list_of_')) {
    return undefined
  }
  const cell: unknown = row[name]
  return Array.isArray(cell) ? cell.map((item) => String(item)) : undefined
}

/**
 * A chart's item and domain labels for one row, from `cy_itemLabelsColumn`
 * and `cy_domainLabelsColumn`. `customGraphicSvg` falls back to
 * `cy_itemLabels` and `cy_domainLabels` when a list is absent or empty.
 */
export const chartLabels = (
  properties: Properties,
  columns: readonly Column[],
  row: Readonly<Record<AttributeName, ValueType>>,
): ChartLabels => ({
  itemLabels: columnLabels(properties, 'cy_itemLabelsColumn', columns, row),
  domainLabels: columnLabels(properties, 'cy_domainLabelsColumn', columns, row),
})
