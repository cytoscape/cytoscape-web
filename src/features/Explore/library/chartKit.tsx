import { Box, Paper, Typography } from '@mui/material'
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import type { IdType } from '../../../models/IdType'
import type { Table } from '../../../models/TableModel/Table'
import { selectElements } from '../actions/networkActions'
import type { TableKind } from '../model/exploreTypes'

export const CHART_HEIGHT = 220
export const MAX_POINTS = 5000

export interface Margin {
  top: number
  right: number
  bottom: number
  left: number
}

/** The network the generated UI acts on: the workspace's current one. */
export const useCurrentNetworkId = (): IdType =>
  useWorkspaceStore((state) => state.workspace.currentNetworkId)

/** One table of the current network, re-read whenever it changes. */
export const useExploreTable = (
  kind: TableKind,
): { networkId: IdType; table: Table | undefined } => {
  const networkId = useCurrentNetworkId()
  const table = useTableStore((state) =>
    kind === 'node'
      ? state.tables[networkId]?.nodeTable
      : state.tables[networkId]?.edgeTable,
  )
  return { networkId, table }
}

const EMPTY: readonly IdType[] = []

/** The selected ids of one table, as a Set, so charts can highlight them. */
export const useSelectedIds = (
  networkId: IdType,
  kind: TableKind,
): ReadonlySet<IdType> => {
  const ids = useViewModelStore((state) => {
    const view = state.viewModels[networkId]?.[0]
    if (view === undefined) return EMPTY
    return kind === 'node' ? view.selectedNodes : view.selectedEdges
  })
  return useMemo(() => new Set(ids), [ids])
}

/** Selection callback shared by every chart. */
export const useSelect = (
  networkId: IdType,
  kind: TableKind,
): ((ids: readonly IdType[]) => void) =>
  useCallback(
    (ids: readonly IdType[]) => {
      selectElements(networkId, kind, ids)
    },
    [networkId, kind],
  )

/** Width of a container, following resizes of the side panel. */
export const useMeasuredWidth = (): [RefObject<HTMLDivElement>, number] => {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (el === null) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (w !== undefined) setWidth(Math.floor(w))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

export interface TooltipState {
  x: number
  y: number
  content: ReactNode
}

/** A tooltip positioned inside the chart's relative container. */
export const ChartTooltip = ({
  tooltip,
  width,
}: {
  tooltip: TooltipState | null
  width: number
}): JSX.Element | null => {
  if (tooltip === null) return null
  const flip = tooltip.x > width / 2
  return (
    <Paper
      elevation={3}
      data-testid="explore-chart-tooltip"
      sx={{
        position: 'absolute',
        top: Math.max(0, tooltip.y - 8),
        left: flip ? undefined : tooltip.x + 12,
        right: flip ? width - tooltip.x + 12 : undefined,
        px: 1,
        py: 0.5,
        pointerEvents: 'none',
        zIndex: 1,
        maxWidth: 260,
      }}
    >
      <Typography variant="caption" component="div">
        {tooltip.content}
      </Typography>
    </Paper>
  )
}

export interface BrushBox {
  x0: number
  x1: number
  y0: number
  y1: number
}

const DRAG_THRESHOLD = 4

/**
 * Drag-to-select on an SVG. Pointer coordinates are reported relative to the
 * plot area (inside the margins). A drag shorter than a few pixels is a click
 * and is left to the marks; a real drag suppresses the click that follows it.
 */
export const useBrush = (
  margin: Margin,
  onBrush: (box: BrushBox) => void,
): {
  box: BrushBox | null
  handlers: {
    onPointerDown: (e: ReactPointerEvent<SVGSVGElement>) => void
    onPointerMove: (e: ReactPointerEvent<SVGSVGElement>) => void
    onPointerUp: (e: ReactPointerEvent<SVGSVGElement>) => void
    onClickCapture: (e: React.MouseEvent<SVGSVGElement>) => void
  }
} => {
  const start = useRef<{ x: number; y: number } | null>(null)
  const suppressClick = useRef(false)
  const [box, setBox] = useState<BrushBox | null>(null)

  const local = (
    e: ReactPointerEvent<SVGSVGElement>,
  ): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect()
    return {
      x: e.clientX - rect.left - margin.left,
      y: e.clientY - rect.top - margin.top,
    }
  }

  return {
    box,
    handlers: {
      onPointerDown: (e) => {
        if (e.button !== 0) return
        start.current = local(e)
        suppressClick.current = false
      },
      onPointerMove: (e) => {
        if (start.current === null) return
        const p = local(e)
        const s = start.current
        if (
          box === null &&
          Math.abs(p.x - s.x) < DRAG_THRESHOLD &&
          Math.abs(p.y - s.y) < DRAG_THRESHOLD
        ) {
          return
        }
        e.currentTarget.setPointerCapture?.(e.pointerId)
        setBox({
          x0: Math.min(s.x, p.x),
          x1: Math.max(s.x, p.x),
          y0: Math.min(s.y, p.y),
          y1: Math.max(s.y, p.y),
        })
      },
      onPointerUp: () => {
        start.current = null
        if (box !== null) {
          suppressClick.current = true
          onBrush(box)
          setBox(null)
        }
      },
      onClickCapture: (e) => {
        if (suppressClick.current) {
          suppressClick.current = false
          e.stopPropagation()
        }
      },
    },
  }
}

/** Title, chart and footnote, with a relative box for the tooltip. */
export const ChartFrame = ({
  title,
  testId,
  footnote,
  error,
  children,
  containerRef,
}: {
  title?: string
  testId: string
  footnote?: string
  error?: string
  children: ReactNode
  containerRef: RefObject<HTMLDivElement>
}): JSX.Element => (
  <Box data-testid={testId} sx={{ width: '100%' }}>
    {title !== undefined && title !== '' && (
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {title}
      </Typography>
    )}
    <Box ref={containerRef} sx={{ position: 'relative', width: '100%' }}>
      {error !== undefined ? (
        <Typography
          variant="body2"
          color="error"
          data-testid="explore-chart-error"
        >
          {error}
        </Typography>
      ) : (
        children
      )}
    </Box>
    {footnote !== undefined && error === undefined && (
      <Typography variant="caption" color="text.secondary">
        {footnote}
      </Typography>
    )}
  </Box>
)

/** Compact number for ticks and tooltips. */
export const fmt = (n: number): string => {
  if (!Number.isFinite(n)) return String(n)
  const a = Math.abs(n)
  if (a !== 0 && (a < 0.001 || a >= 1e6)) return n.toExponential(2)
  return Number(n.toPrecision(4)).toString()
}
