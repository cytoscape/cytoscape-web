import DeleteIcon from '@mui/icons-material/Delete'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import InfoIcon from '@mui/icons-material/Info'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Badge,
  Box,
  Button,
  Divider,
  IconButton,
  MenuItem,
  Popover,
  Select,
  SelectChangeEvent,
  SxProps,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material'
import * as React from 'react'
import { useState } from 'react'

import {
  SpacerRow,
  useWindowedRows,
} from '@/components/virtual/useWindowedRows'
import { Table as DataTable } from '@/models/TableModel'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { useUndoStack } from '../../../data/hooks/useUndoStack'
import { Column } from '../../../models'
import { IdType } from '../../../models/IdType'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { NetworkView } from '../../../models/ViewModel'
import {
  EdgeVisualPropertyName,
  MappingFunctionType,
  NodeVisualPropertyName,
  VisualProperty,
  VisualPropertyValueType,
} from '../../../models/VisualStyleModel'
import { VisualPropertyGroup } from '../../../models/VisualStyleModel/VisualPropertyGroup'
import { getKeybyAttribute } from '../../MergeNetworks/utils/attributesOperationsUtil'
import {
  LockColorCheckbox,
  LockSizeCheckbox,
} from '../VisualPropertyRender/Checkbox'
import { TableLoadingMessage } from './TableLoadingMessage'
import {
  VisualPropertyValueForm,
  VisualPropertyValueRender,
} from './VisualPropertyValueForm'
import {
  EmptyVisualPropertyViewBox,
  VisualPropertyViewBox,
} from './VisualPropertyViewBox'

/** Fixed height of one element row in px; the table windows on it. */
export const BYPASS_ROW_HEIGHT = 44

const ELLIPSIS = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const

type BypassTableRow =
  | { kind: 'element'; id: IdType; label: string; hasBypass: boolean }
  | { kind: 'divider' }

const DIVIDER_ROW: BypassTableRow = { kind: 'divider' }

/**
 * Element rows sorted by their label in the chosen column, or by their ID
 * when `column` is undefined or the element has no table row. Empty labels go
 * last. Each label is computed once, not once per comparison.
 */
const sortedRows = (
  ids: readonly IdType[],
  hasBypass: boolean,
  table: DataTable,
  column: string | undefined,
): BypassTableRow[] => {
  const rows = ids.map((id) => {
    const row = table.rows.get(id)
    return {
      kind: 'element' as const,
      id,
      label:
        column === undefined || row === undefined
          ? id
          : getKeybyAttribute(row[column] ?? '').toString(),
      hasBypass,
    }
  })
  return rows.sort((a, b) => {
    if (a.label === '' && b.label !== '') return 1
    if (b.label === '' && a.label !== '') return -1
    return a.label.localeCompare(b.label)
  })
}

/**
 * The keys of `elements` as an array that keeps its identity while the keys
 * and their order stay the same. A bypass edit replaces the map but only
 * flips one value, so memos keyed on this array skip the re-sort.
 */
const useElementIds = (elements: Map<IdType, boolean>): readonly IdType[] => {
  const idsRef = React.useRef<readonly IdType[]>([])
  const previous = idsRef.current
  let same = previous.length === elements.size
  if (same) {
    let i = 0
    for (const id of elements.keys()) {
      if (id !== previous[i++]) {
        same = false
        break
      }
    }
  }
  if (!same) {
    idsRef.current = Array.from(elements.keys())
  }
  return idsRef.current
}

