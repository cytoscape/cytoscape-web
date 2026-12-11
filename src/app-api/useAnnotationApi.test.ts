// src/app-api/useAnnotationApi.test.ts
import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'

import { annotationApi } from './core/annotationApi'
import { useAnnotationApi } from './useAnnotationApi'

it('returns the core annotationApi object', () => {
  const { result } = renderHook(() => useAnnotationApi())
  expect(result.current).toBe(annotationApi)
})
