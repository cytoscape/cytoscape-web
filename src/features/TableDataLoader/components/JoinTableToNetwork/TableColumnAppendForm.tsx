import {
  Box,
  Button,
  Checkbox,
  Divider,
  FormControlLabel,
  MenuItem,
  Select,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import Papa from 'papaparse'
import { useEffect, useState } from 'react'

import { useMessageStore } from '../../../../data/hooks/stores/MessageStore'
import { useTableScrollStore } from '../../../../data/hooks/stores/TableScrollStore'
import { useTableStore } from '../../../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../../../data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import {
  Column as CyWebColumn,
  Table,
  ValueTypeName,
} from '../../../../models/TableModel'
import { MessageSeverity } from '../../../../models/MessageModel'
import { ColumnTypeConflictError } from '../../../../models/TableModel/impl/columnNames'
import { BaseMenuItemProps } from '../../../ToolBar/BaseMenuItemProps'
import { ColumnAppendState } from '../../model/ColumnAppendState'
import { ColumnAppendType } from '../../model/ColumnAppendType'
import { DelimiterType } from '../../model/DelimiterType'
import { valueTypeNameLabel as valueTypeName2Label } from '../../../../models/TableModel/impl/valueTypeNameDisplay'
import {
  convertFileDelimiterToEffective,
  convertFileDelimiterToStorageValue,
} from '../../model/impl/DelimiterUtils'
import {
  ELEMENT_ID_KEY,
  findValidRowsToJoin,
  firstAddedColumn,
  joinRowsToTable,
  networkKeyOptions,
  selectAllColumns,
  unselectAllColumns,
  updateColumnAppend,
  updateColumnAppendType,
  validColumnAppendTypes,
  validNetworkKeyColumns,
  validValueTypesCapt,
} from '../../model/impl/JoinTableToNetwork'
import {
  generateInferredColumnAppend,
  validateColumnValues,
} from '../../model/impl/ParseValues'
import { dropLeadingLines } from '../../model/impl/SkipLines'
import { useJoinTableToNetworkStore } from '../../store/joinTableToNetworkStore'
import {
  AdvancedParseSettings,
  ColumnHeaderEditor,
  InfoAlert,
  ParsedRow,
  PreviewDataTable,
} from '../previewTableParts'
import { ValueTypeForm, ValueTypeNameRender } from '../ValueTypeNameForm'
import { ColumnAppendForm, ColumnAppendTypeRender } from './ColumnAppendForm'

// Select values: a column's value carries a prefix, so no column name can
// equal the element id option's
const keyOptionValue = (column: CyWebColumn): string =>
  column === ELEMENT_ID_KEY ? 'element-id' : `column:${column.name}`

