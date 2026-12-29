/**
 * CX2 Format Conversion Utilities
 *
 * Functions for converting CX2 format data to internal application models.
 */
import { CyNetwork } from '../../CyNetworkModel'
import { Network, NetworkAttributes } from '../../NetworkModel'
import { OpaqueAspects } from '../../OpaqueAspectModel'
import { Table } from '../../TableModel'
import { NetworkView } from '../../ViewModel'
import { VisualStyle, VisualStyleSet } from '../../VisualStyleModel'
import { createStyleSet } from '../../VisualStyleModel/impl/visualStyleSetImpl'
import { VisualStyleOptions } from '../../VisualStyleModel/VisualStyleOptions'
import { Cx2 } from '../Cx2'
import { CoreAspectTag } from '../Cx2/CoreAspectTag'
import {
  createNetworkAttributesFromCx,
  createNetworkFromCx,
  createTablesFromCx,
  createViewModelFromCX,
  createVisualStyleFromCx,
  createVisualStyleOptionsFromCx,
  CY_WEB_VISUAL_STYLES_ASPECT_TAG,
  nameForUnnamedStyle,
  parseCyWebVisualStylesAspect,
} from './converters'
import { getOptionalAspects, getStyleDependencies } from './extractor'
import { mergeDuplicateColumns } from './mergeDuplicateColumns'
import { validateCX2 } from './validator'

export interface Cx2ConversionOptions {
  /**
   * Keep columns whose names differ only by case instead of merging them. For
   * a network that is already saved (on NDEx, or copied from the workspace):
   * those are left as they are (#951).
   */
  readonly keepDuplicateColumns?: boolean
}

/**
 * Create network data from CX2 format
 *
 * Converts CX2 format data into a complete CyNetwork object with all components:
 * network topology, tables, visual style, network views, network attributes,
 * visual style options, optional aspects, and undo/redo stack.
 *
 * **Note:** This function does NOT validate the CX2 data. It assumes the data is already valid.
 * For external/untrusted CX2 data, use `getCyNetworkFromCx2` instead, which validates before conversion.
 *
 * @param networkId - Unique identifier for the network
 * Columns whose names differ only by case are merged as Cytoscape Desktop
 * does, unless `options.keepDuplicateColumns` is set.
 *
 * @param networkId - Unique identifier for the network
 * @param cxInput - CX2 data object (assumed to be valid)
 * @param options - Conversion options
 * @returns CyNetwork object with all network data
 * @throws ColumnTypeConflictError when a value would be written to a merged
 *   column of another declared type
 */
export const createCyNetworkFromCx2 = (
  networkId: string,
  cxInput: Cx2,
  options?: Cx2ConversionOptions,
): CyNetwork => {
  const cxData: Cx2 =
    options?.keepDuplicateColumns === true
      ? cxInput
      : mergeDuplicateColumns(cxInput)
  const network: Network = createNetworkFromCx(networkId, cxData)
  const [nodeTable, edgeTable]: [Table, Table] = createTablesFromCx(
    networkId,
    cxData,
  )
  const visualStyle: VisualStyle = createVisualStyleFromCx(cxData)
  const dependencies = getStyleDependencies(cxData)
  // The complete named-style set. undefined when the cyWebVisualStyles
  // aspect is absent OR unusable (malformed / newer major version) — in the
  // unusable case the RAW aspect stays in otherAspects below so it survives
  // the next export instead of being destroyed.
  const parsedStyleSet: VisualStyleSet | undefined =
    parseCyWebVisualStylesAspect(cxData, visualStyle, dependencies)
  const visualStyleSet: VisualStyleSet =
    parsedStyleSet ??
    createStyleSet(visualStyle, nameForUnnamedStyle(cxData), dependencies)
  const networkView: NetworkView = createViewModelFromCX(networkId, cxData)
  const networkAttributes: NetworkAttributes = createNetworkAttributesFromCx(
    networkId,
    cxData,
  )
  const visualStyleOptions: VisualStyleOptions =
    createVisualStyleOptionsFromCx(cxData)
  // When the style-set aspect was faithfully consumed into visualStyleSet,
  // drop the raw copy (it would re-export a stale version later). When it
  // could NOT be consumed, keep it for opaque passthrough.
  const otherAspects: OpaqueAspects[] = getOptionalAspects(cxData).filter(
    (aspect) =>
      parsedStyleSet === undefined ||
      Object.keys(aspect)[0] !== CY_WEB_VISUAL_STYLES_ASPECT_TAG,
  )

  const undoRedoStack = {
    undoStack: [],
    redoStack: [],
  }

  // A file with no style aspect still gets the converter's default style
  // above; the network should use Minimal instead (#1060)
  const sourceHasStyle =
    parsedStyleSet !== undefined ||
    cxData.some((aspect) =>
      Object.prototype.hasOwnProperty.call(
        aspect,
        CoreAspectTag.VisualProperties,
      ),
    )

  return {
    network,
    nodeTable,
    edgeTable,
    visualStyle,
    visualStyleSet,
    ...(sourceHasStyle ? {} : { sourceHasStyle: false }),
    networkViews: [networkView],
    networkAttributes,
    visualStyleOptions,
    otherAspects,
    undoRedoStack,
  }
}

/**
 * Get a CyNetwork from CX2 data with validation
 *
 * Validates the CX2 data before converting it to a CyNetwork. This is the recommended
 * function to use when loading CX2 data from external sources (file uploads, NDEx API,
 * URLs, service apps, etc.) to ensure data integrity and application stability.
 *
 * If validation fails, throws an Error with a formatted error message.
 *
 * @param networkId - Unique identifier for the network
 * @param cxData - CX2 data object to validate and convert
 * @param options - Conversion options
 * @returns CyNetwork object with all network data
 * @throws Error if CX2 data validation fails
 *
 * @example
 * ```typescript
 * try {
 *   const network = getCyNetworkFromCx2(networkId, cxData)
 *   // Use network...
 * } catch (error) {
 *   // Handle validation error
 *   console.error('Invalid CX2 network:', error.message)
 * }
 * ```
 */
export const getCyNetworkFromCx2 = (
  networkId: string,
  cxData: Cx2,
  options?: Cx2ConversionOptions,
): CyNetwork => {
  const validationResult = validateCX2(cxData)
  if (!validationResult.isValid) {
    throw new Error(
      validationResult.errorMessage ??
        'Invalid CX2 network: Unknown validation error',
    )
  }
  return createCyNetworkFromCx2(networkId, cxData, options)
}
