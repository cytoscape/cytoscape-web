import ArrowRightAltIcon from '@mui/icons-material/ArrowRightAlt'
import CropSquareIcon from '@mui/icons-material/CropSquare'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import HelpOutlineIcon from '@mui/icons-material/HelpOutline'
import ImageIcon from '@mui/icons-material/Image'
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown'
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp'
import NotesIcon from '@mui/icons-material/Notes'
import TextFieldsIcon from '@mui/icons-material/TextFields'
import {
  Box,
  Button,
  IconButton,
  InputBase,
  Tooltip,
  Typography,
} from '@mui/material'
import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react'

import {
  canGroup,
  deleteSelectedAnnotations,
  groupSelectedAnnotations,
  moveSelectedToCanvas,
  paintedTargetsOf,
  renameAnnotation,
  reorderSelectedAnnotations,
  ungroupSelectedAnnotations,
} from '@/data/edit/annotationEdits'
import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import {
  type Annotation,
  type AnnotationCanvas,
  ANNOTATIONS_KEY,
  AnnotationType,
} from '@/models/AnnotationModel'
import type { IdType } from '@/models/IdType'

import { annotationTree, type AnnotationTreeNode } from './annotationTree'

const EMPTY: readonly string[] = []
const ROW_HEIGHT = 24

const TYPE_ICONS: Record<AnnotationType, typeof CropSquareIcon> = {
  Shape: CropSquareIcon,
  Text: TextFieldsIcon,
  BoundedText: NotesIcon,
  Image: ImageIcon,
  Arrow: ArrowRightAltIcon,
  Group: FolderOutlinedIcon,
  Unknown: HelpOutlineIcon,
}

/** The row label: the `name` field, else the type. */
const labelOf = (a: Annotation): string => {
  const name = a.fields['name']
  return name === undefined || String(name).trim() === ''
    ? a.type
    : String(name)
}

const lower = (uuid: string): string => uuid.toLowerCase()

interface RowProps {
  node: AnnotationTreeNode
  depth: number
  selected: ReadonlySet<string>
  renaming: string | undefined
  onSelect: (uuid: string, event: MouseEvent) => void
  onRename: (uuid: string | undefined) => void
  onCommitName: (uuid: string, name: string) => void
}

const TreeRow = ({
  node,
  depth,
  selected,
  renaming,
  onSelect,
  onRename,
  onCommitName,
}: RowProps): JSX.Element => {
  const { annotation } = node
  const Icon = TYPE_ICONS[annotation.type]
  const isSelected = selected.has(lower(annotation.uuid))
  const isRenaming = renaming === annotation.uuid
  const [draft, setDraft] = useState(labelOf(annotation))
  // Enter, Esc and blur each end a rename; only the first one counts.
  const ended = useRef(false)
  useEffect(() => {
    if (isRenaming) {
      ended.current = false
      setDraft(labelOf(annotation))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when a rename starts, not on every edit of the row
  }, [isRenaming])
  const end = (commit: boolean): void => {
    if (ended.current) return
    ended.current = true
    if (commit) onCommitName(annotation.uuid, draft)
    else onRename(undefined)
  }

  return (
    <>
      <Box
        role="treeitem"
        aria-selected={isSelected}
        data-testid={`annotation-row-${annotation.uuid}`}
        tabIndex={0}
        onClick={(e) => onSelect(annotation.uuid, e)}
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
          <InputBase
            autoFocus
            fullWidth
            value={draft}
            inputProps={{
              'aria-label': 'Annotation name',
              'data-testid': 'annotation-rename-input',
            }}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => end(true)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') end(true)
              if (e.key === 'Escape') end(false)
            }}
            sx={{ fontSize: 13, height: ROW_HEIGHT - 4 }}
          />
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

/**
 * The ANNOTATIONS tab: a network's annotations in a Foreground Layer and a
 * Background Layer tree, front-most first, with reorder, layer moves,
 * group/ungroup, rename and remove (desktop-audit §2.6, §2.7, §2.12). Each
 * action is one undo entry (`annotationEdits.ts`).
 */
export const AnnotationPanel = ({
  networkId,
}: {
  networkId: IdType
}): JSX.Element => {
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

  const selectedAnnotations = list.filter((a) => selected.has(lower(a.uuid)))
  const hasSelection = selectedAnnotations.length > 0
  const hasGroup = selectedAnnotations.some(
    (a) => a.type === AnnotationType.Group,
  )
  const targets = paintedTargetsOf(list, selectedAnnotations)
  const canReorder = (canvas: AnnotationCanvas): boolean =>
    targets.some((a) => a.canvas === canvas)

  /** Panel selection shows on the canvas, so it turns Annotate mode on. */
  const select = (uuids: readonly string[]): void => {
    const store = useAnnotationStore.getState()
    if (!store.editing && uuids.length > 0) store.setEditing(true)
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

  const layerProps = (canvas: AnnotationCanvas) => ({
    canvas,
    selected,
    renaming: renaming?.canvas === canvas ? renaming.uuid : undefined,
    onSelect,
    onRename: (uuid: string | undefined) =>
      setRenaming(uuid === undefined ? undefined : { canvas, uuid }),
    onCommitName,
    canReorder: canReorder(canvas),
    onReorder: (kind: 'forward' | 'backward') =>
      reorderSelectedAnnotations(networkId, kind, canvas),
  })

  if (list.length === 0) {
    return (
      <Box data-testid="annotation-panel" sx={{ p: 2 }}>
        <Typography variant="body2" color="text.secondary">
          This network has no annotations.
        </Typography>
      </Box>
    )
  }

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
      label: 'Remove',
      testId: 'annotation-remove',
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

  return (
    <Box
      data-testid="annotation-panel"
      sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}
    >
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
        {actions.map((action) => (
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
