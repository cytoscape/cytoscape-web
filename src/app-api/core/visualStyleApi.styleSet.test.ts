// src/app-api/core/visualStyleApi.styleSet.test.ts
//
// applyVisualStyle / getVisualStyle / getAssignedStyle / assignStyle and the registry against the REAL
// shared-style store (#1060).
//
// Separate from visualStyleApi.test.ts, which replaces the whole store with
// hand-written fakes: the properties these methods have to guarantee — the
// app's style is copied, bypasses are stripped, the new style is assigned,
// styles are shared — are properties of the registry itself, so a faked store
// would only test the fake. Only WorkspaceStore (the modified flag) and
// UndoStore (the undo entry) are mocked here, because those are what the
// assertions read.
import { runInNewContext } from 'node:vm'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { IdType } from '../../models/IdType'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import {
  FALLBACK_STYLE_ID,
  VisualPropertyName,
  VisualStyle,
} from '../../models/VisualStyleModel'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import { ApiResult, AppCodes } from '../types/ApiResult'

vi.mock('../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/db')>()
  return {
    ...actual,
    putUndoRedoStackToDb: vi.fn().mockResolvedValue(undefined),
    putSharedStyleToDb: vi.fn().mockResolvedValue(undefined),
    deleteSharedStyleFromDb: vi.fn().mockResolvedValue(undefined),
    putStyleBindingToDb: vi.fn().mockResolvedValue(undefined),
    deleteStyleBindingFromDb: vi.fn().mockResolvedValue(undefined),
    clearSharedStylesFromDb: vi.fn().mockResolvedValue(undefined),
  }
})

const mockSetNetworkModified = vi.fn()
const mockNetworkModified: Record<string, boolean> = {}
const mockWorkspaceNetworkIds: string[] = []

vi.mock('../../data/hooks/stores/WorkspaceStore', () => ({
  useWorkspaceStore: {
    // TableScrollStore, which scopedApi loads, subscribes
    subscribe: vi.fn(),
    getState: vi.fn(() => ({
      workspace: {
        currentNetworkId: 'net1',
        networkIds: mockWorkspaceNetworkIds,
        networkModified: mockNetworkModified,
      },
      setNetworkModified: mockSetNetworkModified,
      // The style store marks every network on a changed style in one write
      set: (workspace: { networkModified: Record<string, boolean> }) => {
        Object.assign(mockNetworkModified, workspace.networkModified)
      },
    })),
  },
}))

const mockSetUndoStack = vi.fn()
const mockSetRedoStack = vi.fn()
const mockAddStack = vi.fn()

vi.mock('../../data/hooks/stores/UndoStore', () => ({
  useUndoStore: {
    getState: vi.fn(() => ({
      undoRedoStacks: {},
      setUndoStack: mockSetUndoStack,
      setRedoStack: mockSetRedoStack,
      addStack: mockAddStack,
    })),
  },
}))

// Imported after the mocks so the store picks them up
const { useVisualStyleStore } = await import(
  '../../data/hooks/stores/VisualStyleStore'
)
const { visualStyleApi } = await import('./visualStyleApi')
const { forNetwork } = await import('./scopedApi')
const { useTableStore } = await import('../../data/hooks/stores/TableStore')

const VPN = VisualPropertyName

/** Register a network with a default style of its own, as loading does. */
const registerNetwork = (networkId: IdType): void => {
  useVisualStyleStore.getState().bindNetworkStyle(networkId, {
    visualStyle: createVisualStyle(),
    fromCx2: false,
  })
}

const activeStyleOf = (networkId: IdType): VisualStyle =>
  useVisualStyleStore.getState().visualStyles[networkId]

/** The id of the style a network uses. */
const assignedOf = (networkId: IdType): IdType =>
  useVisualStyleStore.getState().bindings[networkId].styleId

const styleNamed = (styleId: IdType): string =>
  useVisualStyleStore.getState().styles[styleId].name

const styleCount = (): number =>
  Object.keys(useVisualStyleStore.getState().styles).length

/**
 * A style distinguishable from the default one, with a bypass and a mapping,
 * so a copy can be told apart from what it replaced.
 */
const sourceStyle = (): VisualStyle => {
  const style = createVisualStyle()
  return {
    ...style,
    [VPN.NodeBackgroundColor]: {
      ...style[VPN.NodeBackgroundColor],
      defaultValue: '#123456',
      bypassMap: new Map([['n1', '#ff0000']]),
    },
    [VPN.NodeLabel]: {
      ...style[VPN.NodeLabel],
      mapping: {
        type: 'passthrough',
        attribute: 'name',
        visualPropertyType: 'string',
        defaultValue: '',
      },
    },
  } as VisualStyle
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(mockNetworkModified).forEach((k) => delete mockNetworkModified[k])
  mockWorkspaceNetworkIds.splice(0, mockWorkspaceNetworkIds.length)
  useVisualStyleStore.getState().deleteAll()
})

