import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined'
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
import { deleteColumnUndoParams } from '../../../data/tableDisplay/columnConfiguration'
import {
  finishColumnMappingCascade,
  pendingColumnMappings,
} from '../../../data/tableDisplay/columnMappingUndo'
import {
  findColumnEntry,
  renameColumnEntry,
} from '../../../models/TableModel/impl/tableDisplayConfiguration'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useJoinTableToNetworkStore } from '../../TableDataLoader/store/joinTableToNetworkStore'
import { ExportTable } from '../../ToolBar/DataMenu/ExportTableToFile/ExportTable'
import { VisualProperty } from '../../../models/VisualStyleModel'
import { columnNameProblem } from '../utils/columnNameProblem'
import { rowsOfSelectedElements } from '../utils/contextMenuActions'

import {
  CreateTableColumnForm,
  DeleteTableColumnForm,
  EditTableColumnForm,
} from '../TableColumnForm'

/**
 * Glyphs of the Cytoscape icon font (`src/assets/icons.css`) on the two
 * toolbar buttons. The manual draws the same glyphs (UiIcon).
 */
export const INSERT_COLUMN_GLYPH = '\u2011'
export const IMPORT_TABLE_GLYPH = ','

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
          minWidth: 48,
          maxWidth: 48,
          height: 48,
          p: 0,
          color: (theme) => theme.palette.text.primary,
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
  edgeTable: Table | undefined
  tables: Record<string, any>
  selection: GridSelection
  setSelection: (selection: GridSelection) => void
  rows: any[] | undefined
  allColumns: any[] | undefined
  tableDisplayConfiguration: TableDisplayConfiguration | undefined
  createUpdatedTableDisplayConfiguration: (
    config: any,
  ) => TableDisplayConfiguration
  setTableDisplayConfiguration: (
    networkId: IdType,
    config: TableDisplayConfiguration,
  ) => void
  /**
   * Sort, duplicate and insert-column record no undo entry, so they mark the
   * network themselves. Every other write in this toolbar is marked by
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
  deleteColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    colName: string,
  ) => void
  setColumnName: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    oldName: string,
    newName: string,
  ) => void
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
  visualPropertiesDependentOnSelectedColumn: VisualProperty<any>[]
  setSort: (sort: any) => void
  /** Returns the copy's name, or undefined when nothing was copied */
  duplicateColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    colName: string,
  ) => string | undefined
  // Elements selected in the network view, for the current table
  selectedElementIds: IdType[]
}

