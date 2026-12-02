import { Box, Button, TextField, Typography } from '@mui/material'
import { useState } from 'react'
import React from 'react'

import { IdType } from '../../../models/IdType'
import { ValueTypeName } from '../../../models/TableModel'
import { serializedStringIsValid } from '../../../models/TableModel/impl/valueTypeImpl'
import { getDefaultVisualStyle } from '../../../models/VisualStyleModel/impl/defaultVisualStyle'
import {
  NodeVisualPropertyName,
  VisualPropertyName,
} from '../../../models/VisualStyleModel/VisualPropertyName'
import { LockSizeCheckbox } from './Checkbox'

export function NumberInput(props: {
  currentValue: number | null
  onValueChange: (value: number) => void
  closePopover: () => void
  currentNetworkId: IdType
  vpName: VisualPropertyName
  showCheckbox?: boolean
}): React.ReactElement {
  const {
    onValueChange,
    currentValue,
    vpName,
    closePopover,
    currentNetworkId,
    showCheckbox,
  } = props
  const isSize =
    vpName === NodeVisualPropertyName.NodeHeight ||
    vpName === NodeVisualPropertyName.NodeWidth
  const [value, setValue] = useState(String(currentValue ?? 0))
  const strValueIsValid = (value: string): boolean => {
    if (
      serializedStringIsValid(ValueTypeName.Integer, value) ||
      serializedStringIsValid(ValueTypeName.Double, value) ||
      serializedStringIsValid(ValueTypeName.Long, value)
    ) {
      const numValue = Number(value)
      const maxVal = getDefaultVisualStyle()[vpName]?.maxVal
      // Infinity parses as a number, but JSON has no Infinity, so it would be
      // saved as null. Only accept finite values, as the app-api does.
      if (
        Number.isFinite(numValue) &&
        numValue >= 0 &&
        (maxVal === undefined || numValue <= maxVal)
      )
        return true
    }
    return false
  }
  const [isValid, setValueIsValid] = useState(strValueIsValid(value))

  React.useEffect(() => {
    setValue(String(currentValue ?? 0))
  }, [currentValue])

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <TextField
        data-testid="number-input-textfield"
        value={value}
        error={!isValid}
        onChange={(e) => {
          setValue(e.target.value)
          setValueIsValid(strValueIsValid(e.target.value))
        }}
        sx={{ width: '100%', p: 0.25 }}
      >
        <Typography variant="h6">{value}</Typography>
      </TextField>
      {isSize && showCheckbox && (
        <LockSizeCheckbox currentNetworkId={currentNetworkId} />
      )}
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          p: 0.25,
        }}
      >
        <Button
          data-testid="number-input-cancel-button"
          variant="outlined"
          onClick={() => {
            setValue(String(currentValue ?? 0))
            setValueIsValid(strValueIsValid(String(currentValue ?? 0)))
            closePopover()
          }}
        >
          Cancel
        </Button>
        <Button
          data-testid="number-input-confirm-button"
          variant="contained"
          disabled={!isValid}
          onClick={() => {
            const nextValue = Number(Number(value).toFixed(4))
            if (!isNaN(nextValue)) {
              onValueChange(nextValue)
            }
            closePopover()
          }}
        >
          Confirm
        </Button>
      </Box>
    </Box>
  )
}

export function NumberRender(props: { value: number }): React.ReactElement {
  const { value } = props
  let displayValue = value ?? 0

  displayValue =
    displayValue.toFixed != null
      ? Number(displayValue.toFixed(0))
      : displayValue
  return (
    <Box>
      <Typography sx={{ fontSize: 14 }} variant="body1">
        {displayValue}
      </Typography>
    </Box>
  )
}
