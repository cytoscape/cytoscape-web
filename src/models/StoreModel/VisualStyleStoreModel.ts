import { IdType } from '../IdType'
import { AttributeName, ValueType, ValueTypeName } from '../TableModel'
import {
  Bypass,
  ContinuousFunctionControlPoint,
  ContinuousMappingFunction,
  DiscreteMappingFunction,
  MappingFunctionType,
  PassthroughMappingFunction,
  VisualPropertyName,
  VisualPropertyValueType,
  VisualPropertyValueTypeName,
} from '../VisualStyleModel'

/**
 * The `networkId`-keyed setters of the visual-style store. Since #1060 the
 * store is the shared-style registry (`SharedStyleStoreModel.ts`): bypass
 * setters change that network's bypasses, the others edit the shared style the
 * network is bound to, and so every network bound to it.
 */
export interface UpdateVisualStyleAction {
  setDefault: (
    networkId: IdType,
    vpName: VisualPropertyName,
    vpValue: VisualPropertyValueType,
  ) => void
  setBypass: (
    networkId: IdType,
    vpName: VisualPropertyName,
    elementIds: IdType[],
    vpValue: VisualPropertyValueType,
  ) => void
  setBypassMap: (
    networkId: IdType,
    vpName: VisualPropertyName,
    elementMap: Bypass<VisualPropertyValueType>,
  ) => void
  deleteBypass: (
    networkId: IdType,
    vpName: VisualPropertyName,
    elementIds: IdType[],
  ) => void
  setDiscreteMappingValue: (
    networkId: IdType,
    vpName: VisualPropertyName,
    values: ValueType[],
    vpValue: VisualPropertyValueType,
  ) => void
  deleteDiscreteMappingValue: (
    networkId: IdType,
    vpName: VisualPropertyName,
    values: ValueType[],
  ) => void
  setContinuousMappingValues: (
    networkId: IdType,
    vpName: VisualPropertyName,
    min: ContinuousFunctionControlPoint,
    max: ContinuousFunctionControlPoint,
    controlPoints: ContinuousFunctionControlPoint[],
    ltMinVpValue: VisualPropertyValueType,
    gtMaxVpValue: VisualPropertyValueType,
  ) => void
  createMapping: (
    networkId: IdType,
    vpName: VisualPropertyName,
    vpType: VisualPropertyValueTypeName,
    mappingType: MappingFunctionType,
    attribute: AttributeName,
    attributeDataType: ValueTypeName,
    attributeValues: ValueType[],
  ) => void
  setMapping: (
    networkId: IdType,
    vpName: VisualPropertyName,
    mapping:
      | DiscreteMappingFunction
      | ContinuousMappingFunction
      | PassthroughMappingFunction
      | undefined,
  ) => void
  createContinuousMapping: (
    networkId: IdType,
    vpName: VisualPropertyName,
    vpType: VisualPropertyValueTypeName,
    attribute: AttributeName,
    attributeValues: ValueType[],
    attributeType: ValueTypeName,
  ) => void
  createDiscreteMapping: (
    networkId: IdType,
    vpName: VisualPropertyName,
    attribute: AttributeName,
    attributeType: ValueTypeName,
  ) => void
  createPassthroughMapping: (
    networkId: IdType,
    vpName: VisualPropertyName,
    attribute: AttributeName,
    attributeType: ValueTypeName,
  ) => void
  removeMapping: (networkId: IdType, vpName: VisualPropertyName) => void
  // setMapping: () // TODO
}
