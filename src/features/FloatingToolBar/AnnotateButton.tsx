import Gesture from '@mui/icons-material/Gesture'
import { IconButton, Tooltip } from '@mui/material'

import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'

/** The button's icon. */
export const AnnotateIcon = Gesture

/**
 * Annotate mode toggle (annotation design decision 7). On, clicks on the
 * canvas select, move, resize and rotate annotations; off, they reach nodes
 * and edges only. Turning it off clears the annotation selection.
 */
export const AnnotateButton = (): JSX.Element => {
  const editing = useAnnotationStore((state) => state.editing)
  const setEditing = useAnnotationStore((state) => state.setEditing)
  const label = editing ? 'Stop editing annotations' : 'Edit annotations'
  return (
    <Tooltip title={label} placement="top" arrow>
      <IconButton
        data-testid="annotate-button"
        aria-label={label}
        aria-pressed={editing}
        color={editing ? 'primary' : 'default'}
        size="small"
        disableFocusRipple={true}
        onClick={() => setEditing(!editing)}
      >
        <AnnotateIcon fontSize="inherit" />
      </IconButton>
    </Tooltip>
  )
}
