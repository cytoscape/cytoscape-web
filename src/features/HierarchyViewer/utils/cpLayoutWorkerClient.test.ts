// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CpLayoutInput,
  createCpLayoutWorkerClient,
} from './cpLayoutWorkerClient'

class FakeWorker {
  static instances: FakeWorker[] = []
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  posted: unknown[] = []
  terminated = false

  constructor() {
    FakeWorker.instances.push(this)
  }

  postMessage(data: unknown): void {
    this.posted.push(data)
  }

  terminate(): void {
    this.terminated = true
  }

  answer(positions: [string, [number, number]][]): void {
    this.onmessage?.({
      data: { success: true, positions },
    } as MessageEvent)
  }

  fail(): void {
    this.onerror?.({ message: 'boom' } as ErrorEvent)
  }
}

const input = {} as CpLayoutInput

describe('createCpLayoutWorkerClient', () => {
  beforeEach(() => {
    FakeWorker.instances = []
    vi.stubGlobal('Worker', FakeWorker)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects the run in flight on a worker error', async () => {
    const client = createCpLayoutWorkerClient()!
    const run = client.run(input)
    FakeWorker.instances[0].fail()
    await expect(run).rejects.toThrow('Worker error')
    expect(FakeWorker.instances[0].terminated).toBe(true)
  })

  it('starts a new worker for the run after a worker error', async () => {
    const client = createCpLayoutWorkerClient()!
    const first = client.run(input)
    FakeWorker.instances[0].fail()
    await expect(first).rejects.toThrow()

    const second = client.run(input)
    expect(FakeWorker.instances).toHaveLength(2)
    FakeWorker.instances[1].answer([['n1', [1, 2]]])
    await expect(second).resolves.toEqual(new Map([['n1', [1, 2]]]))
  })

  it('ignores messages from a discarded worker', async () => {
    const client = createCpLayoutWorkerClient()!
    const first = client.run(input)
    const failed = FakeWorker.instances[0]
    failed.fail()
    await expect(first).rejects.toThrow()

    const second = client.run(input)
    failed.answer([['stale', [0, 0]]])
    FakeWorker.instances[1].answer([['n1', [1, 2]]])
    await expect(second).resolves.toEqual(new Map([['n1', [1, 2]]]))
  })

  it('rejects runs after release', async () => {
    const client = createCpLayoutWorkerClient()!
    client.release()
    expect(FakeWorker.instances[0].terminated).toBe(true)
    await expect(client.run(input)).rejects.toThrow('Worker released')
  })
})
