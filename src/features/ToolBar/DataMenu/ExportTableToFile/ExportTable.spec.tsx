import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMessageStore } from '@/data/hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { MessageSeverity } from '@/models/MessageModel'
import { Table, ValueTypeName } from '@/models/TableModel'

import { ExportTable } from './ExportTable'

vi.mock('@/data/hooks/stores/MessageStore')
vi.mock('@/data/hooks/stores/NetworkSummaryStore')
vi.mock('@/data/hooks/stores/TableStore')
vi.mock('@/data/hooks/stores/ViewModelStore')
vi.mock('@/data/hooks/stores/WorkspaceStore')

type Mock = import('vitest').Mock

let nodeTable: Table
const filledNodeTable: Table = {
  id: 'net1-nodes',
  columns: [
    { name: 'name', type: ValueTypeName.String },
    { name: 'degree', type: ValueTypeName.Integer },
  ],
  rows: new Map([
    ['1', { name: 'a', degree: 1 }],
    ['2', { name: 'b', degree: 2 }],
    ['3', { name: 'c', degree: 3 }],
  ]),
}
const edgeTable: Table = {
  id: 'net1-edges',
  columns: [{ name: 'interaction', type: ValueTypeName.String }],
  rows: new Map([['e1', { interaction: 'binds' }]]),
}

let selectedNodes: string[] = []
let selectedEdges: string[] = []
const addMessage = vi.fn()
const handleClose = vi.fn()
// What the dialog handed to the browser's download
let downloads: Array<{ fileName: string; blob: Blob }> = []
// jsdom has no URL.createObjectURL; put back whatever was there
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

const readText = (blob: Blob): Promise<string> =>
  new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsText(blob)
  })

const confirm = (): void => {
  fireEvent.click(screen.getByTestId('export-table-to-file-confirm-button'))
}

