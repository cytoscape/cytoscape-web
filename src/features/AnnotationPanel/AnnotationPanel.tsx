import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown'
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp'
import LibraryAddOutlinedIcon from '@mui/icons-material/LibraryAddOutlined'
import {
  Box,
  Button,
  Divider,
  IconButton,
  InputBase,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  canGroup,
  deleteSelectedAnnotations,
  duplicateSelectedAnnotations,
  groupSelectedAnnotations,
  moveSelectedToCanvas,
  paintedTargetsOf,
  renameAnnotation,
  reorderSelectedAnnotations,
  ungroupSelectedAnnotations,
} from '@/data/edit/annotationEdits'
import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { AddAnnotationButton } from '@/features/FloatingToolBar/AddAnnotationButton'
import {
  type Annotation,
  type AnnotationCanvas,
  ANNOTATIONS_KEY,
  AnnotationType,
  CREATABLE_TYPES,
} from '@/models/AnnotationModel'
import type { IdType } from '@/models/IdType'
import { useAnnotationsReadOnly } from '@/ReadOnlyContext'

import { annotationTree, type AnnotationTreeNode } from './annotationTree'
import { TYPE_ICONS } from './annotationTypeIcons'

const EMPTY: readonly string[] = []
const ROW_HEIGHT = 24

/** The row label: the `name` field, else the type. */
const labelOf = (a: Annotation): string => {
  const name = a.fields['name']
  return name === undefined || String(name).trim() === ''
    ? a.type
    : String(name)
}

/** Why a name cannot be stored, or `undefined`. */
const storable = (value: string): string | undefined =>
  /[|=]/.test(value) ? 'Desktop annotations cannot store | or =.' : undefined

const lower = (uuid: string): string => uuid.toLowerCase()

interface RowProps {
  node: AnnotationTreeNode
  depth: number
  selected: ReadonlySet<string>
  renaming: string | undefined
  onSelect: (uuid: string, event: MouseEvent) => void
  onRename: (uuid: string | undefined) => void
  onCommitName: (uuid: string, name: string) => void
  /** Undefined when the network's annotations are read-only. */
  onContextMenu: ((uuid: string, event: MouseEvent) => void) | undefined
}

const TreeRow = ({
  node,
  depth,
  selected,
  renaming,
  onSelect,
  onRename,
  onCommitName,
  onContextMenu,
}: RowProps): JSX.Element => {
  const { annotation } = node
  const Icon = TYPE_ICONS[annotation.type]
  const isSelected = selected.has(lower(annotation.uuid))
  const isRenaming = renaming === annotation.uuid
  const [draft, setDraft] = useState(labelOf(annotation))
  // A selection made on the canvas brings its row into view.
  const rowRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isSelected) rowRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [isSelected])
  // Enter, Esc and blur each end a rename; only the first one counts.
  const ended = useRef(false)
  useEffect(() => {
    if (isRenaming) {
      ended.current = false
      setDraft(labelOf(annotation))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when a rename starts, not on every edit of the row
  }, [isRenaming])
  const problem = isRenaming ? storable(draft) : undefined
  /**
   * Enter on a draft holding `|` or `=` keeps the box open with its error;
   * leaving the box then cancels the rename, so the error tooltip does not
   * stay pinned over a box the user left. A draft left as the label closes
   * the box without writing, so an unnamed row does not gain its type as a
   * name.
   */
  const end = (commit: boolean): void => {
    if (ended.current) return
    if (commit && problem !== undefined) return
    ended.current = true
    if (commit && draft !== labelOf(annotation)) {
      onCommitName(annotation.uuid, draft)
    } else onRename(undefined)
  }

  return (
    <>
      <Box
        ref={rowRef}
        role="treeitem"
        aria-selected={isSelected}
        data-testid={`annotation-row-${annotation.uuid}`}
        tabIndex={0}
        onClick={(e) => onSelect(annotation.uuid, e)}
        onContextMenu={
          onContextMenu === undefined
            ? undefined
            : (e) => onContextMenu(annotation.uuid, e)
        }
        onDoubleClick={() => onRename(annotation.uuid)}
        onKeyDown={(e) => {
          if (!isRenaming && (e.key === ' ' || e.key === 'F2')) {
            e.preventDefault()
            onRename(annotation.uuid)
          }
        }}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          height: ROW_HEIGHT,
          pl: 1 + depth * 2,
          pr: 1,
          cursor: 'pointer',
          userSelect: 'none',
          backgroundColor: (theme) =>
            isSelected ? theme.palette.action.selected : 'transparent',
          '&:hover': {
            backgroundColor: (theme) => theme.palette.action.hover,
          },
        }}
      >
        <Icon fontSize="small" sx={{ color: 'text.secondary' }} />
        {isRenaming ? (
          <Tooltip
            open={problem !== undefined}
            title={<span data-testid="annotation-rename-error">{problem}</span>}
            placement="bottom-start"
          >
            <InputBase
              autoFocus
              fullWidth
              value={draft}
              error={problem !== undefined}
              inputProps={{
                'aria-label': 'Annotation name',
                'aria-invalid': problem !== undefined,
                'data-testid': 'annotation-rename-input',
              }}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => end(problem === undefined)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') end(true)
                if (e.key === 'Escape') end(false)
              }}
              sx={{
                fontSize: 13,
                height: ROW_HEIGHT - 4,
                color: problem === undefined ? undefined : 'error.main',
              }}
            />
          </Tooltip>
        ) : (
          <Typography noWrap sx={{ fontSize: 13 }}>
            {labelOf(annotation)}
          </Typography>
        )}
      </Box>
      {node.children.map((child) => (
        <TreeRow
          key={child.annotation.uuid}
          node={child}
          depth={depth + 1}
          selected={selected}
          renaming={renaming}
          onSelect={onSelect}
          onRename={onRename}
          onCommitName={onCommitName}
          onContextMenu={onContextMenu}
        />
      ))}
    </>
  )
}

