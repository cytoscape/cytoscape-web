import { Box, Tab, Tabs } from '@mui/material'
import * as React from 'react'

import { useVisualStyleStore } from '../../data/hooks/stores/VisualStyleStore'
import { IdType } from '../../models/IdType'
import VisualStyleFn, { VisualStyle } from '../../models/VisualStyleModel'
import { getNonCustomGraphicVps } from '../../models/VisualStyleModel/impl/customGraphicsImpl'
import { CustomGraphicsSection } from './CustomGraphicsSection'
import { StyleManager } from './StyleManager'
import { VisualPropertyView } from './VisualPropertyView'

export default function VizmapperView(props: {
  networkId: IdType
}): React.ReactElement {
  const TAB_ROTATE_DEGREE = 330
  const TAB_TEXT_WIDTH = 34
  const FONT_SIZE = 10
  const [currentTabIndex, setCurrentTabIndex] = React.useState(0)
  const visualStyles: Record<IdType, VisualStyle> = useVisualStyleStore(
    (state) => state.visualStyles,
  )

  const visualStyle = visualStyles[props.networkId]

  if (visualStyle == null) {
    return <div></div>
  }

  const allNodeVps = VisualStyleFn.nodeVisualProperties(visualStyle)
  const nodeVps = getNonCustomGraphicVps(allNodeVps).map((vp) => {
    return (
      <VisualPropertyView
        key={vp.name}
        currentNetworkId={props.networkId}
        visualProperty={vp}
      />
    )
  })

  // The nine custom graphics slots and their Size and Position close the
  // NODES tab. The key resets the added and opened slots per network.
  nodeVps.push(
    <CustomGraphicsSection
      key={`custom-graphics-${props.networkId}`}
      networkId={props.networkId}
      nodeVps={allNodeVps}
    />,
  )

  const edgeVps = VisualStyleFn.edgeVisualProperties(visualStyle).map((vp) => {
    return (
      <VisualPropertyView
        key={vp.name}
        currentNetworkId={props.networkId}
        visualProperty={vp}
      />
    )
  })

  const networkVps = VisualStyleFn.networkVisualProperties(visualStyle).map(
    (vp) => {
      return (
        <VisualPropertyView
          key={vp.name}
          currentNetworkId={props.networkId}
          visualProperty={vp}
        />
      )
    },
  )

  return (
    <Box
      data-testid="vizmapper"
      sx={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* key resets menu/dialog state when the user switches networks, so an
          open dialog can never act on a different network's style */}
      <StyleManager key={props.networkId} networkId={props.networkId} />
      <Tabs
        data-testid="vizmapper-tabs"
        value={currentTabIndex}
        sx={{
          display: 'flex',
          alignItems: 'center',
          pb: 0.5,
          '& button': {
            minHeight: 34,
            height: 34,
          },
          minHeight: 34,
          height: 34,
          backgroundColor: (theme) => theme.palette.background.default,
        }}
        onChange={(e, nextTab) => setCurrentTabIndex(nextTab)}
      >
        <Tab data-testid="vizmapper-nodes-tab" label="Nodes" />
        <Tab data-testid="vizmapper-edges-tab" label="Edges" />
        <Tab data-testid="vizmapper-network-tab" label="Network" />
      </Tabs>
      <Box
        sx={{
          display: 'flex',
          px: 1.5,
          pt: 1.5,
          pb: 0,
          ml: 0.5,
          minHeight: '40px',
          borderBottom: (theme) =>
            `2px solid ${theme.palette.background.default}`,
        }}
      >
        <Box
          sx={{
            width: TAB_TEXT_WIDTH,
            textAlign: 'center',
            mr: 1.5,
            fontSize: FONT_SIZE,
            transform: `rotate(${TAB_ROTATE_DEGREE}deg)`,
          }}
        >
          Default
        </Box>
        <Box
          sx={{
            width: TAB_TEXT_WIDTH,
            textAlign: 'center',
            mr: 1.5,
            fontSize: FONT_SIZE,
            transform: `rotate(${TAB_ROTATE_DEGREE}deg)`,
          }}
        >
          Mapping
        </Box>
        <Box
          sx={{
            width: TAB_TEXT_WIDTH,
            textAlign: 'center',
            fontSize: FONT_SIZE,
            transform: `rotate(${TAB_ROTATE_DEGREE}deg)`,
          }}
        >
          Bypass
        </Box>
      </Box>
      <Box
        data-testid="vizmapper-vp-list"
        sx={{
          ml: 1,
          pt: currentTabIndex === 0 ? 0 : 1,
          // Only the list scrolls: flex-basis 0 + minHeight 0 let it take
          // whatever height the header rows leave, however tall its content
          flex: '1 1 0',
          minHeight: 0,
          overflowY: 'auto',
        }}
      >
        {currentTabIndex === 0 && nodeVps}
        {currentTabIndex === 1 && edgeVps}
        {currentTabIndex === 2 && networkVps}
      </Box>
    </Box>
  )
}
