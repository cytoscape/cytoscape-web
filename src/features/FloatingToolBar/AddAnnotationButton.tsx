import PostAdd from '@mui/icons-material/PostAdd'
import { IconButton, Menu, MenuItem, Tooltip } from '@mui/material'
import { useState } from 'react'

import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import {
  ANNOTATION_TYPE_LABELS,
  CREATABLE_TYPES,
} from '../../models/AnnotationModel'

/** The button's icon. */
export const AddAnnotationIcon = PostAdd

/**
 * Creates an annotation (Q-18), Desktop's per-type toolbar toggles in one
 * menu. Picking a type enters create mode: the next canvas click places it
 * (an arrow takes two). Clicking the button again while a create is pending
 * cancels it, as un-toggling does in Desktop.
 */
export const AddAnnotationButton = (): JSX.Element => {
  const creating = useAnnotationStore((state) => state.creating)
  const setCreating = useAnnotationStore((state) => state.setCreating)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const pending = creating !== undefined
  const label = pending ? 'Cancel new annotation' : 'Add annotation'
  return (
    <>
      <Tooltip title={label} placement="top" arrow>
        <IconButton
          data-testid="add-annotation-button"
          aria-label={label}
          aria-pressed={pending}
          aria-haspopup="menu"
          color={pending ? 'primary' : 'default'}
          size="small"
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
      </Tooltip>
      <Menu
        data-testid="add-annotation-menu"
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {CREATABLE_TYPES.map((type) => (
          <MenuItem
            key={type}
            data-testid={`add-annotation-${type}`}
            onClick={() => {
              setAnchor(null)
              setCreating({ type })
            }}
          >
            {ANNOTATION_TYPE_LABELS[type]}
          </MenuItem>
        ))}
      </Menu>
    </>
  )
}
