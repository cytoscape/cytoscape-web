import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import RestartAltIcon from '@mui/icons-material/RestartAlt'
import SearchIcon from '@mui/icons-material/Search'
import {
  Box,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material'
import { useEffect, useState } from 'react'

import { CyDialog } from '@/components/CyDialog'
import {
  getStyleUsage,
  isBuiltinEdited,
} from '@/data/hooks/stores/SharedStyleStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { SharedStyle } from '@/models/VisualStyleModel'
import { PRESET_VISUAL_STYLES } from '@/models/VisualStyleModel/impl/presetVisualStyles'
import { isFavoriteStyle } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { FavoriteIcon } from './FavoriteIcon'
import { StyleTile, StyleTileAction } from './StyleTile'

export interface StylePickerDialogProps {
  open: boolean
  networkId: IdType
  onClose: () => void
  /** Use another style for this network. Records an undoable edit. */
  onSwitch: (styleId: IdType) => void
  onRename: (styleId: IdType) => void
  onDuplicate: (styleId: IdType) => void
  onDelete: (styleId: IdType) => void
  /** Reset an edited built-in to what it ships with. */
  onReset: (styleId: IdType) => void
  /** Make a workspace style a favorite, or a plain style again (#1070). */
  onToggleFavorite: (styleId: IdType) => void
}

const matches = (name: string, query: string): boolean =>
  query.trim() === '' || name.toLowerCase().includes(query.trim().toLowerCase())

/** By name, with the built-in presets after every other style. */
const compareStyles = (a: SharedStyle, b: SharedStyle): number => {
  if (a.kind !== b.kind) {
    return a.kind === 'builtin' ? 1 : -1
  }
  return a.name.localeCompare(b.name)
}

/**
 * What a click does. A style is shared, so using one here also ties this
 * network to its later edits.
 */
const CLICK_HINT =
  'Click to use — changes to a style apply to every network using it'

/** One line on what a built-in is for, shown as its tile's secondary text. */
const PRESET_DESCRIPTIONS: ReadonlyMap<IdType, string> = new Map(
  PRESET_VISUAL_STYLES.map((preset) => [preset.id, preset.description]),
)

/**
 * Modal style picker: a thumbnail grid of every style in the workspace
 * registry (#1060, SHARED_VISUAL_STYLES.md). Styles are shared, so a click
 * assigns the style to this network; nothing is copied. Editing a style then
 * restyles every network that uses it.
 *
 * One grid, by name, with the built-in presets last (#1094). Icons tell the
 * kinds apart: a filled star for the user's favorites (#1070), a lock for presets. The
 * network's own style is marked by its ring and check badge, wherever it sits;
 * every tile used by a workspace network shows how many.
 */
export const StylePickerDialog = (
  props: StylePickerDialogProps,
): React.ReactElement => {
  const {
    open,
    networkId,
    onClose,
    onSwitch,
    onRename,
    onDuplicate,
    onDelete,
    onReset,
    onToggleFavorite,
  } = props

  const styles = useVisualStyleStore((state) => state.styles)
  const bindings = useVisualStyleStore((state) => state.bindings)
  const networkIds = useWorkspaceStore((state) => state.workspace.networkIds)

  const [query, setQuery] = useState('')

  // Reset the query on each open: a stale filter from last time reads as an
  // empty picker.
  useEffect(() => {
    if (open) {
      setQuery('')
    }
  }, [open])

  const assignedId = Object.prototype.hasOwnProperty.call(bindings, networkId)
    ? bindings[networkId].styleId
    : undefined
  // Workspace networks only: Hierarchy Viewer subnetworks are not counted
  const usage = getStyleUsage({ bindings }, networkIds)

  const visible = (style: SharedStyle): boolean =>
    matches(style.name, query) ||
    matches(PRESET_DESCRIPTIONS.get(style.id) ?? '', query)
  const visibleStyles = Object.values(styles)
    .filter(visible)
    .sort(compareStyles)

  // A network never opened has no binding yet: its style is still in the CX2
  // on the server and joins the registry when the network is opened.
  const unopenedCount = networkIds.filter(
    (id) => !Object.prototype.hasOwnProperty.call(bindings, id),
  ).length

  const actionsFor = (style: SharedStyle): StyleTileAction[] =>
    style.kind === 'builtin'
      ? [
          {
            id: 'duplicate',
            label: 'Duplicate',
            icon: <ContentCopyIcon fontSize="small" />,
            onSelect: () => onDuplicate(style.id),
          },
          {
            id: 'reset',
            label: 'Reset to Original',
            icon: <RestartAltIcon fontSize="small" />,
            onSelect: () => onReset(style.id),
            // Nothing to reset until the built-in has been edited
            disabled: !isBuiltinEdited(style),
          },
        ]
      : [
          {
            id: 'rename',
            label: 'Rename…',
            icon: <EditIcon fontSize="small" />,
            onSelect: () => onRename(style.id),
          },
          {
            id: 'duplicate',
            label: 'Duplicate',
            icon: <ContentCopyIcon fontSize="small" />,
            onSelect: () => onDuplicate(style.id),
          },
          {
            id: 'favorite',
            label: 'Favorite',
            icon: <FavoriteIcon favorite={isFavoriteStyle(style)} />,
            checked: isFavoriteStyle(style),
            onSelect: () => onToggleFavorite(style.id),
          },
          {
            id: 'delete',
            label: 'Delete',
            icon: <DeleteIcon fontSize="small" />,
            divider: true,
            onSelect: () => onDelete(style.id),
          },
        ]

  const tile = (style: SharedStyle): React.ReactElement => (
    <StyleTile
      key={style.id}
      name={style.name}
      provenance={PRESET_DESCRIPTIONS.get(style.id)}
      visualStyle={style.visualStyle}
      selected={style.id === assignedId}
      actions={actionsFor(style)}
      usageCount={
        Object.prototype.hasOwnProperty.call(usage, style.id)
          ? usage[style.id]
          : 0
      }
      favorite={isFavoriteStyle(style)}
      builtin={style.kind === 'builtin'}
      testId={`style-picker-tile-${style.id}`}
      onToggleFavorite={() => onToggleFavorite(style.id)}
      onClick={() => onSwitch(style.id)}
    />
  )

  return (
    <CyDialog
      open={open}
      // Nothing to lose here: every action applies at once
      onDismiss={onClose}
      fullWidth
      maxWidth="md"
      data-testid="style-picker-dialog"
    >
      <DialogTitle sx={{ pb: 1 }}>Styles</DialogTitle>
      {/* Outside DialogContent, which is the part of the dialog that scrolls:
        the search and the hint stay in place while the grid scrolls. */}
      <Box sx={{ px: 3, pb: 1 }}>
        <TextField
          size="small"
          fullWidth
          autoFocus
          placeholder="Search styles"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          inputProps={{ 'data-testid': 'style-picker-search' }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
        {visibleStyles.length > 0 && (
          <Typography
            variant="caption"
            data-testid="style-picker-click-hint"
            sx={{ color: 'text.secondary', display: 'block', mt: 1 }}
          >
            {CLICK_HINT}
          </Typography>
        )}
      </Box>
      <DialogContent dividers sx={{ pt: 1 }}>
        {visibleStyles.length > 0 ? (
          <Box
            // Not a listbox: its options cannot hold the tiles' buttons
            role="grid"
            aria-label="Styles"
            data-testid="style-picker-grid"
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
              // Every row as tall as the tallest tile
              gridAutoRows: '1fr',
              gap: 1,
            }}
          >
            {/* A grid's cells need a row. One for all: how many tiles fit on a
                line is up to the CSS grid, which ignores this box. */}
            <Box role="row" sx={{ display: 'contents' }}>
              {visibleStyles.map(tile)}
            </Box>
          </Box>
        ) : (
          <Typography
            variant="body2"
            sx={{ color: 'text.secondary', py: 2 }}
            data-testid="style-picker-no-matches"
          >
            No styles match &ldquo;{query}&rdquo;.
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        {unopenedCount > 0 && (
          <Typography
            variant="caption"
            sx={{
              color: 'text.secondary',
              display: 'block',
              ml: 2,
              mr: 'auto',
            }}
            data-testid="style-picker-unopened-note"
          >
            {unopenedCount} network{unopenedCount === 1 ? '' : 's'} in this
            workspace {unopenedCount === 1 ? 'has' : 'have'} not been opened
            yet, so {unopenedCount === 1 ? 'its' : 'their'} styles are not
            listed here.
          </Typography>
        )}
        <Button
          variant="outlined"
          onClick={onClose}
          data-testid="style-picker-close-button"
        >
          Close
        </Button>
      </DialogActions>
    </CyDialog>
  )
}
