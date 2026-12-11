import type { AnnotationValue } from '../Annotation'
import { hexToColor } from './create'

/**
 * Shape gradient fills. Desktop 3.8+ writes a gradient as the `fillColor`
 * text `lingrad(x1,y1;x2,y2;pos,argb;...)` or
 * `radgrad(cx,cy;fx,fy;r;pos,argb;...)`, points as fractions of the box.
 * Pre-3.8 files carry `fillType=LinearGradient`, `orientation`, and
 * `color<i>` / `position<i>` instead. `annotationPainter.ts` draws both.
 */

/** One colour stop: position 0-1, colour a signed ARGB int. */
export interface GradientStop {
  readonly position: number
  readonly color: number
}

export type GradientPoint = readonly [number, number]

export type Gradient =
  | {
      readonly kind: 'linear'
      readonly start: GradientPoint
      readonly end: GradientPoint
      readonly stops: readonly GradientStop[]
    }
  | {
      readonly kind: 'radial'
      readonly center: GradientPoint
      readonly focus: GradientPoint
      readonly radius: number
      readonly stops: readonly GradientStop[]
    }

const NUMBER = /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/

const numberOf = (text: string | undefined): number | undefined =>
  text !== undefined && NUMBER.test(text) ? Number(text) : undefined

/** A stop colour: a signed ARGB int or `#rrggbb`, as the painter reads it. */
const colorOf = (text: string | undefined): number | undefined => {
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return hexToColor(trimmed)
  return /^[+-]?\d+$/.test(trimmed) ? Number(trimmed) | 0 : undefined
}

const pointOf = (text: string | undefined): GradientPoint | undefined => {
  const parts = (text ?? '').split(',')
  if (parts.length !== 2) return undefined
  const [x, y] = parts.map(numberOf)
  return x === undefined || y === undefined ? undefined : [x, y]
}

const stopOf = (text: string): GradientStop | undefined => {
  const [position, color, ...rest] = text.split(',')
  const p = numberOf(position)
  const c = colorOf(color)
  return rest.length > 0 || p === undefined || c === undefined
    ? undefined
    : { position: p, color: c }
}

/**
 * A `lingrad(...)` / `radgrad(...)` fill, or `undefined` when `value` is not
 * one or any part of it does not parse.
 */
export const parseGradient = (
  value: AnnotationValue | undefined,
): Gradient | undefined => {
  if (typeof value !== 'string') return undefined
  const match = /^(lingrad|radgrad)\((.*)\)$/.exec(value.trim())
  if (match === null) return undefined
  const parts = match[2].split(';')
  const linear = match[1] === 'lingrad'
  const head = linear ? 2 : 3
  const a = pointOf(parts[0])
  const b = pointOf(parts[1])
  const radius = linear ? 0 : numberOf(parts[2])
  const stops = parts.slice(head).map(stopOf)
  if (
    a === undefined ||
    b === undefined ||
    radius === undefined ||
    stops.length === 0 ||
    stops.some((s) => s === undefined)
  ) {
    return undefined
  }
  const valid = stops as GradientStop[]
  return linear
    ? { kind: 'linear', start: a, end: b, stops: valid }
    : { kind: 'radial', center: a, focus: b, radius, stops: valid }
}

/** Written numbers carry 4 decimals: one unit is 0.0001. */
const UNITS = 10000

const text = (n: number): string => String(Math.round(n * UNITS) / UNITS)

/**
 * Stops sorted, clamped to 0-1 and strictly increasing as written: Java's
 * `MultipleGradientPaint` rejects any other list. Positions are compared
 * after the 4-decimal rounding `text` applies. A tied stop moves 0.001 past
 * the one before it; stops pushed past 1 spread back downward from 1.
 */
const orderStops = (stops: readonly GradientStop[]): GradientStop[] => {
  const sorted = stops
    .map((s) => ({
      ...s,
      units: Math.round(Math.max(0, Math.min(1, s.position)) * UNITS),
    }))
    .sort((x, y) => x.units - y.units)
  const gap = sorted.length - 1 <= UNITS / 10 ? 10 : 1
  for (let i = 1; i < sorted.length; i++) {
    sorted[i].units = Math.max(sorted[i].units, sorted[i - 1].units + gap)
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const cap = i === sorted.length - 1 ? UNITS : sorted[i + 1].units - gap
    sorted[i].units = Math.min(sorted[i].units, cap)
  }
  return sorted.map(({ units, ...s }) => ({ ...s, position: units / UNITS }))
}

/** The `fillColor` text Desktop writes for `gradient`; it holds no | or =. */
export const formatGradient = (gradient: Gradient): string => {
  const point = (p: GradientPoint): string => `${text(p[0])},${text(p[1])}`
  const stops = orderStops(gradient.stops)
    .map((s) => `${text(s.position)},${s.color | 0}`)
    .join(';')
  return gradient.kind === 'linear'
    ? `lingrad(${point(gradient.start)};${point(gradient.end)};${stops})`
    : `radgrad(${point(gradient.center)};${point(gradient.focus)};${text(
        gradient.radius,
      )};${stops})`
}

const LEGACY_KEY = /^(color|position)\d+$/

const isLegacy = (fields: Readonly<Record<string, unknown>>): boolean =>
  fields['fillType'] === 'LinearGradient'

/**
 * A pre-3.8 `fillType=LinearGradient` fill as a linear gradient, read as
 * the painter reads it (`annotationPainter.ts` `gradientFill`), or
 * `undefined` when the annotation has none.
 */
export const legacyGradient = (
  fields: Readonly<Record<string, AnnotationValue | undefined>>,
): Gradient | undefined => {
  if (!isLegacy(fields)) return undefined
  const stops: GradientStop[] = []
  for (let i = 1; fields[`color${i}`] !== undefined; i++) {
    const color = colorOf(String(fields[`color${i}`]))
    const at = numberOf(String(fields[`position${i}`] ?? ''))
    if (color !== undefined && at !== undefined) {
      stops.push({ position: at, color })
    }
  }
  const vertical = fields['orientation'] === 'vertical'
  return {
    kind: 'linear',
    start: [0, 0],
    end: vertical ? [0, 1] : [1, 0],
    stops,
  }
}

/**
 * The patch that rewrites a pre-3.8 gradient as `lingrad(...)`: it sets
 * `fillColor` and removes `fillType`, `orientation`, `color<i>` and
 * `position<i>`, so the painter's `fillType` branch cannot shadow a later
 * fill edit. `undefined` when the annotation has no such gradient.
 */
export const legacyGradientPatch = (
  fields: Readonly<Record<string, AnnotationValue | undefined>>,
): Record<string, string | undefined> | undefined => {
  const gradient = legacyGradient(fields)
  if (gradient === undefined) return undefined
  const patch: Record<string, string | undefined> = {}
  for (const key of Object.keys(fields)) {
    if (LEGACY_KEY.test(key)) patch[key] = undefined
  }
  patch['fillType'] = undefined
  patch['orientation'] = undefined
  patch['fillColor'] =
    gradient.stops.length === 0 ? undefined : formatGradient(gradient)
  return patch
}
