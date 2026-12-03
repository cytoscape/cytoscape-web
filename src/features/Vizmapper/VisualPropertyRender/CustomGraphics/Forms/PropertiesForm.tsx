import {
  Box,
  Checkbox,
  FormControlLabel,
  NativeSelect,
  Typography,
} from '@mui/material'
import * as React from 'react'

import { chartStartAngle } from '../../../../../models/VisualStyleModel/impl/customGraphicsImpl'
import { CustomGraphicsNameType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { LabelWithTooltip, SliderWithInput } from '../components'
import {
  CHART_CONSTANTS,
  COLORS,
  DEFAULT_SCALE_COLORS,
} from '../utils/constants'
import { CustomGraphicKind, usesColorScale } from '../utils/kinds'

type Properties = Record<string, any>

interface PropertiesFormProps {
  kind: CustomGraphicKind
  properties: Properties
  /** Merge a patch into the properties; `undefined` removes a key. */
  onChange: (patch: Properties) => void
}

const BAR_TYPES = [
  ['GROUPED', 'Grouped'],
  ['STACKED', 'Stacked'],
  ['HEAT_STRIPS', 'Heat Strips'],
  ['UP_DOWN', 'Up-Down'],
] as const

const Field: React.FC<{
  label: string
  tooltip: string
  children: React.ReactNode
}> = ({ label, tooltip, children }) => (
  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
    <LabelWithTooltip label={label} tooltip={tooltip} />
    {children}
  </Box>
)

/**
 * The per-kind settings of a chart. Each control writes one Desktop
 * property; properties without a control are left as they are.
 */
export const PropertiesForm: React.FC<PropertiesFormProps> = ({
  kind,
  properties,
  onChange,
}) => {
  const isPie = kind === CustomGraphicsNameType.PieChart
  const isRing = kind === CustomGraphicsNameType.RingChart
  const isBar = kind === CustomGraphicsNameType.BarChart
  const isLine = kind === CustomGraphicsNameType.LineChart
  const hasOrientation =
    isBar ||
    kind === CustomGraphicsNameType.BoxChart ||
    kind === CustomGraphicsNameType.HeatMapChart
  const hasAxes = isBar || isLine || kind === CustomGraphicsNameType.BoxChart

  const toggle = (key: string, label: string, testId: string) => (
    <FormControlLabel
      label={label}
      control={
        <Checkbox
          checked={properties[key] === true}
          onChange={(event) => onChange({ [key]: event.target.checked })}
          inputProps={{ 'data-testid': testId } as any}
        />
      }
    />
  )

  const changeBarType = (type: string) => {
    const next = { ...properties, cy_type: type }
    const patch: Properties = { cy_type: type }
    const toScale = usesColorScale(kind, next)
    // A colour scale reads three colours (up, zero, down); the other bar
    // types read one per column. Crossing over starts the colours afresh
    // instead of reading one layout as the other.
    if (toScale && !usesColorScale(kind, properties)) {
      patch.cy_colors = [...DEFAULT_SCALE_COLORS]
      patch.cy_colorScheme = 'CUSTOM'
    } else if (!toScale && usesColorScale(kind, properties)) {
      patch.cy_colors = (properties.cy_dataColumns ?? []).map(
        () => COLORS.DEFAULT,
      )
      patch.cy_colorScheme = ''
    }
    onChange(patch)
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {(isPie || isRing) && (
        <Field
          label="Start Angle (degrees)"
          tooltip="0° = 3 o'clock, 90° = 12 o'clock, 180° = 9 o'clock, 270° = 6 o'clock"
        >
          <SliderWithInput
            value={chartStartAngle(properties)}
            min={0}
            max={360}
            step={1}
            onChange={(value) => onChange({ cy_startAngle: value })}
            inputProps={{ min: 0, max: 360 }}
          />
        </Field>
      )}

      {isRing && (
        <Field
          label="Hole Size"
          tooltip="0 = full pie (no hole), 1 = completely hollow. Recommended: 0.3-0.5"
        >
          <SliderWithInput
            value={properties.cy_holeSize ?? CHART_CONSTANTS.DEFAULT_HOLE_SIZE}
            min={0}
            max={1}
            step={0.05}
            onChange={(value) => onChange({ cy_holeSize: value })}
            inputProps={{ min: 0, max: 1, step: 0.05 }}
          />
        </Field>
      )}

      {isBar && (
        <Field
          label="Bar Type"
          tooltip="Grouped: one bar per column. Stacked: bars on top of each other. Heat Strips: bars colored by value. Up-Down: one color above zero, one below."
        >
          <NativeSelect
            value={properties.cy_type ?? 'GROUPED'}
            onChange={(event) => changeBarType(event.target.value)}
            inputProps={{ 'data-testid': 'custom-graphic-bar-type' } as any}
          >
            {BAR_TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}

      {isBar && (
        <Field
          label="Separation"
          tooltip="Gap between bars, as a fraction of the bar width. 0 to 0.5."
        >
          <SliderWithInput
            value={properties.cy_separation ?? 0}
            min={0}
            max={0.5}
            step={0.05}
            onChange={(value) => onChange({ cy_separation: value })}
            inputProps={{ min: 0, max: 0.5, step: 0.05 }}
          />
        </Field>
      )}

      {isLine && (
        <Field label="Line Width" tooltip="Width of each line. 1 to 10.">
          <SliderWithInput
            value={properties.cy_lineWidth ?? 1}
            min={1}
            max={10}
            step={0.5}
            onChange={(value) => onChange({ cy_lineWidth: value })}
            inputProps={{
              min: 1,
              max: 10,
              step: 0.5,
              'data-testid': 'custom-graphic-line-width',
            }}
          />
        </Field>
      )}

      {hasOrientation && (
        <Field
          label="Orientation"
          tooltip="Automatic leaves the choice to the chart, as Cytoscape Desktop does."
        >
          <NativeSelect
            value={properties.cy_orientation ?? ''}
            onChange={(event) =>
              onChange({ cy_orientation: event.target.value || undefined })
            }
            inputProps={{ 'data-testid': 'custom-graphic-orientation' } as any}
          >
            <option value="">Automatic</option>
            <option value="VERTICAL">Vertical</option>
            <option value="HORIZONTAL">Horizontal</option>
          </NativeSelect>
        </Field>
      )}

      {hasAxes && (
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
          <Typography variant="body2" sx={{ fontWeight: 500 }}>
            Axes
          </Typography>
          {toggle(
            'cy_showRangeAxis',
            'Show value axis',
            'custom-graphic-show-range-axis',
          )}
          {toggle(
            'cy_showDomainAxis',
            'Show category axis',
            'custom-graphic-show-domain-axis',
          )}
        </Box>
      )}
    </Box>
  )
}
