import { color as d3Color } from 'd3-color'

// Draws a chart or gradient custom graphic as SVG markup, for a
// `background-image` layer. Pure TypeScript: no React, Zustand or
// Cytoscape imports.
//
// Charts are ported from cx2 `src/cytoscape3/chartSvg.ts`. Geometry follows
// Desktop's `BarLayer`, `BoxLayer`, `HeatMapLayer`, `LineLayer` and
// `PieLayer` (cytoscape-impl `develop`, `custom-graphics-internal/.../charts`),
// which draw through JFreeChart 1.0.13.
//
// Bar and Line charts draw item labels and domain labels; Bar, Box and Line
// charts draw range tick labels. JFreeChart reserves space for axis labels
// outside the data area; here the document is the node box, so labels sit
// inside its edges, over the data. The Heat map draws no labels.
//
// Every document states its pixel `width` and `height`, and every number is
// rounded to 2 decimals. Equal geometry gives equal text, so equal graphics
// share one image-cache entry, and SVG/PDF export rasterizes at the stated
// size.

/** The `{ type, name, properties }` value of `NODE_CUSTOMGRAPHICS_<i>`. */
export interface CustomGraphicValue {
  readonly type?: string
  readonly name: string
  readonly properties: Readonly<Record<string, unknown>>
}

type Properties = CustomGraphicValue['properties']

/**
 * Labels read from node columns (`cy_itemLabelsColumn`,
 * `cy_domainLabelsColumn`). A non-empty list replaces the matching list
 * property, `cy_itemLabels` or `cy_domainLabels`.
 */
export interface ChartLabels {
  readonly itemLabels?: readonly string[]
  readonly domainLabels?: readonly string[]
}

