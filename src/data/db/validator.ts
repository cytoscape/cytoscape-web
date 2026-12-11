import { z } from 'zod'

import type { AppDataRow } from '@/models/AppDataModel/AppData'
import type { CyApp } from '../../models/AppModel/CyApp'
import type { ServiceApp } from '../../models/AppModel/ServiceApp'
import { DisplayMode } from '../../models/FilterModel/DisplayMode'
import type { FilterConfig } from '../../models/FilterModel/FilterConfig'
import type { Network } from '../../models/NetworkModel'
import type { NetworkSummary } from '../../models/NetworkSummaryModel/NetworkSummary'
import type { OpaqueAspects } from '../../models/OpaqueAspectModel/OpaqueAspects'
import type { UndoRedoStack } from '../../models/StoreModel/UndoStoreModel'
import type { Table } from '../../models/TableModel/Table'
import { Panel } from '../../models/UiModel/Panel'
import type { Ui } from '../../models/UiModel/Ui'
import type { NetworkView } from '../../models/ViewModel/NetworkView'
import { MappingFunctionType } from '../../models/VisualStyleModel/VisualMappingFunction/MappingFunctionType'
import type { VisualStyle } from '../../models/VisualStyleModel/VisualStyle'
import type { Workspace } from '../../models/WorkspaceModel/Workspace'
import type { OpaqueAspectsDB, UndoRedoStackDB } from './index'
import type {
  FilterConfigWithRecords,
  NetworkViewWithRecords,
  TableWithRecords,
  VisualStyleWithRecords,
} from './serialization/mapSerialization'

const IdTypeSchema = z.string().min(1)

// An empty id is a legitimate persisted state for pointer-style fields:
// a workspace with no networks has currentNetworkId '', and no active
// sub-network view is activeNetworkView ''. Requiring min(1) there would
// flag every fresh workspace (round-1 review; reconciled in round 7).
const IdTypeOrEmptySchema = z.string()

const DateSchema = z.preprocess((value) => {
  if (value instanceof Date) {
    return value
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed
    }
  }
  return value
}, z.date())

const ValueTypeSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.array(z.number()),
  z.array(z.boolean()),
])

const ColumnSchema = z.object({
  name: z.string(),
  type: z.string(),
})

const TableRowSchema = z.record(z.string(), ValueTypeSchema)

const MapEntriesSchema = z.array(z.tuple([z.any(), z.any()]))

const NodeSchema = z
  .object({
    id: IdTypeSchema,
  })
  .passthrough()

const EdgeSchema = z
  .object({
    id: IdTypeSchema,
    s: IdTypeSchema,
    t: IdTypeSchema,
  })
  .passthrough()

const NetworkSchema = z.object({
  id: IdTypeSchema,
  nodes: z.array(NodeSchema),
  edges: z.array(EdgeSchema),
})

const TableSchema = z.object({
  id: IdTypeSchema,
  columns: z.array(ColumnSchema),
  rows: z.instanceof(Map).superRefine((rows, ctx) => {
    for (const [key, value] of rows.entries()) {
      if (typeof key !== 'string') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Table row key must be a string ID',
        })
        return
      }
      const result = TableRowSchema.safeParse(value)
      if (!result.success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Table row values must be an attribute record',
        })
        return
      }
    }
  }),
})

const TableWithRecordsSchema = z.object({
  id: IdTypeSchema,
  columns: z.array(ColumnSchema),
  rows: z.array(z.tuple([IdTypeSchema, TableRowSchema])),
})

const ContinuousFunctionControlPointSchema = z.object({
  value: ValueTypeSchema,
  vpValue: z.unknown(),
  inclusive: z.boolean().optional(),
})

const VisualMappingFunctionBaseSchema = z.object({
  type: z.string(),
  attribute: z.string(),
  visualPropertyType: z.string(),
  defaultValue: z.unknown(),
  attributeType: z.string().optional(),
})

const DiscreteMappingFunctionSchema = VisualMappingFunctionBaseSchema.extend({
  type: z.literal(MappingFunctionType.Discrete).or(z.string()),
  vpValueMap: z.instanceof(Map).or(MapEntriesSchema),
})

