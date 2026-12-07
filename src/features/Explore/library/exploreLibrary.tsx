/**
 * The OpenUI component library of the Explore tab: the ONLY components a
 * generated program can render. Each prop is checked against its zod schema
 * by OpenUI before the component runs; a call to anything else is dropped
 * and reported. Column names are re-checked against the table by each
 * component, so a wrong name shows an inline message, not a crash.
 *
 * Argument order is the order of the keys in each `z.object`: OpenUI Lang
 * arguments are positional, and the generated prompt lists them in this
 * order. Changing the order breaks saved programs and the presets.
 */
import {
  Alert,
  Box,
  Card as MuiCard,
  CardContent,
  Stack as MuiStack,
  Typography,
} from '@mui/material'
import {
  type ComponentRenderProps,
  createLibrary,
  defineComponent,
  reactive,
  useStateField,
} from '../openui'
import { z } from 'zod/v4'

import {
  AXIS_TRANSFORMS,
  BAR_AGGREGATES,
  RULE_OPS,
  STYLE_KINDS,
  STYLE_TARGETS,
  TABLE_KINDS,
} from '../model/exploreTypes'
import { BarChartView } from './charts/BarChart'
import { BoxPlotChart } from './charts/BoxPlot'
import { HistogramChart } from './charts/Histogram'
import { ScatterChart } from './charts/Scatter'
import {
  ExploreSlider,
  FilterButton,
  ruleOf,
  SelectButton,
  StyleButton,
} from './controls'

// Bounds on what a generated program can ask for
const MAX_TEXT = 2000
const MAX_LABEL = 120
const MAX_NAME = 200

const tableKind = z.enum(TABLE_KINDS)
const columnName = z.string().min(1).max(MAX_NAME)
// An optional column; "" means none, so later arguments can still be given
const optionalColumn = z.string().max(MAX_NAME).optional()
const label = z.string().max(MAX_LABEL)
const title = label.optional()
const transform = z.enum(AXIS_TRANSFORMS).optional()
const finite = z.number().refine(Number.isFinite, 'must be a finite number')

/** Reads a number that may be bound to a `$variable` (a threshold). */
const useBoundNumber = (name: string, value: unknown): number | undefined => {
  const field = useStateField<number>(name, value as number)
  return typeof field.value === 'number' && Number.isFinite(field.value)
    ? field.value
    : undefined
}

// ── Data and actions ────────────────────────────────────────────────

const Rule = defineComponent({
  name: 'Rule',
  description:
    'A condition on one column, used by SelectButton and FilterButton. op "between" uses value and value2; ">", ">=", "<", "<=" need a number; "contains" needs text. value may be a $variable.',
  props: z.object({
    table: tableKind,
    column: columnName,
    op: z.enum(RULE_OPS),
    value: z.union([z.string().max(MAX_NAME), finite, z.boolean()]),
    value2: finite.optional(),
  }),
  // Only read by the buttons; never rendered on its own
  component: () => null,
})

const SelectButtonDef = defineComponent({
  name: 'SelectButton',
  description:
    'Button that selects, in the network, the elements that pass the rule.',
  props: z.object({ label, rule: Rule.ref }),
  component: ({ props }) => (
    <SelectButton label={props.label} rule={ruleOf(props.rule)} />
  ),
})

const FilterButtonDef = defineComponent({
  name: 'FilterButton',
  description:
    'Button that saves the rule as a new filter in the FILTER tab (not applied; the user reviews it there).',
  props: z.object({ label, rule: Rule.ref, name: label.optional() }),
  component: ({ props }) => (
    <FilterButton
      label={props.label}
      rule={ruleOf(props.rule)}
      name={props.name}
    />
  ),
})

const StyleButtonDef = defineComponent({
  name: 'StyleButton',
  description:
    'Button that maps a column onto a visual property after the user confirms. "continuous" needs a numeric column; "discrete" gives each distinct value its own color or size.',
  props: z.object({
    label,
    target: z.enum(STYLE_TARGETS),
    column: columnName,
    kind: z.enum(STYLE_KINDS),
  }),
  component: ({ props }) => <StyleButton {...props} />,
})

