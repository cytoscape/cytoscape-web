import { CxValue } from '../../CxModel/Cx2/CxValue'
import { ValueTypeName } from '../../TableModel'
import {
  ContinuousMappingFunction,
  DiscreteMappingFunction,
  PassthroughMappingFunction,
  VisualProperty,
  VisualStyle,
} from '..'
import { VisualPropertyName } from '../VisualPropertyName'
import {
  ColorType,
  CustomGraphicsType,
  EdgeArrowShapeType,
  EdgeLineType,
  FontType,
  NodeBorderLineType,
  NodeLabelPositionType,
  NodeShapeType,
  VisibilityType,
  VisualPropertyValueType,
} from '../VisualPropertyValue'
import {
  CustomGraphicsNameType,
  CustomGraphicsPositionType,
  ImagePropertiesType,
  isImageCustomGraphicsName,
  isSvgImageUrl,
} from '../VisualPropertyValue/CustomGraphicsType'
import {
  customGraphicsProperties,
  parseDesktopGraphicText,
} from './customGraphics/customGraphicsData'
import {
  DEFAULT_CUSTOM_GRAPHICS,
  DEFAULT_CUSTOM_GRAPHICS_POSITION,
  DEFAULT_CUSTOM_GRAPHICS_SIZE,
} from './defaultVisualStyle'

type CXLabelPositionValueType = 'center' | 'top' | 'bottom' | 'left' | 'right'
export interface CXLabelPositionType {
  HORIZONTAL_ALIGN: CXLabelPositionValueType
  VERTICAL_ALIGN: CXLabelPositionValueType
  HORIZONTAL_ANCHOR: CXLabelPositionValueType
  VERTICAL_ANCHOR: CXLabelPositionValueType
  MARGIN_X: number
  MARGIN_Y: number
  JUSTIFICATION: CXLabelPositionValueType
}

export type CXCustomGraphicsType = CustomGraphicsType

interface CXFontFaceType {
  FONT_FAMILY: 'serif' | 'sans-serif' | 'monospace'
  FONT_STYLE: 'normal' | 'bold'
  FONT_WEIGHT: string
}

export type CXVisualPropertyValue =
  | VisualPropertyValueType
  | CXLabelPositionType
  | CXFontFaceType
  | CXLabelPositionType
  | CXCustomGraphicsType
  | CustomGraphicsPositionType

export interface CXDiscreteMappingFunction<T> {
  type: 'DISCRETE'
  definition: {
    attribute: string
    map: Array<{
      v: CxValue
      vp: T
    }>
    type?: ValueTypeName
  }
}

export interface CXPassthroughMappingFunction {
  type: 'PASSTHROUGH'
  definition: {
    attribute: string
    type?: ValueTypeName
  }
}

export interface CXContinuousMappingFunction<T> {
  type: 'CONTINUOUS'
  definition: {
    attribute: string
    map: Array<{
      max?: number
      min?: number
      maxVPValue?: T
      minVPValue?: T
      includeMax: boolean
      includeMin: boolean
    }>
    type?: ValueTypeName
  }
}

export type CXVisualMappingFunction<T> =
  | CXDiscreteMappingFunction<T>
  | CXContinuousMappingFunction<T>
  | CXPassthroughMappingFunction

export type CXId = number

// A node custom-graphics *value* slot (NODE_CUSTOMGRAPHICS_1..9), as opposed to its
// paired size (NODE_CUSTOMGRAPHICS_SIZE_n) or position (NODE_CUSTOMGRAPHICS_POSITION_n).
const isCustomGraphicVpName = (vpName: string): boolean =>
  vpName.startsWith('nodeImageChart') &&
  !vpName.startsWith('nodeImageChartSize') &&
  !vpName.startsWith('nodeImageChartPosition')

const isNoneCustomGraphic = (vpValue: VisualPropertyValueType): boolean =>
  typeof vpValue === 'object' &&
  vpValue !== null &&
  (vpValue as CustomGraphicsType).type === 'none'