const ContinuousMappingFunctionSchema = VisualMappingFunctionBaseSchema.extend({
  type: z.literal(MappingFunctionType.Continuous).or(z.string()),
  min: ContinuousFunctionControlPointSchema,
  max: ContinuousFunctionControlPointSchema,
  controlPoints: z.array(ContinuousFunctionControlPointSchema),
  gtMaxVpValue: z.unknown(),
  ltMinVpValue: z.unknown(),
})

const VisualMappingFunctionSchema = z.union([
  DiscreteMappingFunctionSchema,
  ContinuousMappingFunctionSchema,
  VisualMappingFunctionBaseSchema.extend({
    type: z.literal(MappingFunctionType.Passthrough).or(z.string()),
  }),
])

const VisualPropertySchema = z.object({
  name: z.string(),
  group: z.string(),
  displayName: z.string(),
  type: z.string(),
  defaultValue: z.unknown(),
  mapping: VisualMappingFunctionSchema.optional(),
  bypassMap: z.instanceof(Map).or(MapEntriesSchema),
  tooltip: z.string().optional(),
  maxVal: z.number().optional(),
})

const VisualStyleSchema = z.record(VisualPropertySchema)

const TableUIColumnSchema = z.object({
  width: z.number(),
  visible: z.boolean().optional(),
  order: z.number().optional(),
})

const TableUIStateSchema = z.object({
  columnUiState: z.record(TableUIColumnSchema),
  activeTabIndex: z.number(),
})

const NetworkBrowserPanelStateSchema = z.object({
  activeTabIndex: z.number(),
})

const NetworkViewUiStateSchema = z.object({
  activeTabIndex: z.number(),
})

const ColumnConfigurationSchema = z.object({
  attributeName: z.string(),
  visible: z.boolean(),
  columnWidth: z.number().optional(),
})

const TableConfigSchema = z.object({
  columnConfiguration: z.array(ColumnConfigurationSchema),
  sortColumn: z.string().optional(),
  sortDirection: z.enum(['ascending', 'descending']).optional(),
})

const TableDisplayConfigurationSchema = z.object({
  nodeTable: TableConfigSchema,
  edgeTable: TableConfigSchema,
})

const VisualEditorPropertiesSchema = z.object({
  nodeSizeLocked: z.boolean(),
  arrowColorMatchesEdge: z.boolean(),
  nodeCustomGraphicsSizeSync: z.boolean().optional(),
  tableDisplayConfiguration: TableDisplayConfigurationSchema,
})

const VisualStyleOptionsSchema = z.object({
  visualEditorProperties: VisualEditorPropertiesSchema,
})

const PanelsSchema = z.object({
  [Panel.LEFT]: z.string(),
  [Panel.RIGHT]: z.string(),
  [Panel.BOTTOM]: z.string(),
})

const UiSchema = z.object({
  panels: PanelsSchema,
  activeNetworkView: IdTypeOrEmptySchema,
  enablePopup: z.boolean(),
  showErrorDialog: z.boolean(),
  errorMessage: z.string(),
  tableUi: TableUIStateSchema,
  networkBrowserPanelUi: NetworkBrowserPanelStateSchema,
  visualStyleOptions: z.record(IdTypeSchema, VisualStyleOptionsSchema),
  networkViewUi: NetworkViewUiStateSchema,
  customNetworkTabName: z.record(z.string(), z.string()).optional(),
})

const UiStateStoredSchema = UiSchema.extend({
  id: z.string(),
})

const NetworkPropertySchema = z.object({
  subNetworkId: z.string().nullable(),
  value: ValueTypeSchema,
  predicateString: z.string(),
  dataType: z.string(),
})

const NetworkSummarySchema = z.object({
  isNdex: z.boolean(),
  ownerUUID: IdTypeSchema,
  isReadOnly: z.boolean(),
  subnetworkIds: z.array(z.number()),
  isValid: z.boolean(),
  warnings: z.array(z.string()),
  errorMessage: z.string().optional(),
  isShowcase: z.boolean(),
  isCertified: z.boolean(),
  indexLevel: z.string(),
  hasLayout: z.boolean(),
  hasSample: z.boolean(),
  cxFileSize: z.number(),
  cx2FileSize: z.number(),
  name: z.string(),
  properties: z.array(NetworkPropertySchema),
  owner: z.string(),
  version: z.string(),
  completed: z.boolean(),
  visibility: z.string(),
  nodeCount: z.number(),
  edgeCount: z.number(),
  description: z.string(),
  creationTime: DateSchema,
  externalId: z.string(),
  isDeleted: z.boolean(),
  modificationTime: DateSchema,
})

