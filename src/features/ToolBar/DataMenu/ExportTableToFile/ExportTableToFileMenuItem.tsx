import TableChartOutlinedIcon from '@mui/icons-material/TableChartOutlined'
import { FC } from 'react'

import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import { BaseMenuItemProps } from '../../BaseMenuItemProps'
import { DropdownMenuItem } from '../../DropdownMenu'

/**
 * Data > Export > Table to File (#1086). The dialog belongs to the Data menu,
 * not to this row (#784): `onClick` closes the menu and opens it.
 */
export const ExportTableToFileMenuItem: FC<BaseMenuItemProps> = ({
  onClick,
}) => {
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )

  return (
    <DropdownMenuItem
      label="Table to File..."
      dataTestId="export-table-to-file"
      icon={<TableChartOutlinedIcon />}
      disabled={currentNetworkId === ''}
      onClick={onClick}
    />
  )
}