// #1072: Open Workspace gives a network its style before it is ever opened,
// and its bypasses are only in its CX2 until then
describe('a workspace network that was never opened', () => {
  const calls: Array<[string, () => ApiResult<unknown>]> = [
    ['getVisualProperties', () => visualStyleApi.getVisualProperties('net1')],
    [
      'getDefault',
      () => visualStyleApi.getDefault('net1', VPN.NodeBackgroundColor),
    ],
    [
      'getBypass',
      () => visualStyleApi.getBypass('net1', VPN.NodeBackgroundColor, 'n1'),
    ],
    [
      'getBypasses',
      () => visualStyleApi.getBypasses('net1', VPN.NodeBackgroundColor),
    ],
    [
      'getMapping',
      () => visualStyleApi.getMapping('net1', VPN.NodeBackgroundColor),
    ],
    ['getVisualStyle', () => visualStyleApi.getVisualStyle('net1')],
    ['getAssignedStyle', () => visualStyleApi.getAssignedStyle('net1')],
    ['getDependencies', () => visualStyleApi.getDependencies('net1')],
    [
      'setDependencies',
      () => visualStyleApi.setDependencies('net1', { nodeSizeLocked: true }),
    ],
    [
      'setDefault',
      () =>
        visualStyleApi.setDefault('net1', VPN.NodeBackgroundColor, '#111111'),
    ],
    [
      'setDefaults',
      () =>
        visualStyleApi.setDefaults('net1', {
          [VPN.NodeBackgroundColor]: '#111111',
        }),
    ],
    [
      'deleteBypass',
      () =>
        visualStyleApi.deleteBypass('net1', VPN.NodeBackgroundColor, ['n1']),
    ],
    [
      'deleteMapping',
      () => visualStyleApi.deleteMapping('net1', VPN.NodeBackgroundColor),
    ],
    [
      'applyVisualStyle',
      () => visualStyleApi.applyVisualStyle('net1', createVisualStyle()),
    ],
    [
      'assignStyle',
      () => visualStyleApi.assignStyle('net1', FALLBACK_STYLE_ID),
    ],
  ]

  it.each(calls)('%s fails with APP1 until it is opened', (_name, call) => {
    const store = useVisualStyleStore.getState()
    const styleId = store.createStyle('Shared', createVisualStyle())
    store.bindPending('net1', styleId)
    const before = useVisualStyleStore.getState()

    const result = call()

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
    expect(useVisualStyleStore.getState()).toBe(before)

    store.resolvePendingBinding('net1', {})
    const opened = call()
    expect(
      opened.success || opened.error.code !== AppCodes.NETWORK_NOT_FOUND.code,
    ).toBe(true)
  })

  it('is listed with the style it uses', () => {
    mockWorkspaceNetworkIds.push('net1')
    const store = useVisualStyleStore.getState()
    const styleId = store.createStyle('Shared', createVisualStyle())
    store.bindPending('net1', styleId)

    const listed = visualStyleApi.listStyles()

    expect(
      listed.success &&
        listed.data.styles.find((s) => s.id === styleId)?.networkIds,
    ).toEqual(['net1'])
  })
})

// Review on #1144: the registries inherit from Object.prototype
describe.each(['constructor', 'toString', '__proto__'])(
  'a network id that is a name of Object.prototype: %s',
  (networkId) => {
    it('has no style, for reads and writes alike', () => {
      registerNetwork('net1')
      const notFound = {
        success: false,
        error: { code: AppCodes.NETWORK_NOT_FOUND.code },
      }

      expect(visualStyleApi.getVisualStyle(networkId)).toMatchObject(notFound)
      expect(visualStyleApi.getAssignedStyle(networkId)).toMatchObject(notFound)
      expect(
        visualStyleApi.assignStyle(networkId, assignedOf('net1')),
      ).toMatchObject(notFound)
      expect(mockSetNetworkModified).not.toHaveBeenCalled()
      expect(mockSetUndoStack).not.toHaveBeenCalled()
    })
  },
)

describe('getVisualStyle', () => {
  it('fails with APP1 for a network with no style in memory', () => {
    const result = visualStyleApi.getVisualStyle('nope')

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
  })

  it('returns the active style, bypasses included', () => {
    registerNetwork('net1')
    useVisualStyleStore
      .getState()
      .setBypass('net1', VPN.NodeBackgroundColor, ['n1'], '#ff0000')

    const result = visualStyleApi.getVisualStyle('net1')

    expect(result.success).toBe(true)
    if (result.success) {
      expect(
        result.data.visualStyle[VPN.NodeBackgroundColor].bypassMap.get('n1'),
      ).toBe('#ff0000')
    }
  })

  it('returns a detached copy — mutating it does not reach the network', () => {
    registerNetwork('net1')
    const before = activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue

    const result = visualStyleApi.getVisualStyle('net1')
    expect(result.success).toBe(true)
    if (!result.success) return

    // The stored style is deeply frozen by Immer; the copy must not be
    result.data.visualStyle[VPN.NodeBackgroundColor].defaultValue = '#abcdef'
    result.data.visualStyle[VPN.NodeBackgroundColor].bypassMap.set(
      'n9',
      '#abcdef',
    )

    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue).toBe(
      before,
    )
    expect(
      activeStyleOf('net1')[VPN.NodeBackgroundColor].bypassMap.has('n9'),
    ).toBe(false)
  })
})