const WorkspaceSchema = z.object({
  name: z.string(),
  id: IdTypeSchema,
  currentNetworkId: IdTypeOrEmptySchema,
  networkIds: z.array(IdTypeSchema),
  localModificationTime: DateSchema,
  creationTime: DateSchema,
  networkModified: z.record(z.union([z.boolean(), z.undefined()])),
  isRemote: z.boolean().optional(),
  options: z.unknown().optional(),
})

/** Row shape of the `viewSelections` store (added in DB v11). */
const ViewSelectionSchema = z.object({
  selectedNodes: z.array(IdTypeSchema),
  selectedEdges: z.array(IdTypeSchema),
})

const DiscreteFilterDetailsSchema = z.object({
  predicate: z.string(),
  criterion: z.string(),
  description: z.string(),
  tooltip: z.string(),
})

const NumberRangeSchema = z.object({
  min: z.number(),
  max: z.number(),
})

// null is the option for elements without a value (DiscreteFilterValue, #796)
const DiscreteRangeSchema = z.object({
  values: z.array(ValueTypeSchema.nullable()),
})

const FilterConfigSchema = z.object({
  // The key FilterStore files the config under. Never '__proto__': hydration
  // assigns configs into a plain object, where that name would replace the
  // prototype instead of storing a value (#774).
  name: z
    .string()
    .min(1)
    .refine((name) => name !== '__proto__', {
      message: 'name "__proto__" is reserved',
    }),
  target: z.string(),
  attributeName: z.string(),
  label: z.string(),
  description: z.string(),
  selectionType: z.string().optional(),
  widgetType: z.string(),
  displayMode: z.string(),
  visualMapping: VisualMappingFunctionSchema.optional(),
  range: NumberRangeSchema.or(DiscreteRangeSchema),
  discreteFilterDetails: z.array(DiscreteFilterDetailsSchema).optional(),
  enabled: z.boolean().optional(),
})

// Row shape of the `workspaceFilters` store (added in DB v13). The filter is
// kept in Cytoscape Desktop's file format and read back with that format's
// parser (`deserializeWorkspaceFilter`), so only the envelope is checked here.
const WorkspaceFilterRowSchema = z.object({
  // FilterStore keys workspace filters by id in a plain object
  id: IdTypeSchema.refine((id) => id !== '__proto__', {
    message: 'id "__proto__" is reserved',
  }),
  displayMode: z.enum([DisplayMode.SELECT, DisplayMode.SHOW_HIDE]),
  filter: z.unknown(),
})

// Row shape of the `appliedWorkspaceFilters` store (added in DB v14): the
// workspace filter last applied to a network, keyed by the network's id
const AppliedWorkspaceFilterRowSchema = z.object({
  // FilterStore keys these by network id in a plain object
  id: IdTypeSchema.refine((id) => id !== '__proto__', {
    message: 'id "__proto__" is reserved',
  }),
  filterId: IdTypeSchema,
  displayMode: z.enum([DisplayMode.SELECT, DisplayMode.SHOW_HIDE]),
})

const FilterConfigWithRecordsSchema = FilterConfigSchema.extend({
  visualMapping: z
    .union([
      DiscreteMappingFunctionSchema.extend({
        vpValueMap: MapEntriesSchema,
      }),
      VisualMappingFunctionSchema,
    ])
    .optional(),
})

// No `components`: the field was removed in App API 1.0.0-beta.5 (#786). A
// record saved before that still carries it and must still validate, which it
// does because zod ignores unknown keys. This does not clean the record:
// read-path validation (`observeValidation` in db/index.ts) discards the
// parsed value, so callers get the raw record with the field still on it.
// `toStoredApp` in appStoreImpl.ts is what keeps it out of AppStore.
const CyAppSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  status: z.string().optional(),
})

const ServiceAppActionSchema = z.string()

const MenuPathElementSchema = z.object({
  name: z.string(),
  gravity: z.number(),
})

const CyWebMenuItemSchema = z.object({
  root: z.string(),
  path: z.array(MenuPathElementSchema),
})

