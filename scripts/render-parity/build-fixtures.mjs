#!/usr/bin/env node
// Writes the render-parity starter fixtures and their manifest.
//
//   node scripts/render-parity/build-fixtures.mjs [--demos <cx2>/tools/viewer/demos]
//
// Without --demos, only the 3 synthetic grids and manifest.json are rewritten;
// the 6 committed demo copies are kept. With --demos, the demo copies are
// refreshed from a cx2 checkout, and the relative `demos/square.png` image
// URL is inlined as a data URI so no renderer fetches a file.
//
// Output: test/fixtures/render-parity/<id>.valid.cx2 and manifest.json.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { FIXTURE_DIR, fixtureBackground, REPO_ROOT } from './fixtures.mjs'

/** Style demos copied from cx2/tools/viewer/demos/. */
export const DEMO_IDS = [
  'mappings',
  'bypasses',
  'charts',
  'images-gradients',
  'placement',
  'placement-fitted',
]

const ANNOTATION_DIR = 'test/fixtures/annotations'

const fixtureFile = (id) => `test/fixtures/render-parity/${id}.valid.cx2`

// ── Synthetic grids ─────────────────────────────────────────────────────────

const EDITOR_PROPERTIES = {
  visualEditorProperties: [
    {
      properties: {
        nodeSizeLocked: false,
        arrowColorMatchesEdge: false,
        nodeCustomGraphicsSizeSync: false,
      },
    },
  ],
}

/** Assembles a CX2 document with explicit defaults and bypasses. */
function buildCx2({
  name,
  nodes,
  edges = [],
  defaults,
  nodeBypasses = [],
  edgeBypasses = [],
}) {
  const aspects = [
    [
      'attributeDeclarations',
      [{ networkAttributes: { name: { d: 'string' } } }],
    ],
    ['networkAttributes', [{ name }]],
    ['nodes', nodes],
    ['edges', edges],
    ['visualProperties', [{ default: defaults }]],
    ['nodeBypasses', nodeBypasses],
    ['edgeBypasses', edgeBypasses],
    ...Object.entries(EDITOR_PROPERTIES),
  ].filter(([, items]) => items.length > 0)
  return [
    { CXVersion: '2.0', hasFragments: false },
    {
      metaData: aspects.map(([aspect, items]) => ({
        name: aspect,
        elementCount: items.length,
      })),
    },
    ...aspects.map(([aspect, items]) => ({ [aspect]: items })),
    { status: [{ error: '', success: true }] },
  ]
}

const NODE_DEFAULTS = {
  NODE_SHAPE: 'ellipse',
  NODE_WIDTH: 40,
  NODE_HEIGHT: 40,
  NODE_BACKGROUND_COLOR: '#9ECAE1',
  NODE_BACKGROUND_OPACITY: 1,
  NODE_BORDER_COLOR: '#08306B',
  NODE_BORDER_WIDTH: 2,
  NODE_BORDER_STYLE: 'solid',
  NODE_BORDER_OPACITY: 1,
  NODE_LABEL: '',
  NODE_Z_LOCATION: 0,
}

const EDGE_DEFAULTS = {
  EDGE_LINE_COLOR: '#333333',
  EDGE_WIDTH: 2,
  EDGE_LINE_STYLE: 'solid',
  EDGE_OPACITY: 1,
  EDGE_SOURCE_ARROW_SHAPE: 'none',
  EDGE_TARGET_ARROW_SHAPE: 'none',
  EDGE_SOURCE_ARROW_COLOR: '#333333',
  EDGE_TARGET_ARROW_COLOR: '#333333',
  EDGE_LABEL: '',
  EDGE_Z_LOCATION: 0,
}

const SHAPES = [
  'rectangle',
  'round-rectangle',
  'ellipse',
  'triangle',
  'diamond',
  'hexagon',
  'octagon',
  'parallelogram',
  'vee',
]

const BORDER_ROWS = [
  { style: 'solid', width: 0, fill: '#FDD0A2' },
  { style: 'solid', width: 4, fill: '#C6DBEF' },
  { style: 'dashed', width: 4, fill: '#C7E9C0' },
  { style: 'dotted', width: 4, fill: '#DADAEB' },
  { style: 'double', width: 8, fill: '#FCBBA1' },
]

