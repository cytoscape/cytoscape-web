import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined'
import AddBoxOutlinedIcon from '@mui/icons-material/AddBoxOutlined'
import DeleteIcon from '@mui/icons-material/Delete'
import FileUploadIcon from '@mui/icons-material/FileUpload'
import { Box, Button, Tooltip } from '@mui/material'
import React from 'react'
import { CompactSelection, GridSelection } from '@glideapps/glide-data-grid'

import { IdType } from '../../../models/IdType'
import { Table, ValueType, ValueTypeName } from '../../../models/TableModel'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { TableDisplayConfiguration } from '../../../models/TableModel/TableDisplayConfiguration'
import { CellEdit } from '../../../models/StoreModel/TableStoreModel'
import {
  deserializeValue,
  serializedStringIsValid,
} from '../../../models/TableModel/impl/valueTypeImpl'
import { useTableScrollStore } from '../../../data/hooks/stores/TableScrollStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useJoinTableToNetworkStore } from '../../TableDataLoader/store/joinTableToNetworkStore'
import { ExportTable } from '../../ToolBar/DataMenu/ExportTableToFile/ExportTable'
import { columnNameProblem } from '../utils/columnNameProblem'
import { rowsOfSelectedElements } from '../utils/contextMenuActions'

import { CreateTableColumnForm } from '../TableColumnForm'
import type { ActionColumn } from '../utils/columnActions'

/** The buttons' icons; the manual draws the same ones (UiIcon). */
export const InsertColumnIcon = AddBoxOutlinedIcon
export const DeleteColumnIcon = DeleteIcon
export const ImportTableIcon = FileUploadIcon

// --- Helper Components ---
const ButtonTooltip = ({
  title,
  children,
}: {
  title: string
  children: React.ReactElement
}) => (
  <Tooltip
    title={title}
    placement="top"
    PopperProps={{
      modifiers: [
        {
          name: 'offset',
          options: {
            offset: [0, -16],
          },
        },
      ],
    }}
  >
    {children}
  </Tooltip>
)

const ToolbarIconButton = ({
  title,
  disabled = false,
  onClick,
  testId,
  children,
}: {
  title: string
  disabled?: boolean
  onClick: () => void
  testId?: string
  children: React.ReactElement
}) => (
  <ButtonTooltip title={title}>
    <span>
      <Button
        data-testid={testId}
        disabled={disabled}
        onClick={onClick}
        sx={{
          minWidth: 40,
          maxWidth: 40,
          height: 40,
          p: 0,
          color: (theme) => theme.palette.text.primary,
          // border: (theme) => `1px solid ${theme.palette.text.secondary}`,
        }}
      >
        {children}
      </Button>
    </span>
  </ButtonTooltip>
)

const ToolbarTextButton = ({
  onClick,
  testId,
  disabled = false,
  title = '',
  children,
}: {
  onClick: () => void
  testId?: string
  disabled?: boolean
  // Tooltip; an empty title shows none
  title?: string
  children: React.ReactNode
}) => (
  <ButtonTooltip title={title}>
    <span>
      <Button
        data-testid={testId}
        variant="outlined"
        size="small"
        disabled={disabled}
        onClick={onClick}
        sx={{
          textTransform: 'none',
          color: (theme) => theme.palette.text.primary,
          borderColor: (theme) => theme.palette.text.secondary,
          borderRadius: 4,
        }}
      >
        {children}
      </Button>
    </span>
  </ButtonTooltip>
)

export interface TableToolbarProps {
  currentNetworkId: IdType
  currentTable: Table | undefined
  nodeTable: Table | undefined
  tables: Record<string, any>
  selection: GridSelection
  setSelection: (selection: GridSelection) => void
  rows: any[] | undefined
  allColumns: any[] | undefined
  tableDisplayConfiguration: TableDisplayConfiguration | undefined
  setTableDisplayConfiguration: (
    networkId: IdType,
    config: TableDisplayConfiguration,
  ) => void
  /**
   * Insert-column records no undo entry, so it marks the network itself. Every other write in this toolbar is marked by
   * `postEdit` (#680).
   */
  setNetworkModified: (networkId: IdType, modified: boolean) => void
  postEdit: (
    type: UndoCommandType,
    desc: string,
    undo: any[],
    redo: any[],
  ) => void
  addColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    colName: string,
    dataType: ValueTypeName,
    defValue: any,
  ) => void
  /** Asks for a confirmation, then deletes the columns together */
  onDeleteColumns: (columns: ActionColumn[]) => void
  applyValueToElements: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    colKey: string,
    val: any,
    elements?: string[],
  ) => void
  exclusiveSelect: (
    networkId: IdType,
    nodeIds: string[],
    edgeIds: string[],
  ) => void
  // Elements selected in the network view, for the current table
  selectedElementIds: IdType[]
}

