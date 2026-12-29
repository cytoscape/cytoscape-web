import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppConfigContext } from '@/AppConfigContext'
import {
  clearNdexAccessKeysForTesting,
  rememberNdexAccessKey,
} from '@/data/external-api/ndex/accessKeys'
import { useMessageStore } from '@/data/hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { EmbedNetworkButton } from '@/features/FloatingToolBar/EmbedNetworkButton'
import { createNetwork } from '@/models/NetworkModel/impl/networkImpl'
import { Visibility } from '@/models/NetworkSummaryModel/Visibility'
import { createNetworkSummary } from '@/models/NetworkSummaryModel/impl/networkSummaryImpl'
import { createViewModel } from '@/models/ViewModel/impl/viewModelImpl'
import { EmbedNetworkDialog } from './EmbedNetworkDialog'

vi.mock('@/data/db', () => ({
  putNetworkSummaryToDb: vi.fn().mockResolvedValue(undefined),
  saveWorkspaceToDb: vi.fn().mockResolvedValue(undefined),
  putNetworkViewToDb: vi.fn().mockResolvedValue(undefined),
  putUiStateToDb: vi.fn().mockResolvedValue(undefined),
}))

const NET_ID = '11111111-1111-4111-8111-111111111111'

const defaultConfig = {
  urlBaseName: '/',
  maxEdgeCountThreshold: 50000,
  maxNetworkElementsThreshold: 50000,
  maxNetworkFileSize: 100_000_000,
} as any

const seedNetwork = ({
  isNdex = true,
  visibility = Visibility.PUBLIC,
  nodeCount = 5,
  edgeCount = 4,
  isHcx = false,
  modified = false,
  selectedNodes = [] as string[],
  selectedEdges = [] as string[],
} = {}) => {
  const summary = createNetworkSummary({
    networkId: NET_ID,
    name: 'Test Network',
    isNdex,
    visibility,
    nodeCount,
    edgeCount,
    properties: isHcx
      ? [
          {
            predicateString: 'ndexSchema',
            value: 'hierarchy_v0.1',
            dataType: 'string',
            subNetworkId: null,
          },
          {
            predicateString: 'HCX::interactionNetworkUUID',
            value: '22222222-2222-4222-8222-222222222222',
            dataType: 'string',
            subNetworkId: null,
          },
          {
            predicateString: 'HCX::interactionNetworkHost',
            value: 'ndexbio.org',
            dataType: 'string',
            subNetworkId: null,
          },
        ]
      : [],
  })

  useNetworkSummaryStore.setState({ summaries: { [NET_ID]: summary } })
  useWorkspaceStore.setState((state) => ({
    workspace: {
      ...state.workspace,
      currentNetworkId: NET_ID,
      networkIds: [NET_ID],
      networkModified: modified ? { [NET_ID]: true } : {},
    },
  }))

  const viewModel = createViewModel(createNetwork(NET_ID))
  viewModel.selectedNodes = selectedNodes
  viewModel.selectedEdges = selectedEdges
  useViewModelStore.setState({ viewModels: { [NET_ID]: [viewModel] } })
  useUiStateStore.setState((state) => ({
    ui: {
      ...state.ui,
      networkViewUi: { ...state.ui.networkViewUi, activeTabIndex: 1 },
    },
  }))
}