/** 9 shapes (columns) x 5 border styles and widths (rows), 100 px pitch. */
function nodeShapesBorders() {
  const nodes = []
  const nodeBypasses = []
  BORDER_ROWS.forEach((row, r) => {
    SHAPES.forEach((shape, c) => {
      const id = r * SHAPES.length + c + 1
      nodes.push({ id, x: c * 100, y: r * 100 })
      nodeBypasses.push({
        id,
        v: {
          NODE_SHAPE: shape,
          NODE_BORDER_STYLE: row.style,
          NODE_BORDER_WIDTH: row.width,
          NODE_BACKGROUND_COLOR: row.fill,
          // The last row is wide, so shapes that depend on aspect ratio show it.
          ...(r === BORDER_ROWS.length - 1 ? { NODE_WIDTH: 70 } : {}),
        },
      })
    })
  })
  return buildCx2({
    name: 'render-parity: node shapes and borders',
    nodes,
    defaults: {
      network: { NETWORK_BACKGROUND_COLOR: '#FFFFFF' },
      node: { ...NODE_DEFAULTS, NODE_WIDTH: 50, NODE_HEIGHT: 50 },
      edge: EDGE_DEFAULTS,
    },
    nodeBypasses,
  })
}

const ARROWS = [
  'none',
  'triangle',
  'circle',
  'diamond',
  'square',
  'tee',
  'arrow',
  'triangle-cross',
  'open_circle',
  'open_diamond',
  'open_square',
  'open_delta',
  'cross_open_delta',
]

const LINE_STYLES = ['solid', 'dashed', 'dotted']

/**
 * Column 1: one target arrow per row. Column 2: the same arrow at the source,
 * cycling line styles. Right: 3 parallel edges and a self-loop, which both
 * renderers draw as curves.
 */
function edgeArrowsCurvesBends() {
  const nodes = []
  const edges = []
  const edgeBypasses = []
  let nodeId = 1
  let edgeId = 1
  const addNode = (x, y) => {
    nodes.push({ id: nodeId, x, y })
    return nodeId++
  }
  const addEdge = (s, t, v) => {
    edges.push({ id: edgeId, s, t })
    if (v !== undefined) edgeBypasses.push({ id: edgeId, v })
    return edgeId++
  }
  ARROWS.forEach((arrow, i) => {
    const y = i * 50
    addEdge(addNode(0, y), addNode(200, y), {
      EDGE_TARGET_ARROW_SHAPE: arrow,
    })
    addEdge(addNode(300, y), addNode(500, y), {
      EDGE_SOURCE_ARROW_SHAPE: arrow,
      EDGE_LINE_STYLE: LINE_STYLES[i % LINE_STYLES.length],
    })
  })
  const left = addNode(650, 100)
  const right = addNode(850, 100)
  addEdge(left, right, { EDGE_TARGET_ARROW_SHAPE: 'triangle' })
  addEdge(left, right, { EDGE_LINE_COLOR: '#D62728' })
  addEdge(right, left, {
    EDGE_TARGET_ARROW_SHAPE: 'triangle',
    EDGE_LINE_COLOR: '#1F77B4',
  })
  const loop = addNode(750, 400)
  addEdge(loop, loop, { EDGE_WIDTH: 4 })
  return buildCx2({
    name: 'render-parity: edge arrows, curves and bends',
    nodes,
    edges,
    defaults: {
      network: { NETWORK_BACKGROUND_COLOR: '#FFFFFF' },
      node: {
        ...NODE_DEFAULTS,
        NODE_WIDTH: 12,
        NODE_HEIGHT: 12,
        NODE_BORDER_WIDTH: 0,
      },
      edge: EDGE_DEFAULTS,
    },
    edgeBypasses,
  })
}

/**
 * A colored background, three overlapping squares whose z order is the
 * reverse of their element order, a translucent node, and an edge drawn above
 * one node and below another.
 */
