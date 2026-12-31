import { Box } from '@mui/material'

import { useAnnotationsReadOnly, useReadOnly } from '../../ReadOnlyContext'
import { AddAnnotationButton } from './AddAnnotationButton'
import { ApplyLayoutButton } from './ApplyLayoutButton'
import { EmbedNetworkButton } from './EmbedNetworkButton'
import { FitButton } from './FitButton'
import { HiddenElementsButton } from './HiddenElementsButton'
import { OpenInCytoscapeButton } from './OpenInCytoscapeButton'
import { ShareNetworkButton } from './ShareNetworkButton'
interface FloatingToolBarProps {
  // All actions to be performed on the target network if provided
  targetNetworkId?: string

  // Network drawn in the view this toolbar sits in. Only the fit and hidden
  // elements buttons use it: unlike targetNetworkId it leaves the share and
  // open-in-Cytoscape fallbacks to the active view untouched. Defaults to
  // targetNetworkId.
  viewNetworkId?: string

  // Label for the network to be used if the network has no summary
  networkLabel?: string

  // Target Renderer ID to apply the commands
  rendererId: string

  // Opt-in to render the embed code button (main network canvas only;
  // omitted on subnetwork panels and manual live demos)
  showEmbed?: boolean
}

export const FloatingToolBar = ({
  targetNetworkId,
  viewNetworkId,
  networkLabel,
  rendererId,
  showEmbed = false,
}: FloatingToolBarProps): JSX.Element => {
  const isCirclePackingRenderer = rendererId === 'circlePacking'
  // The embed keeps Fit only: a layout edits the network, and the open and
  // share buttons act on the editor's workspace (the embed has its own link).
  const readOnly: boolean = useReadOnly()
  // The Sub Network Viewer draws annotations but does not add them
  const annotationsReadOnly: boolean = useAnnotationsReadOnly()
  return (
    <Box
      data-testid="floating-toolbar"
      sx={{
        display: 'flex',
        position: 'absolute',
        alignItems: 'center',
        // In embed mode, align directly above the bottom-right 32px pill
        // (12px inset + 32px pill + 8px gap = 52px).
        bottom: readOnly ? '52px' : '1em',
        right: readOnly ? '12px' : '1em',
        zIndex: 1,
        borderRadius: '0.5em',
        backgroundColor: (theme) => theme.palette.background.paper,
        border: (theme) => `1px solid ${theme.palette.grey[800]}`,
        opacity: 0.8,
        '&:hover': {
          opacity: 1,
        },
      }}
    >
      {!readOnly && (
        <ApplyLayoutButton
          targetNetworkId={targetNetworkId}
          disabled={isCirclePackingRenderer}
          rendererId={rendererId}
        />
      )}
      <FitButton
        rendererId={rendererId}
        targetNetworkId={viewNetworkId ?? targetNetworkId}
      />
      {/* The Cell View does not apply visibility bypasses */}
      {!readOnly && !isCirclePackingRenderer && (
        <HiddenElementsButton networkId={viewNetworkId ?? targetNetworkId} />
      )}
      {!annotationsReadOnly && !isCirclePackingRenderer && (
        <AddAnnotationButton />
      )}
      {!readOnly && (
        <OpenInCytoscapeButton
          targetNetworkId={targetNetworkId}
          networkLabel={networkLabel}
        />
      )}
      {!readOnly && <ShareNetworkButton targetNetworkId={targetNetworkId} />}
      {!readOnly && showEmbed && (
        <EmbedNetworkButton
          targetNetworkId={targetNetworkId ?? viewNetworkId}
        />
      )}
    </Box>
  )
}
