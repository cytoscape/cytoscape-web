import {
  Box,
  Button,
  NativeSelect,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import React from 'react'

import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { IdType } from '../../../models/IdType'
import { VisualPropertyName } from '../../../models/VisualStyleModel'
import { slotHoldsGradient } from '../../../models/VisualStyleModel/impl/customGraphics/customGraphicsData'
import { DEFAULT_CUSTOM_GRAPHICS_POSITION } from '../../../models/VisualStyleModel/impl/defaultVisualStyle'
import {
  AnchorType,
  CustomGraphicsPositionType,
  JustificationType,
} from '../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { isValidOffset, parseOffset } from './NodeLabelPosition'

/** The nine anchors, row by row from the top left. */
const ANCHOR_GRID: readonly AnchorType[] = [
  'NW',
  'N',
  'NE',
  'W',
  'C',
  'E',
  'SW',
  'S',
  'SE',
]

const ANCHOR_LABEL: Readonly<Record<AnchorType, string>> = {
  NW: 'Top left',
  N: 'Top',
  NE: 'Top right',
  W: 'Left',
  C: 'Center',
  E: 'Right',
  SW: 'Bottom left',
  S: 'Bottom',
  SE: 'Bottom right',
}

const JUSTIFICATIONS: readonly JustificationType[] = ['left', 'center', 'right']

const isAnchor = (value: unknown): value is AnchorType =>
  typeof value === 'string' && Object.hasOwn(ANCHOR_LABEL, value)

/** `value` with every missing or unreadable field at its default. */
const completePosition = (
  value: Partial<CustomGraphicsPositionType> | null | undefined,
): CustomGraphicsPositionType => ({
  ...DEFAULT_CUSTOM_GRAPHICS_POSITION,
  ...value,
  ENTITY_ANCHOR: isAnchor(value?.ENTITY_ANCHOR)
    ? value.ENTITY_ANCHOR
    : DEFAULT_CUSTOM_GRAPHICS_POSITION.ENTITY_ANCHOR,
  GRAPHICS_ANCHOR: isAnchor(value?.GRAPHICS_ANCHOR)
    ? value.GRAPHICS_ANCHOR
    : DEFAULT_CUSTOM_GRAPHICS_POSITION.GRAPHICS_ANCHOR,
})

/** A 3 x 3 grid of buttons, one per anchor. */
function AnchorPicker(props: {
  label: string
  /** `entity` or `graphics`, for the buttons' `data-testid`. */
  target: 'entity' | 'graphics'
  value: AnchorType
  onChange: (anchor: AnchorType) => void
}): React.ReactElement {
  const { label, target, value, onChange } = props
  return (
    <Box>
      <Typography variant="body2" sx={{ mb: 0.5 }}>
        {label}
      </Typography>
      <Box
        role="radiogroup"
        aria-label={label}
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 28px)',
          gridAutoRows: '28px',
          gap: '2px',
          p: '2px',
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
          width: 'fit-content',
        }}
      >
        {ANCHOR_GRID.map((anchor) => {
          const selected = anchor === value
          return (
            <Tooltip key={anchor} title={ANCHOR_LABEL[anchor]} placement="top">
              <Box
                component="button"
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={ANCHOR_LABEL[anchor]}
                data-testid={`cg-position-${target}-anchor-${anchor}`}
                onClick={() => onChange(anchor)}
                sx={{
                  p: 0,
                  cursor: 'pointer',
                  border: 'none',
                  borderRadius: 0.5,
                  bgcolor: selected ? 'primary.main' : 'action.hover',
                  '&:hover': {
                    bgcolor: selected ? 'primary.dark' : 'action.selected',
                  },
                }}
              />
            </Tooltip>
          )
        })}
      </Box>
    </Box>
  )
}

/**
 * Whether the graphic slot paired with `positionVpName`
 * (`nodeImageChartPosition<n>` → `nodeImageChart<n>`) holds a gradient.
 */
const usePairedSlotHoldsGradient = (
  networkId: IdType | undefined,
  positionVpName: VisualPropertyName | undefined,
): boolean =>
  useVisualStyleStore((state) => {
    if (networkId === undefined || positionVpName === undefined) return false
    const slotName = positionVpName.replace(
      'nodeImageChartPosition',
      'nodeImageChart',
    ) as VisualPropertyName
    const slot = state.visualStyles[networkId]?.[slotName]
    return slot !== undefined && slotHoldsGradient(slot)
  })

/**
 * Editor of a custom graphic's position (`nodeImageChartPosition<n>`): the
 * anchor on the node, the anchor on the graphic that meets it, the X and Y
 * offsets and the justification. Nothing is written until Confirm. When the
 * paired slot holds a gradient, a note says that Position does not move it.
 */
