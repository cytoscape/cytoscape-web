import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import type { Table } from '../../../models/TableModel/Table'

const llm = vi.hoisted(() => ({ streamChatCompletion: vi.fn() }))
vi.mock('../../LLMQuery/api/chatgpt', () => llm)

import { useExploreStore } from '../store/exploreStore'
import { generateFromPreset, generateWithLLM, removeItem } from './generate'

const SECRET = 'SECRET_CELL_VALUE'
const nodeTable: Table = {
  id: 'n',
  columns: [
    { name: 'name', type: 'string' },
    { name: 'degree', type: 'integer' },
  ],
  rows: new Map([['1', { name: SECRET, degree: 3 }]]),
}
const edgeTable: Table = { id: 'e', columns: [], rows: new Map() }
const options = { apiKey: 'k', baseUrl: '', model: 'm' }

const items = () => useExploreStore.getState().items.net1 ?? []

describe('generate', () => {
  beforeEach(() => {
    llm.streamChatCompletion.mockReset()
    useExploreStore.setState({ items: {} })
    useTableStore.setState({ tables: { net1: { nodeTable, edgeTable } } })
  })

  it('renders a preset without calling the LLM', () => {
    generateFromPreset('net1', 'histogram', 'node', { column: 'degree' })
    expect(llm.streamChatCompletion).not.toHaveBeenCalled()
    expect(items()[0]).toMatchObject({
      origin: 'preset',
      status: 'done',
      title: 'Histogram',
    })
    expect(items()[0].source).toContain('Histogram("node", "degree"')
  })

  it('streams the program into the card and completes it', async () => {
    llm.streamChatCompletion.mockImplementation(
      async (_m: unknown, _o: unknown, onText: (t: string) => void) => {
        onText('```\nroot = Stack([t])')
        onText('```\nroot = Stack([t])\nt = Text("hi")\n```')
        return '```\nroot = Stack([t])\nt = Text("hi")\n```'
      },
    )
    generateWithLLM('net1', 'say hi', options)
    expect(items()[0].status).toBe('streaming')
    await vi.waitFor(() => expect(items()[0].status).toBe('done'))
    expect(items()[0].source).toBe('root = Stack([t])\nt = Text("hi")')
    expect(items()[0].request).toBe('say hi')
  })

  it('sends the table summary, never cell values, with a token cap', () => {
    llm.streamChatCompletion.mockResolvedValue('')
    generateWithLLM('net1', 'chart degree', options)
    const [messages, opts] = llm.streamChatCompletion.mock.calls[0] as [
      { role: string; content: string }[],
      { maxTokens: number; signal: AbortSignal },
    ]
    expect(messages.map((x) => x.role)).toEqual(['system', 'user'])
    expect(JSON.stringify(messages)).not.toContain(SECRET)
    expect(messages[1].content).toContain('"degree"')
    expect(opts.maxTokens).toBeGreaterThan(0)
    expect(opts.signal).toBeInstanceOf(AbortSignal)
  })

  it('reports an empty reply instead of showing a blank card', async () => {
    llm.streamChatCompletion.mockResolvedValue('')
    generateWithLLM('net1', 'x', options)
    await vi.waitFor(() => expect(items()[0].status).toBe('error'))
    expect(items()[0].error).toMatch(/no program/)
  })

  it('shows the error when the request fails', async () => {
    llm.streamChatCompletion.mockRejectedValue(new Error('401 bad key'))
    generateWithLLM('net1', 'x', options)
    await vi.waitFor(() => expect(items()[0].status).toBe('error'))
    expect(items()[0].error).toBe('401 bad key')
  })

  it('cancels the request when its card is removed', async () => {
    let signal: AbortSignal | undefined
    llm.streamChatCompletion.mockImplementation(
      (_m: unknown, o: { signal: AbortSignal }) => {
        signal = o.signal
        return new Promise((_, reject) => {
          o.signal.addEventListener('abort', () => reject(new Error('aborted')))
        })
      },
    )
    const id = generateWithLLM('net1', 'x', options)
    removeItem('net1', id)
    expect(signal?.aborted).toBe(true)
    expect(items()).toEqual([])
    // The rejection after abort does not bring the card back as an error
    await Promise.resolve()
    expect(items()).toEqual([])
  })
})
