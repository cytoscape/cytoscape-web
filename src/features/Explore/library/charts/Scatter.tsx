import { useTheme } from '@mui/material'
import { AxisBottom, AxisLeft } from '@visx/axis'
import { extent } from 'd3-array'
import { interpolateRgb } from 'd3-interpolate'
import { scaleLinear } from 'd3-scale'
import { useMemo, useState } from 'react'

import type { IdType } from '../../../../models/IdType'
import {
  cellValue,
  elementLabel,
  findColumn,
  isNumericType,
  readNumericColumn,
  transformValue,
} from '../../model/columnData'
import type { AxisTransform, TableKind } from '../../model/exploreTypes'
import { DISCRETE_PALETTE } from '../../model/stylePalette'
import {
  CHART_HEIGHT,
  ChartFrame,
  ChartTooltip,
  fmt,
  type Margin,
  MAX_POINTS,
  type TooltipState,
  useBrush,
  useExploreTable,
  useMeasuredWidth,
  useSelect,
  useSelectedIds,
} from '../chartKit'

const MARGIN: Margin = { top: 8, right: 12, bottom: 36, left: 48 }

export interface ScatterProps {
  table: TableKind
  x: string
  y: string
  title?: string
  xTransform?: AxisTransform
  yTransform?: AxisTransform
  colorBy?: string
  xThreshold?: number | null
  yThreshold?: number | null
  symmetricX?: boolean
}

interface Point {
  id: IdType
  x: number
  y: number
}

const axisLabel = (column: string, t: AxisTransform): string =>
  t === 'none'
    ? column
    : t === 'neglog10'
      ? `-log10(${column})`
      : `${t}(${column})`

const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

