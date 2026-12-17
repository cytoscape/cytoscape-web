import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '@/data/hooks/stores/TableStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '@/data/hooks/stores/VisualStyleStore'
import { IdType } from '@/models/IdType'
import { Column, ValueTypeName } from '@/models/TableModel'
import {
  NodeVisualPropertyName,
  VisualProperty,
  VisualPropertyValueType,
  VisualPropertyValueTypeName,
} from '@/models/VisualStyleModel'
import { VisualPropertyGroup } from '@/models/VisualStyleModel/VisualPropertyGroup'

import { BYPASS_ROW_HEIGHT, BypassForm } from './BypassForm'

vi.mock('@/data/hooks/useUndoStack', () => ({
  useUndoStack: () => ({ postEdit: vi.fn() }),
}))

const NETWORK_ID: IdType = 'bypass-form-network'
const COUNT = 5000
const CONTAINER_HEIGHT = 325
const TABLE_TEST_ID = 'bypass-form-table'

const columns: Column[] = [{ name: 'name', type: ValueTypeName.String }]
const ids = Array.from({ length: COUNT }, (_, i) => `n${i}`)

// The first half of the elements carry a bypass.
const fillColor = (): VisualProperty<VisualPropertyValueType> =>
  ({
    name: NodeVisualPropertyName.NodeBackgroundColor,
    group: VisualPropertyGroup.Node,
    type: VisualPropertyValueTypeName.Color,
    displayName: 'Fill Color',
    defaultValue: '#FFFFFF',
    bypassMap: new Map(ids.slice(0, COUNT / 2).map((id) => [id, '#FF0000'])),
  }) as VisualProperty<VisualPropertyValueType>

const bodyRows = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll('tbody tr'))

const realRows = (container: HTMLElement): HTMLElement[] =>
  bodyRows(container).filter((r) => r.getAttribute('aria-hidden') !== 'true')

const spacerHeight = (container: HTMLElement): number =>
  bodyRows(container)
    .filter((r) => r.getAttribute('aria-hidden') === 'true')
    .reduce((sum, r) => sum + parseFloat(r.style.height), 0)

const openForm = (): HTMLElement => {
  render(
    <BypassForm currentNetworkId={NETWORK_ID} visualProperty={fillColor()} />,
  )
  fireEvent.click(screen.getByTestId('bypass-form-view-box'))
  return screen.getByTestId(TABLE_TEST_ID)
}

describe('BypassForm with many selected elements', () => {
  const original = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientHeight',
  )

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.testid === TABLE_TEST_ID ? CONTAINER_HEIGHT : 0
      },
    })
    const rows = new Map(ids.map((id, i) => [id, { name: `value-${i}` }]))
    act(() => {
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: {
            nodeTable: { id: NETWORK_ID, columns, rows },
            edgeTable: { id: NETWORK_ID, columns, rows: new Map() },
          },
        },
      } as any)
      useVisualStyleStore.setState({
        visualStyles: {
          [NETWORK_ID]: {
            [NodeVisualPropertyName.NodeLabel]: {
              name: NodeVisualPropertyName.NodeLabel,
              mapping: undefined,
            },
          },
        },
      } as any)
      useViewModelStore.setState({
        viewModels: {
          [NETWORK_ID]: [
            {
              id: NETWORK_ID,
              viewId: NETWORK_ID,
              selectedNodes: ids,
              selectedEdges: [],
              nodeViews: {},
              edgeViews: {},
            },
          ],
        },
      } as any)
    })
  })

  // jsdom defines clientHeight on Element.prototype, so the stub is usually an
  // own property of HTMLElement.prototype that must be removed, not restored.
  afterEach(() => {
    if (original !== undefined) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', original)
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
    }
  })

  it('mounts fewer than 100 rows and spaces out the rest', () => {
    const table = openForm()
    const rows = realRows(table)

    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(100)
    // Every element plus the divider row between the two sections.
    expect(spacerHeight(table) + rows.length * BYPASS_ROW_HEIGHT).toBe(
      (COUNT + 1) * BYPASS_ROW_HEIGHT,
    )
  })

  it('shows the last element after scrolling to the end', () => {
    const table = openForm()
    expect(screen.queryByText(`value-${COUNT - 1}`)).toBeNull()

    Object.defineProperty(table, 'scrollTop', {
      configurable: true,
      value: (COUNT + 1) * BYPASS_ROW_HEIGHT - CONTAINER_HEIGHT,
    })
    fireEvent.scroll(table)

    expect(screen.getByText(`value-${COUNT - 1}`)).toBeTruthy()
    expect(realRows(table).length).toBeLessThan(100)
  })

  it('does not re-sort when one bypass is removed', () => {
    act(() => {
      useVisualStyleStore.setState({ deleteBypass: vi.fn() } as any)
    })
    const table = openForm()
    const compare = vi.spyOn(String.prototype, 'localeCompare')

    fireEvent.click(screen.getByTestId('bypass-form-delete-button-n0'))
    const calls = compare.mock.calls.length
    compare.mockRestore()

    expect(calls).toBe(0)
    expect(
      (screen.getByTestId('bypass-form-delete-button-n0') as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    expect(realRows(table)[0].textContent).toContain('value-0')
  })
})

