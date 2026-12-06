import type { NetworkProperty } from '../../NetworkSummaryModel'
import { ValueType, ValueTypeName } from '../../TableModel'
import { Cx2 } from '../Cx2'
import {
  CX_ANNOTATIONS_KEY,
  getAttributeDeclarations,
  getNetworkAttributes,
} from './extractor'

/**
 * The type a network attribute is declared with on import and export.
 *
 * `__Annotations` is a list of strings by definition. A document that carries
 * the list without a declaration is typed `list_of_string`, not the `string`
 * every other undeclared attribute gets: `string` over an array is a
 * declaration that contradicts its value.
 */
export const networkPropertyType = (
  key: string,
  value: unknown,
  declared: ValueTypeName | undefined,
): ValueTypeName => {
  const dataType = declared ?? ValueTypeName.String
  return key === CX_ANNOTATIONS_KEY &&
    dataType === ValueTypeName.String &&
    Array.isArray(value)
    ? ValueTypeName.ListString
    : dataType
}

/**
 * The network attributes of a CX2 document as summary properties, typed by
 * their declarations (`string` when undeclared; see `networkPropertyType`
 * for `__Annotations`). `name` and `description` are summary fields of their
 * own and are left out.
 *
 * Every attribute is kept, `__Annotations` included: the summary is what
 * export, NDEx save and Open in Desktop write back.
 */
export const getNetworkProperties = (cx2: Cx2): NetworkProperty[] => {
  const declarations =
    getAttributeDeclarations(cx2)?.attributeDeclarations?.[0]
      ?.networkAttributes ?? {}
  const attributes = getNetworkAttributes(cx2)?.[0] ?? {}
  return Object.entries(attributes)
    .filter(([key]) => key !== 'name' && key !== 'description')
    .map(([key, value]) => ({
      predicateString: key,
      value: value as ValueType,
      dataType: networkPropertyType(key, value, declarations[key]?.d),
      subNetworkId: null,
    }))
}
