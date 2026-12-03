// The first valid custom graphic will have only pie charts/ring charts/images in the
// default value, mapping and bypass.

export const VALID_PIE_CHART_SLICE_INDEX_RANGE = [1, 16] as const

/** The start angle Cytoscape Desktop uses when a chart omits `cy_startAngle`. */
export const DEFAULT_CHART_START_ANGLE = 0

/**
 * A pie or ring chart's start angle in degrees. Cytoscape Desktop omits
 * `cy_startAngle` at its default, so a chart read from a CX2 (or saved from
 * one) may have none (#842); a non-finite value falls back to the default too.
 */
export const chartStartAngle = (properties: {
  cy_startAngle?: unknown
}): number =>
  typeof properties.cy_startAngle === 'number' &&
  Number.isFinite(properties.cy_startAngle)
    ? properties.cy_startAngle
    : DEFAULT_CHART_START_ANGLE

import { logModel } from '../../../debug'
import { IdType } from '../../IdType'
import { AttributeName, ValueType } from '../../TableModel'
import { Mapper } from '../VisualMappingFunction'
import { MappingFunctionType } from '../VisualMappingFunction/MappingFunctionType'
import { VisualProperty } from '../VisualProperty'
import { VisualPropertyValueType } from '../VisualPropertyValue'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
  ImagePropertiesType,
  isImageCustomGraphicsName,
  PieChartPropertiesType,
  RingChartPropertiesType,
} from '../VisualPropertyValue/CustomGraphicsType'
import { SpecialPropertyName } from './CyjsProperties/CyjsStyleModels/directMappingSelector'
import { normalizeImageSource, wrapSvgDataUriForSize } from './imageSourceImpl'

const CUSTOM_GRAPHIC_SLOT_VP_NAME = /^nodeImageChart[1-9]$/

/**
 * Whether `vpName` is a custom graphics slot (`nodeImageChart1..9`), as
 * opposed to its paired `nodeImageChartSize<n>` or `nodeImageChartPosition<n>`.
 */
export const isCustomGraphicSlotVpName = (vpName: string): boolean =>
  CUSTOM_GRAPHIC_SLOT_VP_NAME.test(vpName)

