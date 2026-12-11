// src/app-api/core/annotationApi.test.ts
// Drives the real AnnotationStore and NetworkSummaryStore: the API is a thin
// layer over the store, and its contract is what the store writes back.
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createAnnotation } from '../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import { useUndoStore } from '../../data/hooks/stores/UndoStore'
import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '../../data/hooks/useUndoStack'
import {
  arrow,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import { AnnotationCodes, AppCodes } from '../types'
import { annotationApi } from './annotationApi'
import { CyWebApi } from './index'
import { forNetwork } from './scopedApi'

vi.mock('../../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data/db')>()),
  putNetworkSummaryToDb: vi.fn().mockResolvedValue(undefined),
}))

const NET = 'net-1'

const addSummary = (value?: string[]): void => {
  const properties =
    value === undefined
      ? []
      : [
          {
            predicateString: '__Annotations',
            value,
            dataType: ValueTypeName.ListString,
            subNetworkId: null,
          },
        ]
  act(() => {
    useNetworkSummaryStore.getState().add(
      NET,
      createNetworkSummary({
        networkId: NET,
        name: 'n',
        nodeCount: 0,
        edgeCount: 0,
        properties,
      }),
    )
  })
}

const summaryAnnotations = (): unknown =>
  useNetworkSummaryStore
    .getState()
    .summaries[
      NET
    ].properties.find((p) => p.predicateString === '__Annotations')?.value

const shapeInput = (name: string, uuid?: string) => ({
  uuid,
  type: 'Shape' as const,
  canvas: 'foreground' as const,
  fields: { name, x: 0, y: 0, width: 1, height: 1, shapeType: 'ELLIPSE' },
})

