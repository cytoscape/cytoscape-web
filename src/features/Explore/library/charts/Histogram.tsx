import { useTheme } from '@mui/material'
import { AxisBottom, AxisLeft } from '@visx/axis'
import { bin, extent } from 'd3-array'
import { scaleLinear } from 'd3-scale'
import { useMemo, useState } from 'react'

import type { IdType } from '../../../../models/IdType'
import {
  findColumn,
  isNumericType,
  readNumericColumn,
} from '../../model/columnData'
import type { AxisTransform, TableKind } from '../../model/exploreTypes'
import {
  CHART_HEIGHT,
  ChartFrame,
  ChartTooltip,
  fmt,
  type Margin,
  type TooltipState,
  useBrush,
  useExploreTable,
  useMeasuredWidth,
  useSelect,
  useSelectedIds,
} from '../chartKit'

const MARGIN: Margin = { top: 8, right: 12, bottom: 36, left: 44 }

export interface HistogramProps {
  table: TableKind
  column: string
  bins?: number
  title?: string
  transform?: AxisTransform
  threshold?: number | null
}

interface Bin {
  x0: number
  x1: number
  ids: IdType[]
}

const transformLabel = (column: string, t: AxisTransform): string =>
  t === 'none'
    ? column
    : t === 'neglog10'
      ? `-log10(${column})`
      : `${t}(${column})`

export const HistogramChart = ({
  table: kind,
  column,
  bins: binCount = 20,
  title,
  transform = 'none',
  threshold,
}: HistogramProps): JSX.Element => {
  const theme = useTheme()
  const { networkId, table } = useExploreTable(kind)
  const selected = useSelectedIds(networkId, kind)
  const select = useSelect(networkId, kind)
  const [ref, width] = useMeasuredWidth()
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

  const col = findColumn(table, column)
  const error =
    table === undefined
      ? 'The network is not loaded'
      : col === undefined
        ? `No ${kind} column "${column}"`
        : !isNumericType(col.type)
          ? `"${column}" is not numeric`
          : undefined

  const data = useMemo(
    () =>
      table !== undefined && error === undefined
        ? readNumericColumn(table, column, transform)
        : undefined,
    [table, column, transform, error],
  )

  const binsData: Bin[] = useMemo(() => {
    if (data === undefined || data.values.length === 0) return []
    const [lo, hi] = extent(data.values) as [number, number]
    const indexes = data.values.map((_, i) => i)
    const generator = bin<number, number>()
      .value((i) => data.values[i])
      .domain(lo === hi ? [lo - 0.5, hi + 0.5] : [lo, hi])
      .thresholds(Math.max(1, Math.min(100, Math.round(binCount))))
    return generator(indexes).map((b) => ({
      x0: b.x0 ?? lo,
      x1: b.x1 ?? hi,
      ids: b.map((i) => data.ids[i]),
    }))
  }, [data, binCount])

  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right)
  const innerH = CHART_HEIGHT - MARGIN.top - MARGIN.bottom
  const x = scaleLinear()
    .domain(
      binsData.length > 0
        ? [binsData[0].x0, binsData[binsData.length - 1].x1]
        : [0, 1],
    )
    .range([0, innerW])
  const maxCount = Math.max(1, ...binsData.map((b) => b.ids.length))
  const y = scaleLinear().domain([0, maxCount]).nice().range([innerH, 0])

  const brush = useBrush(MARGIN, (box) => {
    if (data === undefined) return
    const lo = x.invert(box.x0)
    const hi = x.invert(box.x1)
    select(
      data.ids.filter((_, i) => data.values[i] >= lo && data.values[i] <= hi),
    )
  })

  const axisColor = theme.palette.text.secondary
  const footnote =
    data === undefined
      ? undefined
      : `${data.values.length} ${kind}s${data.skipped > 0 ? `, ${data.skipped} without a usable value` : ''} · click a bar or drag to select`

  return (
    <ChartFrame
      title={title}
      testId="explore-histogram"
      footnote={footnote}
      error={
        error ??
        (data?.values.length === 0
          ? `"${column}" has no numeric values`
          : undefined)
      }
      containerRef={ref}
    >
      {width > 0 && (
        <svg
          width={width}
          height={CHART_HEIGHT}
          style={{ touchAction: 'none', userSelect: 'none' }}
          {...brush.handlers}
          onMouseLeave={() => setTooltip(null)}
        >
          <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
            <rect width={innerW} height={innerH} fill="transparent" />
            {binsData.map((b, i) => {
              const bx = x(b.x0)
              const bw = Math.max(1, x(b.x1) - x(b.x0) - 1)
              const nSel = b.ids.reduce(
                (n, id) => (selected.has(id) ? n + 1 : n),
                0,
              )
              return (
                <g
                  key={i}
                  data-testid="explore-histogram-bar"
                  style={{ cursor: 'pointer' }}
                  onClick={() => select(b.ids)}
                  onMouseMove={(e) => {
                    const r = (
                      e.currentTarget.ownerSVGElement as SVGSVGElement
                    ).getBoundingClientRect()
                    setTooltip({
                      x: e.clientX - r.left,
                      y: e.clientY - r.top,
                      content: `${fmt(b.x0)} – ${fmt(b.x1)}: ${b.ids.length}${nSel > 0 ? ` (${nSel} selected)` : ''}`,
                    })
                  }}
                >
                  <rect
                    x={bx}
                    y={y(b.ids.length)}
                    width={bw}
                    height={innerH - y(b.ids.length)}
                    fill={theme.palette.primary.main}
                    opacity={0.45}
                  />
                  {nSel > 0 && (
                    <rect
                      x={bx}
                      y={y(nSel)}
                      width={bw}
                      height={innerH - y(nSel)}
                      fill={theme.palette.secondary.main}
                    />
                  )}
                </g>
              )
            })}
            {typeof threshold === 'number' &&
              Number.isFinite(threshold) &&
              threshold >= x.domain()[0] &&
              threshold <= x.domain()[1] && (
                <line
                  data-testid="explore-threshold-line"
                  x1={x(threshold)}
                  x2={x(threshold)}
                  y1={0}
                  y2={innerH}
                  stroke={theme.palette.error.main}
                  strokeDasharray="4 3"
                  strokeWidth={2}
                  pointerEvents="none"
                />
              )}
            {brush.box !== null && (
              <rect
                x={brush.box.x0}
                y={0}
                width={brush.box.x1 - brush.box.x0}
                height={innerH}
                fill={theme.palette.secondary.main}
                opacity={0.15}
                pointerEvents="none"
              />
            )}
            <AxisLeft
              scale={y}
              // Counts: whole-number ticks only
              tickValues={y
                .ticks(Math.min(4, maxCount))
                .filter(Number.isInteger)}
              tickFormat={(v) => String(v)}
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
              label={transformLabel(column, transform)}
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
