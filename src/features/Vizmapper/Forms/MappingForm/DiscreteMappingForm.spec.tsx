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

describe('DiscreteMappingForm search field', () => {
  const VALUES = ['alpha', 'Beta', 'gamma', 'ALPHABET']
  const SEARCH_TEST_ID = 'discrete-mapping-search'
  const COUNT_TEST_ID = 'discrete-mapping-filter-count'

  beforeEach(() => {
    const rows = new Map<IdType, Record<string, string>>(
      VALUES.map((name, i) => [`n${i}`, { name, kind: `k${i % 2}` }]),
    )
    act(() => {
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: {
            nodeTable: {
              id: NETWORK_ID,
              columns: [
                ...columns,
                { name: 'kind', type: ValueTypeName.String },
              ],
              rows,
            },
            edgeTable: { id: NETWORK_ID, columns: [], rows: new Map() },
          },
        },
      } as any)
    })
  })

  const search = (): HTMLInputElement =>
    screen
      .getByTestId(SEARCH_TEST_ID)
      .querySelector('input') as HTMLInputElement

  const typeSearch = (text: string): void => {
    fireEvent.change(search(), { target: { value: text } })
  }

  const rowLabels = (): string[] =>
    realRows(screen.getByTestId(TABLE_TEST_ID)).map(
      (r) => r.querySelectorAll('td')[1].textContent ?? '',
    )

  const isChecked = (key: string): boolean =>
    (
      screen
        .getByTestId(`discrete-mapping-checkbox-${key}`)
        .querySelector('input') as HTMLInputElement
    ).checked

  const renderForm = (vp = fillColor()) =>
    render(
      <DiscreteMappingForm currentNetworkId={NETWORK_ID} visualProperty={vp} />,
    )

  it('filters rows by case-insensitive substring', () => {
    renderForm()
    expect(rowLabels()).toEqual(VALUES)

    typeSearch('ALP')

    expect(rowLabels()).toEqual(['alpha', 'ALPHABET'])
  })

  it('shows "N of M values" only while a filter is active', () => {
    renderForm()
    expect(screen.queryByTestId(COUNT_TEST_ID)).toBeNull()

    typeSearch('a')
    expect(screen.getByTestId(COUNT_TEST_ID).textContent).toBe('4 of 4 values')

    typeSearch('et')
    expect(screen.getByTestId(COUNT_TEST_ID).textContent).toBe('2 of 4 values')
  })

  it('select all with an active filter selects only the matching rows', () => {
    renderForm()
    typeSearch('alp')
    fireEvent.click(
      screen
        .getByTestId('discrete-mapping-select-all-checkbox')
        .querySelector('input') as HTMLInputElement,
    )
    expect(isChecked('alpha')).toBe(true)
    expect(isChecked('ALPHABET')).toBe(true)

    typeSearch('')

    expect(isChecked('alpha')).toBe(true)
    expect(isChecked('ALPHABET')).toBe(true)
    expect(isChecked('Beta')).toBe(false)
    expect(isChecked('gamma')).toBe(false)
  })

  it('drops selected rows that a new filter hides', () => {
    renderForm()
    fireEvent.click(
      screen
        .getByTestId('discrete-mapping-select-all-checkbox')
        .querySelector('input') as HTMLInputElement,
    )
    typeSearch('gam')
    typeSearch('')

    expect(isChecked('gamma')).toBe(true)
    expect(isChecked('alpha')).toBe(false)
  })

  it('clearing the field restores every row', () => {
    renderForm()
    typeSearch('bet')
    expect(rowLabels()).toEqual(['Beta', 'ALPHABET'])

    typeSearch('')

    expect(rowLabels()).toEqual(VALUES)
    expect(screen.queryByTestId(COUNT_TEST_ID)).toBeNull()
  })

  it('keeps mapped values after the filter clears', () => {
    const vp = fillColor()
    const { rerender } = renderForm(vp)
    typeSearch('gam')
    const mapping = vp.mapping as any
    rerender(
      <DiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={
          {
            ...vp,
            mapping: {
              ...mapping,
              vpValueMap: new Map([['gamma', '#FF0000']]),
            },
          } as VisualProperty<VisualPropertyValueType>
        }
      />,
    )
    expect(search().value).toBe('gam')

    typeSearch('')

    expect([...rowLabels()].sort()).toEqual([...VALUES].sort())
    expect(
      (
        screen.getByTestId(
          'discrete-mapping-delete-button-gamma',
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(false)
  })

  it('resets the filter when the mapped column changes', () => {
    const vp = fillColor()
    const { rerender } = renderForm(vp)
    typeSearch('alp')
    rerender(
      <DiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={
          {
            ...vp,
            mapping: { ...(vp.mapping as any), attribute: 'kind' },
          } as VisualProperty<VisualPropertyValueType>
        }
      />,
    )

    expect(search().value).toBe('')
    expect(rowLabels()).toEqual(['k0', 'k1'])
  })

  it('does not restore the old filter when the column changes back', () => {
    const vp = fillColor()
    const { rerender } = renderForm(vp)
    typeSearch('alp')
    const withAttribute = (attribute: string) => (
      <DiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={
          {
            ...vp,
            mapping: { ...(vp.mapping as any), attribute },
          } as VisualProperty<VisualPropertyValueType>
        }
      />
    )
    rerender(withAttribute('kind'))
    rerender(withAttribute('name'))

    expect(search().value).toBe('')
    expect(rowLabels()).toEqual(VALUES)
    expect(screen.queryByTestId(COUNT_TEST_ID)).toBeNull()
  })
})