/** The nine custom graphics slots, in slot order. Size and Position are left out. */
export const getCustomGraphicNodeVps = (
  vps: VisualProperty<VisualPropertyValueType>[],
) => {
  return vps
    .filter((vp) => isCustomGraphicSlotVpName(vp.name))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The number of custom graphics slots, as in Cytoscape Desktop. */
export const CUSTOM_GRAPHIC_SLOT_COUNT = 9

/**
 * Whether a slot draws anything: its default is a graphic, or it has a
 * mapping, or it has a bypass.
 */
export const isCustomGraphicSlotPopulated = (
  vp: VisualProperty<VisualPropertyValueType>,
): boolean =>
  ((vp.defaultValue as CustomGraphicsType | undefined)?.name ??
    CustomGraphicsNameType.None) !== CustomGraphicsNameType.None ||
  vp.mapping !== undefined ||
  vp.bypassMap.size > 0

/**
 * The slot numbers the Style panel lists, ascending: every populated slot,
 * slot 1, and the slots the user added (`addedSlots`).
 */
export const getVisibleCustomGraphicSlots = (
  vps: VisualProperty<VisualPropertyValueType>[],
  addedSlots: readonly number[] = [],
): number[] => {
  const slots = new Set<number>([1, ...addedSlots])
  getCustomGraphicNodeVps(vps).forEach((vp) => {
    if (isCustomGraphicSlotPopulated(vp)) {
      slots.add(Number(vp.name.slice(-1)))
    }
  })
  return [...slots]
    .filter((slot) => slot >= 1 && slot <= CUSTOM_GRAPHIC_SLOT_COUNT)
    .sort((a, b) => a - b)
}

/** Every property except the slots and their paired Size and Position. */
export const getNonCustomGraphicVps = (
  vps: VisualProperty<VisualPropertyValueType>[],
) => {
  return vps.filter((vp) => !vp.name.startsWith('nodeImageChart'))
}

export const getPieBackgroundColorViewModelProp = (
  sliceIndex: number,
): string => {
  // Check if the index is in the valid range
  if (
    sliceIndex < VALID_PIE_CHART_SLICE_INDEX_RANGE[0] ||
    sliceIndex > VALID_PIE_CHART_SLICE_INDEX_RANGE[1]
  ) {
    logModel.info(
      `[CustomGraphicsImpl] getPieBackgroundSizeViewModelProp: Invalid pie chart slice index: ${sliceIndex}. Valid range is ${VALID_PIE_CHART_SLICE_INDEX_RANGE[0]}-${VALID_PIE_CHART_SLICE_INDEX_RANGE[1]}`,
    )
  }

  const propMap: Record<number, SpecialPropertyName> = {
    1: SpecialPropertyName.Pie1BackgroundColor,
    2: SpecialPropertyName.Pie2BackgroundColor,
    3: SpecialPropertyName.Pie3BackgroundColor,
    4: SpecialPropertyName.Pie4BackgroundColor,
    5: SpecialPropertyName.Pie5BackgroundColor,
    6: SpecialPropertyName.Pie6BackgroundColor,
    7: SpecialPropertyName.Pie7BackgroundColor,
    8: SpecialPropertyName.Pie8BackgroundColor,
    9: SpecialPropertyName.Pie9BackgroundColor,
    10: SpecialPropertyName.Pie10BackgroundColor,
    11: SpecialPropertyName.Pie11BackgroundColor,
    12: SpecialPropertyName.Pie12BackgroundColor,
    13: SpecialPropertyName.Pie13BackgroundColor,
    14: SpecialPropertyName.Pie14BackgroundColor,
    15: SpecialPropertyName.Pie15BackgroundColor,
    16: SpecialPropertyName.Pie16BackgroundColor,
  }

  return propMap[sliceIndex] || `pie${sliceIndex}BackgroundColor`
}

export const getPieBackgroundSizeViewModelProp = (
  sliceIndex: number,
): string => {
  // Check if the index is in the valid range
  if (
    sliceIndex < VALID_PIE_CHART_SLICE_INDEX_RANGE[0] ||
    sliceIndex > VALID_PIE_CHART_SLICE_INDEX_RANGE[1]
  ) {
    logModel.info(
      `[CustomGraphicsImpl] getPieBackgroundSizeViewModelProp: Invalid pie chart slice index: ${sliceIndex}. Valid range is ${VALID_PIE_CHART_SLICE_INDEX_RANGE[0]}-${VALID_PIE_CHART_SLICE_INDEX_RANGE[1]}`,
    )
  }

  const propMap: Record<number, SpecialPropertyName> = {
    1: SpecialPropertyName.Pie1BackgroundSize,
    2: SpecialPropertyName.Pie2BackgroundSize,
    3: SpecialPropertyName.Pie3BackgroundSize,
    4: SpecialPropertyName.Pie4BackgroundSize,
    5: SpecialPropertyName.Pie5BackgroundSize,
    6: SpecialPropertyName.Pie6BackgroundSize,
    7: SpecialPropertyName.Pie7BackgroundSize,
    8: SpecialPropertyName.Pie8BackgroundSize,
    9: SpecialPropertyName.Pie9BackgroundSize,
    10: SpecialPropertyName.Pie10BackgroundSize,
    11: SpecialPropertyName.Pie11BackgroundSize,
    12: SpecialPropertyName.Pie12BackgroundSize,
    13: SpecialPropertyName.Pie13BackgroundSize,
    14: SpecialPropertyName.Pie14BackgroundSize,
    15: SpecialPropertyName.Pie15BackgroundSize,
    16: SpecialPropertyName.Pie16BackgroundSize,
  }
  return propMap[sliceIndex] || `pie${sliceIndex}BackgroundSize`
}

/**
 * Returns all custom graphics related property keys as an array
 * @returns Array of custom graphics property keys
 */
export const getCustomGraphicsPropertyKeys = (): string[] => {
  const propertyKeys: string[] = []

  // Add the main pie chart properties
  propertyKeys.push(SpecialPropertyName.PieSize)
  propertyKeys.push(SpecialPropertyName.PieStartAngle)
  propertyKeys.push(SpecialPropertyName.PieHole)

  // Add pie background colors for all valid slice indices (1-16)
  for (
    let i = VALID_PIE_CHART_SLICE_INDEX_RANGE[0];
    i <= VALID_PIE_CHART_SLICE_INDEX_RANGE[1];
    i++
  ) {
    propertyKeys.push(getPieBackgroundColorViewModelProp(i))
  }

  // Add pie background sizes for all valid slice indices (1-16)
  for (
    let i = VALID_PIE_CHART_SLICE_INDEX_RANGE[0];
    i <= VALID_PIE_CHART_SLICE_INDEX_RANGE[1];
    i++
  ) {
    propertyKeys.push(getPieBackgroundSizeViewModelProp(i))
  }

  // Background image layers (images, charts drawn as SVG, gradients)
  propertyKeys.push(SpecialPropertyName.BackgroundImage)
  propertyKeys.push(SpecialPropertyName.BackgroundFit)
  propertyKeys.push(SpecialPropertyName.BackgroundImageCrossorigin)
  propertyKeys.push(SpecialPropertyName.BackgroundImageContainment)
  propertyKeys.push(SpecialPropertyName.BackgroundImageOpacity)
  propertyKeys.push(SpecialPropertyName.BackgroundWidth)
  propertyKeys.push(SpecialPropertyName.BackgroundHeight)
  propertyKeys.push(SpecialPropertyName.BackgroundPositionX)
  propertyKeys.push(SpecialPropertyName.BackgroundPositionY)
  propertyKeys.push(SpecialPropertyName.BackgroundClip)
  propertyKeys.push(SpecialPropertyName.BoundsExpansion)

  return propertyKeys
}

// Support only default values and bypasses for now
export const getFirstValidCustomGraphicVp = (
  vps: VisualProperty<VisualPropertyValueType>[],
): VisualProperty<CustomGraphicsType> | undefined => {
  const customGraphicNodeVps = getCustomGraphicNodeVps(vps)
  // helper to test if a CustomGraphicsType is one of the supported chart/image types
  const isSupportedGraphicsType = (value: CustomGraphicsType) =>
    value.name === CustomGraphicsNameType.PieChart ||
    value.name === CustomGraphicsNameType.RingChart ||
    isImageCustomGraphicsName(value.name)

  const fullyValid = customGraphicNodeVps.find((vp) => {
    const defaultValue = vp.defaultValue as CustomGraphicsType
    const bypassMap = vp.bypassMap

    const isValidDefault = isSupportedGraphicsType(defaultValue)
    const isValidBypass = Array.from(bypassMap.values()).every((v) =>
      isSupportedGraphicsType(v as CustomGraphicsType),
    )

    return isValidDefault && isValidBypass
  })
  if (fullyValid) {
    return fullyValid as VisualProperty<CustomGraphicsType>
  }

  // A slot with a passthrough mapping is valid — the mapper will produce
  // CustomGraphicsType objects at runtime from raw string values
  const passthroughValid = customGraphicNodeVps.find((vp) => {
    return vp.mapping?.type === MappingFunctionType.Passthrough
  })
  if (passthroughValid) {
    return passthroughValid as VisualProperty<CustomGraphicsType>
  }

  // If none of the preferred types are fully valid, pick the first “empty” graphic (None)
  const emptyGraphic = customGraphicNodeVps.find((vp) => {
    const defaultValue = vp.defaultValue as CustomGraphicsType
    return defaultValue.name === CustomGraphicsNameType.None
  })
  if (emptyGraphic) {
    return emptyGraphic as VisualProperty<CustomGraphicsType>
  }

  // No valid or empty graphics found → return undefined
  return undefined
}

export const getSizePropertyForCustomGraphic = (
  value: VisualProperty<VisualPropertyValueType>,
  customGraphicVps: VisualProperty<VisualPropertyValueType>[],
): VisualProperty<VisualPropertyValueType> => {
  const lastCharacter = value.name.slice(-1) // e.g. nodeImageChartSize1 -> 1
  const customGraphicsSizeVP = customGraphicVps.find((vp) => {
    return vp.name === `nodeImageChartSize${lastCharacter}`
  })

  return customGraphicsSizeVP as VisualProperty<VisualPropertyValueType>
}

const sizeValueToCyjsPixelValue = (value: number) => `${value}px`

const angleValueToCyjsPixelValue = (value: number) =>
  `${(((90 - value) % 360) + 360) % 360}deg`
const holeSizeValueToCyjsPixelValue = (value: number) => `${value * 100}%`

const computeCustomGraphicSizeProperties = (
  id: IdType,
  vp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
  row: Record<AttributeName, ValueType>,
) => {
  const { defaultValue, mapping, bypassMap } = vp
  const bypass = bypassMap.get(id)
  if (bypass !== undefined) {
    return bypass as number
  } else if (mapping !== undefined) {
    const attrName: string = mapping.attribute
    const attributeValueAssigned: ValueType | undefined = row[attrName]

    if (attributeValueAssigned !== undefined) {
      const mapper: Mapper | undefined = mappers.get(vp.name)
      if (mapper === undefined) {
        throw new Error(
          `Mapping is defined, but Mapper for ${vp.name} is not found`,
        )
      }
      const computedValue: VisualPropertyValueType = mapper(
        attributeValueAssigned,
      )

      return computedValue as number
    } else {
      return defaultValue as number
    }
  } else {
    return defaultValue as number
  }
}

export const computePieChartProperties = (
  id: IdType,

  value: CustomGraphicsType,
  row: Record<AttributeName, ValueType>,
  widthVp: VisualProperty<VisualPropertyValueType>,
  heightVp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
) => {
  const piePairsToAdd: [string, VisualPropertyValueType][] = []
  const pieValues = value.properties as PieChartPropertiesType

  // Skip rendering when there are no data columns to drive the chart
  if (!pieValues.cy_dataColumns || pieValues.cy_dataColumns.length === 0) {
    return piePairsToAdd
  }

  const totalValue = pieValues.cy_dataColumns.reduce((acc, attribute) => {
    const attributeValue = row[attribute] as number
    const value = attributeValue ?? 0
    return acc + value
  }, 0)

  const width = computeCustomGraphicSizeProperties(id, widthVp, mappers, row)

  const height = computeCustomGraphicSizeProperties(id, heightVp, mappers, row)
  const padding = 4 // padding between pie chart and node border, this is an attempt to render things similarly to Cytoscape Desktop
  const size = Math.min(width, height) - padding

  const angle = chartStartAngle(pieValues)

  piePairsToAdd.push([
    SpecialPropertyName.PieSize,
    sizeValueToCyjsPixelValue(size),
  ])

  piePairsToAdd.push([
    SpecialPropertyName.PieStartAngle,
    angleValueToCyjsPixelValue(angle),
  ])

  const colorsReversed = pieValues.cy_colors.slice().reverse()
  const columnsReversed = pieValues.cy_dataColumns.slice().reverse()
  colorsReversed.forEach((color, index) => {
    const attribute = columnsReversed[index]
    const attributeValue = row[attribute]
    const value = (attributeValue ?? 0) as number
    // Handle division by zero: if totalValue is 0, distribute slices equally
    const percentage =
      totalValue === 0
        ? 1 / colorsReversed.length
        : Math.min(Math.max(0, value / totalValue), 1)
    const percentageToString = `${percentage * 100}%`

    const bgColorSelectorStr = getPieBackgroundColorViewModelProp(index + 1)
    const pieSliceSizeSelectorStr = getPieBackgroundSizeViewModelProp(index + 1)

    piePairsToAdd.push([bgColorSelectorStr, color])
    piePairsToAdd.push([pieSliceSizeSelectorStr, percentageToString])
  })
  return piePairsToAdd
}

export const computeRingChartProperties = (
  id: IdType,

  value: CustomGraphicsType,
  row: Record<AttributeName, ValueType>,
  widthVp: VisualProperty<VisualPropertyValueType>,
  heightVp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
) => {
  const piePairsToAdd: [string, VisualPropertyValueType][] = []
  const pieValues = value.properties as RingChartPropertiesType

  // Skip rendering when there are no data columns to drive the chart
  if (!pieValues.cy_dataColumns || pieValues.cy_dataColumns.length === 0) {
    return piePairsToAdd
  }

  const totalValue = pieValues.cy_dataColumns.reduce((acc, attribute) => {
    const attributeValue = row[attribute] as number
    const value = attributeValue ?? 0
    return acc + value
  }, 0)

  const width = computeCustomGraphicSizeProperties(id, widthVp, mappers, row)

  const height = computeCustomGraphicSizeProperties(id, heightVp, mappers, row)
  const padding = 4 // padding between pie chart and node border, this is an attempt to render things similarly to Cytoscape Desktop
  const size = Math.min(width, height) - padding

  const angle = chartStartAngle(pieValues)

  const holeSize = pieValues.cy_holeSize ?? 0.4

  piePairsToAdd.push([
    SpecialPropertyName.PieSize,
    sizeValueToCyjsPixelValue(size),
  ])

  piePairsToAdd.push([
    SpecialPropertyName.PieStartAngle,
    angleValueToCyjsPixelValue(angle),
  ])

  piePairsToAdd.push([
    SpecialPropertyName.PieHole,
    holeSizeValueToCyjsPixelValue(holeSize),
  ])
  const colorsReversed = pieValues.cy_colors.slice().reverse()
  const columnsReversed = pieValues.cy_dataColumns.slice().reverse()

  colorsReversed.forEach((color, index) => {
    const attribute = columnsReversed[index]
    const attributeValue = row[attribute]
    const value = (attributeValue ?? 0) as number
    // Handle division by zero: if totalValue is 0, distribute slices equally
    const percentage =
      totalValue === 0
        ? 1 / colorsReversed.length
        : Math.min(Math.max(0, value / totalValue), 1)
    const percentageToString = `${percentage * 100}%`

    const bgColorSelectorStr = getPieBackgroundColorViewModelProp(index + 1)
    const pieSliceSizeSelectorStr = getPieBackgroundSizeViewModelProp(index + 1)

    piePairsToAdd.push([bgColorSelectorStr, color])
    piePairsToAdd.push([pieSliceSizeSelectorStr, percentageToString])
  })

  return piePairsToAdd
}

export const computeImageProperties = (
  id: IdType,
  value: CustomGraphicsType,
  row: Record<AttributeName, ValueType>,
  widthVp: VisualProperty<VisualPropertyValueType>,
  heightVp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
): [string, VisualPropertyValueType][] => {
  const pairs: [string, VisualPropertyValueType][] = []
  const imageProps = value.properties as ImagePropertiesType

  if (!imageProps.url) {
    return pairs
  }

  const width = computeCustomGraphicSizeProperties(id, widthVp, mappers, row)
  const height = computeCustomGraphicSizeProperties(id, heightVp, mappers, row)

  // A custom graphic can carry raw `<svg>` markup rather than a URL (Desktop-authored
  // values and hand-edited CX2 both do this). Cytoscape.js only accepts a URL for
  // background-image, so promote the markup to a data URI.
  //
  // Stored values are deliberately NOT held to the scheme policy that gates new
  // input (blob:/file: rejection). Applying it here would silently drop images
  // from existing networks — a product decision, not a refactor. A non-'url'
  // classification therefore falls through with the value untouched.
  const source = normalizeImageSource(imageProps.url)
  const promotedUrl = source.kind === 'url' ? source.url : imageProps.url

  const finalUrl = wrapSvgDataUriForSize(promotedUrl, width, height)

  pairs.push([SpecialPropertyName.BackgroundImage, finalUrl])
  pairs.push([SpecialPropertyName.BackgroundFit, 'contain'])
  // 'null' is a valid Cytoscape.js background-image-crossorigin value meaning "do not
  // set the crossOrigin attribute". This lets images load from servers without CORS
  // headers; the tradeoff is that such images taint the canvas and are excluded from
  // PNG/JPEG export. Use 'anonymous' instead if export fidelity matters more than reach.
  pairs.push([SpecialPropertyName.BackgroundImageCrossorigin, 'null'])

  return pairs
}

export const computeCustomGraphicsProperties = (
  id: IdType,

  value: CustomGraphicsType,
  row: Record<AttributeName, ValueType>,
  widthVp: VisualProperty<VisualPropertyValueType>,
  heightVp: VisualProperty<VisualPropertyValueType>,
  mappers: Map<AttributeName, Mapper>,
) => {
  if (value.name === CustomGraphicsNameType.PieChart) {
    return computePieChartProperties(id, value, row, widthVp, heightVp, mappers)
  } else if (value.name === CustomGraphicsNameType.RingChart) {
    return computeRingChartProperties(
      id,
      value,
      row,
      widthVp,
      heightVp,
      mappers,
    )
  } else if (isImageCustomGraphicsName(value.name)) {
    return computeImageProperties(id, value, row, widthVp, heightVp, mappers)
  }

  return []
}
