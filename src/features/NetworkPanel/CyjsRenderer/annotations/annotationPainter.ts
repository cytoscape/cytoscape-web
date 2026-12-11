// Paints typed network annotations onto the two annotation canvases, the way
// Cytoscape Desktop draws them. Geometry and defaults follow the Desktop
// audit (`ding-impl` `cyannotator`); line references there.
//
// Pure paint: the caller owns the canvases and their transforms (see
// `annotationLayers.ts`). Every coordinate is in network units.

import { logUi } from '../../../../debug'
import {
  type Annotation,
  type AnnotationCanvas,
  AnnotationType,
  type AnnotationValue,
  imageUrlFromToken,
  paintOrder,
} from '../../../../models/AnnotationModel'
import { isDrawableUrl, requestImage } from './annotationImages'
import { COMMON_OS_FONT_STACK_MAP } from './CommonFonts'
import {
  JAVA_LOGICAL_FONT_FAMILY_LIST,
  JAVA_LOGICAL_FONT_STACK_MAP,
} from './JavaLogicalFonts'

type Ctx = CanvasRenderingContext2D

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface Point {
  readonly x: number
  readonly y: number
}

export interface PaintEnv {
  /**
   * The current box of the node an arrow's `targetNode` names. Desktop saves
   * the node's centre, not its id; `undefined` leaves the arrow undrawn, as
   * Desktop does when no node sits at that point. `arrowUuid` is the arrow
   * whose target this is, so a node bound to the arrow wins over the scan.
   */
  readonly nodeAt?: (x: number, y: number, arrowUuid: string) => Box | undefined
  /** Runs when an image still loading finishes or fails. */
  readonly onImageSettled?: () => void
  /**
   * The image to draw in place of a loaded one; `undefined` draws the
   * placeholder. A PNG or PDF export passes a taint check: a cross-origin
   * image without CORS makes `toDataURL()` throw and loses the whole file.
   */
  readonly exportImage?: (
    image: HTMLImageElement,
  ) => HTMLImageElement | undefined
}

export interface AnnotationContexts {
  /** `canvas=foreground`: above nodes and edges. */
  readonly top: Ctx
  /** `canvas=background`: below them. */
  readonly bottom: Ctx
}

/** Line advance as a multiple of font size: Java's `LineMetrics.getHeight()` for Arial. */
const LINE_HEIGHT = 1.15

const BLACK = -16777216

// --- Field access ---------------------------------------------------------

const num = (a: Annotation, key: string, fallback: number): number => {
  const value = a.fields[key]
  if (value === undefined || value === '') {
    return fallback
  }
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

const str = (a: Annotation, key: string): string | undefined => a.text[key]

/** Pre-3.8 `zoom`: sizes, widths and font size are divided by it. 0 reads as 1. */
const legacyZoom = (a: Annotation): number => num(a, 'zoom', 1) || 1

const parsePoint = (value: string | undefined): Point | undefined => {
  if (value === undefined) {
    return undefined
  }
  const [x, y] = value.split(',').map(Number)
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined
}

// --- Colors ---------------------------------------------------------------

type Rgba = readonly [number, number, number, number]

/**
 * A Desktop color: a signed ARGB int (alpha in the int, `Color.getRGB()`), or
 * `#RRGGBB` (alpha 255).
 */
const parseColor = (value: AnnotationValue | undefined): Rgba | undefined => {
  if (value === undefined) {
    return undefined
  }
  let n: number
  if (typeof value === 'number') {
    n = value
  } else if (/^#[0-9a-f]{6}$/i.test(value)) {
    n = parseInt(value.slice(1), 16) | 0xff000000
  } else if (/^[+-]?\d+$/.test(value)) {
    n = Number(value)
  } else {
    return undefined
  }
  n >>>= 0
  return [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff, (n >>> 24) / 255]
}

const rgba = (color: Rgba, opacity = 1): string =>
  `rgba(${color[0]},${color[1]},${color[2]},${color[3] * opacity})`

const colorOr = (value: AnnotationValue | undefined, fallback: number): Rgba =>
  parseColor(value) ?? (parseColor(fallback) as Rgba)

// --- Shape geometry -------------------------------------------------------

const epsilon = (v: number): number => (Math.abs(v) < 1.0e-10 ? 0 : v)

// Desktop `GraphicsUtilities.circleX/circleY`: even-sided polygons are turned
// so a flat side faces up; octagons a further half step.
const circlePoint = (sides: number, i: number, rot: boolean): Point => {
  let coeff = i / sides
  if (rot && sides % 2 === 0) {
    if (sides === 8) {
      coeff += 0.5 / sides
    }
    return {
      x: epsilon(Math.cos(2 * coeff * Math.PI)),
      y: epsilon(Math.sin(2 * coeff * Math.PI)),
    }
  }
  const angle = 2 * coeff * Math.PI - Math.PI / 2
  return { x: epsilon(Math.cos(angle)), y: epsilon(Math.sin(angle)) }
}

const intersection = (p1: Point, p2: Point, p3: Point, p4: Point): Point => {
  const d = (p4.y - p3.y) * (p2.x - p1.x) - (p4.x - p3.x) * (p2.y - p1.y)
  const ua = ((p4.x - p3.x) * (p1.y - p3.y) - (p4.y - p3.y) * (p1.x - p3.x)) / d
  return {
    x: epsilon(p1.x + ua * (p2.x - p1.x)),
    y: epsilon(p1.y + ua * (p2.y - p1.y)),
  }
}

const polygon = (ctx: Ctx, points: readonly Point[]): void => {
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y)
  }
  ctx.closePath()
}