/** Channels from 0 to 255, not rounded. */
interface Rgb {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** What `customGraphicSvg` draws, read from the graphic's `name`. */
type SvgKind =
  | 'pie'
  | 'ring'
  | 'bar'
  | 'box'
  | 'heatMap'
  | 'line'
  | 'linearGradient'
  | 'radialGradient'

const KIND_BY_NAME: Readonly<Record<string, SvgKind>> = {
  'org.cytoscape.PieChart': 'pie',
  'org.cytoscape.RingChart': 'ring',
  'org.cytoscape.BarChart': 'bar',
  'org.cytoscape.BoxChart': 'box',
  'org.cytoscape.HeatMapChart': 'heatMap',
  'org.cytoscape.LineChart': 'line',
  'org.cytoscape.LinearGradient': 'linearGradient',
  'org.cytoscape.RadialGradient': 'radialGradient',
}

/** Desktop's `DEFAULT_ITEM_BG_COLOR`, `Color.LIGHT_GRAY`. */
const LIGHT_GRAY = '#c0c0c0'
/** Desktop's border and axis colour default, `Color.DARK_GRAY`. */
const DARK_GRAY = '#404040'
/** `Color.GRAY`, the heat strip down colour from fewer than two colours. */
const GRAY = '#808080'
const BLACK = '#000000'

/**
 * Desktop draws a chart at twice the node size, then scales it by one half
 * (`AbstractChartLayer.draw`). A stroke width is halved on the node.
 */
const STROKE_SCALE = 0.5

/** Desktop's `BarChart.MAX_SEPARATION`. */
const MAX_SEPARATION = 0.5

/** JFreeChart's domain axis lower and upper margin, as `BarLayer` sets them. */
const DOMAIN_MARGIN = 0.025

/** `BarLayer`'s category margin when there are several series. */
const GROUPED_CATEGORY_MARGIN = 0.1

/** JFreeChart's range axis margin when the range is automatic. */
const RANGE_MARGIN = 0.1

/** Space between a pie and the node border, as the native pie draws it. */
const PIE_PADDING = 4

/** Desktop's `RingChart` hole size when `cy_holeSize` is absent. */
const DEFAULT_HOLE_SIZE = 0.4

/** Desktop's `ColorScale.EPSILON`. */
const EPSILON = 1e-30

// ---- Properties ----

/** A finite number property, or `undefined`. */
function numberProperty(
  properties: Properties,
  key: string,
): number | undefined {
  const value = properties[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A string property, or `undefined`. */
function stringProperty(
  properties: Properties,
  key: string,
): string | undefined {
  const value = properties[key]
  return typeof value === 'string' ? value : undefined
}

/** The string entries of a list property. Other entries are left out. */
function stringsProperty(properties: Properties, key: string): string[] {
  const value = properties[key]
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

/** The finite number entries of a list property. Other entries are left out. */
function numbersProperty(properties: Properties, key: string): number[] {
  const value = properties[key]
  return Array.isArray(value)
    ? value.filter(
        (item): item is number =>
          typeof item === 'number' && Number.isFinite(item),
      )
    : []
}

// ---- Colour ----

/**
 * A CSS colour as d3-color reads it. `undefined` for unparsed text, a
 * channel outside 0 to 255, and a fully transparent colour. Alpha is
 * dropped.
 */
function parseColor(text: string): Rgb | undefined {
  const parsed = d3Color(text.trim())
  if (parsed === null || !parsed.displayable() || !(parsed.opacity > 0)) {
    return undefined
  }
  const { r, g, b } = parsed.rgb()
  return { r, g, b }
}

function hexPair(channel: number): string {
  const value = Math.max(0, Math.min(255, Math.round(channel)))
  return value.toString(16).padStart(2, '0')
}

/** `#rrggbb`, lower case. Each channel is rounded and kept within 0 to 255. */
function formatHex(rgb: Rgb): string {
  return `#${hexPair(rgb.r)}${hexPair(rgb.g)}${hexPair(rgb.b)}`
}

function hex(text: string | undefined, fallback: string): string {
  const rgb = text === undefined ? undefined : parseColor(text)
  return rgb === undefined ? fallback : formatHex(rgb)
}

/** `cy_colors`, parsed. An unparsed colour is light grey. */
function chartColors(properties: Properties): string[] {
  return stringsProperty(properties, 'cy_colors').map((color) =>
    hex(color, LIGHT_GRAY),
  )
}

/**
 * The fill of each of `count` pie slices: `cy_colors` parsed and repeated,
 * or light grey when there are none. The SVG and native pies both use it.
 */
export function pieSliceColors(
  properties: Properties,
  count: number,
): string[] {
  const palette = chartColors(properties)
  return Array.from({ length: count }, (_value, at) =>
    palette.length === 0 ? LIGHT_GRAY : palette[at % palette.length],
  )
}

// ---- Markup ----

/**
 * A number for SVG markup, rounded to 2 decimals. Equal geometry gives equal
 * text, so equal graphics share one URL.
 */
function num(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return String(Object.is(rounded, -0) ? 0 : rounded)
}

/** A stroke of a Desktop width, as SVG attributes. Empty for width 0. */
function stroke(width: number, color: string): string {
  return width > 0
    ? ` stroke="${color}" stroke-width="${num(width * STROKE_SCALE)}" stroke-linejoin="round" stroke-linecap="round"`
    : ''
}

function svgDocument(width: number, height: number, body: string): string {
  const w = num(width)
  const h = num(height)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`
}

/**
 * The `data:` URL of SVG markup. Percent-encoding leaves no white space,
 * which cytoscape.js would read as a list separator in `background-image`.
 */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * The SVG markup of a chart or gradient custom graphic, `width` by `height`
 * pixels.
 *
 * - `values` are the data series, as `chartSeries` reads them. Gradients
 *   ignore them.
 * - `labels` are label lists read from node columns, as `chartLabels`
 *   reads them.
 * - Pie, ring, bar, box, heat map and line charts, and linear and radial
 *   gradients are drawn. Any other graphic, a size that is not positive, or
 *   nothing to draw gives `undefined`.
 */
export function customGraphicSvg(
  graphic: CustomGraphicValue,
  values: readonly (readonly number[])[],
  width: number,
  height: number,
  labels: ChartLabels = {},
): string | undefined {
  if (!(width > 0) || !(height > 0)) {
    return undefined
  }
  const { properties } = graphic
  switch (KIND_BY_NAME[graphic.name]) {
    case 'pie':
      return pieSvg(properties, values, width, height, 0)
    case 'ring':
      return pieSvg(
        properties,
        values,
        width,
        height,
        numberProperty(properties, 'cy_holeSize') ?? DEFAULT_HOLE_SIZE,
      )
    case 'bar':
      return barSvg(properties, values, width, height, labels)
    case 'box':
      return boxSvg(properties, values, width, height)
    case 'heatMap':
      return heatMapSvg(properties, values, width, height)
    case 'line':
      return lineSvg(properties, values, width, height, labels)
    case 'linearGradient':
      return linearGradientSvg(properties, width, height)
    case 'radialGradient':
      return radialGradientSvg(properties, width, height)
    default:
      return undefined
  }
}

/** `customGraphicSvg` as a `data:` URL, or `undefined`. */
export function customGraphicSvgUrl(
  graphic: CustomGraphicValue,
  values: readonly (readonly number[])[],
  width: number,
  height: number,
  labels: ChartLabels = {},
): string | undefined {
  const svg = customGraphicSvg(graphic, values, width, height, labels)
  return svg === undefined ? undefined : svgDataUrl(svg)
}

// ---- Labels ----

/** Desktop's `cy_itemLabelFontSize` and `cy_axisLabelFontSize` default. */
const DEFAULT_LABEL_FONT_SIZE = 1

/** Space between a label and the node edge, or its bar or point. */
const LABEL_GAP = 1 * STROKE_SCALE

/** JFreeChart's tick label insets, 2 above and below, 4 left and right. */
const TICK_LABEL_INSET_Y = 2
const TICK_LABEL_INSET_X = 4

/** A label's line height, and a glyph's width, as fractions of its size. */
const LINE_HEIGHT = 1.2
const GLYPH_WIDTH = 0.6

/** JFreeChart's standard tick unit mantissas, each times a power of 10. */
const TICK_MANTISSAS = [1, 2, 2.5, 5]

/** At most this many ticks on a range axis. */
const MAX_TICKS = 100

const TEXT_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

/** Text escaped for SVG character data and attribute values. */
function escapeText(text: string): string {
  return text.replace(/[&<>"']/g, (character) => TEXT_ESCAPES[character])
}

type TextAnchor = 'start' | 'middle' | 'end'

interface TextStyle {
  /** Font size on the node. */
  readonly size: number
  readonly fill: string
  readonly anchor: TextAnchor
  /** `true` centres the text on `y`; else `y` is its baseline. */
  readonly central?: boolean
  /** Degrees clockwise about the anchor point. */
  readonly angle?: number
}

function textElement(
  x: number,
  y: number,
  label: string,
  style: TextStyle,
): string {
  const baseline = style.central === true ? ' dominant-baseline="central"' : ''
  const turn =
    style.angle === undefined
      ? ''
      : ` transform="rotate(${style.angle} ${num(x)} ${num(y)})"`
  return `<text x="${num(x)}" y="${num(y)}" font-family="sans-serif" font-size="${num(style.size)}" fill="${style.fill}" text-anchor="${style.anchor}"${baseline}${turn}>${escapeText(label)}</text>`
}

/** A Desktop font size property, as a size on the node. */
function fontSize(properties: Properties, key: string): number {
  return (
    (numberProperty(properties, key) ?? DEFAULT_LABEL_FONT_SIZE) * STROKE_SCALE
  )
}

/** The column labels when there are any, else the list property. */
function labelList(
  properties: Properties,
  key: string,
  fromColumn: readonly string[] | undefined,
): readonly string[] {
  return fromColumn !== undefined && fromColumn.length > 0
    ? fromColumn
    : stringsProperty(properties, key)
}

const numberFormats = new Map<string, Intl.NumberFormat>()

/**
 * The most fraction digits a tick shows in plain notation, and the most
 * `Intl.NumberFormat` accepts in every engine.
 */
const MAX_FRACTION_DIGITS = 20

/**
 * A grouped `en-US` number format, made once per decimals pair and
 * notation. Digits are clamped to 0–20; a non-finite count reads as 0.
 */
function numberFormat(
  min: number,
  max: number,
  scientific = false,
): Intl.NumberFormat {
  const clamp = (digits: number): number =>
    Number.isFinite(digits)
      ? Math.min(MAX_FRACTION_DIGITS, Math.max(0, digits))
      : 0
  const key = `${clamp(min)}:${clamp(max)}:${scientific}`
  let format = numberFormats.get(key)
  if (format === undefined) {
    format = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: clamp(min),
      maximumFractionDigits: clamp(max),
      ...(scientific ? { notation: 'scientific' as const } : {}),
    })
    numberFormats.set(key, format)
  }
  return format
}

/** Java's `NumberFormat.getInstance()`: grouped, up to 3 decimals. */
function formatValue(value: number): string {
  return numberFormat(0, 3).format(value)
}

/**
 * Item labels, when `cy_showItemLabels` is `true`: the text of item `index`
 * is its label, or else its value (`CustomCategoryItemLabelGenerator`).
 */
function itemLabels(
  properties: Properties,
  labels: ChartLabels,
):
  | { readonly size: number; text(value: number, index: number): string }
  | undefined {
  if (properties['cy_showItemLabels'] !== true) {
    return undefined
  }
  const list = labelList(properties, 'cy_itemLabels', labels.itemLabels)
  return {
    size: fontSize(properties, 'cy_itemLabelFontSize'),
    text: (value, index) => list[index] ?? formatValue(value),
  }
}

/** `CategoryLabelPositions`: the turn and anchor of a bottom domain label. */
const DOMAIN_LABEL_POSITIONS: Readonly<
  Record<string, { readonly angle: number; readonly anchor: TextAnchor }>
> = {
  UP_45: { angle: -45, anchor: 'start' },
  DOWN_45: { angle: 45, anchor: 'end' },
  UP_90: { angle: -90, anchor: 'start' },
  DOWN_90: { angle: 90, anchor: 'end' },
}

/**
 * Domain labels at category centres, when `cy_showDomainAxis` is `true`.
 * Along the bottom edge they follow `cy_domainLabelPosition` (`STANDARD`
 * when absent or unknown); along the left edge they read across.
 */
function domainLabelElements(
  properties: Properties,
  labels: ChartLabels,
  centres: readonly number[],
  edge: 'bottom' | 'left',
  height: number,
  fill: string,
): string[] {
  if (properties['cy_showDomainAxis'] !== true) {
    return []
  }
  const list = labelList(properties, 'cy_domainLabels', labels.domainLabels)
  const size = fontSize(properties, 'cy_axisLabelFontSize')
  const position =
    DOMAIN_LABEL_POSITIONS[
      stringProperty(properties, 'cy_domainLabelPosition') ?? ''
    ]
  const elements: string[] = []
  centres.forEach((centre, at) => {
    const label = list[at]
    if (label === undefined) {
      return
    }
    if (edge === 'left') {
      elements.push(
        textElement(LABEL_GAP, centre, label, {
          size,
          fill,
          anchor: 'start',
          central: true,
        }),
      )
      return
    }
    const y = height - LABEL_GAP
    elements.push(
      position === undefined
        ? textElement(centre, y, label, { size, fill, anchor: 'middle' })
        : textElement(centre, y, label, {
            size,
            fill,
            anchor: position.anchor,
            central: true,
            angle: position.angle,
          }),
    )
  })
  return elements
}

/**
 * A tick unit and the ticks `first * unit` to `last * unit` it gives.
 * `decimals` past 20 switch the ticks to exponent notation, with
 * `digits` mantissa fraction digits.
 */
interface TickUnit {
  readonly unit: number
  readonly decimals: number
  readonly digits: number
  readonly first: number
  readonly last: number
}

/** Tick `k` of a unit: its value, and its text at the unit's decimals. */
function tickAt(
  { unit, decimals, digits }: TickUnit,
  k: number,
): { value: number; text: string } {
  // `|| 0` turns -0 into 0.
  const value = k * unit || 0
  const text =
    decimals > MAX_FRACTION_DIGITS
      ? numberFormat(0, digits, true).format(value)
      : numberFormat(decimals, decimals).format(value)
  return { value, text }
}

/**
 * Range tick labels, when `cy_showRangeAxis` is `true`, as
 * `NumberAxis.selectAutoTickUnit` spaces them: the smallest standard unit
 * whose labels, with their insets, do not overlap. `toAxis` places a value
 * along the axis. A left axis reads across inside the left edge; a bottom
 * axis is centred on each tick inside the bottom edge.
 */
function rangeTickElements(
  properties: Properties,
  lower: number,
  upper: number,
  axisLength: number,
  toAxis: (value: number) => number,
  edge: 'bottom' | 'left',
  height: number,
  fill: string,
): string[] {
  const span = upper - lower
  if (
    properties['cy_showRangeAxis'] !== true ||
    !Number.isFinite(span) ||
    !(span > 0) ||
    !(axisLength > 0)
  ) {
    return []
  }
  const desktopSize =
    numberProperty(properties, 'cy_axisLabelFontSize') ??
    DEFAULT_LABEL_FONT_SIZE
  const size = desktopSize * STROKE_SCALE
  let chosen: TickUnit | undefined
  const firstExponent = Math.floor(Math.log10(span)) - 3
  search: for (
    let exponent = firstExponent;
    exponent < firstExponent + 8;
    exponent++
  ) {
    for (const mantissa of TICK_MANTISSAS) {
      const unit = mantissa * 10 ** exponent
      // A span near Number.MIN_VALUE underflows small units to 0.
      if (!Number.isFinite(unit) || !(unit > 0)) {
        continue
      }
      const first = Math.ceil(lower / unit - 1e-9)
      const last = Math.floor(upper / unit + 1e-9)
      if (
        !Number.isFinite(first) ||
        !Number.isFinite(last) ||
        last - first + 1 > MAX_TICKS
      ) {
        continue
      }
      const extra = mantissa === 2.5 ? 1 : 0
      // The largest tick's power of ten, for exponent-notation digits.
      const magnitude = Math.floor(
        Math.log10(Math.max(Math.abs(first), Math.abs(last), 1) * unit),
      )
      chosen = {
        unit,
        decimals: Math.max(0, -exponent + extra),
        digits: magnitude - exponent + extra,
        first,
        last,
      }
      // Desktop sizes at twice the node size. The end ticks hold the
      // longest text.
      const need =
        edge === 'left'
          ? desktopSize * LINE_HEIGHT + 2 * TICK_LABEL_INSET_Y
          : Math.max(
              tickAt(chosen, first).text.length,
              tickAt(chosen, last).text.length,
            ) *
              desktopSize *
              GLYPH_WIDTH +
            2 * TICK_LABEL_INSET_X
      if ((unit / span) * axisLength >= need * STROKE_SCALE) {
        break search
      }
    }
  }
  if (chosen === undefined) {
    return []
  }
  const ticks: { value: number; text: string }[] = []
  for (let k = chosen.first; k <= chosen.last; k++) {
    ticks.push(tickAt(chosen, k))
  }
  return ticks.map((tick) =>
    edge === 'left'
      ? textElement(LABEL_GAP, toAxis(tick.value), tick.text, {
          size,
          fill,
          anchor: 'start',
          central: true,
        })
      : textElement(toAxis(tick.value), height - LABEL_GAP, tick.text, {
          size,
          fill,
          anchor: 'middle',
        }),
  )
}

// ---- Pie and ring ----

/** The point at `degrees`, measured anticlockwise from 3 o'clock. */
function polar(cx: number, cy: number, r: number, degrees: number): string {
  const radians = (degrees * Math.PI) / 180
  return `${num(cx + r * Math.cos(radians))} ${num(cy - r * Math.sin(radians))}`
}

/**
 * Pie or ring slices: each value's share of the sum, a value not above 0
 * (or NaN) counted as 0, equal slices for a sum of 0. Any number of slices;
 * the native cytoscape.js pie stops at 16 (#589). Desktop draws
 * anticlockwise from `cy_startAngle` unless `cy_rotation` is `CLOCKWISE`.
 */
function pieSvg(
  properties: Properties,
  series: readonly (readonly number[])[],
  width: number,
  height: number,
  hole: number,
): string | undefined {
  const values = series
    .flat()
    .map((value) => (Number.isFinite(value) && value > 0 ? value : 0))
  if (values.length === 0) {
    return undefined
  }
  const total = values.reduce((sum, value) => sum + value, 0)
  const fills = pieSliceColors(properties, values.length)
  const clockwise = stringProperty(properties, 'cy_rotation') === 'CLOCKWISE'
  const outline = stroke(
    numberProperty(properties, 'cy_borderWidth') ?? 0.25,
    hex(stringProperty(properties, 'cy_borderColor'), DARK_GRAY),
  )
  const cx = width / 2
  const cy = height / 2
  const r = Math.max(Math.min(width, height) - PIE_PADDING, 0) / 2
  const inner = r * Math.min(Math.max(hole, 0), 1)
  let angle = numberProperty(properties, 'cy_startAngle') ?? 0
  const sweep = clockwise ? 1 : 0
  const paths: string[] = []
  values.forEach((value, at) => {
    const share = total === 0 ? 1 / values.length : value / total
    if (share === 0) {
      return
    }
    const fill = fills[at]
    const span = share * 360
    const end = clockwise ? angle - span : angle + span
    let d: string
    if (share >= 1) {
      // One slice is the whole circle; an arc cannot start where it ends.
      const half = clockwise ? angle - 180 : angle + 180
      d =
        `M${polar(cx, cy, r, angle)}A${num(r)} ${num(r)} 0 1 ${sweep} ${polar(cx, cy, r, half)}` +
        `A${num(r)} ${num(r)} 0 1 ${sweep} ${polar(cx, cy, r, angle)}Z`
      if (inner > 0) {
        d +=
          `M${polar(cx, cy, inner, angle)}A${num(inner)} ${num(inner)} 0 1 ${1 - sweep} ${polar(cx, cy, inner, half)}` +
          `A${num(inner)} ${num(inner)} 0 1 ${1 - sweep} ${polar(cx, cy, inner, angle)}Z`
      }
    } else {
      const large = span > 180 ? 1 : 0
      const outer = `A${num(r)} ${num(r)} 0 ${large} ${sweep} ${polar(cx, cy, r, end)}`
      d =
        inner > 0
          ? `M${polar(cx, cy, inner, angle)}L${polar(cx, cy, r, angle)}${outer}` +
            `L${polar(cx, cy, inner, end)}A${num(inner)} ${num(inner)} 0 ${large} ${1 - sweep} ${polar(cx, cy, inner, angle)}Z`
          : `M${num(cx)} ${num(cy)}L${polar(cx, cy, r, angle)}${outer}Z`
    }
    paths.push(`<path d="${d}" fill="${fill}"${outline}/>`)
    angle = end
  })
  return svgDocument(width, height, paths.join(''))
}

// ---- Bar ----

type BarType = 'GROUPED' | 'STACKED' | 'HEAT_STRIPS' | 'UP_DOWN'

function barType(properties: Properties): BarType {
  const type = stringProperty(properties, 'cy_type')
  return type === 'STACKED' || type === 'HEAT_STRIPS' || type === 'UP_DOWN'
    ? type
    : 'GROUPED'
}

/** One bar: its value and its place in the dataset. */
interface Bar {
  readonly value: number
  /** JFreeChart row: the bar's slot within its category. */
  readonly row: number
  /** JFreeChart column: the category. */
  readonly column: number
}

/** Java `new Color(float, float, float)` rounding of a 0–1 channel. */
function channel(value: number): number {
  return Math.floor(value * 255 + 0.5)
}

/**
 * Desktop's `ColorScale.getPaint`: the zero colour mixed toward the up or
 * down colour by the value's distance from 0 within the range.
 */
function scaleColor(
  value: number,
  lower: number,
  upper: number,
  down: Rgb,
  zero: Rgb,
  up: Rgb,
): string {
  const hasZero = lower < -EPSILON && upper > EPSILON
  if (hasZero && value < EPSILON && value > -EPSILON) {
    return formatHex(zero)
  }
  const color = value < 0 ? down : up
  const f = value < 0 ? (value - lower) / (0 - lower) : value / upper
  let t = value < 0 ? f : 1 - f
  t = Number.isNaN(t) ? 0 : Math.min(Math.max(t, 0), 1)
  // swingx `ColorUtil.interpolate(zero, color, t)`: t 0 is `color`.
  const mix = (a: number, b: number): number =>
    channel(a / 255 + (b / 255 - a / 255) * t)
  return formatHex({
    r: mix(color.r, zero.r),
    g: mix(color.g, zero.g),
    b: mix(color.b, zero.b),
  })
}

/**
 * A range of zero length widened to a length of 1 above its lower end, as
 * the automatic bar range does. Every position divides by the length, so
 * equal ends would write NaN into the markup.
 */
function nonEmptyRange(lower: number, upper: number): [number, number] {
  return upper === lower ? [lower, lower + 1] : [lower, upper]
}

/**
 * The range: `cy_range`, else the data range as JFreeChart pads it. A
 * `cy_range` or `HEAT_STRIPS` data range may have zero length: the colour
 * scale reads it as is, and the axis widens it with `nonEmptyRange`.
 */
function barRange(
  properties: Properties,
  type: BarType,
  series: readonly (readonly number[])[],
  bars: readonly Bar[],
): [number, number] {
  const global = properties['cy_globalRange'] !== false
  const range = global ? numbersProperty(properties, 'cy_range') : []
  if (range.length >= 2) {
    return [range[0], range[1]]
  }
  if (type === 'HEAT_STRIPS') {
    // `AbstractChartLayer.calculateRange`: the first pair is the first
    // series' minimum and maximum.
    const first = (series[0] ?? []).filter((value) => Number.isFinite(value))
    if (first.length > 0) {
      return [Math.min(...first), Math.max(...first)]
    }
  }
  // JFreeChart's automatic range includes the bar base, 0, and adds a
  // margin of a tenth of the length at each end. NaN bars are not drawn
  // and take no part.
  const drawn = bars.filter((bar) => Number.isFinite(bar.value))
  let lower = 0
  let upper = 0
  if (type === 'STACKED') {
    const positive = new Map<number, number>()
    const negative = new Map<number, number>()
    for (const bar of drawn) {
      const sums = bar.value < 0 ? negative : positive
      sums.set(bar.column, (sums.get(bar.column) ?? 0) + bar.value)
    }
    lower = Math.min(0, ...negative.values())
    upper = Math.max(0, ...positive.values())
  } else {
    for (const bar of drawn) {
      lower = Math.min(lower, bar.value)
      upper = Math.max(upper, bar.value)
    }
  }
  ;[lower, upper] = nonEmptyRange(lower, upper)
  const margin = (upper - lower) * RANGE_MARGIN
  return [lower - margin, upper + margin]
}

/**
 * A bar chart, as Desktop's `BarLayer` lays it out through JFreeChart.
 *
 * - One series and a type other than `STACKED`: each value is a category of
 *   one bar, coloured by its position (`SingleCategoryRenderer`).
 * - Otherwise each series is a category; its values are bars side by side,
 *   or stacked for `STACKED`, coloured by their position in the series.
 * - `HEAT_STRIPS` colours each bar on the scale down–zero–up from
 *   `cy_colors`; `UP_DOWN` colours it up or down by its sign.
 * - A value outside the range is clamped to the node edge; NaN is skipped.
 * - Item labels are centred in their bar, read upward in a vertical chart.
 *   Domain and range labels sit along the axis each belongs to.
 */
function barSvg(
  properties: Properties,
  series: readonly (readonly number[])[],
  width: number,
  height: number,
  labels: ChartLabels,
): string | undefined {
  const type = barType(properties)
  const stacked = type === 'STACKED'
  const single = series.length === 1
  const listIsSeries = single && !stacked
  const bars: Bar[] = []
  series.forEach((values, at) => {
    values.forEach((value, index) => {
      bars.push(
        listIsSeries
          ? { value, row: 0, column: index }
          : { value, row: index, column: at },
      )
    })
  })
  if (bars.length === 0) {
    return undefined
  }
  const categories = listIsSeries ? (series[0]?.length ?? 0) : series.length
  const rows = listIsSeries
    ? 1
    : Math.max(...series.map((values) => values.length))

  const separation = Math.min(
    Math.max(numberProperty(properties, 'cy_separation') ?? 0, 0),
    MAX_SEPARATION,
  )
  const categoryMargin =
    stacked || single ? separation : GROUPED_CATEGORY_MARGIN
  const orientation = stringProperty(properties, 'cy_orientation')
  const vertical =
    orientation === 'VERTICAL' ||
    (orientation !== 'HORIZONTAL' && categories > 1)
  // Desktop's `ColorScale` takes the range unwidened: equal ends colour
  // every strip `up`. Only the axis positions divide by the length.
  const [scaleLower, scaleUpper] = barRange(properties, type, series, bars)
  const [lower, upper] = nonEmptyRange(scaleLower, scaleUpper)

  const colors = chartColors(properties)
  const up = parseColor(colors[0] ?? LIGHT_GRAY) as Rgb
  const zero = parseColor(colors.length > 2 ? colors[1] : BLACK) as Rgb
  const down = parseColor(
    colors.length > 2 ? colors[2] : colors.length > 1 ? colors[1] : GRAY,
  ) as Rgb
  const fillOf = (bar: Bar): string => {
    if (type === 'HEAT_STRIPS') {
      return scaleColor(bar.value, scaleLower, scaleUpper, down, zero, up)
    }
    if (type === 'UP_DOWN') {
      return formatHex(bar.value < 0 ? down : up)
    }
    const index = listIsSeries ? bar.column : bar.row
    return colors[index] ?? LIGHT_GRAY
  }

  // Domain axis: margins at both ends, then the categories with gaps.
  const domainLength = vertical ? width : height
  const rangeLength = vertical ? height : width
  const gaps = categories > 1 ? categoryMargin : 0
  const categoryWidth =
    (domainLength * (1 - 2 * DOMAIN_MARGIN - gaps)) / categories
  const categoryGap =
    categories > 1 ? (domainLength * gaps) / (categories - 1) : 0
  const slots = stacked ? 1 : rows
  const barWidth =
    slots > 1 ? (categoryWidth * (1 - separation)) / slots : categoryWidth
  const barGap = slots > 1 ? (categoryWidth * separation) / (slots - 1) : 0
  // Range axis: 0 at `lower`, `rangeLength` at `upper`.
  const toRange = (value: number): number =>
    ((Math.min(Math.max(value, lower), upper) - lower) / (upper - lower)) *
    rangeLength

  const outline = stroke(
    numberProperty(properties, 'cy_borderWidth') ?? 0.25,
    hex(stringProperty(properties, 'cy_borderColor'), DARK_GRAY),
  )
  const shapes: string[] = []
  // `CategoryPlot.draw` draws the axes, then the zero baseline, before the
  // renderer. `drawAxes` takes bottom before left, and both axes sit bottom
  // or left (`AxisLocation.BOTTOM_OR_LEFT`).
  const axisColor = hex(stringProperty(properties, 'cy_axisColor'), DARK_GRAY)
  const axisWidth = numberProperty(properties, 'cy_axisWidth') ?? 0.25
  const axisStroke = stroke(axisWidth, axisColor)
  const line = (x1: number, y1: number, x2: number, y2: number): string =>
    `<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}"${axisStroke}/>`
  const showDomain = properties['cy_showDomainAxis'] === true
  const showRange = properties['cy_showRangeAxis'] === true
  if (vertical ? showDomain : showRange) {
    shapes.push(line(0, height, width, height))
  }
  if (vertical ? showRange : showDomain) {
    shapes.push(line(0, 0, 0, height))
  }
  if (
    properties['cy_showRangeZeroBaseline'] === true &&
    lower < 0 &&
    upper > 0
  ) {
    // Desktop's `EqualDashStroke`: dashes as long as the line is wide.
    const at = toRange(0)
    const dash = num(axisWidth * STROKE_SCALE)
    const baseline = vertical
      ? line(0, height - at, width, height - at)
      : line(at, 0, at, height)
    shapes.push(baseline.replace('/>', ` stroke-dasharray="${dash} ${dash}"/>`))
  }

  const items = itemLabels(properties, labels)
  const texts: string[] = []
  const stackUp = new Map<number, number>()
  const stackDown = new Map<number, number>()
  for (const bar of bars) {
    if (!Number.isFinite(bar.value)) {
      continue
    }
    let base = 0
    if (stacked) {
      const stack = bar.value < 0 ? stackDown : stackUp
      base = stack.get(bar.column) ?? 0
      stack.set(bar.column, base + bar.value)
    }
    const from = toRange(base)
    const to = toRange(base + bar.value)
    const start =
      domainLength * DOMAIN_MARGIN +
      bar.column * (categoryWidth + categoryGap) +
      (stacked ? 0 : bar.row * (barWidth + barGap))
    const low = Math.min(from, to)
    const length = Math.abs(to - from)
    // A vertical chart's range runs up the node; a horizontal chart's
    // categories run down it.
    const [x, y, w, h] = vertical
      ? [start, height - low - length, barWidth, length]
      : [low, start, length, barWidth]
    shapes.push(
      `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${fillOf(bar)}"${outline}/>`,
    )
    if (items !== undefined) {
      const index = listIsSeries ? bar.column : bar.row
      texts.push(
        textElement(x + w / 2, y + h / 2, items.text(bar.value, index), {
          size: items.size,
          fill: BLACK,
          anchor: 'middle',
          central: true,
          angle: vertical ? -90 : undefined,
        }),
      )
    }
  }

  const centres = Array.from(
    { length: categories },
    (_, column) =>
      domainLength * DOMAIN_MARGIN +
      column * (categoryWidth + categoryGap) +
      categoryWidth / 2,
  )
  texts.push(
    ...domainLabelElements(
      properties,
      labels,
      centres,
      vertical ? 'bottom' : 'left',
      height,
      axisColor,
    ),
    ...rangeTickElements(
      properties,
      lower,
      upper,
      rangeLength,
      (value) => (vertical ? height - toRange(value) : toRange(value)),
      vertical ? 'left' : 'bottom',
      height,
      axisColor,
    ),
  )

  return svgDocument(width, height, shapes.join('') + texts.join(''))
}

// ---- Box ----

/** JFreeChart's `ChartColor.createDefaultPaintArray`, the series paints. */
const JFREE_PAINTS = [
  '#ff5555',
  '#5555ff',
  '#55ff55',
  '#ffff55',
  '#ff55ff',
  '#55ffff',
  '#ffafaf',
  '#808080',
  '#c00000',
  '#0000c0',
  '#00c000',
  '#c0c000',
  '#c000c0',
  '#00c0c0',
  '#404040',
  '#ff4040',
  '#4040ff',
  '#40ff40',
  '#ffff40',
  '#ff40ff',
  '#40ffff',
  '#c0c0c0',
  '#800000',
  '#000080',
  '#008000',
  '#808000',
  '#800080',
  '#008080',
  '#ff8080',
  '#8080ff',
  '#80ff80',
  '#ffff80',
  '#ff80ff',
  '#80ffff',
]

/** `BoxAndWhiskerRenderer`'s default item margin, used with several boxes. */
const BOX_ITEM_MARGIN = 0.2

/** JFreeChart's `ValueAxis.DEFAULT_AUTO_RANGE_MINIMUM_SIZE`. */
const AUTO_RANGE_MINIMUM_SIZE = 1e-8

/**
 * Java draws a stroke of width 0 as the thinnest line, one device pixel.
 * Desktop draws at twice the node size and halves it, so the line is one
 * pixel on the node at zoom 1.
 */
const HAIRLINE = 1

/** JFreeChart's `BoxAndWhiskerItem`, from `BoxAndWhiskerCalculator`. */
export interface BoxStats {
  readonly median: number
  readonly q1: number
  readonly q3: number
  readonly minRegular: number
  readonly maxRegular: number
  readonly minOutlier: number
  readonly maxOutlier: number
  readonly outliers: readonly number[]
}

/** `Statistics.calculateMedian(values, start, end)` of sorted values. */
function median(sorted: readonly number[], start: number, end: number): number {
  const count = end - start + 1
  if (count <= 0) {
    return Number.NaN
  }
  if (count % 2 === 1) {
    return sorted[start + (count - 1) / 2]
  }
  return (sorted[start + count / 2 - 1] + sorted[start + count / 2]) / 2
}

/**
 * `BoxAndWhiskerCalculator.calculateBoxAndWhiskerStatistics` (JFreeChart
 * 1.0.13), NaN dropped. Quartiles are the medians of the lower and upper
 * halves; an odd count puts the median in both halves. Outliers lie beyond
 * 1.5 interquartile ranges; far outliers beyond 2.
 */
export function boxStats(values: readonly number[]): BoxStats | undefined {
  const sorted = values
    .filter((value) => !Number.isNaN(value))
    .sort((a, b) => a - b)
  const count = sorted.length
  if (count === 0) {
    return undefined
  }
  const q1 =
    count % 2 === 1 && count > 1
      ? median(sorted, 0, Math.floor(count / 2))
      : count === 1
        ? median(sorted, 0, 0)
        : median(sorted, 0, count / 2 - 1)
  const q3 =
    count % 2 === 1 && count > 1
      ? median(sorted, Math.floor(count / 2), count - 1)
      : count === 1
        ? median(sorted, 0, 0)
        : median(sorted, count / 2, count - 1)
  const iqr = q3 - q1
  const upperOutlier = q3 + iqr * 1.5
  const lowerOutlier = q1 - iqr * 1.5
  const upperFarout = q3 + iqr * 2
  const lowerFarout = q1 - iqr * 2
  let minRegular = Number.POSITIVE_INFINITY
  let maxRegular = Number.NEGATIVE_INFINITY
  let minOutlier = Number.POSITIVE_INFINITY
  let maxOutlier = Number.NEGATIVE_INFINITY
  const outliers: number[] = []
  for (const value of sorted) {
    if (value > upperOutlier) {
      outliers.push(value)
      if (value > maxOutlier && value <= upperFarout) {
        maxOutlier = value
      }
    } else if (value < lowerOutlier) {
      outliers.push(value)
      if (value < minOutlier && value >= lowerFarout) {
        minOutlier = value
      }
    } else {
      minRegular = Math.min(minRegular, value)
      maxRegular = Math.max(maxRegular, value)
    }
    minOutlier = Math.min(minOutlier, minRegular)
    maxOutlier = Math.max(maxOutlier, maxRegular)
  }
  return {
    median: median(sorted, 0, count - 1),
    q1,
    q3,
    minRegular,
    maxRegular,
    minOutlier,
    maxOutlier,
    outliers,
  }
}

/**
 * The range axis: `cy_range` when `cy_globalRange` is not `false`. Else
 * JFreeChart's automatic range over the boxes' outlier bounds, without 0,
 * padded a tenth at each end; a margin does not cross 0 (sticky zero).
 */
function boxRange(
  properties: Properties,
  boxes: readonly (BoxStats | undefined)[],
): [number, number] {
  const global = properties['cy_globalRange'] !== false
  const range = global ? numbersProperty(properties, 'cy_range') : []
  if (range.length >= 2) {
    return nonEmptyRange(range[0], range[1])
  }
  let lower = Number.NaN
  let upper = Number.NaN
  for (const box of boxes) {
    if (box === undefined) {
      continue
    }
    if (Number.isNaN(lower) || box.minOutlier < lower) {
      lower = box.minOutlier
    }
    if (Number.isNaN(upper) || box.maxOutlier > upper) {
      upper = box.maxOutlier
    }
  }
  if (Number.isNaN(lower) || Number.isNaN(upper)) {
    // `NumberAxis.getDefaultAutoRange`.
    lower = 0
    upper = 1
  }
  const length = upper - lower
  if (length < AUTO_RANGE_MINIMUM_SIZE) {
    const expand = (AUTO_RANGE_MINIMUM_SIZE - length) / 2
    upper += expand
    lower -= expand
    if (lower === upper) {
      const adjust = Math.abs(lower) / 10
      lower -= adjust
      upper += adjust
    }
  }
  upper =
    upper <= 0
      ? Math.min(0, upper + RANGE_MARGIN * length)
      : upper + RANGE_MARGIN * length
  lower =
    lower >= 0
      ? Math.max(0, lower - RANGE_MARGIN * length)
      : lower - RANGE_MARGIN * length
  return [lower, upper]
}

/**
 * Outlier circles, grouped as JFreeChart's `OutlierListCollection` groups
 * them. `centres` are the outliers' range coordinates, sorted. A group's
 * point is the mean of the outliers added after its first.
 */
function outlierGroups(
  centres: readonly number[],
  radius: number,
): { at: number; multiple: boolean }[] {
  const groups: { at: number; members: number[]; multiple: boolean }[] = []
  for (const at of centres) {
    let updated = false
    for (const group of groups) {
      if (Math.abs(group.at - at) <= radius * 1.1) {
        group.members.push(at)
        group.at =
          group.members.reduce((sum, value) => sum + value, 0) /
          group.members.length
        group.multiple = true
        updated = true
      }
    }
    if (!updated) {
      groups.push({ at, members: [], multiple: false })
    }
  }
  return groups
}

/**
 * A box chart, as Desktop's `BoxLayer` draws it through JFreeChart's
 * `BoxAndWhiskerRenderer`.
 *
 * - Each series is one box, side by side in one category.
 * - Whiskers in the series colour, then the box filled in it and outlined
 *   in `cy_borderColor`, then the median in black. The mean is hidden.
 * - A box is coloured `cy_colors[i]` when there are at least as many
 *   colours as series; else every box takes JFreeChart's default paints.
 * - `cy_orientation` `HORIZONTAL` lays the boxes down the node and the
 *   range across it; anything else is vertical.
 * - Outliers are drawn as circles in a vertical chart only, as JFreeChart
 *   1.0.13 does.
 */
function boxSvg(
  properties: Properties,
  series: readonly (readonly number[])[],
  width: number,
  height: number,
): string | undefined {
  if (series.length === 0) {
    return undefined
  }
  // A series of no numbers draws no box but keeps its slot, as in Java.
  const boxes = series.map(boxStats)
  const rows = series.length
  const vertical = stringProperty(properties, 'cy_orientation') !== 'HORIZONTAL'
  const [lower, upper] = boxRange(properties, boxes)

  // `BoxAndWhiskerRenderer.initialise` and `drawVerticalItem`, for one
  // category: domain margins at both ends, an item margin between boxes.
  const space = vertical ? width : height
  const rangeLength = vertical ? height : width
  const itemMargin = rows > 1 ? BOX_ITEM_MARGIN : 0
  const boxWidth = Math.min(
    (space * (1 - 2 * DOMAIN_MARGIN - itemMargin)) / rows,
    space,
  )
  const categoryStart = space * DOMAIN_MARGIN
  const categoryWidth = space * (1 - 2 * DOMAIN_MARGIN)
  const boxGap = rows > 1 ? (space * itemMargin) / (rows - 1) : 0
  const usedWidth = boxWidth * rows + boxGap * (rows - 1)
  const firstBox = categoryStart + (categoryWidth - usedWidth) / 2
  // Range coordinate across the node: 0 at `lower`. Not clamped.
  const toRange = (value: number): number =>
    ((value - lower) / (upper - lower)) * rangeLength
  // A point from domain and range coordinates. A vertical chart's range
  // runs up the node.
  const point = (along: number, value: number): [number, number] =>
    vertical ? [along, height - value] : [value, along]

  const colors = chartColors(properties)
  const paintOf = (row: number): string =>
    colors.length >= rows
      ? colors[row]
      : JFREE_PAINTS[row % JFREE_PAINTS.length]
  const borderWidth = numberProperty(properties, 'cy_borderWidth') ?? 0.25
  const borderColor = hex(
    stringProperty(properties, 'cy_borderColor'),
    DARK_GRAY,
  )
  const lineStroke = (color: string): string =>
    borderWidth > 0
      ? stroke(borderWidth, color)
      : ` stroke="${color}" stroke-width="${HAIRLINE}" stroke-linecap="round"`
  const segment = (
    a: [number, number],
    b: [number, number],
    attributes: string,
  ): string =>
    `<line x1="${num(a[0])}" y1="${num(a[1])}" x2="${num(b[0])}" y2="${num(b[1])}"${attributes}/>`

  const shapes: string[] = []
  const axisColor = hex(stringProperty(properties, 'cy_axisColor'), DARK_GRAY)
  const axisWidth = numberProperty(properties, 'cy_axisWidth') ?? 0.25
  const axisStroke = stroke(axisWidth, axisColor)
  // `CategoryPlot.draw` draws the axes and the zero baseline before the
  // data. The range axis sits bottom or left (`AxisLocation.BOTTOM_OR_LEFT`).
  if (properties['cy_showRangeAxis'] === true) {
    shapes.push(
      vertical
        ? segment([0, 0], [0, height], axisStroke)
        : segment([0, height], [width, height], axisStroke),
    )
  }
  if (
    properties['cy_showRangeZeroBaseline'] === true &&
    lower <= 0 &&
    upper >= 0
  ) {
    const dash = num(axisWidth * STROKE_SCALE)
    const at = toRange(0)
    shapes.push(
      segment(
        point(0, at),
        point(space, at),
        `${axisStroke} stroke-dasharray="${dash} ${dash}"`,
      ),
    )
  }

  boxes.forEach((box, row) => {
    if (box === undefined) {
      return
    }
    const paint = paintOf(row)
    const start = firstBox + row * (boxWidth + boxGap)
    const end = start + boxWidth
    const mid = start + boxWidth / 2
    const q1 = toRange(box.q1)
    const q3 = toRange(box.q3)
    const max = toRange(box.maxRegular)
    const min = toRange(box.minRegular)
    const whisker = lineStroke(paint)
    shapes.push(
      segment(point(mid, max), point(mid, q3), whisker),
      segment(point(start, max), point(end, max), whisker),
      segment(point(mid, min), point(mid, q1), whisker),
      segment(point(start, min), point(end, min), whisker),
    )
    const [x1, y1] = point(start, Math.min(q1, q3))
    const [x2, y2] = point(end, Math.max(q1, q3))
    const outline = borderWidth > 0 ? stroke(borderWidth, borderColor) : ''
    shapes.push(
      `<rect x="${num(Math.min(x1, x2))}" y="${num(Math.min(y1, y2))}" width="${num(Math.abs(x2 - x1))}" height="${num(Math.abs(y2 - y1))}" fill="${paint}"${outline}/>`,
    )
    const middle = toRange(box.median)
    shapes.push(
      segment(point(start, middle), point(end, middle), lineStroke(BLACK)),
    )
    if (!vertical) {
      return
    }
    // `drawVerticalItem`: outliers between the regular and far bounds.
    // Far outliers get a marker of size 0 when the mean is hidden; none
    // is drawn.
    const radius = boxWidth / 3
    const centres = box.outliers
      .filter(
        (value) =>
          value <= box.maxOutlier &&
          value >= box.minOutlier &&
          (value > box.maxRegular || value < box.minRegular),
      )
      .map((value) => height - toRange(value))
      .sort((a, b) => a - b)
    const circle = (cx: number, cy: number): string =>
      `<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(radius / 2)}" fill="none"${lineStroke(paint)}/>`
    // An `Outlier`'s point is its centre less the radius on both axes.
    // `drawEllipse` draws a circle of diameter `radius` whose box starts
    // half a radius right of that point: centred on the box, half a radius
    // above the value. `drawMultipleEllipse` draws two, at the box's sides.
    for (const group of outlierGroups(
      centres.map((y) => y - radius),
      radius,
    )) {
      const cy = group.at + radius / 2
      if (group.multiple) {
        shapes.push(
          circle(start + radius / 2, cy),
          circle(end - radius / 2, cy),
        )
      } else {
        shapes.push(circle(mid, cy))
      }
    }
  })
  // `BoxAndWhiskerRenderer` draws no item labels, and Desktop's box chart
  // has one unlabelled category.
  shapes.push(
    ...rangeTickElements(
      properties,
      lower,
      upper,
      rangeLength,
      (value) => (vertical ? height - toRange(value) : toRange(value)),
      vertical ? 'left' : 'bottom',
      height,
      axisColor,
    ),
  )
  return svgDocument(width, height, shapes.join(''))
}

// ---- Heat map ----

/**
 * `Color.BLUE`, `WHITE`, `RED`, `GRAY`: `HeatMapLayer`'s default up, zero,
 * down and no-value colours, used for each colour `cy_colors` lacks. The
 * custom graphic editor shows the first three for an empty `cy_colors`.
 */
export const HEAT_MAP_DEFAULTS: readonly string[] = [
  '#0000FF',
  '#FFFFFF',
  '#FF0000',
  '#808080',
]

/**
 * `XYPlot` insets and axis offset, 1 each, at Desktop's double scale: the
 * data area sits 1px inside the node on each side.
 */
const HEAT_MAP_INSET = 2 * STROKE_SCALE

/** `XYBlockRenderer` outlines each block with a `BasicStroke(1.0f)`. */
const BLOCK_STROKE = 1 * STROKE_SCALE

/**
 * `SymbolAxis.autoAdjustRange` for `count` symbols, with JFreeChart's
 * defaults: includes zero, not sticky, half a unit beyond each end.
 */
function symbolRange(count: number): [number, number] {
  let upper = count - 1
  let lower = 0
  if (upper - lower < AUTO_RANGE_MINIMUM_SIZE) {
    // Java computes `lower` from the new `upper`.
    upper = (upper + lower + AUTO_RANGE_MINIMUM_SIZE) / 2
    lower = (upper + lower - AUTO_RANGE_MINIMUM_SIZE) / 2
  }
  return [Math.min(0, lower - 0.5), Math.max(0, upper + 0.5)]
}

/**
 * The colour range of a heat map, as `HeatMapChart.getLayer` reads it.
 * `cy_globalRange` not `false` reads `cy_range`, and an absent `cy_range`
 * gives no range. Else `calculateRange`: the first series with a number
 * gives its minimum and maximum.
 */
function heatMapRange(
  properties: Properties,
  series: readonly (readonly number[])[],
): [number, number] | undefined {
  if (properties['cy_globalRange'] !== false) {
    const range = numbersProperty(properties, 'cy_range')
    return range.length >= 2 ? [range[0], range[1]] : undefined
  }
  for (const values of series) {
    const numbers = values.filter((value) => Number.isFinite(value))
    if (numbers.length > 0) {
      return [Math.min(...numbers), Math.max(...numbers)]
    }
  }
  return undefined
}

/**
 * A heat map, as Desktop's `HeatMapLayer` draws it through JFreeChart's
 * `XYBlockRenderer`.
 *
 * - Each series is a column of blocks; each value a row. A series shorter
 *   than the longest gets NaN blocks.
 * - Vertical: series left to right, rows top to bottom. `HORIZONTAL`:
 *   series bottom to top, rows right to left.
 * - Colours on the scale down–zero–up from `cy_colors[2]`, `[1]`, `[0]`;
 *   NaN is `cy_colors[3]`. Without a range every block is light grey, the
 *   default `LookupPaintScale`.
 * - Blocks fill a data area 1px inside the node, clipped to it. Each is
 *   outlined in its own colour. The last series draws first.
 * - Axis tick labels, and the space they take, are not drawn.
 */
function heatMapSvg(
  properties: Properties,
  series: readonly (readonly number[])[],
  width: number,
  height: number,
): string | undefined {
  const columns = series.length
  const rows = Math.max(0, ...series.map((values) => values.length))
  const x0 = HEAT_MAP_INSET
  const y0 = HEAT_MAP_INSET
  const x1 = width - HEAT_MAP_INSET
  const y1 = height - HEAT_MAP_INSET
  if (columns === 0 || rows === 0 || !(x1 > x0) || !(y1 > y0)) {
    return undefined
  }
  const vertical = stringProperty(properties, 'cy_orientation') !== 'HORIZONTAL'
  const range = heatMapRange(properties, series)
  const colors = chartColors(properties)
  const color = (at: number): Rgb =>
    parseColor(colors[at] ?? HEAT_MAP_DEFAULTS[at]) as Rgb
  const up = color(0)
  const zero = color(1)
  const down = color(2)
  const nan = formatHex(color(3))
  const paint = (value: number): string => {
    if (range === undefined) {
      return LIGHT_GRAY
    }
    return Number.isFinite(value)
      ? scaleColor(value, range[0], range[1], down, zero, up)
      : nan
  }

  // `NumberAxis.valueToJava2D`. The domain (series) axis runs along the top
  // or left edge; the range (row) axis along the other, inverted.
  const [xLower, xUpper] = symbolRange(columns)
  const [yLower, yUpper] = symbolRange(rows)
  const across = (value: number, lower: number, upper: number): number =>
    (value - lower) / (upper - lower)
  const block = (
    column: number,
    row: number,
  ): [number, number, number, number] => {
    const xa = across(column - 0.5, xLower, xUpper)
    const xb = across(column + 0.5, xLower, xUpper)
    const ya = across(row - 0.5, yLower, yUpper)
    const yb = across(row + 0.5, yLower, yUpper)
    if (vertical) {
      const left = x0 + xa * (x1 - x0)
      const top = y0 + ya * (y1 - y0)
      return [left, top, (xb - xa) * (x1 - x0), (yb - ya) * (y1 - y0)]
    }
    const left = x1 - yb * (x1 - x0)
    const top = y1 - xb * (y1 - y0)
    return [left, top, (yb - ya) * (x1 - x0), (xb - xa) * (y1 - y0)]
  }

  const shapes: string[] = []
  // `SeriesRenderingOrder.REVERSE`, `XYPlot`'s default.
  for (let column = columns - 1; column >= 0; column--) {
    const values = series[column] ?? []
    for (let row = 0; row < rows; row++) {
      const fill = paint(values[row] ?? Number.NaN)
      const [x, y, w, h] = block(column, row)
      shapes.push(
        `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" fill="${fill}" stroke="${fill}" stroke-width="${num(BLOCK_STROKE)}"/>`,
      )
    }
  }
  // `XYPlot.draw` clips the renderer to the data area.
  const clip = `<clipPath id="a"><rect x="${num(x0)}" y="${num(y0)}" width="${num(x1 - x0)}" height="${num(y1 - y0)}"/></clipPath>`
  return svgDocument(
    width,
    height,
    `${clip}<g clip-path="url(#a)">${shapes.join('')}</g>`,
  )
}

// ---- Line ----

/** `CategoryPlot`'s axis offset, 1 at Desktop's double scale. */
const LINE_AXIS_OFFSET = 1 * STROKE_SCALE

/** `LineLayer`'s category margin. Its domain margins are 0. */
const LINE_CATEGORY_MARGIN = 0.1

/** `LineLayer` multiplies each end of `cy_range` by this. */
const LINE_RANGE_SCALE = 1.1

/**
 * The range axis of a line chart. `cy_range` when `cy_globalRange` is not
 * `false`: each end times 1.1, as `setLowerBound` then `setUpperBound` set
 * it. Else `NumberAxis.autoAdjustRange` with margins 0: the data range,
 * NaN dropped, including 0; no data gives 0 to 1.
 */
function lineRange(
  properties: Properties,
  series: readonly (readonly number[])[],
): [number, number] {
  const global = properties['cy_globalRange'] !== false
  const range = global ? numbersProperty(properties, 'cy_range') : []
  if (range.length >= 2) {
    const upper = range[1] * LINE_RANGE_SCALE
    const lower = range[0] * LINE_RANGE_SCALE
    return [lower < upper ? lower : upper - 1, upper]
  }
  const numbers = series.flat().filter((value) => Number.isFinite(value))
  let lower = numbers.length > 0 ? Math.min(0, ...numbers) : 0
  let upper = numbers.length > 0 ? Math.max(0, ...numbers) : 1
  const length = upper - lower
  if (length < AUTO_RANGE_MINIMUM_SIZE) {
    const expand = (AUTO_RANGE_MINIMUM_SIZE - length) / 2
    upper += expand
    lower -= expand
  }
  return [lower, upper]
}

/**
 * A line chart, as Desktop's `LineLayer` draws it through JFreeChart's
 * `LineAndShapeRenderer`, lines only.
 *
 * - Each series is one line; value `i` sits in the middle of category `i`.
 *   Categories are as many as the longest series.
 * - A segment joins neighbouring values of a series. A NaN or absent value
 *   breaks the line.
 * - With at least as many `cy_colors` as series, series `i` is
 *   `cy_colors[i]` at `cy_lineWidth` (1), round caps. Else JFreeChart's
 *   default paints at width 1, square caps.
 * - The data area is 0.5px inside the node. Lines and the zero baseline
 *   are clipped to it; the axes sit on the node's bottom and left edges.
 * - Segments draw category by category, series in order within each, as
 *   `CategoryPlot.render` calls `drawItem`.
 * - Item labels sit above their point, kept inside the node. Domain labels
 *   sit along the bottom edge, range labels along the left.
 */
function lineSvg(
  properties: Properties,
  series: readonly (readonly number[])[],
  width: number,
  height: number,
  labels: ChartLabels,
): string | undefined {
  const categories = Math.max(0, ...series.map((values) => values.length))
  const x0 = LINE_AXIS_OFFSET
  const y0 = LINE_AXIS_OFFSET
  const x1 = width - LINE_AXIS_OFFSET
  const y1 = height - LINE_AXIS_OFFSET
  if (categories === 0 || !(x1 > x0) || !(y1 > y0)) {
    return undefined
  }
  const [lower, upper] = lineRange(properties, series)

  // `CategoryAxis.getCategoryMiddle` with domain margins 0.
  const available = x1 - x0
  const margin = categories > 1 ? LINE_CATEGORY_MARGIN : 0
  const categorySize = (available * (1 - margin)) / categories
  const categoryGap =
    categories > 1 ? (available * margin) / (categories - 1) : 0
  const middle = (category: number): number =>
    x0 + category * (categorySize + categoryGap) + categorySize / 2
  // `NumberAxis.valueToJava2D` on the left edge. Not clamped.
  const toY = (value: number): number =>
    y1 - ((value - lower) / (upper - lower)) * (y1 - y0)

  const colors = chartColors(properties)
  const coloured = colors.length >= series.length
  // `LineLayer` turns a negative width into 1.
  const rawWidth = numberProperty(properties, 'cy_lineWidth') ?? 1
  const lineWidth = rawWidth >= 0 ? rawWidth : 1
  const seriesStroke = (row: number): string => {
    if (!coloured) {
      const paint = JFREE_PAINTS[row % JFREE_PAINTS.length]
      // `DefaultDrawingSupplier`: `BasicStroke(1.0f, CAP_SQUARE, JOIN_BEVEL)`.
      return ` stroke="${paint}" stroke-width="${num(STROKE_SCALE)}" stroke-linecap="square"`
    }
    const paint = colors[row]
    return lineWidth > 0
      ? stroke(lineWidth, paint)
      : ` stroke="${paint}" stroke-width="${HAIRLINE}" stroke-linecap="round"`
  }
  const segment = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    attributes: string,
  ): string =>
    `<line x1="${num(ax)}" y1="${num(ay)}" x2="${num(bx)}" y2="${num(by)}"${attributes}/>`

  // `CategoryPlot.drawAxes` draws before the clip: the domain axis at the
  // bottom, then the range axis at the left, each the data area's length.
  const axes: string[] = []
  const axisColor = hex(stringProperty(properties, 'cy_axisColor'), DARK_GRAY)
  const axisWidth = numberProperty(properties, 'cy_axisWidth') ?? 0.25
  const axisStroke = stroke(axisWidth, axisColor)
  if (properties['cy_showDomainAxis'] === true) {
    axes.push(segment(x0, height, x1, height, axisStroke))
  }
  if (properties['cy_showRangeAxis'] === true) {
    axes.push(segment(0, y0, 0, y1, axisStroke))
  }

  const clipped: string[] = []
  if (
    properties['cy_showRangeZeroBaseline'] === true &&
    lower <= 0 &&
    upper >= 0
  ) {
    const dash = num(axisWidth * STROKE_SCALE)
    const at = toY(0)
    clipped.push(
      segment(
        x0,
        at,
        x1,
        at,
        `${axisStroke} stroke-dasharray="${dash} ${dash}"`,
      ),
    )
  }
  for (let column = 1; column < categories; column++) {
    series.forEach((values, row) => {
      const previous = values[column - 1]
      const value = values[column]
      if (
        previous === undefined ||
        value === undefined ||
        !Number.isFinite(previous) ||
        !Number.isFinite(value)
      ) {
        return
      }
      clipped.push(
        segment(
          middle(column - 1),
          toY(previous),
          middle(column),
          toY(value),
          seriesStroke(row),
        ),
      )
    })
  }
  axes.push(
    ...domainLabelElements(
      properties,
      labels,
      Array.from({ length: categories }, (_, column) => middle(column)),
      'bottom',
      height,
      axisColor,
    ),
    ...rangeTickElements(
      properties,
      lower,
      upper,
      y1 - y0,
      toY,
      'left',
      height,
      axisColor,
    ),
  )
  const texts: string[] = []
  const items = itemLabels(properties, labels)
  if (items !== undefined) {
    for (const values of series) {
      values.forEach((value, column) => {
        if (Number.isFinite(value)) {
          texts.push(
            textElement(
              middle(column),
              Math.max(toY(value) - LABEL_GAP, items.size),
              items.text(value, column),
              { size: items.size, fill: BLACK, anchor: 'middle' },
            ),
          )
        }
      })
    }
  }
  if (axes.length === 0 && clipped.length === 0 && texts.length === 0) {
    return undefined
  }
  // `CategoryPlot.draw` clips the baseline and the renderer to the data area.
  const clip = `<clipPath id="a"><rect x="${num(x0)}" y="${num(y0)}" width="${num(x1 - x0)}" height="${num(y1 - y0)}"/></clipPath>`
  return svgDocument(
    width,
    height,
    `${axes.join('')}${clip}<g clip-path="url(#a)">${clipped.join('')}</g>${texts.join('')}`,
  )
}

// ---- Gradients ----

/** Desktop's `RadialGradient` `cy_center` default, the box centre. */
const DEFAULT_CENTER = 0.5

/** Desktop's `RadialGradient` `cy_radius` default. */
const DEFAULT_RADIUS = 1

/**
 * `cy_gradientColors` and `cy_gradientFractions` as SVG `<stop>`s. A
 * fraction is clamped to 0–1. `undefined` when there are no stops, the
 * lists differ in length, or a colour does not parse.
 */
function gradientStops(properties: Properties): string | undefined {
  const colors = stringsProperty(properties, 'cy_gradientColors').map(
    (color) => {
      const rgb = parseColor(color)
      return rgb === undefined ? undefined : formatHex(rgb)
    },
  )
  const fractions = numbersProperty(properties, 'cy_gradientFractions')
  if (
    colors.length === 0 ||
    colors.length !== fractions.length ||
    colors.includes(undefined)
  ) {
    return undefined
  }
  return colors
    .map(
      (color, at) =>
        `<stop offset="${num(Math.min(Math.max(fractions[at], 0), 1))}" stop-color="${color}"/>`,
    )
    .join('')
}

function gradientDocument(
  width: number,
  height: number,
  gradient: string,
): string {
  return svgDocument(
    width,
    height,
    `<defs>${gradient}</defs><rect width="${num(width)}" height="${num(height)}" fill="url(#g)"/>`,
  )
}

/**
 * A linear gradient at any `cy_angle`, in degrees anticlockwise from
 * 3 o'clock (0, the default, runs left to right). As CSS
 * `linear-gradient` lays it out: the gradient line runs through the box
 * centre, long enough that fractions 0 and 1 meet the far corners.
 */
function linearGradientSvg(
  properties: Properties,
  width: number,
  height: number,
): string | undefined {
  const stops = gradientStops(properties)
  if (stops === undefined) {
    return undefined
  }
  const radians =
    ((numberProperty(properties, 'cy_angle') ?? 0) * Math.PI) / 180
  const dx = Math.cos(radians)
  // SVG y runs down; the angle is measured with y up.
  const dy = -Math.sin(radians)
  const half = Math.abs((width / 2) * dx) + Math.abs((height / 2) * dy)
  const cx = width / 2
  const cy = height / 2
  return gradientDocument(
    width,
    height,
    `<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="${num(cx - dx * half)}" y1="${num(cy - dy * half)}" x2="${num(cx + dx * half)}" y2="${num(cy + dy * half)}">${stops}</linearGradient>`,
  )
}

/**
 * `cy_center` as fractions of the box: `{ x, y }` or `[x, y]`. A missing
 * or non-finite coordinate is the centre, 0.5.
 */
function gradientCenter(properties: Properties): [number, number] {
  const value = properties['cy_center']
  const pick = (item: unknown): number =>
    typeof item === 'number' && Number.isFinite(item) ? item : DEFAULT_CENTER
  if (Array.isArray(value)) {
    return [pick(value[0]), pick(value[1])]
  }
  if (typeof value === 'object' && value !== null) {
    const point = value as Record<string, unknown>
    return [pick(point.x), pick(point.y)]
  }
  return [DEFAULT_CENTER, DEFAULT_CENTER]
}

/**
 * A radial gradient centred at `cy_center` (fractions of the box, default
 * the centre). `cy_radius` (default 1) is a fraction of half the box's
 * longer side, so the default reaches the middle of the longer edges.
 */
function radialGradientSvg(
  properties: Properties,
  width: number,
  height: number,
): string | undefined {
  const stops = gradientStops(properties)
  if (stops === undefined) {
    return undefined
  }
  const [x, y] = gradientCenter(properties)
  const radius = Math.max(
    numberProperty(properties, 'cy_radius') ?? DEFAULT_RADIUS,
    0,
  )
  const r = (radius * Math.max(width, height)) / 2
  return gradientDocument(
    width,
    height,
    `<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${num(x * width)}" cy="${num(y * height)}" r="${num(r)}">${stops}</radialGradient>`,
  )
}