function zorderBackground() {
  const squares = [
    { id: 1, x: 0, y: 0, z: 3, fill: '#E41A1C' },
    { id: 2, x: 40, y: 40, z: 2, fill: '#377EB8' },
    { id: 3, x: 80, y: 80, z: 1, fill: '#4DAF4A' },
  ]
  const nodes = [
    ...squares.map(({ id, x, y }) => ({ id, x, y })),
    { id: 4, x: 260, y: 0 },
    { id: 5, x: 300, y: 40 },
    { id: 6, x: 260, y: 200 },
    { id: 7, x: 420, y: 200 },
  ]
  const nodeBypasses = [
    ...squares.map(({ id, z, fill }) => ({
      id,
      v: { NODE_Z_LOCATION: z, NODE_BACKGROUND_COLOR: fill },
    })),
    { id: 4, v: { NODE_BACKGROUND_COLOR: '#FF7F00', NODE_Z_LOCATION: 1 } },
    {
      id: 5,
      v: {
        NODE_BACKGROUND_COLOR: '#FFFF33',
        NODE_BACKGROUND_OPACITY: 0.5,
        NODE_Z_LOCATION: 2,
      },
    },
    { id: 7, v: { NODE_Z_LOCATION: 5, NODE_BACKGROUND_COLOR: '#984EA3' } },
  ]
  const edges = [
    { id: 1, s: 6, t: 7 },
    { id: 2, s: 1, t: 6 },
  ]
  const edgeBypasses = [
    {
      id: 1,
      v: { EDGE_Z_LOCATION: 3, EDGE_WIDTH: 8, EDGE_LINE_COLOR: '#FFFFFF' },
    },
  ]
  return buildCx2({
    name: 'render-parity: z order and background',
    nodes,
    edges,
    defaults: {
      network: { NETWORK_BACKGROUND_COLOR: '#1E2A38' },
      node: {
        ...NODE_DEFAULTS,
        NODE_SHAPE: 'rectangle',
        NODE_WIDTH: 80,
        NODE_HEIGHT: 80,
        NODE_BORDER_COLOR: '#000000',
      },
      edge: { ...EDGE_DEFAULTS, EDGE_LINE_COLOR: '#A6CEE3', EDGE_WIDTH: 4 },
    },
    nodeBypasses,
    edgeBypasses,
  })
}

const GRADIENT_GRAPHICS = {
  linear: {
    type: 'chart',
    name: 'org.cytoscape.LinearGradient',
    properties: {
      cy_angle: 0,
      cy_gradientColors: ['#B2182B', '#F7F7F7', '#2166AC'],
      cy_gradientFractions: [0, 0.5, 1],
    },
  },
  radial: {
    type: 'chart',
    name: 'org.cytoscape.RadialGradient',
    properties: {
      cy_gradientColors: ['#FFFFFF', '#1B9E77'],
      cy_gradientFractions: [0, 1],
    },
  },
  // Control row: Desktop moves an image by its Position.
  image: {
    type: 'image',
    name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
    properties: {
      id: 1,
      tag: 'bitmap image',
      url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAY0lEQVR4nO2UMQ4AEBAE70/3TQ/zKyIakeASWZoptkAxU8iYu5efMwTGQ8nWl6blaZfvewExvN2tBR7A4wIieExACD8LiOHnTyiGxwWEH5IO0AE6QAfoAB2gA3SADiwFfgyBCpJZLwQQcR7eAAAAAElFTkSuQmCC',
    },
  },
}

const position = (entity, graphics, marginX = 0, marginY = 0) => ({
  JUSTIFICATION: 'center',
  MARGIN_X: marginX,
  MARGIN_Y: marginY,
  ENTITY_ANCHOR: entity,
  GRAPHICS_ANCHOR: graphics,
})

const GRADIENT_COLUMNS = [
  { size: 60, position: position('C', 'C') },
  { size: 60, position: position('NE', 'SW') },
  { size: 30, position: position('C', 'C') },
  { size: 30, position: position('NE', 'SW') },
  { size: 60, position: position('C', 'C', 20, 10) },
]

/**
 * Rows: linear gradient, radial gradient, image. Columns: Size and Position
 * per `GRADIENT_COLUMNS` on a 60 px square node. Desktop centres gradients
 * whatever the Position; the image row shows Position is applied.
 */
function gradientPositions() {
  const nodes = []
  const nodeBypasses = []
  Object.values(GRADIENT_GRAPHICS).forEach((graphic, r) => {
    GRADIENT_COLUMNS.forEach((column, c) => {
      const id = r * GRADIENT_COLUMNS.length + c + 1
      nodes.push({ id, x: c * 140, y: r * 140 })
      nodeBypasses.push({
        id,
        v: {
          NODE_CUSTOMGRAPHICS_1: graphic,
          NODE_CUSTOMGRAPHICS_SIZE_1: column.size,
          NODE_CUSTOMGRAPHICS_POSITION_1: column.position,
        },
      })
    })
  })
  return buildCx2({
    name: 'render-parity: gradient positions',
    nodes,
    defaults: {
      network: { NETWORK_BACKGROUND_COLOR: '#FFFFFF' },
      node: {
        ...NODE_DEFAULTS,
        NODE_SHAPE: 'rectangle',
        NODE_WIDTH: 60,
        NODE_HEIGHT: 60,
        NODE_BACKGROUND_COLOR: '#DDDDDD',
        NODE_BORDER_COLOR: '#555555',
        NODE_BORDER_WIDTH: 1,
      },
      edge: EDGE_DEFAULTS,
    },
    nodeBypasses,
  })
}