const inBox = (b: Box, unit: Point): Point => ({
  x: b.x + b.width / 2 + (unit.x * b.width) / 2,
  y: b.y + b.height / 2 + (unit.y * b.height) / 2,
})

const regular = (b: Box, sides: number): Point[] =>
  Array.from({ length: sides }, (_, i) => inBox(b, circlePoint(sides, i, true)))

const star = (b: Box, sides: number): Point[] => {
  const n = sides * 2
  const points: Point[] = Array.from({ length: n }, () => ({ x: 0, y: 0 }))
  for (let i = 0; i < sides; i++) {
    points[i * 2] = inBox(b, circlePoint(sides, i, false))
    points[(i * 2 + 4) % n] = inBox(
      b,
      circlePoint(sides, (i + 2) % sides, false),
    )
  }
  for (let i = 0; i < n; i += 2) {
    const p3 = (i + 2) % n
    points[(i + 1) % n] = intersection(
      points[i],
      points[(i + 4) % n],
      points[p3],
      points[(p3 + n - 4) % n],
    )
  }
  return points
}

const quadExtent = (x1: number, x2: number, x3: number): [number, number] => {
  const range = x3 - x1
  const offset = x2 - x1
  const t = offset / range
  let p = x1
  if (t < 0 || t > 1) {
    p = (offset * offset) / (2 * offset - range) + x1
  }
  return [Math.min(x1, x3, p), Math.max(x1, x3, p)]
}

const bezierAt = (
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number,
): number =>
  p0 * (1 - t) ** 3 +
  3 * p1 * t * (1 - t) ** 2 +
  3 * p2 * t * t * (1 - t) +
  p3 * t ** 3

const cubicExtent = (
  p0: number,
  p1: number,
  p2: number,
  p3: number,
): [number, number] => {
  let lo = Math.min(p0, p3)
  let hi = Math.max(p0, p3)
  const a = 3 * p3 - 9 * p2 + 9 * p1 - 3 * p0
  const b = 6 * p0 - 12 * p1 + 6 * p2
  const c = 3 * p1 - 3 * p0
  const disc = b * b - 4 * a * c
  if (disc >= 0 && a !== 0) {
    const root = Math.sqrt(disc)
    for (const t of [(-b + root) / (2 * a), (-b - root) / (2 * a)]) {
      if (t > 0 && t < 1) {
        const v = bezierAt(p0, p1, p2, p3, t)
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      }
    }
  }
  return [lo, hi]
}

/**
 * Traces a `customShape` path (`NZ`/`EO`, `M`, `L`, `Q`, `C`, `Z`), scaled
 * into the box. Returns the fill rule, or `undefined` for an empty path.
 */
const customPath = (
  ctx: Ctx,
  b: Box,
  path: string,
): CanvasFillRule | undefined => {
  const tokens = path.trim().split(/\s+/)
  const arity: Record<string, number> = { M: 2, L: 2, Q: 4, C: 6 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const grow = (xs: [number, number], ys: [number, number]): void => {
    minX = Math.min(minX, xs[0])
    maxX = Math.max(maxX, xs[1])
    minY = Math.min(minY, ys[0])
    maxY = Math.max(maxY, ys[1])
  }
  let lastX = 0
  let lastY = 0
  for (let i = 0; i < tokens.length; i++) {
    const n = arity[tokens[i]]
    if (n === undefined) {
      continue
    }
    const v = tokens.slice(i + 1, i + 1 + n).map(Number)
    if (tokens[i] === 'Q') {
      grow(quadExtent(lastX, v[0], v[2]), quadExtent(lastY, v[1], v[3]))
    } else if (tokens[i] === 'C') {
      grow(
        cubicExtent(lastX, v[0], v[2], v[4]),
        cubicExtent(lastY, v[1], v[3], v[5]),
      )
    } else {
      grow([v[0], v[0]], [v[1], v[1]])
    }
    lastX = v[n - 2]
    lastY = v[n - 1]
    i += n
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return undefined
  }
  const scaleX = maxX > minX ? b.width / (maxX - minX) : 1
  const scaleY = maxY > minY ? b.height / (maxY - minY) : 1
  const px = (v: number): number => b.x + scaleX * (v - minX)
  const py = (v: number): number => b.y + scaleY * (v - minY)
  let rule: CanvasFillRule = 'nonzero'
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const n = arity[t] ?? 0
    const v = tokens.slice(i + 1, i + 1 + n).map(Number)
    if (t === 'NZ') rule = 'nonzero'
    else if (t === 'EO') rule = 'evenodd'
    else if (t === 'M') ctx.moveTo(px(v[0]), py(v[1]))
    else if (t === 'L') ctx.lineTo(px(v[0]), py(v[1]))
    else if (t === 'Q')
      ctx.quadraticCurveTo(px(v[0]), py(v[1]), px(v[2]), py(v[3]))
    else if (t === 'C')
      ctx.bezierCurveTo(
        px(v[0]),
        py(v[1]),
        px(v[2]),
        py(v[3]),
        px(v[4]),
        py(v[5]),
      )
    else if (t === 'Z') ctx.closePath()
    i += n
  }
  return rule
}

