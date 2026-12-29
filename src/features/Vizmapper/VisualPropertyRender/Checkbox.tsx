import { Checkbox, FormControlLabel } from '@mui/material'
import { ComponentProps } from 'react'

import {
  getStyleDependencies,
  isStyleLoaded,
  useVisualStyleStore,
} from '../../../data/hooks/stores/VisualStyleStore'
import { useUndoStack } from '../../../data/hooks/useUndoStack'
import { IdType } from '../../../models/IdType'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { StyleDependencyName } from '../../../models/VisualStyleModel'

/**
 * One option of the network's shared style (#1155). It changes for every
 * network that uses the style, and can be undone.
 */
const StyleDependencyCheckbox = ({
  currentNetworkId,
  name,
  label,
  testId,
  size,
  slotProps,
}: {
  currentNetworkId: IdType
  name: StyleDependencyName
  label: string
  testId: string
  size?: 'small'
  slotProps?: ComponentProps<typeof FormControlLabel>['slotProps']
}) => {
  const checked = useVisualStyleStore(
    (state) => getStyleDependencies(state, currentNetworkId)[name],
  )
  const setStyleDependencies = useVisualStyleStore(
    (state) => state.setStyleDependencies,
  )
  const { postEdit } = useUndoStack()

  const handleChange = (isOn: boolean): void => {
    // The store ignores the change while the network's style has not arrived
    // from another tab. An undo step would then change that style later.
    if (!isStyleLoaded(useVisualStyleStore.getState(), currentNetworkId)) {
      return
    }
    // Before the change: a listener of it can record an edit of its own, which
    // undo must take back first. Also marks the network modified; the store
    // marks the others.
    postEdit(
      UndoCommandType.SET_STYLE_DEPENDENCY,
      `Turn ${isOn ? 'on' : 'off'} "${label}"`,
      [currentNetworkId, name, !isOn],
      [currentNetworkId, name, isOn],
      currentNetworkId,
    )
    setStyleDependencies(currentNetworkId, { [name]: isOn })
  }

  return (
    <FormControlLabel
      control={
        <Checkbox
          size={size}
          data-testid={testId}
          checked={checked}
          onChange={(event) => handleChange(event.target.checked)}
          color="primary"
        />
      }
      label={label}
      slotProps={slotProps}
    />
  )
}

export const LockSizeCheckbox = (props: { currentNetworkId: IdType }) => (
  <StyleDependencyCheckbox
    currentNetworkId={props.currentNetworkId}
    name="nodeSizeLocked"
    label="Lock node width and height"
    testId="lock-size-checkbox"
  />
)

/**
 * Desktop's "Lock Size to Node" (`nodeCustomGraphicsSizeSync`). Checked, each
 * custom graphic is drawn at the node's size; unchecked, at its own
 * Image/Chart Size.
 */
export const CUSTOM_GRAPHICS_SIZE_SYNC_LABEL = 'Lock Size to Node'

export const LockCustomGraphicsSizeCheckbox = (props: {
  currentNetworkId: IdType
}) => (
  <StyleDependencyCheckbox
    currentNetworkId={props.currentNetworkId}
    name="nodeCustomGraphicsSizeSync"
    label={CUSTOM_GRAPHICS_SIZE_SYNC_LABEL}
    testId="custom-graphics-size-sync-checkbox"
    size="small"
    slotProps={{ typography: { variant: 'body2' } }}
  />
)

export const LockColorCheckbox = (props: { currentNetworkId: IdType }) => (
  <StyleDependencyCheckbox
    currentNetworkId={props.currentNetworkId}
    name="arrowColorMatchesEdge"
    label="Edge color to arrows"
    testId="arrow-color-matches-edge-checkbox"
  />
)
