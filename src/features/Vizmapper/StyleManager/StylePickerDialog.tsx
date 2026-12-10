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
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { IdType } from '@/models/IdType'
import { SharedStyle } from '@/models/VisualStyleModel'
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
}

const matches = (name: string, query: string): boolean =>
  query.trim() === '' || name.toLowerCase().includes(query.trim().toLowerCase())

const Section = (props: {
  title: string
  hint: string
  children: React.ReactNode
  testId: string
}): React.ReactElement => (
  <Box sx={{ mb: 2 }} data-testid={props.testId}>
    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
      {props.title}
    </Typography>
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
 * Sections: this network's style, the other workspace styles, and the
 * built-in presets. Their final layout and names come with phase 6 of #1060.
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
  const assigned = all.filter((style) => style.id === assignedId)
  const workspace = all
    .filter((style) => style.kind === 'workspace' && style.id !== assignedId)
    .sort((a, b) => a.name.localeCompare(b.name))
  const builtins = all.filter((style) => style.kind === 'builtin')

  const visible = (style: SharedStyle): boolean =>
    matches(style.name, query) ||
    matches(PRESET_DESCRIPTIONS.get(style.id) ?? '', query)
  const visibleAssigned = assigned.filter(visible)
  const visibleWorkspace = workspace.filter(visible)
  const visibleBuiltins = builtins.filter(visible)

  // A network never opened has no binding yet: its style is still in the CX2
  // on the server and joins the registry when the network is opened.
  const unopenedCount = networkIds.filter(
    (id) => !Object.prototype.hasOwnProperty.call(bindings, id),
  ).length

  const actionsFor = (style: SharedStyle): StyleTileAction[] =>
    style.kind === 'builtin'
      ? [{ label: 'Duplicate', onSelect: () => onDuplicate(style.id) }]
      : [
          { label: 'Rename', onSelect: () => onRename(style.id) },
          { label: 'Duplicate', onSelect: () => onDuplicate(style.id) },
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
      testId={`${testPrefix}-${style.id}`}
    />
  )

  const nothingMatches =
    visibleAssigned.length === 0 &&
    visibleWorkspace.length === 0 &&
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
        {visibleAssigned.length > 0 && (
          <Section
            title="This Network"
            hint="The style this network uses"
            testId="style-picker-section-local"
          >
            {visibleAssigned.map((style) => tile(style, 'style-picker-local'))}
          </Section>
        )}

        {visibleWorkspace.length > 0 && (
          <Section
            title="Other Styles"
            hint="Click to use — changes to a style apply to every network using it"
            testId="style-picker-section-workspace"
          >
            {visibleWorkspace.map((style) =>
              tile(style, 'style-picker-workspace'),
            )}
          </Section>
        )}

        {visibleBuiltins.length > 0 && (
          <Section
            title="General Styles"
            hint="Click to use"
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