/**
 * The class names of Cytoscape Desktop's null custom graphic, its "no graphic"
 * value: the current class and the one older Desktop versions wrote.
 */
export const NULL_CUSTOM_GRAPHICS_NAMES: readonly string[] = [
  'org.cytoscape.cg.model.NullCustomGraphics',
  'org.cytoscape.ding.customgraphics.NullCustomGraphics',
]

/**
 * The CX2 form of a None custom graphic: Desktop's null graphic. Desktop has
 * no custom graphics factory named `none`, so `{type:'none'}` is never
 * written. ndex-object-model's `CustomGraphics.toCX1String` turns this value
 * into Desktop's own serialization,
 * `org.cytoscape.cg.model.NullCustomGraphics,0,[ Remove Graphics ],`.
 */
export const nullCustomGraphicsCx = (): CXCustomGraphicsType =>
  ({
    type: 'image',
    name: NULL_CUSTOM_GRAPHICS_NAMES[0],
    properties: { id: 0, url: '[ Remove Graphics ]', tag: '' },
  }) as CXCustomGraphicsType

/**
 * Whether a CX2 custom graphics value means "no graphic": Desktop's null
 * graphic under either class name, with any type and properties, its CX1
 * string (`<class>,<id>,<name>,<tag>`), or the `{type:'none'}` value
 * Cytoscape Web wrote before it exported the null graphic.
 */
const isNoneCustomGraphicCx = (cxVPValue: unknown): boolean => {
  if (typeof cxVPValue === 'string') {
    return NULL_CUSTOM_GRAPHICS_NAMES.some(
      (name) => cxVPValue === name || cxVPValue.startsWith(`${name},`),
    )
  }
  if (typeof cxVPValue !== 'object' || cxVPValue === null) return false
  const { type, name } = cxVPValue as { type?: unknown; name?: unknown }
  return (
    type === 'none' ||
    (typeof name === 'string' && NULL_CUSTOM_GRAPHICS_NAMES.includes(name))
  )
}

