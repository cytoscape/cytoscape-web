import {
  ChartLabels,
  customGraphicSvgUrl,
} from '../../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
  isImageCustomGraphicsName,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'

/** The graphic kinds the Custom Graphics dialog authors. */
export type CustomGraphicKind =
  | typeof CustomGraphicsNameType.PieChart
  | typeof CustomGraphicsNameType.RingChart
  | typeof CustomGraphicsNameType.BarChart
  | typeof CustomGraphicsNameType.BoxChart
  | typeof CustomGraphicsNameType.HeatMapChart
  | typeof CustomGraphicsNameType.LineChart
  | typeof CustomGraphicsNameType.LinearGradient
  | typeof CustomGraphicsNameType.RadialGradient
  | typeof CustomGraphicsNameType.Image

/**
 * What a kind is configured with: data columns (`chart`), colour stops
 * (`gradient`) or a URL (`image`).
 */
export type CustomGraphicKindCategory = 'chart' | 'gradient' | 'image'

interface KindInfo {
  /** Short id, used in `data-testid`s. */
  readonly id: string
  readonly label: string
  readonly category: CustomGraphicKindCategory
}

export const KIND_INFO: Readonly<Record<CustomGraphicKind, KindInfo>> = {
  [CustomGraphicsNameType.PieChart]: {
    id: 'pie',
    label: 'Pie Chart',
    category: 'chart',
  },
  [CustomGraphicsNameType.RingChart]: {
    id: 'ring',
    label: 'Donut Chart',
    category: 'chart',
  },
  [CustomGraphicsNameType.BarChart]: {
    id: 'bar',
    label: 'Bar Chart',
    category: 'chart',
  },
  [CustomGraphicsNameType.BoxChart]: {
    id: 'box',
    label: 'Box Chart',
    category: 'chart',
  },
  [CustomGraphicsNameType.HeatMapChart]: {
    id: 'heatMap',
    label: 'Heat Map',
    category: 'chart',
  },
  [CustomGraphicsNameType.LineChart]: {
    id: 'line',
    label: 'Line Chart',
    category: 'chart',
  },
  [CustomGraphicsNameType.LinearGradient]: {
    id: 'linearGradient',
    label: 'Linear Gradient',
    category: 'gradient',
  },
  [CustomGraphicsNameType.RadialGradient]: {
    id: 'radialGradient',
    label: 'Radial Gradient',
    category: 'gradient',
  },
  [CustomGraphicsNameType.Image]: {
    id: 'image',
    label: 'Image',
    category: 'image',
  },
}

export const kindCategory = (
  kind: CustomGraphicKind,
): CustomGraphicKindCategory => KIND_INFO[kind].category

/**
 * The dialog kind of a custom graphics class name. Both image classes are
 * the `Image` kind. `undefined` for `none` and for a class the dialog does
 * not author.
 */
export const kindOfName = (name: string): CustomGraphicKind | undefined => {
  if (isImageCustomGraphicsName(name)) {
    return CustomGraphicsNameType.Image
  }
  return Object.hasOwn(KIND_INFO, name)
    ? (name as CustomGraphicKind)
    : undefined
}

export const isPieOrRingKind = (kind: CustomGraphicKind): boolean =>
  kind === CustomGraphicsNameType.PieChart ||
  kind === CustomGraphicsNameType.RingChart

/**
 * Whether a chart kind draws number list columns, one series per list: bar,
 * box, heat map and line. A pie or ring reads one value per column.
 */
export const takesListColumns = (kind: CustomGraphicKind): boolean =>
  kind === CustomGraphicsNameType.BarChart ||
  kind === CustomGraphicsNameType.BoxChart ||
  kind === CustomGraphicsNameType.HeatMapChart ||
  kind === CustomGraphicsNameType.LineChart

type Properties = Readonly<Record<string, unknown>>

/**
 * Whether a chart reads `cy_colors` as an up / zero / down colour scale
 * instead of one colour per data column: heat maps, and bar charts of type
 * `HEAT_STRIPS` or `UP_DOWN`.
 */
export const usesColorScale = (
  kind: CustomGraphicKind,
  properties: Properties,
): boolean =>
  kind === CustomGraphicsNameType.HeatMapChart ||
  (kind === CustomGraphicsNameType.BarChart &&
    (properties.cy_type === 'HEAT_STRIPS' || properties.cy_type === 'UP_DOWN'))

/** Values that show every mark of a chart: rising, falling, below zero. */
const SAMPLE_VALUES = [3, 5, -2, 4, 1, -3, 6, 2]

/**
 * One series with a value per data column, at least three. A preview draws
 * these where no node row is at hand.
 */
export const sampleSeries = (properties: Properties): number[][] => {
  const columns = Array.isArray(properties.cy_dataColumns)
    ? properties.cy_dataColumns.length
    : 0
  return [
    Array.from(
      { length: Math.max(columns, 3) },
      (_, at) => SAMPLE_VALUES[at % SAMPLE_VALUES.length],
    ),
  ]
}

/**
 * The preview of a chart or gradient as an SVG `data:` URL, `size` pixels
 * square. `undefined` for an image, and when there is nothing to draw.
 * `labels` are the label lists read from node columns.
 */
export const previewSvgUrl = (
  name: CustomGraphicsType['name'],
  properties: Properties,
  size: number,
  series?: readonly (readonly number[])[],
  labels?: ChartLabels,
): string | undefined =>
  customGraphicSvgUrl(
    { name, properties },
    series ?? sampleSeries(properties),
    size,
    size,
    labels,
  )
