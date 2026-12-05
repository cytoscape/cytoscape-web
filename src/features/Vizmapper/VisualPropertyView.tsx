import InfoIcon from '@mui/icons-material/Info'
import { Box, IconButton, Tooltip, Typography } from '@mui/material'
import * as React from 'react'

import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { IdType } from '../../models/IdType'
import {
  EdgeVisualPropertyName,
  NodeVisualPropertyName,
  VisualProperty,
  VisualPropertyValueType,
} from '../../models/VisualStyleModel'
import { slotHoldsImage } from '../../models/VisualStyleModel/impl/customGraphics/customGraphicsData'
import { isCustomGraphicSlotVpName } from '../../models/VisualStyleModel/impl/customGraphicsImpl'
import { getDefaultVisualStyle } from '../../models/VisualStyleModel/impl/defaultVisualStyle'
import { VisualPropertyGroup } from '../../models/VisualStyleModel/VisualPropertyGroup'
import { customGraphicsSizeSync } from '../../models/VisualStyleModel/VisualStyleOptions'
import { BypassForm } from './Forms/BypassForm'
import { DefaultValueForm } from './Forms/DefaultValueForm'
import { MappingForm } from './Forms/MappingForm'
import { EmptyVisualPropertyViewBox } from './Forms/VisualPropertyViewBox'
import { CUSTOM_GRAPHICS_SIZE_SYNC_LABEL } from './VisualPropertyRender/Checkbox'

const CUSTOM_GRAPHIC_SIZE_VP_NAME = /^nodeImageChartSize[1-9]$/

/** One Style panel row: the Default, Mapping and Bypass boxes and the name. */
export function VisualPropertyView(props: {
  currentNetworkId: IdType
  visualProperty: VisualProperty<VisualPropertyValueType>
}): React.ReactElement {
  const { visualProperty, currentNetworkId } = props
  const vpName = visualProperty.name
  const edgeLineColorName = getDefaultVisualStyle()['edgeLineColor'].displayName
  const heightName = getDefaultVisualStyle()['nodeHeight'].displayName

  const nodeSizeLocked = useUiStateStore(
    (state) =>
      state.ui.visualStyleOptions[currentNetworkId]?.visualEditorProperties
        ?.nodeSizeLocked,
  )
  const arrowColorMatchesEdge = useUiStateStore(
    (state) =>
      state.ui.visualStyleOptions[currentNetworkId]?.visualEditorProperties
        ?.arrowColorMatchesEdge,
  )
  const graphicsSizeSynced = useUiStateStore((state) =>
    customGraphicsSizeSync(
      state.ui.visualStyleOptions[currentNetworkId]?.visualEditorProperties,
    ),
  )

  const widthDisabled =
    nodeSizeLocked && NodeVisualPropertyName.NodeWidth === vpName
  const arrowColorDisabled =
    arrowColorMatchesEdge &&
    (EdgeVisualPropertyName.EdgeSourceArrowColor === vpName ||
      EdgeVisualPropertyName.EdgeTargetArrowColor === vpName)
  // The renderer ignores a graphic's Size while graphics follow the node size
  const graphicSizeDisabled =
    graphicsSizeSynced && CUSTOM_GRAPHIC_SIZE_VP_NAME.test(vpName)
  const disabled = widthDisabled || arrowColorDisabled || graphicSizeDisabled

  let tooltip: string | undefined
  if (widthDisabled)
    tooltip = `Node width and height are locked. Use the '${heightName}' property to adjust the node size, or uncheck “Lock node width and height” in '${heightName}' to enable editing of the Width.`
  if (arrowColorDisabled)
    tooltip = `Edge color to arrows is enabled. Use the '${edgeLineColorName}' property to adjust the arrow color, or uncheck “Edge color to arrows” in '${edgeLineColorName}' to enable editing of the arrow color.`
  if (graphicSizeDisabled)
    tooltip = `Each custom graphic is drawn at the node's size. Uncheck “${CUSTOM_GRAPHICS_SIZE_SYNC_LABEL}” to set this size.`

  // Desktop draws charts and gradients but not CX2-carried images
  const hasWarning =
    isCustomGraphicSlotVpName(vpName) && slotHoldsImage(visualProperty)

  return (
    <Box
      data-testid={`vp-row-${vpName}`}
      sx={{
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        p: 0.25,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        {disabled ? (
          <EmptyVisualPropertyViewBox
            sx={{ ml: 0.5, mr: 2.1, cursor: 'not-allowed' }}
          />
        ) : (
          <DefaultValueForm
            sx={{ ml: 0.5, mr: 2.1 }}
            visualProperty={visualProperty}
            currentNetworkId={currentNetworkId}
          />
        )}
        {visualProperty.group === VisualPropertyGroup.Network || disabled ? (
          <>
            <Tooltip
              placement="top"
              arrow={true}
              title={
                disabled ? '' : 'Mapping not available for network properties'
              }
            >
              <EmptyVisualPropertyViewBox
                sx={{ mr: 2.1, cursor: 'not-allowed' }}
              />
            </Tooltip>
            <Tooltip
              placement="top"
              arrow={true}
              title={
                disabled ? '' : 'Bypasses not available for network properties'
              }
            >
              <EmptyVisualPropertyViewBox
                sx={{ mr: 2.1, cursor: 'not-allowed' }}
              />
            </Tooltip>
          </>
        ) : (
          <>
            <MappingForm
              sx={{ mr: 2.1 }}
              currentNetworkId={currentNetworkId}
              visualProperty={visualProperty}
            />
            <BypassForm
              sx={{ mr: 2.1 }}
              currentNetworkId={currentNetworkId}
              visualProperty={visualProperty}
            />
          </>
        )}
        <Tooltip
          placement="top"
          arrow={true}
          title={tooltip ?? visualProperty.tooltip}
        >
          <Typography
            variant="body2"
            sx={{
              color: (theme) =>
                disabled
                  ? theme.palette.text.disabled
                  : theme.palette.text.primary,
            }}
          >
            {visualProperty.displayName}
          </Typography>
        </Tooltip>
      </Box>

      {disabled && (
        <Tooltip
          placement="top"
          title={tooltip ?? visualProperty.tooltip}
          arrow={true}
          sx={{
            mr: 1,
          }}
        >
          <IconButton sx={{ padding: 0.5 }}>
            <InfoIcon sx={{ color: 'rgb(0,0,0,0.4)' }} />
          </IconButton>
        </Tooltip>
      )}

      {hasWarning && (
        <Tooltip
          placement="top"
          title="Custom-graphic images render here but not in Cytoscape Desktop, which loads images from its own image pool rather than from the network file."
          arrow={true}
          sx={{
            mr: 1,
          }}
        >
          <IconButton
            sx={{ padding: 0.5 }}
            data-testid="vp-desktop-image-warning"
          >
            <InfoIcon sx={{ color: 'rgb(0,0,0,0.4)' }} />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  )
}
