import { useTheme } from '@mui/material'
import { AxisBottom, AxisLeft } from '@visx/axis'
import { extent, quantileSorted } from 'd3-array'
import { scaleBand, scaleLinear } from 'd3-scale'
import { useMemo, useState } from 'react'

import type { IdType } from '../../../../models/IdType'
import {
  cellValue,
  elementLabel,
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
  useExploreTable,
  useMeasuredWidth,
  useSelect,
  useSelectedIds,
} from '../chartKit'

const MARGIN: Margin = { top: 8, right: 12, bottom: 40, left: 48 }
const MAX_GROUPS = 12

export interface BoxPlotProps {
  table: TableKind
  value: string
  title?: string
  groupBy?: string
  transform?: AxisTransform
}

interface Stats {
  label: string
  ids: IdType[]
  q1: number
  median: number
  q3: number
  lo: number
  hi: number
  outliers: { id: IdType; v: number }[]
}

/** Quartiles, Tukey whiskers (1.5 IQR) and outliers of one group. */
export const boxStats = (
  label: string,
  ids: IdType[],
  values: number[],
): Stats => {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b])
  const sorted = order.map((i) => values[i])
  const q1 = quantileSorted(sorted, 0.25) ?? 0
  const median = quantileSorted(sorted, 0.5) ?? 0
  const q3 = quantileSorted(sorted, 0.75) ?? 0
  const iqr = q3 - q1
  const inside = sorted.filter(
    (v) => v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr,
  )
  const outliers = order
    .filter((i) => values[i] < q1 - 1.5 * iqr || values[i] > q3 + 1.5 * iqr)
    .map((i) => ({ id: ids[i], v: values[i] }))
  return {
    label,
    ids,
    q1,
    median,
    q3,
    lo: inside[0] ?? q1,
    hi: inside[inside.length - 1] ?? q3,
    outliers,
  }
}

