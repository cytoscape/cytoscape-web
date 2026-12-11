import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '@/data/hooks/stores/TableStore'
import { IdType } from '@/models/IdType'
import { Column, ValueTypeName } from '@/models/TableModel'
import {
  NodeVisualPropertyName,
  VisualProperty,
  VisualPropertyValueType,
  VisualPropertyValueTypeName,
} from '@/models/VisualStyleModel'
import { MappingFunctionType } from '@/models/VisualStyleModel/VisualMappingFunction'
import { VisualPropertyGroup } from '@/models/VisualStyleModel/VisualPropertyGroup'

import { DISCRETE_ROW_HEIGHT, DiscreteMappingForm } from './DiscreteMappingForm'

vi.mock('@/data/hooks/useUndoStack', () => ({
  useUndoStack: () => ({ postEdit: vi.fn() }),
}))

const NETWORK_ID: IdType = 'discrete-form-network'
const COUNT = 5000
const CONTAINER_HEIGHT = 400
const TABLE_TEST_ID = 'discrete-mapping-table'

const columns: Column[] = [{ name: 'name', type: ValueTypeName.String }]

const fillColor = (): VisualProperty<VisualPropertyValueType> =>
  ({
    name: NodeVisualPropertyName.NodeBackgroundColor,
    group: VisualPropertyGroup.Node,
    type: VisualPropertyValueTypeName.Color,
    displayName: 'Fill Color',
    defaultValue: '#FFFFFF',
    mapping: {
      type: MappingFunctionType.Discrete,
      attribute: 'name',
      visualPropertyType: VisualPropertyValueTypeName.Color,
      defaultValue: '#FFFFFF',
      vpValueMap: new Map(),
    },
    bypassMap: new Map(),
  }) as VisualProperty<VisualPropertyValueType>

const bodyRows = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll('tbody tr'))

const realRows = (container: HTMLElement): HTMLElement[] =>
  bodyRows(container).filter((r) => r.getAttribute('aria-hidden') !== 'true')

const spacerHeight = (container: HTMLElement): number =>
  bodyRows(container)
    .filter((r) => r.getAttribute('aria-hidden') === 'true')
    .reduce((sum, r) => sum + parseFloat(r.style.height), 0)

describe('DiscreteMappingForm with many values', () => {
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
    const rows = new Map(
      Array.from({ length: COUNT }, (_, i) => [
        `n${i}`,
        { name: `value-${i}` },
      ]),
    )
    act(() => {
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: {
            nodeTable: { id: NETWORK_ID, columns, rows },
            edgeTable: { id: NETWORK_ID, columns: [], rows: new Map() },
          },
        },
      } as any)
    })
  })

  afterEach(() => {
    if (original !== undefined) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', original)
    }
  })

  it('mounts fewer than 100 rows and spaces out the rest', () => {
    render(
      <DiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={fillColor()}
      />,
    )
    const table = screen.getByTestId(TABLE_TEST_ID)
    const rows = realRows(table)

    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThan(100)
    expect(spacerHeight(table) + rows.length * DISCRETE_ROW_HEIGHT).toBe(
      COUNT * DISCRETE_ROW_HEIGHT,
    )
  })

  it('shows the last value after scrolling to the end', () => {
    render(
      <DiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={fillColor()}
      />,
    )
    const table = screen.getByTestId(TABLE_TEST_ID)
    expect(screen.queryByText(`value-${COUNT - 1}`)).toBeNull()

    Object.defineProperty(table, 'scrollTop', {
      configurable: true,
      value: COUNT * DISCRETE_ROW_HEIGHT - CONTAINER_HEIGHT,
    })
    fireEvent.scroll(table)

    expect(screen.getByText(`value-${COUNT - 1}`)).toBeTruthy()
    expect(realRows(table).length).toBeLessThan(100)
  })
})
