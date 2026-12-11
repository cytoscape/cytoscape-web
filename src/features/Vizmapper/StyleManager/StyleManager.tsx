import MoreVertIcon from '@mui/icons-material/MoreVert'
import StarIcon from '@mui/icons-material/Star'
import UnfoldMoreIcon from '@mui/icons-material/UnfoldMore'
import {
  Box,
  Button,
  ButtonBase,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import { CyDialog } from '@/components/CyDialog'
import { deleteSharedStyle } from '@/data/hooks/stores/deleteSharedStyle'
import {
  getStyleUsage,
  isBuiltinEdited,
} from '@/data/hooks/stores/SharedStyleStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '@/data/hooks/useUndoStack'
import { logUi } from '@/debug'
import { IdType } from '@/models/IdType'
import { UndoCommandType } from '@/models/StoreModel/UndoStoreModel'
import { FALLBACK_STYLE_ID, SharedStyle } from '@/models/VisualStyleModel'
import { isFavoriteStyle } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { previewBackgroundColor } from './preview/previewBackground'
import { useStylePreviewSample } from './preview/useStylePreviewSample'
import { useStyleThumbnail } from './preview/useStyleThumbnail'
import { StyleNameDialog } from './StyleNameDialog'
import { StylePickerDialog } from './StylePickerDialog'

type DialogKind = 'none' | 'create' | 'rename' | 'delete' | 'reset'

/**
 * Style selector + management menu shown at the top of the Vizmapper panel.
 *
 * The selector is a button showing the network's style (thumbnail and name); it
 * opens StylePickerDialog, a grid of every style in the workspace registry.
 * Styles are shared (#1060): picking one assigns it to this network, and
 * editing it restyles every network that uses it.
 *
 * The MoreVert menu creates (a copy of the current style, assigned to this
 * network), duplicates, renames and deletes. Built-ins cannot be renamed or
 * deleted; an edited one can be reset to its original. When other workspace
 * networks use the same style, a notice under the row says so.
 */
export const StyleManager = (props: {
  networkId: IdType
}): React.ReactElement => {
  const { networkId } = props

  const styles = useVisualStyleStore((state) => state.styles)
  const binding = useVisualStyleStore((state) =>
    Object.prototype.hasOwnProperty.call(state.bindings, networkId)
      ? state.bindings[networkId]
      : undefined,
  )
  const bindings = useVisualStyleStore((state) => state.bindings)
  const workspaceNetworkIds = useWorkspaceStore(
    (state) => state.workspace.networkIds,
  )
  const resetBuiltinStyle = useVisualStyleStore(
    (state) => state.resetBuiltinStyle,
  )
  const assignStyle = useVisualStyleStore((state) => state.assignStyle)
  const createStyle = useVisualStyleStore((state) => state.createStyle)
  const duplicateStyle = useVisualStyleStore((state) => state.duplicateStyle)
  const renameStyle = useVisualStyleStore((state) => state.renameStyle)
  const setFavorite = useVisualStyleStore((state) => state.setFavorite)
  const activeVisualStyle = useVisualStyleStore(
    (state) => state.visualStyles[networkId],
  )

  const { postEdit } = useUndoStack()
  const sample = useStylePreviewSample(networkId)

  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const [dialog, setDialog] = useState<DialogKind>('none')
  // Separate from `dialog`: a tile's Rename / Delete opens its dialog ON TOP of
  // the picker, which must still be there when that dialog closes. Sharing one
  // state closed the picker whenever a tile action opened anything.
  const [pickerOpen, setPickerOpen] = useState(false)
  // Which style the open Rename / Delete dialog acts on, captured when it
  // opened (a tile's style, or this network's for the MoreVert menu). Never
  // re-derived: another tab can delete it meanwhile, and falling back to this
  // network's style would make the same button act on a different style.
  const [targetStyleId, setTargetStyleId] = useState<IdType | undefined>()

  const ownStyle = (styleId: IdType | undefined): SharedStyle | undefined =>
    styleId !== undefined &&
    Object.prototype.hasOwnProperty.call(styles, styleId)
      ? styles[styleId]
      : undefined

  // A binding whose style has not arrived from another tab yet is drawn with
  // the fallback.
  const activeEntry = ownStyle(binding?.styleId) ?? ownStyle(FALLBACK_STYLE_ID)
  const activeStyleId = binding?.styleId ?? ''

  const { dataUrl: activeThumbnail } = useStyleThumbnail(
    activeVisualStyle,
    sample,
  )

  if (binding === undefined || activeEntry === undefined) {
    return <></>
  }

  const closeMenu = (): void => setMenuAnchor(null)

  // Undefined once the dialog's style is gone (deleted in another tab):
  // the dialog then confirms nothing.
  const targetEntry = ownStyle(targetStyleId)

  const openDialogFor = (kind: DialogKind, styleId: IdType): void => {
    setTargetStyleId(styleId)
    setDialog(kind)
  }

  const closeDialog = (): void => {
    setDialog('none')
    setTargetStyleId(undefined)
  }

  /** Close the picker too: for actions that finish the browse (assign). */
  const closeAll = (): void => {
    closeDialog()
    setPickerOpen(false)
  }

  const handleSwitch = (styleId: IdType): void => {
    // Read fresh: New Style assigns a style created in the same callback,
    // which this render's `styles` does not have yet
    const current = useVisualStyleStore.getState()
    const previousStyleId = current.bindings[networkId]?.styleId
    const target = Object.prototype.hasOwnProperty.call(current.styles, styleId)
      ? current.styles[styleId]
      : undefined
    if (
      previousStyleId === undefined ||
      target === undefined ||
      styleId === previousStyleId
    ) {
      return
    }
    // Undoable: undoing it restores the previous style BEFORE any older edit
    // replays, so those edits land on the style they were recorded under. Only
    // the ids travel on the stack, never style content. Recorded BEFORE the
    // assignment: it notifies listeners (style:assigned), and an assignment
    // one makes in response must land on the stack after this one.
    postEdit(
      UndoCommandType.ASSIGN_STYLE,
      `Use style "${target.name}"`,
      [networkId, previousStyleId],
      [networkId, styleId],
      // Explicit: this is the network the assignment changed, which is not
      // necessarily the one postEdit would infer on this render.
      networkId,
    )
    assignStyle(networkId, styleId)
    logUi.info(`[StyleManager]: Assigned style ${styleId}`, { networkId })
  }

  const handleCreate = (name: string): void => {
    if (activeVisualStyle === undefined) {
      return
    }
    // A new style with this network's current look (bypasses stay with the
    // network), used by this network from now on.
    handleSwitch(createStyle(name, activeVisualStyle))
  }

  const handleDuplicate = (styleId: IdType = activeStyleId): void => {
    // A new style no network uses yet: nothing a network draws changed.
    duplicateStyle(styleId)
  }

  const handleRename = (name: string): void => {
    if (targetEntry === undefined) {
      return
    }
    // The store marks every network using the style modified: the name is
    // in each one's CX2, and a rename records no undo entry (#680, #1060)
    renameStyle(targetEntry.id, name)
  }

  const handleDelete = (): void => {
    if (targetEntry !== undefined) {
      // Clears the undo history of, and marks modified, every network it
      // moves.
      deleteSharedStyle(targetEntry.id)
    }
    closeDialog()
  }

  const handleReset = (): void => {
    if (targetEntry !== undefined) {
      // Not undoable. The store marks every network using it modified.
      resetBuiltinStyle(targetEntry.id)
    }
    closeDialog()
  }

  // Workspace networks only: Hierarchy Viewer subnetworks are not counted
  const usage = getStyleUsage({ bindings }, workspaceNetworkIds)
  const usageOf = (styleId: IdType | undefined): number =>
    styleId !== undefined &&
    Object.prototype.hasOwnProperty.call(usage, styleId)
      ? usage[styleId]
      : 0
  const sharedWith = usageOf(activeStyleId)
  const isBuiltin = activeEntry.kind === 'builtin'
  const isFavorite = isFavoriteStyle(activeEntry)
  // Favorites (#1070): in place, not undoable, marks nothing modified
  const toggleFavorite = (styleId: IdType): void => {
    const style = ownStyle(styleId)
    if (style !== undefined) {
      setFavorite(styleId, !isFavoriteStyle(style))
    }
  }
  const usingCount = usageOf(targetEntry?.id)
  const usesText = (count: number): string =>
    `${count} network${count === 1 ? ' uses' : 's use'} it`

  return (
    <Box
      data-testid="style-manager"
      sx={{
        p: 1,
        backgroundColor: 'background.default',
        borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center' }}>
        <Tooltip title={`${activeEntry.name} — click to browse styles`}>
          <ButtonBase
            onClick={() => setPickerOpen(true)}
            data-testid="style-manager-picker-button"
            sx={{
              flexGrow: 1,
              minWidth: 0,
              px: 0.5,
              py: 0.5,
              gap: 0.75,
              justifyContent: 'flex-start',
              backgroundColor: 'background.paper',
              border: (theme) => `1px solid ${theme.palette.divider}`,
              borderRadius: 1,
              '&:hover': { borderColor: 'text.primary' },
            }}
          >
            {/* The live style, visible without opening anything. */}
            <Box
              sx={{
                width: 32,
                height: 30,
                flexShrink: 0,
                borderRadius: 1,
                // The thumbnail's own background, so a dark style does not show
                // a white box while its thumbnail renders
                backgroundColor: previewBackgroundColor(activeVisualStyle),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                border: (theme) => `1px solid ${theme.palette.divider}`,
              }}
            >
              {activeThumbnail !== undefined && (
                <Box
                  component="img"
                  src={activeThumbnail}
                  alt=""
                  data-testid="style-manager-active-thumbnail"
                  sx={{
                    width: 'fit-content',
                    height: '100%',
                    display: 'block',
                  }}
                />
              )}
            </Box>
            <Typography
              variant="body2"
              data-testid="style-manager-active-name"
              sx={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {activeEntry.name}
            </Typography>
            {isFavorite && (
              <StarIcon
                fontSize="small"
                titleAccess="Favorite"
                data-testid="style-manager-favorite-star"
                sx={{ ml: 0.5, flexShrink: 0, color: 'warning.main' }}
              />
            )}
            <UnfoldMoreIcon sx={{ ml: 'auto', color: 'action.active' }} />
          </ButtonBase>
        </Tooltip>
        <Tooltip title="Manage styles">
          <IconButton
            size="small"
            sx={{ ml: 0.5 }}
            onClick={(e) => setMenuAnchor(e.currentTarget)}
            data-testid="style-manager-menu-button"
          >
            <MoreVertIcon />
          </IconButton>
        </Tooltip>
        <Menu
          anchorEl={menuAnchor}
          open={menuAnchor !== null}
          onClose={closeMenu}
        >
          <MenuItem
            onClick={() => {
              closeMenu()
              setDialog('create')
            }}
            data-testid="style-manager-new-menu-item"
          >
            <ListItemText>New Style (copy of current)…</ListItemText>
          </MenuItem>
          <MenuItem
            onClick={() => {
              closeMenu()
              handleDuplicate()
            }}
            data-testid="style-manager-duplicate-menu-item"
          >
            <ListItemText>Duplicate Current Style</ListItemText>
          </MenuItem>
          {!isBuiltin && (
            // Presets are always available: they have no favorite state
            <MenuItem
              onClick={() => {
                closeMenu()
                toggleFavorite(activeStyleId)
              }}
              data-testid="style-manager-favorite-menu-item"
            >
              <ListItemText>
                {isFavorite
                  ? 'Remove Current Style from Favorites'
                  : 'Add Current Style to Favorites'}
              </ListItemText>
            </MenuItem>
          )}
          <MenuItem
            // A built-in's name never changes
            disabled={isBuiltin}
            onClick={() => {
              closeMenu()
              openDialogFor('rename', activeStyleId)
            }}
            data-testid="style-manager-rename-menu-item"
          >
            <ListItemText>Rename Current Style…</ListItemText>
          </MenuItem>
          <MenuItem
            // Built-ins cannot be deleted; deleting another style moves its
            // networks to Minimal
            disabled={isBuiltin}
            onClick={() => {
              closeMenu()
              openDialogFor('delete', activeStyleId)
            }}
            data-testid="style-manager-delete-menu-item"
          >
            <ListItemText>Delete Current Style…</ListItemText>
          </MenuItem>
          {isBuiltin && (
            <MenuItem
              // Nothing to reset until the built-in has been edited
              disabled={!isBuiltinEdited(activeEntry)}
              onClick={() => {
                closeMenu()
                openDialogFor('reset', activeStyleId)
              }}
              data-testid="style-manager-reset-menu-item"
            >
              <ListItemText>Reset to Original…</ListItemText>
            </MenuItem>
          )}
        </Menu>
      </Box>

      {sharedWith > 1 && (
        // A style is shared: an edit here restyles the other networks too
        <Typography
          variant="caption"
          data-testid="style-manager-shared-notice"
          sx={{ color: 'text.secondary', display: 'block', mt: 0.5, px: 0.5 }}
        >
          Used by {sharedWith} networks — changes apply to all.
        </Typography>
      )}

      <StylePickerDialog
        open={pickerOpen}
        networkId={networkId}
        onClose={closeAll}
        onSwitch={(styleId) => {
          handleSwitch(styleId)
          closeAll()
        }}
        onRename={(styleId) => openDialogFor('rename', styleId)}
        onDuplicate={(styleId) => handleDuplicate(styleId)}
        onDelete={(styleId) => openDialogFor('delete', styleId)}
        onReset={(styleId) => openDialogFor('reset', styleId)}
        onToggleFavorite={toggleFavorite}
      />

      <StyleNameDialog
        open={dialog === 'create'}
        title="New Style"
        confirmLabel="Create"
        initialName="New Style"
        onConfirm={handleCreate}
        onClose={closeDialog}
      />
      <StyleNameDialog
        open={dialog === 'rename'}
        title="Rename Style"
        confirmLabel="Rename"
        initialName={targetEntry?.name ?? ''}
        onConfirm={handleRename}
        onClose={closeDialog}
      />
      <CyDialog
        open={dialog === 'delete'}
        data-testid="style-manager-delete-dialog"
      >
        <DialogTitle>Delete Style</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {targetEntry === undefined ? (
              'This style no longer exists.'
            ) : (
              <>
                Delete the style &ldquo;{targetEntry.name}&rdquo;?{' '}
                {usingCount === 0
                  ? 'No network uses it.'
                  : `${usesText(usingCount)} and will use “Minimal” instead.`}{' '}
                {isFavoriteStyle(targetEntry) &&
                  'It is also removed from your Favorites. '}
                This cannot be undone.
              </>
            )}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={closeDialog}
            data-testid="style-manager-delete-cancel-button"
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={targetEntry === undefined}
            onClick={handleDelete}
            data-testid="style-manager-delete-confirm-button"
          >
            Delete
          </Button>
        </DialogActions>
      </CyDialog>
      <CyDialog
        open={dialog === 'reset'}
        data-testid="style-manager-reset-dialog"
      >
        <DialogTitle>Reset Style</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {targetEntry === undefined ? (
              'This style no longer exists.'
            ) : (
              <>
                Reset &ldquo;{targetEntry.name}&rdquo; to the original?{' '}
                {usingCount === 0
                  ? 'No network uses it.'
                  : `${usesText(usingCount)}.`}{' '}
                This cannot be undone.
              </>
            )}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            onClick={closeDialog}
            data-testid="style-manager-reset-cancel-button"
          >
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={targetEntry === undefined}
            onClick={handleReset}
            data-testid="style-manager-reset-confirm-button"
          >
            Reset
          </Button>
        </DialogActions>
      </CyDialog>
    </Box>
  )
}
