// Screenshot recipes for the manual: how to bring the app into the state an
// image shows, and what to crop. `test/manual-screenshots/capture.spec.ts`
// runs them; `<Screenshot id="…" />` in a page shows the result from
// `public/manual-assets/generated/<id>.png`.
//
// Step sequences are recipes with one image per step of a procedure:
// `<Steps sequence="…">` pairs them with a numbered list in a page.
//
// Data only and no relative imports: the capture spec, the drift check
// (scripts/check-manual-drift.mjs, via Node's TypeScript support) and the app
// all read this file.

/** An element on the page, found the way the e2e tests find them. */
export type ScreenshotTarget =
  | { readonly testid: string }
  | { readonly role: string; readonly name: string }
  | { readonly text: string }
  /** An element whose `aria-label` is exactly `label`. */
  | { readonly label: string }
  /**
   * A Playwright selector, for elements with no test id or accessible name
   * (a Style panel row's boxes). Prefer the other kinds.
   */
  | { readonly selector: string }

/** A key held during a click or drag, as Playwright names it. */
export type KeyModifier = 'Shift' | 'ControlOrMeta' | 'Alt'

export type ScreenshotStep =
  /** Data → Import → Network from File..., then upload `file` (repo path). */
  | { readonly importNetwork: string; readonly expectText: string }
  /**
   * Click `click`; at `position`, in pixels from its top-left corner, when
   * given (a point on the network canvas, which has no element to target).
   * `modifiers` are held during the click; `button: 'right'` opens a context
   * menu; `clickCount: 2` double-clicks.
   */
  | {
      readonly click: ScreenshotTarget
      readonly position?: { readonly x: number; readonly y: number }
      readonly modifiers?: readonly KeyModifier[]
      readonly button?: 'left' | 'right'
      readonly clickCount?: 1 | 2
    }
  /**
   * Press the mouse at `from` and release it at `to`, both in pixels from the
   * top-left corner of `drag`, holding `modifiers` throughout.
   */
  | {
      readonly drag: ScreenshotTarget
      readonly from: { readonly x: number; readonly y: number }
      readonly to: { readonly x: number; readonly y: number }
      readonly modifiers?: readonly KeyModifier[]
    }
  | { readonly hover: ScreenshotTarget }
  | { readonly waitFor: ScreenshotTarget }
  /** Set the file of the `<input type="file">` inside `target`. */
  | { readonly upload: string; readonly into: ScreenshotTarget }
  | { readonly press: string }
  /** Replace the text in a field. */
  | { readonly fill: ScreenshotTarget; readonly text: string }
  /** Let an animation or layout finish, in milliseconds. */
  | { readonly wait: number }
  /** Select these nodes of the current network, as a click on them does. */
  | { readonly selectNodes: readonly string[] }
  /** Serve `file` (repo path) as a public NDEx network with `uuid` and `name`. */
  | {
      readonly mockNdexNetwork: {
        readonly uuid: string
        readonly name: string
        readonly file: string
      }
    }
  /** Navigate to `goto` (app-relative URL) and wait for `waitFor`. */
  | { readonly goto: string; readonly waitFor: ScreenshotTarget }
  /** Wait for `waitFor` inside the iframe identified by `inFrame` (testid). */
  | { readonly inFrame: string; readonly waitFor: ScreenshotTarget }

export interface ScreenshotRecipe {
  readonly id: string
  /** Alt text, and the caption when a page asks for one. */
  readonly alt: string
  readonly viewport: { readonly width: number; readonly height: number }
  readonly steps: readonly ScreenshotStep[]
  /** The element to crop to; the whole viewport when absent. */
  readonly capture?: ScreenshotTarget
  /**
   * A region of the viewport to crop to, in pixels from its top-left corner:
   * an element together with what surrounds it. Not with `capture`.
   */
  readonly clip?: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  /** Elements to ring, as in a sequence frame. */
  readonly highlight?: readonly ScreenshotTarget[]
  /**
   * Source paths the image shows, as globs. The manual drift check lists the
   * image for a new capture when one of them changes.
   */
  readonly sources: readonly string[]
}

const DATA_MENU = { testid: 'toolbar-data-menu-menu-button' } as const
const GAL_NETWORK = 'src/assets/networks/gal-filtered-chart.cx2'
const GAL_NAME = 'galFiltered chart_1'
const U2OS_CELL_MAP =
  'src/features/Manual/screenshots/fixtures/u2os-cell-map.hcx.cx2'
/** Written by fixtures/make-annotated-pathway.mjs. */
const ANNOTATED_NETWORK =
  'src/features/Manual/screenshots/fixtures/annotated-pathway.cx2'
const ANNOTATED_NAME = 'Annotated MAPK pathway'
/** The fixture's "Drug target" Bounded Text annotation. */
const DRUG_TARGET_ROW = {
  testid: 'annotation-row-b6f1c0de-5a4e-4c1b-9b7e-2f1d3c4a5b60',
} as const
/** The files that draw, edit and create annotations on the canvas. */
const ANNOTATION_CANVAS_SOURCES = [
  'src/features/NetworkPanel/CyjsRenderer/annotations/**',
  'src/features/FloatingToolBar/AddAnnotationButton.tsx',
]

/**
 * A Style panel row's boxes: 0 Default, 1 Mapping, 2 Bypass. Rows have no
 * test id; the row is the element whose child is the property's name.
 */
const styleBox = (property: string, box: 0 | 1 | 2): ScreenshotTarget => ({
  selector: `[data-testid="vizmapper"] div:has(> :text-is("${property}")) > div >> nth=${box}`,
})