function BypassFormContent(props: {
  currentNetworkId: IdType
  visualProperty: VisualProperty<VisualPropertyValueType>
  repositionPopover: () => void
  /** The table of the property's elements: node or edge, by its group */
  selectedElementTable: DataTable
}): React.ReactElement {
  const { postEdit } = useUndoStack()
  const {
    visualProperty,
    currentNetworkId,
    repositionPopover,
    selectedElementTable,
  } = props
  const [bypassValue, setBypassValue] = React.useState(
    visualProperty.defaultValue,
  )
  const [elementsWithBypass, setElementsWithBypass] = React.useState<
    Map<string, boolean>
  >(new Map())
  const [elementsWithoutBypass, setElementsWithoutBypass] = React.useState<
    Map<string, boolean>
  >(new Map())
  const [isAccordionExpanded, setAccordionExpanded] = React.useState(false)
  const vpName = props.visualProperty.name
  const isSize =
    vpName === NodeVisualPropertyName.NodeHeight ||
    vpName === NodeVisualPropertyName.NodeWidth
  const isEdgeLineColor =
    vpName === EdgeVisualPropertyName.EdgeLineColor ||
    vpName === EdgeVisualPropertyName.EdgeTargetArrowColor ||
    vpName === EdgeVisualPropertyName.EdgeSourceArrowColor
  const getViewModel = useViewModelStore((state) => state.getViewModel)
  const networkView: NetworkView | undefined = getViewModel(currentNetworkId)

  const visualStyle = useVisualStyleStore((state) => state.visualStyles)
  const setBypass = useVisualStyleStore((state) => state.setBypass)
  const deleteBypass = useVisualStyleStore((state) => state.deleteBypass)
  const additiveSelect = useViewModelStore((state) => state.additiveSelect)

  const selectedNodes = networkView?.selectedNodes ?? []
  const selectedEdges = networkView?.selectedEdges ?? []
  const isNode = visualProperty.group === VisualPropertyGroup.Node
  const selectedElements: IdType[] = isNode ? selectedNodes : selectedEdges

  const handleAccordionToggle = () => {
    setAccordionExpanded((prevExpanded) => !prevExpanded)
    repositionPopover()
  }

  const { columns } = selectedElementTable
  const [chosenColName, setChosenColName] = useState<string | undefined>(
    undefined,
  )
  // The chosen column can be missing from the table: a label mapping may name
  // one that does not exist. Undefined when the table has no columns at all
  // (e.g. the edges of a network created from an edge list); the elements are
  // then named by their ID.
  const nameColumn: string | undefined = (
    columns.find((col) => col.name === chosenColName) ??
    columns.find((col) => col.name.toLowerCase() === 'name') ??
    columns.at(0)
  )?.name
  const handleEleNameChange = (event: SelectChangeEvent<string>) => {
    setChosenColName(event.target.value)
  }

  const labelName = isNode
    ? NodeVisualPropertyName.NodeLabel
    : EdgeVisualPropertyName.EdgeLabel
  const labelVp = visualStyle[currentNetworkId][labelName]
  React.useEffect(() => {
    const { mapping } = labelVp
    if (
      mapping !== undefined &&
      mapping.type === MappingFunctionType.Passthrough
    ) {
      setChosenColName(mapping.attribute)
    }
  }, [labelVp])

  // get union of selected elements and bypass elements
  // put all selected elements first (even if they have a bypass)
  // render all elements, if they don't have a bypass, leave it empty
  const bypassElementIds = new Set(
    visualProperty?.bypassMap
      ? [...visualProperty.bypassMap.keys()].map(String)
      : [],
  )

  // Open-time snapshot: this form remounts on every popover open and captures
  // selection/bypass state into local maps that the event handlers maintain.
  // Do not add deps — bypassElementIds is rebuilt each render and the effect
  // sets state unconditionally, so deps would cause an infinite render loop.
  React.useEffect(() => {
    // Use Case I: users want to assign bypasses to selected elements
    if (selectedElements.length > 0) {
      const withBypass: Map<string, boolean> = new Map()
      const withoutBypass: Map<string, boolean> = new Map()

      selectedElements.forEach((id) => {
        if (bypassElementIds.has(id)) {
          withBypass.set(id, true)
        } else {
          withoutBypass.set(id, false)
        }
      })

      setElementsWithBypass(withBypass)
      setElementsWithoutBypass(withoutBypass)
    }
    // Use Case II: users want to know what elements have bypasses
    else {
      // An element without attributes may have no table row, so look in the
      // view too. A bypass can also outlive its element: leave those out.
      const views =
        (isNode ? networkView?.nodeViews : networkView?.edgeViews) ?? {}

      const withBypass: Map<string, boolean> = new Map()
      bypassElementIds.forEach((id) => {
        if (selectedElementTable.rows.has(id) || Object.hasOwn(views, id)) {
          withBypass.set(id, true)
        }
      })

      setElementsWithBypass(withBypass)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open-time snapshot; form remounts on each popover open
  }, [])

  //Select all elements for the use case: users want to know what elements have bypasses
  React.useEffect(() => {
    if (selectedElements.length === 0 && elementsWithBypass.size > 0) {
      setAccordionExpanded(true)
      additiveSelect(currentNetworkId, Array.from(elementsWithBypass.keys()))
    }
  }, [
    selectedElements.length,
    elementsWithBypass.size,
    additiveSelect,
    currentNetworkId,
    elementsWithBypass,
  ])

  const emptyBypassForm = (
    <>
      <Typography sx={{ m: 2 }}>
        Select network elements to apply a bypass
      </Typography>
    </>
  )
  // Keyed on the id lists, not the maps: a single bypass edit replaces a map
  // without changing which elements it holds.
  const withBypassIds = useElementIds(elementsWithBypass)
  const withoutBypassIds = useElementIds(elementsWithoutBypass)
  const withBypassRows = React.useMemo(
    () => sortedRows(withBypassIds, true, selectedElementTable, nameColumn),
    [withBypassIds, selectedElementTable, nameColumn],
  )
  const withoutBypassRows = React.useMemo(
    () => sortedRows(withoutBypassIds, false, selectedElementTable, nameColumn),
    [withoutBypassIds, selectedElementTable, nameColumn],
  )
  // Elements with a bypass first, then a divider row, then the rest.
  const tableRows: BypassTableRow[] = React.useMemo(
    () =>
      withBypassRows.length > 0 && withoutBypassRows.length > 0
        ? [...withBypassRows, DIVIDER_ROW, ...withoutBypassRows]
        : [...withBypassRows, ...withoutBypassRows],
    [withBypassRows, withoutBypassRows],
  )

  const {
    start,
    end,
    topSpacer,
    bottomSpacer,
    containerRef: tableRef,
  } = useWindowedRows({
    count: tableRows.length,
    rowHeight: BYPASS_ROW_HEIGHT,
  })

  const renderTableRow = (row: BypassTableRow) => {
    if (row.kind === 'divider') {
      return (
        // Element rows are keyed `element:<id>`, so this key cannot collide
        // with an element whose id is "divider"
        <TableRow key="divider" sx={{ height: BYPASS_ROW_HEIGHT }}>
          <TableCell colSpan={3} sx={{ py: 0 }}>
            <Divider />
          </TableCell>
        </TableRow>
      )
    }
    const { id, label, hasBypass } = row
    const elements = hasBypass ? elementsWithBypass : elementsWithoutBypass
    const bypassValue = visualProperty.bypassMap?.get(id) ?? null
    return (
      <TableRow
        key={`element:${id}`}
        sx={{
          height: BYPASS_ROW_HEIGHT,
          backgroundColor: elements.get(id) ? 'rgba(233, 242, 249)' : 'inherit',
        }}
      >
        <TableCell sx={{ maxWidth: 185, py: 0 }}>
          <Box title={label} sx={{ pl: 1.75, ...ELLIPSIS }}>
            {label}
          </Box>
        </TableCell>

        <TableCell sx={{ paddingLeft: '15%', py: 0 }}>
          <Box display="flex" justifyContent="flex-start">
            <VisualPropertyValueForm
              visualProperty={visualProperty}
              currentValue={bypassValue}
              currentNetworkId={currentNetworkId}
              onValueChange={(value) => {
                postEdit(
                  UndoCommandType.SET_BYPASS,
                  `Set ${visualProperty.name} bypass`,
                  [
                    currentNetworkId,
                    visualProperty.name,
                    visualProperty?.bypassMap ?? new Map(),
                  ],
                  [currentNetworkId, visualProperty.name, [id], value],
                )
                setBypass(currentNetworkId, visualProperty.name, [id], value)
                if (hasBypass) {
                  setElementsWithBypass((prev) => new Map(prev).set(id, true))
                } else {
                  setElementsWithoutBypass((prev) =>
                    new Map(prev).set(id, true),
                  )
                }
              }}
            />
          </Box>
        </TableCell>

        <TableCell sx={{ textAlign: 'center', py: 0 }}>
          <Box display="flex" justifyContent="center">
            <IconButton
              data-testid={`bypass-form-delete-button-${id}`}
              onClick={() => {
                postEdit(
                  UndoCommandType.DELETE_BYPASS,
                  `Delete ${visualProperty.name} bypass`,
                  [
                    currentNetworkId,
                    visualProperty.name,
                    [id],
                    visualProperty?.bypassMap.get(id) ?? null,
                  ],
                  [currentNetworkId, visualProperty.name, [id]],
                )
                deleteBypass(currentNetworkId, visualProperty.name, [id])
                if (hasBypass) {
                  setElementsWithBypass((prev) => new Map(prev).set(id, false))
                } else {
                  setElementsWithoutBypass((prev) =>
                    new Map(prev).set(id, false),
                  )
                }
              }}
              disabled={!elements.get(id)}
            >
              <DeleteIcon />
            </IconButton>
          </Box>
        </TableCell>
      </TableRow>
    )
  }

  const nonEmptyBypassForm = (
    <>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          m: 2,
          mb: 1.5,
        }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
          <Box sx={{ display: 'flex', flexDirection: 'row' }}>
            <Typography sx={{ mr: 1, pt: 0.25 }}>
              {`Apply the bypass value to all selected ${isNode ? 'nodes' : 'edges'}:`}
            </Typography>
            <VisualPropertyValueForm
              visualProperty={visualProperty}
              currentValue={bypassValue}
              currentNetworkId={currentNetworkId}
              onValueChange={(
                newBypassValue: VisualPropertyValueType,
              ): void => {
                postEdit(
                  UndoCommandType.SET_BYPASS_MAP,
                  `Set ${visualProperty.name} bypass for selected elements`,
                  [
                    currentNetworkId,
                    visualProperty.name,
                    visualProperty?.bypassMap ?? new Map(),
                  ],
                  [
                    currentNetworkId,
                    visualProperty.name,
                    selectedElements,
                    newBypassValue,
                  ],
                )
                setBypassValue(newBypassValue)
                setBypass(
                  currentNetworkId,
                  visualProperty.name,
                  selectedElements,
                  newBypassValue,
                )
                setElementsWithBypass(() => {
                  const newMap = new Map()
                  selectedElements.forEach((id) => {
                    newMap.set(id, true)
                  })
                  return newMap
                })
                setElementsWithoutBypass(() => new Map())
              }}
            />
          </Box>
        </Box>
        <Box sx={{ mt: 1 }}>
          {isSize && <LockSizeCheckbox currentNetworkId={currentNetworkId} />}
          {isEdgeLineColor && (
            <LockColorCheckbox currentNetworkId={currentNetworkId} />
          )}
        </Box>
      </Box>
      <Accordion
        data-testid="bypass-form-details-accordion"
        sx={{ margin: '0 !important' }}
        expanded={isAccordionExpanded}
        onChange={handleAccordionToggle}
        TransitionProps={{
          onExited: repositionPopover, // When accordion collapses
          onEntered: repositionPopover, // When accordion expands
        }}
      >
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography sx={{ pt: 0.5 }}>Bypass Details</Typography>
          {elementsWithBypass.size > 0 && elementsWithoutBypass.size > 0 && (
            <Tooltip title="The table below is divided into two sections: elements with bypasses and elements without bypasses, separated by a divider line.">
              <IconButton
                onClick={(e) => e.stopPropagation()}
                sx={{ ml: '2px', p: '4px !important' }}
              >
                <InfoIcon sx={{ color: 'rgb(0,0,0,0.4)' }} />
              </IconButton>
            </Tooltip>
          )}
        </AccordionSummary>
        <AccordionDetails sx={{ p: 1, maxHeight: '350px', overflow: 'auto' }}>
          <TableContainer
            ref={tableRef}
            data-testid="bypass-form-table"
            sx={{ overflow: 'auto', maxHeight: '325px', maxWidth: '475px' }}
          >
            <Table size={'small'} stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ minWidth: 150 }}>
                    {nameColumn === undefined ? (
                      <Box
                        data-testid="bypass-form-element-id-header"
                        sx={{ pl: 1.75 }}
                      >
                        ID
                      </Box>
                    ) : (
                      <Select
                        data-testid="bypass-form-element-name-select"
                        size="small"
                        labelId="label"
                        value={nameColumn}
                        onChange={handleEleNameChange}
                        sx={{ maxWidth: 155 }}
                      >
                        {columns.map((col: Column) => {
                          return (
                            <MenuItem key={col.name} value={col.name}>
                              {col.name}
                            </MenuItem>
                          )
                        })}
                      </Select>
                    )}
                  </TableCell>
                  <TableCell sx={{ minWidth: 180 }}>
                    Bypass/Overwrite
                    <Tooltip
                      title="Bypass overrides default and mapped values for specific elements, ensuring custom settings take priority"
                      placement="top"
                    >
                      <IconButton sx={{ padding: 0.5, mb: 0.5 }}>
                        <InfoIcon sx={{ color: 'rgb(0,0,0,0.4)' }} />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                  <TableCell sx={{ minWidth: 85 }}>Remove</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <SpacerRow height={topSpacer} colSpan={3} />
                {tableRows.slice(start, end).map(renderTableRow)}
                <SpacerRow height={bottomSpacer} colSpan={3} />
              </TableBody>
            </Table>
          </TableContainer>
        </AccordionDetails>
      </Accordion>
    </>
  )

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        width: '500px',
        maxHeight: '600px',
        overflow: 'hidden',
        p: 2,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <Typography
          sx={{ m: 0.5, fontWeight: 'bold' }}
        >{`${visualProperty.displayName} Bypasses`}</Typography>
        <Button
          data-testid="bypass-form-remove-all-button"
          variant="outlined"
          color="error"
          size="small"
          onClick={() => {
            postEdit(
              UndoCommandType.DELETE_BYPASS_MAP,
              `Remove all ${visualProperty.displayName} bypasses`,
              [
                currentNetworkId,
                visualProperty.name,
                visualProperty?.bypassMap ?? new Map(),
              ],
              [
                currentNetworkId,
                visualProperty.name,
                visualProperty?.bypassMap ?? new Map(),
              ],
            )
            deleteBypass(
              currentNetworkId,
              visualProperty.name,
              Array.from(elementsWithBypass.keys()),
            )
            deleteBypass(
              currentNetworkId,
              visualProperty.name,
              Array.from(elementsWithoutBypass.keys()),
            )
            setElementsWithBypass(() => new Map())
            setElementsWithoutBypass(() => {
              return new Map(
                Array.from(elementsWithBypass.keys())
                  .concat(Array.from(elementsWithoutBypass.keys()))
                  .map((id) => [id, false]),
              )
            })
          }}
          disabled={
            Array.from(elementsWithBypass.values()).every((e) => e === false) &&
            Array.from(elementsWithoutBypass.values()).every((e) => e === false)
          }
        >
          Remove All Bypasses
        </Button>
      </Box>
      <Divider sx={{ mt: 1.5 }} />
      <Box>
        {elementsWithBypass.size === 0 && elementsWithoutBypass.size === 0
          ? emptyBypassForm
          : nonEmptyBypassForm}
      </Box>
    </Box>
  )
}