/** Desktop display names accepted for `shapeType`, upper-cased, spaces removed. */
const SHAPE_ALIASES: Record<string, string> = {
  '5-POINTEDSTAR': 'STAR5',
  '6-POINTEDSTAR': 'STAR6',
}

const shapeKind = (a: Annotation): string => {
  const raw = (str(a, 'shapeType') ?? 'RECTANGLE')
    .toUpperCase()
    .replace(/\s+/g, '')
  return SHAPE_ALIASES[raw] ?? raw
}

/** Bézier constant for a quarter ellipse. */
const KAPPA = 0.5522847498

/**
 * Traces a full ellipse. The SVG export's `canvas2svg` context has no
 * `ellipse()`, so it gets four cubic curves instead.
 */
const ellipse = (
  ctx: Ctx,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void => {
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI)
    return
  }
  const ox = rx * KAPPA
  const oy = ry * KAPPA
  ctx.moveTo(cx - rx, cy)
  ctx.bezierCurveTo(cx - rx, cy - oy, cx - ox, cy - ry, cx, cy - ry)
  ctx.bezierCurveTo(cx + ox, cy - ry, cx + rx, cy - oy, cx + rx, cy)
  ctx.bezierCurveTo(cx + rx, cy + oy, cx + ox, cy + ry, cx, cy + ry)
  ctx.bezierCurveTo(cx - ox, cy + ry, cx - rx, cy + oy, cx - rx, cy)
}

/**
 * Traces the shape's outline as a new path. Returns its fill rule, or
 * `undefined` when there is nothing to draw.
 */
const tracePath = (
  ctx: Ctx,
  kind: string,
  b: Box,
  customShape: string | undefined,
): CanvasFillRule | undefined => {
  const { x, y, width: w, height: h } = b
  ctx.beginPath()
  switch (kind) {
    case 'ROUNDEDRECTANGLE': {
      const r = w * 0.1
      ctx.moveTo(x + r, y)
      ctx.lineTo(x + w - r, y)
      ctx.quadraticCurveTo(x + w, y, x + w, y + r)
      ctx.lineTo(x + w, y + h - r)
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
      ctx.lineTo(x + r, y + h)
      ctx.quadraticCurveTo(x, y + h, x, y + h - r)
      ctx.lineTo(x, y + r)
      ctx.quadraticCurveTo(x, y, x + r, y)
      ctx.closePath()
      return 'nonzero'
    }
    case 'ELLIPSE':
      ellipse(ctx, x + w / 2, y + h / 2, w / 2, h / 2)
      ctx.closePath()
      return 'nonzero'
    case 'TRIANGLE':
      polygon(ctx, regular(b, 3))
      return 'nonzero'
    case 'PENTAGON':
      polygon(ctx, regular(b, 5))
      return 'nonzero'
    case 'HEXAGON':
      polygon(ctx, regular(b, 6))
      return 'nonzero'
    case 'OCTAGON':
      polygon(ctx, regular(b, 8))
      return 'nonzero'
    case 'STAR5':
      polygon(ctx, star(b, 5))
      return 'nonzero'
    case 'STAR6':
      polygon(ctx, star(b, 6))
      return 'nonzero'
    case 'PARALLELOGRAM':
      polygon(ctx, [
        { x, y },
        { x: x + (2 * w) / 3, y },
        { x: x + w, y: y + h },
        { x: x + w / 3, y: y + h },
      ])
      return 'nonzero'
    case 'V':
      polygon(ctx, [
        { x, y },
        { x: x + w / 2, y: y + h / 2 },
        { x: x + w, y },
        { x: x + w / 2, y: y + h },
      ])
      return 'nonzero'
    case 'DIAMOND':
      polygon(ctx, [
        { x: x + w / 2, y },
        { x: x + w, y: y + h / 2 },
        { x: x + w / 2, y: y + h },
        { x, y: y + h / 2 },
      ])
      return 'nonzero'
    case 'CUSTOM':
      return customShape === undefined
        ? undefined
        : customPath(ctx, b, customShape)
    default:
      // RECTANGLE, and Desktop's reading of an unknown name.
      ctx.rect(x, y, w, h)
      ctx.closePath()
      return 'nonzero'
  }
}