export const SCREENSHOT_RECIPES: readonly ScreenshotRecipe[] = [
  {
    id: 'welcome-screen',
    alt: 'The Welcome to Cytoscape Web screen of an empty workspace, with its four buttons',
    viewport: { width: 1280, height: 800 },
    steps: [{ waitFor: { testid: 'empty-workspace-open-samples' } }],
    // The panel fills the network area; crop to the centred card.
    capture: { selector: '[data-testid="empty-workspace-panel"] > div' },
    sources: ['src/features/NetworkPanel/EmptyWorkspacePanel.tsx'],
  },
  {
    id: 'app-overview',
    alt: 'Cytoscape Web with a network loaded: menu bar, side panel, network view and table panel',
    viewport: { width: 1280, height: 800 },
    steps: [{ importNetwork: GAL_NETWORK, expectText: GAL_NAME }],
    sources: [
      'src/features/Workspace/WorkspaceEditor.tsx',
      'src/features/ToolBar/MenuBar.tsx',
      'src/features/Workspace/NetworkBrowserPanel/**',
      'src/features/TableBrowser/components/TableToolbar.tsx',
    ],
  },
  {
    id: 'side-panel',
    alt: 'The top-left of the window with the side panel ringed: the menu bar above it, the network view to its right and the table panel below',
    viewport: { width: 1280, height: 800 },
    steps: [{ importNetwork: GAL_NETWORK, expectText: GAL_NAME }],
    highlight: [{ testid: 'workspace-editor-left-panel-open' }],
    // Some of the window around the panel, so the reader sees where it sits.
    // Ends below the table panel's tabs and left of the network's labels.
    clip: { x: 0, y: 0, width: 650, height: 660 },
    sources: [
      'src/features/Workspace/WorkspaceEditor.tsx',
      'src/features/Workspace/NetworkBrowserPanel/**',
    ],
  },
  {
    id: 'layout-tools',
    alt: 'The floating Layout Tools panel in the network view',
    viewport: { width: 1280, height: 800 },
    steps: [
      { importNetwork: GAL_NETWORK, expectText: GAL_NAME },
      { click: { testid: 'toolbar-layout-menu-menu-button' } },
      { click: { testid: 'layout-menu-layout-tools' } },
      { waitFor: { testid: 'scaling-component' } },
    ],
    capture: { testid: 'floating-layout-tools-panel' },
    sources: ['src/features/LayoutTools/**'],
  },
  {
    id: 'export-image-dialog',
    alt: 'The Export Network To Image window',
    viewport: { width: 1280, height: 800 },
    steps: [
      { importNetwork: GAL_NETWORK, expectText: GAL_NAME },
      { click: DATA_MENU },
      { click: { role: 'menuitem', name: 'Export' } },
      { click: { role: 'menuitem', name: 'Network to Image...' } },
      { waitFor: { testid: 'export-network-to-image-dialog' } },
    ],
    capture: { role: 'dialog', name: 'Export Network To Image' },
    sources: ['src/features/ToolBar/DataMenu/ExportNetworkToImage/**'],
  },
  {
    id: 'cell-view',
    alt: 'The U-2 OS cell map in Cell View: cell components drawn as nested circles',
    viewport: { width: 1280, height: 800 },
    steps: [
      {
        // The U-2 OS Multi-scale Integrated Cell Map (NDEx a5bf5dc8-…, the
        // test fixture renamed without its "DEV+TEST" suffix): a real
        // 276-system hierarchy with one interaction type, so Cell View is
        // offered.
        importNetwork: U2OS_CELL_MAP,
        expectText: 'U-2 OS Multi-scale Integrated Cell Map',
      },
      // The Sub Network Viewer opens empty ("Please select a subsystem");
      // close it so Cell View gets the width.
      { click: { testid: 'side-panel-close-button' } },
      { click: { role: 'tab', name: 'Cell View' } },
      { waitFor: { testid: 'circle-packing-svg' } },
    ],
    sources: [
      'src/features/HierarchyViewer/components/CirclePackingLayout/**',
      'src/features/HierarchyViewer/components/MainPanel.tsx',
    ],
  },
  {
    id: 'sub-network-viewer',
    alt: 'The Sub Network Viewer showing the interactions of the Cytochrome complex, selected in Cell View',
    viewport: { width: 1400, height: 800 },
    steps: [
      {
        importNetwork: U2OS_CELL_MAP,
        expectText: 'U-2 OS Multi-scale Integrated Cell Map',
      },
      { click: { role: 'tab', name: 'Cell View' } },
      { waitFor: { testid: 'circle-packing-svg' } },
      // Cytochrome complex, 16 proteins. Its interactions load from the
      // network the hierarchy names (idekerlab.ndexbio.org), so the capture
      // needs the network.
      { selectNodes: ['45756'] },
      { waitFor: { testid: 'subnetwork-panel' } },
    ],
    sources: [
      'src/features/HierarchyViewer/components/SubNetworkPanel.tsx',
      'src/features/HierarchyViewer/components/MainPanel.tsx',
    ],
  },
  {
    id: 'continuous-shape',
    alt: 'A continuous mapping of gal1RGexp onto Shape: handles on a track, each with a shape and a threshold',
    viewport: { width: 1280, height: 900 },
    steps: [
      { importNetwork: GAL_NETWORK, expectText: GAL_NAME },
      { click: { testid: 'network-browser-panel-style-tab' } },
      { click: { testid: 'vizmapper-nodes-tab' } },
      { click: styleBox('Shape', 1) },
      { waitFor: { testid: 'mapping-form-popover' } },
      { click: { testid: 'mapping-form-column-select' } },
      { click: { role: 'option', name: 'gal1RGexp' } },
      { click: { testid: 'mapping-form-type-select' } },
      { click: { role: 'option', name: 'continuous' } },
      { wait: 500 },
    ],
    // The popover's test id is on its full-window root; crop to the form.
    capture: {
      selector: '[data-testid="mapping-form-popover"] .MuiPaper-root',
    },
    sources: [
      'src/features/Vizmapper/Forms/MappingForm/ContinuousMappingForm/ContinuousDiscreteMappingForm.tsx',
    ],
  },
  {
    id: 'annotations-view',
    alt: 'A pathway with annotations: a title, a membrane and a nucleus drawn behind the nodes, and a note with an arrow to RAF1',
    viewport: { width: 1280, height: 800 },
    steps: [{ importNetwork: ANNOTATED_NETWORK, expectText: ANNOTATED_NAME }],
    capture: { testid: 'cyjs-renderer' },
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'annotation-panel',
    alt: 'The ANNOTATIONS tab listing the foreground and background layers, with the Drug target note selected in the tab and on the canvas',
    viewport: { width: 1280, height: 800 },
    steps: [
      { importNetwork: ANNOTATED_NETWORK, expectText: ANNOTATED_NAME },
      { click: { testid: 'network-browser-panel-annotations-tab' } },
      { waitFor: { testid: 'annotation-panel' } },
      { click: DRUG_TARGET_ROW },
      { waitFor: { testid: 'annotation-edit-overlay' } },
    ],
    sources: [
      'src/features/AnnotationPanel/**',
      'src/features/NetworkPanel/CyjsRenderer/annotations/annotationEditor.ts',
    ],
  },
]

/** One image of a sequence, taken after its steps run. */
export interface SequenceFrame {
  readonly id: string
  /** Alt text, also shown under the image. */
  readonly alt: string
  /** The list item (1-based) this image illustrates, and the ones after it up
   * to the next frame. */
  readonly step: number
  /** Run before the capture, after the previous frame's steps. */
  readonly steps: readonly ScreenshotStep[]
  /** Elements to ring: what the reader acts on in this step. */
  readonly highlight?: readonly ScreenshotTarget[]
  /** The element to crop to; the whole viewport when absent. */
  readonly capture?: ScreenshotTarget
}

/**
 * Images of a procedure, captured in one run of the app: each frame continues
 * from the state the previous one left.
 */
export interface ScreenshotSequence {
  readonly id: string
  /** The page section the sequence illustrates, shown above the images. */
  readonly title: string
  readonly viewport: { readonly width: number; readonly height: number }
  readonly frames: readonly SequenceFrame[]
  /** As ScreenshotRecipe.sources. */
  readonly sources: readonly string[]
}

const JOIN_DIALOG = { role: 'dialog', name: 'Edit Column Definitions' } as const
/** Network from File's dialog for a table: the same title as JOIN_DIALOG. */
const CREATE_DIALOG = JOIN_DIALOG
const MERGE_DIALOG = { role: 'dialog', name: 'Advanced Network Merge' } as const
/** A swatch of the color picker's Swatches tab. */
const SWATCH = (hex: string): string =>
  `[data-testid="visual-property-value-picker-popover"] [title="${hex}"]`
/** The value box of one row of a discrete mapping. */
const DISCRETE_VALUE = (value: string): ScreenshotTarget => ({
  selector: `[data-testid="mapping-form-popover"] tr:has([data-testid="discrete-mapping-checkbox-${value}"]) td >> nth=2 >> div >> nth=0`,
})
const CURRENT_PALETTE =
  '[data-testid="mapping-form-popover"] span:text-is("Current Palette:") + button'
const BYPASS_VALUE =
  '[data-testid="bypass-form-popover"] :text("Apply the bypass value") + *'
const HSF1_NETWORK = 'src/assets/networks/hsf1-neighborhood.cx2'
const HSF1_NAME = 'HSF1 neighborhood'
/** A style tile in the Workspace Styles section of the Styles dialog. */
const WORKSPACE_STYLE_TILE = '[data-testid^="style-picker-library-"]'
/** Written by fixtures/make-egfr-images.mjs. */
const EGFR_IMAGES_NETWORK =
  'src/features/Manual/screenshots/fixtures/egfr-images.cx2'
const EGFR_IMAGES_NAME = 'EGFR to ERK'
/** Nine galFiltered nodes with expression columns and no custom graphics. */
const GAL_EXPRESSION_NETWORK =
  'src/features/Manual/screenshots/fixtures/gal-expression.cx2'
const GAL_EXPRESSION_NAME = 'Galactose expression'
/** The fixture loaded and the NODES tab of the STYLE tab open. */
const OPEN_NODE_STYLE: readonly ScreenshotStep[] = [
  { importNetwork: GAL_EXPRESSION_NETWORK, expectText: GAL_EXPRESSION_NAME },
  // The first fit runs before the 80px node size applies and clips the ends.
  { click: { testid: 'fit-button' } },
  { wait: 1000 },
  { click: { testid: 'network-browser-panel-style-tab' } },
  { click: { testid: 'vizmapper-nodes-tab' } },
]
/** The Custom Graphics dialog. */
const GRAPHIC_DIALOG = {
  selector: '[role="dialog"]:has-text("Custom Graphics")',
} as const
// Exact button text: a role name matches "Next Result" of the search box too.
const NEXT = { selector: '[role="dialog"] button:text-is("Next")' } as const
const CONFIRM = {
  selector: '[role="dialog"] button:text-is("Confirm")',
} as const
const GRAPHIC_KIND = (kind: string): ScreenshotTarget => ({
  testid: `custom-graphic-kind-${kind}`,
})
/** A column in the Available Attributes list: "<n>. <column>". */
const AVAILABLE_COLUMN = (column: string): ScreenshotTarget => ({
  selector: `[role="dialog"] li >> text=/^\\d+\\. ${column}$/`,
})
const MOVE_TO_SELECTED = {
  selector: '[aria-label="Move selected to Selected Attributes"] button',
} as const
/** In the open wizard: the chart's columns moved to Selected Attributes. */
const PICK_CHART_COLUMNS: readonly ScreenshotStep[] = [
  { click: AVAILABLE_COLUMN('gal1RGexp') },
  { click: AVAILABLE_COLUMN('gal4RGexp') },
  { click: AVAILABLE_COLUMN('gal80Rexp') },
  { click: MOVE_TO_SELECTED },
]
/** The Colors step's palette button: "Select Color Palette", then its name. */
const PALETTE_BUTTON = {
  selector: '[role="dialog"] button:has-text("Palette")',
} as const
/** In the Colors step: a palette, so the chart is not all gray. */
const PICK_PALETTE: readonly ScreenshotStep[] = [
  { click: PALETTE_BUTTON },
  { click: { testid: 'palette-category-tab-viridis' } },
  { click: { testid: 'palette-card-Viridis1' } },
  { wait: 500 },
]
/** From the open wizard's first step to its last, Properties. */
const MAKE_CHART = (kind: string): readonly ScreenshotStep[] => [
  { click: GRAPHIC_KIND(kind) },
  { click: NEXT },
  ...PICK_CHART_COLUMNS,
  { click: NEXT },
  ...PICK_PALETTE,
  { click: NEXT },
]
/** A bar chart of the three expression columns in Image/Chart 1. */
const ADD_BAR_CHART: readonly ScreenshotStep[] = [
  { click: styleBox('Image/Chart 1', 0) },
  { waitFor: GRAPHIC_KIND('bar') },
  ...MAKE_CHART('bar'),
  { click: CONFIRM },
  { wait: 1000 },
]
/** The sources every Custom Graphics sequence shows. */
const CUSTOM_GRAPHICS_SOURCES = [
  'src/features/Vizmapper/CustomGraphicsSection.tsx',
  'src/features/Vizmapper/VisualPropertyRender/CustomGraphics/**',
]

