import {
  Button,
  Checkbox,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
} from '@mui/material'
import { ReactElement, useState } from 'react'

import { CyDialog } from '@/components/CyDialog'
import { useMessageStore } from '@/data/hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { logUi } from '@/debug'
import { IdType } from '@/models/IdType'
import { MessageSeverity } from '@/models/MessageModel'

import {
  TableFileFormat,
  TableFileFormats,
  tableToDelimitedText,
} from './tableToDelimitedText'

interface ExportTableProps {
  handleClose: () => void
}

type TableType = 'node' | 'edge'

const MIME_TYPE: Record<TableFileFormat, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
}

const EMPTY_IDS: IdType[] = []

/**
 * Dialog that saves the current network's node or edge table as a CSV or TSV
 * file (#1086): every column of the table, and all rows or only the rows of
 * the nodes or edges selected in the network view.
 *
 * Only the current network's tables are loaded in the stores, so it always
 * exports `currentNetworkId`. The Data menu mounts it only while it is open,
 * so every open starts from the default options.
 */
export const ExportTable = ({
  handleClose,
}: ExportTableProps): ReactElement => {
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  const networkName = useNetworkSummaryStore(
    (state) => state.summaries[currentNetworkId]?.name,
  )
  const tables = useTableStore((state) => state.tables[currentNetworkId])
  const selectedNodes = useViewModelStore(
    (state) => state.getViewModel(currentNetworkId)?.selectedNodes ?? EMPTY_IDS,
  )
  const selectedEdges = useViewModelStore(
    (state) => state.getViewModel(currentNetworkId)?.selectedEdges ?? EMPTY_IDS,
  )
  const addMessage = useMessageStore((state) => state.addMessage)

  const [tableType, setTableType] = useState<TableType>('node')
  const [format, setFormat] = useState<TableFileFormat>(TableFileFormats.CSV)
  const [selectedOnly, setSelectedOnly] = useState(false)
  // On by default: names can repeat and an edge table may have no columns,
  // so the element id is what joins a row back to its node or edge
  const [includeId, setIncludeId] = useState(true)

  const table = tableType === 'node' ? tables?.nodeTable : tables?.edgeTable
  const selectedIds = tableType === 'node' ? selectedNodes : selectedEdges
  const elements = tableType === 'node' ? 'nodes' : 'edges'
  // A table without columns and without the id column would give an empty
  // file (an edge list import leaves the edge table like this).
  const hasColumns = table !== undefined && table.columns.length > 0
  const canExport = table !== undefined && (hasColumns || includeId)
  // The checkbox keeps its state across a table switch; it only applies
  // while the chosen table has selected rows.
  const exportSelected = selectedOnly && selectedIds.length > 0

  const handleExport = (): void => {
    if (!canExport) return
    let url: string | undefined
    try {
      const text = tableToDelimitedText(table, format, {
        rowIds: exportSelected ? selectedIds : undefined,
        includeId,
      })
      url = URL.createObjectURL(new Blob([text], { type: MIME_TYPE[format] }))
      const link = document.createElement('a')
      link.download = `${networkName || 'network'} ${tableType} table.${format}`
      link.href = url
      link.click()
      addMessage({
        message: `Exported the ${tableType} table to ${link.download}.`,
        duration: 3000,
        severity: MessageSeverity.SUCCESS,
      })
    } catch (error) {
      logUi.error(
        `[${ExportTable.name}]: Failed to export the ${tableType} table`,
        error,
      )
      addMessage({
        message: `Failed to export the ${tableType} table.`,
        duration: 5000,
        severity: MessageSeverity.ERROR,
      })
    } finally {
      // click() hands the download to the browser synchronously
      if (url !== undefined) URL.revokeObjectURL(url)
    }
    handleClose()
  }

  return (
    <CyDialog
      data-testid="export-table-to-file-dialog"
      fullWidth
      maxWidth="xs"
      open={true}
    >
      <DialogTitle>Export Table To File</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <FormControl>
            <FormLabel id="export-table-table-label">Table</FormLabel>
            <RadioGroup
              row
              aria-labelledby="export-table-table-label"
              value={tableType}
              onChange={(e) => setTableType(e.target.value as TableType)}
            >
              <FormControlLabel
                value="node"
                data-testid="export-table-to-file-nodes-radio"
                control={<Radio size="small" />}
                label="Nodes"
              />
              <FormControlLabel
                value="edge"
                data-testid="export-table-to-file-edges-radio"
                control={<Radio size="small" />}
                label="Edges"
              />
            </RadioGroup>
            {table !== undefined && !hasColumns && (
              <FormHelperText
                data-testid="export-table-to-file-no-columns-message"
                sx={{ mx: 0 }}
              >
                The {tableType} table has no columns. Only the element ID column
                can be exported.
              </FormHelperText>
            )}
          </FormControl>
          <FormControl>
            <FormLabel id="export-table-format-label">File type</FormLabel>
            <RadioGroup
              row
              aria-labelledby="export-table-format-label"
              value={format}
              onChange={(e) => setFormat(e.target.value as TableFileFormat)}
            >
              <FormControlLabel
                value={TableFileFormats.CSV}
                data-testid="export-table-to-file-csv-radio"
                control={<Radio size="small" />}
                label="CSV (comma-separated)"
              />
              <FormControlLabel
                value={TableFileFormats.TSV}
                data-testid="export-table-to-file-tsv-radio"
                control={<Radio size="small" />}
                label="TSV (tab-separated)"
              />
            </RadioGroup>
          </FormControl>
          {/* Wrapped: a Stack child loses the label's own left margin */}
          <div>
            <FormControlLabel
              control={
                <Checkbox
                  data-testid="export-table-to-file-include-id-checkbox"
                  size="small"
                  checked={includeId}
                  onChange={(e) => setIncludeId(e.target.checked)}
                />
              }
              label="Include element ID"
            />
          </div>
          <div>
            <FormControlLabel
              control={
                <Checkbox
                  data-testid="export-table-to-file-selected-only-checkbox"
                  size="small"
                  checked={exportSelected}
                  disabled={selectedIds.length === 0}
                  onChange={(e) => setSelectedOnly(e.target.checked)}
                />
              }
              label={`Selected ${elements} only (${selectedIds.length} selected)`}
            />
          </div>
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button
          data-testid="export-table-to-file-cancel-button"
          variant="outlined"
          color="primary"
          onClick={handleClose}
        >
          Cancel
        </Button>
        <Button
          data-testid="export-table-to-file-confirm-button"
          variant="contained"
          disabled={!canExport}
          onClick={handleExport}
        >
          Export {format.toUpperCase()}
        </Button>
      </DialogActions>
    </CyDialog>
  )
}