const ServiceAppParameterSchema = z.object({
  displayName: z.string(),
  description: z.string(),
  type: z.string(),
  valueList: z.array(z.string()).optional(),
  defaultValue: z.string(),
  value: z.string().optional(),
  validationType: z.string(),
  // One filter or a list of filters; services send null for what does not apply.
  columnTypeFilter: z.union([z.string(), z.array(z.string())]).nullish(),
  validationHelp: z.string(),
  validationRegex: z.string(),
  minValue: z.number().nullish(),
  maxValue: z.number().nullish(),
  groups: z.unknown().optional(),
})

const InputColumnSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  dataType: z.string(),
  allowMultipleSelection: z.boolean(),
  defaultColumnName: z.string(),
  columnName: z.string(),
})

const InputNetworkSchema = z.object({
  model: z.string(),
  format: z.string(),
})

const ServiceInputDefinitionSchema = z.object({
  type: z.string(),
  scope: z.string(),
  // Null when the service requests no columns / no network (e.g. type 'none').
  inputColumns: z.array(InputColumnSchema).nullable(),
  inputNetwork: InputNetworkSchema.nullable(),
})

const ServiceAppSchema = z.object({
  url: z.string(),
  name: z.string(),
  description: z.string().optional(),
  showDescriptionInDialog: z.boolean().optional(),
  version: z.string(),
  serviceInputDefinition: ServiceInputDefinitionSchema.optional(),
  cyWebActions: z.array(ServiceAppActionSchema),
  cyWebMenuItem: CyWebMenuItemSchema,
  // Nullable: endpoints send null rather than omitting these. Requiring a string
  // rejected a snapshot containing the cytocontainer example service, which
  // sends null for both.
  author: z.string().nullish(),
  citation: z.string().nullish(),
  parameters: z.array(ServiceAppParameterSchema),
})

const OpaqueAspectsDbSchema = z.object({
  id: IdTypeSchema,
  aspects: z.record(z.string(), z.array(z.unknown())),
})

const OpaqueAspectsSchema = z.record(z.array(z.unknown()))

// One local-tier app-data row. `networkId` is a plain string, not IdTypeSchema:
// app-scoped entries use the empty id as their scope (APP_DATA_GLOBAL_SCOPE).
// `value` is whatever the app stored — the app API guarantees only that it
// survived a JSON round trip.
const AppDataRowSchema = z
  .object({
    id: z.string().min(1),
    appId: z.string().min(1),
    networkId: z.string(),
    // Never '__proto__' — hydration assigns rows into a plain object, where
    // that name would replace the prototype instead of storing a value. The
    // app API rejects it on write; this is the read-path half.
    key: z
      .string()
      .min(1)
      .refine((key) => key !== '__proto__', {
        message: 'key "__proto__" is reserved',
      }),
    value: z.unknown(),
  })
  // z.unknown() is optional in Zod, so a row with no `value` at all would
  // otherwise validate and hydrate as undefined — indistinguishable from the
  // absent key that APP11 exists to report.
  .refine((row) => row.value !== undefined, {
    message: 'value must be defined',
    path: ['value'],
  })

const EditSchema = z.object({
  undoCommand: z.string(),
  description: z.string(),
  undoParams: z.array(z.unknown()),
  redoParams: z.array(z.unknown()),
})

const UndoRedoStackSchema = z.object({
  undoStack: z.array(EditSchema),
  redoStack: z.array(EditSchema),
})

const UndoRedoStackDbSchema = z.object({
  id: IdTypeSchema,
  undoRedoStack: UndoRedoStackSchema,
})

const ViewValuesSchema = z.instanceof(Map).or(MapEntriesSchema)

const ViewSchema = z.object({
  id: IdTypeSchema,
  values: ViewValuesSchema,
})

const NodeViewSchema = ViewSchema.extend({
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
})

const EdgeViewSchema = ViewSchema

const NetworkViewSchema = z.object({
  id: IdTypeSchema,
  nodeViews: z.record(NodeViewSchema),
  edgeViews: z.record(EdgeViewSchema),
  // Optional from v11: selection moved to the `viewSelections` store, so rows
  // written since then carry none. Pre-v11 rows still have it inline.
  selectedNodes: z.array(IdTypeSchema).optional(),
  selectedEdges: z.array(IdTypeSchema).optional(),
  type: z.string().optional(),
  viewId: IdTypeSchema.optional(),
  values: ViewValuesSchema,
})

const NodeViewWithRecordsSchema = z.object({
  id: IdTypeSchema,
  x: z.number(),
  y: z.number(),
  z: z.number().optional(),
  values: MapEntriesSchema,
})