// Points on the annotated pathway, in pixels from the renderer's top-left
// corner at a 1280×800 viewport. The note spans x 461-629, y 274-316 there.
const RENDERER = { testid: 'cyjs-renderer' } as const
/** The "Drug target" note, clear of the arrow that starts on it. */
const AT_NOTE = { x: 515, y: 292 } as const
/** The "MAPK signalling" title. */
const AT_TITLE = { x: 417, y: 113 } as const
/** The Nucleus ellipse (background), left of the ELK1 node. */
const AT_NUCLEUS = { x: 175, y: 392 } as const
/** The Membrane box (background), above the EGFR node. */
const AT_MEMBRANE = { x: 224, y: 155 } as const
/** Empty canvas below the network, left of the floating toolbar. */
const AT_EMPTY = { x: 300, y: 520 } as const
/** Rows of the fixture's other annotations in the ANNOTATIONS tab. */
const TITLE_ROW = {
  testid: 'annotation-row-a1c2e3f4-0003-4a5b-8c6d-7e8f9a0b1c23',
} as const
const FOREGROUND_TREE = {
  selector: '[data-testid="annotation-layer-foreground"] [role="tree"]',
} as const
const ANNOTATIONS_TAB = {
  testid: 'network-browser-panel-annotations-tab',
} as const
const OPEN_ANNOTATED: readonly ScreenshotStep[] = [
  { importNetwork: ANNOTATED_NETWORK, expectText: ANNOTATED_NAME },
]
const OPEN_ANNOTATIONS_TAB: readonly ScreenshotStep[] = [
  ...OPEN_ANNOTATED,
  { click: ANNOTATIONS_TAB },
  { waitFor: { testid: 'annotation-panel' } },
]
const ANNOTATION_MENU = {
  selector: '[data-testid="annotation-context-menu"] .MuiPaper-root',
} as const
const EDIT_MENU = { testid: 'toolbar-edit-menu-menu-button' } as const
const UNDO_ITEM = { role: 'menuitem', name: 'Undo' } as const
const ANNOTATION_PANEL_SOURCES = [
  'src/features/AnnotationPanel/**',
  'src/data/edit/annotationEdits.ts',
]

