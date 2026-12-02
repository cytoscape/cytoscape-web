import type { NetworkProperty } from '../../NetworkSummaryModel'
import { ValueType, ValueTypeName } from '../../TableModel'
import { Cx2 } from '../Cx2'
import { getAttributeDeclarations, getNetworkAttributes } from './extractor'

/**
 * The network attributes of a CX2 document as summary properties, typed by
 * their declarations (`string` when undeclared). `name` and `description`
 * are summary fields of their own and are left out.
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
      dataType: declarations[key]?.d ?? ValueTypeName.String,
      subNetworkId: null,
    }))
}