export function CustomGraphicPositionPicker(props: {
  currentValue: CustomGraphicsPositionType | null
  onValueChange: (position: CustomGraphicsPositionType) => void
  closePopover: (reason: string) => void
  currentNetworkId?: IdType
  vpName?: VisualPropertyName
}): React.ReactElement {
  const { currentValue } = props
  const holdsGradient = usePairedSlotHoldsGradient(
    props.currentNetworkId,
    props.vpName,
  )
  const [localValue, setLocalValue] = React.useState(() =>
    completePosition(currentValue),
  )
  // Raw text, so a partial entry such as "-" survives until it is a number.
  const [marginXDraft, setMarginXDraft] = React.useState(
    String(localValue.MARGIN_X),
  )
  const [marginYDraft, setMarginYDraft] = React.useState(
    String(localValue.MARGIN_Y),
  )

  React.useEffect(() => {
    const next = completePosition(currentValue)
    setLocalValue(next)
    setMarginXDraft(String(next.MARGIN_X))
    setMarginYDraft(String(next.MARGIN_Y))
  }, [currentValue])

  const valid = isValidOffset(marginXDraft) && isValidOffset(marginYDraft)

  const marginField = (
    label: string,
    testId: string,
    draft: string,
    setDraft: (draft: string) => void,
  ) => (
    <TextField
      size="small"
      label={label}
      value={draft}
      error={!isValidOffset(draft)}
      onChange={(event) => setDraft(event.target.value)}
      inputProps={{ 'data-testid': testId, inputMode: 'decimal' }}
      sx={{ width: 104 }}
    />
  )

  return (
    <Box
      data-testid="cg-position-picker"
      sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      {holdsGradient && (
        <Typography
          variant="body2"
          color="text.secondary"
          data-testid="cg-position-gradient-note"
          sx={{ maxWidth: 240 }}
        >
          Position does not move a Linear or Radial gradient: it is always
          centered on the node.
        </Typography>
      )}
      <Box sx={{ display: 'flex', gap: 3 }}>
        <AnchorPicker
          label="Node anchor"
          target="entity"
          value={localValue.ENTITY_ANCHOR}
          onChange={(anchor) =>
            setLocalValue({ ...localValue, ENTITY_ANCHOR: anchor })
          }
        />
        <AnchorPicker
          label="Graphic anchor"
          target="graphics"
          value={localValue.GRAPHICS_ANCHOR}
          onChange={(anchor) =>
            setLocalValue({ ...localValue, GRAPHICS_ANCHOR: anchor })
          }
        />
      </Box>
      <Box sx={{ display: 'flex', gap: 2 }}>
        {marginField(
          'X offset',
          'cg-position-margin-x',
          marginXDraft,
          setMarginXDraft,
        )}
        {marginField(
          'Y offset',
          'cg-position-margin-y',
          marginYDraft,
          setMarginYDraft,
        )}
      </Box>
      <Box>
        <Typography variant="body2" sx={{ mb: 0.5 }}>
          Justification
        </Typography>
        <NativeSelect
          value={localValue.JUSTIFICATION}
          onChange={(event) =>
            setLocalValue({
              ...localValue,
              JUSTIFICATION: event.target.value as JustificationType,
            })
          }
          inputProps={{ 'data-testid': 'cg-position-justification' } as any}
        >
          {JUSTIFICATIONS.map((justification) => (
            <option key={justification} value={justification}>
              {justification}
            </option>
          ))}
        </NativeSelect>
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
        <Button color="primary" onClick={() => props.closePopover('cancel')}>
          Cancel
        </Button>
        <Button
          variant="contained"
          disabled={!valid}
          onClick={() => {
            props.onValueChange({
              ...localValue,
              MARGIN_X: parseOffset(marginXDraft) ?? 0,
              MARGIN_Y: parseOffset(marginYDraft) ?? 0,
            })
            props.closePopover('confirm')
          }}
        >
          Confirm
        </Button>
      </Box>
    </Box>
  )
}

/** A position as a 3 x 3 grid with the node anchor filled. */
export function CustomGraphicPositionRender(props: {
  value: CustomGraphicsPositionType
}): React.ReactElement {
  const position = completePosition(props.value)
  return (
    <Box
      data-testid="cg-position-render"
      role="img"
      aria-label={`Node ${position.ENTITY_ANCHOR}, graphic ${position.GRAPHICS_ANCHOR}`}
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 6px)',
        gridAutoRows: '6px',
        gap: '1px',
      }}
    >
      {ANCHOR_GRID.map((anchor) => (
        <Box
          key={anchor}
          sx={{
            bgcolor:
              anchor === position.ENTITY_ANCHOR ? 'primary.main' : 'grey.300',
          }}
        />
      ))}
    </Box>
  )
}