/** `fillType=LinearGradient` (pre-3.8), `lingrad(...)` or `radgrad(...)`. */
const gradientFill = (
  ctx: Ctx,
  a: Annotation,
  b: Box,
  opacity: number,
): CanvasGradient | undefined => {
  if (str(a, 'fillType') === 'LinearGradient') {
    const vertical = str(a, 'orientation') === 'vertical'
    const g = ctx.createLinearGradient(
      b.x,
      b.y,
      vertical ? b.x : b.x + b.width,
      vertical ? b.y + b.height : b.y,
    )
    for (let i = 1; str(a, `color${i}`) !== undefined; i++) {
      const color = parseColor(str(a, `color${i}`))
      const at = Number(str(a, `position${i}`))
      if (color !== undefined && Number.isFinite(at)) {
        g.addColorStop(Math.max(0, Math.min(1, at)), rgba(color, opacity))
      }
    }
    return g
  }
  const fill = str(a, 'fillColor') ?? ''
  const match = /^(lingrad|radgrad)\((.*)\)$/.exec(fill)
  if (match === null) {
    return undefined
  }
  const parts = match[2].split(';')
  const at = (part: string): Point => {
    const [px, py] = part.split(',').map(Number)
    return { x: b.x + px * b.width, y: b.y + py * b.height }
  }
  let g: CanvasGradient
  let stops: string[]
  if (match[1] === 'lingrad') {
    const [p1, p2] = [at(parts[0] ?? ''), at(parts[1] ?? '')]
    g = ctx.createLinearGradient(p1.x, p1.y, p2.x, p2.y)
    stops = parts.slice(2)
  } else {
    const [c, f] = [at(parts[0] ?? ''), at(parts[1] ?? '')]
    const r = Number(parts[2]) * Math.max(b.width, b.height)
    g = ctx.createRadialGradient(f.x, f.y, 0, c.x, c.y, Math.max(0, r))
    stops = parts.slice(3)
  }
  for (const stop of stops) {
    const [position, colorText] = stop.split(',')
    const color = parseColor(colorText)
    const p = Number(position)
    if (color !== undefined && Number.isFinite(p)) {
      g.addColorStop(Math.max(0, Math.min(1, p)), rgba(color, opacity))
    }
  }
  return g
}

/** Fills and strokes a Shape, the shape part of a BoundedText. */
const paintShape = (ctx: Ctx, a: Annotation, b: Box): void => {
  const rule = tracePath(ctx, shapeKind(a), b, str(a, 'customShape'))
  if (rule === undefined) {
    return
  }
  const fillOpacity = num(a, 'fillOpacity', 100) / 100
  if (fillOpacity > 0) {
    const gradient = gradientFill(ctx, a, b, fillOpacity)
    const color = parseColor(a.fields['fillColor'])
    if (gradient !== undefined || color !== undefined) {
      ctx.fillStyle = gradient ?? rgba(color as Rgba, fillOpacity)
      ctx.fill(rule)
    }
  }
  strokeBorder(ctx, a)
}

/** Strokes the current path with the annotation's border, if it has one. */
const strokeBorder = (ctx: Ctx, a: Annotation): void => {
  const width = num(a, 'edgeThickness', 1) / legacyZoom(a)
  const opacity = num(a, 'edgeOpacity', 100) / 100
  const color = colorOr(a.fields['edgeColor'], BLACK)
  if (width <= 0 || opacity <= 0 || color[3] === 0) {
    return
  }
  ctx.lineWidth = width
  ctx.strokeStyle = rgba(color, opacity)
  ctx.stroke()
}

// --- Text -----------------------------------------------------------------

