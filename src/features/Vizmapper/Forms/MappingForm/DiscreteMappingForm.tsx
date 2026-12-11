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
  Tooltip,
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

// Distinguishes the number 1 from the string '1'.
const rowKey = (key: ValueType): string => `${typeof key}:${String(key)}`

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
  // missing key carries its warning text.
  const elementsToRender: DiscreteRow[] = React.useMemo(() => {
    if (group === VisualPropertyGroup.Network) {
      return []
    }
    // all values found in the mapped column
    const networkAttributeValues: Set<ValueType> =
      table === undefined ? new Set() : columnValueSet(table, attribute)
    const mappingKeys = Array.from(vpValueMap?.keys() ?? [])
    const allKeys = new Set([...mappingKeys, ...networkAttributeValues])
    const inColumn: DiscreteRow[] = []
    const notInColumn: DiscreteRow[] = []
    for (const key of allKeys) {
      if (networkAttributeValues.has(key)) {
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

  const {
    start,
    end,
    topSpacer,
    bottomSpacer,
    containerRef: tableRef,
  } = useWindowedRows({
    count: elementsToRender.length,
    rowHeight: DISCRETE_ROW_HEIGHT,
  })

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
    elementsToRender.length === selectedDiscreteMappingEntries.size
  const someSelected = selectedDiscreteMappingEntries.size > 0
  return (
    <Box>
      <TableContainer
        ref={tableRef}
        data-testid="discrete-mapping-table"
        sx={{ width: '460px', height: '400px' }}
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
                        new Set(elementsToRender.map((e) => e.key)),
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
            {elementsToRender
              .slice(start, end)
              .map(({ key, inColumn, warning }) => {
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
                            <WarningAmberIcon
                              sx={{ color: '#f0ad4e', mr: 1 }}
                            />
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
        }}
      >
        <Box>
          <Button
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