const SliderDef = defineComponent({
  name: 'Slider',
  description:
    'Numeric slider bound to a $variable; use the same $variable as a chart threshold or a Rule value.',
  props: z.object({
    label,
    value: reactive(z.number()),
    min: finite,
    max: finite,
    step: finite.optional(),
  }),
  component: ({ props, statementId }) => (
    <ExploreSlider
      label={props.label}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step}
      fieldName={statementId ?? props.label}
    />
  ),
})

// ── Charts ──────────────────────────────────────────────────────────

// Named components (not inline arrows) because they call hooks.

const HistogramNode = ({
  props,
  statementId,
}: ComponentRenderProps<HistogramArgs>): JSX.Element => {
  const threshold = useBoundNumber(
    `${statementId ?? 'h'}.threshold`,
    props.threshold,
  )
  return (
    <HistogramChart
      table={props.table}
      column={props.column}
      bins={props.bins}
      title={props.title}
      transform={props.transform}
      threshold={threshold}
    />
  )
}

const ScatterNode = ({
  props,
  statementId,
}: ComponentRenderProps<ScatterArgs>): JSX.Element => {
  const id = statementId ?? 's'
  const xThreshold = useBoundNumber(`${id}.xThreshold`, props.xThreshold)
  const yThreshold = useBoundNumber(`${id}.yThreshold`, props.yThreshold)
  return (
    <ScatterChart
      table={props.table}
      x={props.x}
      y={props.y}
      title={props.title}
      xTransform={props.xTransform}
      yTransform={props.yTransform}
      colorBy={props.colorBy}
      xThreshold={xThreshold}
      yThreshold={yThreshold}
      symmetricX={props.symmetricX}
    />
  )
}

const histogramArgs = z.object({
  table: tableKind,
  column: columnName,
  bins: z.number().int().min(1).max(100).optional(),
  title,
  transform,
  threshold: reactive(finite.optional()),
})
type HistogramArgs = z.infer<typeof histogramArgs>

const scatterArgs = z.object({
  table: tableKind,
  x: columnName,
  y: columnName,
  title,
  xTransform: transform,
  yTransform: transform,
  colorBy: optionalColumn,
  xThreshold: reactive(finite.optional()),
  yThreshold: reactive(finite.optional()),
  symmetricX: z.boolean().optional(),
})
type ScatterArgs = z.infer<typeof scatterArgs>

const HistogramDef = defineComponent({
  name: 'Histogram',
  description:
    'Distribution of a numeric column. threshold draws a vertical line and may be a $variable. Clicking a bar or dragging selects those elements in the network.',
  props: histogramArgs,
  component: HistogramNode,
})

const ScatterDef = defineComponent({
  name: 'Scatter',
  description:
    'Scatter plot of two numeric columns of the same table, with optional per-axis transforms, color column ("" for none), and threshold lines (may be $variables) given in the column units, before the transform (a p-value cutoff of 0.05 stays 0.05 with yTransform "neglog10"). With both thresholds and no colorBy, points past both are highlighted. symmetricX draws the x threshold at +t and -t (volcano plots: x=log2 fold change, y=p-value with yTransform "neglog10"). Clicking a point or dragging a box selects elements.',
  props: scatterArgs,
  component: ScatterNode,
})

const BarChartDef = defineComponent({
  name: 'BarChart',
  description:
    'Horizontal bars per category of a column (largest first). aggregate "count" (default) counts elements; "sum"/"mean" aggregate the numeric value column. Clicking a bar selects that category.',
  props: z.object({
    table: tableKind,
    category: columnName,
    title,
    value: optionalColumn,
    aggregate: z.enum(BAR_AGGREGATES).optional(),
    topN: z.number().int().min(1).max(50).optional(),
  }),
  component: ({ props }) => <BarChartView {...props} />,
})

