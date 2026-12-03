import type { Core } from 'cytoscape'
import { type MutableRefObject, useEffect, useRef, useState } from 'react'

import type { IdType } from '../../../../models/IdType'
import { createAnnotationEditor } from './annotationEditor'
import type { AnnotationLayers } from './annotationLayers'

type Anchor = { top: number; left: number }

/**
 * Attaches the annotation editor to a renderer's Cytoscape instance, once per
 * instance, and holds the state of its context menu.
 */
export const useAnnotationEditor = (
  cy: Core | null,
  layersRef: MutableRefObject<AnnotationLayers | null>,
  networkId: IdType,
  readOnly: boolean,
): { menuAnchor: Anchor | undefined; closeMenu: () => void } => {
  const [menuAnchor, setMenuAnchor] = useState<Anchor | undefined>()
  const networkIdRef = useRef(networkId)
  const readOnlyRef = useRef(readOnly)
  useEffect(() => {
    networkIdRef.current = networkId
    readOnlyRef.current = readOnly
  })

  useEffect(() => {
    const layers = layersRef.current
    if (cy === null || layers === null) return
    const editor = createAnnotationEditor({
      cy,
      layers,
      networkId: () => networkIdRef.current,
      readOnly: () => readOnlyRef.current,
      onContextMenu: setMenuAnchor,
    })
    return () => editor.dispose()
    // The layers live and die with `cy` (the init effect creates both).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- layersRef is stable; read once per instance
  }, [cy])

  return { menuAnchor, closeMenu: () => setMenuAnchor(undefined) }
}
