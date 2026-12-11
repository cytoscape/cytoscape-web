// Writes annotated-pathway.cx2, the network of the manual's Annotations page:
// the EGF to ELK1 chain with Cytoscape Desktop annotations in the
// `__Annotations` network attribute, as Desktop saves them. Two background
// shapes mark the membrane and the nucleus; a title, a note and an arrow from
// the note to RAF1 sit in the foreground.
//
//     node src/features/Manual/screenshots/fixtures/make-annotated-pathway.mjs

import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** `#rrggbb` as Desktop's signed, opaque ARGB int. */
const argb = (hex) => 0xff000000 | Number.parseInt(hex.slice(1), 16) | 0

const NAMES = [
  'EGF',
  'EGFR',
  'GRB2',
  'SOS1',
  'KRAS',
  'RAF1',
  'MAP2K1',
  'MAPK1',
  'ELK1',
]

// Two rows, the chain running right along the top and back along the bottom.
// Wider than the view, so the free space is above and below the network.
// The view fits the nodes, not the annotations: every shape stays inside
// the nodes' box, away from its left and right edges.
const POSITIONS = [
  [0, 0],
  [250, 0],
  [500, 0],
  [750, 0],
  [1000, 0],
  [1000, 250],
  [750, 250],
  [500, 250],
  [250, 250],
]

const nodes = NAMES.map((name, id) => ({
  id,
  x: POSITIONS[id][0],
  y: POSITIONS[id][1],
  v: { name },
}))
const edges = NAMES.slice(1).map((_, i) => ({
  id: i,
  s: i,
  t: i + 1,
  v: { interaction: 'activates' },
}))

const NOTE = 'b6f1c0de-5a4e-4c1b-9b7e-2f1d3c4a5b60'

/** One `key=value|…` annotation string. */
const annotation = (fields) =>
  Object.entries(fields)
    .map(([key, value]) => `${key}=${value}`)
    .join('|')

const SHAPE = 'org.cytoscape.view.presentation.annotations.ShapeAnnotation'
const TEXT = 'org.cytoscape.view.presentation.annotations.TextAnnotation'
const BOUNDED_TEXT =
  'org.cytoscape.view.presentation.annotations.BoundedTextAnnotation'
const ARROW = 'org.cytoscape.view.presentation.annotations.ArrowAnnotation'

const annotations = [
  annotation({
    type: SHAPE,
    uuid: 'a1c2e3f4-0001-4a5b-8c6d-7e8f9a0b1c21',
    name: 'Membrane',
    canvas: 'background',
    shapeType: 'ROUNDEDRECTANGLE',
    x: 205,
    y: -75,
    width: 90,
    height: 150,
    z: 0,
    rotation: 0.0,
    fillColor: argb('#dbeafe'),
    fillOpacity: 100.0,
    edgeColor: argb('#60a5fa'),
    edgeOpacity: 100.0,
    edgeThickness: 2.0,
  }),
  annotation({
    type: SHAPE,
    uuid: 'a1c2e3f4-0002-4a5b-8c6d-7e8f9a0b1c22',
    name: 'Nucleus',
    canvas: 'background',
    shapeType: 'ELLIPSE',
    x: 150,
    y: 170,
    width: 200,
    height: 170,
    z: 1,
    rotation: 0.0,
    fillColor: argb('#fef3c7'),
    fillOpacity: 100.0,
    edgeColor: argb('#f59e0b'),
    edgeOpacity: 100.0,
    edgeThickness: 2.0,
  }),
  annotation({
    type: TEXT,
    uuid: 'a1c2e3f4-0003-4a5b-8c6d-7e8f9a0b1c23',
    name: 'MAPK signalling',
    canvas: 'foreground',
    x: 380,
    y: -130,
    z: 0,
    rotation: 0.0,
    color: argb('#1f2937'),
    fontFamily: 'Arial',
    fontStyle: 1,
    fontSize: 32,
    text: 'MAPK signalling',
  }),
  annotation({
    type: BOUNDED_TEXT,
    uuid: NOTE,
    name: 'Drug target',
    canvas: 'foreground',
    shapeType: 'ROUNDEDRECTANGLE',
    x: 560,
    y: 95,
    width: 220,
    height: 56,
    z: 1,
    rotation: 0.0,
    fillColor: argb('#fee2e2'),
    fillOpacity: 100.0,
    edgeColor: argb('#dc2626'),
    edgeOpacity: 100.0,
    edgeThickness: 1.0,
    color: argb('#000000'),
    fontFamily: 'Arial',
    fontStyle: 0,
    fontSize: 16,
    text: 'Drug target:\\nRAF inhibitors',
  }),
  annotation({
    type: ARROW,
    uuid: 'a1c2e3f4-0005-4a5b-8c6d-7e8f9a0b1c25',
    name: 'Arrow 1',
    canvas: 'foreground',
    x: 780,
    y: 123,
    z: 2,
    rotation: 0.0,
    sourceAnnotation: NOTE,
    targetNode: '1000,250',
    lineColor: argb('#dc2626'),
    lineThickness: 2.0,
    sourceType: 5,
    sourceSize: 1.0,
    targetType: 4,
    targetSize: 1.0,
    targetColor: argb('#dc2626'),
  }),
]

const cx2 = [
  { CXVersion: '2.0', hasFragments: false },
  {
    metaData: [
      { name: 'attributeDeclarations', elementCount: 1 },
      { name: 'networkAttributes', elementCount: 1 },
      { name: 'nodes', elementCount: nodes.length },
      { name: 'edges', elementCount: edges.length },
      { name: 'visualProperties', elementCount: 1 },
    ],
  },
  {
    attributeDeclarations: [
      {
        networkAttributes: {
          name: { d: 'string' },
          __Annotations: { d: 'list_of_string' },
        },
        nodes: { name: { d: 'string' } },
        edges: { interaction: { d: 'string' } },
      },
    ],
  },
  {
    networkAttributes: [
      { name: 'Annotated MAPK pathway', __Annotations: annotations },
    ],
  },
  { nodes },
  { edges },
  {
    visualProperties: [
      {
        default: {
          network: { NETWORK_BACKGROUND_COLOR: '#FFFFFF' },
          node: {
            NODE_WIDTH: 56,
            NODE_HEIGHT: 56,
            NODE_BACKGROUND_COLOR: '#9CA3AF',
            NODE_SHAPE: 'ellipse',
            NODE_BORDER_WIDTH: 0,
            NODE_LABEL_FONT_SIZE: 14,
            NODE_LABEL_COLOR: '#111827',
          },
          edge: {
            EDGE_WIDTH: 2,
            EDGE_LINE_COLOR: '#6B7280',
            EDGE_TARGET_ARROW_SHAPE: 'triangle',
            EDGE_TARGET_ARROW_COLOR: '#6B7280',
          },
        },
        nodeMapping: {
          NODE_LABEL: {
            type: 'PASSTHROUGH',
            definition: { attribute: 'name', type: 'string' },
          },
        },
        edgeMapping: {},
      },
    ],
  },
  { status: [{ error: '', success: true }] },
]

const out = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'annotated-pathway.cx2',
)
writeFileSync(out, `${JSON.stringify(cx2)}\n`)