export const SCREENSHOT_SEQUENCES: readonly ScreenshotSequence[] = [
  {
    id: 'import-table',
    title: 'Import Data Table Files',
    // The import dialog is at least 1000px tall; the viewport fits it.
    viewport: { width: 1280, height: 1100 },
    frames: [
      {
        id: 'table-button',
        alt: 'The Import table from file button in the table toolbar',
        step: 2,
        steps: [{ importNetwork: GAL_NETWORK, expectText: GAL_NAME }],
        highlight: [{ testid: 'import-table-button' }],
      },
      {
        id: 'upload',
        alt: 'The Upload Tabular Data File window',
        step: 3,
        steps: [
          { click: { testid: 'import-table-button' } },
          { waitFor: { testid: 'join-table-upload-dropzone' } },
        ],
        highlight: [{ testid: 'join-table-upload-browse-button' }],
        capture: { role: 'dialog', name: 'Upload Tabular Data File' },
      },
      {
        id: 'column-definitions',
        alt: 'The Edit Column Definitions window with a preview of the file',
        step: 4,
        steps: [
          {
            upload:
              'src/features/Manual/screenshots/fixtures/gal-annotations.csv',
            into: { testid: 'join-table-upload-dropzone' },
          },
          { waitFor: JOIN_DIALOG },
        ],
        capture: JOIN_DIALOG,
      },
      {
        id: 'import-as',
        alt: 'The Import data as choice: node or edge table columns',
        step: 5,
        steps: [],
        highlight: [
          { role: 'button', name: 'Node table columns' },
          { role: 'button', name: 'Edge table columns' },
        ],
        capture: JOIN_DIALOG,
      },
      {
        id: 'network-key',
        alt: 'The Key Column for Network list, open',
        step: 6,
        steps: [
          { click: { role: 'combobox', name: 'Key column for network' } },
        ],
        highlight: [{ role: 'option', name: 'name' }],
        // The list and popovers open inside the dialog's bounds.
        capture: JOIN_DIALOG,
      },
      {
        id: 'case-sensitive',
        alt: 'The Case sensitive key values checkbox',
        step: 7,
        steps: [
          { click: { role: 'option', name: 'name' } },
          { waitFor: JOIN_DIALOG },
        ],
        highlight: [{ text: 'Case sensitive key values' }],
        capture: JOIN_DIALOG,
      },
      {
        id: 'key-header',
        alt: 'The header of the file column name',
        step: 8,
        steps: [],
        highlight: [{ role: 'button', name: 'Edit column name' }],
        capture: JOIN_DIALOG,
      },
      {
        id: 'key-meaning',
        alt: 'The Meaning buttons of a file column, with the key button ringed',
        step: 9,
        steps: [{ click: { role: 'button', name: 'Edit column name' } }],
        highlight: [{ label: 'Key' }],
        // The list and popovers open inside the dialog's bounds.
        capture: JOIN_DIALOG,
      },
      {
        id: 'other-columns',
        alt: 'The Meaning and Data Type options of another file column',
        step: 10,
        steps: [
          { click: { label: 'Key' } },
          { press: 'Escape' },
          { click: { role: 'button', name: 'Edit column localization' } },
        ],
        highlight: [{ label: 'Attribute' }, { label: 'Not imported' }],
        // The list and popovers open inside the dialog's bounds.
        capture: JOIN_DIALOG,
      },
      {
        id: 'preview',
        alt: 'The preview, with the rows that match the network in bold',
        step: 12,
        steps: [{ press: 'Escape' }],
        highlight: [{ text: 'rows will be joined to the table' }],
        capture: JOIN_DIALOG,
      },
      {
        id: 'confirm',
        alt: 'The Confirm button',
        step: 13,
        steps: [],
        highlight: [{ testid: 'table-column-append-confirm-button' }],
        capture: JOIN_DIALOG,
      },
    ],
    sources: [
      'src/features/TableDataLoader/components/JoinTableToNetwork/**',
      'src/features/TableDataLoader/components/previewTableParts.tsx',
      'src/features/TableBrowser/components/TableToolbar.tsx',
    ],
  },
  {
    id: 'network-from-table',
    title: 'Import a Network from a Table',
    // Wide enough for the preview's six columns without scrolling.
    viewport: { width: 1600, height: 900 },
    frames: [
      {
        id: 'menu',
        alt: 'Data → Import → Network from File... in the menu bar',
        step: 1,
        steps: [
          { click: DATA_MENU },
          { click: { role: 'menuitem', name: 'Import' } },
        ],
        highlight: [{ role: 'menuitem', name: 'Network from File...' }],
      },
      {
        id: 'upload',
        alt: 'The Upload network file window',
        step: 2,
        steps: [
          { click: { role: 'menuitem', name: 'Network from File...' } },
          { waitFor: { testid: 'file-upload-dropzone' } },
        ],
        highlight: [{ testid: 'file-upload-browse-button' }],
        capture: { role: 'dialog', name: 'Upload network file' },
      },
      {
        id: 'column-definitions',
        alt: 'The Edit Column Definitions window with a preview of the table',
        step: 3,
        steps: [
          {
            upload: 'test/fixtures/tables/table-data-from-cy-tutorial.csv',
            into: { testid: 'file-upload-dropzone' },
          },
          { waitFor: { testid: 'create-network-from-table-modal' } },
        ],
        highlight: [{ testid: 'create-network-from-table-name-input' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'source',
        alt: 'The Meaning buttons of the source column, with Source node ringed',
        step: 4,
        steps: [{ click: { role: 'button', name: 'Edit column source' } }],
        highlight: [{ label: 'Source node' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'target',
        alt: 'The Meaning buttons of the target column, with Target node ringed',
        step: 5,
        steps: [
          { click: { label: 'Source node' } },
          { press: 'Escape' },
          { click: { role: 'button', name: 'Edit column target' } },
        ],
        highlight: [{ label: 'Target node' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'interaction',
        alt: 'The Meaning buttons of the interaction column, with Interaction type ringed',
        step: 6,
        steps: [
          { click: { label: 'Target node' } },
          { press: 'Escape' },
          { click: { role: 'button', name: 'Edit column interaction' } },
        ],
        highlight: [{ label: 'Interaction type' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'other-columns',
        alt: 'The Meaning and Data Type options of another column',
        step: 7,
        steps: [
          { click: { label: 'Interaction type' } },
          { press: 'Escape' },
          { click: { role: 'button', name: 'Edit column symbol' } },
        ],
        highlight: [{ label: 'Not imported' }, { label: 'Interaction type' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'preview',
        alt: 'The preview with source, target and interaction columns set',
        step: 8,
        steps: [{ press: 'Escape' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'confirm',
        alt: 'The Confirm button',
        step: 9,
        steps: [],
        highlight: [{ testid: 'table-column-assignment-confirm-button' }],
        capture: CREATE_DIALOG,
      },
      {
        id: 'result',
        alt: 'The new network in the workspace and the network view',
        step: 10,
        steps: [
          { click: { testid: 'table-column-assignment-confirm-button' } },
          { waitFor: { text: 'table-data-from-cy-tutorial' } },
          { waitFor: { testid: 'cyjs-renderer' } },
          { wait: 2000 },
        ],
      },
    ],
    sources: [
      'src/features/ToolBar/FileUpload.tsx',
      'src/features/TableDataLoader/components/CreateNetworkFromTable/**',
      'src/features/TableDataLoader/components/previewTableParts.tsx',
    ],
  },
  {
    id: 'merge',
    title: 'Basic Operations',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'menu',
        alt: 'Tools → Merge Networks in the menu bar',
        step: 1,
        steps: [
          { importNetwork: GAL_NETWORK, expectText: GAL_NAME },
          { importNetwork: HSF1_NETWORK, expectText: HSF1_NAME },
          { click: { testid: 'toolbar-tools-menu-menu-button' } },
        ],
        highlight: [{ role: 'menuitem', name: 'Merge Networks' }],
      },
      {
        id: 'merge-type',
        alt: 'The merge type buttons: Union, Intersection and Difference',
        step: 2,
        steps: [
          { click: { role: 'menuitem', name: 'Merge Networks' } },
          { waitFor: { testid: 'merge-dialog-union-button' } },
        ],
        highlight: [{ role: 'group', name: 'Merge type' }],
        capture: MERGE_DIALOG,
      },
      {
        id: 'name',
        alt: 'The Merged Network Name box',
        step: 3,
        steps: [],
        highlight: [{ role: 'textbox', name: 'Merged Network Name:' }],
        capture: MERGE_DIALOG,
      },
      {
        id: 'add',
        alt: 'A network selected in Available Networks, and the right arrow',
        step: 4,
        steps: [{ click: { role: 'button', name: GAL_NAME } }],
        highlight: [{ role: 'button', name: 'Add to Networks to Merge' }],
        capture: MERGE_DIALOG,
      },
      {
        id: 'order',
        alt: 'Both networks in Networks to Merge, the first marked as the base network, and the up and down arrows',
        step: 5,
        steps: [
          { click: { role: 'button', name: 'Add to Networks to Merge' } },
          { click: { role: 'button', name: HSF1_NAME } },
          { click: { role: 'button', name: 'Add to Networks to Merge' } },
          { click: { role: 'button', name: GAL_NAME } },
        ],
        highlight: [
          { role: 'button', name: 'Move up' },
          { role: 'button', name: 'Move down' },
        ],
        capture: MERGE_DIALOG,
      },
      {
        id: 'merge-button',
        alt: 'The Merge button',
        step: 6,
        steps: [],
        highlight: [{ testid: 'merge-dialog-merge-button' }],
        capture: MERGE_DIALOG,
      },
      {
        id: 'result',
        alt: 'The merged network in the workspace and the network view',
        step: 7,
        steps: [
          { click: { testid: 'merge-dialog-merge-button' } },
          { waitFor: { text: 'Merged Network' } },
          { wait: 2000 },
        ],
      },
    ],
    sources: [
      'src/features/MergeNetworks/components/MergeDialog.tsx',
      'src/features/ToolBar/ToolsMenu/MergeNetwork.tsx',
    ],
  },
  {
    id: 'column-filter',
    title: 'Select Nodes with a Column Filter',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'tab',
        alt: 'The FILTER tab of the side panel',
        step: 1,
        steps: [{ importNetwork: GAL_NETWORK, expectText: GAL_NAME }],
        highlight: [{ role: 'tab', name: 'Filter' }],
      },
      {
        id: 'add',
        alt: 'The Add new condition button',
        step: 2,
        steps: [
          { click: { role: 'tab', name: 'Filter' } },
          { waitFor: { testid: 'filter-condition-root-add' } },
        ],
        highlight: [{ testid: 'filter-condition-root-add' }],
      },
      {
        id: 'column-filter',
        alt: 'The kinds of condition, with Column filter ringed',
        step: 3,
        steps: [{ click: { testid: 'filter-condition-root-add' } }],
        highlight: [{ testid: 'filter-condition-root-add-column' }],
      },
      {
        id: 'column',
        alt: 'The column list, with Node: Degree ringed',
        step: 4,
        steps: [
          { click: { testid: 'filter-condition-root-add-column' } },
          { click: { role: 'combobox', name: 'Column' } },
        ],
        highlight: [{ role: 'option', name: 'Node: Degree' }],
      },
      {
        id: 'range',
        alt: 'The range fields and slider of a number column',
        step: 5,
        steps: [{ click: { role: 'option', name: 'Node: Degree' } }],
        highlight: [
          { role: 'textbox', name: 'Lower bound' },
          { role: 'textbox', name: 'Upper bound' },
        ],
      },
      {
        id: 'selected',
        alt: 'The nodes with degree 3 or more selected, and the select and show choice',
        step: 6,
        steps: [
          { fill: { role: 'textbox', name: 'Lower bound' }, text: '3' },
          { press: 'Tab' },
        ],
        highlight: [{ role: 'radiogroup', name: 'Apply the filter by' }],
      },
      {
        id: 'apply',
        alt: 'Apply when filter changes, the Apply button and the result line',
        step: 7,
        steps: [],
        highlight: [{ testid: 'filter-apply-panel' }],
      },
    ],
    sources: [
      'src/features/Filter/FilterTab.tsx',
      'src/features/Filter/components/**',
    ],
  },
  {
    id: 'styles-tutorial',
    title: 'Creating a Basic Style with Discrete and Continuous Mappings',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'shape-default',
        alt: 'The Shape picker opened from the Default box, with the ellipse ringed',
        step: 1,
        steps: [
          { importNetwork: GAL_NETWORK, expectText: GAL_NAME },
          { click: { testid: 'network-browser-panel-style-tab' } },
          { click: { testid: 'vizmapper-nodes-tab' } },
          { click: styleBox('Shape', 0) },
        ],
        highlight: [{ testid: 'node-shape-picker-option-ellipse' }],
      },
      {
        id: 'fill-default',
        alt: 'The color picker opened from the Default box of Fill Color, with a light grey ringed',
        step: 2,
        steps: [
          { click: { testid: 'node-shape-picker-option-ellipse' } },
          { click: { testid: 'node-shape-picker-confirm-button' } },
          { click: styleBox('Fill Color', 0) },
          { click: { testid: 'color-picker-swatches-tab' } },
        ],
        highlight: [{ selector: SWATCH('#d2d2d2') }],
      },
      {
        id: 'stroke-mapping',
        alt: 'The mapping form of Stroke Color, with the Column list ringed',
        step: 3,
        steps: [
          { click: { selector: SWATCH('#d2d2d2') } },
          { click: { testid: 'color-picker-confirm-button' } },
          { click: { testid: 'vizmapper-edges-tab' } },
          { click: styleBox('Stroke Color', 1) },
          { waitFor: { testid: 'mapping-form-popover' } },
        ],
        highlight: [{ testid: 'mapping-form-column-select' }],
      },
      {
        id: 'discrete',
        alt: 'A discrete mapping on interaction, listing pp and pd',
        step: 4,
        steps: [
          { click: { testid: 'mapping-form-column-select' } },
          { click: { role: 'option', name: 'interaction' } },
          { click: { testid: 'mapping-form-type-select' } },
          { click: { role: 'option', name: 'discrete' } },
        ],
        highlight: [
          { testid: 'discrete-mapping-checkbox-pp' },
          { testid: 'discrete-mapping-delete-button-pd' },
        ],
      },
      {
        id: 'discrete-color',
        alt: 'The color picker of the pp value, with a dark blue ringed',
        step: 5,
        steps: [
          { click: DISCRETE_VALUE('pp') },
          { click: { testid: 'color-picker-swatches-tab' } },
        ],
        highlight: [{ selector: SWATCH('#0b00a8') }],
      },
      {
        id: 'fill-mapping',
        alt: 'The mapping form of Fill Color on the Nodes tab, with the Column list ringed',
        step: 6,
        steps: [
          { click: { selector: SWATCH('#0b00a8') } },
          { click: { testid: 'color-picker-confirm-button' } },
          { click: DISCRETE_VALUE('pd') },
          { click: { testid: 'color-picker-swatches-tab' } },
          { click: { selector: SWATCH('#00a800') } },
          { click: { testid: 'color-picker-confirm-button' } },
          { click: { testid: 'mapping-form-close-button' } },
          { click: { testid: 'vizmapper-nodes-tab' } },
          { click: styleBox('Fill Color', 1) },
          { waitFor: { testid: 'mapping-form-popover' } },
        ],
        highlight: [{ testid: 'mapping-form-column-select' }],
      },
      {
        id: 'continuous',
        alt: 'A continuous mapping on gal1RGexp, with its gradient',
        step: 7,
        steps: [
          { click: { testid: 'mapping-form-column-select' } },
          { click: { role: 'option', name: 'gal1RGexp' } },
          { click: { testid: 'mapping-form-type-select' } },
          { click: { role: 'option', name: 'continuous' } },
        ],
        highlight: [{ testid: 'mapping-form-type-select' }],
      },
      {
        id: 'palette',
        alt: 'The Set Palette window on the diverging palettes',
        step: 8,
        steps: [
          { click: { selector: CURRENT_PALETTE } },
          { click: { testid: 'palette-category-tab-diverging' } },
        ],
        highlight: [{ label: 'Diverging 1' }],
      },
      {
        id: 'select-node',
        alt: 'One node selected in the network view',
        step: 9,
        steps: [
          { click: { label: 'Diverging 1' } },
          { click: { role: 'button', name: 'Confirm' } },
          { click: { testid: 'mapping-form-close-button' } },
          { selectNodes: ['7998'] },
        ],
      },
      {
        id: 'bypass',
        alt: 'The Bypass form of Fill Color for the selected node',
        step: 10,
        steps: [
          { click: styleBox('Fill Color', 2) },
          { waitFor: { testid: 'bypass-form-popover' } },
        ],
        highlight: [{ selector: BYPASS_VALUE }],
      },
    ],
    sources: [
      'src/features/Vizmapper/index.tsx',
      'src/features/Vizmapper/Forms/**',
      'src/features/Vizmapper/PalettePicker/**',
      'src/features/Vizmapper/VisualPropertyRender/Color.tsx',
      'src/features/Vizmapper/VisualPropertyRender/NodeShape.tsx',
    ],
  },
  {
    id: 'general-style',
    title: 'Copy a General Style to Two Networks',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'open-picker',
        alt: 'The STYLE tab, with the active style name above the NODES tab ringed',
        step: 1,
        steps: [
          { importNetwork: HSF1_NETWORK, expectText: HSF1_NAME },
          { importNetwork: GAL_NETWORK, expectText: GAL_NAME },
          { click: { testid: 'network-browser-panel-style-tab' } },
        ],
        highlight: [{ testid: 'style-manager-picker-button' }],
      },
      {
        id: 'pick-preset',
        alt: 'The Styles dialog, with Dark ringed under General Styles',
        step: 2,
        steps: [
          { click: { testid: 'style-manager-picker-button' } },
          { waitFor: { testid: 'style-picker-dialog' } },
          { hover: { testid: 'style-picker-preset-preset-dark' } },
        ],
        highlight: [{ testid: 'style-picker-preset-preset-dark' }],
      },
      {
        id: 'preset-applied',
        alt: 'The network drawn with its copy of Dark, now the active style',
        step: 3,
        steps: [
          { click: { testid: 'style-picker-preset-preset-dark' } },
          { wait: 1000 },
        ],
        highlight: [{ testid: 'style-manager-picker-button' }],
      },
      {
        id: 'save-menu',
        alt: 'The style menu, with Save Style to Workspace ringed',
        step: 4,
        steps: [{ click: { testid: 'style-manager-menu-button' } }],
        highlight: [{ testid: 'style-manager-save-to-library-menu-item' }],
      },
      {
        id: 'save-name',
        alt: 'The Save Style to Workspace dialog, with Save ringed',
        step: 5,
        steps: [
          { click: { testid: 'style-manager-save-to-library-menu-item' } },
          { waitFor: { testid: 'style-name-dialog' } },
        ],
        highlight: [{ testid: 'style-name-confirm-button' }],
      },
      {
        id: 'second-network',
        alt: 'The WORKSPACE tab, with the HSF1 neighborhood network ringed',
        step: 6,
        steps: [
          { click: { testid: 'style-name-confirm-button' } },
          { click: { testid: 'network-browser-panel-workspace-tab' } },
        ],
        highlight: [{ text: HSF1_NAME }],
      },
      {
        id: 'pick-workspace-style',
        alt: 'The Styles dialog of the second network, with Dark ringed under Workspace Styles',
        step: 7,
        steps: [
          { click: { text: HSF1_NAME } },
          { wait: 1500 },
          { click: { testid: 'network-browser-panel-style-tab' } },
          { click: { testid: 'style-manager-picker-button' } },
          { waitFor: { testid: 'style-picker-section-library' } },
          { hover: { selector: WORKSPACE_STYLE_TILE } },
        ],
        highlight: [{ selector: WORKSPACE_STYLE_TILE }],
      },
      {
        id: 'second-applied',
        alt: 'The HSF1 neighborhood network drawn with its own copy of Dark',
        step: 8,
        steps: [{ click: { selector: WORKSPACE_STYLE_TILE } }, { wait: 1000 }],
        highlight: [{ testid: 'style-manager-picker-button' }],
      },
    ],
    sources: [
      'src/features/Vizmapper/StyleManager/**',
      'src/models/VisualStyleModel/impl/presetVisualStyles.ts',
    ],
  },
  {
    id: 'node-images',
    title: 'Images',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'image-column',
        alt: 'The node table, whose image column holds base64 image data',
        step: 1,
        steps: [
          { importNetwork: EGFR_IMAGES_NETWORK, expectText: EGFR_IMAGES_NAME },
        ],
      },
      {
        id: 'mapping-box',
        alt: 'The NODES tab of the STYLE tab, with the Mapping box of Image/Chart 1 ringed',
        step: 2,
        steps: [
          { click: { testid: 'network-browser-panel-style-tab' } },
          { click: { testid: 'vizmapper-nodes-tab' } },
          { hover: styleBox('Image/Chart 1', 1) },
        ],
        highlight: [styleBox('Image/Chart 1', 1)],
      },
      {
        id: 'passthrough',
        alt: 'The mapping form of Image/Chart 1: column image, mapping type passthrough',
        step: 3,
        steps: [
          { click: styleBox('Image/Chart 1', 1) },
          { waitFor: { testid: 'mapping-form-popover' } },
          { click: { testid: 'mapping-form-column-select' } },
          { click: { role: 'option', name: 'image' } },
          { click: { testid: 'mapping-form-type-select' } },
          { click: { role: 'option', name: 'passthrough' } },
        ],
        highlight: [
          { testid: 'mapping-form-column-select' },
          { testid: 'mapping-form-type-select' },
        ],
      },
      {
        id: 'result',
        alt: 'Each node of the EGFR to ERK chain drawn with its own icon',
        step: 4,
        steps: [
          { click: { testid: 'mapping-form-close-button' } },
          { wait: 1000 },
        ],
      },
    ],
    sources: [
      'src/features/Vizmapper/Forms/MappingForm/**',
      'src/models/VisualStyleModel/impl/imageSourceImpl.ts',
      'src/features/Manual/screenshots/fixtures/make-egfr-images.mjs',
    ],
  },
  {
    id: 'embed-network',
    title: 'Using the Embed Dialog',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'embed-button',
        alt: 'The Embed button ringed in the bottom-right toolbar of the network view',
        step: 1,
        steps: [
          {
            mockNdexNetwork: {
              uuid: '9a8f5326-aa6e-11ea-aaef-0ac135e8bacf',
              name: GAL_NAME,
              file: GAL_NETWORK,
            },
          },
          {
            goto: '/0/networks/9a8f5326-aa6e-11ea-aaef-0ac135e8bacf',
            waitFor: { testid: 'embed-network-button' },
          },
        ],
        highlight: [{ testid: 'embed-network-button' }],
      },
      {
        id: 'output-format',
        alt: 'The Embed Network dialog with a live preview on the left and the Iframe and URL format buttons ringed',
        step: 2,
        steps: [
          { click: { testid: 'embed-network-button' } },
          { waitFor: { testid: 'embed-network-dialog' } },
          {
            inFrame: 'embed-live-preview',
            waitFor: { testid: 'embed-network-name' },
          },
          { wait: 1500 },
        ],
        highlight: [
          { testid: 'embed-format-iframe' },
          { testid: 'embed-format-url' },
        ],
        capture: {
          selector: '[data-testid="embed-network-dialog"] [role="dialog"]',
        },
      },
      {
        id: 'frame-size',
        alt: 'The Frame size presets in the Embed Network dialog ringed',
        step: 3,
        steps: [],
        highlight: [
          { testid: 'embed-size-small' },
          { testid: 'embed-size-custom' },
        ],
        capture: {
          selector: '[data-testid="embed-network-dialog"] [role="dialog"]',
        },
      },
      {
        id: 'copy-code',
        alt: 'The Copy Embed Code and Open Preview in New Tab buttons ringed',
        step: 4,
        steps: [],
        highlight: [
          { testid: 'embed-copy-code-button' },
          { testid: 'embed-preview-link' },
        ],
        capture: {
          selector: '[data-testid="embed-network-dialog"] [role="dialog"]',
        },
      },
      {
        id: 'embed-viewer',
        alt: 'The network shown in read-only embed mode with the Open in Cytoscape Web button ringed',
        step: 5,
        steps: [
          {
            goto: '/embed/9a8f5326-aa6e-11ea-aaef-0ac135e8bacf',
            waitFor: { testid: 'embed-network-name' },
          },
          { wait: 1500 },
        ],
        highlight: [{ testid: 'embed-link-out' }],
      },
    ],
    sources: [
      'src/features/FloatingToolBar/EmbedNetworkButton.tsx',
      'src/features/Embed/EmbedNetworkDialog.tsx',
      'src/features/Embed/embedSnippet.ts',
      'src/features/Embed/EmbedViewer.tsx',
      'src/features/Embed/EmbedToolbar.tsx',
    ],
  },
  {
    id: 'add-annotation',
    title: 'Add an Annotation',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'menu',
        alt: 'The Add annotation menu open above the network toolbar: Text, Bounded Text, Shape, Image and Arrow',
        step: 1,
        steps: [
          { importNetwork: ANNOTATED_NETWORK, expectText: ANNOTATED_NAME },
          { click: { testid: 'add-annotation-button' } },
          { waitFor: { testid: 'add-annotation-Shape' } },
        ],
        highlight: [{ testid: 'add-annotation-Shape' }],
      },
      {
        id: 'place',
        alt: 'The prompt over the canvas: New Shape, click to place it, or drag to draw its size',
        step: 2,
        steps: [
          { click: { testid: 'add-annotation-Shape' } },
          { waitFor: { testid: 'annotation-create-hint' } },
        ],
        highlight: [{ testid: 'annotation-create-hint' }],
      },
      {
        id: 'properties',
        alt: 'The new shape selected on the canvas, with its properties panel open',
        step: 3,
        steps: [
          // Empty canvas between the rows, left of the note: the properties
          // panel opens at the top right and does not cover it.
          { click: { testid: 'cyjs-renderer' }, position: { x: 230, y: 250 } },
          { waitFor: { testid: 'annotation-properties' } },
        ],
        highlight: [{ testid: 'annotation-properties' }],
      },
    ],
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'annotations-tab-select',
    title: 'Select and Rename in the Annotations Tab',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'open',
        alt: 'The ANNOTATIONS tab, ringed, listing the Foreground Layer and the Background Layer',
        step: 1,
        steps: OPEN_ANNOTATIONS_TAB,
        highlight: [ANNOTATIONS_TAB],
      },
      {
        id: 'select',
        alt: 'The Drug target row selected, and the note selected in the network view',
        step: 2,
        steps: [{ click: DRUG_TARGET_ROW }],
        highlight: [DRUG_TARGET_ROW],
      },
      {
        id: 'add',
        alt: 'The MAPK signalling and Drug target rows both selected after a Shift-click',
        step: 3,
        steps: [{ click: TITLE_ROW, modifiers: ['Shift'] }],
        highlight: [FOREGROUND_TREE],
      },
      {
        id: 'rename',
        alt: 'The Drug target row turned into a name field',
        step: 4,
        steps: [
          { click: DRUG_TARGET_ROW, clickCount: 2 },
          { waitFor: { testid: 'annotation-rename-input' } },
          { fill: { testid: 'annotation-rename-input' }, text: 'RAF note' },
        ],
        highlight: [{ testid: 'annotation-rename-input' }],
      },
      {
        id: 'renamed',
        alt: 'The row now named RAF note',
        step: 5,
        steps: [{ press: 'Enter' }],
        highlight: [DRUG_TARGET_ROW],
      },
    ],
    sources: ANNOTATION_PANEL_SOURCES,
  },
  {
    id: 'annotations-tab-group',
    title: 'Group and Ungroup',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The MAPK signalling and Drug target rows selected in the Foreground Layer',
        step: 1,
        steps: [
          ...OPEN_ANNOTATIONS_TAB,
          { click: TITLE_ROW },
          { click: DRUG_TARGET_ROW, modifiers: ['Shift'] },
        ],
        highlight: [FOREGROUND_TREE],
      },
      {
        id: 'group-button',
        alt: 'The Group button ringed',
        step: 2,
        steps: [],
        highlight: [{ testid: 'annotation-group' }],
      },
      {
        id: 'grouped',
        alt: 'A Group 1 row with MAPK signalling and Drug target listed under it',
        step: 3,
        steps: [{ click: { testid: 'annotation-group' } }],
        highlight: [FOREGROUND_TREE],
      },
      {
        id: 'ungroup-button',
        alt: 'The group selected and the Ungroup button ringed',
        step: 4,
        steps: [],
        highlight: [{ testid: 'annotation-ungroup' }],
      },
    ],
    sources: ANNOTATION_PANEL_SOURCES,
  },
  {
    id: 'annotations-tab-arrange',
    title: 'Reorder, Move and Remove in the Annotations Tab',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The Drug target row selected, second in the Foreground Layer',
        step: 1,
        steps: [...OPEN_ANNOTATIONS_TAB, { click: DRUG_TARGET_ROW }],
        highlight: [DRUG_TARGET_ROW],
      },
      {
        id: 'arrows',
        alt: 'The up and down arrows beside the Foreground Layer title ringed',
        step: 2,
        steps: [],
        highlight: [
          { testid: 'annotation-forward-foreground' },
          { testid: 'annotation-backward-foreground' },
        ],
      },
      {
        id: 'push',
        alt: 'Drug target now first in the Foreground Layer, and the Push to Background button ringed',
        step: 3,
        steps: [{ click: { testid: 'annotation-forward-foreground' } }],
        highlight: [{ testid: 'annotation-push-background' }],
      },
      {
        id: 'remove',
        alt: 'Drug target now in the Background Layer, and the Remove button ringed',
        step: 4,
        steps: [{ click: { testid: 'annotation-push-background' } }],
        highlight: [{ testid: 'annotation-remove' }],
      },
      {
        id: 'undo',
        alt: 'Drug target gone from both lists, and Undo ringed in the Edit menu',
        step: 5,
        steps: [
          { click: { testid: 'annotation-remove' } },
          { click: EDIT_MENU },
          { waitFor: UNDO_ITEM },
        ],
        highlight: [UNDO_ITEM],
      },
    ],
    sources: ANNOTATION_PANEL_SOURCES,
  },
  {
    id: 'select-annotations',
    title: 'Select Annotations',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'click',
        alt: 'The Drug target note selected: handles around it and, at the top left, the note listing the gestures',
        step: 1,
        steps: [
          ...OPEN_ANNOTATED,
          { click: RENDERER, position: AT_NOTE },
          { waitFor: { testid: 'annotation-selection-hint' } },
        ],
        highlight: [{ testid: 'annotation-selection-hint' }],
      },
      {
        id: 'shift-click',
        alt: 'The note and the MAPK signalling title selected together',
        step: 2,
        steps: [{ click: RENDERER, position: AT_TITLE, modifiers: ['Shift'] }],
      },
      {
        id: 'rectangle',
        alt: 'The title, the note, the Membrane box and the nodes of the top row selected by a Shift-drag',
        step: 3,
        steps: [
          { click: RENDERER, position: AT_EMPTY },
          {
            drag: RENDERER,
            from: { x: 120, y: 40 },
            to: { x: 660, y: 340 },
            modifiers: ['Shift'],
          },
        ],
      },
      {
        id: 'deselect',
        alt: 'Nothing selected after a click on empty canvas',
        step: 4,
        steps: [{ click: RENDERER, position: AT_EMPTY }],
      },
    ],
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'move-annotation',
    title: 'Move, Resize and Rotate',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The Drug target note selected, with its handles',
        step: 1,
        steps: [...OPEN_ANNOTATED, { click: RENDERER, position: AT_NOTE }],
      },
      {
        id: 'move',
        alt: 'The note dragged up and to the left; its arrow still points at RAF1',
        step: 2,
        steps: [
          {
            drag: RENDERER,
            from: AT_NOTE,
            to: { x: AT_NOTE.x - 65, y: AT_NOTE.y - 40 },
          },
        ],
      },
      {
        id: 'resize',
        alt: 'The note made larger by dragging its bottom-right handle',
        step: 3,
        steps: [
          {
            drag: RENDERER,
            // The bottom-right handle of the moved note (x 396-564, y 234-276).
            from: { x: 564, y: 276 },
            to: { x: 614, y: 306 },
          },
        ],
      },
      {
        id: 'rotate',
        alt: 'The note turned by dragging the round handle above it',
        step: 4,
        steps: [
          {
            drag: RENDERER,
            // The round handle, 24 pixels above the top edge's middle.
            from: { x: 505, y: 210 },
            to: { x: 545, y: 217 },
          },
        ],
      },
    ],
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'edit-annotation',
    title: 'Edit Text and Style',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'text-box',
        alt: 'A text box open over the MAPK signalling title',
        step: 1,
        steps: [
          ...OPEN_ANNOTATED,
          { click: RENDERER, position: AT_TITLE, clickCount: 2 },
          { waitFor: { testid: 'annotation-text-editor' } },
        ],
        highlight: [{ testid: 'annotation-text-editor' }],
      },
      {
        id: 'type',
        alt: 'The text box holding the new title, MAPK/ERK signalling',
        step: 2,
        steps: [
          {
            fill: { testid: 'annotation-text-editor' },
            text: 'MAPK/ERK signalling',
          },
        ],
        highlight: [{ testid: 'annotation-text-editor' }],
      },
      {
        id: 'properties',
        alt: 'The Nucleus ellipse selected and its properties panel open at the top right',
        step: 3,
        steps: [
          { press: 'Enter' },
          { click: RENDERER, position: AT_NUCLEUS, clickCount: 2 },
          { waitFor: { testid: 'annotation-properties' } },
        ],
        highlight: [{ testid: 'annotation-properties' }],
      },
      {
        id: 'close',
        alt: 'The × button of the properties panel ringed',
        step: 4,
        steps: [],
        highlight: [{ testid: 'annotation-properties-close' }],
      },
    ],
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'modify-annotations',
    title: 'Restyle Several Annotations',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The Nucleus and Membrane shapes selected together',
        step: 1,
        steps: [
          ...OPEN_ANNOTATED,
          { click: RENDERER, position: AT_NUCLEUS },
          { click: RENDERER, position: AT_MEMBRANE, modifiers: ['Shift'] },
        ],
      },
      {
        id: 'menu',
        alt: 'The annotation right-click menu, with Modify Annotation... ringed',
        step: 2,
        steps: [
          { click: RENDERER, position: AT_NUCLEUS, button: 'right' },
          { waitFor: { testid: 'annotation-menu-modify' } },
        ],
        highlight: [{ testid: 'annotation-menu-modify' }],
      },
      {
        id: 'panel',
        alt: 'The properties panel for both shapes, showing only the properties they share',
        step: 3,
        steps: [
          { click: { testid: 'annotation-menu-modify' } },
          { waitFor: { testid: 'annotation-properties' } },
        ],
        highlight: [{ testid: 'annotation-properties' }],
      },
    ],
    sources: [...ANNOTATION_CANVAS_SOURCES, 'src/data/edit/annotationEdits.ts'],
  },
  {
    id: 'annotation-menu',
    title: 'Use the Right-Click Menu',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The Drug target note selected',
        step: 1,
        steps: [...OPEN_ANNOTATED, { click: RENDERER, position: AT_NOTE }],
      },
      {
        id: 'menu',
        alt: 'The annotation right-click menu open beside the note',
        step: 2,
        steps: [
          { click: RENDERER, position: AT_NOTE, button: 'right' },
          { waitFor: { testid: 'annotation-menu-modify' } },
        ],
        highlight: [ANNOTATION_MENU],
      },
      {
        id: 'command',
        alt: 'Push Annotations to Background Layer ringed in the menu',
        step: 3,
        steps: [],
        highlight: [{ testid: 'annotation-menu-background' }],
      },
    ],
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'remove-annotation',
    title: 'Remove an Annotation',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The Drug target note selected',
        step: 1,
        steps: [...OPEN_ANNOTATED, { click: RENDERER, position: AT_NOTE }],
      },
      {
        id: 'removed',
        alt: 'The note gone from the network view',
        step: 2,
        steps: [{ press: 'Delete' }],
      },
      {
        id: 'undo',
        alt: 'The Edit menu open, with Undo ringed',
        step: 3,
        steps: [{ click: EDIT_MENU }, { waitFor: UNDO_ITEM }],
        highlight: [UNDO_ITEM],
      },
    ],
    sources: ANNOTATION_CANVAS_SOURCES,
  },
  {
    id: 'copy-annotations',
    title: 'Copy, Paste and Duplicate',
    viewport: { width: 1280, height: 800 },
    frames: [
      {
        id: 'select',
        alt: 'The Drug target note selected',
        step: 1,
        steps: [...OPEN_ANNOTATED, { click: RENDERER, position: AT_NOTE }],
      },
      {
        id: 'cut',
        alt: 'The note cut: gone from the network view',
        step: 2,
        steps: [{ press: 'ControlOrMeta+x' }],
      },
      {
        id: 'paste',
        alt: 'The pasted note, selected, a little lower and to the right of where it was',
        step: 3,
        steps: [{ press: 'ControlOrMeta+v' }],
      },
      {
        id: 'duplicate',
        alt: 'A duplicate of the note, selected, a little lower and to the right of it',
        step: 4,
        steps: [{ press: 'ControlOrMeta+d' }],
      },
    ],
    sources: [
      ...ANNOTATION_CANVAS_SOURCES,
      'src/features/ToolBar/EditMenu/useAnnotationClipboardShortcuts.ts',
      'src/features/ToolBar/EditMenu/useAnnotationShortcuts.ts',
    ],
  },
  {
    id: 'custom-graphic-slot',
    title: 'Charts and Images on Nodes',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'add-slot',
        alt: 'The Custom Graphics section with a gradient in Image/Chart 1, and Add Custom Graphic Slot ringed',
        step: 1,
        steps: [
          ...OPEN_NODE_STYLE,
          { click: styleBox('Image/Chart 1', 0) },
          { click: GRAPHIC_KIND('linearGradient') },
          { click: NEXT },
          { click: CONFIRM },
          { wait: 1000 },
          { hover: { testid: 'add-custom-graphic-slot' } },
        ],
        highlight: [{ testid: 'add-custom-graphic-slot' }],
      },
      {
        id: 'slot-2',
        alt: 'The Image/Chart 2 row under Image/Chart 1, with its Default box ringed',
        step: 2,
        steps: [
          { click: { testid: 'add-custom-graphic-slot' } },
          { hover: styleBox('Image/Chart 2', 0) },
        ],
        highlight: [styleBox('Image/Chart 2', 0)],
      },
      {
        id: 'stacked',
        alt: 'Each node drawn with a line chart over the gradient, and both rows ringed',
        step: 3,
        steps: [
          { click: styleBox('Image/Chart 2', 0) },
          { waitFor: GRAPHIC_KIND('line') },
          ...MAKE_CHART('line'),
          { click: CONFIRM },
          { wait: 1000 },
        ],
        highlight: [
          { testid: 'custom-graphic-slot-1' },
          { testid: 'custom-graphic-slot-2' },
        ],
      },
    ],
    sources: CUSTOM_GRAPHICS_SOURCES,
  },
  {
    id: 'node-chart',
    title: 'Charts',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'default-box',
        alt: 'The Custom Graphics section of the NODES tab, with the Default box of Image/Chart 1 ringed',
        step: 1,
        steps: [...OPEN_NODE_STYLE, { hover: styleBox('Image/Chart 1', 0) }],
        highlight: [styleBox('Image/Chart 1', 0)],
      },
      {
        id: 'chart-type',
        alt: 'The first step of the Custom Graphics dialog, with Bar Chart chosen',
        step: 2,
        steps: [
          { click: styleBox('Image/Chart 1', 0) },
          { click: GRAPHIC_KIND('bar') },
        ],
        highlight: [GRAPHIC_KIND('bar')],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'columns',
        alt: 'Three expression columns moved to Selected Attributes',
        step: 3,
        steps: [{ click: NEXT }, ...PICK_CHART_COLUMNS],
        highlight: [MOVE_TO_SELECTED],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'colors',
        alt: 'The Colors step of the dialog, one color per column from the palette ringed',
        step: 4,
        steps: [{ click: NEXT }, ...PICK_PALETTE],
        highlight: [PALETTE_BUTTON],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'properties',
        alt: 'The Properties step of a bar chart, with Bar Type ringed',
        step: 5,
        steps: [{ click: NEXT }],
        highlight: [{ testid: 'custom-graphic-bar-type' }],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'result',
        alt: 'Every node drawn with a bar chart of its three expression values',
        step: 6,
        steps: [{ click: CONFIRM }, { wait: 1000 }],
        highlight: [styleBox('Image/Chart 1', 0)],
      },
    ],
    sources: CUSTOM_GRAPHICS_SOURCES,
  },
  {
    id: 'chart-type',
    title: 'Charts',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'default-box',
        alt: 'A bar chart in Image/Chart 1, with its Default box ringed',
        step: 1,
        steps: [
          ...OPEN_NODE_STYLE,
          ...ADD_BAR_CHART,
          { hover: styleBox('Image/Chart 1', 0) },
        ],
        highlight: [styleBox('Image/Chart 1', 0)],
      },
      {
        id: 'graphic-type',
        alt: 'The dialog of an existing chart, with Donut Chart chosen under Graphic Type',
        step: 2,
        steps: [
          { click: styleBox('Image/Chart 1', 0) },
          { click: { text: 'Graphic Type' } },
          { click: GRAPHIC_KIND('ring') },
        ],
        highlight: [GRAPHIC_KIND('ring')],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'result',
        alt: 'Every node drawn with a donut chart of the same three columns',
        step: 3,
        steps: [{ click: CONFIRM }, { wait: 1000 }],
      },
    ],
    sources: CUSTOM_GRAPHICS_SOURCES,
  },
  {
    id: 'chart-bypass',
    title: 'Charts',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'select',
        alt: 'HSF1 and SSA4 selected in the network view',
        step: 1,
        steps: [...OPEN_NODE_STYLE, { selectNodes: ['5', '7'] }],
      },
      {
        id: 'bypass-box',
        alt: 'The Bypass box of Image/Chart 1 ringed',
        step: 2,
        steps: [{ hover: styleBox('Image/Chart 1', 2) }],
        highlight: [styleBox('Image/Chart 1', 2)],
      },
      {
        id: 'bypass-value',
        alt: 'The Bypass form of Image/Chart 1, with its value box ringed',
        step: 3,
        steps: [
          { click: styleBox('Image/Chart 1', 2) },
          { waitFor: { testid: 'bypass-form-popover' } },
        ],
        highlight: [{ selector: BYPASS_VALUE }],
      },
      {
        id: 'result',
        alt: 'Only HSF1 and SSA4 drawn with a pie chart',
        step: 4,
        steps: [
          { click: { selector: BYPASS_VALUE } },
          { waitFor: GRAPHIC_KIND('pie') },
          ...MAKE_CHART('pie'),
          { click: CONFIRM },
          { click: { testid: 'bypass-form-close-button' } },
          { wait: 1000 },
        ],
      },
    ],
    sources: [
      ...CUSTOM_GRAPHICS_SOURCES,
      'src/features/Vizmapper/Forms/BypassForm.tsx',
    ],
  },
  {
    id: 'chart-remove',
    title: 'Charts',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'default-box',
        alt: 'A bar chart in Image/Chart 1, with its Default box ringed',
        step: 1,
        steps: [
          ...OPEN_NODE_STYLE,
          ...ADD_BAR_CHART,
          { hover: styleBox('Image/Chart 1', 0) },
        ],
        highlight: [styleBox('Image/Chart 1', 0)],
      },
      {
        id: 'remove',
        alt: 'The dialog of the bar chart, with Remove custom graphic ringed at the top right',
        step: 2,
        steps: [
          { click: styleBox('Image/Chart 1', 0) },
          { waitFor: { role: 'button', name: 'Remove custom graphic' } },
        ],
        highlight: [{ role: 'button', name: 'Remove custom graphic' }],
        capture: GRAPHIC_DIALOG,
      },
    ],
    sources: CUSTOM_GRAPHICS_SOURCES,
  },
  {
    id: 'node-gradient',
    title: 'Gradients',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'default-box',
        alt: 'The Custom Graphics section of the NODES tab, with the Default box of Image/Chart 1 ringed',
        step: 1,
        steps: [...OPEN_NODE_STYLE, { hover: styleBox('Image/Chart 1', 0) }],
        highlight: [styleBox('Image/Chart 1', 0)],
      },
      {
        id: 'gradient-type',
        alt: 'The Custom Graphics dialog with Linear Gradient chosen, and both gradient types ringed',
        step: 2,
        steps: [
          { click: styleBox('Image/Chart 1', 0) },
          { click: GRAPHIC_KIND('linearGradient') },
        ],
        highlight: [
          GRAPHIC_KIND('linearGradient'),
          GRAPHIC_KIND('radialGradient'),
        ],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'color-stops',
        alt: 'The color stops of a linear gradient, with their colors, positions and Add stop ringed',
        step: 3,
        steps: [
          { click: NEXT },
          { waitFor: { testid: 'custom-graphic-gradient-color-0' } },
        ],
        highlight: [
          { testid: 'custom-graphic-gradient-color-0' },
          { testid: 'custom-graphic-gradient-fraction-1' },
          { testid: 'custom-graphic-gradient-add-stop' },
        ],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'angle',
        alt: 'Angle (degrees) set to 90, so the gradient runs bottom to top',
        step: 4,
        steps: [
          { fill: { testid: 'custom-graphic-gradient-angle' }, text: '90' },
        ],
        highlight: [{ testid: 'custom-graphic-gradient-angle' }],
        capture: GRAPHIC_DIALOG,
      },
      {
        id: 'result',
        alt: 'Every node filled with the gradient',
        step: 5,
        steps: [{ click: CONFIRM }, { wait: 1000 }],
        highlight: [styleBox('Image/Chart 1', 0)],
      },
    ],
    sources: CUSTOM_GRAPHICS_SOURCES,
  },
  {
    id: 'graphic-size-position',
    title: 'Size and Position',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'lock-size',
        alt: 'A bar chart in Image/Chart 1, with Lock Size to Node ringed',
        step: 1,
        steps: [
          ...OPEN_NODE_STYLE,
          ...ADD_BAR_CHART,
          { hover: { testid: 'custom-graphics-size-sync-checkbox' } },
        ],
        highlight: [{ testid: 'custom-graphics-size-sync-checkbox' }],
      },
      {
        id: 'toggle',
        alt: 'Lock Size to Node unchecked, and the arrow of Image/Chart 1 ringed',
        step: 2,
        steps: [
          {
            click: {
              selector:
                '[data-testid="custom-graphics-size-sync-checkbox"] input',
            },
          },
          { wait: 500 },
        ],
        highlight: [{ testid: 'custom-graphic-slot-1-placement-toggle' }],
      },
      {
        id: 'position-box',
        alt: 'The Image/Chart Size 1 and Image/Chart Position 1 rows, with the Default box of Image/Chart Position 1 ringed',
        step: 3,
        steps: [
          { click: { testid: 'custom-graphic-slot-1-placement-toggle' } },
          { hover: styleBox('Image/Chart Position 1', 0) },
        ],
        highlight: [styleBox('Image/Chart Position 1', 0)],
      },
      {
        id: 'anchors',
        alt: 'The Position editor with node anchor top right and graphic anchor bottom left ringed',
        step: 4,
        steps: [
          { click: styleBox('Image/Chart Position 1', 0) },
          { click: { testid: 'cg-position-entity-anchor-NE' } },
          { click: { testid: 'cg-position-graphics-anchor-SW' } },
        ],
        highlight: [
          { testid: 'cg-position-entity-anchor-NE' },
          { testid: 'cg-position-graphics-anchor-SW' },
        ],
      },
      {
        id: 'result',
        alt: 'Each bar chart drawn outside its node, its bottom left corner on the node top right corner',
        step: 5,
        steps: [
          {
            click: {
              selector:
                '[data-testid="cg-position-picker"] button:text-is("Confirm")',
            },
          },
          { wait: 1000 },
        ],
      },
    ],
    sources: [
      ...CUSTOM_GRAPHICS_SOURCES,
      'src/features/Vizmapper/VisualPropertyRender/CustomGraphicPosition.tsx',
    ],
  },
  {
    id: 'graphic-mapping',
    title: 'Mappings',
    viewport: { width: 1280, height: 900 },
    frames: [
      {
        id: 'mapping-box',
        alt: 'The Mapping box of Image/Chart 1 ringed',
        step: 1,
        steps: [...OPEN_NODE_STYLE, { hover: styleBox('Image/Chart 1', 1) }],
        highlight: [styleBox('Image/Chart 1', 1)],
      },
      {
        id: 'discrete',
        alt: 'The mapping form of Image/Chart 1: column COMMON, mapping type discrete, one row per gene',
        step: 2,
        steps: [
          { click: styleBox('Image/Chart 1', 1) },
          { waitFor: { testid: 'mapping-form-popover' } },
          { click: { testid: 'mapping-form-column-select' } },
          { click: { role: 'option', name: 'COMMON' } },
          { click: { testid: 'mapping-form-type-select' } },
          { click: { role: 'option', name: 'discrete' } },
        ],
        highlight: [
          { testid: 'mapping-form-column-select' },
          { testid: 'mapping-form-type-select' },
        ],
      },
      {
        id: 'value-box',
        alt: 'The value box of the HSF1 row ringed',
        step: 3,
        steps: [],
        highlight: [DISCRETE_VALUE('HSF1')],
      },
      {
        id: 'result',
        alt: 'HSF1 drawn with a radial gradient, the other nodes plain',
        step: 4,
        steps: [
          { click: DISCRETE_VALUE('HSF1') },
          { waitFor: GRAPHIC_KIND('radialGradient') },
          { click: GRAPHIC_KIND('radialGradient') },
          { click: NEXT },
          { click: CONFIRM },
          { click: { testid: 'mapping-form-close-button' } },
          { wait: 1000 },
        ],
      },
    ],
    sources: [
      ...CUSTOM_GRAPHICS_SOURCES,
      'src/features/Vizmapper/Forms/MappingForm/**',
    ],
  },
]

export const findScreenshotSequence = (
  id: string,
): ScreenshotSequence | undefined =>
  SCREENSHOT_SEQUENCES.find((sequence) => sequence.id === id)

/** Where a sequence frame is published, relative to `public/`. */
export const sequenceFramePath = (
  sequenceId: string,
  frameId: string,
): string => `manual-assets/generated/${sequenceId}/${frameId}.png`

export const findScreenshotRecipe = (
  id: string,
): ScreenshotRecipe | undefined =>
  SCREENSHOT_RECIPES.find((recipe) => recipe.id === id)

/** Where a recipe's image is published, relative to `public/`. */
export const screenshotPath = (id: string): string =>
  `manual-assets/generated/${id}.png`
