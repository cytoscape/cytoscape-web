import PostAdd from '@mui/icons-material/PostAdd'
import {
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material'
import { useState } from 'react'

import { TYPE_ICONS } from '@/features/AnnotationPanel/annotationTypeIcons'

import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import {
  ANNOTATION_TYPE_LABELS,
  CREATABLE_TYPES,
} from '../../models/AnnotationModel'

/** The button's icon. */
export const AddAnnotationIcon = PostAdd

interface AddAnnotationButtonProps {
  /**
   * Prefix of the button's, menu's and items' test ids. The ANNOTATIONS tab
   * passes its own so both copies can be on screen at once.
   */
  readonly testIdPrefix?: string
  /** Where the menu opens: above the floating toolbar, below a panel bar. */
  readonly menuPlacement?: 'above' | 'below'
  readonly disabled?: boolean
}

/**
 * Creates an annotation, Desktop's per-type toolbar toggles in one
 * menu. Picking a type enters create mode: the next canvas click places it
 * (an arrow takes two). Clicking the button again while a create is pending
 * cancels it, as un-toggling does in Desktop. The floating toolbar and the
 * ANNOTATIONS tab both render it.
 */
export const AddAnnotationButton = ({
  testIdPrefix = 'add-annotation',
  menuPlacement = 'above',
  disabled = false,
}: AddAnnotationButtonProps): JSX.Element => {
  const creating = useAnnotationStore((state) => state.creating)
  const setCreating = useAnnotationStore((state) => state.setCreating)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const pending = creating !== undefined
  const label = pending ? 'Cancel new annotation' : 'Add annotation'
  const above = menuPlacement === 'above'
  return (
    <>
      <Tooltip title={label} placement={above ? 'top' : 'bottom'} arrow>
        <span>
          <IconButton
            data-testid={`${testIdPrefix}-button`}
            aria-label={label}
            aria-pressed={pending}
            aria-haspopup="menu"
            color={pending ? 'primary' : 'default'}
            size="small"
            disabled={disabled}
            disableFocusRipple={true}
            onClick={(event) => {
              if (pending) {
                setCreating(undefined)
              } else {
                setAnchor(event.currentTarget)
              }
            }}
          >
            <AddAnnotationIcon fontSize="inherit" />
          </IconButton>
        </span>
      </Tooltip>
      <Menu
        data-testid={`${testIdPrefix}-menu`}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{
          vertical: above ? 'top' : 'bottom',
          horizontal: 'center',
        }}
        transformOrigin={{
          vertical: above ? 'bottom' : 'top',
          horizontal: 'center',
        }}
      >
        {CREATABLE_TYPES.map((type) => {
          const Icon = TYPE_ICONS[type]
          return (
            <MenuItem
              key={type}
              data-testid={`${testIdPrefix}-${type}`}
              onClick={() => {
                setAnchor(null)
                setCreating({ type })
              }}
            >
              <ListItemIcon>
                <Icon />
              </ListItemIcon>
              <ListItemText>{ANNOTATION_TYPE_LABELS[type]}</ListItemText>
            </MenuItem>
          )
        })}
      </Menu>
    </>
  )
}