/** The 4 synthetic grids, keyed by fixture id. */
export function syntheticFixtures() {
  return {
    'node-shapes-borders': nodeShapesBorders(),
    'edge-arrows-curves-bends': edgeArrowsCurvesBends(),
    'zorder-background': zorderBackground(),
    'gradient-positions': gradientPositions(),
  }
}

// ── Demo copies ─────────────────────────────────────────────────────────────

/** Replaces each `demos/square.png` URL with `dataUri`. */
export function inlineDemoImages(text, dataUri) {
  return text.replaceAll('"demos/square.png"', JSON.stringify(dataUri))
}

function copyDemos(demoDir) {
  const png = readFileSync(join(demoDir, 'square.png'))
  const dataUri = `data:image/png;base64,${png.toString('base64')}`
  for (const id of DEMO_IDS) {
    const text = readFileSync(join(demoDir, `${id}.cx2`), 'utf8')
    const cx2 = withMetaData(JSON.parse(inlineDemoImages(text, dataUri)))
    writeJson(join(REPO_ROOT, fixtureFile(id)), cx2)
  }
}

/**
 * Adds the metaData aspect validateCX2 requires, after the CXVersion
 * pre-metadata. The viewer demos omit it.
 */
export function withMetaData(cx2) {
  if (cx2.some((aspect) => 'metaData' in aspect)) return cx2
  const [header, ...rest] = cx2
  const metaData = rest
    .map((aspect) => Object.entries(aspect)[0])
    .filter(([name]) => name !== 'status')
    .map(([name, items]) => ({ name, elementCount: items.length }))
  return [header, { metaData }, ...rest]
}

// ── Manifest ────────────────────────────────────────────────────────────────

const writeJson = (path, value) =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)

const background = (file) =>
  fixtureBackground(JSON.parse(readFileSync(join(REPO_ROOT, file), 'utf8')))

/** Builds the manifest from the fixture files on disk. */
export function buildManifest() {
  const synthetic = Object.keys(syntheticFixtures())
  const annotations = readdirSync(join(REPO_ROOT, ANNOTATION_DIR))
    .filter((name) => name.endsWith('.valid.cx2'))
    .sort()
  const entries = [
    ...DEMO_IDS.map((id) => ({
      id,
      group: 'style',
      file: fixtureFile(id),
      source: `cx2/tools/viewer/demos/${id}.cx2`,
    })),
    ...synthetic.map((id) => ({
      id,
      group: 'synthetic',
      file: fixtureFile(id),
      source: 'scripts/render-parity/build-fixtures.mjs',
    })),
    ...annotations.map((name) => ({
      id: `annotations-${name.replace(/\.valid\.cx2$/, '')}`,
      group: 'annotation',
      file: `${ANNOTATION_DIR}/${name}`,
      source: `${ANNOTATION_DIR}/${name}`,
    })),
  ]
  return {
    description:
      'Render-parity starter fixtures. scripts/render-parity/capture-desktop.mjs and capture-web.mjs render each one; diff-png.mjs compares them.',
    exportHeight: 600,
    viewport: { width: 1280, height: 800 },
    fixtures: entries.map((entry) => ({
      ...entry,
      background: background(entry.file),
    })),
  }
}

export function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: { demos: { type: 'string' } },
  })
  mkdirSync(FIXTURE_DIR, { recursive: true })
  if (values.demos !== undefined) copyDemos(resolve(values.demos))
  for (const [id, cx2] of Object.entries(syntheticFixtures())) {
    writeJson(join(REPO_ROOT, fixtureFile(id)), cx2)
  }
  writeJson(join(FIXTURE_DIR, 'manifest.json'), buildManifest())
  process.stdout.write(
    `Wrote fixtures and manifest to ${relative(REPO_ROOT, FIXTURE_DIR)}\n`,
  )
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2))
}
