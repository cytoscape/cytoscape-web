import type { AttributeName } from '../../TableModel/AttributeName'
import type { ColorType } from './ColorType'

export const CustomGraphicsTypeType = {
  Chart: 'chart',
  Image: 'image',
  None: 'none',
} as const

export type CustomGraphicsTypeType =
  (typeof CustomGraphicsTypeType)[keyof typeof CustomGraphicsTypeType]

/**
 * The `name` of each Cytoscape Desktop custom graphics class. Field names and
 * defaults follow Desktop's `org.cytoscape.cg.internal` package. A value whose
 * name is not listed here is kept as is (see `UnknownCustomGraphicsName`).
 */
export const CustomGraphicsNameType = {
  PieChart: 'org.cytoscape.PieChart',
  RingChart: 'org.cytoscape.RingChart',
  BarChart: 'org.cytoscape.BarChart',
  BoxChart: 'org.cytoscape.BoxChart',
  HeatMapChart: 'org.cytoscape.HeatMapChart',
  LineChart: 'org.cytoscape.LineChart',
  // Desktop writes gradients with `type: 'chart'`.
  LinearGradient: 'org.cytoscape.LinearGradient',
  RadialGradient: 'org.cytoscape.RadialGradient',
  // Raster (PNG/JPEG/GIF/BMP) images. Cytoscape Desktop decodes these via ImageIO.
  Image: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
  // Vector images. Cytoscape Desktop uses a SEPARATE custom-graphics factory for SVG;
  // labeling SVG content as the bitmap class above makes Desktop try to raster-decode
  // it and render a "?" placeholder instead.
  SVGImage: 'org.cytoscape.ding.customgraphics.image.SVGCustomGraphics',
  None: 'none',
} as const

export type CustomGraphicsNameType =
  (typeof CustomGraphicsNameType)[keyof typeof CustomGraphicsNameType]

/**
 * Both the raster and vector classes are "image" custom graphics as far as Cytoscape
 * Web's model, UI, and render dispatch are concerned. Use this instead of comparing
 * against `CustomGraphicsNameType.Image` alone, so imported Desktop SVG custom graphics
 * are recognized too.
 */
export const isImageCustomGraphicsName = (name: string): boolean =>
  name === CustomGraphicsNameType.Image ||
  name === CustomGraphicsNameType.SVGImage

/**
 * Decide whether a custom-graphics image URL is SVG (vector) content. Covers inline SVG,
 * `data:image/svg+xml` URIs, and URLs whose path ends in `.svg`.
 */
