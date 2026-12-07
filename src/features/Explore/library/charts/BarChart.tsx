import { useTheme } from '@mui/material'
import { AxisBottom } from '@visx/axis'
import { scaleBand, scaleLinear } from 'd3-scale'
import { useMemo, useState } from 'react'

import type { IdType } from '../../../../models/IdType'
import {
  cellValue,
  findColumn,
  isNumericType,
  readCategoricalColumn,
} from '../../model/columnData'
import type { BarAggregate, TableKind } from '../../model/exploreTypes'
import {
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

const MARGIN: Margin = { top: 4, right: 16, bottom: 32, left: 110 }
const BAR_HEIGHT = 18

export interface BarChartProps {
  table: TableKind
  category: string
  title?: string
  value?: string
  aggregate?: BarAggregate
  topN?: number
}

interface Bar {
  label: string
  ids: IdType[]
  value: number
}

const truncate = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s

export const BarChartView = ({
  table: kind,
  category,
  title,
  value,
  aggregate = 'count',
  topN = 15,
}: BarChartProps): JSX.Element => {
  const theme = useTheme()
  const { networkId, table } = useExploreTable(kind)
  const selected = useSelectedIds(networkId, kind)
  const select = useSelect(networkId, kind)
  const [ref, width] = useMeasuredWidth()
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)

  const catCol = findColumn(table, category)
  const valueCol =
    value !== undefined && value !== '' ? findColumn(table, value) : undefined
  const usesValue = aggregate !== 'count'
  const error =
    table === undefined
      ? 'The network is not loaded'
      : catCol === undefined
        ? `No ${kind} column "${category}"`
        : usesValue && valueCol === undefined
          ? `"${aggregate}" needs a numeric value column`
          : usesValue && valueCol !== undefined && !isNumericType(valueCol.type)
            ? `"${valueCol.name}" is not numeric`
            : undefined

  const { bars, others } = useMemo(() => {
    if (table === undefined || error !== undefined)
      return { bars: [] as Bar[], others: 0 }
    const groups = new Map<string, IdType[]>()
    const data = readCategoricalColumn(table, category)
    data.ids.forEach((id, i) => {
      const key = data.values[i]
      const list = groups.get(key)
      if (list === undefined) groups.set(key, [id])
      else list.push(id)
    })
    const all: Bar[] = [...groups.entries()].map(([label, ids]) => {
      if (!usesValue || valueCol === undefined)
        return { label, ids, value: ids.length }
      const nums = ids
        .map((id) => cellValue(table.rows.get(id), valueCol.name))
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      const sum = nums.reduce((a, b) => a + b, 0)
      return {
        label,
        ids,
        value:
          aggregate === 'sum' ? sum : nums.length > 0 ? sum / nums.length : 0,
      }
    })
    all.sort((a, b) => b.value - a.value)
    const n = Math.max(1, Math.min(50, Math.round(topN)))
    return { bars: all.slice(0, n), others: Math.max(0, all.length - n) }
  }, [table, category, valueCol, aggregate, usesValue, topN, error])

  const innerW = Math.max(0, width - MARGIN.left - MARGIN.right)
  const innerH = bars.length * BAR_HEIGHT
  const height = innerH + MARGIN.top + MARGIN.bottom
  const y = scaleBand<string>()
    .domain(bars.map((b) => b.label))
    .range([0, innerH])
    .padding(0.15)
  const lo = Math.min(0, ...bars.map((b) => b.value))
  const hi = Math.max(0, ...bars.map((b) => b.value))
  const x = scaleLinear()
    .domain([lo, hi === lo ? lo + 1 : hi])
    .nice()
    .range([0, innerW])
  const axisColor = theme.palette.text.secondary
  const measure =
    aggregate === 'count'
      ? 'count'
      : `${aggregate} of ${valueCol?.name ?? value}`

  return (
    <ChartFrame
      title={title}
      testId="explore-bar-chart"
      footnote={`${others > 0 ? `${others} more categories not shown · ` : ''}click a bar to select its ${kind}s`}
      error={
        error ?? (bars.length === 0 ? `"${category}" has no values` : undefined)
      }
      containerRef={ref}
    >
      {width > 0 && (
        <svg
          width={width}
          height={height}
          onMouseLeave={() => setTooltip(null)}
        >
          <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
            {bars.map((b) => {
              const nSel = b.ids.reduce(
                (n, id) => (selected.has(id) ? n + 1 : n),
                0,
              )
              const by = y(b.label) ?? 0
              const x0 = x(Math.min(0, b.value))
              const bw = Math.abs(x(b.value) - x(0))
              return (
                <g
                  key={b.label}
                  data-testid="explore-bar"
                  style={{ cursor: 'pointer' }}
                  onClick={() => select(b.ids)}
                  onMouseMove={(e) => {
                    const r = (
                      e.currentTarget.ownerSVGElement as SVGSVGElement
                    ).getBoundingClientRect()
                    setTooltip({
                      x: e.clientX - r.left,
                      y: e.clientY - r.top,
                      content: `${b.label}: ${fmt(b.value)} (${measure}) · ${b.ids.length} ${kind}s${nSel > 0 ? `, ${nSel} selected` : ''}`,
                    })
                  }}
                >
                  <text
                    x={-6}
                    y={by + y.bandwidth() / 2}
                    dy="0.35em"
                    textAnchor="end"
                    fontSize={11}
                    fill={theme.palette.text.primary}
                  >
                    {truncate(b.label, 18)}
                  </text>
                  <rect
                    x={x0}
                    y={by}
                    width={Math.max(1, bw)}
                    height={y.bandwidth()}
                    fill={
                      nSel > 0
                        ? theme.palette.secondary.main
                        : theme.palette.primary.main
                    }
                    opacity={nSel > 0 ? 0.9 : 0.6}
                  />
                </g>
              )
            })}
            <AxisBottom
              scale={x}
              top={innerH}
              numTicks={Math.max(2, Math.floor(innerW / 60))}
              tickFormat={(v) => fmt(Number(v))}
              label={measure}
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