export const vpToCX = (
  vpName: VisualPropertyName,
  vpValue: VisualPropertyValueType,
): CXVisualPropertyValue => {
  const defaultFontValue: CXVisualPropertyValue = {
    FONT_FAMILY: 'sans-serif',
    FONT_STYLE: 'normal',
    FONT_WEIGHT: 'normal',
  }

  if (vpName === 'nodeLabelFont' || vpName === 'edgeLabelFont') {
    return Object.assign({}, defaultFontValue, { FONT_FAMILY: vpValue })
  }

  // Cytoscape Desktop expects Custom Graphic Sizes to be floating point Doubles (e.g., 50.0).
  // JavaScript's JSON.stringify truncates `.0` from whole numbers (50.0 -> 50),
  // which causes Cytoscape Desktop's CX2 importer to crash with a ClassCastException (Integer cannot be cast to Double).
  // Exporting as a formatted string ("50.0") forces Cytoscape Desktop to gracefully parse it as a Double.
  // Only a whole number needs the added `.0`; any other size is written with
  // every digit it has ("33.25"), so it reads back as the same number.
  // A size that is already a string (e.g. "50.0" carried over from a Desktop
  // import) or otherwise malformed is written unchanged rather than throwing
  // and aborting the whole export.
  if (vpName.startsWith('nodeImageChartSize')) {
    return (
      typeof vpValue === 'number' && Number.isFinite(vpValue)
        ? Number.isInteger(vpValue)
          ? vpValue.toFixed(1)
          : String(vpValue)
        : vpValue
    ) as any
  }

  // Cytoscape Desktop throws a NullPointerException during view creation if an image Custom Graphic
  // is missing the 'tag' or 'id' properties. We inject them here to ensure compatibility.
  // Only the two image classes this build knows are rewritten; any other class (e.g. one a
  // Desktop app registers) exports unchanged, as the App API validation promises.
  if (isCustomGraphicVpName(vpName)) {
    // None is written as Desktop's null graphic in a default, a bypass and
    // both mapping types. `VPCustomGraphicsConverter` reads it back as None.
    if (isNoneCustomGraphic(vpValue)) {
      return nullCustomGraphicsCx()
    }
    // A missing or non-object value (a mapping without a fallback, a control
    // point without `vpValue`) is written unchanged rather than throwing: the
    // style fingerprint and the CX2 export both pass such values through here.
    if (typeof vpValue !== 'object' || vpValue === null) {
      return vpValue as CXVisualPropertyValue
    }
    const cg = vpValue as CustomGraphicsType
    if (cg.type === 'image' && isImageCustomGraphicsName(cg.name)) {
      const imgProps = customGraphicsProperties(
        cg,
      ) as Partial<ImagePropertiesType>
      // A malformed stored value may carry a non-string url; treat it as absent.
      const url = typeof imgProps.url === 'string' ? imgProps.url : ''
      // Desktop uses different custom-graphics factories for vector vs. raster images;
      // labeling SVG content as the bitmap class makes Desktop raster-decode it and draw
      // a "?" placeholder. Pick the class (and its conventional tag) from the URL content.
      const isSvg = isSvgImageUrl(url)

      // Generate a deterministic unique ID based on the URL to prevent collisions
      // if multiple different images are exported. Cytoscape Desktop requires unique IDs.
      let urlHash = 0
      for (let i = 0; i < url.length; i++) {
        urlHash = (urlHash << 5) - urlHash + url.charCodeAt(i)
        urlHash |= 0
      }
      const uniqueId = Math.abs(urlHash) || 1

      return {
        ...cg,
        name: isSvg
          ? CustomGraphicsNameType.SVGImage
          : CustomGraphicsNameType.Image,
        properties: {
          ...imgProps,
          tag: imgProps.tag ?? (isSvg ? 'vector image' : 'bitmap image'),
          id: imgProps.id ?? uniqueId,
        },
      } as any
    }
  }

  return vpValue as CXVisualPropertyValue
}

export const convertPassthroughMappingToCX = (
  vs: VisualStyle,
  vp: VisualProperty<VisualPropertyValueType>,
  mapping: PassthroughMappingFunction,
  isNameInTable: boolean,
): CXPassthroughMappingFunction => {
  const { attribute } = mapping

  return {
    type: 'PASSTHROUGH',
    definition: {
      attribute,
      ...(isNameInTable ? {} : { type: mapping.attributeType }),
    },
  }
}

export const convertDiscreteMappingToCX = (
  vs: VisualStyle,
  vp: VisualProperty<VisualPropertyValueType>,
  mapping: DiscreteMappingFunction,
  isNameInTable: boolean,
): CXDiscreteMappingFunction<CXVisualPropertyValue> => {
  const { vpValueMap, attribute } = mapping

  // A None custom graphics entry is kept: `vpToCX` writes it as Desktop's
  // null graphic, so the attribute value shows no graphic instead of the slot
  // default.
  return {
    type: 'DISCRETE',
    definition: {
      attribute,
      map: Array.from(vpValueMap.entries()).map(([value, vpValue]) => ({
        v: value,
        vp: vpToCX(vp.name, vpValue),
      })),
      ...(isNameInTable ? {} : { type: mapping.attributeType }),
    },
  }
}
export const convertContinuousMappingToCX = (
  vs: VisualStyle,
  vp: VisualProperty<VisualPropertyValueType>,
  mapping: ContinuousMappingFunction,
  isNameInTable: boolean,
): CXContinuousMappingFunction<CXVisualPropertyValue> => {
  const { min, max, controlPoints, attribute, ltMinVpValue, gtMaxVpValue } =
    mapping

  const intervals = []

  // A None custom graphic in a region, in ltMin or in gtMax is written by
  // `vpToCX` as Desktop's null graphic.
  for (let i = 0; i < controlPoints.length - 1; i++) {
    const curr = controlPoints[i]
    const next = controlPoints[i + 1]

    if (curr != null && next != null) {
      intervals.push({
        min: curr.value as number,
        max: next.value as number,
        minVPValue: vpToCX(vp.name, curr.vpValue),
        maxVPValue: vpToCX(vp.name, next.vpValue),
        includeMin: curr.inclusive ?? true,
        includeMax: next.inclusive ?? true,
      })
    }
  }

  return {
    type: 'CONTINUOUS',
    definition: {
      map: [
        {
          max: min.value as number,
          maxVPValue: vpToCX(vp.name, ltMinVpValue),
          includeMax: min.inclusive ?? false,
          includeMin: false, // dummy value, not actually used here
        },
        ...intervals,
        {
          min: max.value as number,
          minVPValue: vpToCX(vp.name, gtMaxVpValue),
          includeMin: max.inclusive ?? false,
          includeMax: false, // dummy value, not actually used here
        },
      ],
      attribute,
      ...(isNameInTable ? {} : { type: mapping.attributeType }),
    },
  }
}

