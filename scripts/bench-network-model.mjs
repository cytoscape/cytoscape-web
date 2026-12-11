#!/usr/bin/env node
// Measure the memory and build time of the Network topology model
// (src/models/NetworkModel/impl/networkImpl.ts).
//
// Builds a synthetic network the size of the BioGRID mouse network on NDEx
// (18,630 nodes, 98,465 edges) with parallel edges and self-loops, then prints:
//   buildMs     wall time of NetworkFn.createNetworkFromLists, median of runs
//   retainedMB  heap the built Network object retains after a forced GC,
//               with the input lists already allocated before the baseline
//
// Usage:
//   node --expose-gc scripts/bench-network-model.mjs [--runs 5]

import { tsImport } from 'tsx/esm/api'

const NODE_COUNT = 18_630
const EDGE_COUNT = 98_465

const runsArg = process.argv.indexOf('--runs')
const RUNS = runsArg === -1 ? 5 : Number(process.argv[runsArg + 1])

if (typeof globalThis.gc !== 'function') {
  process.stderr.write('Run with: node --expose-gc ' + process.argv[1] + '\n')
  process.exit(1)
}

// Import the implementation module: through index.ts, tsx's interop hides
// the namespace re-exported as `default`.
const NetworkFn = await tsImport(
  '../src/models/NetworkModel/impl/networkImpl.ts',
  import.meta.url,
)

// Deterministic pseudo-random numbers, so every run builds the same network.
const rng = (() => {
  let seed = 997
  return () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
})()

const buildInput = () => {
  const nodes = []
  for (let i = 0; i < NODE_COUNT; i++) nodes.push({ id: `${i}` })
  const edges = []
  for (let i = 0; i < EDGE_COUNT; i++) {
    const s = Math.floor(rng() * NODE_COUNT)
    let t = Math.floor(rng() * NODE_COUNT)
    if (i % 100 === 0) t = s // self-loop
    edges.push({ id: `e${i}`, s: `${s}`, t: `${t}` })
    if (i % 10 === 0 && i + 1 < EDGE_COUNT) {
      // Parallel edge with the same endpoints.
      i++
      edges.push({ id: `e${i}`, s: `${s}`, t: `${t}` })
    }
  }
  return { nodes, edges }
}

const heapUsed = () => {
  globalThis.gc()
  globalThis.gc()
  return process.memoryUsage().heapUsed
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const { nodes, edges } = buildInput()

const times = []
const retained = []
for (let run = 0; run < RUNS; run++) {
  const before = heapUsed()
  const start = performance.now()
  let network = NetworkFn.createNetworkFromLists(`bench-${run}`, nodes, edges)
  times.push(performance.now() - start)
  // Read the lists once, as the app does, so lazily built state is counted.
  if (network.nodes.length + network.edges.length === 0) {
    throw new Error('empty network')
  }
  retained.push(heapUsed() - before)
  network = undefined
}

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1)
process.stdout.write(
  [
    `nodes=${nodes.length} edges=${edges.length} runs=${RUNS}`,
    `buildMs median=${median(times).toFixed(0)} all=${times
      .map((t) => t.toFixed(0))
      .join(',')}`,
    `retainedMB median=${mb(median(retained))} all=${retained
      .map(mb)
      .join(',')}`,
  ].join('\n') + '\n',
)