describe('EmbedNetworkDialog', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    clearNdexAccessKeysForTesting()
    useMessageStore.setState({ messages: [] })
    writeText.mockClear()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
  })

  afterEach(() => {
    clearNdexAccessKeysForTesting()
  })

  it('renders a live preview, updates size presets and custom dimensions, and toggles selection', () => {
    seedNetwork({ selectedNodes: ['n1', 'n2'] })
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    const preview = screen.getByTestId(
      'embed-live-preview',
    ) as HTMLIFrameElement
    expect(preview.getAttribute('src')).toContain(
      `/embed/${NET_ID}?selectednodes=n1+n2`,
    )

    const code = screen.getByTestId('embed-iframe-code') as HTMLTextAreaElement
    expect(code.value).toContain(`/embed/${NET_ID}?selectednodes=n1+n2`)
    expect(code.value).toContain('width="100%"')
    expect(code.value).toContain('height="600"')

    fireEvent.click(screen.getByTestId('embed-size-small'))
    expect(code.value).toContain('height="400"')
    expect(screen.getByTestId('embed-preview-dimensions').textContent).toBe(
      'Preview · 100% × 400px',
    )

    fireEvent.click(screen.getByTestId('embed-size-large'))
    expect(code.value).toContain('height="800"')
    expect(screen.getByTestId('embed-preview-dimensions').textContent).toBe(
      'Preview · 100% × 800px',
    )

    fireEvent.click(screen.getByTestId('embed-size-custom'))
    fireEvent.change(screen.getByTestId('embed-width-input'), {
      target: { value: '800' },
    })
    fireEvent.change(screen.getByTestId('embed-height-input'), {
      target: { value: '480' },
    })
    expect(code.value).toContain('width="800"')
    expect(code.value).toContain('height="480"')
    expect(screen.getByTestId('embed-preview-dimensions').textContent).toBe(
      'Preview · 800px × 480px',
    )

    fireEvent.click(screen.getByTestId('embed-include-selection-checkbox'))
    expect(code.value).not.toContain('selectednodes')
  })

  it('disables Copy Embed Code when custom dimensions are invalid', () => {
    seedNetwork()
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    const copyButton = screen.getByTestId(
      'embed-copy-code-button',
    ) as HTMLButtonElement
    expect(copyButton.disabled).toBe(false)

    fireEvent.click(screen.getByTestId('embed-size-custom'))
    fireEvent.change(screen.getByTestId('embed-width-input'), {
      target: { value: 'bad' },
    })
    expect(copyButton.disabled).toBe(true)

    // Direct URL format does not depend on iframe dimensions
    fireEvent.click(screen.getByTestId('embed-format-url'))
    expect(copyButton.disabled).toBe(false)

    fireEvent.click(screen.getByTestId('embed-format-iframe'))
    expect(copyButton.disabled).toBe(true)

    fireEvent.change(screen.getByTestId('embed-width-input'), {
      target: { value: '100%' },
    })
    expect(copyButton.disabled).toBe(false)
  })

  it('hides the selection checkbox when nothing is selected', () => {
    seedNetwork()
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    expect(screen.queryByTestId('embed-include-selection-checkbox')).toBeNull()
  })

  it('switches between iframe and URL format and shows inline Copied feedback', async () => {
    seedNetwork()
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    const copyButton = screen.getByTestId('embed-copy-code-button')
    fireEvent.click(copyButton)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0][0]).toContain('<iframe ')
    expect(copyButton.textContent).toBe('Copied')

    fireEvent.click(screen.getByTestId('embed-format-url'))
    expect(copyButton.textContent).toBe('Copy Embed URL')

    fireEvent.click(copyButton)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(writeText.mock.calls[1][0]).toMatch(new RegExp(`/embed/${NET_ID}$`))
    expect(copyButton.textContent).toBe('Copied')
  })

  it('shows warnings for unsaved, private, and oversized networks', () => {
    seedNetwork({
      visibility: Visibility.PRIVATE,
      modified: true,
      nodeCount: 40000,
      edgeCount: 60000,
    })
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    expect(screen.getByTestId('embed-unsaved-warning')).toBeTruthy()
    expect(screen.getByTestId('embed-private-warning')).toBeTruthy()
    expect(screen.getByTestId('embed-size-warning')).toBeTruthy()
  })

  it('includes the NDEx access key when known and clears the private warning', () => {
    seedNetwork({ visibility: Visibility.PRIVATE })
    rememberNdexAccessKey(NET_ID, 'my-key')
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    const code = screen.getByTestId('embed-iframe-code') as HTMLTextAreaElement
    expect(code.value).toContain('accesskey=my-key')
    expect(screen.queryByTestId('embed-private-warning')).toBeNull()

    fireEvent.click(screen.getByTestId('embed-include-accesskey-checkbox'))
    expect(code.value).not.toContain('accesskey=my-key')
    expect(screen.getByTestId('embed-private-warning')).toBeTruthy()
  })

  it('shows initial view tab options for HCX networks', () => {
    seedNetwork({ isHcx: true, selectedNodes: ['74'] })
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    const code = screen.getByTestId('embed-iframe-code') as HTMLTextAreaElement
    expect(code.value).not.toContain('activeNetworkViewTab')

    fireEvent.click(screen.getByLabelText('Tree View'))
    expect(code.value).toContain('activeNetworkViewTab=0')
  })

  it('shows a manual-copy error message when navigator.clipboard is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    })
    seedNetwork()
    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkDialog open onClose={vi.fn()} networkId={NET_ID} />
      </AppConfigContext.Provider>,
    )

    fireEvent.click(screen.getByTestId('embed-copy-code-button'))

    await waitFor(() => {
      const messages = useMessageStore.getState().messages
      expect(messages.some((m) => m.message.includes('Copy it manually'))).toBe(
        true,
      )
    })
  })
})

describe('EmbedNetworkButton', () => {
  it('is disabled for local networks and opens and closes the dialog for NDEx networks', () => {
    seedNetwork({ isNdex: false })
    const { rerender } = render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkButton />
      </AppConfigContext.Provider>,
    )

    expect(
      (screen.getByTestId('embed-network-button') as HTMLButtonElement)
        .disabled,
    ).toBe(true)

    act(() => {
      seedNetwork({ isNdex: true })
    })
    rerender(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkButton />
      </AppConfigContext.Provider>,
    )

    const button = screen.getByTestId(
      'embed-network-button',
    ) as HTMLButtonElement
    expect(button.disabled).toBe(false)

    fireEvent.click(button)
    expect(screen.getByTestId('embed-network-dialog')).toBeTruthy()

    fireEvent.click(screen.getByTestId('embed-dialog-close-icon'))
    expect(screen.queryByTestId('embed-network-dialog')).toBeNull()
  })

  it('targets targetNetworkId instead of workspace.currentNetworkId when provided', () => {
    // currentNetworkId is a local network, while targetNetworkId is an NDEx network
    seedNetwork({ isNdex: false })
    act(() => {
      useNetworkSummaryStore.getState().add('ndex-target-id', {
        externalId: 'ndex-target-id',
        name: 'Target NDEx Network',
        isNdex: true,
        nodeCount: 5,
        edgeCount: 4,
        visibility: 'PUBLIC',
      } as any)
    })

    render(
      <AppConfigContext.Provider value={defaultConfig}>
        <EmbedNetworkButton targetNetworkId="ndex-target-id" />
      </AppConfigContext.Provider>,
    )

    const button = screen.getByTestId(
      'embed-network-button',
    ) as HTMLButtonElement
    expect(button.disabled).toBe(false)

    fireEvent.click(button)
    const code = screen.getByTestId('embed-iframe-code') as HTMLTextAreaElement
    expect(code.value).toContain('/embed/ndex-target-id')
  })
})
