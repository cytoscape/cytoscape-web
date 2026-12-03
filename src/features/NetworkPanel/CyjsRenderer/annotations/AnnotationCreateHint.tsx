import { Box, type Theme } from '@mui/material'

import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { ANNOTATION_TYPE_LABELS } from '../../../../models/AnnotationModel'
import type { IdType } from '../../../../models/IdType'
import type { AnnotationCreateMode } from '../../../../models/StoreModel/AnnotationStoreModel'

/** The prompt for a pending create (Desktop's info line, desktop-audit §2.1). */
export const createHint = (mode: AnnotationCreateMode): string => {
  const label = ANNOTATION_TYPE_LABELS[mode.type]
  switch (mode.type) {
    case 'Arrow':
      return mode.source === undefined
        ? 'Click a text, shape or image to start the arrow (Esc to cancel)'
        : 'Click an annotation, a node or a point to end the arrow (Esc to cancel)'
    case 'Shape':
    case 'BoundedText':
      return `New ${label}: click to place it, or drag to draw its size (Esc to cancel)`
    case 'Text':
      return `New ${label}: click the canvas, then type (Esc to cancel)`
    default:
      return `New ${label}: click the canvas to place it (Esc to cancel)`
  }
}

/** Why an arrow's first click, off every annotation, did nothing. */
export const ARROW_MISS_HINT =
  'Nothing to start from there. An arrow starts on a text, shape or image annotation, not on a node, a group or empty canvas.'

/** The gestures on a selection that have no visible control. */
export const SELECTION_HINT =
  'Drag to move. Drag the round handle to rotate. Shift- or Ctrl/⌘-drag on empty canvas to select every annotation in a rectangle.'

interface AnnotationCreateHintProps {
  /** The network the renderer shows; its annotation selection is read. */
  readonly networkId: IdType
  readonly background: (theme: Theme) => string
}

/**
 * Shown over the canvas while a create is pending
 * (`data-testid="annotation-create-hint"`), and while annotations are
 * selected (`data-testid="annotation-selection-hint"`).
 */
export const AnnotationCreateHint = ({
  networkId,
  background,
}: AnnotationCreateHintProps): JSX.Element | null => {
  const mode = useAnnotationStore((state) => state.creating)
  const hasSelection = useAnnotationStore(
    (state) => (state.selected[networkId]?.length ?? 0) > 0,
  )
  if (mode === undefined && !hasSelection) return null
  return (
    <Box
      data-testid={
        mode === undefined
          ? 'annotation-selection-hint'
          : 'annotation-create-hint'
      }
      sx={{
        position: 'absolute',
        top: 2,
        left: 2,
        maxWidth: 'calc(100% - 300px)',
        backgroundColor: background,
        backdropFilter: 'blur(2px)',
        border: (theme) => `1px solid ${theme.palette.divider}`,
        borderRadius: '8px',
        px: 2,
        py: 1,
        zIndex: 1,
        pointerEvents: 'none',
        ...(mode === undefined
          ? { fontSize: '0.75rem', color: 'text.secondary' }
          : {}),
      }}
    >
      {mode === undefined ? SELECTION_HINT : createHint(mode)}
      {mode?.missed === true && (
        <Box
          role="alert"
          data-testid="annotation-create-miss"
          sx={{ color: 'warning.main', mt: 0.5 }}
        >
          {ARROW_MISS_HINT}
        </Box>
      )}
    </Box>
  )
}