export const TableToolbar: React.FC<TableToolbarProps> = ({
  currentNetworkId,
  currentTable,
  nodeTable,
  edgeTable,
  tables,
  selection,
  setSelection,
  rows,
  allColumns,
  tableDisplayConfiguration,
  createUpdatedTableDisplayConfiguration,
  setTableDisplayConfiguration,
  setNetworkModified,
  postEdit,
  addColumn,
  deleteColumn,
  setColumnName,
  applyValueToElements,
  exclusiveSelect,
  visualPropertiesDependentOnSelectedColumn,
  setSort,
  duplicateColumn,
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
  const [showEditColumnForm, setShowEditColumnForm] = React.useState(false)
  const [columnFormError, setColumnFormError] = React.useState<
    string | undefined
  >(undefined)
  const [showDeleteColumnForm, setShowDeleteColumnForm] = React.useState(false)
  const [deleteColumnFormError, setDeleteColumnFormError] = React.useState<
    string | undefined
  >(undefined)

  // Derived state
  const selectedColumnIndex = selection.columns.first()
  const selectedColumn =
    selectedColumnIndex !== undefined && allColumns != null
      ? allColumns[selectedColumnIndex]
      : null

  const selectedCell = selection.current?.cell ?? null
  const isSelectedCellVirtual =
    selectedCell != null &&
    allColumns?.[selectedCell[0]] &&
    (allColumns[selectedCell[0]] as any).isVirtual

  const selectedColumnToolbar =
    selectedColumnIndex !== undefined &&
    selectedColumn != null &&
    !(selectedColumn as any).isVirtual ? (
      <>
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
            testId="table-toolbar-sort-asc-button"
            onClick={() => {
              if (selectedColumn != null) {
                const columnKey = selectedColumn.id
                const columnType = selectedColumn.type
                setSort({
                  column: columnKey,
                  direction: 'asc',
                  valueType: columnType,
                })
                const newTableDisplayConfiguration =
                  createUpdatedTableDisplayConfiguration({
                    sortColumn: columnKey,
                    sortDirection: 'ascending',
                  })
                setTableDisplayConfiguration(
                  currentNetworkId,
                  newTableDisplayConfiguration,
                )
                setNetworkModified(currentNetworkId, true)
              }
            }}
          >
            Sort Asc
          </ToolbarTextButton>
          <ToolbarTextButton
            testId="table-toolbar-sort-desc-button"
            onClick={() => {
              if (selectedColumn != null) {
                const columnKey = selectedColumn.id
                const columnType = selectedColumn.type
                setSort({
                  column: columnKey,
                  direction: 'desc',
                  valueType: columnType,
                })
                const newTableDisplayConfiguration =
                  createUpdatedTableDisplayConfiguration({
                    sortColumn: columnKey,
                    sortDirection: 'descending',
                  })
                setTableDisplayConfiguration(
                  currentNetworkId,
                  newTableDisplayConfiguration,
                )
                setNetworkModified(currentNetworkId, true)
              }
            }}
          >
            Sort Desc
          </ToolbarTextButton>
          <ToolbarTextButton
            testId="table-toolbar-duplicate-column-button"
            onClick={() => {
              if (
                selectedColumn === null ||
                selectedColumnIndex === undefined ||
                (selectedColumn as any)?.isVirtual
              ) {
                return
              }
              const columnKey = selectedColumn.id
              const tableType = currentTable === nodeTable ? 'node' : 'edge'
              const copyName = duplicateColumn(
                currentNetworkId,
                tableType,
                columnKey,
              )
              if (copyName === undefined) return
              setNetworkModified(currentNetworkId, true)

              // The copy goes right after the original (#1042). Placed by
              // the original's entry in the configuration, which also lists
              // hidden columns, and with its width. Without an entry the
              // Table Browser would list the copy last.
              const entries =
                (tableType === 'node'
                  ? tableDisplayConfiguration?.nodeTable
                  : tableDisplayConfiguration?.edgeTable
                )?.columnConfiguration ??
                (currentTable?.columns ?? [])
                  .filter((col) => col.name !== copyName)
                  .map((col) => ({
                    attributeName: col.name,
                    visible: true,
                    columnWidth: undefined,
                  }))
              const originalAt = entries.findIndex(
                (col) => col.attributeName === columnKey,
              )
              if (originalAt !== -1) {
                const copyEntry = {
                  ...entries[originalAt],
                  attributeName: copyName,
                }
                setTableDisplayConfiguration(
                  currentNetworkId,
                  createUpdatedTableDisplayConfiguration({
                    columnConfiguration: [
                      ...entries.slice(0, originalAt + 1),
                      copyEntry,
                      ...entries.slice(originalAt + 1),
                    ],
                  }),
                )
              }

              // The grid lists the copy right after the selected original
              setSelection({
                ...selection,
                columns: CompactSelection.fromSingleSelection(
                  selectedColumnIndex + 1,
                ),
              })
              useTableScrollStore.getState().requestScrollToColumn({
                networkId: currentNetworkId,
                tableType,
                columnName: copyName,
              })
            }}
          >
            Duplicate
          </ToolbarTextButton>
          <ToolbarTextButton
            testId="table-toolbar-edit-column-button"
            onClick={() => setShowEditColumnForm(true)}
          >
            Edit Column Name
          </ToolbarTextButton>
          <ToolbarTextButton
            testId="table-toolbar-delete-column-button"
            onClick={() => setShowDeleteColumnForm(true)}
          >
            Delete Column
          </ToolbarTextButton>
        </Box>
        <EditTableColumnForm
          error={columnFormError}
          dependentVisualProperties={visualPropertiesDependentOnSelectedColumn}
          open={showEditColumnForm}
          column={selectedColumn}
          onClose={() => {
            setShowEditColumnForm(false)
            setColumnFormError(undefined)
          }}
          onSubmit={(
            newColumnName: string,
            mappingUpdateType?: 'delete' | 'rename',
          ) => {
            const nameProblem = columnNameProblem(
              currentTable?.columns ?? [],
              newColumnName,
              selectedColumn.id,
            )
            if (nameProblem !== undefined) {
              setColumnFormError(nameProblem)
            } else {
              // The dialog's choice for the mappings; the entry gets the
              // record of what it changes once the cascade has run: undo
              // puts them back, redo repeats the choice (#1053)
              const pendingMappings = pendingColumnMappings(mappingUpdateType)
              const mappingParams =
                pendingMappings === undefined ? [] : [pendingMappings]
              postEdit(
                UndoCommandType.RENAME_COLUMN,
                `Rename column '${selectedColumn.title}' to '${newColumnName}'`,
                [
                  currentNetworkId,
                  currentTable === nodeTable ? 'node' : 'edge',
                  newColumnName,
                  selectedColumn.id,
                  ...mappingParams,
                ],
                [
                  currentNetworkId,
                  currentTable === nodeTable ? 'node' : 'edge',
                  selectedColumn.id,
                  newColumnName,
                  ...mappingParams,
                ],
              )
              setColumnName(
                currentNetworkId,
                currentTable === nodeTable ? 'node' : 'edge',
                selectedColumn.id,
                newColumnName,
              )

              const defaultConfig = {
                columnConfiguration:
                  (currentTable === nodeTable
                    ? nodeTable
                    : edgeTable
                  )?.columns?.map((col: any) => ({
                    attributeName: col.name,
                    visible: true,
                    columnWidth: undefined,
                  })) ?? [],
                sortColumn: undefined,
                sortDirection: undefined,
              }
              const currentConfig =
                currentTable === nodeTable
                  ? (tableDisplayConfiguration?.nodeTable ?? defaultConfig)
                  : (tableDisplayConfiguration?.edgeTable ?? defaultConfig)
              const newColumnConfig = renameColumnEntry(
                currentConfig.columnConfiguration,
                selectedColumn.id,
                newColumnName,
              )
              const newTableDisplayConfiguration =
                createUpdatedTableDisplayConfiguration({
                  columnConfiguration: newColumnConfig,
                })
              setTableDisplayConfiguration(
                currentNetworkId,
                newTableDisplayConfiguration,
              )

              // On the mappings as they are after the write, which a store
              // listener may change
              finishColumnMappingCascade(
                currentNetworkId,
                currentTable === nodeTable ? 'node' : 'edge',
                selectedColumn.id,
                pendingMappings,
                newColumnName,
              )
              setColumnFormError(undefined)
              setShowEditColumnForm(false)
            }
          }}
        />
        <DeleteTableColumnForm
          error={deleteColumnFormError}
          dependentVisualProperties={visualPropertiesDependentOnSelectedColumn}
          open={showDeleteColumnForm}
          column={selectedColumn}
          onClose={() => {
            setShowDeleteColumnForm(false)
            setDeleteColumnFormError(undefined)
          }}
          onSubmit={(mappingUpdateType?: 'delete') => {
            // No table, nothing to delete or to restore on undo
            if (currentTable === undefined) {
              setShowDeleteColumnForm(false)
              return
            }
            const tableType = currentTable === nodeTable ? 'node' : 'edge'
            const defaultConfig = {
              columnConfiguration:
                (currentTable === nodeTable
                  ? nodeTable
                  : edgeTable
                )?.columns?.map((col: any) => ({
                  attributeName: col.name,
                  visible: true,
                  columnWidth: undefined,
                })) ?? [],
              sortColumn: undefined,
              sortDirection: undefined,
            }
            const currentConfig =
              currentTable === nodeTable
                ? (tableDisplayConfiguration?.nodeTable ?? defaultConfig)
                : (tableDisplayConfiguration?.edgeTable ?? defaultConfig)

            // The dialog's choice for the mappings; the entry gets the
            // record of what it deletes once the cascade has run: undo puts
            // them back, redo deletes them again (#1053)
            const pendingMappings = pendingColumnMappings(mappingUpdateType)
            // The column's entry and index go into the undo params, so undo
            // puts the column back where it is listed now (#1051)
            const params = deleteColumnUndoParams(
              currentNetworkId,
              tableType,
              currentTable,
              selectedColumn.id,
              findColumnEntry(
                currentConfig.columnConfiguration,
                selectedColumn.id,
              ),
              pendingMappings,
            )
            postEdit(
              UndoCommandType.DELETE_COLUMN,
              `Delete ${tableType} column ${selectedColumn.title}`,
              params,
              params,
            )
            deleteColumn(currentNetworkId, tableType, selectedColumn.id)

            const newColumnConfig = currentConfig.columnConfiguration.filter(
              (col: any) => col.attributeName !== selectedColumn.id,
            )
            const newTableDisplayConfiguration =
              createUpdatedTableDisplayConfiguration({
                columnConfiguration: newColumnConfig,
              })
            setTableDisplayConfiguration(
              currentNetworkId,
              newTableDisplayConfiguration,
            )

            // On the mappings as they are after the write, which a store
            // listener may change
            finishColumnMappingCascade(
              currentNetworkId,
              tableType,
              selectedColumn.id,
              pendingMappings,
            )
            setShowDeleteColumnForm(false)
            setDeleteColumnFormError(undefined)
            setSelection({
              columns: CompactSelection.empty(),
              rows: CompactSelection.empty(),
            })
          }}
        />
      </>
    ) : null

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
        gap: 2,
        ml: 1,
        backgroundColor: 'transparent',
      }}
    >
      <ToolbarIconButton
        testId="insert-column-button"
        title="Insert new column"
        disabled={tables[currentNetworkId] === undefined}
        onClick={() => setShowCreateColumnForm(true)}
      >
        <span className="icon">{INSERT_COLUMN_GLYPH}</span>
      </ToolbarIconButton>
      <ToolbarIconButton
        testId="import-table-button"
        title="Import table from file..."
        disabled={tables[currentNetworkId] === undefined}
        onClick={() => showTableJoinForm(true)}
      >
        <span className="icon">{IMPORT_TABLE_GLYPH}</span>
      </ToolbarIconButton>
      <ToolbarIconButton
        testId="export-table-button"
        title="Export table to file..."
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
      {selectedColumnToolbar}
      {selectedCellToolbar}
      {selectedRowToolbar}
    </Box>
  )
}