describe('applyVisualStyle', () => {
  it('fails with APP1 for a network with no style in memory', () => {
    const result = visualStyleApi.applyVisualStyle('nope', sourceStyle())

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
  })

  /** A complete style with one property replaced by `vp`. */
  const styleWith = (vpName: string, vp: unknown): unknown => {
    const style: any = sourceStyle()
    style[vpName] = vp
    return style
  }

  it.each([
    ['null', null],
    ['an array', []],
    ['an object with no visual property', { notAProperty: 1 }],
    [
      'a partial style, however well-formed',
      { [VPN.NodeShape]: createVisualStyle()[VPN.NodeShape] },
    ],
    ['a property that is not an object', styleWith(VPN.NodeShape, 'diamond')],
    [
      'a property with no group',
      styleWith(VPN.NodeLabel, { type: 'string', defaultValue: '' }),
    ],
    [
      'a property with an unknown group',
      styleWith(VPN.NodeLabel, {
        group: 'hyperedge',
        type: 'string',
        defaultValue: '',
      }),
    ],
    [
      'a property with no defaultValue',
      styleWith(VPN.NodeLabel, { group: 'node', type: 'string' }),
    ],
    [
      'a mapping with an unknown type',
      styleWith(VPN.NodeLabel, {
        group: 'node',
        type: 'string',
        defaultValue: '',
        mapping: { type: 'quadratic', attribute: 'name' },
      }),
    ],
  ])('fails with APP9 for %s', (_label, malformed) => {
    registerNetwork('net1')
    const assignedBefore = assignedOf('net1')
    const styleCountBefore = styleCount()

    const result = visualStyleApi.applyVisualStyle(
      'net1',
      malformed as unknown as VisualStyle,
    )

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
    }
    // Rejected before the store was touched
    expect(styleCount()).toBe(styleCountBefore)
    expect(assignedOf('net1')).toBe(assignedBefore)
  })

  it('names the problem in the APP9 message', () => {
    registerNetwork('net1')

    const partial = visualStyleApi.applyVisualStyle('net1', {
      [VPN.NodeShape]: createVisualStyle()[VPN.NodeShape],
    } as unknown as VisualStyle)
    const broken = visualStyleApi.applyVisualStyle(
      'net1',
      styleWith(VPN.EdgeWidth, {
        group: 'edge',
        type: 'number',
      }) as VisualStyle,
    )

    expect(partial.success).toBe(false)
    if (!partial.success) {
      expect(partial.error.message).toContain('missing 65 of 66')
    }
    expect(broken.success).toBe(false)
    if (!broken.success) {
      expect(broken.error.message).toContain('edgeWidth has no defaultValue')
    }
  })

  it('creates a workspace style and assigns it to the network', () => {
    registerNetwork('net1')
    const previousStyleId = assignedOf('net1')
    const countBefore = styleCount()

    const result = visualStyleApi.applyVisualStyle('net1', sourceStyle())

    expect(result.success).toBe(true)
    if (!result.success) return
    const { styleId } = result.data

    expect(styleCount()).toBe(countBefore + 1)
    expect(assignedOf('net1')).toBe(styleId)
    expect(styleId).not.toBe(previousStyleId)
    // The working copy is now the applied style's content
    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue).toBe(
      '#123456',
    )
    expect(activeStyleOf('net1')[VPN.NodeLabel].mapping?.attribute).toBe('name')
  })

  it('leaves the previous style in the registry, unchanged', () => {
    registerNetwork('net1')
    const previousStyleId = assignedOf('net1')
    const previousColor =
      activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue

    visualStyleApi.applyVisualStyle('net1', sourceStyle())

    const kept = useVisualStyleStore.getState().styles[previousStyleId]
    expect(kept).toBeDefined()
    expect(kept.visualStyle[VPN.NodeBackgroundColor].defaultValue).toBe(
      previousColor,
    )
  })

  it('copies on assign — later edits to the passed object do not reach the network', () => {
    registerNetwork('net1')
    const passed = sourceStyle()

    visualStyleApi.applyVisualStyle('net1', passed)
    passed[VPN.NodeBackgroundColor].defaultValue = '#999999'

    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue).toBe(
      '#123456',
    )
  })

  it('copies on assign — later edits to the network do not reach the passed object', () => {
    registerNetwork('net1')
    const passed = sourceStyle()

    visualStyleApi.applyVisualStyle('net1', passed)
    visualStyleApi.setDefault('net1', VPN.NodeBackgroundColor, '#999999')

    expect(passed[VPN.NodeBackgroundColor].defaultValue).toBe('#123456')
  })

  it('strips bypasses — they name the source network s elements', () => {
    registerNetwork('net1')

    visualStyleApi.applyVisualStyle('net1', sourceStyle())

    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].bypassMap.size).toBe(
      0,
    )
  })

  it('names the entry "Imported style" by default and de-duplicates a second copy', () => {
    registerNetwork('net1')

    const first = visualStyleApi.applyVisualStyle('net1', sourceStyle())
    const second = visualStyleApi.applyVisualStyle('net1', sourceStyle())

    expect(first.success && second.success).toBe(true)
    if (!first.success || !second.success) return
    expect(styleNamed(first.data.styleId)).toBe('Imported style')
    expect(styleNamed(second.data.styleId)).toBe('Imported style 2')
  })

  it('honors the name option', () => {
    registerNetwork('net1')

    const result = visualStyleApi.applyVisualStyle('net1', sourceStyle(), {
      name: 'MCODE cluster',
    })

    expect(result.success).toBe(true)
    if (!result.success) return
    expect(styleNamed(result.data.styleId)).toBe('MCODE cluster')
  })

  it('records one ASSIGN_STYLE undo entry on the target network s stack', () => {
    registerNetwork('net1')
    const previousStyleId = assignedOf('net1')

    const result = visualStyleApi.applyVisualStyle('net1', sourceStyle())
    expect(result.success).toBe(true)
    if (!result.success) return

    expect(mockSetUndoStack).toHaveBeenCalledTimes(1)
    const [networkId, stack] = mockSetUndoStack.mock.calls[0]
    expect(networkId).toBe('net1')
    expect(stack).toHaveLength(1)
    expect(stack[0].undoCommand).toBe(UndoCommandType.ASSIGN_STYLE)
    expect(stack[0].undoParams).toEqual(['net1', previousStyleId])
    expect(stack[0].redoParams).toEqual(['net1', result.data.styleId])
  })

  it('describes the undo entry with the STORED name, not the requested one', () => {
    registerNetwork('net1')
    visualStyleApi.applyVisualStyle('net1', sourceStyle(), { name: 'Blue' })
    mockSetUndoStack.mockClear()

    visualStyleApi.applyVisualStyle('net1', sourceStyle(), { name: 'Blue' })

    const [, stack] = mockSetUndoStack.mock.calls[0]
    expect(stack[0].description).toBe('Use style "Blue 2"')
  })

  it('marks the target network modified', () => {
    registerNetwork('net1')

    visualStyleApi.applyVisualStyle('net1', sourceStyle())

    expect(mockSetNetworkModified).toHaveBeenCalledWith('net1', true)
  })

  it('carries a style from one network to another', () => {
    registerNetwork('net1')
    registerNetwork('net2')
    useVisualStyleStore
      .getState()
      .setDefault('net1', VPN.NodeBackgroundColor, '#abcdef')

    const read = visualStyleApi.getVisualStyle('net1')
    expect(read.success).toBe(true)
    if (!read.success) return
    const applied = visualStyleApi.applyVisualStyle(
      'net2',
      read.data.visualStyle,
    )

    expect(applied.success).toBe(true)
    expect(activeStyleOf('net2')[VPN.NodeBackgroundColor].defaultValue).toBe(
      '#abcdef',
    )
    // net1 keeps its own style: an app's style is a new one, never merged
    expect(assignedOf('net1')).not.toBe(assignedOf('net2'))
  })

  // Review on #1067: a style:created listener runs before createStyle returns
  describe('when a listener acts on the new style first', () => {
    const onCreated = (act: (styleId: IdType) => void) =>
      useVisualStyleStore.subscribe((now, before) => {
        for (const id of Object.keys(now.styles)) {
          if (!(id in before.styles)) act(id)
        }
      })

    it('fails with APP15 and records nothing if it deleted the style', () => {
      registerNetwork('net1')
      const assignedBefore = assignedOf('net1')
      mockSetUndoStack.mockClear()
      mockSetNetworkModified.mockClear()
      const unsubscribe = onCreated((id) =>
        useVisualStyleStore.getState().deleteStyle(id),
      )
      let result
      try {
        result = visualStyleApi.applyVisualStyle('net1', sourceStyle())
      } finally {
        unsubscribe()
      }

      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.code).toBe(AppCodes.STYLE_NOT_FOUND.code)
      }
      expect(assignedOf('net1')).toBe(assignedBefore)
      expect(mockSetUndoStack).not.toHaveBeenCalled()
      expect(mockSetNetworkModified).not.toHaveBeenCalled()
    })

    it('records no second assignment if it already assigned the style', () => {
      registerNetwork('net1')
      const unsubscribe = onCreated((id) =>
        useVisualStyleStore.getState().assignStyle('net1', id),
      )
      mockSetUndoStack.mockClear()
      let result
      try {
        result = visualStyleApi.applyVisualStyle('net1', sourceStyle())
      } finally {
        unsubscribe()
      }

      expect(result.success).toBe(true)
      if (result.success) {
        expect(assignedOf('net1')).toBe(result.data.styleId)
      }
      expect(mockSetUndoStack).not.toHaveBeenCalled()
    })
  })
})

