// Custom graphics slot helpers and the Cytoscape.js property names the
// renderer writes for them. `computeNodeCustomGraphics`
// (customGraphics/customGraphicsLayers.ts) computes what each node draws.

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
import { VisualProperty } from '../VisualProperty'
import { VisualPropertyValueType } from '../VisualPropertyValue'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
} from '../VisualPropertyValue/CustomGraphicsType'
import { SpecialPropertyName } from './CyjsProperties/CyjsStyleModels/directMappingSelector'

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
