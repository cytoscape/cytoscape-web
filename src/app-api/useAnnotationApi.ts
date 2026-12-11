// src/app-api/useAnnotationApi.ts
import type { AnnotationApi } from './core/annotationApi'
import { annotationApi } from './core/annotationApi'

export type { AnnotationApi }
export const useAnnotationApi = (): AnnotationApi => annotationApi
