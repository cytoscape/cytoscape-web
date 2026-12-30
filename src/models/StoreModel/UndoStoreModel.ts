import { IdType } from '../IdType'

export const UndoCommandType = {
  SET_NETWORK_SUMMARY: 'SET_NETWORK_SUMMARY',
  SET_CELL_VALUE: 'SET_CELL_VALUE',
  APPLY_VALUE_TO_COLUMN: 'APPLY_VALUE_TO_COLUMN',
  APPLY_VALUE_TO_SELECTED: 'APPLY_VALUE_TO_SELECTED',
  SET_DEFAULT_VP_VALUE: 'SET_DEFAULT_VP_VALUE',
  CREATE_MAPPING: 'CREATE_MAPPING',
  REMOVE_MAPPING: 'REMOVE_MAPPING',
  SET_MAPPING_TYPE: 'SET_MAPPING_TYPE',
  SET_DISCRETE_VALUE: 'SET_DISCRETE_VALUE',
  DELETE_DISCRETE_VALUE: 'DELETE_DISCRETE_VALUE',
  SET_DISCRETE_VALUE_MAP: 'SET_DISCRETE_VALUE_MAP',
  DELETE_DISCRETE_VALUE_MAP: 'DELETE_DISCRETE_VALUE_MAP',
  SET_MAPPING_COLUMN: 'SET_MAPPING_COLUMN',
  SET_BYPASS: 'SET_BYPASS',
  SET_BYPASS_MAP: 'SET_BYPASS_MAP',
  DELETE_BYPASS: 'DELETE_BYPASS',
  DELETE_BYPASS_MAP: 'DELETE_BYPASS_MAP',
  RENAME_COLUMN: 'RENAME_COLUMN',
  DELETE_COLUMN: 'DELETE_COLUMN',
  // Several columns of one table deleted together: one undo entry. Params
  // are built by `deleteColumnsUndoParams`
  // (src/data/tableDisplay/columnConfiguration.ts).
  DELETE_COLUMNS: 'DELETE_COLUMNS',
  MOVE_NODES: 'MOVE_NODES',
  APPLY_LAYOUT: 'APPLY_LAYOUT',
  // Undo params end with the arrow annotations taken off the deleted nodes
  // (`DetachedNodeArrow[]`, src/data/edit/nodeArrowTargets.ts).
  DELETE_NODES: 'DELETE_NODES',
  DELETE_EDGES: 'DELETE_EDGES',
  // Selected nodes and edges deleted together (the Delete key): one undo
  // entry. Undo params are DELETE_NODES's, with every deleted edge (the
  // selected ones and those of the deleted nodes); redo params are
  // [networkId, nodeIds, edgeIds].
  DELETE_ELEMENTS: 'DELETE_ELEMENTS',
  CREATE_NODES: 'CREATE_NODES',
  CREATE_EDGES: 'CREATE_EDGES',
  // Batch variants created via the app API: one undo entry covers many
  // elements, and redo faithfully recreates each with its own
  // position/attributes (unlike CREATE_NODES, which shares one position).
  CREATE_NODES_BATCH: 'CREATE_NODES_BATCH',
  CREATE_EDGES_BATCH: 'CREATE_EDGES_BATCH',
  MOVE_EDGES: 'MOVE_EDGES',
  SET_CONTINUOUS_MAPPING: 'SET_CONTINUOUS_MAPPING',
  // A network assigned another shared style (#1060): params are
  // [networkId, styleId], the style before for undo and after for redo. Only
  // ids travel, never style content. Replaces SWITCH_STYLE, which pre-v17
  // builds recorded; the v17 upgrade clears history containing it.
  ASSIGN_STYLE: 'ASSIGN_STYLE',
  // An option of a network's shared style (#1155): params are
  // [networkId, dependency name, boolean].
  SET_STYLE_DEPENDENCY: 'SET_STYLE_DEPENDENCY',
  // A canvas edit of annotations (move, resize, rotate, delete, reorder):
  // params are [networkId, AnnotationListPatch]: the patch from the list
  // after the edit to the one before (undo), and the reverse (redo). An entry
  // persisted earlier holds the whole `__Annotations` string list instead.
  SET_ANNOTATIONS: 'SET_ANNOTATIONS',
  // The Select menu's Hide Selected and Show All (#1167). Each covers node and
  // edge visibility bypasses in one entry. Params are built and replayed by
  // src/data/select/visibilityEdits.ts.
  HIDE_ELEMENTS: 'HIDE_ELEMENTS',
  SHOW_ALL_ELEMENTS: 'SHOW_ALL_ELEMENTS',
} as const

export type UndoCommandType =
  (typeof UndoCommandType)[keyof typeof UndoCommandType]

export interface Edit {
  undoCommand: UndoCommandType
  description: string
  undoParams: any[]
  redoParams: any[]
}

export interface UndoRedoStack {
  undoStack: Edit[]
  redoStack: Edit[]
}

export interface UndoRedoStackState {
  undoRedoStacks: Record<IdType, UndoRedoStack>
}

export interface UndoAction {
  addStack: (networkId: IdType, undoRedoStack: UndoRedoStack) => void
  setUndoStack: (networkId: IdType, undoStack: Edit[]) => void
  setRedoStack: (networkId: IdType, redoStack: Edit[]) => void
  deleteStack: (networkId: IdType) => void
  deleteAllStacks: () => void
}

export type UndoStore = UndoRedoStackState & UndoAction
