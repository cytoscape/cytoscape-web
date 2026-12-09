import { HEAT_MAP_DEFAULTS } from '../../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import { VALID_PIE_CHART_SLICE_INDEX_RANGE } from '../../../../../models/VisualStyleModel/impl/customGraphicsImpl'
import { ColorType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/ColorType'
import { CustomGraphicsNameType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'

/**
 * Constants used throughout the CustomGraphics feature
 */
export const CHART_CONSTANTS = {
  SIZES: {
    DEFAULT: 120,
    PREVIEW: 80,
    RENDER: 60,
    VIEWBOX: 24, // Size for visual property view box (30x30 container)
  },
  PADDING: 8,
  DEFAULT_HOLE_SIZE: 0.4,
  MAX_SLICES: VALID_PIE_CHART_SLICE_INDEX_RANGE[1],
} as const

export const COLORS = {
  PRIMARY: '#1976d2',
  REMOVE: '#F50157',
  BORDER: '#e0e0e0',
  DEFAULT: '#CCCCCC' as ColorType,
  DEFAULT_FALLBACK: '#000000' as ColorType,
} as const

export const STYLES = {
  STROKE_WIDTH: 2,
  STROKE_COLOR: '#ffffff',
  ROTATION: -90, // Start from 12 o'clock
} as const

/**
 * The custom graphic kinds a user may author from scratch in the Vizmapper,
 * in the order the dialog lists them.
 *
 * `Image` was withheld until the Custom Graphics design asked for it. An
 * image still does not reach Cytoscape Desktop: Desktop loads custom-graphic
 * image bytes from its own session `CustomGraphicsManager` pool and never
 * fetches `properties.url`, so it draws a "?" placeholder. The dialog's Image
 * URL section states this (`DESKTOP_IMAGE_ADVISORY`). Removing `Image` from
 * this list withholds authoring again; an existing image stays editable.
 *
 * See docs/design/custom-graphics-image/custom-graphics-image-passthrough.md
 */
export const AUTHORABLE_CUSTOM_GRAPHIC_KINDS = [
  CustomGraphicsNameType.PieChart,
  CustomGraphicsNameType.RingChart,
  CustomGraphicsNameType.BarChart,
  CustomGraphicsNameType.BoxChart,
  CustomGraphicsNameType.HeatMapChart,
  CustomGraphicsNameType.LineChart,
  CustomGraphicsNameType.LinearGradient,
  CustomGraphicsNameType.RadialGradient,
  CustomGraphicsNameType.Image,
] as const

export const DESKTOP_IMAGE_ADVISORY =
  'Images draw in Cytoscape Web only. Cytoscape Desktop loads custom graphic images from its own image pool, not from the network file, and shows a "?" placeholder.'

/** The two stops of a new gradient. */
export const DEFAULT_GRADIENT = {
  cy_gradientFractions: [0, 1],
  cy_gradientColors: ['#FFFFFF', '#1976D2'] as ColorType[],
} as const

/**
 * Up, zero and down colours of a new colour scale (heat map, heat strips,
 * up-down bars), in `cy_colors` order. The renderer's heat map defaults, as
 * Desktop's: a heat map with empty `cy_colors` draws what its form shows.
 */
export const DEFAULT_SCALE_COLORS = HEAT_MAP_DEFAULTS.slice(0, 3) as ColorType[]

export const IMAGE_CONSTANTS = {
  MAX_FILE_SIZE_BYTES: 2 * 1024 * 1024, // 2 MB
  MAX_FILE_SIZE_LABEL: '2 MB',
  ACCEPTED_TYPES: [
    'image/png',
    'image/jpeg',
    'image/svg+xml',
    'image/gif',
    'image/webp',
  ],
  ACCEPTED_EXTENSIONS: '.png,.jpg,.jpeg,.svg,.gif,.webp',
} as const
