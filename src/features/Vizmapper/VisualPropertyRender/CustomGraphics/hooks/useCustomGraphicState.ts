import * as React from 'react'

import { useTableStore } from '../../../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../../../data/hooks/stores/WorkspaceStore'
import { Table, ValueTypeName } from '../../../../../models/TableModel'
import { AttributeName } from '../../../../../models/TableModel/AttributeName'
import { ChartLabels } from '../../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import {
  chartLabels,
  chartSeries,
} from '../../../../../models/VisualStyleModel/impl/customGraphics/customGraphicsData'
import { DEFAULT_CUSTOM_GRAPHICS } from '../../../../../models/VisualStyleModel/impl/defaultVisualStyle'
import { ColorType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/ColorType'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
  CustomGraphicsTypeType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { CHART_CONSTANTS, DEFAULT_GRADIENT } from '../utils/constants'
import {
  CustomGraphicKind,
  isPieOrRingKind,
  kindCategory,
  kindOfName,
  sampleSeries,
  usesColorScale,
} from '../utils/kinds'
import { hasNumericColumns } from '../utils/numericColumnUtils'

/** A graphic's `properties`, including keys the dialog has no control for. */
export type EditedProperties = Record<string, any>

const chartDefaults = (): EditedProperties => ({
  cy_dataColumns: [] as AttributeName[],
  cy_colors: [] as ColorType[],
  cy_colorScheme: '',
})

const gradientDefaults = (): EditedProperties => ({
  cy_gradientFractions: [...DEFAULT_GRADIENT.cy_gradientFractions],
  cy_gradientColors: [...DEFAULT_GRADIENT.cy_gradientColors],
})

/** The properties a new graphic of each kind starts from. */
const defaultProperties = (): Record<CustomGraphicKind, EditedProperties> => ({
  [CustomGraphicsNameType.PieChart]: {
    cy_range: [0, 1],
    cy_startAngle: 0,
    ...chartDefaults(),
  },
  [CustomGraphicsNameType.RingChart]: {
    cy_range: [0, 1],
    cy_startAngle: 0,
    cy_holeSize: CHART_CONSTANTS.DEFAULT_HOLE_SIZE,
    ...chartDefaults(),
  },
  [CustomGraphicsNameType.BarChart]: { cy_type: 'GROUPED', ...chartDefaults() },
  [CustomGraphicsNameType.BoxChart]: chartDefaults(),
  [CustomGraphicsNameType.HeatMapChart]: chartDefaults(),
  [CustomGraphicsNameType.LineChart]: chartDefaults(),
  [CustomGraphicsNameType.LinearGradient]: {
    cy_angle: 0,
    ...gradientDefaults(),
  },
  [CustomGraphicsNameType.RadialGradient]: {
    cy_center: { x: 0.5, y: 0.5 },
    cy_radius: 1,
    ...gradientDefaults(),
  },
  [CustomGraphicsNameType.Image]: { url: '' },
})

/**
 * The properties that follow the user from one kind to another, so they are
 * not picked twice. Cytoscape Desktop behaves the same way.
 *
 * - Chart to chart: the data columns, their colours and the palette.
 * - Pie to donut and back: also the data range and the start angle.
 * - Gradient to gradient: the colour stops.
 *
 * Arrays are copied so two kinds never share a reference.
 */
const sharedProperties = (
  from: CustomGraphicKind,
  to: CustomGraphicKind,
  props: EditedProperties,
): EditedProperties => {
  const category = kindCategory(from)
  if (category !== kindCategory(to)) return {}
  if (category === 'gradient') {
    return {
      cy_gradientFractions: [...(props.cy_gradientFractions ?? [])],
      cy_gradientColors: [...(props.cy_gradientColors ?? [])],
    }
  }
  if (category !== 'chart') return {}
  const shared: EditedProperties = {
    cy_dataColumns: [...(props.cy_dataColumns ?? [])],
    cy_colors: [...(props.cy_colors ?? [])],
    cy_colorScheme: props.cy_colorScheme ?? '',
  }
  if (isPieOrRingKind(from) && isPieOrRingKind(to)) {
    if (Array.isArray(props.cy_range)) {
      shared.cy_range = [props.cy_range[0], props.cy_range[1]]
    }
    shared.cy_startAngle = props.cy_startAngle
  }
  return shared
}

/**
 * A heat map's properties with `cy_range` filled from the node table.
 *
 * A heat map without `cy_range` draws every block light grey, and the dialog
 * has no range control. As Desktop's chart editor does while its range is
 * automatic, the range is the minimum and maximum of the data columns over
 * all nodes, marked `cy_autoRange` so that it follows the columns.
 *
 * Unchanged when the range is per node (`cy_globalRange` is `false`), when
 * `cy_range` is set and not marked automatic, or when no node has a number.
 */
export const withHeatMapRange = (
  properties: EditedProperties,
  nodeTable: Pick<Table, 'columns' | 'rows'> | undefined,
): EditedProperties => {
  if (properties.cy_globalRange === false) return properties
  if (Array.isArray(properties.cy_range) && properties.cy_autoRange !== true) {
    return properties
  }
  let lower = Infinity
  let upper = -Infinity
  nodeTable?.rows.forEach((row) => {
    chartSeries(properties, nodeTable.columns, row).forEach((values) => {
      values.forEach((value) => {
        if (!Number.isFinite(value)) return
        lower = Math.min(lower, value)
        upper = Math.max(upper, value)
      })
    })
  })
  if (lower > upper) return properties
  return { ...properties, cy_range: [lower, upper], cy_autoRange: true }
}

interface UseCustomGraphicStateProps {
  open: boolean
  initialValue: CustomGraphicsType | null
}

export const useCustomGraphicState = ({
  open,
  initialValue,
}: UseCustomGraphicStateProps) => {
  // Get current network ID and node table
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  const tables = useTableStore((state) => state.tables)
  const nodeTable = tables[currentNetworkId]?.nodeTable

  // Check if the current network has numeric properties in the node table
  const hasNumericProperties = React.useMemo(() => {
    return hasNumericColumns(nodeTable?.columns, nodeTable?.rows)
  }, [nodeTable])

  const [kind, setKind] = React.useState<CustomGraphicKind>(
    CustomGraphicsNameType.PieChart,
  )
  const [propsByKind, setPropsByKind] =
    React.useState<Record<CustomGraphicKind, EditedProperties>>(
      defaultProperties,
    )

  const initialKind =
    initialValue != null ? kindOfName(initialValue.name) : undefined

  React.useEffect(() => {
    if (!open) return
    const next = defaultProperties()
    if (initialValue != null && initialKind !== undefined) {
      // Defaults first: every property of the value, known to the dialog or
      // not, survives into the edited copy.
      next[initialKind] = { ...next[initialKind], ...initialValue.properties }
    }
    setKind(initialKind ?? CustomGraphicsNameType.PieChart)
    setPropsByKind(next)
  }, [open, initialValue, initialKind])

  const editedProps = propsByKind[kind]
  // The heat map range is derived, not stored: it follows the data columns
  // however they arrive (the Attributes section or a kind switch).
  const currentProps = React.useMemo(
    () =>
      kind === CustomGraphicsNameType.HeatMapChart
        ? withHeatMapRange(editedProps, nodeTable)
        : editedProps,
    [kind, editedProps, nodeTable],
  )

  const selectKind = (next: CustomGraphicKind) => {
    if (next === kind) return
    const shared = sharedProperties(kind, next, currentProps)
    // Per-column colours mean nothing to an up / zero / down colour scale,
    // and the reverse: the target keeps its own colours.
    if (
      'cy_colors' in shared &&
      usesColorScale(kind, currentProps) !==
        usesColorScale(next, { ...propsByKind[next], ...shared })
    ) {
      delete shared.cy_colors
      delete shared.cy_colorScheme
    }
    setPropsByKind((prev) => ({
      ...prev,
      [next]: { ...prev[next], ...shared },
    }))
    setKind(next)
  }

  /**
   * Merge `patch` into the current kind's properties. A key whose value is
   * `undefined` is removed, which leaves that property at Desktop's default.
   */
  const updateProperties = (patch: EditedProperties) => {
    setPropsByKind((prev) => {
      const merged: EditedProperties = { ...prev[kind], ...patch }
      Object.keys(patch).forEach((key) => {
        if (patch[key] === undefined) delete merged[key]
      })
      return { ...prev, [kind]: merged }
    })
  }

  // Handler to remove graphics and reset to defaults
  const handleRemoveCharts = () => {
    setPropsByKind(defaultProperties())
    setKind(CustomGraphicsNameType.PieChart)
    return DEFAULT_CUSTOM_GRAPHICS
  }

  // Handle attributes and colors update (unified)
  const handleAttributesAndColorsUpdate = (
    dataColumns: AttributeName[],
    colors: ColorType[],
    colorScheme: string,
  ) => {
    if (kindCategory(kind) !== 'chart') return
    updateProperties({
      cy_dataColumns: dataColumns,
      cy_colors: colors,
      cy_colorScheme: colorScheme,
    })
  }

  // Handle the pie and donut properties
  const handlePropertiesUpdate = (startAngle: number, holeSize?: number) => {
    if (!isPieOrRingKind(kind)) return
    updateProperties({
      cy_startAngle: startAngle,
      ...(kind === CustomGraphicsNameType.RingChart && {
        cy_holeSize: holeSize,
      }),
    })
  }

  // Handle image URL update
  const handleImageUrlUpdate = (url: string) => {
    if (kind !== CustomGraphicsNameType.Image) return
    updateProperties({ url })
  }

  /** Whether the current kind has what it needs to draw. */
  const isComplete = (() => {
    switch (kindCategory(kind)) {
      case 'chart':
        return (currentProps.cy_dataColumns ?? []).length > 0
      case 'gradient':
        return (currentProps.cy_gradientColors ?? []).length > 0
      default:
        return (
          typeof currentProps.url === 'string' &&
          currentProps.url.trim().length > 0
        )
    }
  })()

  /**
   * The value Confirm writes. A kind that did not change keeps the class
   * name it came with, so a Desktop SVG image stays an SVG image.
   */
  const buildValue = (): CustomGraphicsType => ({
    type:
      kind === CustomGraphicsNameType.Image
        ? CustomGraphicsTypeType.Image
        : CustomGraphicsTypeType.Chart,
    name:
      initialValue != null && initialKind === kind ? initialValue.name : kind,
    properties: currentProps,
  })

  /**
   * The series a preview draws: the first node row's values in the chart's
   * columns, or sample values when that row has no number there.
   */
  const previewSeries = React.useMemo(() => {
    if (kindCategory(kind) !== 'chart') return []
    const firstRow = nodeTable?.rows?.values().next().value
    const series =
      firstRow !== undefined
        ? chartSeries(currentProps, nodeTable?.columns ?? [], firstRow)
        : []
    return series.some((values) => values.some(Number.isFinite))
      ? series
      : sampleSeries(currentProps)
  }, [kind, currentProps, nodeTable])

  /**
   * The label lists a preview draws: the first node row's values in
   * `cy_itemLabelsColumn` and `cy_domainLabelsColumn`.
   */
  const previewLabels = React.useMemo<ChartLabels>(() => {
    if (kindCategory(kind) !== 'chart') return {}
    const firstRow = nodeTable?.rows?.values().next().value
    return firstRow !== undefined
      ? chartLabels(currentProps, nodeTable?.columns ?? [], firstRow)
      : {}
  }, [kind, currentProps, nodeTable])

  /** The node columns a chart can read labels from: string lists. */
  const labelColumns = React.useMemo<AttributeName[]>(
    () =>
      (nodeTable?.columns ?? [])
        .filter((column) => column.type === ValueTypeName.ListString)
        .map((column) => column.name),
    [nodeTable],
  )

  return {
    kind,
    selectKind,
    currentProps,
    hasNumericProperties,
    isComplete,
    previewSeries,
    previewLabels,
    labelColumns,
    buildValue,
    updateProperties,
    handleRemoveCharts,
    handleAttributesAndColorsUpdate,
    handlePropertiesUpdate,
    handleImageUrlUpdate,
  }
}