export interface CXVisualPropertyConverter<T> {
  cxVPName: string
  valueConverter: (cxVPValue: CXVisualPropertyValue) => T
}

export const VPColorConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<ColorType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): ColorType =>
      cxVPValue as ColorType,
  }
}
export const VPStringConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<string> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): string =>
      cxVPValue as string,
  }
}

export const VPNumberConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<number> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): number =>
      typeof cxVPValue === 'string'
        ? parseFloat(cxVPValue)
        : (cxVPValue as number),
  }
}
export const VPFontTypeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<FontType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): FontType =>
      (cxVPValue as CXFontFaceType).FONT_FAMILY as FontType,
  }
}

export const VPNodeBorderLineTypeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<NodeBorderLineType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): NodeBorderLineType =>
      cxVPValue as NodeBorderLineType,
  }
}

export const VPNodeShapeTypeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<NodeShapeType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): NodeShapeType =>
      cxVPValue as NodeShapeType,
  }
}

export const VPVisibilityTypeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<VisibilityType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): VisibilityType =>
      cxVPValue as VisibilityType,
  }
}

export const VPEdgeLineTypeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<EdgeLineType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): EdgeLineType =>
      cxVPValue as EdgeLineType,
  }
}

export const VPEdgeArrowShapeTypeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<EdgeArrowShapeType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): EdgeArrowShapeType =>
      cxVPValue === EdgeArrowShapeType.Arrow
        ? EdgeArrowShapeType.Triangle
        : (cxVPValue as EdgeArrowShapeType),
  }
}
export const VPBooleanConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<boolean> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): boolean =>
      cxVPValue as boolean,
  }
}

export const VPNodeLabelPositionConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<NodeLabelPositionType> => {
  return {
    cxVPName,
    valueConverter: (cxVPValue: CXVisualPropertyValue): NodeLabelPositionType =>
      cxVPValue as NodeLabelPositionType,
  }
}

export const VPPieSizeConverter = (): CXVisualPropertyConverter<string> => {
  return {
    cxVPName: 'VPPrecentageConverter',
    valueConverter: (): string => '80%',
  }
}

export const VPCustomGraphicsSizeConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<number> => {
  return {
    cxVPName,
    // Cytoscape Web exports sizes as strings ("50.0", see vpToCX); Desktop
    // writes numbers. A missing or unparseable size takes the default.
    valueConverter: (cxVPValue?: CXVisualPropertyValue): number => {
      const size =
        typeof cxVPValue === 'string' ? parseFloat(cxVPValue) : cxVPValue
      return typeof size === 'number' && Number.isFinite(size)
        ? size
        : DEFAULT_CUSTOM_GRAPHICS_SIZE
    },
  }
}