export function BypassForm(props: {
  currentNetworkId: IdType
  visualProperty: VisualProperty<VisualPropertyValueType>
  sx?: SxProps
}): React.ReactElement {
  const [formAnchorEl, setFormAnchorEl] = React.useState<Element | null>(null)
  const viewBoxRef = React.useRef<HTMLDivElement | null>(null)
  // Force popover repositioning when accordion is expanded/collapsed
  const repositionPopover = () => {
    if (viewBoxRef.current) {
      setFormAnchorEl(null)
      setTimeout(() => {
        setFormAnchorEl(viewBoxRef.current) // A hack to force a reposition
      }, 0)
    }
  }

  const showForm = (value: Element | null): void => {
    setFormAnchorEl(value)
  }

  const getViewModel = useViewModelStore((state) => state.getViewModel)
  const currentNetworkId = props.currentNetworkId

  const networkView: NetworkView | undefined = getViewModel(currentNetworkId)

  // The table is undefined and the view missing while the network's data is
  // still loading: a network can be current before they are in the stores
  // (after a page reload). The form needs the view too: it takes a snapshot of
  // the selection when it mounts. Subscribed to as a boolean, so a selection
  // change does not render every row's form.
  const hasView = useViewModelStore(
    (state) => state.getViewModel(currentNetworkId) !== undefined,
  )
  const selectedElementTable: DataTable | undefined = useTableStore((state) =>
    props.visualProperty.group === VisualPropertyGroup.Node
      ? state.tables[currentNetworkId]?.nodeTable
      : state.tables[currentNetworkId]?.edgeTable,
  )

  const selectedNodes = networkView?.selectedNodes ?? []
  const selectedEdges = networkView?.selectedEdges ?? []

  const selectedElements =
    props.visualProperty.group === VisualPropertyGroup.Node
      ? selectedNodes
      : selectedEdges

  const noBypasses =
    (selectedElements.length > 0 &&
      selectedElements.filter((e) => props.visualProperty.bypassMap.has(e))
        .length === 0) ||
    props.visualProperty.bypassMap.size === 0

  const bypassValuesBySelected = Array.from(
    props.visualProperty.bypassMap.entries(),
  )
    .filter(([k]) => selectedElements.includes(k))
    .map(([, v]) => v)
  const onlyOneBypassValue =
    new Set(
      selectedElements.length > 0
        ? bypassValuesBySelected
        : props.visualProperty.bypassMap.values(),
    ).size === 1

  let viewBox = null

  if (noBypasses) {
    viewBox = <EmptyVisualPropertyViewBox />
  } else {
    viewBox = (
      <Badge
        max={10000}
        color="primary"
        badgeContent={
          selectedElements.length > 0
            ? bypassValuesBySelected.length
            : props.visualProperty.bypassMap.size
        }
        invisible={
          selectedElements.length > 0
            ? bypassValuesBySelected.length <= 1
            : props.visualProperty.bypassMap.size <= 1
        }
      >
        <VisualPropertyViewBox>
          {onlyOneBypassValue ? (
            <VisualPropertyValueRender
              vpName={props.visualProperty.name}
              value={
                selectedElements.length > 0
                  ? bypassValuesBySelected[0]
                  : Array.from(props.visualProperty.bypassMap.values())[0]
              }
              vpValueType={props.visualProperty.type}
            />
          ) : (
            <Box>?</Box>
          )}
        </VisualPropertyViewBox>
      </Badge>
    )
  }

  return (
    <Box sx={props.sx ?? {}}>
      <Box
        ref={viewBoxRef}
        data-testid="bypass-form-view-box"
        onClick={(e) => {
          showForm(e.currentTarget)
        }}
      >
        {viewBox}
      </Box>
      <Popover
        data-testid="bypass-form-popover"
        open={formAnchorEl != null}
        anchorEl={formAnchorEl}
        disableEscapeKeyDown={true}
        hideBackdrop={true}
        onClose={() => {
          showForm(null)
        }}
        anchorOrigin={{ vertical: 'top', horizontal: 55 }}
        transformOrigin={{ vertical: 'top', horizontal: 55 }}
      >
        {selectedElementTable === undefined || !hasView ? (
          <TableLoadingMessage data-testid="bypass-form-table-loading" />
        ) : (
          <BypassFormContent
            {...props}
            selectedElementTable={selectedElementTable}
            repositionPopover={repositionPopover}
          />
        )}

        {/* The only way out: this popover blocks click-away and Escape so a
            half-built bypass edit is never lost to a stray click
            (docs/specifications/DIALOG_DISMISS_POLICY.md). */}
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'flex-end',
            borderTop: (theme) => `1px solid ${theme.palette.divider}`,
            px: 2,
            py: 1,
          }}
        >
          <Button
            data-testid="bypass-form-close-button"
            variant="outlined"
            size="small"
            onClick={() => showForm(null)}
          >
            Close
          </Button>
        </Box>
      </Popover>
    </Box>
  )
}