// Review on #1064: a call that leaves the style as it was must not mark a
// clean network modified, or Save Workspace uploads it for nothing
describe('style edits that change nothing', () => {
  const currentShape = (): unknown =>
    activeStyleOf('net1')[VPN.NodeShape].defaultValue

  beforeEach(() => {
    registerNetwork('net1')
    mockSetNetworkModified.mockClear()
  })

  it('setDefault with the value it has marks nothing', () => {
    expect(
      visualStyleApi.setDefault('net1', VPN.NodeShape, currentShape() as any)
        .success,
    ).toBe(true)
    expect(mockSetNetworkModified).not.toHaveBeenCalled()

    expect(
      visualStyleApi.setDefault('net1', VPN.NodeShape, 'diamond' as any)
        .success,
    ).toBe(true)
    expect(mockSetNetworkModified).toHaveBeenCalledWith('net1', true)
  })

  it('setDefaults with the values it has marks nothing', () => {
    expect(
      visualStyleApi.setDefaults('net1', {
        [VPN.NodeShape]: currentShape(),
      } as any).success,
    ).toBe(true)
    expect(mockSetNetworkModified).not.toHaveBeenCalled()
  })

  // Review on #1064: the same custom continuous mapping created again used
  // to commit twice (generated defaults, then the custom points), changing
  // the style in between and marking the network
  it('a continuous mapping created again marks nothing the second time', () => {
    useTableStore.setState({
      tables: {
        net1: {
          nodeTable: {
            id: 'net1-nodes',
            columns: [{ name: 'score', type: 'double' }],
            rows: new Map(),
          },
          edgeTable: { id: 'net1-edges', columns: [], rows: new Map() },
        },
      },
    } as any)
    const create = () =>
      visualStyleApi.createContinuousMapping('net1', VPN.NodeHeight, {
        vpType: 'number',
        attribute: 'score',
        attributeValues: [0, 100],
        attributeType: 'double' as any,
        controlPoints: [
          { value: 0, vpValue: 20 },
          { value: 100, vpValue: 60 },
        ],
      })
    expect(create().success).toBe(true)
    expect(mockSetNetworkModified).toHaveBeenCalledWith('net1', true)
    const styleAfterFirst = activeStyleOf('net1')
    mockSetNetworkModified.mockClear()
    Object.keys(mockNetworkModified).forEach(
      (k) => delete mockNetworkModified[k],
    )

    expect(create().success).toBe(true)
    expect(mockSetNetworkModified).not.toHaveBeenCalled()
    expect(activeStyleOf('net1')).toBe(styleAfterFirst)
  })

  it('deleteMapping of a mapping it does not have marks nothing', () => {
    expect(activeStyleOf('net1')[VPN.NodeShape].mapping).toBeUndefined()
    expect(visualStyleApi.deleteMapping('net1', VPN.NodeShape).success).toBe(
      true,
    )
    expect(mockSetNetworkModified).not.toHaveBeenCalled()
  })
})

