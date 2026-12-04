/**
 * Builds the CX2 style aspects (visualProperties, nodeBypasses, edgeBypasses)
 * from a single VisualStyle.
 *
 * Extracted from exporter.ts so the same conversion can run once per named
 * style when exporting a multi-style network (see visualStyleSetConverter.ts),
 * as well as for the standard single-style aspects.
 */
import isEqual from 'lodash/isEqual'

import { IdType } from '../../IdType'
import { translateEdgeIdToCX } from '../../NetworkModel/impl/networkImpl'
import { Table } from '../../TableModel'
import VisualStyleFn, {
  NodeVisualPropertyName,
  VisualProperty,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualStyle,
} from '../../VisualStyleModel'
import {
  getCustomGraphicNodeVps,
  getNonCustomGraphicVps,
} from '../../VisualStyleModel/impl/customGraphicsImpl'
import {
  convertContinuousMappingToCX,
  convertDiscreteMappingToCX,
  convertPassthroughMappingToCX,
  CXVisualMappingFunction,
  cxVisualPropertyConverter,
  CXVisualPropertyValue,
  vpToCX,
} from '../../VisualStyleModel/impl/cxVisualPropertyConverter'
import {
  DEFAULT_CUSTOM_GRAPHICS,
  DEFAULT_CUSTOM_GRAPHICS_POSITION,
  DEFAULT_CUSTOM_GRAPHICS_SIZE,
} from '../../VisualStyleModel/impl/defaultVisualStyle'
import {
  ContinuousMappingFunction,
  DiscreteMappingFunction,
  MappingFunctionType,
  PassthroughMappingFunction,
} from '../../VisualStyleModel/VisualMappingFunction'

// TODO flesh out CX vp types
type CXVPName = string

export interface VisualStyleCx2Aspects {
  /** Content of the `visualProperties` aspect (single-element array). */
  visualProperties: any[]
  /** Content of the `nodeBypasses` aspect. */
  nodeBypasses: Array<{ id: number; v: Record<string, any> }>
  /** Content of the `edgeBypasses` aspect. */
  edgeBypasses: Array<{ id: number; v: Record<string, any> }>
}

/**
 * The CX2 name for a visual property, or undefined when no converter is
 * registered for it.
 *
 * Returns undefined rather than dereferencing: `cxVisualPropertyConverter` is a
 * plain record, so a property this build does not know about (a newer style, a
 * plugin's) threw here and aborted the whole export. Callers skip the unknown
 * property and keep exporting the rest.
 */
const vpNameToCXName = (vpName: VisualPropertyName): string | undefined =>
  cxVisualPropertyConverter[vpName]?.cxVPName

/**
 * Convert one VisualStyle into the three CX2 style aspects.
 *
 * @param vs - Visual style to convert
 * @param nodeTable - Node table (used to check mapping attribute existence)
 * @param edgeTable - Edge table (used to check mapping attribute existence)
 */