export const TableToolbar: React.FC<TableToolbarProps> = ({
  currentNetworkId,
  currentTable,
  nodeTable,
  tables,
  selection,
  setSelection,
  rows,
  allColumns,
  tableDisplayConfiguration,
  setTableDisplayConfiguration,
  setNetworkModified,
  postEdit,
  addColumn,
  onDeleteColumns,
  applyValueToElements,
  exclusiveSelect,
  selectedElementIds,
}) => {
  const showTableJoinForm = useJoinTableToNetworkStore(
    (state: any) => state.setShow,
  )

  // Modals state
  const [showCreateColumnForm, setShowCreateColumnForm] = React.useState(false)
  const [showExportTable, setShowExportTable] = React.useState(false)
  const [createColumnFormError, setCreateColumnFormError] = React.useState<
    string | undefined
  >(undefined)

  // Derived state
  // ID, Source Node and Target Node are not columns of the table
  const deletableColumns: ActionColumn[] = selection.columns
    .toArray()
    .map((index) => allColumns?.[index])
    .filter((column) => column != null && column.isVirtual !== true)

  const selectedCell = selection.current?.cell ?? null
  const isSelectedCellVirtual =
    selectedCell != null &&
    allColumns?.[selectedCell[0]] &&
    (allColumns[selectedCell[0]] as any).isVirtual

  const selectedCellToolbar =
    selectedCell != null && !isSelectedCellVirtual ? (
      <Box
        sx={{
          display: 'flex',
          gap: 1,
          ml: 2,
          backgroundColor: 'transparent',
          minWidth: '540px',
        }}
      >
        <ToolbarTextButton
          testId="table-toolbar-apply-value-to-column-button"
          onClick={() => {
            const [columnIndex, rowIndex] = selectedCell
            const rowData = rows?.[rowIndex]
            const column = allColumns?.[columnIndex]
            if (rowData == null || column == null) return
            const columnKey = column.id
            const cellValue = (rowData as any)?.[columnKey]
            const cellEdits: CellEdit[] = []
            const prevColumnValues: CellEdit[] = []
            Array.from(currentTable?.rows.entries() || []).map(([k, v]) => {
              cellEdits.push({ row: k, column: columnKey, value: cellValue })
              prevColumnValues.push({
                row: k,
                column: columnKey,
                value: (v as any)?.[columnKey] as ValueType,
              })
            })
            postEdit(
              UndoCommandType.APPLY_VALUE_TO_COLUMN,
              'Apply value to column',
              [
                currentNetworkId,
                currentTable === nodeTable ? 'node' : 'edge',
                prevColumnValues,
              ],
              [
                currentNetworkId,
                currentTable === nodeTable ? 'node' : 'edge',
                cellEdits,
              ],
            )
            applyValueToElements(
              currentNetworkId,
              currentTable === nodeTable ? 'node' : 'edge',
              columnKey,
              cellValue,
            )
          }}
        >
          Apply Value to Column
        </ToolbarTextButton>
        <ToolbarTextButton
          testId="table-toolbar-apply-value-to-selected-button"
          disabled={selectedElementIds.length === 0}
          title={
            selectedElementIds.length === 0
              ? `Select ${currentTable === nodeTable ? 'nodes' : 'edges'} in the network first`
              : ''
          }
          onClick={() => {
            const [columnIndex, rowIndex] = selectedCell
            const rowData = rows?.[rowIndex]
            const column = allColumns?.[columnIndex]
            if (rowData == null || column == null) return
            const targetRows = rowsOfSelectedElements(rows, selectedElementIds)
            if (targetRows.length === 0) return
            const columnKey = column.id
            const cellValue = (rowData as any)?.[columnKey]
            const cellEdits: CellEdit[] = []
            const prevColumnValues: CellEdit[] = []

            targetRows.forEach((r) => {
              const rowId = r.id
              cellEdits.push({
                row: rowId,
                column: columnKey,
                value: cellValue,
              })
              prevColumnValues.push({
                row: rowId,
                column: columnKey,
                value: (r as any)?.[columnKey] as ValueType,
              })
            })

            postEdit(
              UndoCommandType.APPLY_VALUE_TO_SELECTED,
              'Apply value to selected elements',
              [
                currentNetworkId,
                currentTable === nodeTable ? 'node' : 'edge',
                prevColumnValues,
              ],
              [
                currentNetworkId,
                currentTable === nodeTable ? 'node' : 'edge',
                cellEdits,
              ],
            )
            applyValueToElements(
              currentNetworkId,
              currentTable === nodeTable ? 'node' : 'edge',
              columnKey,
              cellValue,
              targetRows.map((r) => r.id),
            )
          }}
        >
          {`Apply Value to Selected ${currentTable === nodeTable ? 'Nodes' : 'Edges'}`}
        </ToolbarTextButton>
      </Box>
    ) : null

  const selectedRowToolbar =
    selection.rows.length > 0 ? (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          ml: 2,
          backgroundColor: 'transparent',
        }}
      >
        <ToolbarTextButton
          testId="table-toolbar-select-elements-button"
          onClick={() => {
            const rowsToSelect = selection.rows.toArray()
            const rowIds = rowsToSelect
              .map((r) => rows?.[r].id)
              .filter((id) => id !== undefined)
            if (currentTable === nodeTable) {
              exclusiveSelect(currentNetworkId, rowIds, [])
            } else {
              exclusiveSelect(currentNetworkId, [], rowIds)
            }
            setSelection({ ...selection, rows: CompactSelection.empty() })
          }}
        >
          {`Select ${currentTable === nodeTable ? 'Nodes' : 'Edges'}`}
        </ToolbarTextButton>
      </Box>
    ) : null

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        ml: 1,
        backgroundColor: 'transparent',
      }}
    >
      <ToolbarIconButton
        testId="insert-column-button"
        title="Insert new column…"
        disabled={tables[currentNetworkId] === undefined}
        onClick={() => setShowCreateColumnForm(true)}
      >
        <InsertColumnIcon />
      </ToolbarIconButton>
      <ToolbarIconButton
        testId="delete-column-button"
        title={
          deletableColumns.length > 1
            ? `Delete ${deletableColumns.length} columns`
            : 'Delete column'
        }
        disabled={deletableColumns.length === 0}
        onClick={() => onDeleteColumns(deletableColumns)}
      >
        <DeleteColumnIcon />
      </ToolbarIconButton>
      <ToolbarIconButton
        testId="import-table-button"
        title="Import table from file…"
        disabled={tables[currentNetworkId] === undefined}
        onClick={() => showTableJoinForm(true)}
      >
        <ImportTableIcon />
      </ToolbarIconButton>
      <ToolbarIconButton
        testId="export-table-button"
        title="Export table to file…"
        disabled={currentTable === undefined}
        onClick={() => setShowExportTable(true)}
      >
        <FileDownloadOutlined />
      </ToolbarIconButton>
      {showExportTable && (
        <ExportTable
          initialTableType={currentTable === nodeTable ? 'node' : 'edge'}
          handleClose={() => setShowExportTable(false)}
        />
      )}
      <CreateTableColumnForm
        error={createColumnFormError}
        open={showCreateColumnForm}
        onClose={() => {
          setShowCreateColumnForm(false)
          setCreateColumnFormError(undefined)
        }}
        onSubmit={(
          columnName: string,
          dataType: ValueTypeName,
          value: string,
        ) => {
          const nameProblem = columnNameProblem(
            currentTable?.columns ?? [],
            columnName,
          )
          const valueIsValid = serializedStringIsValid(dataType, value)
          if (nameProblem !== undefined) {
            setCreateColumnFormError(nameProblem)
          } else {
            if (!valueIsValid) {
              setCreateColumnFormError(
                `Default value ${value} is not a valid ${dataType}. Please enter a valid ${dataType}`,
              )
            } else {
              const valueType = deserializeValue(dataType, value)
              const tableType = currentTable === nodeTable ? 'node' : 'edge'
              // Save the resolved configuration first when it differs from
              // the stored one: that drops entries whose column is gone (an
              // undone rename leaves one), which would otherwise claim a new
              // column of that name and its old position (#1042)
              const stored =
                useUiStateStore.getState().ui.visualStyleOptions?.[
                  currentNetworkId
                ]?.visualEditorProperties?.tableDisplayConfiguration
              if (
                tableDisplayConfiguration !== undefined &&
                tableDisplayConfiguration !== stored
              ) {
                setTableDisplayConfiguration(
                  currentNetworkId,
                  tableDisplayConfiguration,
                )
              }
              addColumn(
                currentNetworkId,
                tableType,
                columnName,
                dataType,
                valueType,
              )
              setNetworkModified(currentNetworkId, true)

              // No entry for the new column: the Table Browser lists a
              // column its configuration does not name last, so the new
              // column comes after the existing ones, which keep their
              // order (#1042). It is selected and scrolled into view.
              setCreateColumnFormError(undefined)
              setSelection({
                ...selection,
                columns: CompactSelection.fromSingleSelection(
                  allColumns?.length ?? 0,
                ),
              })
              useTableScrollStore.getState().requestScrollToColumn({
                networkId: currentNetworkId,
                tableType,
                columnName,
              })
              setShowCreateColumnForm(false)
            }
          }
        }}
      />
      {selectedCellToolbar}
      {selectedRowToolbar}
    </Box>
  )
}