describe('getAssignedStyle', () => {
  it('fails with APP1 for a network with no style in memory', () => {
    const result = visualStyleApi.getAssignedStyle('nope')

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
  })

  it('names the style the network uses', () => {
    registerNetwork('net1')

    const result = visualStyleApi.getAssignedStyle('net1')

    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data).toEqual({
      styleId: assignedOf('net1'),
      name: 'New Style',
      kind: 'workspace',
    })
  })

  // Review on #1063: a binding whose style has not arrived from another tab
  // yet reports the style as not found
  it('fails with APP15 while the network style has not arrived', () => {
    registerNetwork('net1')
    const binding = useVisualStyleStore.getState().bindings.net1
    useVisualStyleStore.setState((state) => {
      state.bindings.net1 = { ...binding, styleId: 'still-in-transit' }
    })

    const result = visualStyleApi.getAssignedStyle('net1')

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.STYLE_NOT_FOUND.code)
    }
  })

  it('names the style applyVisualStyle created', () => {
    registerNetwork('net1')
    const applied = visualStyleApi.applyVisualStyle('net1', sourceStyle(), {
      name: 'Blue',
    })
    if (!applied.success) throw new Error('fixture failed')

    const result = visualStyleApi.getAssignedStyle('net1')

    expect(result.success && result.data.styleId).toBe(applied.data.styleId)
    expect(result.success && result.data.name).toBe('Blue')
  })
})

