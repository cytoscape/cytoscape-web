import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useCreateEmptyNetwork } from '../../../data/hooks/useCreateEmptyNetwork'
import { NewEmptyNetworkMenuItem } from './NewEmptyNetworkMenuItem'

vi.mock('../../../data/hooks/useCreateEmptyNetwork')

describe('NewEmptyNetworkMenuItem (#1075)', () => {
  const createEmptyNetwork = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useCreateEmptyNetwork).mockReturnValue(createEmptyNetwork)
  })

  it('closes the menu and creates the network', () => {
    const onClick = vi.fn()
    render(<NewEmptyNetworkMenuItem onClick={onClick} />)

    fireEvent.click(screen.getByText('Empty'))

    expect(onClick).toHaveBeenCalledTimes(1)
    expect(createEmptyNetwork).toHaveBeenCalledTimes(1)
  })
})
