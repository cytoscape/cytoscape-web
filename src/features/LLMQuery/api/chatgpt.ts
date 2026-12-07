import { logApi } from '../../../debug'
import testGPTResponse from '../model/gpt-4-0613-response.json'
import { LLMModel } from '../model/LLMModel'
import { getEndpointError, resolveApiKey } from '../model/LLMProvider'

export interface LLMEndpoint {
  apiKey: string
  // '' means the OpenAI default; anything else is an OpenAI-compatible
  // endpoint such as a local Ollama server (http://localhost:11434/v1).
  baseUrl: string
}

export interface LLMRequestOptions extends LLMEndpoint {
  model: LLMModel
}

const createClient = async (endpoint: LLMEndpoint) => {
  // Checked before the client exists so a key can never leave over plain
  // HTTP to a remote host.
  const endpointError = getEndpointError(endpoint.baseUrl, endpoint.apiKey)
  if (endpointError !== undefined) {
    throw new Error(endpointError)
  }
  const { default: OpenAI } = await import('openai')
  const baseUrl = endpoint.baseUrl.trim()
  return new OpenAI({
    apiKey: resolveApiKey(endpoint.apiKey),
    dangerouslyAllowBrowser: true,
    ...(baseUrl === '' ? {} : { baseURL: baseUrl }),
  })
}

export const analyzeSubsystemGeneSet = async (
  message: string,
  options: LLMRequestOptions,
  mock = false,
): Promise<string> => {
  if (mock) {
    return testGPTResponse.choices[0].message.content
  }

  try {
    const openai = await createClient(options)
    const response = await openai.chat.completions.create({
      messages: [{ role: 'user', content: message }],
      model: options.model,
    })

    return response.choices[0].message.content ?? ''
  } catch (e) {
    logApi.error(`[${analyzeSubsystemGeneSet.name}]: LLM error:`, e)
    throw e
  }
}

/** One message of a chat completion request. */
export interface LLMChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface StreamChatOptions extends LLMRequestOptions {
  /**
   * Upper bound on the reply, so a runaway generation stops on its own. For
   * OpenAI's reasoning models it also covers the hidden reasoning tokens.
   */
  maxTokens?: number
  /** Aborts the request; the promise then rejects with the abort error. */
  signal?: AbortSignal
}

/**
 * The request field that caps the reply. OpenAI deprecated `max_tokens`, and
 * its reasoning models (gpt-5 and later) reject it with a 400 asking for
 * `max_completion_tokens`; OpenAI-compatible servers such as Ollama read
 * `max_tokens`. An empty `baseUrl` is the OpenAI endpoint.
 */
const tokenCap = (
  baseUrl: string,
  maxTokens: number | undefined,
): { max_tokens?: number; max_completion_tokens?: number } => {
  if (maxTokens === undefined) return {}
  return baseUrl.trim() === ''
    ? { max_completion_tokens: maxTokens }
    : { max_tokens: maxTokens }
}

/**
 * Streams a chat completion from the configured endpoint, calling `onText`
 * with the whole reply so far after every chunk, and resolves with the full
 * reply. Uses the same client, endpoint checks and key handling as the gene
 * set query, so a key is never sent anywhere the options dialog would not.
 */
export const streamChatCompletion = async (
  messages: readonly LLMChatMessage[],
  options: StreamChatOptions,
  onText: (textSoFar: string) => void,
): Promise<string> => {
  try {
    const openai = await createClient(options)
    const stream = await openai.chat.completions.create(
      {
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        model: options.model,
        stream: true,
        ...tokenCap(options.baseUrl, options.maxTokens),
      },
      options.signal !== undefined ? { signal: options.signal } : undefined,
    )
    let text = ''
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content ?? ''
      if (delta !== '') {
        text += delta
        onText(text)
      }
    }
    return text
  } catch (e) {
    // Not logged when the caller cancelled: that is not a failure.
    if (options.signal?.aborted !== true) {
      logApi.error(`[${streamChatCompletion.name}]: LLM error:`, e)
    }
    throw e
  }
}

/**
 * Lists the model ids an OpenAI-compatible endpoint reports (for Ollama,
 * the models pulled locally). Sorted for a stable dropdown.
 */
export const listLLMModels = async (
  endpoint: LLMEndpoint,
): Promise<LLMModel[]> => {
  try {
    const openai = await createClient(endpoint)
    const ids: LLMModel[] = []
    for await (const model of openai.models.list()) {
      ids.push(model.id)
    }
    return ids.sort((a, b) => a.localeCompare(b))
  } catch (e) {
    logApi.error(`[${listLLMModels.name}]: failed to list models:`, e)
    throw e
  }
}
