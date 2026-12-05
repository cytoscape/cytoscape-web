import type { Core } from 'cytoscape'
import { type MutableRefObject, useEffect, useRef, useState } from 'react'

import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import type { IdType } from '../../../../models/IdType'
import { useAnnotationsReadOnly } from '../../../../ReadOnlyContext'
import { createAnnotationEditor } from './annotationEditor'
import type { Point } from './annotationEditing'
import type { AnnotationLayers } from './annotationLayers'

type Anchor = { top: number; left: number }

export interface AnnotationEditorHandle {
  readonly menuAnchor: Anchor | undefined
  readonly closeMenu: () => void
  /** Network point a new image is centred on while its URL is asked for. */
  readonly imagePoint: Point | undefined
  readonly requestImage: (point: Point) => void
  readonly closeImage: () => void
}

/**
 * Attaches the annotation editor to a renderer's Cytoscape instance, once per
 * instance, and holds the state of its context menu and image URL dialog.
 * Switching the network cancels a pending create, as Desktop does on a view
 * switch (`AnnotationMediator.java:622-676`).
 *
 * The editor is inactive (no select, edit or create) in the embed and in
 * the Sub Network Viewer (`useAnnotationsReadOnly`).
 */
export const useAnnotationEditor = (
  cy: Core | null,
  layersRef: MutableRefObject<AnnotationLayers | null>,
  networkId: IdType,
): AnnotationEditorHandle => {
  const readOnly: boolean = useAnnotationsReadOnly()
  const [menuAnchor, setMenuAnchor] = useState<Anchor | undefined>()
  const [imagePoint, setImagePoint] = useState<Point | undefined>()
  const networkIdRef = useRef(networkId)
  const readOnlyRef = useRef(readOnly)
  useEffect(() => {
    networkIdRef.current = networkId
    readOnlyRef.current = readOnly
  })

  const shownRef = useRef(networkId)
  useEffect(() => {
    if (shownRef.current === networkId) return
    shownRef.current = networkId
    setImagePoint(undefined)
    if (useAnnotationStore.getState().creating !== undefined) {
      useAnnotationStore.getState().setCreating(undefined)
    }
  }, [networkId])

  useEffect(() => {
    const layers = layersRef.current
    if (cy === null || layers === null) return
    const editor = createAnnotationEditor({
      cy,
      layers,
      networkId: () => networkIdRef.current,
      readOnly: () => readOnlyRef.current,
      onContextMenu: setMenuAnchor,
      onRequestImage: setImagePoint,
    })
    return () => editor.dispose()
    // The layers live and die with `cy` (the init effect creates both).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- layersRef is stable; read once per instance
  }, [cy])

  return {
    menuAnchor,
    closeMenu: () => setMenuAnchor(undefined),
    imagePoint,
    requestImage: setImagePoint,
    closeImage: () => setImagePoint(undefined),
  }
}
