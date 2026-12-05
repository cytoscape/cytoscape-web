/**
 * The nine custom graphics slots of one node, as Cytoscape.js node data.
 *
 * Ported from cx2 `src/cytoscape3/customGraphics.ts` (`layersOf`, `boxOf`,
 * `drawImages`), adapted to Cytoscape Web's view model: the output is one
 * value per `SpecialPropertyName` key, and every layer property is a JS array
 * with one entry per layer, so no URL is split at white space.
 *
 * - The first Pie or Ring chart centred on the node, with at most 16 slices,
 *   draws as the native Cytoscape.js `pie-*` properties.
 * - Every other chart, every gradient and every image draws as one
 *   `background-image` layer, in slot order. A later slot is on top.
 * - Above `MAX_CHART_NODES` nodes, chart layers are left out. Images,
 *   gradients and the native pie still draw.
 *
 * Pure TypeScript: no React, Zustand or Cytoscape imports.
 */
import { AttributeName, Column, ValueType } from '../../../TableModel'
import {
  AnchorType,
  CustomGraphicsPositionType,
  CustomGraphicsType,
} from '../../VisualPropertyValue/CustomGraphicsType'
import { SpecialPropertyName } from '../CyjsProperties/CyjsStyleModels/directMappingSelector'
import {
  chartStartAngle,
  getPieBackgroundColorViewModelProp,
  getPieBackgroundSizeViewModelProp,
} from '../customGraphicsImpl'
import { normalizeImageSource, wrapSvgDataUriForSize } from '../imageSourceImpl'
import { customGraphicSvgUrl } from './chartSvg'
import {
  CHART_KINDS,
  chartLabels,
  chartSeries,
  customGraphicsKind,
  customGraphicsProperties,
  isGradientGraphic,
  numberProperty,
  stringProperty,
  stringsProperty,
} from './customGraphicsData'

/**
 * The most nodes a network may have and still draw chart layers. cx2 T32
 * measured chart SVGs at 2.1–2.3 s first frame at 1,000 nodes, 8.3–8.5 s at
 * 2,000.
 */
export const MAX_CHART_NODES = 1000

/** Cytoscape.js draws at most 16 pie slices. */
export const MAX_NATIVE_PIE_SLICES = 16

/** Space between a native pie and the node border. */
const PIE_PADDING = 4

/** Desktop's `RingChart` hole size when `cy_holeSize` is absent. */
const DEFAULT_HOLE_SIZE = 0.4

type Properties = Readonly<Record<string, unknown>>

/** A graphic's properties as a plain record, for the property readers. */
const propertiesOf = (graphic: CustomGraphicsType): Properties =>
  customGraphicsProperties(graphic)

/** One slot's graphic, with its size and position at one node. */
export interface CustomGraphicSlot {
  readonly graphic: CustomGraphicsType
  /** `nodeImageChartSize<n>`. Used only when not `fitted`. */
  readonly size: number
  /** `nodeImageChartPosition<n>`. */
  readonly position: CustomGraphicsPositionType
}

export interface NodeCustomGraphicsInput {
  /** The nine slots, in slot order. */
  readonly slots: readonly CustomGraphicSlot[]
  /** The node's width and height, in px. */
  readonly width: number
  readonly height: number
  /**
   * `nodeCustomGraphicsSizeSync`: each graphic is the node's size. When false,
   * each graphic is its slot's `size` square.
   */
  readonly fitted: boolean
  /** The network is above `MAX_CHART_NODES`: chart layers are left out. */
  readonly chartsHidden: boolean
  readonly columns: readonly Column[]
  readonly row: Readonly<Record<AttributeName, ValueType>>
}

/** A view model key and its value: a string, a number, or a layer list. */
export type CustomGraphicsPair = [
  SpecialPropertyName | string,
  string | number | ReadonlyArray<string | number>,
]

export interface NodeCustomGraphics {
  readonly pairs: CustomGraphicsPair[]
  /** Chart layers left out because `chartsHidden` was set. */
  readonly hiddenCharts: number
}

/**
 * Each anchor's displacement as a fraction of a box, from Desktop's
 * `CustomGraphicsPositionCalculator`. `y` grows downwards.
 */
const DISPLACEMENT: Readonly<Record<AnchorType, readonly [number, number]>> = {
  C: [0, 0],
  N: [0, -0.5],
  NW: [-0.5, -0.5],
  NE: [0.5, -0.5],
  S: [0, 0.5],
  SW: [-0.5, 0.5],
  SE: [0.5, 0.5],
  W: [-0.5, 0],
  E: [0.5, 0],
}

/** Where a graphic draws, in px. `x` and `y` are its centre less the node's. */
export interface CustomGraphicBox {
  readonly width: number
  readonly height: number
  readonly x: number
  readonly y: number
}

const displacement = (anchor: AnchorType): readonly [number, number] =>
  DISPLACEMENT[anchor] ?? DISPLACEMENT.C

/**
 * The box of `slot` on a `width` by `height` node, as Desktop's
 * `CustomGraphicsInfo.createLayers` places it. Fitted, the graphic is the
 * node's size; else it is `size` square. Desktop scales the graphic anchor's
 * displacement by the node size and the node anchor's by the graphic size.
 */
