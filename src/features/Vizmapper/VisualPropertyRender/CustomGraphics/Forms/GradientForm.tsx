import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/Delete'
import { Box, Button, IconButton, TextField, Typography } from '@mui/material'
import * as React from 'react'

import { ColorType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/ColorType'
import { CustomGraphicsNameType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { LabelWithTooltip, SliderWithInput } from '../components'
import { COLORS } from '../utils/constants'
import { CustomGraphicKind } from '../utils/kinds'

type Properties = Record<string, any>

interface GradientFormProps {
  kind: CustomGraphicKind
  properties: Properties
  /** Merge a patch into the properties. */
  onChange: (patch: Properties) => void
}

/** `#rrggbb` for `<input type="color">`, which accepts nothing else. */
const toInputColor = (color: unknown): string =>
  typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
    ? color
    : COLORS.DEFAULT

const clamp01 = (value: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0

/**
 * The colour stops of a gradient, and its angle (linear) or centre and
 * radius (radial).
 */
export const GradientForm: React.FC<GradientFormProps> = ({
  kind,
  properties,
  onChange,
}) => {
  const colors: ColorType[] = Array.isArray(properties.cy_gradientColors)
    ? properties.cy_gradientColors
    : []
  const fractions: number[] = Array.isArray(properties.cy_gradientFractions)
    ? properties.cy_gradientFractions
    : []
  const center: { x?: number; y?: number } =
    typeof properties.cy_center === 'object' && properties.cy_center !== null
      ? properties.cy_center
      : {}

  const writeStops = (nextColors: ColorType[], nextFractions: number[]) =>
    onChange({
      cy_gradientColors: nextColors,
      cy_gradientFractions: nextFractions,
    })

  const setColor = (at: number, color: string) =>
    writeStops(
      colors.map((c, i) => (i === at ? (color.toUpperCase() as ColorType) : c)),
      colors.map((_, i) => fractions[i] ?? 0),
    )

  const setFraction = (at: number, fraction: number) =>
    writeStops(
      colors,
      colors.map((_, i) =>
        i === at ? clamp01(fraction) : (fractions[i] ?? 0),
      ),
    )

  const addStop = () =>
    writeStops(
      [...colors, colors[colors.length - 1] ?? COLORS.DEFAULT],
      [...colors.map((_, i) => fractions[i] ?? 0), 1],
    )

  const removeStop = (at: number) =>
    writeStops(
      colors.filter((_, i) => i !== at),
      colors.map((_, i) => fractions[i] ?? 0).filter((_, i) => i !== at),
    )

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <LabelWithTooltip
          label="Color Stops"
          tooltip="Each stop is a color and its position along the gradient, from 0 (start) to 1 (end)."
        />
        {colors.map((color, at) => (
          <Box
            key={at}
            sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}
          >
            <Typography variant="body2" sx={{ width: 16 }}>
              {at + 1}
            </Typography>
            <input
              type="color"
              aria-label={`Stop ${at + 1} color`}
              data-testid={`custom-graphic-gradient-color-${at}`}
              value={toInputColor(color)}
              onChange={(event) => setColor(at, event.target.value)}
              style={{ width: 48, height: 32, padding: 0, border: 'none' }}
            />
            <TextField
              type="number"
              size="small"
              label="Position"
              value={fractions[at] ?? 0}
              onChange={(event) =>
                setFraction(at, parseFloat(event.target.value))
              }
              inputProps={{
                min: 0,
                max: 1,
                step: 0.05,
                'data-testid': `custom-graphic-gradient-fraction-${at}`,
              }}
              sx={{ width: 110 }}
            />
            <IconButton
              size="small"
              aria-label={`Remove stop ${at + 1}`}
              disabled={colors.length <= 2}
              onClick={() => removeStop(at)}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Box>
        ))}
        <Box>
          <Button
            size="small"
            startIcon={<AddIcon />}
            data-testid="custom-graphic-gradient-add-stop"
            onClick={addStop}
          >
            Add stop
          </Button>
        </Box>
      </Box>

      {kind === CustomGraphicsNameType.LinearGradient && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <LabelWithTooltip
            label="Angle (degrees)"
            tooltip="0° runs left to right. The angle turns counterclockwise: 90° runs bottom to top."
          />
          <SliderWithInput
            value={
              typeof properties.cy_angle === 'number' ? properties.cy_angle : 0
            }
            min={0}
            max={360}
            step={1}
            onChange={(value) => onChange({ cy_angle: value })}
            inputProps={{
              min: 0,
              max: 360,
              'data-testid': 'custom-graphic-gradient-angle',
            }}
          />
        </Box>
      )}

      {kind === CustomGraphicsNameType.RadialGradient && (
        <>
          {(['x', 'y'] as const).map((axis) => (
            <Box
              key={axis}
              sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
            >
              <LabelWithTooltip
                label={`Center ${axis.toUpperCase()}`}
                tooltip={
                  axis === 'x'
                    ? '0 = left edge of the node, 1 = right edge.'
                    : '0 = top edge of the node, 1 = bottom edge.'
                }
              />
              <SliderWithInput
                value={center[axis] ?? 0.5}
                min={0}
                max={1}
                step={0.05}
                onChange={(value) =>
                  onChange({
                    cy_center: {
                      x: center.x ?? 0.5,
                      y: center.y ?? 0.5,
                      [axis]: value,
                    },
                  })
                }
                inputProps={{
                  min: 0,
                  max: 1,
                  step: 0.05,
                  'data-testid': `custom-graphic-gradient-center-${axis}`,
                }}
              />
            </Box>
          ))}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <LabelWithTooltip
              label="Radius"
              tooltip="1 reaches the middle of the node's longer edges."
            />
            <SliderWithInput
              value={
                typeof properties.cy_radius === 'number'
                  ? properties.cy_radius
                  : 1
              }
              min={0}
              max={2}
              step={0.05}
              onChange={(value) => onChange({ cy_radius: value })}
              inputProps={{
                min: 0,
                max: 2,
                step: 0.05,
                'data-testid': 'custom-graphic-gradient-radius',
              }}
            />
          </Box>
        </>
      )}
    </Box>
  )
}