interface LayerProps extends Omit<RowProps, 'node' | 'depth'> {
  canvas: AnnotationCanvas
  title: string
  nodes: readonly AnnotationTreeNode[]
  canReorder: boolean
  onReorder: (kind: 'forward' | 'backward') => void
}

const Layer = ({
  canvas,
  title,
  nodes,
  canReorder,
  onReorder,
  ...rowProps
}: LayerProps): JSX.Element => (
  <Box
    data-testid={`annotation-layer-${canvas}`}
    sx={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}
  >
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        px: 1,
        borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
        backgroundColor: (theme) => theme.palette.background.subtle,
      }}
    >
      <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>
        {title}
      </Typography>
      <Tooltip title="Bring Annotations Forward">
        <span>
          <IconButton
            size="small"
            aria-label={`Bring ${title} annotations forward`}
            data-testid={`annotation-forward-${canvas}`}
            disabled={!canReorder}
            onClick={() => onReorder('forward')}
          >
            <KeyboardArrowUpIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Send Annotations Backward">
        <span>
          <IconButton
            size="small"
            aria-label={`Send ${title} annotations backward`}
            data-testid={`annotation-backward-${canvas}`}
            disabled={!canReorder}
            onClick={() => onReorder('backward')}
          >
            <KeyboardArrowDownIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
    </Box>
    <Box role="tree" aria-label={title} sx={{ overflowY: 'auto', flex: 1 }}>
      {nodes.map((node) => (
        <TreeRow
          key={node.annotation.uuid}
          node={node}
          depth={0}
          {...rowProps}
        />
      ))}
    </Box>
  </Box>
)

const isCreatable = (a: Annotation): boolean =>
  (CREATABLE_TYPES as readonly string[]).includes(a.type)

/**
 * The ANNOTATIONS tab: a network's annotations in a Foreground Layer and a
 * Background Layer tree, front-most first, with add, edit, duplicate,
 * reorder, layer moves, group/ungroup, rename and remove, as in Desktop's
 * Annotation panel. Each edit is one undo entry (`annotationEdits.ts`).
 *
 * The panel edits only the current network. A Sub Network Viewer network
 * (the active view is not the current network) and the embed are read-only:
 * rows still select, every edit control is disabled.
 */
