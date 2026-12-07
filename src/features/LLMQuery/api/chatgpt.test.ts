// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { ctorSpy, createSpy, listSpy } = vi.hoisted(() => ({
  ctorSpy: vi.fn(),
  createSpy: vi.fn(),
  listSpy: vi.fn(),
}))

vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create: createSpy } }
    models = { list: listSpy }
    constructor(opts: unknown) {
      ctorSpy(opts)
    }
  },
}))

import {
  analyzeSubsystemGeneSet,
  listLLMModels,
  streamChatCompletion,
} from './chatgpt'

describe('analyzeSubsystemGeneSet', () => {
  beforeEach(() => {
    ctorSpy.mockReset()
    createSpy.mockReset()
    createSpy.mockResolvedValue({
      choices: [{ message: { content: 'answer' } }],
    })
  })

  it('talks to OpenAI by default without overriding the base URL', async () => {
    const result = await analyzeSubsystemGeneSet('hi', {
      apiKey: 'sk-abc',
      model: 'gpt-6-luna',
      baseUrl: '',
    })

    expect(result).toBe('answer')
    expect(ctorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: 'sk-abc',
        dangerouslyAllowBrowser: true,
      }),
    )
    expect(ctorSpy.mock.calls[0][0]).not.toHaveProperty('baseURL')
    expect(createSpy).toHaveBeenCalledWith({
      messages: [{ role: 'user', content: 'hi' }],
      model: 'gpt-6-luna',
    })
  })

  it('routes to a local Ollama endpoint with a placeholder key when none is set', async () => {
    await analyzeSubsystemGeneSet('hi', {
      apiKey: '',
      model: 'llama3.1',
      baseUrl: 'http://localhost:11434/v1',
    })

    const opts = ctorSpy.mock.calls[0][0]
    expect(opts.baseURL).toBe('http://localhost:11434/v1')
    expect(typeof opts.apiKey).toBe('string')
    expect(opts.apiKey).not.toBe('')
  })
})

describe('endpoint safety', () => {
  beforeEach(() => {
    ctorSpy.mockReset()
    createSpy.mockReset()
  })

  it('refuses to send a key over plain HTTP to a non-loopback host', async () => {
    await expect(
      analyzeSubsystemGeneSet('hi', {
        apiKey: 'secret',
        model: 'm',
        baseUrl: 'http://llm.example.org/v1',
      }),
    ).rejects.toThrow(/https/i)

    expect(ctorSpy).not.toHaveBeenCalled()
    expect(createSpy).not.toHaveBeenCalled()
  })

  it('still sends the key to an HTTPS endpoint', async () => {
    createSpy.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] })

    await analyzeSubsystemGeneSet('hi', {
      apiKey: 'secret',
      model: 'm',
      baseUrl: 'https://llm.example.org/v1',
    })

    expect(ctorSpy.mock.calls[0][0].apiKey).toBe('secret')
  })
})

describe('listLLMModels', () => {
  beforeEach(() => {
    ctorSpy.mockReset()
    listSpy.mockReset()
  })

  it('returns the ids reported by the endpoint, sorted', async () => {
    listSpy.mockReturnValue(
      (async function* () {
        yield { id: 'qwen2.5' }
        yield { id: 'llama3.1' }
      })(),
    )

    const ids = await listLLMModels({
      apiKey: '',
      baseUrl: 'http://localhost:11434/v1',
    })

    expect(ids).toEqual(['llama3.1', 'qwen2.5'])
    expect(ctorSpy.mock.calls[0][0].baseURL).toBe('http://localhost:11434/v1')
  })
})

describe('streamChatCompletion', () => {
  const chunks = (...texts: string[]) => ({
    async *[Symbol.asyncIterator]() {
      for (const t of texts) {
        yield { choices: [{ delta: { content: t } }] }
      }
      yield { choices: [] }
    },
  })

  beforeEach(() => {
    ctorSpy.mockReset()
    createSpy.mockReset()
  })

  it('reports the text so far after each chunk and resolves with all of it', async () => {
    createSpy.mockResolvedValue(chunks('root = ', 'Stack([])'))
    const seen: string[] = []

    const text = await streamChatCompletion(
      [{ role: 'user', content: 'hi' }],
      { apiKey: 'sk-test', baseUrl: '', model: 'm', maxTokens: 50 },
      (t) => seen.push(t),
    )

    expect(text).toBe('root = Stack([])')
    expect(seen).toEqual(['root = ', 'root = Stack([])'])
    expect(createSpy).toHaveBeenCalledWith(
      {
        messages: [{ role: 'user', content: 'hi' }],
        model: 'm',
        stream: true,
        // OpenAI's reasoning models refuse max_tokens (deprecated there)
        max_completion_tokens: 50,
      },
      undefined,
    )
  })

  it('caps a reply with max_tokens on an OpenAI-compatible endpoint', async () => {
    createSpy.mockResolvedValue(chunks('x'))

    await streamChatCompletion(
      [{ role: 'user', content: 'hi' }],
      {
        apiKey: '',
        baseUrl: 'http://localhost:11434/v1',
        model: 'llama3',
        maxTokens: 50,
      },
      () => undefined,
    )

    const body = createSpy.mock.calls[0][0] as Record<string, unknown>
    expect(body.max_tokens).toBe(50)
    expect(body).not.toHaveProperty('max_completion_tokens')
  })

  it('passes the abort signal to the request', async () => {
    createSpy.mockResolvedValue(chunks())
    const controller = new AbortController()

    await streamChatCompletion(
      [],
      { apiKey: 'sk-test', baseUrl: '', model: 'm', signal: controller.signal },
      () => undefined,
    )

    expect(createSpy.mock.calls[0][1]).toEqual({ signal: controller.signal })
  })

  it('refuses to send a key over plain HTTP to a remote host', async () => {
    await expect(
      streamChatCompletion(
        [],
        { apiKey: 'sk-test', baseUrl: 'http://example.com/v1', model: 'm' },
        () => undefined,
      ),
    ).rejects.toThrow()
    expect(ctorSpy).not.toHaveBeenCalled()
  })
})
