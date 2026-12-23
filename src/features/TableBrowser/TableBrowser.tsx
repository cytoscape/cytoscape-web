import '../../assets/icons.css'

import {
  CellClickedEventArgs,
  CompactSelection,
  DataEditorRef,
  EditableGridCell,
  GridCell,
  GridMouseEventArgs,
  Item,
} from '@glideapps/glide-data-grid'
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown'
import { IconButton, Tooltip } from '@mui/material'
import Box from '@mui/material/Box'
import * as React from 'react'
import { useEffect, useRef } from 'react'
import { useTheme } from '@mui/material/styles'

import { useContainerWidth } from '../../data/hooks/useContainerWidth'
import { useMessageStore } from '../../data/hooks/stores/MessageStore'
import { useNetworkStore } from '../../data/hooks/stores/NetworkStore'
import { useTableStore } from '../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { useViewModelStore } from '../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../data/hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '../../data/hooks/useUndoStack'
import { useWindowSize } from '../../data/hooks/useWindowSize'
import { IdType } from '../../models/IdType'
import { MessageSeverity } from '../../models/MessageModel'
import { Table, ValueTypeName } from '../../models/TableModel'
import { copyToClipboard } from '../../utils/copyToClipboard'
import { handleGetCellContent } from './utils/cellContentHandler'
import { handleCellEdit } from './utils/cellEditHandler'
import {
  ColumnResize,
  handleColumnMove,
  handleColumnResizes,
} from './utils/columnHandlers'
import {
  ActionColumn,
  ColumnActionContext,
  columnValuesText,
  duplicateTableColumn,
  sortByColumn,
} from './utils/columnActions'
import { handlePaste } from './utils/pasteHandler'
import { useColumnTarget } from './hooks/useColumnTarget'
import { TableColumnDialog } from './components/TableColumnDialog'
import { TableColumnMenu } from './components/TableColumnMenu'
import { TableContextMenu } from './components/TableContextMenu'
import { TableGrid } from './components/TableGrid'
import { TableHeaderTooltip } from './components/TableHeaderTooltip'
import { Ui } from '../../models/UiModel'
import { Panel } from '../../models/UiModel/Panel'
import { PanelState } from '../../models/UiModel/PanelState'
import { ListValueEditorDialog } from './ListValueEditorDialog'

import NetworkInfoPanel from './NetworkInfoPanel'
import { TableToolbar } from './components/TableToolbar'
import { useTableSelection } from './hooks/useTableSelection'
import { useTableData } from './hooks/useTableData'
import { useTableDisplayConfiguration } from './hooks/useTableDisplayConfiguration'
import { useListEditor } from './hooks/useListEditor'
import { TabPanel } from './components/TabPanel'
import {
  TableBrowserTabs,
  TableBrowserTab,
} from './components/TableBrowserTabs'
import { useTableMinMaxIds } from './hooks/useTableMinMaxIds'
import { useTableScrollToTop } from './hooks/useTableScrollToTop'
import { useColumnScrollRequest } from './hooks/useColumnScrollRequest'
import { useGridLaidOut } from './hooks/useGridLaidOut'
import { useIsContextCellVirtual } from './hooks/useIsContextCellVirtual'
import { useDataEditorTheme } from './hooks/useDataEditorTheme'
import { useHeaderTooltip } from './hooks/useHeaderTooltip'

export interface TableColumn {
  id: string
  title: string
  type: ValueTypeName
  index: number
  width?: number
}

const EMPTY_ARRAY: IdType[] = []

// Used for calculating proper height for the Data Grid
const TABS_HEIGHT = 36
const TOOLBAR_HEIGHT = 36

// Adjust Data Grid size
const GRID_GAP = TABS_HEIGHT + TOOLBAR_HEIGHT + 15