describe('BypassForm with an element named like the divider row', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('gives the divider a key no element id can take', () => {
    const elementIds = ['n0', 'divider']
    const rows = new Map(elementIds.map((id) => [id, { name: `value-${id}` }]))
    act(() => {
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: {
            nodeTable: { id: NETWORK_ID, columns, rows },
            edgeTable: { id: NETWORK_ID, columns, rows: new Map() },
          },
        },
      } as any)
      useVisualStyleStore.setState({
        visualStyles: {
          [NETWORK_ID]: {
            [NodeVisualPropertyName.NodeLabel]: {
              name: NodeVisualPropertyName.NodeLabel,
              mapping: undefined,
            },
          },
        },
      } as any)
      useViewModelStore.setState({
        viewModels: {
          [NETWORK_ID]: [
            {
              id: NETWORK_ID,
              viewId: NETWORK_ID,
              selectedNodes: elementIds,
              selectedEdges: [],
              nodeViews: {},
              edgeViews: {},
            },
          ],
        },
      } as any)
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const visualProperty = {
      ...fillColor(),
      bypassMap: new Map([['n0', '#FF0000']]),
    } as VisualProperty<VisualPropertyValueType>

    render(
      <BypassForm
        currentNetworkId={NETWORK_ID}
        visualProperty={visualProperty}
      />,
    )
    fireEvent.click(screen.getByTestId('bypass-form-view-box'))

    const duplicateKey = consoleError.mock.calls.some((args) =>
      args.some((a) => String(a).includes('same key')),
    )
    expect(duplicateKey).toBe(false)
    // n0, the divider, then the element with id "divider"
    expect(realRows(screen.getByTestId(TABLE_TEST_ID))).toHaveLength(3)
    expect(screen.getByText('value-divider')).toBeTruthy()
  })
})

// Regression: a network can be current before its tables are in the store
// (after a reload, switched to through the App API). The form read the
// element table's columns regardless and threw.
describe('BypassForm before the network table has loaded', () => {
  beforeEach(() => {
    act(() => {
      useTableStore.setState({ tables: {} } as any)
      useViewModelStore.setState({ viewModels: {} } as any)
      useVisualStyleStore.setState({ visualStyles: {} } as any)
    })
  })

  it('shows a loading state instead of throwing', () => {
    render(
      <BypassForm currentNetworkId={NETWORK_ID} visualProperty={fillColor()} />,
    )
    fireEvent.click(screen.getByTestId('bypass-form-view-box'))

    expect(screen.getByTestId('bypass-form-table-loading')).toBeTruthy()
    expect(screen.queryByTestId(TABLE_TEST_ID)).toBeNull()
    expect(screen.getByTestId('bypass-form-close-button')).toBeTruthy()
  })

  // The form takes a snapshot of the selection when it mounts. Mounted with
  // the table but no view, it kept an empty one until it was reopened.
  it('waits for the view, then shows its selection', () => {
    const table = {
      id: NETWORK_ID,
      columns,
      rows: new Map([['n1', { name: 'value-1' }]]),
    }
    render(
      <BypassForm currentNetworkId={NETWORK_ID} visualProperty={fillColor()} />,
    )
    fireEvent.click(screen.getByTestId('bypass-form-view-box'))

    act(() => {
      useVisualStyleStore.setState({
        visualStyles: {
          [NETWORK_ID]: {
            [NodeVisualPropertyName.NodeLabel]: {
              name: NodeVisualPropertyName.NodeLabel,
              mapping: undefined,
            },
          },
        },
      } as any)
      useTableStore.setState({
        tables: { [NETWORK_ID]: { nodeTable: table, edgeTable: table } },
      } as any)
    })
    expect(screen.getByTestId('bypass-form-table-loading')).toBeTruthy()

    act(() => {
      useViewModelStore.setState({
        viewModels: {
          [NETWORK_ID]: [
            {
              id: NETWORK_ID,
              viewId: NETWORK_ID,
              // Carries no bypass: without the selection it is not listed
              selectedNodes: ['n4999'],
              selectedEdges: [],
              nodeViews: {},
              edgeViews: {},
            },
          ],
        },
      } as any)
    })

    expect(screen.queryByTestId('bypass-form-table-loading')).toBeNull()
    expect(realRows(screen.getByTestId(TABLE_TEST_ID)).length).toBeGreaterThan(
      0,
    )
  })
})

describe('BypassForm clientHeight stub', () => {
  it('is gone after the windowing tests', () => {
    expect(
      Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
    ).toBeUndefined()
  })
})