describe('assignStyle', () => {
  /** A network with a second, non-active style named "Blue". */
  const withTwoStyles = (): { originalId: IdType; blueId: IdType } => {
    registerNetwork('net1')
    const originalId = assignedOf('net1')
    const applied = visualStyleApi.applyVisualStyle('net1', sourceStyle(), {
      name: 'Blue',
    })
    if (!applied.success) throw new Error('fixture failed')
    // Back to the original, so "Blue" is present but not active
    visualStyleApi.assignStyle('net1', originalId)
    vi.clearAllMocks()
    return { originalId, blueId: applied.data.styleId }
  }

  it('fails with APP1 for a network with no style in memory', () => {
    const result = visualStyleApi.assignStyle('nope', 'whatever')

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.NETWORK_NOT_FOUND.code)
    }
  })

  // Review on #1063: assigning notifies listeners (style:assigned), so the
  // undo entry has to be on the stack first
  it('records the undo entry before the assignment takes effect', () => {
    const { originalId, blueId } = withTwoStyles()
    const assignedWhenRecorded: IdType[] = []
    mockSetUndoStack.mockImplementationOnce(() => {
      assignedWhenRecorded.push(assignedOf('net1'))
    })

    expect(visualStyleApi.assignStyle('net1', blueId).success).toBe(true)

    expect(assignedWhenRecorded).toEqual([originalId])
    expect(assignedOf('net1')).toBe(blueId)
  })

  it('fails with APP15 for an unknown style', () => {
    registerNetwork('net1')
    const assignedBefore = assignedOf('net1')

    const result = visualStyleApi.assignStyle('net1', 'not-a-style')

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe(AppCodes.STYLE_NOT_FOUND.code)
    }
    expect(assignedOf('net1')).toBe(assignedBefore)
  })

  // #1060: styles are shared, so another network's style can be used
  it('assigns a style another network uses, sharing it', () => {
    registerNetwork('net1')
    registerNetwork('net2')

    const result = visualStyleApi.assignStyle('net2', assignedOf('net1'))

    expect(result.success).toBe(true)
    expect(assignedOf('net2')).toBe(assignedOf('net1'))
    visualStyleApi.setDefault('net1', VPN.NodeBackgroundColor, '#00ff00')
    expect(activeStyleOf('net2')[VPN.NodeBackgroundColor].defaultValue).toBe(
      '#00ff00',
    )
  })

  it('makes the target style active and restores its content', () => {
    const { blueId } = withTwoStyles()

    const result = visualStyleApi.assignStyle('net1', blueId)

    expect(result.success).toBe(true)
    expect(assignedOf('net1')).toBe(blueId)
    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue).toBe(
      '#123456',
    )
  })

  it('records one ASSIGN_STYLE undo entry and marks the network modified', () => {
    const { originalId, blueId } = withTwoStyles()

    visualStyleApi.assignStyle('net1', blueId)

    expect(mockSetUndoStack).toHaveBeenCalledTimes(1)
    const [networkId, stack] = mockSetUndoStack.mock.calls[0]
    expect(networkId).toBe('net1')
    expect(stack[0].undoCommand).toBe(UndoCommandType.ASSIGN_STYLE)
    expect(stack[0].description).toBe('Use style "Blue"')
    expect(stack[0].undoParams).toEqual(['net1', originalId])
    expect(stack[0].redoParams).toEqual(['net1', blueId])
    expect(mockSetNetworkModified).toHaveBeenCalledWith('net1', true)
  })

  it('succeeds and does nothing when the style is already active', () => {
    const { originalId } = withTwoStyles()

    const result = visualStyleApi.assignStyle('net1', originalId)

    expect(result.success).toBe(true)
    // No undo entry and no modified mark: an app re-asserting a style must
    // not dirty a clean network.
    expect(mockSetUndoStack).not.toHaveBeenCalled()
    expect(mockSetNetworkModified).not.toHaveBeenCalled()
  })

  it('switches back and forth without losing either style s edits', () => {
    const { originalId, blueId } = withTwoStyles()
    const originalColor =
      activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue

    visualStyleApi.assignStyle('net1', blueId)
    visualStyleApi.setDefault('net1', VPN.NodeBackgroundColor, '#0000ff')
    visualStyleApi.assignStyle('net1', originalId)

    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue).toBe(
      originalColor,
    )

    visualStyleApi.assignStyle('net1', blueId)
    expect(activeStyleOf('net1')[VPN.NodeBackgroundColor].defaultValue).toBe(
      '#0000ff',
    )
  })
})

