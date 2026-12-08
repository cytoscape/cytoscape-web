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

  it('rejects only the run whose postMessage throws', async () => {
    const client = createCpLayoutWorkerClient()!
    const worker = FakeWorker.instances[0]
    const inFlight = client.run(input)

    const cloneError = new Error('DataCloneError')
    vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => {
      throw cloneError
    })
    const failed = client.run(input)
    await expect(failed).rejects.toBe(cloneError)

    const next = client.run(input)
    worker.answer([['first', [1, 1]]])
    worker.answer([['next', [2, 2]]])
    await expect(inFlight).resolves.toEqual(new Map([['first', [1, 1]]]))
    await expect(next).resolves.toEqual(new Map([['next', [2, 2]]]))
    expect(FakeWorker.instances).toHaveLength(1)
    expect(worker.terminated).toBe(false)
  })

  it('rejects runs after release', async () => {
    const client = createCpLayoutWorkerClient()!
    client.release()
    expect(FakeWorker.instances[0].terminated).toBe(true)
    await expect(client.run(input)).rejects.toThrow('Worker released')
  })
})