export const customGraphicBox = (
  slot: CustomGraphicSlot,
  fitted: boolean,
  width: number,
  height: number,
): CustomGraphicBox => {
  const boxWidth = fitted ? width : slot.size
  const boxHeight = fitted ? height : slot.size
  const { position } = slot
  const [graphicX, graphicY] = displacement(position.GRAPHICS_ANCHOR)
  const [nodeX, nodeY] = displacement(position.ENTITY_ANCHOR)
  return {
    width: boxWidth,
    height: boxHeight,
    x: -graphicX * width + nodeX * boxWidth + (position.MARGIN_X ?? 0),
    y: -graphicY * height + nodeY * boxHeight + (position.MARGIN_Y ?? 0),
  }
}

const noMargin = (position: CustomGraphicsPositionType): boolean =>
  !position.MARGIN_X && !position.MARGIN_Y

/** The graphic is the node's box at every node size. */
const fitsNode = (slot: CustomGraphicSlot, fitted: boolean): boolean =>
  fitted &&
  slot.position.ENTITY_ANCHOR === slot.position.GRAPHICS_ANCHOR &&
  noMargin(slot.position)

/** The graphic's centre is the node's at every node size. */
const centred = (slot: CustomGraphicSlot, fitted: boolean): boolean =>
  fitted
    ? fitsNode(slot, fitted)
    : slot.position.ENTITY_ANCHOR === 'C' &&
      slot.position.GRAPHICS_ANCHOR === 'C' &&
      noMargin(slot.position)

const CENTRED: CustomGraphicsPositionType = {
  JUSTIFICATION: 'center',
  MARGIN_X: 0,
  MARGIN_Y: 0,
  ENTITY_ANCHOR: 'C',
  GRAPHICS_ANCHOR: 'C',
}

/**
 * `slot` as Desktop places it. Desktop 3.10.5 draws a Linear or Radial
 * gradient centred on the node: it ignores the anchors and margins of its
 * Position, and honours its Size.
 */
const placedSlot = (slot: CustomGraphicSlot): CustomGraphicSlot =>
  isGradientGraphic(slot.graphic) ? { ...slot, position: CENTRED } : slot

/** A px length rounded to 2 decimals, so equal geometry gives equal keys. */
const px = (value: number): string => `${Math.round(value * 100) / 100 + 0}px`

/** `deg` for `pie-start-angle`: Desktop measures from 3 o'clock anticlockwise. */
const pieStartAngle = (graphic: CustomGraphicsType): string =>
  `${(((90 - chartStartAngle(propertiesOf(graphic))) % 360) + 360) % 360}deg`

/**
 * The native pie properties. Slices run clockwise from the start angle in
 * Cytoscape.js; Desktop draws anticlockwise unless `cy_rotation` is
 * `CLOCKWISE`, so the slices are reversed.
 */
const nativePie = (
  graphic: CustomGraphicsType,
  values: readonly number[],
  boxSize: number,
): CustomGraphicsPair[] => {
  const properties = propertiesOf(graphic)
  const counted = values.map((value) =>
    Number.isFinite(value) && value > 0 ? value : 0,
  )
  const total = counted.reduce((sum, value) => sum + value, 0)
  const palette = stringsProperty(properties, 'cy_colors')
  const colors = counted.map((_value, at) =>
    palette.length === 0 ? undefined : palette[at % palette.length],
  )
  const sizes = counted.map(
    (value) => `${(total === 0 ? 1 / counted.length : value / total) * 100}%`,
  )
  if (stringProperty(properties, 'cy_rotation') !== 'CLOCKWISE') {
    colors.reverse()
    sizes.reverse()
  }
  const pairs: CustomGraphicsPair[] = [
    [SpecialPropertyName.PieSize, px(boxSize - PIE_PADDING)],
    [SpecialPropertyName.PieStartAngle, pieStartAngle(graphic)],
  ]
  if (customGraphicsKind(graphic) === 'ring') {
    const hole = numberProperty(properties, 'cy_holeSize') ?? DEFAULT_HOLE_SIZE
    pairs.push([SpecialPropertyName.PieHole, `${hole * 100}%`])
  }
  sizes.forEach((size, at) => {
    const color = colors[at]
    if (color !== undefined) {
      pairs.push([getPieBackgroundColorViewModelProp(at + 1), color])
    }
    pairs.push([getPieBackgroundSizeViewModelProp(at + 1), size])
  })
  return pairs
}

/** The URL Cytoscape.js loads for an image slot, sized to its box when SVG. */
const imageUrl = (
  graphic: CustomGraphicsType,
  width: number,
  height: number,
): string | undefined => {
  const raw = stringProperty(propertiesOf(graphic), 'url')
  if (raw === undefined || raw.trim() === '') return undefined
  // Raw `<svg>` markup becomes a data URI. A URL the input policy refuses,
  // such as `file:`, is drawn as written: stored values are not re-gated.
  const source = normalizeImageSource(raw)
  const url = source.kind === 'url' ? source.url : raw
  return wrapSvgDataUriForSize(url, width, height)
}

