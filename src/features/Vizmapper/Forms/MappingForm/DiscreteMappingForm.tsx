import DeleteIcon from '@mui/icons-material/Delete'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import {
  Box,
  Button,
  Checkbox,
  Divider,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import * as React from 'react'

import {
  SpacerRow,
  useWindowedRows,
} from '@/components/virtual/useWindowedRows'

import { useTableStore } from '../../../../data/hooks/stores/TableStore'
import { useVisualStyleStore } from '../../../../data/hooks/stores/VisualStyleStore'
import { useUndoStack } from '../../../../data/hooks/useUndoStack'
import { IdType } from '../../../../models/IdType'
import { UndoCommandType } from '../../../../models/StoreModel/UndoStoreModel'
import { ValueType } from '../../../../models/TableModel'
import { columnValueSet } from '../../../../models/TableModel/impl/inMemoryTable'
import {
  VisualProperty,
  VisualPropertyValueType,
} from '../../../../models/VisualStyleModel'
import { DiscreteMappingFunction } from '../../../../models/VisualStyleModel/VisualMappingFunction'
import { VisualPropertyGroup } from '../../../../models/VisualStyleModel/VisualPropertyGroup'
import { VisualPropertyValueForm } from '../VisualPropertyValueForm'

/** Fixed height of one value row in px; the table windows on it. */
export const DISCRETE_ROW_HEIGHT = 44

const ELLIPSIS = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const

interface DiscreteRow {
  key: ValueType
  inColumn: boolean
  /** Tooltip text for a mapping key the column no longer holds. */
  warning?: string
}

/**
 * React key of one value row. The type prefix tells the number 1 from the
 * string '1'. List values use JSON, because String() joins items with commas
 * and maps ['a,b'] and ['a', 'b'] to the same text.
 */
export const rowKey = (key: ValueType): string =>
  Array.isArray(key)
    ? `list:${JSON.stringify(key)}`
    : `${typeof key}:${String(key)}`

/** Case-insensitive substring match of a row value against the search text. */
const matchesSearch = (key: ValueType, query: string): boolean =>
  String(key).toLowerCase().includes(query)

export function DiscreteMappingForm(props: {
  currentNetworkId: IdType
  visualProperty: VisualProperty<VisualPropertyValueType>
}): React.ReactElement {
  const { postEdit } = useUndoStack()

  const mapping = props.visualProperty.mapping as DiscreteMappingFunction

  const [selectedDiscreteMappingEntries, setSelectedDiscreteMappingEntries] =
    React.useState(new Set())
  const deleteDiscreteMappingValue = useVisualStyleStore(
    (state) => state.deleteDiscreteMappingValue,
  )

  React.useEffect(() => {
    setSelectedDiscreteMappingEntries(new Set())
  }, [mapping])

  const [
    currentDiscreteMappingformVPValue,
    setCurrentDiscreteMappingformVPValue,
  ] = React.useState<VisualPropertyValueType>(props.visualProperty.defaultValue)

  const setDiscreteMappingValue = useVisualStyleStore(
    (state) => state.setDiscreteMappingValue,
  )

  const { group } = props.visualProperty
  const attribute = mapping?.attribute ?? ''
  const table = useTableStore((state) =>
    group === VisualPropertyGroup.Node
      ? state.tables[props.currentNetworkId]?.nodeTable
      : state.tables[props.currentNetworkId]?.edgeTable,
  )
  const vpValueMap = mapping?.vpValueMap

  // Column values first, then mapping keys the column no longer holds. Each
  // missing key carries its warning text. Rows are deduped by rowKey:
  // columnValueSet keeps list values by reference, so equal-content arrays
  // from different rows arrive as separate values. A mapping key wins over
  // an equal column value, because vpValueMap looks lists up by reference.
  const elementsToRender: DiscreteRow[] = React.useMemo(() => {
    if (group === VisualPropertyGroup.Network) {
      return []
    }
    // all values found in the mapped column
    const networkAttributeValues: Set<ValueType> =
      table === undefined ? new Set() : columnValueSet(table, attribute)
    const columnRowKeys = new Set<string>()
    for (const value of networkAttributeValues) {
      columnRowKeys.add(rowKey(value))
    }
    const allKeys = new Map<string, ValueType>()
    for (const key of [
      ...(vpValueMap?.keys() ?? []),
      ...networkAttributeValues,
    ]) {
      const k = rowKey(key)
      if (!allKeys.has(k)) {
        allKeys.set(k, key)
      }
    }
    const inColumn: DiscreteRow[] = []
    const notInColumn: DiscreteRow[] = []
    for (const [k, key] of allKeys) {
      if (columnRowKeys.has(k)) {
        inColumn.push({ key, inColumn: true })
      } else {
        notInColumn.push({
          key,
          inColumn: false,
          warning: `Value '${String(key)}' is not found in the column '${attribute}'.  You will not be able to re-edit this entry if you delete this value from the discrete mapping. `,
        })
      }
    }
    return [...inColumn, ...notInColumn]
  }, [group, attribute, vpValueMap, table])

  // The search text belongs to one column of one network. The form stays
  // mounted across column and network changes, so a new column or network
  // replaces the state with an empty field; switching back does not restore
  // the old text. Two networks can share a column name, so the network id is
  // part of the owner.
  const networkId = props.currentNetworkId
  const [search, setSearch] = React.useState({ networkId, attribute, text: '' })
  const ownsSearch =
    search.networkId === networkId && search.attribute === attribute
  if (!ownsSearch) {
    setSearch({ networkId, attribute, text: '' })
  }
  const searchText = ownsSearch ? search.text : ''
  const query = searchText.trim().toLowerCase()
  const filtering = query !== ''

  const visibleRows: DiscreteRow[] = React.useMemo(
    () =>
      filtering
        ? elementsToRender.filter((row) => matchesSearch(row.key, query))
        : elementsToRender,
    [elementsToRender, filtering, query],
  )

  const {
    start,
    end,
    topSpacer,
    bottomSpacer,
    containerRef: windowRef,
  } = useWindowedRows({
    count: visibleRows.length,
    rowHeight: DISCRETE_ROW_HEIGHT,
  })

  const tableElement = React.useRef<HTMLElement | null>(null)
  const tableRef = React.useCallback(
    (element: HTMLElement | null) => {
      tableElement.current = element
      windowRef(element)
    },
    [windowRef],
  )

  // Bulk actions act on the selection, so a row the filter hides leaves it.
  const changeSearch = (text: string): void => {
    setSearch({ networkId, attribute, text })
    const nextQuery = text.trim().toLowerCase()
    if (nextQuery !== '' && selectedDiscreteMappingEntries.size > 0) {
      setSelectedDiscreteMappingEntries(
        new Set(
          Array.from(selectedDiscreteMappingEntries).filter((key) =>
            matchesSearch(key as ValueType, nextQuery),
          ),
        ),
      )
    }
    if (tableElement.current !== null) {
      tableElement.current.scrollTop = 0
    }
  }

  const toggleSelected = (key: ValueType, selected: boolean): void => {
    const nextDiscreteMappingEntries = new Set(selectedDiscreteMappingEntries)
    if (selected) {
      nextDiscreteMappingEntries.delete(key)
    } else {
      nextDiscreteMappingEntries.add(key)
    }
    setSelectedDiscreteMappingEntries(nextDiscreteMappingEntries)
  }

  if (group === VisualPropertyGroup.Network) {
    return <Box></Box>
  }

  const allSelected =
    visibleRows.length > 0 &&
    visibleRows.every((row) => selectedDiscreteMappingEntries.has(row.key))
  const someSelected = selectedDiscreteMappingEntries.size > 0
  // The form fills the height its parent gives it: the search row and the
  // bulk-action row keep their size and the table takes what is left, so
  // nothing is pushed past the popover's clipped edge.
  return (
    <Box
      sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          mb: 1,
          width: '460px',
          flexShrink: 0,
        }}
      >
        <TextField
          data-testid="discrete-mapping-search"
          size="small"
          placeholder="Search values"
          value={searchText}
          onChange={(e) => changeSearch(e.target.value)}
          inputProps={{ 'aria-label': 'Search values' }}
          sx={{ flex: 1 }}
        />
        {filtering && (
          <Typography
            data-testid="discrete-mapping-filter-count"
            variant="body2"
            color="text.secondary"
            sx={{ whiteSpace: 'nowrap' }}
          >
            {`${visibleRows.length} of ${elementsToRender.length} values`}
          </Typography>
        )}
      </Box>
      <TableContainer
        ref={tableRef}
        data-testid="discrete-mapping-table"
        sx={{ width: '460px', flex: 1, minHeight: 0 }}
      >
        <Table size={'small'} stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ maxWidth: '55px' }} padding="checkbox">
                <Checkbox
                  data-testid="discrete-mapping-select-all-checkbox"
                  checked={allSelected}
                  indeterminate={someSelected && !allSelected}
                  onClick={() => {
                    if (allSelected) {
                      setSelectedDiscreteMappingEntries(new Set())
                    } else {
                      setSelectedDiscreteMappingEntries(
                        new Set(visibleRows.map((e) => e.key)),
                      )
                    }
                  }}
                />
              </TableCell>
              <TableCell
                sx={{
                  maxWidth: '205px',
                }}
              >
                <Box
                  sx={{
                    textOverflow: 'ellipsis',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {mapping?.attribute}
                </Box>
              </TableCell>
              <TableCell sx={{ minWidth: '100px' }} align="center">
                <Box>{props.visualProperty.displayName}</Box>
              </TableCell>
              <TableCell sx={{ maxWidth: '85px' }} align="center">
                <Box>Remove</Box>
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            <SpacerRow height={topSpacer} colSpan={4} />
            {visibleRows.slice(start, end).map(({ key, inColumn, warning }) => {
              const value = mapping?.vpValueMap?.get(key) ?? null
              const selected = selectedDiscreteMappingEntries.has(key)
              return (
                <TableRow
                  key={rowKey(key)}
                  hover={true}
                  selected={false}
                  sx={{ height: DISCRETE_ROW_HEIGHT }}
                >
                  <TableCell
                    sx={{ maxWidth: '55px', py: 0 }}
                    padding="checkbox"
                  >
                    <Checkbox
                      data-testid={`discrete-mapping-checkbox-${key}`}
                      onClick={() => toggleSelected(key, selected)}
                      checked={selected}
                    />
                  </TableCell>
                  <TableCell sx={{ maxWidth: '205px', py: 0 }}>
                    <Box
                      sx={{
                        maxWidth: '220px',
                        display: 'flex',
                        alignItems: 'center',
                      }}
                    >
                      {!inColumn && (
                        <Tooltip title={warning}>
                          <WarningAmberIcon sx={{ color: '#f0ad4e', mr: 1 }} />
                        </Tooltip>
                      )}
                      <Box title={String(key)} sx={ELLIPSIS}>
                        {`${key}`}
                      </Box>
                    </Box>
                  </TableCell>
                  <TableCell
                    align="center"
                    sx={{
                      minWidth: '100px',
                      py: 0,
                    }}
                  >
                    <Box display="flex" justifyContent="center">
                      <VisualPropertyValueForm
                        visualProperty={props.visualProperty}
                        currentValue={value}
                        currentNetworkId={props.currentNetworkId}
                        onValueChange={(newValue) => {
                          const prevMap = mapping?.vpValueMap ?? new Map()
                          postEdit(
                            UndoCommandType.SET_DISCRETE_VALUE,
                            'Set discrete value',
                            [
                              props.currentNetworkId,
                              props.visualProperty.name,
                              [key],
                              prevMap.get(key),
                            ],
                            [
                              props.currentNetworkId,
                              props.visualProperty.name,
                              [key],
                              newValue,
                            ],
                          )
                          setDiscreteMappingValue(
                            props.currentNetworkId,
                            props.visualProperty.name,
                            [key],
                            newValue,
                          )
                        }}
                      />
                    </Box>
                  </TableCell>
                  <TableCell sx={{ maxWidth: '85px', py: 0 }} align="center">
                    <IconButton
                      data-testid={`discrete-mapping-delete-button-${key}`}
                      disabled={value == null}
                      onClick={() => {
                        const prevMap = mapping?.vpValueMap ?? new Map()
                        postEdit(
                          UndoCommandType.DELETE_DISCRETE_VALUE,
                          'Delete discrete value',
                          [
                            props.currentNetworkId,
                            props.visualProperty.name,
                            [key],
                            prevMap.get(key),
                          ],
                          [
                            props.currentNetworkId,
                            props.visualProperty.name,
                            [key],
                            mapping?.vpValueMap?.get(key),
                          ],
                        )
                        deleteDiscreteMappingValue(
                          props.currentNetworkId,
                          props.visualProperty.name,
                          [key],
                        )
                      }}
                    >
                      <DeleteIcon />
                    </IconButton>
                  </TableCell>
                </TableRow>
              )
            })}
            <SpacerRow height={bottomSpacer} colSpan={4} />
          </TableBody>
        </Table>
      </TableContainer>

      <Divider />

      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          mt: 2.2,
          flexShrink: 0,
        }}
      >
        <Box>
          <Button
            data-testid="discrete-mapping-remove-selected-button"
            size="small"
            variant="outlined"
            color="error"
            disabled={selectedDiscreteMappingEntries.size === 0}
            onClick={() => {
              postEdit(
                UndoCommandType.DELETE_DISCRETE_VALUE_MAP,
                'Remove selected discrete values',
                [
                  props.currentNetworkId,
                  props.visualProperty.name,
                  props.visualProperty.mapping,
                ],
                [
                  props.currentNetworkId,
                  props.visualProperty.name,
                  Array.from(selectedDiscreteMappingEntries) as ValueType[],
                ],
              )
              deleteDiscreteMappingValue(
                props.currentNetworkId,
                props.visualProperty.name,
                Array.from(selectedDiscreteMappingEntries) as ValueType[],
              )
            }}
          >
            Remove selected
          </Button>
        </Box>
        <Box sx={{ m: 0, display: 'flex', justifyContent: 'end' }}>
          <VisualPropertyValueForm
            visualProperty={props.visualProperty}
            currentValue={currentDiscreteMappingformVPValue}
            currentNetworkId={props.currentNetworkId}
            onValueChange={(newValue) =>
              setCurrentDiscreteMappingformVPValue(newValue)
            }
          />
          <Button
            data-testid="discrete-mapping-apply-selected-button"
            sx={{ ml: 1 }}
            size="small"
            variant="contained"
            disabled={selectedDiscreteMappingEntries.size === 0}
            onClick={() => {
              postEdit(
                UndoCommandType.SET_DISCRETE_VALUE_MAP,
                'Apply to selected discrete values',
                [
                  props.currentNetworkId,
                  props.visualProperty.name,
                  props.visualProperty.mapping,
                ],
                [
                  props.currentNetworkId,
                  props.visualProperty.name,
                  Array.from(selectedDiscreteMappingEntries) as ValueType[],
                  currentDiscreteMappingformVPValue,
                ],
              )
              setDiscreteMappingValue(
                props.currentNetworkId,
                props.visualProperty.name,
                Array.from(selectedDiscreteMappingEntries) as ValueType[],
                currentDiscreteMappingformVPValue,
              )
            }}
          >
            Apply to selected
          </Button>
        </Box>
      </Box>
    </Box>
  )
}