// #1060 phase 7: the style registry, which takes no network id
describe('the style registry', () => {
  const ok = <T>(result: { success: boolean; data?: T }): T => {
    if (!result.success) throw new Error('expected success')
    return result.data as T
  }

  describe('listStyles', () => {
    it('lists every style with the workspace networks using it', () => {
      mockWorkspaceNetworkIds.push('net1', 'net2')
      registerNetwork('net1')
      visualStyleApi.assignStyle('net1', 'preset-dark')
      registerNetwork('net2')
      useVisualStyleStore.getState().bindNetworkLike('net2', 'net1')
      // A Hierarchy Viewer subnetwork: not a workspace network
      useVisualStyleStore.getState().bindNetworkLike('net1_7', 'net1')

      const { styles } = ok(visualStyleApi.listStyles())

      const dark = styles.find((style) => style.id === 'preset-dark')
      expect(dark).toEqual({
        id: 'preset-dark',
        name: 'Dark',
        kind: 'builtin',
        networkIds: ['net1', 'net2'],
      })
      expect(styles.filter((style) => style.kind === 'builtin').length).toBe(8)
      // net1's first style is no longer used
      expect(
        styles.find((style) => style.name === 'New Style')?.networkIds,
      ).toEqual([])
    })
  })

  describe('createStyle', () => {
    it('adds a workspace style no network uses, with a unique name', () => {
      const first = ok(visualStyleApi.createStyle('Paper', sourceStyle()))
      const second = ok(visualStyleApi.createStyle('Paper', sourceStyle()))

      expect(styleNamed(first.styleId)).toBe('Paper')
      expect(styleNamed(second.styleId)).toBe('Paper 2')
      // Never merged, and bypasses dropped
      expect(second.styleId).not.toBe(first.styleId)
      expect(
        useVisualStyleStore.getState().styles[first.styleId].visualStyle[
          VPN.NodeBackgroundColor
        ].bypassMap.size,
      ).toBe(0)
    })

    it('rejects an invalid style or name with APP9', () => {
      for (const result of [
        visualStyleApi.createStyle('X', { nodeShape: {} } as any),
        visualStyleApi.createStyle('', sourceStyle()),
        visualStyleApi.createStyle(42 as any, sourceStyle()),
      ]) {
        expect(result.success).toBe(false)
        if (!result.success) {
          expect(result.error.code).toBe(AppCodes.INVALID_INPUT.code)
        }
      }
    })
  })

  describe('renameStyle', () => {
    it('returns the stored name and marks the users modified', () => {
      mockWorkspaceNetworkIds.push('net1')
      registerNetwork('net1')
      const taken = ok(visualStyleApi.createStyle('Taken', sourceStyle()))
      expect(taken.styleId).toBeDefined()
      mockSetNetworkModified.mockClear()

      const renamed = ok(
        visualStyleApi.renameStyle(assignedOf('net1'), 'Taken'),
      )

      expect(renamed.name).toBe('Taken 2')
      expect(styleNamed(assignedOf('net1'))).toBe('Taken 2')
      // The name is in every user's CX2
      expect(mockNetworkModified.net1).toBe(true)
    })

    it('refuses a built-in with APP17, and an unknown id with APP15', () => {
      const builtin = visualStyleApi.renameStyle('preset-dark', 'Mine')
      const unknown = visualStyleApi.renameStyle('toString', 'Mine')

      expect(!builtin.success && builtin.error.code).toBe(
        AppCodes.BUILTIN_STYLE_READONLY.code,
      )
      expect(!unknown.success && unknown.error.code).toBe(
        AppCodes.STYLE_NOT_FOUND.code,
      )
      expect(styleNamed('preset-dark')).toBe('Dark')
    })
  })

  describe('duplicateStyle', () => {
    it('copies a style, built-ins too, as an unused workspace style', () => {
      const copy = ok(visualStyleApi.duplicateStyle('preset-dark'))

      const style = useVisualStyleStore.getState().styles[copy.styleId]
      expect(style.kind).toBe('workspace')
      expect(style.name).toBe('Copy of Dark')
    })
  })

  describe('deleteStyle', () => {
    it('moves the networks using it to Minimal and returns them', () => {
      mockWorkspaceNetworkIds.push('net1', 'net2')
      registerNetwork('net1')
      registerNetwork('net2')
      useVisualStyleStore.getState().bindNetworkLike('net2', 'net1')
      const styleId = assignedOf('net1')

      const { reassignedNetworkIds } = ok(visualStyleApi.deleteStyle(styleId))

      expect(reassignedNetworkIds.sort()).toEqual(['net1', 'net2'])
      expect(useVisualStyleStore.getState().styles[styleId]).toBeUndefined()
      expect(assignedOf('net1')).toBe('preset-minimal')
    })

    it('refuses a built-in with APP17', () => {
      const result = visualStyleApi.deleteStyle('preset-dark')

      expect(!result.success && result.error.code).toBe(
        AppCodes.BUILTIN_STYLE_READONLY.code,
      )
      expect(useVisualStyleStore.getState().styles['preset-dark']).toBeDefined()
    })
  })
})