const EdgeViewWithRecordsSchema = z.object({
  id: IdTypeSchema,
  values: MapEntriesSchema,
})

const NetworkViewWithRecordsSchema = z.object({
  id: IdTypeSchema,
  nodeViews: z.record(NodeViewWithRecordsSchema),
  edgeViews: z.record(EdgeViewWithRecordsSchema),
  // Optional from v11 — see NetworkViewSchema
  selectedNodes: z.array(IdTypeSchema).optional(),
  selectedEdges: z.array(IdTypeSchema).optional(),
  type: z.string().optional(),
  viewId: IdTypeSchema.optional(),
  values: MapEntriesSchema,
})

export const validateWorkspace = (value: unknown): Workspace =>
  WorkspaceSchema.parse(value) as Workspace

export const validateNetwork = (value: unknown): Network =>
  NetworkSchema.parse(value) as Network

export const validateTable = (value: unknown): Table =>
  TableSchema.parse(value) as Table

export const validateSerializedTable = (value: unknown): TableWithRecords =>
  TableWithRecordsSchema.parse(value) as TableWithRecords

export const validateVisualStyle = (
  value: unknown,
): VisualStyle | VisualStyleWithRecords =>
  VisualStyleSchema.parse(value) as VisualStyle | VisualStyleWithRecords

export const validateNetworkView = (value: unknown): NetworkView =>
  NetworkViewSchema.parse(value) as NetworkView

export const validateSerializedNetworkView = (
  value: unknown,
): NetworkViewWithRecords =>
  NetworkViewWithRecordsSchema.parse(value) as NetworkViewWithRecords

export const validateUiState = (value: unknown): Ui =>
  UiSchema.parse(value) as Ui

export const validateStoredUiState = (value: unknown) =>
  UiStateStoredSchema.parse(value) as Ui & { id: string }

export const validateViewSelection = (value: unknown) =>
  ViewSelectionSchema.parse(value) as {
    selectedNodes: string[]
    selectedEdges: string[]
  }

export const validateFilterConfig = (value: unknown): FilterConfig =>
  FilterConfigSchema.parse(value) as FilterConfig

export const validateSerializedFilterConfig = (
  value: unknown,
): FilterConfigWithRecords =>
  FilterConfigWithRecordsSchema.parse(value) as FilterConfigWithRecords

export const validateWorkspaceFilterRow = (
  value: unknown,
): z.infer<typeof WorkspaceFilterRowSchema> =>
  WorkspaceFilterRowSchema.parse(value)

export const validateAppliedWorkspaceFilterRow = (
  value: unknown,
): z.infer<typeof AppliedWorkspaceFilterRowSchema> =>
  AppliedWorkspaceFilterRowSchema.parse(value)

export const validateCyApp = (value: unknown): CyApp =>
  CyAppSchema.parse(value) as CyApp

export const validateServiceApp = (value: unknown): ServiceApp =>
  ServiceAppSchema.parse(value) as ServiceApp

export const validateOpaqueAspectsDb = (value: unknown): OpaqueAspectsDB =>
  OpaqueAspectsDbSchema.parse(value) as OpaqueAspectsDB

export const validateOpaqueAspects = (value: unknown): OpaqueAspects =>
  OpaqueAspectsSchema.parse(value) as OpaqueAspects

export const validateAppDataRow = (value: unknown): AppDataRow =>
  AppDataRowSchema.parse(value) as AppDataRow

export const validateUndoRedoStackDb = (value: unknown): UndoRedoStackDB =>
  UndoRedoStackDbSchema.parse(value) as UndoRedoStackDB

export const validateUndoRedoStack = (value: unknown): UndoRedoStack =>
  UndoRedoStackSchema.parse(value) as UndoRedoStack

export const validateNetworkSummary = (value: unknown): NetworkSummary =>
  NetworkSummarySchema.parse(value) as NetworkSummary

export const validateWorkspaceArray = (value: unknown): Workspace[] =>
  z.array(WorkspaceSchema).parse(value) as Workspace[]

export const validateServiceAppArray = (value: unknown): ServiceApp[] =>
  z.array(ServiceAppSchema).parse(value) as ServiceApp[]

export const validateNetworkList = (value: unknown): Network[] =>
  z.array(NetworkSchema).parse(value) as Network[]
