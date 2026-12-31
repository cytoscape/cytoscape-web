import HideIcon from '@mui/icons-material/VisibilityOff'
import SomeHiddenIcon from '@mui/icons-material/VisibilityOffOutlined'
import ShowIcon from '@mui/icons-material/Visibility'
import AllVisibleIcon from '@mui/icons-material/VisibilityOutlined'
import {
  Badge,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material'
import { useMemo, useState } from 'react'

import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import { useVisualStyleStore } from '../../data/hooks/stores/VisualStyleStore'
import { useCanHideSelected } from '../../data/hooks/useCanHideSelected'
import { hideSelected, showAll } from '../../data/select/selectCommands'
import { IdType } from '../../models/IdType'
import {
  countHiddenElements,
  HiddenElementCounts,
} from '../../models/VisualStyleModel/impl/visibilityBypass'

/** The button's icon while elements are hidden; the manual draws it. */
export const HiddenElementsIcon = SomeHiddenIcon

const NOTHING_HIDDEN: HiddenElementCounts = { nodes: 0, edges: 0 }

const useHiddenElementCounts = (networkId: IdType): HiddenElementCounts => {
  const style = useVisualStyleStore((state) => state.visualStyles[networkId])
  // The arrays, not the network: it is edited in place, and its arrays are
  // replaced when it changes
  const nodes = useNetworkStore((state) => state.networks.get(networkId)?.nodes)
  const edges = useNetworkStore((state) => state.networks.get(networkId)?.edges)
  return useMemo(
    () =>
      style === undefined || nodes === undefined || edges === undefined
        ? NOTHING_HIDDEN
        : countHiddenElements(style, nodes, edges),
    [style, nodes, edges],
  )
}

const pluralize = (count: number, noun: string): string =>
  `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`

/** For example "12 nodes and 1 edge hidden"; a zero count is left out */
const describeHidden = ({ nodes, edges }: HiddenElementCounts): string => {
  const parts: string[] = []
  if (nodes > 0) parts.push(pluralize(nodes, 'node'))
  if (edges > 0) parts.push(pluralize(edges, 'edge'))
  return `${parts.join(' and ')} hidden`
}

interface HiddenElementsButtonProps {
  // Network drawn in this button's view
  networkId: IdType | undefined
}

/**
 * Tells whether the network has hidden nodes or edges, whatever hid them, and
 * opens a menu with the Select menu's Hide Selected and Show All.
 *
 * The icon reports the hidden state only, and a click always opens the menu.
 * Hiding deselects what it hides, so a button that hid or showed at once
 * would swap its action under the pointer, and a double click would undo it.
 */
export const HiddenElementsButton = ({
  networkId = '',
}: HiddenElementsButtonProps): JSX.Element => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const counts = useHiddenElementCounts(networkId)
  const canHide = useCanHideSelected(networkId)
  const hasHidden = counts.nodes > 0 || counts.edges > 0

  const label = hasHidden
    ? describeHidden(counts)
    : canHide
      ? 'Hide nodes and edges'
      : 'No hidden nodes or edges'
  const Icon = hasHidden ? SomeHiddenIcon : AllVisibleIcon

  const run = (command: (id: IdType) => boolean): void => {
    setAnchor(null)
    command(networkId)
  }

  return (
    <>
      <Tooltip title={label} placement="top" arrow>
        <span>
          <IconButton
            data-testid="hidden-elements-button"
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={anchor !== null}
            color={hasHidden ? 'warning' : 'default'}
            size="small"
            disabled={!hasHidden && !canHide}
            disableFocusRipple={true}
            onClick={(event) => setAnchor(event.currentTarget)}
          >
            <Badge
              data-testid="hidden-elements-badge"
              color="warning"
              variant="dot"
              invisible={!hasHidden}
            >
              <Icon fontSize="inherit" />
            </Badge>
          </IconButton>
        </span>
      </Tooltip>
      <Menu
        data-testid="hidden-elements-menu"
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {hasHidden && (
          <ListSubheader
            data-testid="hidden-elements-counts"
            role="presentation"
            disableSticky
            // Its own background differs from the menu's in dark mode
            sx={{ lineHeight: 2.5, backgroundColor: 'transparent' }}
          >
            {label}
          </ListSubheader>
        )}
        {hasHidden && <Divider sx={{ mb: 1 }} />}
        <MenuItem
          data-testid="hidden-elements-hide-selected"
          disabled={!canHide}
          onClick={() => run(hideSelected)}
        >
          <ListItemIcon>
            <HideIcon />
          </ListItemIcon>
          <ListItemText>Hide Selected Nodes and Edges</ListItemText>
        </MenuItem>
        <MenuItem
          data-testid="hidden-elements-show-all"
          disabled={!hasHidden}
          onClick={() => run(showAll)}
        >
          <ListItemIcon>
            <ShowIcon />
          </ListItemIcon>
          <ListItemText>Show All</ListItemText>
        </MenuItem>
      </Menu>
    </>
  )
}
