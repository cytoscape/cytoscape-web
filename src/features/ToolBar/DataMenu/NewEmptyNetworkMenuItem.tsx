import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined'
import { ReactElement } from 'react'

import { useCreateEmptyNetwork } from '../../../data/hooks/useCreateEmptyNetwork'
import { BaseMenuItemProps } from '../BaseMenuItemProps'
import { DropdownMenuItem } from '../DropdownMenu'

/**
 * Data → New Network → Empty (#1075): creates a local network with no nodes,
 * as Cytoscape Desktop's File → New Network → Empty Network does. Always
 * enabled, since it needs no current network.
 */
export const NewEmptyNetworkMenuItem = ({
  onClick,
}: BaseMenuItemProps): ReactElement => {
  const createEmptyNetwork = useCreateEmptyNetwork()

  const handleClick = (): void => {
    onClick()
    createEmptyNetwork()
  }

  return (
    <DropdownMenuItem
      label="Empty"
      icon={<InsertDriveFileOutlinedIcon />}
      dataTestId="new-network-empty"
      onClick={handleClick}
    />
  )
}
