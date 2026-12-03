import { Box, type Theme } from '@mui/material'

import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { ANNOTATION_TYPE_LABELS } from '../../../../models/AnnotationModel'
import type { AnnotationCreateMode } from '../../../../models/StoreModel/AnnotationStoreModel'

/** The prompt for a pending create (Desktop's info line, desktop-audit §2.1). */
export const createHint = (mode: AnnotationCreateMode): string => {
  if (mode.type === 'Arrow') {
    return mode.source === undefined
      ? 'New Arrow: click the annotation it starts from (Esc to cancel)'
      : 'New Arrow: click an annotation, a node or a point to end it (Esc to cancel)'
  }
  return `New ${ANNOTATION_TYPE_LABELS[mode.type]}: click the canvas to place it (Esc to cancel)`
}

interface AnnotationCreateHintProps {
  readonly background: (theme: Theme) => string
}

/** Shown over the canvas while a create is pending. */
export const AnnotationCreateHint = ({
  background,
}: AnnotationCreateHintProps): JSX.Element | null => {
  const mode = useAnnotationStore((state) => state.creating)
  if (mode === undefined) return null
  return (
    <Box
      data-testid="annotation-create-hint"
      sx={{
        position: 'absolute',
        top: 2,
        left: 2,
        backgroundColor: background,
        backdropFilter: 'blur(2px)',
        border: (theme) => `1px solid ${theme.palette.divider}`,
        borderRadius: '8px',
        px: 2,
        py: 1,
        zIndex: 1,
        pointerEvents: 'none',
      }}
    >
      {createHint(mode)}
    </Box>
  )
}
