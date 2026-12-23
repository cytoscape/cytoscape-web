import { ReactElement, useMemo, useState } from 'react'

import { IdType } from '../../../models/IdType'
import { UndoCommandType } from '../../../models/StoreModel/UndoStoreModel'
import { VisualStyle } from '../../../models/VisualStyleModel'
import { DeleteTableColumnForm, EditTableColumnForm } from '../TableColumnForm'
import {
  ActionColumn,
  ColumnActionContext,
  deleteTableColumns,
  renameTableColumn,
} from '../utils/columnActions'

export interface TableColumnDialogProps extends ColumnActionContext {
  kind: 'rename' | 'delete'
  /** Not empty; a rename takes the first */
  columns: readonly ActionColumn[]
  visualStyle: VisualStyle | undefined
  setColumnName: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    currentName: string,
    newName: string,
  ) => void
  deleteColumn: (
    networkId: IdType,
    tableType: 'node' | 'edge',
    columnName: string,
  ) => void
  postEdit: (
    type: UndoCommandType,
    description: string,
    undoParams: any[],
    redoParams: any[],
  ) => void
  onClose: () => void
  onDeleted: () => void
}

/**
 * The rename and delete dialogs of the Table Browser's columns, opened from
 * the column menu and the toolbar. Mount it to open it.
 */
export const TableColumnDialog = ({
  kind,
  columns,
  visualStyle,
  setColumnName,
  deleteColumn,
  postEdit,
  onClose,
  onDeleted,
  ...context
}: TableColumnDialogProps): ReactElement => {
  const [error, setError] = useState<string>()
  const { tableType } = context

  // The mappings that read the columns. Only properties of the columns' own
  // table (node or edge): an edge mapping that reads an edge column of the
  // same name is not affected, and the cascade (`cascadeColumnMappings`)
  // leaves it alone too (#1053).
  const dependentVisualProperties = useMemo(() => {
    const names = new Set(columns.map((column) => column.id))
    return Object.values(visualStyle ?? {}).filter(
      (vp) =>
        vp?.group === tableType &&
        vp.mapping !== undefined &&
        names.has(vp.mapping.attribute),
    )
  }, [visualStyle, columns, tableType])

  if (kind === 'rename') {
    return (
      <EditTableColumnForm
        open
        error={error}
        column={columns[0]}
        dependentVisualProperties={dependentVisualProperties}
        onClose={onClose}
        onSubmit={(newName, mappingUpdateType) => {
          const problem = renameTableColumn({
            ...context,
            column: columns[0],
            newName,
            mappingUpdateType,
            setColumnName,
            postEdit,
          })
          setError(problem)
          if (problem === undefined) onClose()
        }}
      />
    )
  }
  return (
    <DeleteTableColumnForm
      open
      columns={columns}
      dependentVisualProperties={dependentVisualProperties}
      onClose={onClose}
      onSubmit={(mappingUpdateType) => {
        deleteTableColumns({
          ...context,
          columns,
          mappingUpdateType,
          deleteColumn,
          postEdit,
        })
        onClose()
        onDeleted()
      }}
    />
  )
}