export const BoxPlotChart = ({
  table: kind,
  value,
  title,
  groupBy,
  transform = 'none',
}: BoxPlotProps): JSX.Element => {
  const theme = useTheme()
  const { networkId, table } = useExploreTable(kind)
  const selected = useSelectedIds(networkId, kind)
  const select = useSelect(networkId, kind)
  const [ref, width] = useMeasuredWidth()
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

  const valueCol = findColumn(table, value)
  const hasGroup = groupBy !== undefined && groupBy !== ''
  const groupCol = hasGroup ? findColumn(table, groupBy) : undefined
  const error =
    table === undefined
      ? 'The network is not loaded'
      : valueCol === undefined
        ? `No ${kind} column "${value}"`
        : !isNumericType(valueCol.type)
          ? `"${value}" is not numeric`
          : hasGroup && groupCol === undefined
            ? `No ${kind} column "${groupBy}"`
            : undefined

  const { groups, hidden } = useMemo(() => {
    if (table === undefined || error !== undefined)
      return { groups: [] as Stats[], hidden: 0 }
    const data = readNumericColumn(table, value, transform)
    const buckets = new Map<string, { ids: IdType[]; values: number[] }>()
    data.ids.forEach((id, i) => {
      let key = 'all'
      if (groupCol !== undefined) {
        const g = cellValue(table.rows.get(id), groupCol.name)
        if (g === undefined || g === null || Array.isArray(g) || g === '')
          return
        key = String(g)
      }
      const b = buckets.get(key) ?? { ids: [], values: [] }
      b.ids.push(id)
      b.values.push(data.values[i])
      buckets.set(key, b)
    })
    const all = [...buckets.entries()].sort(
      (a, b) => b[1].ids.length - a[1].ids.length,
    )
    return {
      groups: all
        .slice(0, MAX_GROUPS)
        .map(([label, b]) => boxStats(label, b.ids, b.values)),
      hidden: Math.max(0, all.length - MAX_GROUPS),
    }
  }, [table, value, transform, groupCol, error])

  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right)
  const innerH = CHART_HEIGHT - MARGIN.top - MARGIN.bottom
  const x = scaleBand<string>()
    .domain(groups.map((g) => g.label))
    .range([0, innerW])
    .padding(0.3)
  const all = groups.flatMap((g) => [g.lo, g.hi, ...g.outliers.map((o) => o.v)])
  const y = scaleLinear()
    .domain(all.length > 0 ? (extent(all) as [number, number]) : [0, 1])
    .nice()
    .range([innerH, 0])
  const axisColor = theme.palette.text.secondary
  const valueLabel =
    transform === 'none'
      ? value
      : transform === 'neglog10'
        ? `-log10(${value})`
        : `${transform}(${value})`

  const tip = (
    e: React.MouseEvent<SVGElement>,
    content: React.ReactNode,
  ): void => {
    const r = (
      e.currentTarget.ownerSVGElement as SVGSVGElement
    ).getBoundingClientRect()
    setTooltip({ x: e.clientX - r.left, y: e.clientY - r.top, content })
  }

  return (
    <ChartFrame
      title={title}
      testId="explore-box-plot"
      footnote={`${hidden > 0 ? `${hidden} smaller groups not shown · ` : ''}click a box or an outlier to select`}
      error={
        error ??
        (groups.length === 0 ? `"${value}" has no numeric values` : undefined)
      }
      containerRef={ref}
    >
      {width > 0 && table !== undefined && (
        <svg
          width={width}
          height={CHART_HEIGHT}
          onMouseLeave={() => setTooltip(null)}
        >
          <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
            {groups.map((g) => {
              const gx = x(g.label) ?? 0
              const bw = x.bandwidth()
              const cx = gx + bw / 2
              const nSel = g.ids.reduce(
                (n, id) => (selected.has(id) ? n + 1 : n),
                0,
              )
              return (
                <g key={g.label} data-testid="explore-box">
                  <line
                    x1={cx}
                    x2={cx}
                    y1={y(g.lo)}
                    y2={y(g.hi)}
                    stroke={axisColor}
                  />
                  <rect
                    x={gx}
                    y={y(g.q3)}
                    width={bw}
                    height={Math.max(1, y(g.q1) - y(g.q3))}
                    fill={
                      nSel > 0
                        ? theme.palette.secondary.main
                        : theme.palette.primary.main
                    }
                    opacity={0.55}
                    stroke={axisColor}
                    style={{ cursor: 'pointer' }}
                    onClick={() => select(g.ids)}
                    onMouseMove={(e) =>
                      tip(
                        e,
                        <>
                          <b>{g.label}</b> ({g.ids.length}
                          {nSel > 0 ? `, ${nSel} selected` : ''})<br />
                          median {fmt(g.median)} · IQR {fmt(g.q1)}–{fmt(g.q3)}
                        </>,
                      )
                    }
                  />
                  <line
                    x1={gx}
                    x2={gx + bw}
                    y1={y(g.median)}
                    y2={y(g.median)}
                    stroke={theme.palette.text.primary}
                    strokeWidth={2}
                    pointerEvents="none"
                  />
                  {g.outliers.map((o) => (
                    <circle
                      key={o.id}
                      cx={cx}
                      cy={y(o.v)}
                      r={selected.has(o.id) ? 4 : 2.5}
                      fill={
                        selected.has(o.id)
                          ? theme.palette.secondary.main
                          : axisColor
                      }
                      style={{ cursor: 'pointer' }}
                      onClick={() => select([o.id])}
                      onMouseMove={(e) =>
                        tip(e, `${elementLabel(table, o.id)}: ${fmt(o.v)}`)
                      }
                    />
                  ))}
                </g>
              )
            })}
            <AxisLeft
              scale={y}
              numTicks={5}
              tickFormat={(v) => fmt(Number(v))}
              label={valueLabel}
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
              tickFormat={(v) =>
                String(v).length > 10 ? `${String(v).slice(0, 9)}…` : String(v)
              }
              label={hasGroup ? groupBy : undefined}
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
