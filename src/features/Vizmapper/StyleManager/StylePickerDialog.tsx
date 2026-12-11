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
import { isFavoriteStyle } from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { PRESET_VISUAL_STYLES } from '@/models/VisualStyleModel/impl/presetVisualStyles'
import { useStylePreviewSample } from './preview/useStylePreviewSample'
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

const Section = (props: {
  /** None for the workspace styles, which come first without a header. */
  title?: string
  hint: string
  children: React.ReactNode
  testId: string
}): React.ReactElement => (
  <Box sx={{ mb: 2 }} data-testid={props.testId}>
    {props.title !== undefined && (
      <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
        {props.title}
      </Typography>
    )}
    {/* The hint says what a click does there: a style is shared, so using
        one here also ties this network to its later edits. */}
    <Typography
      variant="caption"
      sx={{ color: 'text.secondary', display: 'block', mb: 0.75 }}
    >
      {props.hint}
    </Typography>
    <Box
      role="listbox"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
        gap: 1,
      }}
    >
      {props.children}
    </Box>
  </Box>
)

/**
 * What a click does, said once, in the first section: it holds for every
 * section. A style is shared, so using one here also ties this network to its
 * later edits.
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
 * Three groups: the workspace styles, by name and with no header; the user's
 * **Favorites** (#1070), by name, starred, shown when there is one; then the
 * built-in **Presets**. The network's own style is marked by its ring and
 * check badge, wherever it sits; every tile used by a workspace network
 * shows how many.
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

  const sample = useStylePreviewSample(networkId)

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
  const all = Object.values(styles)
  const byName = (a: SharedStyle, b: SharedStyle): number =>
    a.name.localeCompare(b.name)
  const workspace = all
    .filter((style) => style.kind === 'workspace' && !isFavoriteStyle(style))
    .sort(byName)
  const favorites = all.filter(isFavoriteStyle).sort(byName)
  const builtins = all.filter((style) => style.kind === 'builtin')
  // Workspace networks only: Hierarchy Viewer subnetworks are not counted
  const usage = getStyleUsage({ bindings }, networkIds)

  const visible = (style: SharedStyle): boolean =>
    matches(style.name, query) ||
    matches(PRESET_DESCRIPTIONS.get(style.id) ?? '', query)
  const visibleWorkspace = workspace.filter(visible)
  const visibleFavorites = favorites.filter(visible)
  const visibleBuiltins = builtins.filter(visible)

  // A network never opened has no binding yet: its style is still in the CX2
  // on the server and joins the registry when the network is opened.
  const unopenedCount = networkIds.filter(
    (id) => !Object.prototype.hasOwnProperty.call(bindings, id),
  ).length

  const actionsFor = (style: SharedStyle): StyleTileAction[] =>
    style.kind === 'builtin'
      ? [
          { label: 'Duplicate', onSelect: () => onDuplicate(style.id) },
          {
            label: 'Reset to Original',
            onSelect: () => onReset(style.id),
            // Nothing to reset until the built-in has been edited
            disabled: !isBuiltinEdited(style),
          },
        ]
      : [
          { label: 'Rename', onSelect: () => onRename(style.id) },
          { label: 'Duplicate', onSelect: () => onDuplicate(style.id) },
          {
            label: isFavoriteStyle(style)
              ? 'Remove from Favorites'
              : 'Add to Favorites',
            onSelect: () => onToggleFavorite(style.id),
          },
          { label: 'Delete', onSelect: () => onDelete(style.id) },
        ]

  const tile = (style: SharedStyle, testPrefix: string) => (
    <StyleTile
      key={style.id}
      name={style.name}
      provenance={PRESET_DESCRIPTIONS.get(style.id)}
      visualStyle={style.visualStyle}
      sample={sample}
      selected={style.id === assignedId}
      onClick={() => onSwitch(style.id)}
      actions={actionsFor(style)}
      usageCount={
        Object.prototype.hasOwnProperty.call(usage, style.id)
          ? usage[style.id]
          : 0
      }
      favorite={isFavoriteStyle(style)}
      testId={`${testPrefix}-${style.id}`}
    />
  )

  const nothingMatches =
    visibleWorkspace.length === 0 &&
    visibleFavorites.length === 0 &&
    visibleBuiltins.length === 0

  return (
    <CyDialog
      open={open}
      fullWidth
      maxWidth="md"
      data-testid="style-picker-dialog"
    >
      <DialogTitle sx={{ pb: 1 }}>Styles</DialogTitle>
      {/* Outside DialogContent, which is the part of the dialog that scrolls:
        the search stays in place while the sections scroll under it. */}
      <Box sx={{ px: 3, pb: 2 }}>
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
      </Box>
      <DialogContent sx={{ pt: 0 }}>
        {visibleWorkspace.length > 0 ? (
          <Section hint={CLICK_HINT} testId="style-picker-section-workspace">
            {visibleWorkspace.map((style) =>
              tile(style, 'style-picker-workspace'),
            )}
          </Section>
        ) : (
          !nothingMatches && (
            // No plain workspace style shown: the hint, which holds for
            // every section, stands on its own
            <Typography
              variant="caption"
              data-testid="style-picker-click-hint"
              sx={{ color: 'text.secondary', display: 'block', mb: 1 }}
            >
              {CLICK_HINT}
            </Typography>
          )
        )}

        {visibleFavorites.length > 0 && (
          <Section
            title="Favorites"
            hint="Kept in this browser when you open another workspace."
            testId="style-picker-section-favorites"
          >
            {visibleFavorites.map((style) =>
              tile(style, 'style-picker-favorite'),
            )}
          </Section>
        )}

        {visibleBuiltins.length > 0 && (
          <Section
            title="Presets"
            // "Click to use" once, in the first section's hint: it holds for all
            hint="Styles that come with Cytoscape Web. You can change them, and reset them to the original."
            testId="style-picker-section-presets"
          >
            {visibleBuiltins.map((style) => tile(style, 'style-picker-preset'))}
          </Section>
        )}

        {nothingMatches && (
          <Typography
            variant="body2"
            sx={{ color: 'text.secondary', py: 2 }}
            data-testid="style-picker-no-matches"
          >
            No styles match &ldquo;{query}&rdquo;.
          </Typography>
        )}

        {unopenedCount > 0 && (
          <Typography
            variant="caption"
            sx={{ color: 'text.secondary', display: 'block', mt: 1 }}
            data-testid="style-picker-unopened-note"
          >
            {unopenedCount} network{unopenedCount === 1 ? '' : 's'} in this
            workspace {unopenedCount === 1 ? 'has' : 'have'} not been opened
            yet, so {unopenedCount === 1 ? 'its' : 'their'} styles are not
            listed here.
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} data-testid="style-picker-close-button">
          Close
        </Button>
      </DialogActions>
    </CyDialog>
  )
}