export const AnnotationPanel = ({
  networkId,
}: {
  networkId: IdType
}): JSX.Element => {
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  const readOnly = useAnnotationsReadOnly() || networkId !== currentNetworkId
  const [rowMenu, setRowMenu] = useState<
    | { top: number; left: number; canvas: AnnotationCanvas; uuid: string }
    | undefined
  >(undefined)
  const held = useAnnotationStore((state) => state.annotations[networkId])
  const selectedUuids =
    useAnnotationStore((state) => state.selected[networkId]) ?? EMPTY
  const summaryValue = useNetworkSummaryStore(
    (state) =>
      state.summaries[networkId]?.properties?.find(
        (p) => p.predicateString === ANNOTATIONS_KEY,
      )?.value,
  )
  // `get` re-reads a summary replaced elsewhere; it writes the store, so it
  // runs in an effect rather than during render.
  useEffect(() => {
    if (networkId !== '') useAnnotationStore.getState().get(networkId)
  }, [networkId, summaryValue])

  const list = useMemo(() => held ?? [], [held])
  const foreground = useMemo(() => annotationTree(list, 'foreground'), [list])
  const background = useMemo(() => annotationTree(list, 'background'), [list])
  const selected = useMemo(
    () => new Set(selectedUuids.map(lower)),
    [selectedUuids],
  )
  // A group with members on both canvases shows in both trees, so a rename
  // names the tree as well as the row.
  const [renaming, setRenaming] = useState<
    { canvas: AnnotationCanvas; uuid: string } | undefined
  >(undefined)
  const pendingRename = useRef<
    { canvas: AnnotationCanvas; uuid: string } | undefined
  >(undefined)

  const selectedAnnotations = list.filter((a) => selected.has(lower(a.uuid)))
  const hasSelection = selectedAnnotations.length > 0
  const hasGroup = selectedAnnotations.some(
    (a) => a.type === AnnotationType.Group,
  )
  const targets = paintedTargetsOf(list, selectedAnnotations)
  const canReorder = (canvas: AnnotationCanvas): boolean =>
    targets.some((a) => a.canvas === canvas)

  /** The canvas draws the same selection (`AnnotationStore.selected`). */
  const select = (uuids: readonly string[]): void => {
    useAnnotationStore.getState().setSelected(networkId, uuids)
  }

  const onSelect = (uuid: string, event: MouseEvent): void => {
    const toggle = event.shiftKey || event.metaKey || event.ctrlKey
    if (!toggle) {
      select([uuid])
      return
    }
    select(
      selected.has(lower(uuid))
        ? selectedUuids.filter((u) => lower(u) !== lower(uuid))
        : [...selectedUuids, uuid],
    )
  }

  const onCommitName = (uuid: string, name: string): void => {
    setRenaming(undefined)
    renameAnnotation(networkId, uuid, name)
  }

  /** Opens the properties editor on the canvas for the selection. */
  const openEditor = (): void => {
    useAnnotationStore.getState().setPropertiesOpen(true)
  }
  const canEdit = !readOnly && selectedAnnotations.some(isCreatable)

  /**
   * A right-click on a row outside the selection selects that row alone, as
   * on the canvas; inside it, the menu acts on the whole selection.
   */
  const onContextMenu = (
    canvas: AnnotationCanvas,
    uuid: string,
    event: MouseEvent,
  ): void => {
    event.preventDefault()
    // A menu reopened mid-exit cancels the exit, so `onExited` never ran for
    // the Rename chosen there. Drop it, or the next close would start it.
    pendingRename.current = undefined
    if (!selected.has(lower(uuid))) select([uuid])
    setRowMenu({ top: event.clientY, left: event.clientX, canvas, uuid })
  }

  const layerProps = (canvas: AnnotationCanvas) => ({
    canvas,
    selected,
    renaming: renaming?.canvas === canvas ? renaming.uuid : undefined,
    onSelect,
    onRename: (uuid: string | undefined) =>
      setRenaming(
        uuid === undefined || readOnly ? undefined : { canvas, uuid },
      ),
    onCommitName,
    onContextMenu: readOnly
      ? undefined
      : (uuid: string, event: MouseEvent) => onContextMenu(canvas, uuid, event),
    canReorder: !readOnly && canReorder(canvas),
    onReorder: (kind: 'forward' | 'backward') =>
      reorderSelectedAnnotations(networkId, kind, canvas),
  })

  const header = (
    <Box
      data-testid="annotation-panel-toolbar"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        px: 1,
        borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
      }}
    >
      <AddAnnotationButton
        testIdPrefix="annotation-panel-add"
        menuPlacement="below"
        disabled={readOnly}
      />
      <Tooltip title="Edit annotation properties" arrow>
        <span>
          <IconButton
            size="small"
            aria-label="Edit annotation properties"
            data-testid="annotation-edit"
            disabled={!canEdit}
            onClick={openEditor}
          >
            <EditIcon fontSize="inherit" />
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  )

  if (list.length === 0) {
    return (
      <Box data-testid="annotation-panel">
        {header}
        <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
          This network has no annotations.
        </Typography>
      </Box>
    )
  }

  const closeRowMenu = (): void => setRowMenu(undefined)
  const rowMenuItems: {
    label: string
    icon: ReactNode
    testId: string
    disabled: boolean
    divider?: boolean // Whether to show a divider before this menu item
    run: () => unknown
  }[] = [
    {
      label: 'Edit…',
      icon: <EditIcon />,
      testId: 'annotation-row-menu-edit',
      disabled: !canEdit,
      run: openEditor,
    },
    {
      label: 'Rename',
      icon: <EditIcon />,
      testId: 'annotation-row-menu-rename',
      disabled: false,
      // The menu restores focus to the row as it closes. A rename box
      // mounted before then would lose focus at once, and its blur commits.
      // The rename starts once the menu has exited (`onExited` below).
      run: () => {
        if (rowMenu !== undefined) {
          pendingRename.current = { canvas: rowMenu.canvas, uuid: rowMenu.uuid }
        }
      },
    },
    {
      label: 'Duplicate',
      icon: <LibraryAddOutlinedIcon />,
      testId: 'annotation-row-menu-duplicate',
      disabled: false,
      run: () => duplicateSelectedAnnotations(networkId),
    },
    {
      label: 'Delete',
      icon: <DeleteIcon />,
      testId: 'annotation-row-menu-delete',
      disabled: false,
      divider: true,
      run: () => deleteSelectedAnnotations(networkId),
    },
  ]

  const actions: {
    label: string
    testId: string
    disabled: boolean
    run: () => unknown
  }[] = [
    {
      label: 'Select All',
      testId: 'annotation-select-all',
      disabled: false,
      run: () =>
        select(
          [...foreground, ...background]
            .map((n) => n.annotation.uuid)
            .filter((u, i, all) => all.indexOf(u) === i),
        ),
    },
    {
      label: 'Select None',
      testId: 'annotation-select-none',
      disabled: !hasSelection,
      run: () => select([]),
    },
    {
      label: 'Group',
      testId: 'annotation-group',
      disabled: !canGroup(list, selectedAnnotations),
      run: () => groupSelectedAnnotations(networkId),
    },
    {
      label: 'Ungroup',
      testId: 'annotation-ungroup',
      disabled: !hasGroup,
      run: () => ungroupSelectedAnnotations(networkId),
    },
    {
      label: 'Delete',
      testId: 'annotation-delete',
      disabled: !hasSelection,
      run: () => deleteSelectedAnnotations(networkId),
    },
    {
      label: 'Push to Background',
      testId: 'annotation-push-background',
      disabled: !hasSelection,
      run: () => moveSelectedToCanvas(networkId, 'background'),
    },
    {
      label: 'Pull to Foreground',
      testId: 'annotation-pull-foreground',
      disabled: !hasSelection,
      run: () => moveSelectedToCanvas(networkId, 'foreground'),
    },
  ]

  // Selecting stays possible on a read-only network; editing does not.
  const selecting = new Set(['annotation-select-all', 'annotation-select-none'])
  const shown = actions.map((action) =>
    readOnly && !selecting.has(action.testId)
      ? { ...action, disabled: true }
      : action,
  )

  return (
    <Box
      data-testid="annotation-panel"
      sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      {header}
      <Menu
        data-testid="annotation-row-menu"
        open={rowMenu !== undefined}
        onClose={closeRowMenu}
        TransitionProps={{
          onExited: () => {
            const pending = pendingRename.current
            pendingRename.current = undefined
            if (pending !== undefined) setRenaming(pending)
          },
        }}
        anchorReference="anchorPosition"
        anchorPosition={
          rowMenu === undefined
            ? undefined
            : { top: rowMenu.top, left: rowMenu.left }
        }
      >
        {/* A flat list, not fragments: Menu looks at its direct children to
            choose the item that gets the focus */}
        {rowMenuItems.flatMap((item) => [
          ...(item.divider ? [<Divider key={`${item.testId}-divider`} />] : []),
          <MenuItem
            key={item.testId}
            data-testid={item.testId}
            disabled={item.disabled}
            onClick={() => {
              pendingRename.current = undefined
              closeRowMenu()
              item.run()
            }}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText>{item.label}</ListItemText>
          </MenuItem>,
        ])}
      </Menu>
      <Layer
        title="Foreground Layer"
        nodes={foreground}
        {...layerProps('foreground')}
      />
      <Layer
        title="Background Layer"
        nodes={background}
        {...layerProps('background')}
      />
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 0.5,
          p: 1,
          borderTop: (theme) => `1px solid ${theme.palette.divider}`,
        }}
      >
        {shown.map((action) => (
          <Button
            key={action.testId}
            size="small"
            variant="outlined"
            data-testid={action.testId}
            disabled={action.disabled}
            onClick={() => {
              action.run()
            }}
          >
            {action.label}
          </Button>
        ))}
      </Box>
    </Box>
  )
}
