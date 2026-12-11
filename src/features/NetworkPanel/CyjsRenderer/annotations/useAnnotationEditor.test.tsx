import { renderHook } from '@testing-library/react'
import type { Core } from 'cytoscape'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AnnotationsReadOnlyContext } from '@/ReadOnlyContext'

import type { AnnotationLayers } from './annotationLayers'
import { useAnnotationEditor } from './useAnnotationEditor'

const createAnnotationEditor = vi.fn()

vi.mock('./annotationEditor', () => ({
  createAnnotationEditor: (options: unknown) => createAnnotationEditor(options),
}))

const cy = {} as Core
const layersRef = { current: {} as AnnotationLayers }

/** The `readOnly` the editor was created with, read now */
const editorReadOnly = (): boolean => {
  const options = createAnnotationEditor.mock.calls.at(-1)?.[0] as {
    readOnly: () => boolean
  }
  return options.readOnly()
}

describe('useAnnotationEditor', () => {
  beforeEach(() => {
    createAnnotationEditor.mockReset()
    createAnnotationEditor.mockReturnValue({ dispose: vi.fn() })
  })

  it('edits annotations in a network view', () => {
    renderHook(() => useAnnotationEditor(cy, layersRef, 'net_1'))
    expect(createAnnotationEditor).toHaveBeenCalledTimes(1)
    expect(editorReadOnly()).toBe(false)
  })

  it('is inactive in the Sub Network Viewer', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AnnotationsReadOnlyContext.Provider value={true}>
        {children}
      </AnnotationsReadOnlyContext.Provider>
    )
    renderHook(() => useAnnotationEditor(cy, layersRef, 'net_1_sub'), {
      wrapper,
    })
    expect(editorReadOnly()).toBe(true)
  })
})