describe('ExportTable', () => {
  beforeEach(() => {
    nodeTable = filledNodeTable
    selectedNodes = []
    selectedEdges = []
    downloads = []
    addMessage.mockReset()
    handleClose.mockReset()
    ;(useWorkspaceStore as unknown as Mock).mockImplementation((selector) =>
      selector({ workspace: { currentNetworkId: 'net1' } }),
    )
    ;(useNetworkSummaryStore as unknown as Mock).mockImplementation(
      (selector) =>
        selector({
          summaries: {
            net1: {
              name: 'My Network',
              properties: [
                {
                  predicateString: 'name',
                  value: 'My Network',
                  dataType: ValueTypeName.String,
                  subNetworkId: null,
                },
                {
                  predicateString: 'version',
                  value: 2,
                  dataType: ValueTypeName.Integer,
                  subNetworkId: null,
                },
              ],
            },
          },
        }),
    )
    ;(useTableStore as unknown as Mock).mockImplementation((selector) =>
      selector({ tables: { net1: { nodeTable, edgeTable } } }),
    )
    ;(useViewModelStore as unknown as Mock).mockImplementation((selector) =>
      selector({ getViewModel: () => ({ selectedNodes, selectedEdges }) }),
    )
    ;(useMessageStore as unknown as Mock).mockImplementation((selector) =>
      selector({ addMessage }),
    )

    let pending: Blob | undefined
    URL.createObjectURL = vi.fn((blob: Blob) => {
      pending = blob
      return 'blob:export-table'
    })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push({ fileName: this.download, blob: pending as Blob })
    })
  })

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    vi.restoreAllMocks()
  })

  it('exports every row of the node table as CSV by default', async () => {
    render(<ExportTable handleClose={handleClose} />)

    confirm()

    expect(downloads).toHaveLength(1)
    expect(downloads[0].fileName).toBe('My Network node table.csv')
    expect(downloads[0].blob.type).toBe('text/csv')
    expect(await readText(downloads[0].blob)).toBe(
      'id,name,degree\r\n1,a,1\r\n2,b,2\r\n3,c,3',
    )
    // The blob URL is released once the download is handed over
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:export-table')
    expect(addMessage).toHaveBeenCalledWith(
      expect.objectContaining({ severity: MessageSeverity.SUCCESS }),
    )
    expect(handleClose).toHaveBeenCalledTimes(1)
  })

  it('exports the edge table as TSV', async () => {
    render(<ExportTable handleClose={handleClose} />)

    fireEvent.click(screen.getByLabelText('Edges'))
    fireEvent.click(screen.getByLabelText('TSV (tab-separated)'))
    confirm()

    expect(downloads[0].fileName).toBe('My Network edge table.tsv')
    expect(downloads[0].blob.type).toBe('text/tab-separated-values')
    expect(await readText(downloads[0].blob)).toBe(
      'id\tinteraction\r\ne1\tbinds',
    )
  })

  it('leaves out the element ID column when unchecked', async () => {
    render(<ExportTable handleClose={handleClose} />)

    fireEvent.click(screen.getByLabelText('Include element ID'))
    confirm()

    expect(await readText(downloads[0].blob)).toBe(
      'name,degree\r\na,1\r\nb,2\r\nc,3',
    )
  })

  it('exports only the rows of the selected nodes when asked to', async () => {
    selectedNodes = ['3', '1']
    render(<ExportTable handleClose={handleClose} />)

    fireEvent.click(screen.getByLabelText('Selected nodes only (2 selected)'))
    confirm()

    expect(await readText(downloads[0].blob)).toBe(
      'id,name,degree\r\n1,a,1\r\n3,c,3',
    )
  })

  it('offers no selected-only export while nothing is selected', () => {
    render(<ExportTable handleClose={handleClose} />)

    const checkbox = screen.getByLabelText(
      'Selected nodes only (0 selected)',
    ) as HTMLInputElement
    expect(checkbox.disabled).toBe(true)
  })

  // Checked for the nodes, then switched to a table with no selection: the
  // whole edge table is exported, not an empty file.
  it('exports all rows of a table that has no selection', async () => {
    selectedNodes = ['1']
    render(<ExportTable handleClose={handleClose} />)

    fireEvent.click(screen.getByLabelText('Selected nodes only (1 selected)'))
    fireEvent.click(screen.getByLabelText('Edges'))
    confirm()

    expect(await readText(downloads[0].blob)).toBe('id,interaction\r\ne1,binds')
  })

  it('exports only the element IDs of a table that has no columns', async () => {
    nodeTable = { id: 'net1-nodes', columns: [], rows: new Map([['1', {}]]) }
    render(<ExportTable handleClose={handleClose} />)

    expect(
      screen.getByTestId('export-table-to-file-no-columns-message'),
    ).toBeTruthy()
    confirm()

    expect(await readText(downloads[0].blob)).toBe('id\r\n1')
  })

  it('does not export a table with no columns and no element ID', () => {
    nodeTable = { id: 'net1-nodes', columns: [], rows: new Map([['1', {}]]) }
    render(<ExportTable handleClose={handleClose} />)

    const button = screen.getByTestId(
      'export-table-to-file-confirm-button',
    ) as HTMLButtonElement
    fireEvent.click(screen.getByLabelText('Include element ID'))
    expect(button.disabled).toBe(true)

    fireEvent.click(screen.getByLabelText('Edges'))
    expect(button.disabled).toBe(false)
  })

  it('exports the network table: one row of network properties', async () => {
    render(<ExportTable handleClose={handleClose} />)

    fireEvent.click(screen.getByLabelText('Network'))
    expect(
      screen.queryByTestId('export-table-to-file-selected-only-checkbox'),
    ).toBeNull()
    confirm()

    expect(downloads[0].fileName).toBe('My Network network table.csv')
    expect(await readText(downloads[0].blob)).toBe(
      'id,name,version\r\nnet1,My Network,2',
    )
  })

  it('opens on the table it is given', async () => {
    render(<ExportTable handleClose={handleClose} initialTableType="edge" />)

    confirm()

    expect(downloads[0].fileName).toBe('My Network edge table.csv')
  })

  it('closes without a download on Cancel', () => {
    render(<ExportTable handleClose={handleClose} />)

    fireEvent.click(screen.getByTestId('export-table-to-file-cancel-button'))

    expect(downloads).toHaveLength(0)
    expect(handleClose).toHaveBeenCalledTimes(1)
  })
})
