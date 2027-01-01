import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { Table, ValueTypeName } from '../../../models/TableModel'
import { valueTypeNameLabel } from '../../../models/TableModel/impl/valueTypeNameDisplay'
import { useCreateNetworkFromTableStore } from '../store/createNetworkFromTableStore'
import { useJoinTableToNetworkStore } from '../store/joinTableToNetworkStore'
import { TableColumnAssignmentForm } from './CreateNetworkFromTable/TableColumnAssignmentForm'
import { TableColumnAppendForm } from './JoinTableToNetwork/TableColumnAppendForm'

vi.mock('../../../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../data/db')>()),
  putTablesToDb: vi.fn().mockResolvedValue(undefined),
}))

const NETWORK_ID = 'net1'
// Both forms render every MUI control, which takes longer than the 1 s default
const TEST_TIMEOUT_MS = 15000

const chooseCommaDecimals = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Advanced Settings' }))
  fireEvent.click(screen.getByLabelText('Comma (e.g. 1,23)'))
}

const pickInColumnEditor = (column: string, option: string) => {
  fireEvent.click(
    screen.getByRole('button', {
      name: `Edit column ${column}`,
      hidden: true,
    }),
  )
  const editor = screen.getAllByRole('presentation').at(-1)
  fireEvent.click(
    within(within(editor as HTMLElement).getByLabelText(option)).getByRole(
      'button',
      { hidden: true },
    ),
  )
}

/** The decimal delimiter is a setting for numbers, so text keeps its commas (#1161) */
describe('comma decimal delimiter', () => {
  it(
    'keeps text cells in Network from File',
    () => {
      act(() => {
        useCreateNetworkFromTableStore
          .getState()
          .setRawText(
            'source,target,label,score\nA,B,"Smith, John","1,5"\nB,C,"kinase, human","2,5"\n',
          )
      })
      render(
        <MemoryRouter>
          <TableColumnAssignmentForm onClick={vi.fn()} />
        </MemoryRouter>,
      )

      chooseCommaDecimals()

      expect(screen.getByText('Smith, John')).toBeTruthy()
      expect(screen.getByText('kinase, human')).toBeTruthy()
      expect(screen.getByText('1.5')).toBeTruthy()
      expect(screen.getByText('2.5')).toBeTruthy()
    },
    TEST_TIMEOUT_MS,
  )

  it(
    'accepts the numbers of a file without a header row',
    () => {
      act(() => {
        useCreateNetworkFromTableStore
          .getState()
          .setRawText('A,B,"1,5"\nB,C,"2,5"\n')
      })
      render(
        <MemoryRouter>
          <TableColumnAssignmentForm onClick={vi.fn()} />
        </MemoryRouter>,
      )

      fireEvent.click(screen.getByRole('button', { name: 'Advanced Settings' }))
      fireEvent.click(screen.getByLabelText('Use first row as column names'))
      pickInColumnEditor('Column 1', 'Source node')
      pickInColumnEditor('Column 3', valueTypeNameLabel(ValueTypeName.Double))
      fireEvent.click(screen.getByLabelText('Comma (e.g. 1,23)'))

      expect(screen.getByText('1.5')).toBeTruthy()
      expect(screen.getByText('Confirm').closest('button')?.disabled).toBe(
        false,
      )
    },
    TEST_TIMEOUT_MS,
  )

  describe('Table from File', () => {
    beforeEach(() => {
      const nodeTable: Table = {
        id: `${NETWORK_ID}-nodes`,
        columns: [{ name: 'name', type: ValueTypeName.String }],
        rows: new Map([['0', { name: 'Smith, John' }]]),
      }
      const edgeTable: Table = {
        id: `${NETWORK_ID}-edges`,
        columns: [],
        rows: new Map(),
      }
      act(() => {
        useWorkspaceStore.setState((state) => {
          state.workspace.currentNetworkId = NETWORK_ID
        })
        useTableStore.getState().add(NETWORK_ID, nodeTable, edgeTable)
        useJoinTableToNetworkStore
          .getState()
          .setRawText(
            'person,note,score,scores\n"Smith, John","kinase, human","1,5","1,5|2,5"\n',
          )
      })
    })

    it(
      'imports numbers with a dot, keeps text and matches a key with a comma',
      () => {
        render(<TableColumnAppendForm onClick={vi.fn()} />)

        chooseCommaDecimals()
        expect(screen.getByText('kinase, human')).toBeTruthy()

        pickInColumnEditor('person', 'Key')
        pickInColumnEditor('score', valueTypeNameLabel(ValueTypeName.Double))
        pickInColumnEditor(
          'scores',
          valueTypeNameLabel(ValueTypeName.ListDouble),
        )
        expect(
          screen.getByText('1 / 1 rows will be joined to the table'),
        ).toBeTruthy()
        fireEvent.click(
          screen.getByTestId('table-column-append-confirm-button'),
        )

        const joined = useTableStore.getState().tables[NETWORK_ID].nodeTable
        expect(joined.rows.get('0')).toEqual({
          name: 'Smith, John',
          note: 'kinase, human',
          score: 1.5,
          scores: [1.5, 2.5],
        })
      },
      TEST_TIMEOUT_MS,
    )
  })
})
