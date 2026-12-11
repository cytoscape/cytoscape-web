import BarChartIcon from '@mui/icons-material/BarChart'
import BlurCircularIcon from '@mui/icons-material/BlurCircular'
import CandlestickChartIcon from '@mui/icons-material/CandlestickChart'
import DonutLargeIcon from '@mui/icons-material/DonutLarge'
import GradientIcon from '@mui/icons-material/Gradient'
import GridOnIcon from '@mui/icons-material/GridOn'
import ImageIcon from '@mui/icons-material/Image'
import PieChartIcon from '@mui/icons-material/PieChart'
import ShowChartIcon from '@mui/icons-material/ShowChart'
import { Box, Typography } from '@mui/material'
import type { SvgIconComponent } from '@mui/icons-material'
import * as React from 'react'

import { CustomGraphicsNameType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { CustomGraphicKind, KIND_INFO } from '../utils/kinds'

const KIND_ICON: Readonly<Record<CustomGraphicKind, SvgIconComponent>> = {
  [CustomGraphicsNameType.PieChart]: PieChartIcon,
  [CustomGraphicsNameType.RingChart]: DonutLargeIcon,
  [CustomGraphicsNameType.BarChart]: BarChartIcon,
  [CustomGraphicsNameType.BoxChart]: CandlestickChartIcon,
  [CustomGraphicsNameType.HeatMapChart]: GridOnIcon,
  [CustomGraphicsNameType.LineChart]: ShowChartIcon,
  [CustomGraphicsNameType.LinearGradient]: GradientIcon,
  [CustomGraphicsNameType.RadialGradient]: BlurCircularIcon,
  [CustomGraphicsNameType.Image]: ImageIcon,
}

interface KindCardsProps {
  kinds: readonly CustomGraphicKind[]
  /** The highlighted kind; none while the value has no kind the dialog authors. */
  selectedKind: CustomGraphicKind | undefined
  onSelect: (kind: CustomGraphicKind) => void
  /** Whether a kind cannot be picked. Defaults to none. */
  isDisabled?: (kind: CustomGraphicKind) => boolean
  /** Smaller cards, for the edit view. */
  dense?: boolean
}

/** One card per graphic kind; the selected card is highlighted. */
export const KindCards: React.FC<KindCardsProps> = ({
  kinds,
  selectedKind,
  onSelect,
  isDisabled,
  dense = false,
}) => (
  <Box
    sx={{
      display: 'grid',
      gridTemplateColumns: `repeat(auto-fill, minmax(${dense ? 104 : 128}px, 1fr))`,
      gap: dense ? 1.5 : 2,
    }}
  >
    {kinds.map((kind) => {
      const selected = selectedKind === kind
      const disabled = isDisabled?.(kind) ?? false
      const Icon = KIND_ICON[kind]
      return (
        <Box
          key={kind}
          role="button"
          tabIndex={disabled ? -1 : 0}
          aria-pressed={selected}
          aria-disabled={disabled}
          data-testid={`custom-graphic-kind-${KIND_INFO[kind].id}`}
          onClick={() => !disabled && onSelect(kind)}
          onKeyDown={(event) => {
            if (!disabled && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              onSelect(kind)
            }
          }}
          sx={{
            cursor: disabled ? 'not-allowed' : 'pointer',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            p: dense ? 1.5 : 2,
            borderRadius: 2,
            border: selected ? 2 : 1,
            borderColor: selected ? 'primary.main' : 'divider',
            bgcolor: selected ? 'action.selected' : 'background.paper',
            opacity: disabled ? 0.5 : 1,
            '&:hover': disabled ? {} : { borderColor: 'primary.main' },
          }}
        >
          <Icon
            sx={{
              fontSize: dense ? 32 : 40,
              mb: 0.5,
              color: selected ? 'primary.main' : 'text.secondary',
            }}
          />
          <Typography
            variant="body2"
            sx={{
              textAlign: 'center',
              fontWeight: selected ? 600 : 400,
              color: selected ? 'primary.main' : 'text.primary',
            }}
          >
            {KIND_INFO[kind].label}
          </Typography>
        </Box>
      )
    })}
  </Box>
)