describe('annotationApi', () => {
  beforeEach(() => {
    act(() => {
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
    })
  })

  describe('reads', () => {
    it('lists annotations in list order and filters by canvas and type', () => {
      addSummary([
        shape(),
        arrow(),
        shape({ uuid: UUID_C, canvas: 'background' }),
      ])
      const all = annotationApi.listAnnotations(NET)
      expect(all.success && all.data.map((a) => a.uuid)).toEqual([
        UUID_A,
        UUID_B,
        UUID_C,
      ])
      const background = annotationApi.listAnnotations(NET, {
        canvas: 'background',
      })
      expect(background.success && background.data.map((a) => a.uuid)).toEqual([
        UUID_C,
      ])
      const arrows = annotationApi.listAnnotations(NET, { type: 'Arrow' })
      expect(arrows.success && arrows.data.map((a) => a.uuid)).toEqual([UUID_B])
    })

    it('gets one annotation by uuid, compared without case', () => {
      addSummary([shape()])
      const result = annotationApi.getAnnotation(NET, UUID_A.toUpperCase())
      expect(result.success && result.data.type).toBe('Shape')
    })

    it('fails with ANNOTATION_NOT_FOUND for an unknown uuid', () => {
      addSummary([shape()])
      const result = annotationApi.getAnnotation(NET, UUID_B)
      expect(result.success).toBe(false)
      expect(!result.success && result.error.code).toBe(
        AnnotationCodes.NOT_FOUND.code,
      )
    })

    it('returns paint order back to front per canvas', () => {
      addSummary([shape({ z: '0' }), shape({ uuid: UUID_C, z: '1' })])
      const result = annotationApi.getPaintOrder(NET, 'foreground')
      expect(result.success && result.data).toEqual([UUID_C, UUID_A])
    })

    it('fails with NETWORK_NOT_FOUND for a network with no summary', () => {
      for (const result of [
        annotationApi.listAnnotations('missing'),
        annotationApi.getAnnotation('missing', UUID_A),
        annotationApi.addAnnotation('missing', shapeInput('x')),
        annotationApi.deleteAnnotation('missing', UUID_A),
      ]) {
        expect(!result.success && result.error.code).toBe(
          AppCodes.NETWORK_NOT_FOUND.code,
        )
      }
      // A rejected write does not leave a detached list behind.
      expect(useAnnotationStore.getState().detached['missing']).toBeUndefined()
    })
  })

  describe('Sub Network Viewer network', () => {
    const SUB = 'sub-1'

    beforeEach(() => {
      act(() => {
        useAnnotationStore.getState().remove(SUB)
        useUndoStore.getState().deleteStack(SUB)
        useAnnotationStore.getState().load(SUB, [shape()])
      })
    })

    it('reads the loaded list', () => {
      const result = annotationApi.listAnnotations(SUB)
      expect(result.success && result.data.map((a) => a.uuid)).toEqual([UUID_A])
    })

    it('rejects every write with ANNOTATIONS_READ_ONLY', () => {
      const before = useAnnotationStore.getState().annotations[SUB]
      for (const result of [
        annotationApi.addAnnotation(SUB, shapeInput('x')),
        annotationApi.addAnnotations(SUB, [shapeInput('x')]),
        annotationApi.updateAnnotation(SUB, UUID_A, { fields: { x: 5 } }),
        annotationApi.updateAnnotations(SUB, [
          { uuid: UUID_A, patch: { fields: { x: 5 } } },
        ]),
        annotationApi.deleteAnnotation(SUB, UUID_A),
        annotationApi.deleteAnnotations(SUB, [UUID_A]),
        annotationApi.reorderAnnotation(SUB, UUID_A, 0),
        annotationApi.moveToFront(SUB, UUID_A),
        annotationApi.moveToBack(SUB, UUID_A),
        annotationApi.moveForward(SUB, UUID_A),
        annotationApi.moveBackward(SUB, UUID_A),
        annotationApi.moveToCanvas(SUB, UUID_A, 'background'),
      ]) {
        expect(!result.success && result.error.code).toBe(
          AnnotationCodes.READ_ONLY.code,
        )
      }
      expect(useAnnotationStore.getState().annotations[SUB]).toBe(before)
      expect(
        useWorkspaceStore.getState().workspace.networkModified[SUB],
      ).toBeUndefined()
      expect(useUndoStore.getState().undoRedoStacks[SUB]).toBeUndefined()
    })
  })

  describe('writes', () => {
    it('adds one annotation and marks the network modified', () => {
      addSummary()
      const result = annotationApi.addAnnotation(NET, shapeInput('A', UUID_A))
      expect(result).toEqual({ success: true, data: { uuid: UUID_A } })
      expect(summaryAnnotations()).toHaveLength(1)
      expect(useWorkspaceStore.getState().workspace.networkModified[NET]).toBe(
        true,
      )
    })

    it('adds a batch all or nothing', () => {
      addSummary()
      const ok = annotationApi.addAnnotations(NET, [
        shapeInput('A', UUID_A),
        shapeInput('B', UUID_B),
      ])
      expect(ok).toEqual({ success: true, data: { uuids: [UUID_A, UUID_B] } })
      const bad = annotationApi.addAnnotations(NET, [
        shapeInput('C', UUID_C),
        { ...shapeInput('D'), type: 'Nope' as any },
      ])
      expect(!bad.success && bad.error.code).toBe(
        AnnotationCodes.UNKNOWN_TYPE.code,
      )
      expect(!bad.success && bad.error.message).toMatch(/^input 1: /)
      expect(summaryAnnotations()).toHaveLength(2)
    })

    it('reports a single add error without a batch index', () => {
      addSummary([shape()])
      const bad = annotationApi.addAnnotation(NET, {
        ...shapeInput('D'),
        type: 'Nope' as any,
      })
      expect(!bad.success && bad.error.code).toBe(
        AnnotationCodes.UNKNOWN_TYPE.code,
      )
      expect(!bad.success && bad.error.message).not.toMatch(/^input /)
    })

    it('exports useAnnotationApi from the barrel', async () => {
      const barrel: Record<string, unknown> = await import('../index')
      expect(barrel.useAnnotationApi).toBeTypeOf('function')
    })

    it('rejects a value holding | without writing', () => {
      addSummary([shape()])
      const result = annotationApi.updateAnnotation(NET, UUID_A, {
        fields: { name: 'a|b' },
      })
      expect(!result.success && result.error.code).toBe(
        AnnotationCodes.PARSE_FAILURE.code,
      )
      expect(summaryAnnotations()).toEqual([shape()])
      expect(
        useWorkspaceStore.getState().workspace.networkModified[NET],
      ).toBeUndefined()
    })

    it('updates one annotation and returns it', () => {
      addSummary([shape()])
      const result = annotationApi.updateAnnotation(NET, UUID_A, {
        fields: { name: 'Renamed' },
      })
      expect(result.success && result.data.fields['name']).toBe('Renamed')
      expect((summaryAnnotations() as string[])[0]).toContain('name=Renamed')
    })

    it('updates a batch all or nothing', () => {
      addSummary([shape(), shape({ uuid: UUID_C, z: '1' })])
      const ok = annotationApi.updateAnnotations(NET, [
        { uuid: UUID_A, patch: { fields: { name: 'one' } } },
        { uuid: UUID_C, patch: { fields: { name: 'two' } } },
      ])
      expect(ok.success && ok.data.map((a) => a.fields['name'])).toEqual([
        'one',
        'two',
      ])
      const before = summaryAnnotations()
      const bad = annotationApi.updateAnnotations(NET, [
        { uuid: UUID_A, patch: { fields: { name: 'three' } } },
        { uuid: UUID_B, patch: { fields: { name: 'four' } } },
      ])
      expect(!bad.success && bad.error.code).toBe(
        AnnotationCodes.NOT_FOUND.code,
      )
      expect(!bad.success && bad.error.message).toMatch(/^input 1: /)
      expect(summaryAnnotations()).toBe(before)
    })

    it('deletes with the cascade reported', () => {
      addSummary([shape(), arrow()])
      const result = annotationApi.deleteAnnotation(NET, UUID_A)
      expect(result).toEqual({ success: true, data: { cascaded: [UUID_B] } })
      expect(summaryAnnotations()).toEqual([])
    })

    it('deletes a batch', () => {
      addSummary([shape(), shape({ uuid: UUID_C })])
      const result = annotationApi.deleteAnnotations(NET, [UUID_A, UUID_C])
      expect(result.success).toBe(true)
      expect(summaryAnnotations()).toEqual([])
    })

    it('names the missing entry of a delete batch', () => {
      addSummary([shape()])
      const before = summaryAnnotations()
      const bad = annotationApi.deleteAnnotations(NET, [UUID_A, UUID_C])
      expect(!bad.success && bad.error.code).toBe(
        AnnotationCodes.NOT_FOUND.code,
      )
      expect(!bad.success && bad.error.message).toBe(
        `input 1: no annotation has uuid ${UUID_C}`,
      )
      expect(summaryAnnotations()).toBe(before)
    })
  })

  describe('z-order and canvas', () => {
    beforeEach(() => {
      addSummary([shape({ z: '1' }), shape({ uuid: UUID_C, z: '0' })])
    })

    const order = () => {
      const result = annotationApi.getPaintOrder(NET, 'foreground')
      return result.success ? result.data : []
    }

    it('moves to front, back, forward and backward', () => {
      expect(order()).toEqual([UUID_A, UUID_C])
      expect(annotationApi.moveToFront(NET, UUID_A)).toEqual({
        success: true,
        data: { oldIndex: 0 },
      })
      expect(order()).toEqual([UUID_C, UUID_A])
      annotationApi.moveToBack(NET, UUID_A)
      expect(order()).toEqual([UUID_A, UUID_C])
      annotationApi.moveForward(NET, UUID_A)
      expect(order()).toEqual([UUID_C, UUID_A])
      annotationApi.moveBackward(NET, UUID_A)
      expect(order()).toEqual([UUID_A, UUID_C])
    })

    it('reorders to an index and rejects one out of range', () => {
      expect(annotationApi.reorderAnnotation(NET, UUID_A, 1).success).toBe(true)
      expect(order()).toEqual([UUID_C, UUID_A])
      const bad = annotationApi.reorderAnnotation(NET, UUID_A, 5)
      expect(!bad.success && bad.error.code).toBe(
        AnnotationCodes.INVALID_INDEX.code,
      )
    })

    it('moves to the other canvas', () => {
      const result = annotationApi.moveToCanvas(NET, UUID_A, 'background')
      expect(result).toEqual({
        success: true,
        data: { oldCanvas: 'foreground', oldIndex: 0 },
      })
      const background = annotationApi.getPaintOrder(NET, 'background')
      expect(background.success && background.data).toEqual([UUID_A])
    })
  })

  describe('surface', () => {
    it('is on window.CyWebApi and in the network-scoped view', () => {
      expect(CyWebApi.annotation).toBe(annotationApi)
      addSummary([shape()])
      const scoped = forNetwork(NET).annotation.listAnnotations()
      expect(scoped.success && scoped.data).toHaveLength(1)
    })

    it('never throws across the boundary', () => {
      addSummary([shape()])
      const real = useAnnotationStore.getState()
      const spy = vi.spyOn(useAnnotationStore, 'getState').mockReturnValue({
        ...real,
        update: () => {
          throw new Error('boom')
        },
      })
      const result = annotationApi.updateAnnotation(NET, UUID_A, {})
      expect(!result.success && result.error.code).toBe(
        AppCodes.OPERATION_FAILED.code,
      )
      spy.mockRestore()
    })
  })

  describe('undo', () => {
    const uuids = (): string[] =>
      useAnnotationStore
        .getState()
        .get(NET)
        .map((a) => a.uuid)

    const undoStack = () => {
      const { result } = renderHook(() => useUndoStack())
      return result
    }

    beforeEach(() => {
      act(() => {
        useUndoStore.getState().deleteAllStacks()
        useWorkspaceStore.getState().setCurrentNetworkId(NET)
      })
    })

    it('an API add is its own undo step after an earlier canvas edit', () => {
      addSummary([])
      let canvasUuid: string | undefined
      act(() => {
        canvasUuid = createAnnotation(NET, { type: 'Shape', x: 0, y: 0 })
      })
      let apiUuid = ''
      act(() => {
        const r = annotationApi.addAnnotation(NET, shapeInput('from api'))
        if (r.success) apiUuid = r.data.uuid
      })
      const stack = undoStack()
      act(() => stack.current.undoLastEdit())
      expect(uuids()).toEqual([canvasUuid])
      act(() => stack.current.undoLastEdit())
      expect(uuids()).toEqual([])
      act(() => stack.current.redoLastEdit())
      act(() => stack.current.redoLastEdit())
      expect(uuids()).toEqual([canvasUuid, apiUuid])
    })

    it('API update and delete undo and redo', () => {
      addSummary([shape()])
      act(() => {
        annotationApi.updateAnnotation(NET, UUID_A, {
          fields: { name: 'renamed' },
        })
      })
      act(() => {
        annotationApi.deleteAnnotation(NET, UUID_A)
      })
      const stack = undoStack()
      act(() => stack.current.undoLastEdit())
      const restored = annotationApi.getAnnotation(NET, UUID_A)
      expect(restored.success && restored.data.fields['name']).toBe('renamed')
      act(() => stack.current.undoLastEdit())
      const original = annotationApi.getAnnotation(NET, UUID_A)
      expect(original.success && original.data.fields['name']).not.toBe(
        'renamed',
      )
      act(() => stack.current.redoLastEdit())
      act(() => stack.current.redoLastEdit())
      expect(uuids()).toEqual([])
    })

    it('a string without a uuid keeps its first uuid across undo and redo', () => {
      addSummary([shape({ uuid: undefined })])
      const [first] = uuids()
      act(() => {
        annotationApi.addAnnotation(NET, shapeInput('unrelated'))
      })
      const stack = undoStack()
      act(() => stack.current.undoLastEdit())
      expect(uuids()).toEqual([first])
      act(() => stack.current.redoLastEdit())
      expect(uuids()[0]).toBe(first)
      act(() => stack.current.undoLastEdit())
      let result: ReturnType<typeof annotationApi.updateAnnotation> | undefined
      act(() => {
        result = annotationApi.updateAnnotation(NET, first, {
          fields: { name: 'renamed' },
        })
      })
      expect(result?.success).toBe(true)
    })

    it('a rejected or no-op API write posts no undo entry', () => {
      addSummary([shape()])
      act(() => {
        annotationApi.deleteAnnotation(NET, 'no-such-uuid')
        annotationApi.updateAnnotations(NET, [])
      })
      expect(
        useUndoStore.getState().undoRedoStacks[NET]?.undoStack ?? [],
      ).toEqual([])
    })
  })

  describe('error codes', () => {
    const codeOf = (result: {
      success: boolean
      error?: { code: string; message: string }
    }): string | undefined => result.error?.code
    const api = annotationApi as unknown as Record<
      string,
      (...args: unknown[]) => ReturnType<typeof annotationApi.getAnnotation>
    >

    it.each(['__proto__', 'constructor', 'toString'])(
      'answers NETWORK_NOT_FOUND for the network id %s',
      (id) => {
        addSummary([shape()])
        const expected = AppCodes.NETWORK_NOT_FOUND.code
        expect(codeOf(annotationApi.listAnnotations(id))).toBe(expected)
        expect(codeOf(annotationApi.getPaintOrder(id, 'foreground'))).toBe(
          expected,
        )
        expect(codeOf(annotationApi.addAnnotation(id, shapeInput('x')))).toBe(
          expected,
        )
      },
    )

    it('answers INVALID_CANVAS for a bad canvas on a read', () => {
      addSummary([shape()])
      const expected = AnnotationCodes.INVALID_CANVAS.code
      expect(codeOf(api.getPaintOrder(NET, 'bogus'))).toBe(expected)
      expect(codeOf(api.getPaintOrder(NET))).toBe(expected)
      expect(codeOf(api.listAnnotations(NET, { canvas: 'bogus' }))).toBe(
        expected,
      )
    })

    it('answers UNKNOWN_ANNOTATION_TYPE for a bad type on a read', () => {
      addSummary([shape()])
      expect(codeOf(api.listAnnotations(NET, { type: 'bogus' }))).toBe(
        AnnotationCodes.UNKNOWN_TYPE.code,
      )
      const unknown = annotationApi.listAnnotations(NET, { type: 'Unknown' })
      expect(unknown.success && unknown.data).toEqual([])
    })

    it.each<[string, string, unknown[]]>([
      ['addAnnotation with a null input', 'addAnnotation', [null]],
      [
        'addAnnotation without fields',
        'addAnnotation',
        [{ type: 'Shape', canvas: 'foreground' }],
      ],
      [
        'addAnnotation with array fields',
        'addAnnotation',
        [{ type: 'Shape', canvas: 'foreground', fields: [] }],
      ],
      [
        'addAnnotation with a non-string uuid',
        'addAnnotation',
        [{ ...shapeInput('x'), uuid: 7 }],
      ],
      ['addAnnotations with a non-array', 'addAnnotations', [shapeInput('x')]],
      ['addAnnotations with a null entry', 'addAnnotations', [[null]]],
      [
        'updateAnnotation with a null patch',
        'updateAnnotation',
        [UUID_A, null],
      ],
      [
        'updateAnnotation with non-object fields',
        'updateAnnotation',
        [UUID_A, { fields: 'name' }],
      ],
      ['updateAnnotation without a uuid', 'updateAnnotation', [undefined, {}]],
      ['updateAnnotations with a non-array', 'updateAnnotations', [{}]],
      [
        'updateAnnotations with an entry without a patch',
        'updateAnnotations',
        [[{ uuid: UUID_A }]],
      ],
      ['getAnnotation without a uuid', 'getAnnotation', []],
      ['deleteAnnotation with a number', 'deleteAnnotation', [7]],
      ['deleteAnnotations with a string', 'deleteAnnotations', ['abc']],
      ['deleteAnnotations with a non-string entry', 'deleteAnnotations', [[7]]],
      ['listAnnotations with null options', 'listAnnotations', [null]],
      ['reorderAnnotation without a uuid', 'reorderAnnotation', [undefined, 0]],
      ['moveToFront without a uuid', 'moveToFront', []],
      ['moveToCanvas without a uuid', 'moveToCanvas', [null, 'background']],
    ])('answers INVALID_INPUT for %s', (_, method, args) => {
      addSummary([shape()])
      const result = api[method](NET, ...args)
      expect(codeOf(result)).toBe(AppCodes.INVALID_INPUT.code)
      expect(result.success ? '' : result.error.message).not.toContain(
        'TypeError',
      )
      expect(summaryAnnotations()).toEqual([shape()])
    })

    it('rejects a null field value without writing', () => {
      addSummary([shape()])
      const result = api.updateAnnotation(NET, UUID_A, {
        fields: { name: null },
      })
      expect(codeOf(result)).toBe(AnnotationCodes.FIELD_TYPE_MISMATCH.code)
      expect(summaryAnnotations()).toEqual([shape()])
    })

    it('adds an image whose URL holds =', () => {
      addSummary([])
      let added: ReturnType<typeof annotationApi.addAnnotation> | undefined
      act(() => {
        added = annotationApi.addAnnotation(NET, {
          type: 'Image',
          canvas: 'foreground',
          fields: {
            name: 'Image 1',
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            URL: 'https://x.org/a.png?w=200',
          },
        })
      })
      expect(added?.success).toBe(true)
      const listed = annotationApi.listAnnotations(NET)
      expect(listed.success && listed.data[0].fields['URL']).toBe(
        'https://x.org/a.png?w%3D200',
      )
    })
  })
})
