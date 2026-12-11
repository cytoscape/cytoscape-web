// Pure helpers of scripts/bench-full-app.mjs, kept apart so they have unit
// tests (benchHelpers.test.ts).

import path from 'node:path'

/** A function's label: name, file and 1-based line. */
const labelOf = ({ functionName, url, lineNumber }) => {
  const name = functionName === '' ? '(anonymous)' : functionName
  return url === ''
    ? name
    : `${name} ${path.basename(url).replace(/\?.*$/, '')}:${lineNumber + 1}`
}

/**
 * The `n` functions with the most self time in a V8 CPU profile
 * (`Profiler.stop` over CDP). `busyMs` is every sample but `(idle)`; a
 * share is of `busyMs`.
 */
export const topSelfTime = ({ nodes, samples, timeDeltas }, n) => {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const self = new Map()
  let busy = 0
  samples.forEach((id, at) => {
    const label = labelOf(byId.get(id).callFrame)
    if (label === '(idle)') return
    const delta = timeDeltas[at] ?? 0
    busy += delta
    self.set(label, (self.get(label) ?? 0) + delta)
  })
  const top = [...self]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([name, us]) => ({ name, ms: us / 1000, share: us / busy }))
  return { busyMs: busy / 1000, top }
}

/** Name, node and edge counts of a parsed CX2 array, and whether it has x/y. */
export const cx2Facts = (cx2) => {
  let nodes = 0
  let edges = 0
  let hasLayout = false
  let name = ''
  for (const aspect of cx2) {
    if (aspect.nodes !== undefined) {
      nodes += aspect.nodes.length
      hasLayout ||= aspect.nodes.some((node) => node.x !== undefined)
    }
    if (aspect.edges !== undefined) edges += aspect.edges.length
    if (aspect.networkAttributes !== undefined) {
      name = aspect.networkAttributes[0]?.name ?? name
    }
  }
  return { name, nodes, edges, hasLayout }
}

/**
 * The NDEx v2 summary (`POST /v2/batch/network/summary`) of a network served
 * from a fixture. Only the fields `normalizeNdexSummaries` reads.
 */
export const ndexSummary = (uuid, facts, cx2FileSize) => {
  const time = new Date(0).toISOString()
  return {
    externalId: uuid,
    name: facts.name,
    description: '',
    version: '',
    properties: [],
    hasLayout: facts.hasLayout,
    visibility: 'PUBLIC',
    isReadOnly: true,
    subnetworkIds: [],
    isValid: true,
    warnings: [],
    isShowcase: false,
    isCertified: false,
    indexLevel: 'NONE',
    hasSample: false,
    cxFileSize: 0,
    cx2FileSize,
    owner: 'bench',
    completed: true,
    isDeleted: false,
    creationTime: time,
    modificationTime: time,
    nodeCount: facts.nodes,
    edgeCount: facts.edges,
  }
}