export default function TableBrowser(props: {
  currentNetworkId: IdType
  setHeight: (height: number) => void
  height: number // current height of the panel that contains the table browser -- needed to sync to the dataeditor
}): React.ReactElement {
  const theme = useTheme()
  const { width: windowWidth } = useWindowSize()
  // The browser's pane is narrower than the window whenever the right side
  // panel is open, and Allotment drags never fire a window resize — so the
  // grids must be sized to the measured container, not the window. The
  // window width only covers the first render, before the ref is measured.
  const containerRef = useRef<HTMLDivElement>(null)
  const containerWidth = useContainerWidth(containerRef)
  const width = containerWidth > 0 ? containerWidth : windowWidth
  const { postEdit } = useUndoStack()
  const ui: Ui = useUiStateStore((state) => state.ui)
  const setPanelState: (panel: Panel, panelState: PanelState) => void =
    useUiStateStore((state) => state.setPanelState)

  const setUi = useUiStateStore((state) => state.setUi)
  const currentTabIndex = ui.tableUi.activeTabIndex

  const networkModified = useWorkspaceStore(
    (state) => state.workspace.networkModified,
  )
  const networkModifiedRef = useRef(networkModified)

  // Update the ref when networkModified changes
  useEffect(() => {
    networkModifiedRef.current = networkModified
  }, [networkModified])

  const setCurrentTabIndex = (index: number): void => {
    const nextTableUi = { ...ui.tableUi, activeTabIndex: index }

    const nextUi = { ...ui, tableUi: nextTableUi }
    setUi(nextUi)
  }

  const addMessage = useMessageStore((state) => state.addMessage)

  const setColumnWidth = useUiStateStore((state) => state.setColumnWidth)

  const [contextMenu, setContextMenu] = React.useState<{
    anchorPosition: { top: number; left: number }
    cell: Item
  } | null>(null)

  const handleContextMenuClose = React.useCallback(() => {
    setContextMenu(null)
  }, [])

  const { selection, setSelection, onGridSelectionChange } = useTableSelection({
    currentTabIndex,
  })

  const nodeDataEditorRef = React.useRef<DataEditorRef>(null)
  const edgeDataEditorRef = React.useRef<DataEditorRef>(null)

  const networkId = props.currentNetworkId
  const visualStyle = useVisualStyleStore(
    (state) => state.visualStyles[props.currentNetworkId],
  )

  const selectedNodes = useViewModelStore(
    (state) => state.getViewModel(networkId)?.selectedNodes ?? EMPTY_ARRAY,
  )
  const selectedEdges = useViewModelStore(
    (state) => state.getViewModel(networkId)?.selectedEdges ?? EMPTY_ARRAY,
  )

  // Resolved against the tables' columns, so a column added by any path
  // (import, App API, service app, undo) is listed without registering it
  const tableDisplayConfiguration = useTableDisplayConfiguration(networkId)

  const setTableDisplayConfiguration = useUiStateStore(
    (state) => state.setTableDisplayConfiguration,
  )

  const exclusiveSelect = useViewModelStore((state) => state.exclusiveSelect)
  const setCellValue = useTableStore((state) => state.setValue)
  const setValues = useTableStore((state) => state.setValues)
  const tables: Record<IdType, { nodeTable: Table; edgeTable: Table }> =
    useTableStore((state) => state.tables)
  const duplicateColumn = useTableStore((state) => state.duplicateColumn)
  const setColumnName = useTableStore((state) => state.setColumnName)
  const addColumn = useTableStore((state) => state.createColumn)
  const deleteColumn = useTableStore((state) => state.deleteColumn)
  const applyValueToElemenets = useTableStore(
    (state) => state.applyValueToElements,
  )
  const moveColumn = useTableStore((state) => state.moveColumn)

  // Still needed for the two display-configuration-only paths that record no
  // undo entry: column move/resize (columnHandlers), the column menu's sort
  // and duplicate, and the toolbar's insert-column button. Everything else in
  // this component marks the network through `postEdit` (#680).
  const setNetworkModified: (id: IdType, isModified: boolean) => void =
    useWorkspaceStore((state) => state.setNetworkModified)

  const nodeTable = tables[networkId]?.nodeTable
  const edgeTable = tables[networkId]?.edgeTable
  const network = useNetworkStore((state) => state.networks.get(networkId))
  // Networks are mutated in place; this says their edges changed (#861)
  const topologyVersion = useNetworkStore((state) =>
    state.topologyVersions.get(networkId),
  )

  const { minNodeId, maxNodeId, minEdgeId, maxEdgeId } = useTableMinMaxIds(
    nodeTable,
    edgeTable,
  )

  // Memoized so downstream memos (columns/allColumns) keep stable identities
  const {
    currentTable,
    setSort,
    allColumns,
    rows,
    selectedElements,
    createUpdatedTableDisplayConfiguration,
  } = useTableData({
    currentTabIndex,
    nodeTable,
    edgeTable,
    network,
    topologyVersion,
    tableDisplayConfiguration,
    selectedNodes,
    selectedEdges,
  })

  useTableScrollToTop(nodeDataEditorRef, edgeDataEditorRef, selectedElements)

  // After the scroll to top: a column added by Insert new column, Table from
  // File or `table.scrollToColumn` is brought into view (#1042)
  // Only once the grid shown has laid itself out at the pane's width: a grid
  // mounts on every panel open and tab change, and scrolls nowhere before that
  const { gridSized, onGridLaidOut } = useGridLaidOut(
    currentTabIndex,
    containerWidth,
  )
  useColumnScrollRequest({
    networkId,
    currentTabIndex,
    allColumns,
    nodeDataEditorRef,
    edgeDataEditorRef,
    gridSized,
  })

  const handleChange = (
    event: React.SyntheticEvent,
    newValue: number,
  ): void => {
    setCurrentTabIndex(newValue)
  }

  const getContent = React.useCallback(
    (cell: Item): GridCell => {
      return handleGetCellContent({ cell, rows, allColumns, theme })
    },
    [rows, allColumns, theme],
  )

  const { listEditor, setListEditor, onCellActivated, handleListEditorSave } =
    useListEditor({
      allColumns,
      rows,
      currentTable,
      nodeTable,
      currentNetworkId: props.currentNetworkId,
      postEdit,
      setCellValue,
    })

  const onColMoved = React.useCallback(
    (startIndex: number, endIndex: number): void => {
      handleColumnMove({
        startIndex,
        endIndex,
        allColumns,
        networkId,
        currentTable,
        nodeTable,
        edgeTable,
        tableDisplayConfiguration,
        moveColumn,
        createUpdatedTableDisplayConfiguration,
        setTableDisplayConfiguration,
        setNetworkModified: (id, modified) => setNetworkModified(id, modified),
      })
    },
    [
      allColumns,
      createUpdatedTableDisplayConfiguration,
      currentTable,
      nodeTable,
      edgeTable,
      moveColumn,
      networkId,
      setTableDisplayConfiguration,
      setNetworkModified,
      tableDisplayConfiguration,
    ],
  )

  const {
    target: headerTooltipTarget,
    onItemHovered: onHeaderHovered,
    clearTooltip: clearHeaderTooltip,
  } = useHeaderTooltip()

  // A tab switch swaps the grid out from under the pointer, so any header
  // tooltip still showing would point at a column that is no longer there.
  useEffect(() => {
    clearHeaderTooltip()
  }, [currentTabIndex, clearHeaderTooltip])

  const onItemHovered = React.useCallback(
    (args: GridMouseEventArgs) => {
      onHeaderHovered(args)

      const rowIndex = args.location[1]
      const rowData = rows[rowIndex]
      const cxId = rowData?.id

      if (cxId != null) {
        // TODO this operation is too expensive for large networks
        // // const eleId = isNodeTable ? `${cxId}` : translateCXEdgeId(`${cxId}`)
        // setHovered(networkId, String(cxId))
      }
    },
    [onHeaderHovered, rows],
  )

  const onColumnsResize = React.useCallback(
    (resizes: ColumnResize[]): void => {
      handleColumnResizes({
        resizes,
        allColumns,
        networkId,
        currentTable,
        nodeTable,
        edgeTable,
        tableDisplayConfiguration,
        setColumnWidth,
        createUpdatedTableDisplayConfiguration,
        setTableDisplayConfiguration,
        setNetworkModified: (id, modified) => setNetworkModified(id, modified),
      })
    },
    [
      allColumns,
      createUpdatedTableDisplayConfiguration,
      currentTable,
      nodeTable,
      edgeTable,
      setColumnWidth,
      setTableDisplayConfiguration,
      setNetworkModified,
      networkId,
      tableDisplayConfiguration,
    ],
  )

  const onCellContextMenu = React.useCallback(
    (cell: Item, event: CellClickedEventArgs): void => {
      event.preventDefault()
      setContextMenu({
        anchorPosition: {
          top: event.bounds.y + event.bounds.height,
          left: event.bounds.x + event.localEventX,
        },
        cell,
      })
    },
    [],
  )

  const onCellEdited = React.useCallback(
    (cell: Item, newValue: EditableGridCell) => {
      handleCellEdit({
        cell,
        newValue,
        rows,
        allColumns,
        currentTable,
        nodeTable,
        currentNetworkId: props.currentNetworkId,
        postEdit,
        setCellValue,
      })
    },
    [
      props.currentNetworkId,
      currentTable,
      rows,
      allColumns,
      postEdit,
      nodeTable,
      setCellValue,
    ],
  )

  const onPaste = React.useCallback(
    (target: Item, values: readonly (readonly string[])[]) => {
      return handlePaste({
        target,
        values,
        rows,
        allColumns,
        currentNetworkId: props.currentNetworkId,
        currentTable,
        nodeTable,
        postEdit,
        setValues,
      })
    },
    [
      rows,
      allColumns,
      props.currentNetworkId,
      currentTable,
      nodeTable,
      postEdit,
      setValues,
    ],
  )

  const tableType = currentTable === nodeTable ? 'node' : 'edge'

  // The rename or delete dialog, and the columns it is about
  const onColumnDialogLost = React.useCallback(
    () =>
      addMessage({
        message: 'The table changed, so the column dialog was closed.',
        duration: 5000,
        severity: MessageSeverity.WARNING,
      }),
    [addMessage],
  )
  const {
    target: columnDialog,
    open: openDialog,
    close: closeColumnDialog,
  } = useColumnTarget<{ kind: 'rename' | 'delete'; columns: ActionColumn[] }>({
    networkId,
    tableType,
    columns: allColumns,
    onLost: onColumnDialogLost,
  })
  const openColumnDialog = (
    kind: 'rename' | 'delete',
    columns: ActionColumn[],
  ): void =>
    openDialog(
      columns.map((column) => column.id),
      { kind, columns },
    )

  const tableBrowserToolbar = (
    <TableToolbar
      currentNetworkId={props.currentNetworkId}
      currentTable={currentTable}
      nodeTable={nodeTable}
      tables={tables}
      selection={selection}
      setSelection={setSelection}
      rows={rows}
      allColumns={allColumns}
      tableDisplayConfiguration={tableDisplayConfiguration}
      setTableDisplayConfiguration={setTableDisplayConfiguration}
      setNetworkModified={setNetworkModified}
      postEdit={postEdit}
      addColumn={addColumn}
      onDeleteColumns={(columns) => openColumnDialog('delete', columns)}
      applyValueToElements={applyValueToElemenets}
      exclusiveSelect={exclusiveSelect}
      selectedElementIds={selectedElements ?? []}
    />
  )

  // The column menu, opened from a header's button. The column stays set while
  // the menu closes, so its items do not change as it fades out
  const { target: columnMenu, open: openColumnMenu } = useColumnTarget<{
    open: boolean
    anchorEl: HTMLElement
  }>({ networkId, tableType, columns: allColumns })
  const menuColumnId = columnMenu?.columnIds[0]
  // -1 without a menu
  const menuColumnAt = allColumns.findIndex(({ id }) => id === menuColumnId)
  const menuColumn: ActionColumn | undefined = allColumns[menuColumnAt]
  const menuIsOpen = columnMenu?.data.open === true

  const selectOnlyColumn = (columnIndex: number): void =>
    setSelection({
      columns: CompactSelection.fromSingleSelection(columnIndex),
      rows: CompactSelection.empty(),
    })

  const onColumnMenuOpen = (
    columnIndex: number,
    anchorEl: HTMLElement,
  ): void => {
    clearHeaderTooltip()
    selectOnlyColumn(columnIndex)
    openColumnMenu([allColumns[columnIndex].id], { open: true, anchorEl })
  }

  const columnActionContext: ColumnActionContext = {
    networkId,
    tableType,
    currentTable,
    tableDisplayConfiguration,
    createUpdatedTableDisplayConfiguration,
    setTableDisplayConfiguration,
  }

  const onSortColumn = (direction: 'asc' | 'desc'): void => {
    if (menuColumn === undefined) return
    sortByColumn({
      ...columnActionContext,
      column: menuColumn,
      direction,
      setSort,
      setNetworkModified,
    })
  }

  const onCopyColumnValues = (): void => {
    if (menuColumn === undefined) return
    void copyToClipboard(columnValuesText(menuColumn, rows)).then((copied) => {
      if (copied) return
      addMessage({
        message: 'Could not copy the column values to the clipboard.',
        duration: 5000,
        severity: MessageSeverity.ERROR,
      })
    })
  }

  const onDuplicateColumn = (): void => {
    if (menuColumn === undefined) return
    const copyName = duplicateTableColumn({
      ...columnActionContext,
      column: menuColumn,
      duplicateColumn,
      setNetworkModified,
    })
    // The grid lists the copy right after the original
    if (copyName !== undefined) selectOnlyColumn(menuColumnAt + 1)
  }

  const openMenuColumnDialog = (kind: 'rename' | 'delete'): void => {
    if (menuColumn !== undefined) openColumnDialog(kind, [menuColumn])
  }

  const isContextCellVirtual = useIsContextCellVirtual(contextMenu, allColumns)

  const dataEditorTheme = useDataEditorTheme()

  return (
    <Box
      data-testid="table-browser"
      ref={containerRef}
      sx={{
        width: '100%',
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        padding: 0,
        overflow: 'clip',
        backgroundColor: (theme) => theme.palette.background.paper,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          backgroundColor: (theme) => theme.palette.background.subtle,
          borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
        }}
      >
        <TableBrowserTabs
          currentTabIndex={currentTabIndex}
          handleChange={handleChange}
          selectedNodesCount={selectedNodes.length}
          selectedEdgesCount={selectedEdges.length}
          tabsHeight={TABS_HEIGHT}
        />
        <Tooltip title="Close panel">
          <IconButton
            data-testid="network-browser-panel-close-button"
            sx={{
              width: 32,
              height: 32,
              mr: 1,
              color: (theme) => theme.palette.text.secondary,
              '&:hover': {
                color: (theme) => theme.palette.text.primary,
                backgroundColor: 'transparent',
              },
            }}
            onClick={() => {
              setPanelState(Panel.BOTTOM, PanelState.CLOSED)
              props.setHeight(0)
            }}
          >
            <KeyboardArrowDownIcon />
          </IconButton>
        </Tooltip>
      </Box>
      <TabPanel value={currentTabIndex} index={TableBrowserTab.NODES}>
        {tableBrowserToolbar}
        <TableGrid
          testId="table-browser-node-editor"
          editorRef={nodeDataEditorRef}
          selection={selection}
          onGridSelectionChange={onGridSelectionChange}
          minId={minNodeId ?? 0}
          maxId={maxNodeId ?? 0}
          onCellContextMenu={onCellContextMenu}
          onCellActivated={onCellActivated}
          onPaste={onPaste}
          onColumnMoved={onColMoved}
          onItemHovered={onItemHovered}
          onGridMouseLeave={clearHeaderTooltip}
          onColumnMenuOpen={onColumnMenuOpen}
          menuColumn={menuIsOpen ? menuColumnAt : undefined}
          onColumnsResizeEnd={onColumnsResize}
          width={width}
          height={props.height - GRID_GAP}
          getCellContent={getContent}
          onCellEdited={onCellEdited}
          columns={allColumns}
          theme={dataEditorTheme}
          onLaidOut={(w) => onGridLaidOut(TableBrowserTab.NODES, w)}
        />
      </TabPanel>
      <TabPanel value={currentTabIndex} index={TableBrowserTab.EDGES}>
        {tableBrowserToolbar}
        <TableGrid
          testId="table-browser-edge-editor"
          editorRef={edgeDataEditorRef}
          selection={selection}
          onGridSelectionChange={onGridSelectionChange}
          minId={minEdgeId ?? 0}
          maxId={maxEdgeId ?? 0}
          onCellContextMenu={onCellContextMenu}
          onCellActivated={onCellActivated}
          onPaste={onPaste}
          onColumnMoved={onColMoved}
          onItemHovered={onItemHovered}
          onGridMouseLeave={clearHeaderTooltip}
          onColumnMenuOpen={onColumnMenuOpen}
          menuColumn={menuIsOpen ? menuColumnAt : undefined}
          onColumnsResizeEnd={onColumnsResize}
          width={width}
          height={props.height - GRID_GAP}
          getCellContent={getContent}
          onCellEdited={onCellEdited}
          columns={allColumns}
          theme={dataEditorTheme}
          onLaidOut={(w) => onGridLaidOut(TableBrowserTab.EDGES, w)}
        />
      </TabPanel>
      <TabPanel value={currentTabIndex} index={TableBrowserTab.NETWORK}>
        <NetworkInfoPanel height={props.height - TOOLBAR_HEIGHT - 1} />
      </TabPanel>
      <TableHeaderTooltip target={headerTooltipTarget} columns={allColumns} />
      <TableColumnMenu
        anchorEl={columnMenu?.data.anchorEl ?? null}
        open={menuIsOpen}
        isVirtual={menuColumn?.isVirtual === true}
        onClose={() => {
          if (columnMenu === null) return
          openColumnMenu(columnMenu.columnIds, {
            ...columnMenu.data,
            open: false,
          })
        }}
        onSort={onSortColumn}
        onCopyValues={onCopyColumnValues}
        onRename={() => openMenuColumnDialog('rename')}
        onDuplicate={onDuplicateColumn}
        onDelete={() => openMenuColumnDialog('delete')}
      />
      {columnDialog !== null ? (
        <TableColumnDialog
          {...columnActionContext}
          kind={columnDialog.data.kind}
          columns={columnDialog.data.columns}
          visualStyle={visualStyle}
          setColumnName={setColumnName}
          deleteColumn={deleteColumn}
          postEdit={postEdit}
          onClose={closeColumnDialog}
          onDeleted={() =>
            setSelection({
              columns: CompactSelection.empty(),
              rows: CompactSelection.empty(),
            })
          }
        />
      ) : null}
      <TableContextMenu
        contextMenu={contextMenu}
        handleContextMenuClose={handleContextMenuClose}
        isContextCellVirtual={isContextCellVirtual}
        isSelectionEmpty={
          selection.rows.length === 0 && selection.current === undefined
        }
        currentTableIsNodeTable={currentTable === nodeTable}
        activeEditorRef={
          currentTable === nodeTable ? nodeDataEditorRef : edgeDataEditorRef
        }
        rows={rows}
        allColumns={allColumns}
        currentTable={currentTable}
        nodeTable={nodeTable}
        currentNetworkId={props.currentNetworkId}
        postEdit={postEdit}
        applyValueToElements={applyValueToElemenets}
        exclusiveSelect={exclusiveSelect}
        selection={selection}
        setSelection={setSelection}
        selectedElementIds={selectedElements ?? []}
      />
      {listEditor !== null ? (
        <ListValueEditorDialog
          key={`${listEditor.cxId}:${listEditor.columnKey}`}
          open={true}
          columnName={listEditor.columnName}
          listType={listEditor.type}
          value={listEditor.value}
          onCancel={() => setListEditor(null)}
          onSave={handleListEditorSave}
        />
      ) : null}
    </Box>
  )
}