export const VPCustomGraphicsConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<CustomGraphicsType> => {
  return {
    cxVPName,
    // A value without a plain-object `properties` gets `{}`, so the renderer
    // and editors never read a key of undefined. Desktop's null graphic (as an
    // object or its CX1 string) and the older `{type:'none'}` become the
    // internal None value here, before the Style panel or App API validation
    // reads them.
    // Any other string in the CX1 form `<class>:<json>` is read as that chart
    // or gradient. Any other non-object value is returned unchanged, so export
    // writes back what the file held.
    valueConverter: (cxVPValue?: CXVisualPropertyValue): CustomGraphicsType => {
      if (!cxVPValue || isNoneCustomGraphicCx(cxVPValue)) {
        return DEFAULT_CUSTOM_GRAPHICS
      }
      if (typeof cxVPValue === 'string') {
        const parsed = parseDesktopGraphicText(cxVPValue)
        return parsed?.status === 'ok'
          ? parsed.graphic
          : (cxVPValue as unknown as CustomGraphicsType)
      }
      if (typeof cxVPValue !== 'object' || Array.isArray(cxVPValue)) {
        return cxVPValue as unknown as CustomGraphicsType
      }
      const value = cxVPValue as CustomGraphicsType
      const properties = customGraphicsProperties(value)
      return properties === value.properties
        ? value
        : ({ ...value, properties } as CustomGraphicsType)
    },
  }
}

export const VPCustomGraphicsPositionConverter = (
  cxVPName: string,
): CXVisualPropertyConverter<CustomGraphicsPositionType> => {
  return {
    cxVPName,
    valueConverter: (
      cxVPValue?: CXVisualPropertyValue,
    ): CustomGraphicsPositionType =>
      cxVPValue
        ? (cxVPValue as CustomGraphicsPositionType)
        : DEFAULT_CUSTOM_GRAPHICS_POSITION,
  }
}

// lookup table of visual style property names to cx property names
export const cxVisualPropertyConverter: Record<
  VisualPropertyName,
  CXVisualPropertyConverter<VisualPropertyValueType>
