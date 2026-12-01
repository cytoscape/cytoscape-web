import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AppConfigContext } from '@/AppConfigContext'
import { EmbedErrorElement } from './EmbedErrorElement'

vi.mock('react-router-dom', () => ({
  useRouteError: () => new Error('boom'),
  useParams: () => ({ networkId: 'net-1' }),
}))

const config = { urlBaseName: '/' } as any

describe('EmbedErrorElement', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('keeps supported selection parameters and accesskey, and drops unrelated params', () => {
    window.history.replaceState(
      null,
      '',
      '/embed/net-1?selectednodes=1+2&selectededges=e1&selectedSubnetworkNodes=9&activeNetworkViewTab=0&accesskey=secret-key&left=open&import=http://evil.test',
    )

    render(
      <AppConfigContext.Provider value={config}>
        <EmbedErrorElement />
      </AppConfigContext.Provider>,
    )

    const link = screen.getByTestId('embed-message-link-out')
    expect(link.getAttribute('href')).toBe(
      `${window.location.origin}/0/networks/net-1?selectednodes=1+2&selectededges=e1&selectedSubnetworkNodes=9&activeNetworkViewTab=0&accesskey=secret-key`,
    )
  })

  it('omits the query string when no supported parameters are present', () => {
    window.history.replaceState(
      null,
      '',
      '/embed/net-1?left=open&bottom=closed',
    )

    render(
      <AppConfigContext.Provider value={config}>
        <EmbedErrorElement />
      </AppConfigContext.Provider>,
    )

    const link = screen.getByTestId('embed-message-link-out')
    expect(link.getAttribute('href')).toBe(
      `${window.location.origin}/0/networks/net-1`,
    )
  })
})
