import AddIcon from '@mui/icons-material/Add'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { Box, Button, IconButton, Tooltip, Typography } from '@mui/material'
import * as React from 'react'

import { IdType } from '../../models/IdType'
import {
  VisualProperty,
  VisualPropertyValueType,
} from '../../models/VisualStyleModel'
import {
  CUSTOM_GRAPHIC_SLOT_COUNT,
  getVisibleCustomGraphicSlots,
} from '../../models/VisualStyleModel/impl/customGraphicsImpl'
import { LockCustomGraphicsSizeCheckbox } from './VisualPropertyRender/Checkbox'
import { VisualPropertyView } from './VisualPropertyView'

/**
 * The custom graphics part of the NODES tab.
 *
 * - One row per slot that draws something (default, mapping or bypass), and
 *   always slot 1. **Add Custom Graphic Slot** lists the lowest hidden slot,
 *   up to nine. An added slot that is left empty is hidden again when the
 *   panel is next opened: the style has nothing to remember it by.
 * - Each slot's Size and Position rows open under it from the arrow button.
 * - **Lock Size to Node** is one setting for all nine slots.
 */
export function CustomGraphicsSection(props: {
  networkId: IdType
  /** Every node property of the style; the section picks its own. */
  nodeVps: VisualProperty<VisualPropertyValueType>[]
}): React.ReactElement {
  const { networkId, nodeVps } = props
  const [addedSlots, setAddedSlots] = React.useState<number[]>([])
  const [openSlots, setOpenSlots] = React.useState<number[]>([])

  const byName = new Map(nodeVps.map((vp) => [vp.name as string, vp]))
  const slots = getVisibleCustomGraphicSlots(nodeVps, addedSlots)
  const nextSlot = Array.from(
    { length: CUSTOM_GRAPHIC_SLOT_COUNT },
    (_, at) => at + 1,
  ).find((slot) => !slots.includes(slot))

  const row = (name: string) => {
    const vp = byName.get(name)
    return vp === undefined ? null : (
      <VisualPropertyView
        key={name}
        currentNetworkId={networkId}
        visualProperty={vp}
      />
    )
  }

  return (
    <Box
      data-testid="custom-graphics-section"
      sx={{ mt: 0.5, pt: 0.5, borderTop: 1, borderColor: 'divider' }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          pl: 0.75,
          pr: 1,
        }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Custom Graphics
        </Typography>
        <Tooltip
          placement="top"
          arrow={true}
          title="Checked: every custom graphic is drawn at the node's size. Unchecked: each is drawn at its own Image/Chart Size."
        >
          <Box>
            <LockCustomGraphicsSizeCheckbox currentNetworkId={networkId} />
          </Box>
        </Tooltip>
      </Box>

      {slots.map((slot) => {
        const open = openSlots.includes(slot)
        return (
          <Box key={slot} data-testid={`custom-graphic-slot-${slot}`}>
            <Box sx={{ display: 'flex', alignItems: 'center' }}>
              <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
                {row(`nodeImageChart${slot}`)}
              </Box>
              <Tooltip
                placement="top"
                arrow={true}
                title={`${open ? 'Hide' : 'Show'} Size and Position of Image/Chart ${slot}`}
              >
                <IconButton
                  size="small"
                  aria-expanded={open}
                  aria-label={`Size and Position of Image/Chart ${slot}`}
                  data-testid={`custom-graphic-slot-${slot}-placement-toggle`}
                  onClick={() =>
                    setOpenSlots((prev) =>
                      open ? prev.filter((s) => s !== slot) : [...prev, slot],
                    )
                  }
                  sx={{ mr: 0.5 }}
                >
                  {open ? (
                    <ExpandLessIcon fontSize="small" />
                  ) : (
                    <ExpandMoreIcon fontSize="small" />
                  )}
                </IconButton>
              </Tooltip>
            </Box>
            {open && (
              <Box
                sx={{
                  borderLeft: 2,
                  borderColor: 'divider',
                  ml: 0.25,
                  mb: 0.5,
                }}
              >
                {row(`nodeImageChartSize${slot}`)}
                {row(`nodeImageChartPosition${slot}`)}
              </Box>
            )}
          </Box>
        )
      })}

      <Button
        size="small"
        startIcon={<AddIcon />}
        data-testid="add-custom-graphic-slot"
        disabled={nextSlot === undefined}
        onClick={() => {
          if (nextSlot !== undefined) {
            setAddedSlots((prev) => [...prev, nextSlot])
          }
        }}
        sx={{ ml: 0.5, my: 0.5, textTransform: 'none' }}
      >
        Add Custom Graphic Slot
      </Button>
    </Box>
  )
}