export const buildVisualStyleAspects = (
  vs: VisualStyle,
  nodeTable: Table,
  edgeTable: Table,
): VisualStyleCx2Aspects => {
  // accumulate vp defaults for each vp into an object
  const vpDefaultsAccumulator = (
    defaults: { [key: CXVPName]: CXVisualPropertyValue },
    vp: VisualProperty<VisualPropertyValueType>,
  ): { [key: CXVPName]: CXVisualPropertyValue } => {
    const { name, defaultValue } = vp
    const cxVPName = vpNameToCXName(name)
    if (cxVPName === undefined) {
      return defaults
    }
    defaults[cxVPName] = vpToCX(vp.name, defaultValue)
    return defaults
  }

  // accumulate all vp mappings into an object
  const vpMappingsAccumulator = (
    mappings: {
      [key: CXVPName]: CXVisualMappingFunction<CXVisualPropertyValue>
    },
    vp: VisualProperty<VisualPropertyValueType>,
  ): { [key: CXVPName]: CXVisualMappingFunction<CXVisualPropertyValue> } => {
    const { name, mapping } = vp
    const cxVPName = vpNameToCXName(name)
    if (cxVPName === undefined) {
      return mappings
    }
    const attributeName = mapping?.attribute
    // whether attributeName is in nodeTable or edgeTable
    let isNameInTable = false
    if (attributeName) {
      isNameInTable = Object.values(NodeVisualPropertyName).includes(
        name as NodeVisualPropertyName,
      )
        ? nodeTable.columns.map((col) => col.name).includes(attributeName)
        : edgeTable.columns.map((col) => col.name).includes(attributeName)
    }
    if (mapping != null) {
      switch (mapping.type) {
        case MappingFunctionType.Continuous: {
          const convertedMapping = convertContinuousMappingToCX(
            vs,
            vp,
            mapping as ContinuousMappingFunction,
            isNameInTable,
          )
          mappings[cxVPName] = convertedMapping
          break
        }
        case MappingFunctionType.Discrete: {
          const convertedMapping = convertDiscreteMappingToCX(
            vs,
            vp,
            mapping as DiscreteMappingFunction,
            isNameInTable,
          )
          mappings[cxVPName] = convertedMapping
          break
        }
        case MappingFunctionType.Passthrough: {
          const convertedMapping = convertPassthroughMappingToCX(
            vs,
            vp,
            mapping as PassthroughMappingFunction,
            isNameInTable,
          )
          mappings[cxVPName] = convertedMapping
          break
        }
      }
    }
    return mappings
  }

  // accumulate all vp bypasses into an object
  const vpBypassesAccumulator = (
    bypasses: { [key: IdType]: { [key: CXVPName]: CXVisualPropertyValue } },
    vp: VisualProperty<VisualPropertyValueType>,
  ): { [key: IdType]: { [key: CXVPName]: CXVisualPropertyValue } } => {
    const { name, bypassMap } = vp
    const cxVPName = vpNameToCXName(name)
    if (cxVPName === undefined) {
      return bypasses
    }
    bypassMap.forEach((value, id) => {
      if (bypasses[id] == null) {
        bypasses[id] = {}
      }
      bypasses[id][cxVPName] = vpToCX(vp.name, value)
    })
    return bypasses
  }

  const customGraphicNodeVps = getCustomGraphicNodeVps(
    VisualStyleFn.nodeVisualProperties(vs),
  )
  const nonCustomGraphicNodeVps = getNonCustomGraphicVps(
    VisualStyleFn.nodeVisualProperties(vs),
  )
  const allNodeVps = VisualStyleFn.nodeVisualProperties(vs)

  // Separate lists for different purposes
  const customGraphicNodeVpsForDefaults: VisualProperty<VisualPropertyValueType>[] =
    []
  const customGraphicNodeVpsForMappings: VisualProperty<VisualPropertyValueType>[] =
    []
  const customGraphicNodeVpsForBypasses: VisualProperty<VisualPropertyValueType>[] =
    []

  // A slot's Size and Position are exported on their own terms: a mapping or
  // bypass on either survives export even when the graphic itself has none.
  // Their defaults are written whenever anything in the slot is in use. The
  // graphic's own default is written only when it is not None.
  for (let i = 1; i <= 9; i++) {
    const customGraphicVp = customGraphicNodeVps.find(
      (v) => v.name === `nodeImageChart${i}`,
    )
    const pairedVps = [
      allNodeVps.find((v) => v.name === `nodeImageChartSize${i}`),
      allNodeVps.find((v) => v.name === `nodeImageChartPosition${i}`),
    ].filter(
      (vp): vp is VisualProperty<VisualPropertyValueType> => vp !== undefined,
    )

    // Desktop CX2 has no None sentinel, so a None default is never written.
    const hasGraphicDefault =
      customGraphicVp !== undefined &&
      !isEqual(customGraphicVp.defaultValue, DEFAULT_CUSTOM_GRAPHICS)
    const graphicInUse =
      customGraphicVp !== undefined &&
      (hasGraphicDefault ||
        customGraphicVp.mapping !== undefined ||
        customGraphicVp.bypassMap.size > 0)
    const pairedInUse = pairedVps.some(
      (vp) =>
        vp.mapping !== undefined ||
        vp.bypassMap.size > 0 ||
        !isEqual(
          vp.defaultValue,
          vp.name.startsWith('nodeImageChartSize')
            ? DEFAULT_CUSTOM_GRAPHICS_SIZE
            : DEFAULT_CUSTOM_GRAPHICS_POSITION,
        ),
    )

    if (customGraphicVp !== undefined) {
      if (hasGraphicDefault) {
        customGraphicNodeVpsForDefaults.push(customGraphicVp)
      }
      if (customGraphicVp.mapping !== undefined) {
        customGraphicNodeVpsForMappings.push(customGraphicVp)
      }
      if (customGraphicVp.bypassMap.size > 0) {
        customGraphicNodeVpsForBypasses.push(customGraphicVp)
      }
    }
    for (const vp of pairedVps) {
      if (graphicInUse || pairedInUse) {
        customGraphicNodeVpsForDefaults.push(vp)
      }
      if (vp.mapping !== undefined) {
        customGraphicNodeVpsForMappings.push(vp)
      }
      if (vp.bypassMap.size > 0) {
        customGraphicNodeVpsForBypasses.push(vp)
      }
    }
  }

  // Create separate property lists for each purpose
  const nodePropertiesForDefaults = [
    ...nonCustomGraphicNodeVps,
    ...customGraphicNodeVpsForDefaults,
  ]

  const nodePropertiesForMappings = [
    ...nonCustomGraphicNodeVps,
    ...customGraphicNodeVpsForMappings,
  ]

  const nodePropertiesForBypasses = [
    ...nonCustomGraphicNodeVps,
    ...customGraphicNodeVpsForBypasses,
  ]

  const visualProperties = [
    {
      default: {
        network: VisualStyleFn.networkVisualProperties(vs).reduce(
          vpDefaultsAccumulator,
          {},
        ),
        edge: VisualStyleFn.edgeVisualProperties(vs).reduce(
          vpDefaultsAccumulator,
          {},
        ),
        node: nodePropertiesForDefaults.reduce(vpDefaultsAccumulator, {}),
      },
      nodeMapping: nodePropertiesForMappings.reduce(
        (mappings, vp) => {
          // Include properties with mappings
          if (vp.mapping != null) {
            return vpMappingsAccumulator(mappings, vp)
          }
          return mappings
        },
        {} as {
          [key: CXVPName]: CXVisualMappingFunction<CXVisualPropertyValue>
        },
      ) as any,
      edgeMapping: VisualStyleFn.edgeVisualProperties(vs)
        .filter((vp) => vp.mapping != null)
        .reduce(vpMappingsAccumulator, {}),
    },
  ]

  // Process bypasses: include size/position in bypass value objects when custom graphic has bypass
  const bypassesMap = nodePropertiesForBypasses
    .filter((vp) => vp.bypassMap.size > 0)
    .reduce(vpBypassesAccumulator, {})

  // Add size/position as defaults to bypass value objects for custom graphics with bypasses
  for (let i = 1; i <= 9; i++) {
    const customGraphicVpName = `nodeImageChart${i}` as NodeVisualPropertyName
    const customGraphicVp = allNodeVps.find(
      (v) => v.name === customGraphicVpName,
    )

    if (customGraphicVp && customGraphicVp.bypassMap.size > 0) {
      const customGraphicSizeVpName =
        `nodeImageChartSize${i}` as NodeVisualPropertyName
      const customGraphicPositionVpName =
        `nodeImageChartPosition${i}` as NodeVisualPropertyName
      const customGraphicSizeVp = allNodeVps.find(
        (v) => v.name === customGraphicSizeVpName,
      )
      const customGraphicPositionVp = allNodeVps.find(
        (v) => v.name === customGraphicPositionVpName,
      )

      // Add size/position to each bypass value object
      customGraphicVp.bypassMap.forEach((_, id) => {
        if (bypassesMap[id]) {
          if (customGraphicSizeVp) {
            const cxVPName = vpNameToCXName(customGraphicSizeVp.name)
            if (cxVPName !== undefined && !bypassesMap[id][cxVPName]) {
              bypassesMap[id][cxVPName] = vpToCX(
                customGraphicSizeVp.name,
                customGraphicSizeVp.defaultValue,
              )
            }
          }
          if (customGraphicPositionVp) {
            const cxVPName = vpNameToCXName(customGraphicPositionVp.name)
            if (cxVPName !== undefined && !bypassesMap[id][cxVPName]) {
              bypassesMap[id][cxVPName] = vpToCX(
                customGraphicPositionVp.name,
                customGraphicPositionVp.defaultValue,
              )
            }
          }
        }
      })
    }
  }

  const nodeBypasses = Object.entries(bypassesMap).map(([id, bypassObj]) => {
    return {
      id: parseInt(id),
      v: bypassObj,
    }
  })

  const edgeBypasses = Object.entries(
    VisualStyleFn.edgeVisualProperties(vs)
      .filter((vp) => vp.bypassMap.size > 0)
      .reduce(vpBypassesAccumulator, {}),
  ).map(([id, bypassObj]) => {
    return {
      id: parseInt(translateEdgeIdToCX(id)),
      v: bypassObj,
    }
  })

  return { visualProperties, nodeBypasses, edgeBypasses }
}
