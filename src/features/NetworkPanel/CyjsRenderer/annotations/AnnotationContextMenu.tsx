import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import ContentPasteIcon from '@mui/icons-material/ContentPaste'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import {
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Typography,
} from '@mui/material'
import type { MouseEvent } from 'react'

import { TYPE_ICONS } from '@/features/AnnotationPanel/annotationTypeIcons'
import {
  annotationReorderKeyShortcuts,
  annotationReorderShortcutLabel,
} from '@/features/ToolBar/EditMenu/useAnnotationShortcuts'
import {
  canPasteStyleOnto,
  copySelectedAnnotationStyle,
  deleteSelectedAnnotations,
  moveSelectedToCanvas,
  pasteAnnotationStyle,
  reorderSelectedAnnotations,
  type ReorderKind,
} from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import {
  AnnotationType,
  CREATABLE_TYPES,
} from '../../../../models/AnnotationModel'
import type { IdType } from '../../../../models/IdType'

/** The order rows, front-most command first, as Desktop lists them */
const REORDER_ROWS: readonly { kind: ReorderKind; label: string }[] = [
  { kind: 'front', label: 'Bring Annotations to Front' },
  { kind: 'forward', label: 'Bring Annotations Forward' },
  { kind: 'backward', label: 'Send Annotations Backward' },
  { kind: 'back', label: 'Send Annotations to Back' },
]

const ArrowIcon = TYPE_ICONS[AnnotationType.Arrow]

const isBackdrop = (target: EventTarget): boolean =>
  target instanceof HTMLElement &&
  target.classList.contains('MuiModal-backdrop')

interface AnnotationContextMenuProps {
  /** Viewport position to open at; `undefined` keeps the menu closed. */
  readonly anchor: { top: number; left: number } | undefined
  readonly networkId: IdType
  readonly onClose: () => void
}

/**
 * Right-click menu of the selected annotations. Labels follow
 * Desktop's Edit and canvas menus, except "Delete" for its "Remove". Each
 * item is one undo entry. `inset` lines up the rows that have no icon.
 */
export const AnnotationContextMenu = ({
  anchor,
  networkId,
  onClose,
}: AnnotationContextMenuProps): JSX.Element => {
  const selected = useAnnotationStore((s) => s.selected[networkId])
  const list = useAnnotationStore((s) => s.annotations[networkId])
  const held = useAnnotationStore((s) => s.styleClipboard)
  // The one selected annotation, when exactly one is.
  const single =
    selected?.length === 1
      ? list?.find((a) => a.uuid.toLowerCase() === selected[0].toLowerCase())
      : undefined
  // Desktop starts an arrow from any annotation but an arrow or a group.
  const canStartArrow =
    single !== undefined &&
    single.type !== AnnotationType.Arrow &&
    single.type !== AnnotationType.Group &&
    single.type !== AnnotationType.Unknown
  const canCopyStyle =
    single !== undefined &&
    (CREATABLE_TYPES as readonly string[]).includes(single.type)
  const chosen = (list ?? []).filter((a) =>
    selected?.some((uuid) => uuid.toLowerCase() === a.uuid.toLowerCase()),
  )
  const canPasteStyle = canPasteStyleOnto(held, chosen)
  // The panel edits creatable types only: one selected group opens nothing,
  // and several selected open the panel on those it can edit.
  const canModify =
    canCopyStyle ||
    (chosen.length > 1 &&
      chosen.some((a) =>
        (CREATABLE_TYPES as readonly string[]).includes(a.type),
      ))
  const run = (action: () => unknown) => (): void => {
    action()
    onClose()
  }
  return (
    <Menu
      data-testid="annotation-context-menu"
      open={anchor !== undefined}
      onClose={onClose}
      anchorReference="anchorPosition"
      anchorPosition={anchor}
      onContextMenu={(event) => {
        event.preventDefault()
        // A right-click outside the menu closes it, as a left-click does.
        if (isBackdrop(event.target)) onClose()
      }}
      slotProps={{
        root: {
          // Close on mouse-down on the backdrop, as NetworkContextMenu does
          // (CW-697): the backdrop's click never reaches the Menu here.
          onMouseDown: (event: MouseEvent<HTMLDivElement>) => {
            if (isBackdrop(event.target)) onClose()
          },
        },
      }}
    >
      {REORDER_ROWS.map(({ kind, label }) => (
        <MenuItem
          key={kind}
          data-testid={`annotation-menu-${kind}`}
          aria-keyshortcuts={annotationReorderKeyShortcuts(kind)}
          onClick={run(() => reorderSelectedAnnotations(networkId, kind))}
        >
          <ListItemText inset>{label}</ListItemText>
          <Typography
            data-testid={`annotation-menu-${kind}-shortcut`}
            variant="body2"
            sx={{ ml: 3, color: 'text.secondary' }}
          >
            {annotationReorderShortcutLabel(kind)}
          </Typography>
        </MenuItem>
      ))}
      <Divider />
      <MenuItem
        data-testid="annotation-menu-foreground"
        onClick={run(() => moveSelectedToCanvas(networkId, 'foreground'))}
      >
        <ListItemText inset>Pull Annotations to Foreground Layer</ListItemText>
      </MenuItem>
      <MenuItem
        data-testid="annotation-menu-background"
        onClick={run(() => moveSelectedToCanvas(networkId, 'background'))}
      >
        <ListItemText inset>Push Annotations to Background Layer</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        data-testid="annotation-menu-modify"
        disabled={!canModify}
        onClick={run(() =>
          useAnnotationStore.getState().setPropertiesOpen(true),
        )}
      >
        <ListItemIcon>
          <EditIcon />
        </ListItemIcon>
        <ListItemText>Modify Annotation...</ListItemText>
      </MenuItem>
      <MenuItem
        data-testid="annotation-menu-add-arrow"
        disabled={!canStartArrow}
        onClick={run(() =>
          useAnnotationStore
            .getState()
            .setCreating({ type: 'Arrow', source: single?.uuid }),
        )}
      >
        <ListItemIcon>
          <ArrowIcon />
        </ListItemIcon>
        <ListItemText>Add Arrow Annotation...</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        data-testid="annotation-menu-copy-style"
        disabled={!canCopyStyle}
        onClick={run(() => copySelectedAnnotationStyle(networkId))}
      >
        <ListItemIcon>
          <ContentCopyIcon />
        </ListItemIcon>
        <ListItemText>Copy Annotation Style</ListItemText>
      </MenuItem>
      <MenuItem
        data-testid="annotation-menu-paste-style"
        disabled={!canPasteStyle}
        onClick={run(() => pasteAnnotationStyle(networkId))}
      >
        <ListItemIcon>
          <ContentPasteIcon />
        </ListItemIcon>
        <ListItemText>Paste Annotation Style</ListItemText>
      </MenuItem>
      <Divider />
      <MenuItem
        data-testid="annotation-menu-delete"
        onClick={run(() => deleteSelectedAnnotations(networkId))}
      >
        <ListItemIcon>
          <DeleteIcon />
        </ListItemIcon>
        <ListItemText>Delete Selected Annotations</ListItemText>
      </MenuItem>
    </Menu>
  )
}
