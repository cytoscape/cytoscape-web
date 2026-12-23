import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import LibraryAddOutlinedIcon from '@mui/icons-material/LibraryAddOutlined'
import {
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
} from '@mui/material'
import type { ReactElement } from 'react'

export interface TableColumnMenuProps {
  /** The header button the menu opens from */
  anchorEl: HTMLElement | null
  open: boolean
  /**
   * ID, Source Node and Target Node are not columns of the table: they
   * can be sorted by and copied, not changed
   */
  isVirtual: boolean
  onClose: () => void
  onSort: (direction: 'asc' | 'desc') => void
  onCopyValues: () => void
  onRename: () => void
  onDuplicate: () => void
  onDelete: () => void
}

/** The menu of one Table Browser column, opened from its header */
export const TableColumnMenu = ({
  anchorEl,
  open,
  isVirtual,
  onClose,
  onSort,
  onCopyValues,
  onRename,
  onDuplicate,
  onDelete,
}: TableColumnMenuProps): ReactElement => {
  const choose = (action: () => void) => () => {
    onClose()
    action()
  }
  return (
    <Menu
      data-testid="table-column-menu"
      anchorEl={anchorEl}
      open={open}
      onClose={onClose}
    >
      <MenuItem
        data-testid="table-column-menu-sort-asc"
        onClick={choose(() => onSort('asc'))}
      >
        <ListItemText inset>Sort A to Z</ListItemText>
      </MenuItem>
      <MenuItem
        data-testid="table-column-menu-sort-desc"
        onClick={choose(() => onSort('desc'))}
      >
        <ListItemText inset>Sort Z to A</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        data-testid="table-column-menu-copy-values"
        onClick={choose(onCopyValues)}
      >
        <ListItemIcon>
          <ContentCopyIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Copy Column Values</ListItemText>
      </MenuItem>
      <MenuItem
        data-testid="table-column-menu-rename"
        disabled={isVirtual}
        onClick={choose(onRename)}
      >
        <ListItemIcon>
          <EditIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Rename Column...</ListItemText>
      </MenuItem>
      <MenuItem
        data-testid="table-column-menu-duplicate"
        disabled={isVirtual}
        onClick={choose(onDuplicate)}
      >
        <ListItemIcon>
          <LibraryAddOutlinedIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Duplicate Column</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        data-testid="table-column-menu-delete"
        disabled={isVirtual}
        onClick={choose(onDelete)}
      >
        <ListItemIcon>
          <DeleteIcon fontSize="small" />
        </ListItemIcon>
        <ListItemText>Delete Column</ListItemText>
      </MenuItem>
    </Menu>
  )
}
