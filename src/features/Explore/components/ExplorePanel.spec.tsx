import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import type { Table } from '../../../models/TableModel/Table'

const llm = vi.hoisted(() => ({ streamChatCompletion: vi.fn() }))
vi.mock('../../LLMQuery/api/chatgpt', () => llm)
vi.mock('../../LLMQuery/store/useHydrateLLMQueryOptions', () => ({
  useHydrateLLMQueryOptions: () => undefined,
}))
vi.mock('../../LLMQuery/components/LLMQueryOptionsDialog', () => ({
  LLMQueryOptionsDialog: () => <div data-testid="llm-options-dialog" />,
}))

import { useLLMQueryStore } from '../../LLMQuery/store'
import { initialDraft, useExploreStore } from '../store/exploreStore'
import { ExplorePanel } from './ExplorePanel'

const nodeTable: Table = {
  id: 'n',
  columns: [
    { name: 'name', type: 'string' },
    { name: 'degree', type: 'integer' },
  ],
  rows: new Map([
    ['1', { name: 'A', degree: 1 }],
    ['2', { name: 'B', degree: 4 }],
  ]),
}
const edgeTable: Table = { id: 'e', columns: [], rows: new Map() }

const configureLLM = (configured: boolean): void => {
  useLLMQueryStore.setState({
    optionsHydrated: true,
    LLMProvider: 'openai',
    LLMBaseUrl: '',
    LLMModel: 'test-model',
    LLMApiKey: configured ? 'sk-test' : '',
  })
}

const chooseColumn = (slot: string, column: string): void => {
  const input = screen.getByTestId(`explore-slot-${slot}`)
  fireEvent.change(input, { target: { value: column } })
}

describe('ExplorePanel', () => {
  beforeEach(() => {
    llm.streamChatCompletion.mockReset()
    useExploreStore.setState({ items: {}, draft: initialDraft })
    useWorkspaceStore.setState((s) => ({
      workspace: { ...s.workspace, currentNetworkId: 'net1' },
    }))
    useTableStore.setState({ tables: { net1: { nodeTable, edgeTable } } })
    configureLLM(false)
  })

  it('asks for a network when none is loaded', () => {
    useTableStore.setState({ tables: {} })
    render(<ExplorePanel />)
    expect(screen.getByText(/Load a network/)).toBeTruthy()
  })

  it('builds a preset chart without an LLM', () => {
    render(<ExplorePanel />)
    const create = screen.getByTestId('explore-create-chart')
    expect((create as HTMLButtonElement).disabled).toBe(true)

    chooseColumn('column', 'degree')
    fireEvent.click(screen.getByTestId('explore-create-chart'))

    const card = screen.getByTestId('explore-result-card')
    expect(within(card).getByTestId('explore-histogram')).toBeTruthy()
    expect(llm.streamChatCompletion).not.toHaveBeenCalled()
  })

  it('lists only numeric columns for a numeric slot', () => {
    render(<ExplorePanel />)
    fireEvent.mouseDown(
      within(screen.getByTestId('explore-builder')).getByRole('combobox'),
    )
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['degreeinteger'])
  })

  it('keeps the LLM buttons off until an LLM is set up', () => {
    render(<ExplorePanel />)
    fireEvent.change(screen.getByTestId('explore-ask-input'), {
      target: { value: 'a histogram of degree' },
    })
    expect(
      (screen.getByTestId('explore-ask-generate') as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    expect(screen.getByTestId('explore-llm-settings').textContent).toContain(
      'not set up',
    )
    fireEvent.click(screen.getByTestId('explore-llm-settings'))
    expect(screen.getByTestId('llm-options-dialog')).toBeTruthy()
  })

  it('sends a request to the LLM when one is set up', () => {
    configureLLM(true)
    llm.streamChatCompletion.mockReturnValue(new Promise(() => undefined))
    render(<ExplorePanel />)
    fireEvent.change(screen.getByTestId('explore-ask-input'), {
      target: { value: 'a histogram of degree' },
    })
    fireEvent.click(screen.getByTestId('explore-ask-generate'))

    expect(llm.streamChatCompletion).toHaveBeenCalledTimes(1)
    expect(llm.streamChatCompletion.mock.calls[0][1]).toMatchObject({
      apiKey: 'sk-test',
      model: 'test-model',
    })
    expect(screen.getByTestId('explore-result-streaming')).toBeTruthy()
  })

  it('uses the preset as the starting point when extra requirements are given', () => {
    configureLLM(true)
    llm.streamChatCompletion.mockReturnValue(new Promise(() => undefined))
    render(<ExplorePanel />)
    chooseColumn('column', 'degree')
    fireEvent.change(screen.getByTestId('explore-extra'), {
      target: { value: 'log scale' },
    })
    fireEvent.click(screen.getByTestId('explore-create-chart'))

    const messages = llm.streamChatCompletion.mock.calls[0][0] as {
      content: string
    }[]
    expect(messages[1].content).toContain('STARTING POINT')
    expect(messages[1].content).toContain('Histogram("node", "degree"')
    expect(messages[1].content).toContain('log scale')
  })
})