type Containment = 'inside' | 'over'

interface Layer {
  readonly url: string
  /** Absent when the layer fits the node. */
  readonly box: CustomGraphicBox | undefined
  /**
   * `inside` before the native pie's slot, `over` after it. Cytoscape.js
   * draws `inside` layers, then the pie, then `over` layers.
   */
  readonly containment: Containment
}

/**
 * The layer lists, one entry per layer in each. A layer with a box draws at
 * its px size and place, unclipped; `boundsExpansion` covers what lies
 * outside the node, so the viewport and `full` exports include it.
 */
const layerPairs = (
  layers: readonly Layer[],
  width: number,
  height: number,
): CustomGraphicsPair[] => {
  if (layers.length === 0) return []
  const list = (
    placed: (box: CustomGraphicBox) => string,
    fitted: string,
  ): string[] =>
    layers.map(({ box }) => (box === undefined ? fitted : placed(box)))
  // Cytoscape.js measures a px position from the node's left and top edges.
  const left = (box: CustomGraphicBox): number =>
    width / 2 + box.x - box.width / 2
  const top = (box: CustomGraphicBox): number =>
    height / 2 + box.y - box.height / 2
  const pairs: CustomGraphicsPair[] = [
    [SpecialPropertyName.BackgroundImage, layers.map(({ url }) => url)],
    [SpecialPropertyName.BackgroundFit, list(() => 'none', 'contain')],
    // 'null' sets no crossOrigin attribute, so images load from servers
    // without CORS headers. Such images taint the canvas for PNG export.
    [SpecialPropertyName.BackgroundImageCrossorigin, layers.map(() => 'null')],
    [
      SpecialPropertyName.BackgroundImageContainment,
      layers.map(({ containment }) => containment),
    ],
    [SpecialPropertyName.BackgroundImageOpacity, layers.map(() => 1)],
    [SpecialPropertyName.BackgroundWidth, list((box) => px(box.width), 'auto')],
    [
      SpecialPropertyName.BackgroundHeight,
      list((box) => px(box.height), 'auto'),
    ],
    [
      SpecialPropertyName.BackgroundPositionX,
      list((box) => px(left(box)), '50%'),
    ],
    [
      SpecialPropertyName.BackgroundPositionY,
      list((box) => px(top(box)), '50%'),
    ],
    [SpecialPropertyName.BackgroundClip, list(() => 'none', 'node')],
  ]
  let outside = 0
  for (const { box } of layers) {
    if (box === undefined) continue
    outside = Math.max(
      outside,
      -left(box),
      left(box) + box.width - width,
      -top(box),
      top(box) + box.height - height,
    )
  }
  if (outside > 0) {
    pairs.push([SpecialPropertyName.BoundsExpansion, px(outside)])
  }
  return pairs
}

/**
 * The view model pairs that draw one node's nine slots.
 *
 * A slot holding `None` or an unknown graphic draws nothing. When not
 * `fitted`, a slot whose size is not above 0 draws nothing, as in Desktop.
 * A Pie or Ring with no values draws nothing. A gradient draws centred
 * whatever its Position.
 */
export const computeNodeCustomGraphics = ({
  slots,
  width,
  height,
  fitted,
  chartsHidden,
  columns,
  row,
}: NodeCustomGraphicsInput): NodeCustomGraphics => {
  const pairs: CustomGraphicsPair[] = []
  const layers: Layer[] = []
  let pieClaimed = false
  let hiddenCharts = 0
  for (const slot of slots.map(placedSlot)) {
    const kind = customGraphicsKind(slot.graphic)
    if (kind === 'none' || kind === 'unknown') continue
    if (!fitted && !(slot.size > 0)) continue
    const chart = CHART_KINDS.has(kind)
    const properties = propertiesOf(slot.graphic)
    const values = chart ? chartSeries(properties, columns, row) : []
    if (
      (kind === 'pie' || kind === 'ring') &&
      !pieClaimed &&
      centred(slot, fitted)
    ) {
      const slices = values.flat()
      if (slices.length === 0) continue
      if (slices.length <= MAX_NATIVE_PIE_SLICES) {
        pieClaimed = true
        const boxSize = fitted ? Math.min(width, height) : slot.size
        pairs.push(...nativePie(slot.graphic, slices, boxSize))
        continue
      }
    }
    if (chart && chartsHidden) {
      hiddenCharts++
      continue
    }
    const box = fitsNode(slot, fitted)
      ? undefined
      : customGraphicBox(slot, fitted, width, height)
    const boxWidth = box?.width ?? width
    const boxHeight = box?.height ?? height
    const url =
      kind === 'image'
        ? imageUrl(slot.graphic, boxWidth, boxHeight)
        : customGraphicSvgUrl(
            { name: slot.graphic.name, properties },
            values,
            boxWidth,
            boxHeight,
            chart ? chartLabels(properties, columns, row) : undefined,
          )
    if (url === undefined) continue
    layers.push({ url, box, containment: pieClaimed ? 'over' : 'inside' })
  }
  pairs.push(...layerPairs(layers, width, height))
  return { pairs, hiddenCharts }
}