export function TableColumnAppendForm(props: BaseMenuItemProps) {
  const addMessage = useMessageStore((state) => state.addMessage)
  const [loading, setLoading] = useState(false)
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )

  const activeTableIndex = useUiStateStore(
    (state) => state.ui.tableUi.activeTabIndex,
  )
  const setNetworkModified = useWorkspaceStore(
    (state) => state.setNetworkModified,
  )
  const table = useTableStore((state) => state.tables[currentNetworkId])
  const setTable = useTableStore((state) => state.setTable)
  const nodeTable = table?.nodeTable
  const edgeTable = table?.edgeTable

  const rawText = useJoinTableToNetworkStore((state) => state.rawText)
  const reset = useJoinTableToNetworkStore((state) => state.reset)
  const options = useJoinTableToNetworkStore((state) => state.options)
  const setOptions = useJoinTableToNetworkStore((state) => state.setOptions)

  const [tableToAppend, setTableToAppend] = useState<'node' | 'edge'>(
    activeTableIndex === 0 || activeTableIndex === 2 ? 'node' : 'edge',
  )
  const [caseSensitiveKeyValues, setCaseSensitiveKeyValues] = useState(true)
  const [networkKeyColumn, setNetworkKeyColumn] = useState<
    CyWebColumn | undefined
  >(undefined)

  const [validColumnTypes, setValidColumnAppendTypes] = useState<
    ColumnAppendType[]
  >(Object.values(ColumnAppendType))
  const [validValueTypeNames, setValidValueTypeNames] = useState<
    ValueTypeName[]
  >(Object.values(ValueTypeName))

  const [skipNLines, setSkipNLines] = useState(0)
  const [useFirstRowAsColumns, setUseFirstRowAsColumns] = useState(true)

  const [decimalDelimiter, setDecimalDelimiter] = useState<string>('.')
  const [customDecimalDelimiter, setCustomDecimalDelimiter] =
    useState<string>('')
  const effectiveDecimalDelimiter =
    decimalDelimiter === 'custom' && customDecimalDelimiter
      ? customDecimalDelimiter
      : decimalDelimiter

  // File delimiter state
  const [fileDelimiter, setFileDelimiter] = useState<string>(() => {
    const delim = options.delimiter
    if (!delim || delim === ',') return 'auto'
    if (delim === '\t') return 'tab'
    if (delim === ' ') return 'space'
    return delim
  })
  const [customFileDelimiter, setCustomFileDelimiter] = useState<string>('')
  const effectiveFileDelimiter = convertFileDelimiterToEffective(
    fileDelimiter,
    customFileDelimiter,
  )

  const [rows, setRows] = useState<ParsedRow[]>(() => {
    const result = Papa.parse(rawText, {
      header: useFirstRowAsColumns,
      skipEmptyLines: true,
      delimiter: effectiveFileDelimiter,
    })
    // Transform decimal delimiter if needed
    return (result.data as ParsedRow[]).map((row) => {
      if (effectiveDecimalDelimiter && effectiveDecimalDelimiter !== '.') {
        const newRow: Record<string, any> = {}
        for (const key in row) {
          if (
            typeof row[key] === 'string' &&
            row[key].includes(effectiveDecimalDelimiter)
          ) {
            newRow[key] = row[key].replace(effectiveDecimalDelimiter, '.')
          } else {
            newRow[key] = row[key]
          }
        }
        return newRow
      }
      return row
    })
  })
  const [columns, setColumns] = useState<ColumnAppendState[]>(() => {
    const nextColumns = generateInferredColumnAppend(rows as ParsedRow[])

    return nextColumns
  })

  const onColumnAppendTypeChange = (index: number, value: ColumnAppendType) => {
    const nextValidVtns = validValueTypesCapt(value)
    setValidValueTypeNames(nextValidVtns)
    const nextColumns = updateColumnAppend(value, index, columns)

    setColumns(nextColumns)
  }

  const onValueTypeChange = (
    index: number,
    value: ValueTypeName,
    delimiter?: DelimiterType,
  ) => {
    const nextValidCats = validColumnAppendTypes(value)
    setValidColumnAppendTypes(nextValidCats)
    const nextColumns = updateColumnAppendType(value, index, columns, delimiter)

    nextColumns[index].invalidValues = validateColumnValues(
      nextColumns[index],
      rows,
    )

    setColumns(nextColumns)
  }

  const handleConfirm = () => {
    setLoading(true)
    const table = tableToAppend === 'node' ? nodeTable : edgeTable
    if (networkKeyColumn != null) {
      let nextTable: Table
      try {
        nextTable = joinRowsToTable(
          table,
          rows as ParsedRow[],
          columns,
          networkKeyColumn,
          caseSensitiveKeyValues,
        )
      } catch (error) {
        setLoading(false)
        if (!(error instanceof ColumnTypeConflictError)) throw error
        // Nothing was written: the dialog stays open so the types can be fixed
        addMessage({
          duration: 10000,
          message: `Failed to join the table: ${error.message}`,
          severity: MessageSeverity.ERROR,
        })
        return
      }
      setTable(currentNetworkId, tableToAppend, nextTable)
      // Bring the first added column into view when the Table Browser shows
      // this table; a collapsed browser stays collapsed (#1042)
      const added = firstAddedColumn(table, nextTable)
      if (added !== undefined) {
        useTableScrollStore.getState().requestScrollToColumn({
          networkId: currentNetworkId,
          tableType: tableToAppend,
          columnName: added.name,
        })
      }
    }
    setNetworkModified(currentNetworkId, true)
    setLoading(false)
    reset()
    props.onClick()
  }

  const handleSelectNoneClick = () => {
    const newColumns = unselectAllColumns(columns)

    setColumns(newColumns)
  }

  const handleSelectAllClick = () => {
    const newColumns = selectAllColumns(columns)

    setColumns(newColumns)
  }

  const handleCancel = () => {
    reset()
    props.onClick()
  }

  const handleColumnClick = (column: ColumnAppendState) => {
    const { meaning, dataType } = column
    setValidColumnAppendTypes(validColumnAppendTypes(dataType))
    setValidValueTypeNames(validValueTypesCapt(meaning))
  }

  const keyCol = columns.find((c) => c.meaning === ColumnAppendType.Key)

  const selectedTable = tableToAppend === 'node' ? nodeTable : edgeTable

  // Re-derive the default key column only when the node/edge target toggles.
  // Including nodeTable/edgeTable would overwrite the user's manually selected
  // key column whenever the tables mutate.
  useEffect(() => {
    const table = tableToAppend === 'node' ? nodeTable : edgeTable

    // A table column first, as before; the element id when there is none
    // (an edge table with no name column)
    setNetworkKeyColumn(
      validNetworkKeyColumns(table.columns)[0] ?? ELEMENT_ID_KEY,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on node/edge toggle; tables would reset user's key choice
  }, [tableToAppend])

  // Re-parse only when parse options change, merging the user's existing column
  // choices. `columns` must stay out of the deps: the effect calls setColumns
  // with fresh identities, so adding it would loop.
  useEffect(() => {
    if (rawText === '') {
      return
    }
    // With a header row the skipped lines leave the text before the parse:
    // Papa.parse reads its first line as the column names, so a metadata line
    // would otherwise land in result.meta.fields.
    const parseInput = useFirstRowAsColumns
      ? dropLeadingLines(rawText, skipNLines)
      : rawText
    const result = Papa.parse(parseInput, {
      header: useFirstRowAsColumns,
      skipEmptyLines: true,
      delimiter: effectiveFileDelimiter,
    })
    // A blank-lines-only file parses to zero rows; the headerless branch
    // below would then call Object.keys(result.data[0]) on undefined.
    if (result.data.length === 0) {
      setRows([])
      setColumns([])
      return
    }
    const rows = useFirstRowAsColumns
      ? result.data
      : result.data.slice(skipNLines)

    let headers: string[]
    if (useFirstRowAsColumns) {
      headers = result.meta.fields as string[]
      const transformedRows = (rows as ParsedRow[]).map((row) => {
        if (effectiveDecimalDelimiter && effectiveDecimalDelimiter !== '.') {
          const newRow: Record<string, any> = {}
          for (const key in row) {
            if (
              typeof row[key] === 'string' &&
              row[key].includes(effectiveDecimalDelimiter)
            ) {
              newRow[key] = row[key].replace(effectiveDecimalDelimiter, '.')
            } else {
              newRow[key] = row[key]
            }
          }
          return newRow
        }
        return row
      })
      setRows(transformedRows)

      const nextColumns = headers.map((c, i) => {
        const existingColumn = columns[i] ?? {}
        return {
          ...existingColumn,
          name: headers[i],
          dataType: existingColumn.dataType ?? ValueTypeName.String,
          meaning: existingColumn.meaning ?? ColumnAppendType.Attribute,
          invalidValues: existingColumn.invalidValues ?? [],
          rowsToJoin: existingColumn.rowsToJoin ?? [],
        }
      })

      // Validate columns after updating to populate invalidValues
      const validatedColumns = nextColumns.map((col) => ({
        ...col,
        invalidValues: validateColumnValues(col, transformedRows),
      }))

      setColumns(validatedColumns)
    } else {
      headers = Object.keys(result.data[0] as { [s: string]: string }).map(
        (h, i) => `Column ${i + 1}`,
      )
      const nextColumns = headers.map((c, i) => {
        const existingColumn = columns[i] ?? {}
        return {
          ...existingColumn,
          name: headers[i],
          dataType: existingColumn.dataType ?? ValueTypeName.String,
          meaning: existingColumn.meaning ?? ColumnAppendType.Attribute,
          invalidValues: existingColumn.invalidValues ?? [],
          rowsToJoin: existingColumn.rowsToJoin ?? [],
        }
      })

      setColumns(nextColumns)
      const nextRows = (rows as string[][]).map((r: string[]): ParsedRow => {
        const rowData: Record<string, string> = {}
        headers.forEach((h: string, j: number) => {
          rowData[h] = r[j]
        })
        return rowData as ParsedRow
      })

      setRows(
        nextRows.map((row) => {
          if (effectiveDecimalDelimiter && effectiveDecimalDelimiter !== '.') {
            const newRow: Record<string, any> = {}
            for (const key in row) {
              if (
                typeof row[key] === 'string' &&
                row[key].includes(effectiveDecimalDelimiter)
              ) {
                newRow[key] = row[key].replace(effectiveDecimalDelimiter, '.')
              } else {
                newRow[key] = row[key]
              }
            }
            return newRow
          }
          return row
        }),
      )

      // Validate columns after rows are updated
      const validatedColumns = nextColumns.map((col) => ({
        ...col,
        invalidValues: validateColumnValues(col, nextRows),
      }))

      setColumns(validatedColumns)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-parse on option change only; adding columns would loop
  }, [
    rawText,
    skipNLines,
    useFirstRowAsColumns,
    decimalDelimiter,
    customDecimalDelimiter,
    effectiveFileDelimiter,
  ])

  // Update store when delimiter changes
  useEffect(() => {
    const delimiterValue = convertFileDelimiterToStorageValue(
      fileDelimiter,
      customFileDelimiter,
    )
    setOptions({ delimiter: delimiterValue })
  }, [fileDelimiter, customFileDelimiter, setOptions])

  const columnsToImport = columns.filter(
    (c) => c.meaning !== ColumnAppendType.NotImported,
  )

  const rowValuesAreValid = columnsToImport.every(
    (c) => c.invalidValues.length === 0,
  )
  const submitDisabled = !(rowValuesAreValid && keyCol !== undefined)

  const rowsToJoin = findValidRowsToJoin(
    tableToAppend === 'node' ? nodeTable : edgeTable,
    rows,
    keyCol,
    networkKeyColumn,
    caseSensitiveKeyValues,
  )

  return (
    <Box>
      <Stack spacing={1.5} sx={{ mb: 2 }}>
        <Stack direction="row" alignItems="center">
          <Typography sx={{ width: 200 }}>Import data as</Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={tableToAppend}
            onChange={(_, value) => {
              if (value !== null) {
                setTableToAppend(value as 'node' | 'edge')
              }
            }}
          >
            <ToggleButton value="node">Node table columns</ToggleButton>
            <ToggleButton value="edge">Edge table columns</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Stack direction="row" alignItems="center">
          <Typography sx={{ width: 200 }}>Key Column for Network</Typography>
          <Select
            size="small"
            sx={{ minWidth: 200 }}
            inputProps={{ 'aria-label': 'Key column for network' }}
            // The dialog sits at zIndex 2000; the list must open above it,
            // as the column popovers do (previewTableParts.tsx).
            MenuProps={{ sx: { zIndex: 2001 } }}
            data-testid="table-column-append-network-key-select"
            value={
              networkKeyColumn === undefined
                ? ''
                : keyOptionValue(networkKeyColumn)
            }
            onChange={(event) =>
              setNetworkKeyColumn(
                networkKeyOptions(selectedTable?.columns).find(
                  (c) => keyOptionValue(c) === event.target.value,
                ),
              )
            }
          >
            {networkKeyOptions(selectedTable?.columns).map((c) => (
              <MenuItem
                key={keyOptionValue(c)}
                value={keyOptionValue(c)}
                data-testid={
                  c === ELEMENT_ID_KEY
                    ? 'table-column-append-network-key-element-id'
                    : undefined
                }
              >
                {c === ELEMENT_ID_KEY ? <em>Element ID</em> : c.name}
              </MenuItem>
            ))}
          </Select>
        </Stack>
        <Stack direction="row" alignItems="center">
          <FormControlLabel
            control={
              <Checkbox
                checked={caseSensitiveKeyValues}
                onChange={(event) =>
                  setCaseSensitiveKeyValues(event.target.checked)
                }
              />
            }
            label="Case sensitive key values"
            labelPlacement="start"
            sx={{ ml: 0, '& .MuiFormControlLabel-label': { width: 200 } }}
          />
        </Stack>
      </Stack>
      <Stack direction="row" justifyContent="flex-end" spacing={1}>
        <Button
          data-testid="table-column-append-select-all-button"
          size="small"
          variant="outlined"
          disabled={columns.every(
            (c) => c.meaning !== ColumnAppendType.NotImported,
          )}
          onClick={() => handleSelectAllClick()}
        >
          Select All
        </Button>

        <Button
          data-testid="table-column-append-select-none-button"
          size="small"
          variant="outlined"
          disabled={columns.every(
            (c) => c.meaning === ColumnAppendType.NotImported,
          )}
          onClick={() => handleSelectNoneClick()}
        >
          Select None
        </Button>
      </Stack>
      <Box sx={{ height: 20 }} />

      <PreviewDataTable
        rows={rows}
        columnNames={columns.map((c) => c.name)}
        height={350}
        renderHeader={(i) => {
          const h = columns[i]
          return (
            <ColumnHeaderEditor
              name={h.name}
              invalidValueCount={h.invalidValues.length}
              invalidValueMessage={`Column '${h.name}' has ${h.invalidValues.length} values that cannot be parsed as type ${valueTypeName2Label(h.dataType)}`}
              summary={
                <>
                  <ValueTypeNameRender value={h.dataType} />
                  <ColumnAppendTypeRender value={h.meaning} />
                </>
              }
              onOpen={() => handleColumnClick(h)}
            >
              <Box>
                <Typography variant="caption">Meaning</Typography>
                <Box sx={{ mt: 1 }}>
                  <ColumnAppendForm
                    value={h.meaning}
                    onChange={(value) => onColumnAppendTypeChange(i, value)}
                    validValues={validColumnTypes}
                  />
                </Box>
                <Divider sx={{ my: 2 }} />
                <Typography variant="caption">Data Type</Typography>
                <Box sx={{ mt: 1 }}>
                  <ValueTypeForm
                    value={h.dataType}
                    delimiter={h.delimiter}
                    onChange={(value, delimiter) =>
                      onValueTypeChange(i, value, delimiter)
                    }
                    validValues={validValueTypeNames}
                  />
                </Box>
              </Box>
            </ColumnHeaderEditor>
          )
        }}
        renderCell={(i, row, rowIndex) => {
          const c = columns[i]
          const valueIsInvalid = c.invalidValues?.includes(rowIndex) ?? false
          const willBeJoined = rowsToJoin.includes(rowIndex)
          return (
            <Typography
              variant="caption"
              sx={{
                fontWeight: willBeJoined ? 900 : 500,
                color: valueIsInvalid
                  ? 'error.main'
                  : willBeJoined
                    ? 'text.primary'
                    : 'text.disabled',
              }}
            >
              {row[c.name]}
            </Typography>
          )
        }}
      />
      <Box sx={{ height: 20 }} />
      {keyCol === undefined ? (
        <InfoAlert>
          One column must be assigned as the key column to join the data onto
          the table
        </InfoAlert>
      ) : null}
      {columnsToImport.some((c) => c.invalidValues.length > 0) ? (
        <InfoAlert>
          {`The following columns have values that cannot be parsed as their assigned data type: ${columns
            .filter((c) => c.invalidValues.length > 0)
            .map((c) => `'${c.name}'`)
            .join(', ')}`}
        </InfoAlert>
      ) : null}
      {rowsToJoin.length > 0 ? (
        <InfoAlert>
          {`${rowsToJoin.length} / ${rows.length} rows will be joined to the table`}
        </InfoAlert>
      ) : null}

      {loading ? (
        <InfoAlert>
          Joining table data. Large tables may take up to a few minutes...
        </InfoAlert>
      ) : null}

      <Stack direction="row" justifyContent="space-between">
        <AdvancedParseSettings
          testId="table-column-append-advanced-settings-button"
          state={{
            fileDelimiter,
            setFileDelimiter,
            customFileDelimiter,
            setCustomFileDelimiter,
            decimalDelimiter,
            setDecimalDelimiter,
            customDecimalDelimiter,
            setCustomDecimalDelimiter,
            useFirstRowAsColumns,
            setUseFirstRowAsColumns,
            skipNLines,
            setSkipNLines,
          }}
        />
        <Stack direction="row" spacing={2}>
          <Button
            data-testid="table-column-append-cancel-button"
            disabled={loading}
            variant="outlined"
            onClick={() => handleCancel()}
          >
            Cancel
          </Button>
          <Tooltip
            title={
              submitDisabled
                ? 'All row values must be valid for their corresponding data type. One column must be assigned as the key column.'
                : ''
            }
          >
            <span>
              <Button
                data-testid="table-column-append-confirm-button"
                variant="contained"
                disabled={submitDisabled || loading}
                onClick={() => handleConfirm()}
              >
                Confirm
              </Button>
            </span>
          </Tooltip>
        </Stack>
      </Stack>
    </Box>
  )
}
