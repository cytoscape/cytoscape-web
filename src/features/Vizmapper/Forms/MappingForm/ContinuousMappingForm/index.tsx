import { Box } from '@mui/material'
import * as React from 'react'

import { useTableStore } from '../../../../../data/hooks/stores/TableStore'
import { IdType } from '../../../../../models/IdType'
import { Table, ValueTypeName } from '../../../../../models/TableModel'
import {
  VisualProperty,
  VisualPropertyValueType,
} from '../../../../../models/VisualStyleModel'
import { ContinuousMappingFunction } from '../../../../../models/VisualStyleModel/VisualMappingFunction'
import { VisualPropertyGroup } from '../../../../../models/VisualStyleModel/VisualPropertyGroup'
import { VisualPropertyValueTypeName } from '../../../../../models/VisualStyleModel/VisualPropertyValueTypeName'
import { ContinuousColorMappingForm } from './ContinuousColorMappingForm'
import { ContinuousDiscreteMappingForm } from './ContinuousDiscreteMappingForm'
import { ContinuousNumberMappingForm } from './ContinuousNumberMappingForm'

export function ContinuousMappingForm(props: {
  currentNetworkId: IdType
  visualProperty: VisualProperty<VisualPropertyValueType>
}): React.ReactElement {
  const m: ContinuousMappingFunction | null = props.visualProperty
    ?.mapping as ContinuousMappingFunction

  const group = props.visualProperty.group
  // Undefined while the network's data is still loading
  const table: Table | undefined = useTableStore((state) =>
    group === VisualPropertyGroup.Node
      ? state.tables[props.currentNetworkId]?.nodeTable
      : state.tables[props.currentNetworkId]?.edgeTable,
  )

  if (m == null || table === undefined) {
    return <Box></Box>
  }

  const { attribute } = m
  const attributeType = table.columns.find((c) => c.name === attribute)?.type

  const { min, max, controlPoints } = m

  if (
    attributeType !== ValueTypeName.Double &&
    attributeType !== ValueTypeName.Integer &&
    attributeType !== ValueTypeName.Long
  ) {
    return (
      <Box>{`Attribute '${attribute}' cannot have a continuous mapping function as it's type is '${
        attributeType as string
      }'.  Continuous mapping functions only work with integer, double and long data types. `}</Box>
    )
  }

  if (controlPoints == null || min == null || max == null) {
    return <Box>No continuous mapping exists.</Box>
  } else {
    if (props.visualProperty.type === VisualPropertyValueTypeName.Color) {
      return (
        <ContinuousColorMappingForm
          currentNetworkId={props.currentNetworkId}
          visualProperty={props.visualProperty}
        />
      )
    } else if (
      props.visualProperty.type === VisualPropertyValueTypeName.Number
    ) {
      return <ContinuousNumberMappingForm {...props} />
    } else {
      return <ContinuousDiscreteMappingForm {...props} />
    }
  }
}
