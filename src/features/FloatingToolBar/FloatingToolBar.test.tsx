import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AnnotationsReadOnlyContext, ReadOnlyContext } from '@/ReadOnlyContext'

import { FloatingToolBar } from './FloatingToolBar'

const { stub } = vi.hoisted(() => ({
  stub: (testId: string) => () => <div data-testid={testId} />,
}))

vi.mock('./AddAnnotationButton', () => ({
  AddAnnotationButton: stub('add-annotation-button'),
}))
vi.mock('./ApplyLayoutButton', () => ({
  ApplyLayoutButton: stub('apply-layout-button'),
}))
vi.mock('./EmbedNetworkButton', () => ({
  EmbedNetworkButton: stub('embed-network-button'),
}))
vi.mock('./FitButton', () => ({ FitButton: stub('fit-button') }))
vi.mock('./OpenInCytoscapeButton', () => ({
  OpenInCytoscapeButton: stub('open-in-cytoscape-button'),
}))
vi.mock('./ShareNetworkButton', () => ({
  ShareNetworkButton: stub('share-network-button'),
}))

describe('FloatingToolBar', () => {
  it('offers Add annotation in a network view', () => {
    render(<FloatingToolBar rendererId="cyjs" targetNetworkId="net_1" />)
    expect(screen.queryByTestId('add-annotation-button')).not.toBeNull()
  })

  it('hides Add annotation in the Sub Network Viewer, keeping the rest', () => {
    render(
      <AnnotationsReadOnlyContext.Provider value={true}>
        <FloatingToolBar rendererId="cyjs" targetNetworkId="net_1_sub" />
      </AnnotationsReadOnlyContext.Provider>,
    )
    expect(screen.queryByTestId('add-annotation-button')).toBeNull()
    expect(screen.queryByTestId('apply-layout-button')).not.toBeNull()
    expect(screen.queryByTestId('share-network-button')).not.toBeNull()
  })

  it('hides Add annotation in the embed', () => {
    render(
      <ReadOnlyContext.Provider value={true}>
        <FloatingToolBar rendererId="cyjs" targetNetworkId="net_1" />
      </ReadOnlyContext.Provider>,
    )
    expect(screen.queryByTestId('add-annotation-button')).toBeNull()
  })
})
