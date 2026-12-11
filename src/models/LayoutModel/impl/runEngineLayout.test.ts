// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { logUi } from '../../../debug'
import { Network } from '../../NetworkModel'
import { LayoutAlgorithm } from '../LayoutAlgorithm'
import { LayoutEngine } from '../LayoutEngine'
import { runEngineLayout } from './runEngineLayout'

vi.mock('../../../debug', () => ({
  logUi: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const algorithm = {
  name: 'x',
  engineName: 'E',
  displayName: 'X',
  type: 'other',
  description: '',
  parameters: {},
} as LayoutAlgorithm

const network = {
  id: 'net1',
  nodes: [{ id: 'n1' }],
  edges: [],
} as unknown as Network

const makeEngine = (apply: LayoutEngine['apply']): LayoutEngine => ({
  name: 'E',
  defaultAlgorithmName: 'x',
  algorithms: { x: algorithm },
  apply,
})

describe('runEngineLayout', () => {
  const afterLayout = vi.fn()
  const setIsRunning = vi.fn()
  const startLayout = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    startLayout.mockReturnValue(true)
  })

  it('claims the run for the network, then passes the network id as the fifth apply argument', () => {
    const apply = vi.fn()
    const started = runEngineLayout({
      engine: makeEngine(apply),
      algorithm,
      network,
      networkId: 'net1',
      afterLayout,
      startLayout,
      setIsRunning,
    })

    expect(started).toBe(true)
    expect(startLayout).toHaveBeenCalledWith('net1')
    expect(apply).toHaveBeenCalledWith(
      network.nodes,
      network.edges,
      expect.any(Function),
      algorithm,
      'net1',
    )
    // The engine's callback reaches afterLayout
    const positions = new Map([['n1', [1, 2] as [number, number]]])
    apply.mock.calls[0][2](positions)
    expect(afterLayout).toHaveBeenCalledWith(positions)
    // The running flag stays up until afterLayout lowers it.
    expect(setIsRunning).not.toHaveBeenCalled()
  })

  // #982: a second layout while one runs is refused, so the two cannot
  // overwrite each other's positions or lower each other's running flag.
  it('refuses to start while another layout runs, without touching the flag', () => {
    startLayout.mockReturnValue(false)
    const apply = vi.fn()

    const started = runEngineLayout({
      engine: makeEngine(apply),
      algorithm,
      network,
      networkId: 'net1',
      afterLayout,
      startLayout,
      setIsRunning,
    })

    expect(started).toBe(false)
    expect(apply).not.toHaveBeenCalled()
    expect(setIsRunning).not.toHaveBeenCalled()
    expect(afterLayout).not.toHaveBeenCalled()
    expect(logUi.warn).toHaveBeenCalledTimes(1)
  })

  it('resets isRunning and logs when apply throws synchronously', () => {
    runEngineLayout({
      engine: makeEngine(() => {
        throw new Error('sync boom')
      }),
      algorithm,
      network,
      networkId: 'net1',
      afterLayout,
      startLayout,
      setIsRunning,
    })

    expect(setIsRunning).toHaveBeenCalledTimes(1)
    expect(setIsRunning).toHaveBeenCalledWith(false)
    expect(logUi.error).toHaveBeenCalledTimes(1)
    expect(afterLayout).not.toHaveBeenCalled()
  })

  it('resets isRunning and logs when apply returns a rejected promise', async () => {
    runEngineLayout({
      engine: makeEngine(() => Promise.reject(new Error('async boom'))),
      algorithm,
      network,
      networkId: 'net1',
      afterLayout,
      startLayout,
      setIsRunning,
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(setIsRunning).toHaveBeenCalledWith(false)
    expect(logUi.error).toHaveBeenCalledTimes(1)
  })

  // Review of #985: the flag is lowered once per run. An engine that reports
  // positions and then fails used to lower it again, after the next queued
  // layout had already claimed the slot, letting a third layout overlap it.
  describe('once a run has completed', () => {
    it('ignores a failure the engine reports afterwards', async () => {
      runEngineLayout({
        engine: makeEngine((_n, _e, done) => {
          done(new Map())
          return Promise.reject(new Error('late boom'))
        }),
        algorithm,
        network,
        networkId: 'net1',
        afterLayout,
        startLayout,
        setIsRunning,
      })
      await Promise.resolve()
      await Promise.resolve()

      expect(afterLayout).toHaveBeenCalledTimes(1)
      expect(setIsRunning).not.toHaveBeenCalled()
      expect(logUi.error).toHaveBeenCalledTimes(1)
    })

    it('ignores a second completion', () => {
      runEngineLayout({
        engine: makeEngine((_n, _e, done) => {
          done(new Map())
          done(new Map())
        }),
        algorithm,
        network,
        networkId: 'net1',
        afterLayout,
        startLayout,
        setIsRunning,
      })

      expect(afterLayout).toHaveBeenCalledTimes(1)
    })

    it('lowers the flag at once when afterLayout throws, and only then', async () => {
      const throwing = vi.fn(() => {
        throw new Error('afterLayout boom')
      })
      runEngineLayout({
        engine: makeEngine((_n, _e, done) =>
          Promise.resolve().then(() => done(new Map())),
        ),
        algorithm,
        network,
        networkId: 'net1',
        afterLayout: throwing,
        startLayout,
        setIsRunning,
      })
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()

      expect(throwing).toHaveBeenCalledTimes(1)
      expect(setIsRunning).toHaveBeenCalledTimes(1)
      expect(setIsRunning).toHaveBeenCalledWith(false)
    })
  })

  it('does not reset isRunning when a returned promise resolves (afterLayout owns that)', async () => {
    runEngineLayout({
      engine: makeEngine(() => Promise.resolve()),
      algorithm,
      network,
      networkId: 'net1',
      afterLayout,
      startLayout,
      setIsRunning,
    })
    await Promise.resolve()

    expect(setIsRunning).not.toHaveBeenCalled()
    expect(logUi.error).not.toHaveBeenCalled()
  })

  // G6 layouts run in a worker, so the page stays usable during a run: the
  // user can delete the network or switch to another before positions arrive.
  describe('while the engine runs off the main thread', () => {
    /** An engine whose positions arrive when the test calls `finish` */
    const deferredEngine = (): {
      engine: LayoutEngine
      finish: (positions: Map<string, [number, number]>) => void
    } => {
      let finish: (positions: Map<string, [number, number]>) => void = () =>
        undefined
      const engine = makeEngine(
        (_nodes, _edges, afterLayoutCb) =>
          new Promise<void>((resolve) => {
            finish = (positions) => {
              afterLayoutCb(positions)
              resolve()
            }
          }),
      )
      return { engine, finish: (positions) => finish(positions) }
    }

    it('writes no positions and lowers the flag once when the network is deleted during the run', () => {
      const networks = new Set(['net1'])
      const onFailed = vi.fn()
      const { engine, finish } = deferredEngine()

      runEngineLayout({
        engine,
        algorithm,
        network,
        networkId: 'net1',
        afterLayout,
        startLayout,
        setIsRunning,
        onFailed,
        hasNetwork: (id) => networks.has(id),
      })
      networks.delete('net1')
      finish(new Map([['n1', [1, 2]]]))

      expect(afterLayout).not.toHaveBeenCalled()
      expect(setIsRunning).toHaveBeenCalledTimes(1)
      expect(setIsRunning).toHaveBeenCalledWith(false)
      expect(onFailed).toHaveBeenCalledTimes(1)
    })

    it('writes the positions to the network the run started on after a switch', () => {
      // Stand-ins for the current network and the per-network view model
      let currentNetworkId = 'net1'
      const written = new Map<string, Map<string, [number, number]>>()
      const networks = new Set(['net1', 'net2'])
      const { engine, finish } = deferredEngine()
      const runNetworkId = currentNetworkId

      runEngineLayout({
        engine,
        algorithm,
        network,
        networkId: runNetworkId,
        // The host's afterLayout writes to the network it was started for
        afterLayout: (positions) => {
          written.set(runNetworkId, positions)
          setIsRunning(false)
        },
        startLayout,
        setIsRunning,
        hasNetwork: (id) => networks.has(id),
      })
      currentNetworkId = 'net2'
      const positions = new Map<string, [number, number]>([['n1', [1, 2]]])
      finish(positions)

      expect(currentNetworkId).toBe('net2')
      expect(written.get('net1')).toBe(positions)
      expect(written.has('net2')).toBe(false)
      expect(setIsRunning).toHaveBeenCalledTimes(1)
    })
  })
})