const BoxPlotDef = defineComponent({
  name: 'BoxPlot',
  description:
    'Box plot of a numeric column, optionally one box per category of groupBy (up to 12 largest groups). Clicking a box selects its group; clicking an outlier selects it.',
  props: z.object({
    table: tableKind,
    value: columnName,
    title,
    groupBy: optionalColumn,
    transform,
  }),
  component: ({ props }) => <BoxPlotChart {...props} />,
})

// ── Text and layout ─────────────────────────────────────────────────

const TextDef = defineComponent({
  name: 'Text',
  description:
    'Plain text (no markup). variant: "body" (default), "caption" or "heading".',
  props: z.object({
    content: z.string().max(MAX_TEXT),
    variant: z.enum(['body', 'caption', 'heading']).optional(),
  }),
  component: ({ props }) => (
    <Typography
      variant={
        props.variant === 'heading'
          ? 'subtitle1'
          : props.variant === 'caption'
            ? 'caption'
            : 'body2'
      }
      color={props.variant === 'caption' ? 'text.secondary' : undefined}
      sx={{ whiteSpace: 'pre-wrap' }}
    >
      {props.content}
    </Typography>
  ),
})

const NoteDef = defineComponent({
  name: 'Note',
  description: 'A short highlighted remark: "info" (default) or "warning".',
  props: z.object({
    text: z.string().max(MAX_TEXT),
    severity: z.enum(['info', 'warning']).optional(),
  }),
  component: ({ props }) => (
    <Alert severity={props.severity ?? 'info'} sx={{ py: 0 }}>
      {props.text}
    </Alert>
  ),
})

const leafRefs = [
  HistogramDef.ref,
  ScatterDef.ref,
  BarChartDef.ref,
  BoxPlotDef.ref,
  SliderDef.ref,
  SelectButtonDef.ref,
  FilterButtonDef.ref,
  StyleButtonDef.ref,
  TextDef.ref,
  NoteDef.ref,
] as const

const RowDef = defineComponent({
  name: 'Row',
  description:
    'Places items side by side (wraps when narrow). Good for buttons.',
  props: z.object({ children: z.array(z.union(leafRefs)) }),
  component: ({ props, renderNode }) => (
    <MuiStack
      direction="row"
      spacing={1}
      useFlexGap
      flexWrap="wrap"
      alignItems="flex-start"
    >
      {renderNode(props.children)}
    </MuiStack>
  ),
})

const CardDef = defineComponent({
  name: 'Card',
  description: 'A titled group of items stacked vertically.',
  props: z.object({
    title: label,
    children: z.array(z.union([...leafRefs, RowDef.ref])),
  }),
  component: ({ props, renderNode }) => (
    <MuiCard variant="outlined">
      <CardContent sx={{ '&:last-child': { pb: 1.5 }, p: 1.5 }}>
        <Typography variant="subtitle1" sx={{ mb: 1 }}>
          {props.title}
        </Typography>
        <MuiStack spacing={1.5}>{renderNode(props.children)}</MuiStack>
      </CardContent>
    </MuiCard>
  ),
})

const StackDef = defineComponent({
  name: 'Stack',
  description: 'The root: items stacked vertically.',
  props: z.object({
    children: z.array(z.union([...leafRefs, RowDef.ref, CardDef.ref])),
  }),
  component: ({ props, renderNode }) => (
    <Box>
      <MuiStack spacing={1.5}>{renderNode(props.children)}</MuiStack>
    </Box>
  ),
})

export const exploreLibrary = createLibrary({
  root: 'Stack',
  components: [
    StackDef,
    CardDef,
    RowDef,
    TextDef,
    NoteDef,
    HistogramDef,
    ScatterDef,
    BarChartDef,
    BoxPlotDef,
    SliderDef,
    SelectButtonDef,
    FilterButtonDef,
    StyleButtonDef,
    Rule,
  ],
})
