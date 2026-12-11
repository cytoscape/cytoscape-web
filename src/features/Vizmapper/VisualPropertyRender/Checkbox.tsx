import { Checkbox, FormControlLabel } from '@mui/material'
import React from 'react'

import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { IdType } from '../../../models/IdType'
import { customGraphicsSizeSync } from '../../../models/VisualStyleModel/VisualStyleOptions'

export const LockSizeCheckbox = (props: { currentNetworkId: IdType }) => {
  const { currentNetworkId } = props
  const nodeSizeLocked = useUiStateStore(
    (state) =>
      state.ui.visualStyleOptions[currentNetworkId]?.visualEditorProperties
        ?.nodeSizeLocked,
  )
  const setNetworkModified: (id: IdType, isModified: boolean) => void =
    useWorkspaceStore((state) => state.setNetworkModified)

  const setNodeSizeLockedState = useUiStateStore(
    (state) => state.setNodeSizeLockedState,
  )
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const newStatus = event.target.checked
    setNodeSizeLockedState(currentNetworkId, newStatus)
    // Writes visualStyleOptions in UiStateStore, not the visual style, and
    // records no undo entry — so it marks the network itself rather than
    // through postEdit (#680).
    setNetworkModified(currentNetworkId, true)
  }

  return (
    <FormControlLabel
      control={
        <Checkbox
          data-testid="lock-size-checkbox"
          checked={nodeSizeLocked}
          onChange={handleChange}
          color="primary"
        />
      }
      label="Lock node width and height"
    />
  )
}

/**
 * Desktop's "Lock Size to Node" (`nodeCustomGraphicsSizeSync`). Checked, each
 * custom graphic is drawn at the node's size; unchecked, at its own
 * Image/Chart Size.
 */
export const CUSTOM_GRAPHICS_SIZE_SYNC_LABEL = 'Lock Size to Node'

export const LockCustomGraphicsSizeCheckbox = (props: {
  currentNetworkId: IdType
}) => {
  const { currentNetworkId } = props
  const sizeSync = useUiStateStore((state) =>
    customGraphicsSizeSync(
      state.ui.visualStyleOptions[currentNetworkId]?.visualEditorProperties,
    ),
  )
  const setNetworkModified = useWorkspaceStore(
    (state) => state.setNetworkModified,
  )
  const setNodeCustomGraphicsSizeSync = useUiStateStore(
    (state) => state.setNodeCustomGraphicsSizeSync,
  )
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setNodeCustomGraphicsSizeSync(currentNetworkId, event.target.checked)
    // Writes visualStyleOptions in UiStateStore and records no undo entry,
    // so it marks the network itself, as the other lock checkboxes do (#680).
    setNetworkModified(currentNetworkId, true)
  }

  return (
    <FormControlLabel
      control={
        <Checkbox
          size="small"
          data-testid="custom-graphics-size-sync-checkbox"
          checked={sizeSync}
          onChange={handleChange}
          color="primary"
        />
      }
      label={CUSTOM_GRAPHICS_SIZE_SYNC_LABEL}
      slotProps={{ typography: { variant: 'body2' } }}
    />
  )
}

export const LockColorCheckbox = (props: { currentNetworkId: IdType }) => {
  const { currentNetworkId } = props
  const arrowColorMatchesEdge = useUiStateStore(
    (state) =>
      state.ui.visualStyleOptions[currentNetworkId]?.visualEditorProperties
        .arrowColorMatchesEdge,
  )
  const setNetworkModified: (id: IdType, isModified: boolean) => void =
    useWorkspaceStore((state) => state.setNetworkModified)

  const setArrowColorMatchesEdgeState = useUiStateStore(
    (state) => state.setArrowColorMatchesEdgeState,
  )
  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const newStatus = event.target.checked
    setArrowColorMatchesEdgeState(currentNetworkId, newStatus)
    setNetworkModified(currentNetworkId, true)
  }

  return (
    <FormControlLabel
      control={
        <Checkbox
          data-testid="arrow-color-matches-edge-checkbox"
          checked={arrowColorMatchesEdge}
          onChange={handleChange}
          color="primary"
        />
      }
      label="Edge color to arrows"
    />
  )
}