export const isSvgImageUrl = (url: string): boolean => {
  const u = url.trim()
  return (
    u.startsWith('<svg') ||
    u.startsWith('data:image/svg+xml') ||
    /\.svg(\?|#|$)/i.test(u)
  )
}

export type JustificationType = 'left' | 'center' | 'right'

/** The nine Desktop anchor points: centre, the four sides, the four corners. */
export const AnchorType = {
  C: 'C',
  N: 'N',
  S: 'S',
  E: 'E',
  W: 'W',
  NE: 'NE',
  NW: 'NW',
  SE: 'SE',
  SW: 'SW',
} as const

export type AnchorType = (typeof AnchorType)[keyof typeof AnchorType]

export interface CustomGraphicsPositionType {
  JUSTIFICATION: JustificationType
  MARGIN_X: number
  MARGIN_Y: number
  ENTITY_ANCHOR: AnchorType
  GRAPHICS_ANCHOR: AnchorType
}

/**
 * The name of a custom graphics class this build does not know, such as one a
 * Desktop app registers. It is kept and re-exported unchanged.
 */
export type UnknownCustomGraphicsName = string & {}

export interface CustomGraphicsType {
  type: CustomGraphicsTypeType
  name: CustomGraphicsNameType | UnknownCustomGraphicsName
  properties:
    | PieChartPropertiesType
    | RingChartPropertiesType
    | BarChartPropertiesType
    | BoxChartPropertiesType
    | HeatMapChartPropertiesType
    | LineChartPropertiesType
    | LinearGradientPropertiesType
    | RadialGradientPropertiesType
    | NonePropertiesType
    | ImagePropertiesType
    | UnknownCustomGraphicsPropertiesType
}

/** Properties of a custom graphics class this build does not know. */
export type UnknownCustomGraphicsPropertiesType = Record<string, unknown>

/**
 * Properties every Desktop chart reads (`AbstractChart`). All are optional
 * because Desktop omits a property at its default.
 */
export interface ChartPropertiesType {
  cy_dataColumns?: AttributeName[]
  /** Inline values; when non-empty they replace `cy_dataColumns`. */
  cy_values?: number[]
  cy_colors?: ColorType[]
  cy_colorScheme?: string
  cy_range?: [number, number]
  cy_autoRange?: boolean
  /** `false` scales each node to its own values; absent or `true` uses `cy_range`. */
  cy_globalRange?: boolean
  cy_orientation?: 'VERTICAL' | 'HORIZONTAL'
  cy_showRangeAxis?: boolean
  cy_showDomainAxis?: boolean
  cy_showRangeZeroBaseline?: boolean
  cy_axisWidth?: number
  cy_axisColor?: ColorType
  cy_axisLabelFontSize?: number
  cy_borderWidth?: number
  cy_borderColor?: ColorType
  cy_itemLabels?: string[]
  cy_itemLabelsColumn?: AttributeName
  cy_itemLabelFontSize?: number
  cy_showItemLabels?: boolean
  cy_domainLabels?: string[]
  cy_domainLabelsColumn?: AttributeName
  cy_domainLabelPosition?: string
  cy_rangeLabels?: string[]
  cy_rangeLabelsColumn?: AttributeName
}

export type BarChartType = 'GROUPED' | 'STACKED' | 'HEAT_STRIPS' | 'UP_DOWN'

export interface BarChartPropertiesType extends ChartPropertiesType {
  cy_type?: BarChartType
  cy_separation?: number
}

export type BoxChartPropertiesType = ChartPropertiesType

export type HeatMapChartPropertiesType = ChartPropertiesType

export interface LineChartPropertiesType extends ChartPropertiesType {
  cy_lineWidth?: number
}

/** Properties of both gradients (`AbstractGradient`). */
export interface GradientPropertiesType {
  cy_gradientFractions?: number[]
  cy_gradientColors?: ColorType[]
}

export interface LinearGradientPropertiesType extends GradientPropertiesType {
  /** Degrees; 0 runs left to right. */
  cy_angle?: number
}

export interface RadialGradientPropertiesType extends GradientPropertiesType {
  /** Centre as fractions of the node box, `{ x, y }` in [0, 1]. */
  cy_center?: { x: number; y: number }
  /** Radius as a fraction of the node size. */
  cy_radius?: number
}

export interface PieChartPropertiesType {
  cy_range: [number, number]
  cy_colorScheme: string
  // Optional: Cytoscape Desktop omits it at its default. Read it through
  // `chartStartAngle()` (`impl/customGraphicsImpl.ts`), which defaults to 0°.
  cy_startAngle?: number
  cy_colors: ColorType[]
  cy_dataColumns: AttributeName[]
}

export interface RingChartPropertiesType {
  cy_range: [number, number]
  cy_colorScheme: string
  cy_holeSize: number
  // Optional: Cytoscape Desktop omits it at its default. Read it through
  // `chartStartAngle()` (`impl/customGraphicsImpl.ts`), which defaults to 0°.
  cy_startAngle?: number
  cy_colors: ColorType[]
  cy_dataColumns: AttributeName[]
}

export type NonePropertiesType = Record<string, never>

export interface ImagePropertiesType {
  url: string
  tag?: string
  id?: number
}