export const ScatterChart = ({
  table: kind,
  x: xCol,
  y: yCol,
  title,
  xTransform = 'none',
  yTransform = 'none',
  colorBy,
  xThreshold: rawXThreshold,
  yThreshold: rawYThreshold,
  symmetricX = false,
}: ScatterProps): JSX.Element => {
  // Thresholds come in the column's own units and follow the axis transform
  const xThreshold = isNum(rawXThreshold)
    ? transformValue(
        symmetricX ? Math.abs(rawXThreshold) : rawXThreshold,
        xTransform,
      )
    : undefined
  const yThreshold = isNum(rawYThreshold)
    ? transformValue(rawYThreshold, yTransform)
    : undefined
  const theme = useTheme()
  const { networkId, table } = useExploreTable(kind)
  const selected = useSelectedIds(networkId, kind)
  const select = useSelect(networkId, kind)
  const [ref, width] = useMeasuredWidth()
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

  const problem = (name: string): string | undefined => {
    const c = findColumn(table, name)
    if (c === undefined) return `No ${kind} column "${name}"`
    if (!isNumericType(c.type)) return `"${name}" is not numeric`
    return undefined
  }
  const colorCol =
    colorBy !== undefined && colorBy !== ''
      ? findColumn(table, colorBy)
      : undefined
  const error =
    table === undefined
      ? 'The network is not loaded'
      : (problem(xCol) ??
        problem(yCol) ??
        (colorBy !== undefined && colorBy !== '' && colorCol === undefined
          ? `No ${kind} column "${colorBy}"`
          : undefined))

  const { points, skipped } = useMemo(() => {
    if (table === undefined || error !== undefined)
      return { points: [] as Point[], skipped: 0 }
    const xs = readNumericColumn(table, xCol, xTransform)
    const ys = readNumericColumn(table, yCol, yTransform)
    const yById = new Map<IdType, number>()
    ys.ids.forEach((id, i) => yById.set(id, ys.values[i]))
    const pts: Point[] = []
    xs.ids.forEach((id, i) => {
      const yv = yById.get(id)
      if (yv !== undefined) pts.push({ id, x: xs.values[i], y: yv })
    })
    return { points: pts, skipped: table.rows.size - pts.length }
  }, [table, xCol, yCol, xTransform, yTransform, error])

  // Color: a category palette, a numeric ramp, or the threshold region.
  const colorOf = useMemo((): ((p: Point) => string) => {
    const base = theme.palette.primary.main
    if (table === undefined || colorCol === undefined) {
      if (isNum(xThreshold) || isNum(yThreshold)) {
        return (p) => {
          const passX =
            !isNum(xThreshold) ||
            (symmetricX
              ? Math.abs(p.x) >= Math.abs(xThreshold)
              : p.x >= xThreshold)
          const passY = !isNum(yThreshold) || p.y >= yThreshold
          return passX && passY
            ? theme.palette.error.main
            : theme.palette.grey[500]
        }
      }
      return () => base
    }
    if (isNumericType(colorCol.type)) {
      const values = points
        .map((p) => cellValue(table.rows.get(p.id), colorCol.name))
        .filter(isNum)
      const [lo, hi] =
        values.length > 0 ? (extent(values) as [number, number]) : [0, 1]
      const ramp = interpolateRgb('#c6dbef', '#08306b')
      return (p) => {
        const v = cellValue(table.rows.get(p.id), colorCol.name)
        return isNum(v)
          ? ramp(hi === lo ? 1 : (v - lo) / (hi - lo))
          : theme.palette.grey[400]
      }
    }
    const index = new Map<string, number>()
    return (p) => {
      const v = cellValue(table.rows.get(p.id), colorCol.name)
      if (v === undefined || v === null || Array.isArray(v))
        return theme.palette.grey[400]
      const key = String(v)
      if (!index.has(key)) index.set(key, index.size)
      return DISCRETE_PALETTE[
        (index.get(key) as number) % DISCRETE_PALETTE.length
      ]
    }
  }, [table, colorCol, points, theme, xThreshold, yThreshold, symmetricX])

  const shown =
    points.length > MAX_POINTS ? points.slice(0, MAX_POINTS) : points
  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right)
  const innerH = CHART_HEIGHT - MARGIN.top - MARGIN.bottom
  const xExt =
    points.length > 0
      ? (extent(points, (p) => p.x) as [number, number])
      : [0, 1]
  const yExt =
    points.length > 0
      ? (extent(points, (p) => p.y) as [number, number])
      : [0, 1]
  const x = scaleLinear().domain(xExt).nice().range([0, innerW])
  const y = scaleLinear().domain(yExt).nice().range([innerH, 0])

  const brush = useBrush(MARGIN, (box) => {
    const [x0, x1] = [x.invert(box.x0), x.invert(box.x1)]
    const [y0, y1] = [y.invert(box.y1), y.invert(box.y0)]
    select(
      points
        .filter((p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1)
        .map((p) => p.id),
    )
  })

  const axisColor = theme.palette.text.secondary
  const thresholdLines: JSX.Element[] = []
  const lineProps = {
    stroke: theme.palette.error.main,
    strokeDasharray: '4 3',
    strokeWidth: 1.5,
    pointerEvents: 'none' as const,
  }
  if (isNum(xThreshold)) {
    const xs = symmetricX
      ? [Math.abs(xThreshold), -Math.abs(xThreshold)]
      : [xThreshold]
    xs.forEach((t, i) => {
      if (t >= x.domain()[0] && t <= x.domain()[1]) {
        thresholdLines.push(
          <line
            key={`x${i}`}
            data-testid="explore-threshold-line"
            x1={x(t)}
            x2={x(t)}
            y1={0}
            y2={innerH}
            {...lineProps}
          />,
        )
      }
    })
  }
  if (
    isNum(yThreshold) &&
    yThreshold >= y.domain()[0] &&
    yThreshold <= y.domain()[1]
  ) {
    thresholdLines.push(
      <line
        key="y"
        data-testid="explore-threshold-line"
        x1={0}
        x2={innerW}
        y1={y(yThreshold)}
        y2={y(yThreshold)}
        {...lineProps}
      />,
    )
  }

  const footnote =
    `${points.length} ${kind}s` +
    (skipped > 0 ? `, ${skipped} without both values` : '') +
    (points.length > MAX_POINTS ? `, first ${MAX_POINTS} drawn` : '') +
    ' · click a point or drag a box to select'

  return (
    <ChartFrame
      title={title}
      testId="explore-scatter"
      footnote={footnote}
      error={
        error ??
        (points.length === 0 ? 'No element has both values' : undefined)
      }
      containerRef={ref}
    >
      {width > 0 && table !== undefined && (
        <svg
          width={width}
          height={CHART_HEIGHT}
          style={{ touchAction: 'none', userSelect: 'none' }}
          {...brush.handlers}
          onMouseLeave={() => setTooltip(null)}
        >
          <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
            <rect width={innerW} height={innerH} fill="transparent" />
            {thresholdLines}
            {shown.map((p) => {
              const isSel = selected.has(p.id)
              return (
                <circle
                  key={p.id}
                  data-testid="explore-scatter-point"
                  cx={x(p.x)}
                  cy={y(p.y)}
                  r={isSel ? 4.5 : 3}
                  fill={isSel ? theme.palette.secondary.main : colorOf(p)}
                  stroke={isSel ? theme.palette.background.paper : 'none'}
                  opacity={isSel ? 1 : 0.75}
                  style={{ cursor: 'pointer' }}
                  onClick={() => select([p.id])}
                  onMouseMove={(e) => {
                    const r = (
                      e.currentTarget.ownerSVGElement as SVGSVGElement
                    ).getBoundingClientRect()
                    setTooltip({
                      x: e.clientX - r.left,
                      y: e.clientY - r.top,
                      content: (
                        <>
                          <b>{elementLabel(table, p.id)}</b>
                          <br />
                          {axisLabel(xCol, xTransform)}: {fmt(p.x)}
                          <br />
                          {axisLabel(yCol, yTransform)}: {fmt(p.y)}
                          {colorCol !== undefined && (
                            <>
                              <br />
                              {colorCol.name}:{' '}
                              {String(
                                cellValue(
                                  table.rows.get(p.id),
                                  colorCol.name,
                                ) ?? '–',
                              )}
                            </>
                          )}
                        </>
                      ),
                    })
                  }}
                />
              )
            })}
            {brush.box !== null && (
              <rect
                x={brush.box.x0}
                y={brush.box.y0}
                width={brush.box.x1 - brush.box.x0}
                height={brush.box.y1 - brush.box.y0}
                fill={theme.palette.secondary.main}
                opacity={0.15}
                stroke={theme.palette.secondary.main}
                pointerEvents="none"
              />
            )}
            <AxisLeft
              scale={y}
              numTicks={5}
              tickFormat={(v) => fmt(Number(v))}
              label={axisLabel(yCol, yTransform)}
              labelOffset={30}
              labelProps={{
                fill: axisColor,
                fontSize: 11,
                textAnchor: 'middle',
              }}
              stroke={axisColor}
              tickStroke={axisColor}
              tickLabelProps={() => ({
                fill: axisColor,
                fontSize: 10,
                textAnchor: 'end',
                dx: -4,
                dy: 3,
              })}
            />
            <AxisBottom
              scale={x}
              top={innerH}
              numTicks={Math.max(2, Math.floor(innerW / 60))}
              tickFormat={(v) => fmt(Number(v))}
              label={axisLabel(xCol, xTransform)}
              labelProps={{
                fill: axisColor,
                fontSize: 11,
                textAnchor: 'middle',
              }}
              stroke={axisColor}
              tickStroke={axisColor}
              tickLabelProps={() => ({
                fill: axisColor,
                fontSize: 10,
                textAnchor: 'middle',
              })}
            />
          </g>
        </svg>
      )}
      <ChartTooltip tooltip={tooltip} width={width} />
    </ChartFrame>
  )
}