describe('style dependencies (#1155)', () => {
  const defaults = {
    nodeSizeLocked: false,
    arrowColorMatchesEdge: false,
    nodeCustomGraphicsSizeSync: true,
  }
  const read = (networkId: IdType) => {
    const result = visualStyleApi.getDependencies(networkId)
    if (!result.success) throw new Error(result.error.message)
    return result.data.dependencies
  }

  beforeEach(() => registerNetwork('net1'))

  it('fails with APP1 for a network with no style in memory', () => {
    for (const id of ['ghost', '__proto__', 'toString']) {
      for (const result of [
        visualStyleApi.getDependencies(id),
        visualStyleApi.setDependencies(id, { nodeSizeLocked: true }),
      ]) {
        expect(result).toMatchObject({
          success: false,
          error: { code: AppCodes.NETWORK_NOT_FOUND.code },
        })
      }
    }
  })

  it('reads a copy', () => {
    const copy = read('net1') as { nodeSizeLocked: boolean }
    expect(copy).toEqual(defaults)
    copy.nodeSizeLocked = true
    expect(read('net1')).toEqual(defaults)
  })

  it('sets the ones given, for every network on the style, with no undo', () => {
    mockWorkspaceNetworkIds.push('net1', 'net2')
    registerNetwork('net2')
    visualStyleApi.assignStyle('net2', assignedOf('net1'))
    vi.clearAllMocks()

    const result = visualStyleApi.setDependencies('net1', {
      nodeSizeLocked: true,
      nodeCustomGraphicsSizeSync: false,
    })

    expect(result.success).toBe(true)
    const changed = {
      nodeSizeLocked: true,
      arrowColorMatchesEdge: false,
      nodeCustomGraphicsSizeSync: false,
    }
    expect(read('net1')).toEqual(changed)
    expect(read('net2')).toEqual(changed)
    expect(mockSetNetworkModified).toHaveBeenCalledWith('net1', true)
    expect(mockNetworkModified.net2).toBe(true)
    expect(mockSetUndoStack).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing', {}],
    ['the values it has', { nodeSizeLocked: false }],
  ])('marks nothing when given %s', (_label, dependencies) => {
    expect(visualStyleApi.setDependencies('net1', dependencies).success).toBe(
      true,
    )
    expect(mockSetNetworkModified).not.toHaveBeenCalled()
  })

  const bad: Array<[string, unknown]> = [
    ['null', null],
    ['an array', [true]],
    ['a string', 'nodeSizeLocked'],
    ['a Map', new Map([['nodeSizeLocked', true]])],
    [
      'a class instance',
      new (class Dependencies {
        nodeSizeLocked = true
      })(),
    ],
    // Its values are inherited, so they would read as "no change"
    ['a custom prototype', Object.create({ nodeSizeLocked: true })],
    [
      'a custom prototype with none of its own',
      Object.create(
        Object.assign(Object.create(null), { nodeSizeLocked: true }),
      ),
    ],
    [
      'a custom prototype posing as Object.prototype',
      Object.create(
        Object.assign(Object.create(null), {
          constructor: Object,
          hasOwnProperty: true,
          nodeSizeLocked: true,
        }),
      ),
    ],
    ['an unknown name', { nodeSizeLocked: true, nodeSizeLock: true }],
    ['a value that is not a boolean', { nodeSizeLocked: 'true' }],
    ['an undefined value', { nodeSizeLocked: undefined }],
    ['a symbol', { nodeSizeLocked: true, [Symbol('x')]: true }],
    [
      '__proto__',
      JSON.parse('{"nodeSizeLocked":true,"__proto__":{"polluted":true}}'),
    ],
  ]

  it.each(bad)('refuses %s with APP9 and changes nothing', (_label, value) => {
    const styles = styleCount()
    const dependencies = value as any
    for (const result of [
      visualStyleApi.setDependencies('net1', dependencies),
      visualStyleApi.applyVisualStyle('net1', sourceStyle(), { dependencies }),
      visualStyleApi.createStyle('X', sourceStyle(), { dependencies }),
    ]) {
      expect(result).toMatchObject({
        success: false,
        error: { code: AppCodes.INVALID_INPUT.code },
      })
    }
    expect(read('net1')).toEqual(defaults)
    expect(styleCount()).toBe(styles)
    expect(mockSetNetworkModified).not.toHaveBeenCalled()
    expect(({} as any).polluted).toBeUndefined()
  })

  it.each([
    [
      'an object with no prototype',
      Object.assign(Object.create(null), { nodeSizeLocked: true }),
    ],
    [
      // As an iframe or a browser extension passes: another Object.prototype
      'a plain object of another realm',
      runInNewContext('({ nodeSizeLocked: true })'),
    ],
  ])('accepts %s', (_label, dependencies) => {
    expect(visualStyleApi.setDependencies('net1', dependencies).success).toBe(
      true,
    )
    expect(read('net1')).toEqual({ ...defaults, nodeSizeLocked: true })
  })

  it('refuses a missing argument with APP9', () => {
    expect(
      visualStyleApi.setDependencies('net1', undefined as any),
    ).toMatchObject({ error: { code: AppCodes.INVALID_INPUT.code } })
  })

  it('applyVisualStyle keeps those the network uses, unless told otherwise', () => {
    visualStyleApi.setDependencies('net1', { nodeSizeLocked: true })
    visualStyleApi.applyVisualStyle('net1', sourceStyle())
    expect(read('net1')).toEqual({ ...defaults, nodeSizeLocked: true })

    visualStyleApi.applyVisualStyle('net1', sourceStyle(), {
      dependencies: { arrowColorMatchesEdge: true },
    })
    expect(read('net1')).toEqual({
      ...defaults,
      nodeSizeLocked: true,
      arrowColorMatchesEdge: true,
    })
  })

  it('createStyle uses the defaults, and duplicateStyle and assignStyle carry them', () => {
    visualStyleApi.setDependencies('net1', { nodeSizeLocked: true })
    const idOf = (result: ApiResult<{ styleId: IdType }>) =>
      result.success ? result.data.styleId : ''
    const plain = idOf(visualStyleApi.createStyle('Plain', sourceStyle()))
    const arrows = idOf(
      visualStyleApi.createStyle('Arrows', sourceStyle(), {
        dependencies: { arrowColorMatchesEdge: true },
      }),
    )
    const copy = idOf(visualStyleApi.duplicateStyle(arrows))

    visualStyleApi.assignStyle('net1', plain)
    expect(read('net1')).toEqual(defaults)
    visualStyleApi.assignStyle('net1', copy)
    expect(read('net1')).toEqual({ ...defaults, arrowColorMatchesEdge: true })
  })

  it('are in the network-scoped API', () => {
    const { visualStyle } = forNetwork('net1')
    expect(visualStyle.setDependencies({ nodeSizeLocked: true }).success).toBe(
      true,
    )
    expect(visualStyle.getDependencies()).toMatchObject({
      data: { dependencies: { nodeSizeLocked: true } },
    })
  })
})