> = {
  nodeShape: VPNodeShapeTypeConverter('NODE_SHAPE'),
  nodeBorderColor: VPColorConverter('NODE_BORDER_COLOR'),
  nodeBorderLineType: VPColorConverter('NODE_BORDER_STYLE'),
  nodeBorderWidth: VPNumberConverter('NODE_BORDER_WIDTH'),
  nodeBorderOpacity: VPNumberConverter('NODE_BORDER_OPACITY'),
  nodeHeight: VPNumberConverter('NODE_HEIGHT'),
  nodeWidth: VPNumberConverter('NODE_WIDTH'),
  nodeBackgroundColor: VPColorConverter('NODE_BACKGROUND_COLOR'),
  nodeLabel: VPStringConverter('NODE_LABEL'),
  nodeLabelColor: VPColorConverter('NODE_LABEL_COLOR'),
  nodeLabelFontSize: VPNumberConverter('NODE_LABEL_FONT_SIZE'),
  nodeLabelFont: VPFontTypeConverter('NODE_LABEL_FONT_FACE'),
  nodeLabelPosition: VPNodeLabelPositionConverter('NODE_LABEL_POSITION'),
  nodeLabelRotation: VPNumberConverter('NODE_LABEL_ROTATION'),
  nodeLabelOpacity: VPNumberConverter('NODE_LABEL_OPACITY'),
  // nodePositionX: VPNumberConverter('NODE_X_LOCATION'),
  // nodePositionY: VPNumberConverter('NODE_Y_LOCATION'),
  // nodePositionZ: VPNumberConverter('NODE_Z_LOCATION'),
  nodeOpacity: VPNumberConverter('NODE_BACKGROUND_OPACITY'),
  nodeVisibility: VPVisibilityTypeConverter('NODE_VISIBILITY'),
  nodeSelectedPaint: VPColorConverter('NODE_SELECTED_PAINT'),
  nodeMaxLabelWidth: VPNumberConverter('NODE_LABEL_MAX_WIDTH'),
  nodeZOrder: VPNumberConverter('NODE_Z_LOCATION'),
  nodeImageChart1: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_1'),
  nodeImageChart2: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_2'),
  nodeImageChart3: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_3'),
  nodeImageChart4: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_4'),
  nodeImageChart5: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_5'),
  nodeImageChart6: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_6'),
  nodeImageChart7: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_7'),
  nodeImageChart8: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_8'),
  nodeImageChart9: VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_9'),
  nodeImageChartPosition1: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_1',
  ),
  nodeImageChartPosition2: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_2',
  ),
  nodeImageChartPosition3: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_3',
  ),
  nodeImageChartPosition4: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_4',
  ),
  nodeImageChartPosition5: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_5',
  ),
  nodeImageChartPosition6: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_6',
  ),
  nodeImageChartPosition7: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_7',
  ),
  nodeImageChartPosition8: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_8',
  ),
  nodeImageChartPosition9: VPCustomGraphicsPositionConverter(
    'NODE_CUSTOMGRAPHICS_POSITION_9',
  ),
  nodeImageChartSize1: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_1',
  ),
  nodeImageChartSize2: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_2',
  ),
  nodeImageChartSize3: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_3',
  ),
  nodeImageChartSize4: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_4',
  ),
  nodeImageChartSize5: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_5',
  ),
  nodeImageChartSize6: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_6',
  ),
  nodeImageChartSize7: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_7',
  ),
  nodeImageChartSize8: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_8',
  ),
  nodeImageChartSize9: VPCustomGraphicsSizeConverter(
    'NODE_CUSTOMGRAPHICS_SIZE_9',
  ),

  edgeLineType: VPEdgeLineTypeConverter('EDGE_LINE_STYLE'),
  edgeLineColor: VPColorConverter('EDGE_LINE_COLOR'),
  edgeWidth: VPNumberConverter('EDGE_WIDTH'),
  edgeTargetArrowShape: VPEdgeArrowShapeTypeConverter(
    'EDGE_TARGET_ARROW_SHAPE',
  ),
  edgeSourceArrowShape: VPEdgeArrowShapeTypeConverter(
    'EDGE_SOURCE_ARROW_SHAPE',
  ),
  edgeTargetArrowColor: VPColorConverter('EDGE_TARGET_ARROW_COLOR'),
  edgeSourceArrowColor: VPColorConverter('EDGE_SOURCE_ARROW_COLOR'),
  edgeLabel: VPStringConverter('EDGE_LABEL'),
  edgeLabelColor: VPColorConverter('EDGE_LABEL_COLOR'),
  edgeLabelFontSize: VPNumberConverter('EDGE_LABEL_FONT_SIZE'),
  edgeLabelFont: VPFontTypeConverter('EDGE_LABEL_FONT_FACE'),
  edgeLabelRotation: VPNumberConverter('EDGE_LABEL_ROTATION'),
  // edgeLabelAutoRotation: VPBooleanConverter('EDGE_LABEL_AUTO_ROTATION'),
  edgeLabelOpacity: VPNumberConverter('EDGE_LABEL_OPACITY'),
  edgeOpacity: VPNumberConverter('EDGE_OPACITY'),
  edgeVisibility: VPVisibilityTypeConverter('EDGE_VISIBILITY'),
  edgeSelectedPaint: VPColorConverter('EDGE_SELECTED_PAINT'),
  edgeMaxLabelWidth: VPNumberConverter('EDGE_LABEL_MAX_WIDTH'),
  edgeZOrder: VPNumberConverter('EDGE_Z_LOCATION'),

  networkBackgroundColor: VPColorConverter('NETWORK_BACKGROUND_COLOR'),
}
