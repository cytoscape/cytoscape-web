import CodeIcon from '@mui/icons-material/Code'
import { IconButton, Tooltip } from '@mui/material'
import { ReactElement, useState } from 'react'

import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { EmbedNetworkDialog } from '../Embed/EmbedNetworkDialog'

/** Icon rendered on the embed button, shared with the user manual. */
export const EmbedIcon = CodeIcon

/**
 * Floating-toolbar button that opens the embed code generator dialog for the
 * current NDEx network.
 */
export const EmbedNetworkButton = (): ReactElement => {
  const [open, setOpen] = useState(false)
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  const networkSummary = useNetworkSummaryStore(
    (state) => state.summaries[currentNetworkId],
  )

  const isLocal = networkSummary?.isNdex !== true

  return (
    <>
      <Tooltip
        title={
          isLocal
            ? 'Save this network to NDEx first to generate embed code.'
            : 'Embed this network (get iframe code)'
        }
        placement="top"
        arrow
      >
        <span>
          <IconButton
            data-testid="embed-network-button"
            onClick={isLocal ? undefined : () => setOpen(true)}
            aria-label="embed"
            size="small"
            disableFocusRipple
            disabled={isLocal}
          >
            <CodeIcon fontSize="inherit" />
          </IconButton>
        </span>
      </Tooltip>
      {!isLocal && (
        <EmbedNetworkDialog
          open={open}
          onClose={() => setOpen(false)}
          networkId={currentNetworkId}
        />
      )}
    </>
  )
}
