import { Alert, Box, Typography } from '@mui/material'
import * as React from 'react'

import { KindCards } from '../components/KindCards'
import { AUTHORABLE_CUSTOM_GRAPHIC_KINDS } from '../utils/constants'
import type { CustomGraphicKind } from '../utils/kinds'
import { kindCategory } from '../utils/kinds'

export type { CustomGraphicKind }

interface SelectTypeStepProps {
  selectedKind: CustomGraphicKind
  onKindChange: (kind: CustomGraphicKind) => void
  hasNumericProperties?: boolean
  /** Kinds to offer. Defaults to every authorable kind. */
  availableKinds?: readonly CustomGraphicKind[]
}

export const SelectTypeStep: React.FC<SelectTypeStepProps> = ({
  selectedKind,
  onKindChange,
  hasNumericProperties = true,
  availableKinds = AUTHORABLE_CUSTOM_GRAPHIC_KINDS,
}) => {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {!hasNumericProperties && (
        <Alert severity="warning">
          <Typography variant="body2">
            This network has no numeric column in the node table. Charts need
            numeric data; gradients and images do not.
          </Typography>
        </Alert>
      )}
      <KindCards
        kinds={availableKinds}
        selectedKind={selectedKind}
        onSelect={onKindChange}
        isDisabled={(kind) =>
          kindCategory(kind) === 'chart' && !hasNumericProperties
        }
      />
    </Box>
  )
}
