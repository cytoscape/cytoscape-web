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
vi.mock('./HiddenElementsButton', () => ({
  HiddenElementsButton: ({ networkId }: { networkId?: string }) => (
    <div data-testid="hidden-elements-button">{networkId}</div>
  ),
}))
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

  it("reports the hidden elements of the view's own network", () => {
    const { rerender } = render(
      <FloatingToolBar rendererId="cyjs" viewNetworkId="net_1" />,
    )
    expect(screen.getByTestId('hidden-elements-button').textContent).toBe(
      'net_1',
    )
    rerender(<FloatingToolBar rendererId="cyjs" targetNetworkId="net_1_sub" />)
    expect(screen.getByTestId('hidden-elements-button').textContent).toBe(
      'net_1_sub',
    )
  })

  it('has no hidden elements button in the Cell View, which draws them', () => {
    render(<FloatingToolBar rendererId="circlePacking" viewNetworkId="net_1" />)
    expect(screen.queryByTestId('hidden-elements-button')).toBeNull()
  })

  it('has no hidden elements button in the embed', () => {
    render(
      <ReadOnlyContext.Provider value={true}>
        <FloatingToolBar rendererId="cyjs" targetNetworkId="net_1" />
      </ReadOnlyContext.Provider>,
    )
    expect(screen.queryByTestId('hidden-elements-button')).toBeNull()
  })
})