const cssFamily = (family: string): string => {
  if (JAVA_LOGICAL_FONT_FAMILY_LIST.includes(family)) {
    return (JAVA_LOGICAL_FONT_STACK_MAP as Record<string, string>)[family]
  }
  const common = (COMMON_OS_FONT_STACK_MAP as Record<string, string>)[family]
  if (common !== undefined) {
    return common
  }
  const clean = family.replace(/["\\]/g, '')
  return clean === '' ? 'sans-serif' : `"${clean}", sans-serif`
}

interface TextStyle {
  readonly font: string
  readonly size: number
  readonly color: Rgba
}

const textStyle = (a: Annotation): TextStyle => {
  const size = num(a, 'fontSize', 12) / legacyZoom(a)
  const style = num(a, 'fontStyle', 0)
  const italic = style & 2 ? 'italic ' : ''
  const bold = style & 1 ? 'bold ' : ''
  const family = cssFamily(str(a, 'fontFamily') ?? 'Arial')
  return {
    font: `${italic}${bold}${size}px ${family}`,
    size,
    color: colorOr(a.fields['color'], BLACK),
  }
}

/**
 * Desktop joins lines with the two characters `\n`; a real newline splits
 * too, and `\\n` is a literal `\n`.
 */
export const textLines = (text: string): string[] =>
  text.split(/(?<!\\)\\n|\r?\n/).map((line) => line.replace(/\\\\n/g, '\\n'))

let scratch: Ctx | null | undefined

/** A detached 2D context for measuring text; `null` without a DOM canvas. */
const scratchContext = (): Ctx | null => {
  if (scratch === undefined) {
    scratch =
      typeof document === 'undefined'
        ? null
        : document.createElement('canvas').getContext('2d')
  }
  return scratch
}

/** Average advance of one character, as a fraction of the font size. */
const AVERAGE_ADVANCE = 0.6

/**
 * Width of the widest line in the context's font. The PDF export's recording
 * context has no `measureText()`; a detached canvas measures for it.
 */
const measureLines = (ctx: Ctx, lines: readonly string[]): number => {
  let measurer: Ctx | null = ctx
  if (typeof ctx.measureText !== 'function') {
    measurer = scratchContext()
    if (measurer !== null) {
      measurer.font = ctx.font
    }
  }
  if (measurer === null) {
    const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? '12')
    return Math.max(
      0,
      ...lines.map((line) => line.length * size * AVERAGE_ADVANCE),
    )
  }
  const m = measurer
  return Math.max(0, ...lines.map((line) => m.measureText(line).width))
}

/** Draws lines left-aligned from `(x, top)`. */
const drawLines = (
  ctx: Ctx,
  lines: readonly string[],
  style: TextStyle,
  x: number,
  top: number,
): void => {
  if (style.color[3] === 0) {
    return
  }
  ctx.fillStyle = rgba(style.color)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  lines.forEach((line, i) => {
    ctx.fillText(line, x, top + i * style.size * LINE_HEIGHT)
  })
}

// --- Boxes ----------------------------------------------------------------

const imageEntry = (a: Annotation, env: PaintEnv) => {
  // The stored token percent-encodes `=` and `|`; a server needs them back.
  const url = imageUrlFromToken(str(a, 'URL') ?? '')
  return isDrawableUrl(url)
    ? requestImage(url, env.onImageSettled)
    : ({ state: 'failed' } as const)
}

/** Unrotated bounds, as Desktop's hit test and arrow endpoints use them. */
const boxOf = (
  ctx: Ctx,
  a: Annotation,
  byUuid: ReadonlyMap<string, Annotation>,
  env: PaintEnv,
  seen: Set<string> = new Set(),
): Box => {
  const x = num(a, 'x', 0)
  const y = num(a, 'y', 0)
  const zoom = legacyZoom(a)
  switch (a.type) {
    case AnnotationType.Shape:
    case AnnotationType.BoundedText:
      return {
        x,
        y,
        width: num(a, 'width', 100) / zoom,
        height: num(a, 'height', 100) / zoom,
      }
    case AnnotationType.Image: {
      // Desktop: a missing side follows the image's aspect; height defaults to 100.
      const entry = imageEntry(a, env)
      const aspect =
        entry.state === 'loaded' && entry.image.naturalWidth > 0
          ? entry.image.naturalHeight / entry.image.naturalWidth
          : 1
      const hasW = a.fields['width'] !== undefined
      const hasH = a.fields['height'] !== undefined
      let width: number
      let height: number
      if (hasW && hasH) {
        width = num(a, 'width', 100)
        height = num(a, 'height', 100)
      } else if (hasW) {
        width = num(a, 'width', 100)
        height = width * aspect
      } else {
        height = num(a, 'height', 100)
        width = height / aspect
      }
      return { x, y, width: width / zoom, height: height / zoom }
    }
    case AnnotationType.Text: {
      const style = textStyle(a)
      const lines = textLines(str(a, 'text') ?? '')
      ctx.save()
      ctx.font = style.font
      const width = measureLines(ctx, lines)
      ctx.restore()
      return {
        x,
        y,
        width: width + 1,
        height: lines.length * style.size * LINE_HEIGHT + 1,
      }
    }
    case AnnotationType.Group: {
      // Union of the members' bounds.
      seen.add(a.uuid.toLowerCase())
      const members = (str(a, 'memberUUIDs') ?? '')
        .split(',')
        .map((id) => byUuid.get(id.trim().toLowerCase()))
        .filter(
          (m): m is Annotation =>
            m !== undefined && !seen.has(m.uuid.toLowerCase()),
        )
        .map((m) => boxOf(ctx, m, byUuid, env, seen))
      if (members.length === 0) {
        return { x, y, width: 0, height: 0 }
      }
      const left = Math.min(...members.map((m) => m.x))
      const top = Math.min(...members.map((m) => m.y))
      const right = Math.max(...members.map((m) => m.x + m.width))
      const bottom = Math.max(...members.map((m) => m.y + m.height))
      return { x: left, y: top, width: right - left, height: bottom - top }
    }
    default:
      return { x, y, width: 0, height: 0 }
  }
}

const centre = (b: Box): Point => ({
  x: b.x + b.width / 2,
  y: b.y + b.height / 2,
})

/** Midpoint of the side of `b` that faces `toward` (Desktop `findFace`). */
const faceMidpoint = (b: Box, toward: Point): Point => {
  const c = centre(b)
  const dx = toward.x - c.x
  const dy = toward.y - c.y
  if (dx === 0 && dy === 0) {
    return c
  }
  if (Math.abs(dx) * b.height >= Math.abs(dy) * b.width) {
    return { x: dx > 0 ? b.x + b.width : b.x, y: c.y }
  }
  return { x: c.x, y: dy > 0 ? b.y + b.height : b.y }
}

// --- Arrows ---------------------------------------------------------------

/** Desktop `ArrowType` ordinals; serialized as the int. */
const Head = {
  Circle: 0,
  Closed: 1,
  Concave: 2,
  Diamond: 3,
  Open: 4,
  None: 5,
  X: 6,
  Triangle: 7,
  TShape: 8,
} as const

const FILLED_HEADS = new Set<number>([
  Head.Circle,
  Head.Closed,
  Head.Concave,
  Head.Diamond,
  Head.Triangle,
])

/**
 * Draws one head with its tip at `tip`, pointing along `angle`. Size is
 * `size × 10` network units, DIAMOND `size × 5` (Desktop).
 */
const drawHead = (
  ctx: Ctx,
  head: number,
  size: number,
  tip: Point,
  angle: number,
  color: string,
  lineWidth: number,
): void => {
  if (!Number.isInteger(head) || head < 0 || head > 8 || head === Head.None) {
    return
  }
  const s = size * (head === Head.Diamond ? 5 : 10)
  ctx.save()
  ctx.translate(tip.x, tip.y)
  ctx.rotate(angle)
  ctx.beginPath()
  switch (head) {
    case Head.Circle:
      ctx.arc(-s / 2, 0, s / 2, 0, 2 * Math.PI)
      break
    case Head.Closed:
      polygon(ctx, [
        { x: 0, y: 0 },
        { x: -s, y: -s / 2 },
        { x: -s, y: s / 2 },
      ])
      break
    case Head.Concave:
      polygon(ctx, [
        { x: 0, y: 0 },
        { x: -s, y: -s / 2 },
        { x: -0.6 * s, y: 0 },
        { x: -s, y: s / 2 },
      ])
      break
    case Head.Diamond:
      polygon(ctx, [
        { x: 0, y: 0 },
        { x: -s, y: -s / 2 },
        { x: -2 * s, y: 0 },
        { x: -s, y: s / 2 },
      ])
      break
    case Head.Triangle:
      polygon(ctx, [
        { x: 0, y: 0 },
        { x: -s / 2, y: -s / 2 },
        { x: -s / 2, y: s / 2 },
      ])
      break
    case Head.Open:
      ctx.moveTo(-s, -s / 2)
      ctx.lineTo(0, 0)
      ctx.lineTo(-s, s / 2)
      break
    case Head.X:
      ctx.moveTo(-s / 2, -s / 2)
      ctx.lineTo(s / 2, s / 2)
      ctx.moveTo(-s / 2, s / 2)
      ctx.lineTo(s / 2, -s / 2)
      break
    case Head.TShape:
      ctx.moveTo(0, -s / 2)
      ctx.lineTo(0, s / 2)
      break
  }
  if (FILLED_HEADS.has(head)) {
    ctx.fillStyle = color
    ctx.fill()
  } else {
    ctx.lineWidth = lineWidth
    ctx.strokeStyle = color
    ctx.stroke()
  }
  ctx.restore()
}

/** The arrow's line, or `undefined` when an end resolves to nothing. */
const arrowEnds = (
  ctx: Ctx,
  a: Annotation,
  byUuid: ReadonlyMap<string, Annotation>,
  env: PaintEnv,
): { start: Point; end: Point } | undefined => {
  const source = byUuid.get((str(a, 'sourceAnnotation') ?? '').toLowerCase())
  if (source === undefined || source === a) {
    return undefined
  }
  const sourceBox = boxOf(ctx, source, byUuid, env)

  // Desktop's precedence: point, then annotation, then node.
  let targetBox: Box | undefined
  let targetPoint = parsePoint(str(a, 'targetPoint'))
  if (targetPoint === undefined) {
    const id = str(a, 'targetAnnotation')
    if (id !== undefined) {
      const target = byUuid.get(id.toLowerCase())
      if (target !== undefined && target !== a) {
        targetBox = boxOf(ctx, target, byUuid, env)
      }
    } else {
      const saved = parsePoint(str(a, 'targetNode'))
      if (saved !== undefined) {
        targetBox = env.nodeAt?.(saved.x, saved.y, a.uuid)
      }
    }
    if (targetBox === undefined) {
      return undefined
    }
  }
  const start = faceMidpoint(sourceBox, targetPoint ?? centre(targetBox as Box))
  return {
    start,
    end: targetPoint ?? faceMidpoint(targetBox as Box, start),
  }
}

/** The width an arrow's line is stroked at, in network units. */
export const arrowLineWidth = (a: Annotation): number =>
  Math.max(1, num(a, 'lineThickness', 1) / legacyZoom(a) / 2)

const paintArrow = (
  ctx: Ctx,
  a: Annotation,
  byUuid: ReadonlyMap<string, Annotation>,
  env: PaintEnv,
): void => {
  const ends = arrowEnds(ctx, a, byUuid, env)
  if (ends === undefined) {
    return
  }
  const { start, end: targetPoint } = ends
  const lineWidth = arrowLineWidth(a)
  const lineColor = colorOr(a.fields['lineColor'], BLACK)
  if (lineColor[3] === 0) {
    return
  }
  ctx.lineWidth = lineWidth
  ctx.strokeStyle = rgba(lineColor)
  ctx.beginPath()
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(targetPoint.x, targetPoint.y)
  ctx.stroke()

  const angle = Math.atan2(targetPoint.y - start.y, targetPoint.x - start.x)
  const headColor = (key: string): string =>
    rgba(parseColor(a.fields[key]) ?? lineColor)
  drawHead(
    ctx,
    num(a, 'sourceType', Head.None),
    num(a, 'sourceSize', 5),
    start,
    angle + Math.PI,
    headColor('sourceColor'),
    lineWidth,
  )
  drawHead(
    ctx,
    num(a, 'targetType', Head.None),
    num(a, 'targetSize', 5),
    targetPoint,
    angle,
    headColor('targetColor'),
    lineWidth,
  )
}

// --- Images ---------------------------------------------------------------

const fileName = (url: string): string => {
  const path = url.split(/[?#]/)[0]
  const last =
    path
      .split(/[/\\]/)
      .filter((part) => part !== '')
      .pop() ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** Placeholder for an image that cannot load: a dashed box with its file name. */
const paintPlaceholder = (ctx: Ctx, b: Box, url: string): void => {
  ctx.save()
  ctx.beginPath()
  ctx.rect(b.x, b.y, b.width, b.height)
  ctx.fillStyle = 'rgba(128,128,128,0.15)'
  ctx.fill()
  const size = Math.max(1, Math.min(12, b.height / 4))
  ctx.setLineDash([size / 2, size / 2])
  ctx.lineWidth = Math.max(1, size / 12)
  ctx.strokeStyle = 'rgba(96,96,96,0.8)'
  ctx.stroke()
  ctx.setLineDash([])
  ctx.font = `${size}px sans-serif`
  ctx.fillStyle = 'rgba(64,64,64,1)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const c = centre(b)
  const name = fileName(url)
  ctx.fillText('Image unavailable', c.x, name === '' ? c.y : c.y - size * 0.6)
  if (name !== '') {
    ctx.fillText(name, c.x, c.y + size * 0.6)
  }
  ctx.restore()
}

const paintImage = (ctx: Ctx, a: Annotation, b: Box, env: PaintEnv): void => {
  let entry = imageEntry(a, env)
  if (entry.state === 'loaded' && env.exportImage !== undefined) {
    const image = env.exportImage(entry.image)
    entry =
      image === undefined ? { state: 'failed' } : { state: 'loaded', image }
  }
  if (entry.state === 'loaded') {
    ctx.save()
    ctx.globalAlpha = Math.max(0, Math.min(1, num(a, 'opacity', 1)))
    const brightness = num(a, 'brightness', 0)
    const contrast = num(a, 'contrast', 0)
    if (brightness !== 0 || contrast !== 0) {
      // Approximates Desktop's brightness and contrast `RescaleOp`.
      const scale =
        contrast <= 0 ? 1 + contrast / 100 : 1 + (3 * contrast) / 100
      ctx.filter = `brightness(${1 + brightness / 100}) contrast(${scale})`
    }
    ctx.drawImage(entry.image, b.x, b.y, b.width, b.height)
    ctx.restore()
  } else if (entry.state === 'failed') {
    paintPlaceholder(ctx, b, imageUrlFromToken(str(a, 'URL') ?? ''))
  }
  // The border is drawn over the image, as Desktop does.
  ctx.beginPath()
  ctx.rect(b.x, b.y, b.width, b.height)
  strokeBorder(ctx, a)
}

// --- Entry point ----------------------------------------------------------

const paintOne = (
  ctx: Ctx,
  a: Annotation,
  byUuid: ReadonlyMap<string, Annotation>,
  env: PaintEnv,
): void => {
  if (a.type === AnnotationType.Arrow) {
    paintArrow(ctx, a, byUuid, env)
    return
  }
  const b = boxOf(ctx, a, byUuid, env)
  const rotation = num(a, 'rotation', 0)
  if (rotation !== 0) {
    // Clockwise about the centre of the unrotated box.
    const c = centre(b)
    ctx.translate(c.x, c.y)
    ctx.rotate((rotation * Math.PI) / 180)
    ctx.translate(-c.x, -c.y)
  }
  switch (a.type) {
    case AnnotationType.Shape:
      paintShape(ctx, a, b)
      break
    case AnnotationType.Image:
      paintImage(ctx, a, b, env)
      break
    case AnnotationType.Text: {
      const style = textStyle(a)
      ctx.font = style.font
      drawLines(ctx, textLines(str(a, 'text') ?? ''), style, b.x, b.y)
      break
    }
    case AnnotationType.BoundedText: {
      paintShape(ctx, a, b)
      const style = textStyle(a)
      ctx.font = style.font
      const lines = textLines(str(a, 'text') ?? '')
      // A centred block of left-aligned lines (Desktop).
      const width = measureLines(ctx, lines)
      const height = lines.length * style.size * LINE_HEIGHT
      drawLines(
        ctx,
        lines,
        style,
        b.x + (b.width - width) / 2,
        b.y + (b.height - height) / 2,
      )
      break
    }
  }
}

const indexByUuid = (
  annotations: readonly Annotation[],
): Map<string, Annotation> => {
  const byUuid = new Map<string, Annotation>()
  for (const a of annotations) {
    const key = a.uuid.toLowerCase()
    if (!byUuid.has(key)) {
      byUuid.set(key, a)
    }
  }
  return byUuid
}

/**
 * The unrotated bounds of every annotation, keyed by lower-cased uuid, as the
 * painter lays them out: the hit test and selection handles use them. An
 * arrow's box spans its line; one whose end resolves to nothing has no box.
 */
export const annotationBoxes = (
  ctx: Ctx,
  annotations: readonly Annotation[],
  env: PaintEnv = {},
): Map<string, Box> => {
  const byUuid = indexByUuid(annotations)
  const boxes = new Map<string, Box>()
  for (const [key, a] of byUuid) {
    try {
      if (a.type === AnnotationType.Arrow) {
        const ends = arrowEnds(ctx, a, byUuid, env)
        if (ends !== undefined) {
          const x = Math.min(ends.start.x, ends.end.x)
          const y = Math.min(ends.start.y, ends.end.y)
          boxes.set(key, {
            x,
            y,
            width: Math.abs(ends.end.x - ends.start.x),
            height: Math.abs(ends.end.y - ends.start.y),
          })
        }
      } else if (a.type !== AnnotationType.Unknown) {
        boxes.set(key, boxOf(ctx, a, byUuid, env))
      }
    } catch (error) {
      logUi.warn(`[annotations] could not measure ${a.uuid}:`, error)
    }
  }
  return boxes
}

/** A group draws nothing of its own; Desktop skips unknown types. */
const isDrawn = (a: Annotation): boolean =>
  a.type !== AnnotationType.Group && a.type !== AnnotationType.Unknown

const paintLayer = (
  ctx: Ctx,
  annotations: readonly Annotation[],
  canvas: AnnotationCanvas,
  byUuid: ReadonlyMap<string, Annotation>,
  env: PaintEnv,
): void => {
  // paintOrder is the order hitTest and the ANNOTATIONS panel use.
  const ordered = paintOrder(annotations, canvas)
    .map((i) => annotations[i])
    .filter(isDrawn)
  for (const a of ordered) {
    ctx.save()
    try {
      paintOne(ctx, a, byUuid, env)
    } catch (error) {
      logUi.warn(`[annotations] could not paint ${a.uuid}:`, error)
    } finally {
      ctx.restore()
    }
  }
}

/**
 * Paints `annotations` onto the two layer contexts. Each canvas paints in
 * descending `z`, so `z=0` is front-most (Desktop); a missing or non-integer
 * `z` paints back-most, as `paintOrder` sorts it. A group draws nothing of
 * its own: its members are annotations in the same list. Unknown types are
 * skipped, as Desktop skips them.
 */
export const paintAnnotations = (
  contexts: AnnotationContexts,
  annotations: readonly Annotation[],
  env: PaintEnv = {},
): void => {
  const byUuid = indexByUuid(annotations)
  paintLayer(contexts.bottom, annotations, 'background', byUuid, env)
  paintLayer(contexts.top, annotations, 'foreground', byUuid, env)
}

/**
 * Paints the annotations of one canvas onto `ctx`, whose transform already
 * maps network units. Image exports call it around the network drawing.
 */
export const paintAnnotationLayer = (
  ctx: Ctx,
  annotations: readonly Annotation[],
  canvas: AnnotationCanvas,
  env: PaintEnv = {},
): void => {
  paintLayer(ctx, annotations, canvas, indexByUuid(annotations), env)
}

/**
 * The network-unit box around every drawn annotation, rotation, borders and
 * arrow heads included; `undefined` when nothing is drawn. `ctx` measures
 * text. A full image export widens its frame to this box.
 */
export const annotationBounds = (
  ctx: Ctx,
  annotations: readonly Annotation[],
  env: PaintEnv = {},
): Box | undefined => {
  const byUuid = indexByUuid(annotations)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (p: Point, pad: number): void => {
    minX = Math.min(minX, p.x - pad)
    minY = Math.min(minY, p.y - pad)
    maxX = Math.max(maxX, p.x + pad)
    maxY = Math.max(maxY, p.y + pad)
  }
  for (const a of annotations.filter(isDrawn)) {
    try {
      if (a.type === AnnotationType.Arrow) {
        const ends = arrowEnds(ctx, a, byUuid, env)
        if (ends === undefined) {
          continue
        }
        const head = (type: string, size: string): number =>
          num(a, type, Head.None) === Head.None ? 0 : num(a, size, 5) * 10
        const pad = Math.max(
          arrowLineWidth(a) / 2,
          head('sourceType', 'sourceSize'),
          head('targetType', 'targetSize'),
        )
        add(ends.start, pad)
        add(ends.end, pad)
        continue
      }
      const b = boxOf(ctx, a, byUuid, env)
      const pad =
        a.type === AnnotationType.Text
          ? 0
          : Math.max(0, num(a, 'edgeThickness', 1) / legacyZoom(a) / 2)
      const c = centre(b)
      const angle = (num(a, 'rotation', 0) * Math.PI) / 180
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      for (const [dx, dy] of [
        [-b.width / 2, -b.height / 2],
        [b.width / 2, -b.height / 2],
        [b.width / 2, b.height / 2],
        [-b.width / 2, b.height / 2],
      ]) {
        add({ x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos }, pad)
      }
    } catch (error) {
      logUi.warn(`[annotations] could not measure ${a.uuid}:`, error)
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return undefined
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}
