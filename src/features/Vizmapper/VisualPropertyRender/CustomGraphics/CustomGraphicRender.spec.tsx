import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { CustomGraphicsType } from '../../../../models/VisualStyleModel'
import { CustomGraphicsTypeType } from '../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { CustomGraphicRender } from './CustomGraphicRender'

const valueOf = (name: string, properties: object = {}) =>
  ({
    type: CustomGraphicsTypeType.Chart,
    name,
    properties,
  }) as unknown as CustomGraphicsType

describe('CustomGraphicRender', () => {
  it.each([
    ['org.example.AppChart', { anything: 1 }],
    ['org.cytoscape.cg.model.NullCustomGraphics', {}],
  ])('shows the class name of %s', (name, properties) => {
    render(<CustomGraphicRender value={valueOf(name, properties)} />)

    const box = screen.getByTestId('custom-graphic-render-unknown')
    expect(box.textContent).toContain(name.split('.').pop())
    expect(box.getAttribute('title')).toBe(name)
  })

  it('shows nothing for none', () => {
    render(<CustomGraphicRender value={valueOf('none')} />)

    expect(screen.queryByTestId('custom-graphic-render-unknown')).toBeNull()
  })
})
