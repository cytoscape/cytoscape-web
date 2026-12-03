import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import type { Table } from '@/models/TableModel'

import { useJoinTableToNetworkStore } from '../../store/joinTableToNetworkStore'
import { TableColumnAppendForm } from './TableColumnAppendForm'

const NET = 'net1'

const nodeTable: Table = {
  id: NET,
  columns: [{ name: 'name', type: 'string' }],
  rows: new Map([['n1', { name: 'alpha' }]]),
}

const edgeTable: Table = { id: NET, columns: [], rows: new Map() }

describe('TableColumnAppendForm', () => {
  beforeEach(() => {
    useWorkspaceStore.setState((state) => ({
      workspace: { ...state.workspace, currentNetworkId: NET },
    }))
    useTableStore.setState({ tables: { [NET]: { nodeTable, edgeTable } } })
    useUiStateStore.setState((state) => ({
      ui: {
        ...state.ui,
        visualStyleOptions: {
          [NET]: {
            visualEditorProperties: {
              nodeSizeLocked: false,
              arrowColorMatchesEdge: false,
              tableDisplayConfiguration: {
                nodeTable: {
                  columnConfiguration: [
                    { attributeName: 'name', visible: true },
                  ],
                },
                edgeTable: { columnConfiguration: [] },
              },
            },
          },
        },
      },
    }))
    useJoinTableToNetworkStore.setState({ rawText: 'name,score\nalpha,2\n' })
  })

  it('shows the joined columns in the Table Browser', () => {
    render(<TableColumnAppendForm onClick={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit column name' }))
    fireEvent.click(within(screen.getByLabelText('Key')).getByRole('button'))
    fireEvent.click(screen.getByTestId('table-column-append-confirm-button'))

    expect(
      useTableStore.getState().tables[NET].nodeTable.columns.map((c) => c.name),
    ).toEqual(['name', 'score'])
    expect(
      useUiStateStore.getState().ui.visualStyleOptions[NET]
        .visualEditorProperties.tableDisplayConfiguration.nodeTable
        .columnConfiguration,
    ).toEqual([
      { attributeName: 'name', visible: true },
      { attributeName: 'score', visible: true },
    ])
  })
})
