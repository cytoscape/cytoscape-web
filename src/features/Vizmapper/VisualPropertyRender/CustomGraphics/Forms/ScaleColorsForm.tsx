import { Box, Typography } from '@mui/material'
import * as React from 'react'

import { ColorType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/ColorType'
import { DEFAULT_SCALE_COLORS } from '../utils/constants'

interface ScaleColorsFormProps {
  /** `cy_colors`: up, zero, down, then any further colours. */
  colors: ColorType[]
  onUpdate: (colors: ColorType[]) => void
}

const ROLES = [
  ['up', 'Up (highest value)'],
  ['zero', 'Zero'],
  ['down', 'Down (lowest value)'],
] as const

const isHex = (color: unknown): color is string =>
  typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)

/**
 * The three colours of a colour scale: heat maps, heat strips and up-down
 * bars colour a value by its distance from zero, not by its column. A fourth
 * colour and beyond (the heat map's "no value" colour) is kept as it is.
 */
export const ScaleColorsForm: React.FC<ScaleColorsFormProps> = ({
  colors,
  onUpdate,
}) => {
  const shown = ROLES.map((_, at) =>
    isHex(colors[at]) ? colors[at] : DEFAULT_SCALE_COLORS[at],
  )

  const setColor = (at: number, color: string) =>
    onUpdate([
      ...shown.map((c, i) =>
        i === at ? (color.toUpperCase() as ColorType) : c,
      ),
      ...colors.slice(ROLES.length),
    ] as ColorType[])

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Typography variant="body2" color="text.secondary">
        This chart colors each value by how far it is above or below zero.
      </Typography>
      {ROLES.map(([role, label], at) => (
        <Box key={role} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <input
            type="color"
            aria-label={label}
            data-testid={`custom-graphic-scale-color-${role}`}
            value={shown[at]}
            onChange={(event) => setColor(at, event.target.value)}
            style={{ width: 48, height: 32, padding: 0, border: 'none' }}
          />
          <Typography variant="body2">{label}</Typography>
        </Box>
      ))}
    </Box>
  )
}
