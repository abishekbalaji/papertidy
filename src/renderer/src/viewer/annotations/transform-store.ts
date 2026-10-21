import { create } from 'zustand'
import type { ShapePoint } from '@shared/engine-types'
import type { Handle } from '@shared/annot-transform'

/** A move or resize being dragged: what the selection outline previews until release. */
export type TransformDraft =
  | {
      readonly kind: 'move'
      readonly docId: string
      readonly page: number
      readonly ids: readonly number[]
      readonly dx: number
      readonly dy: number
    }
  | {
      readonly kind: 'resize'
      readonly docId: string
      readonly page: number
      readonly id: number
      readonly handle: Handle
      readonly rect: readonly [number, number, number, number]
    }
  | {
      readonly kind: 'line'
      readonly docId: string
      readonly page: number
      readonly id: number
      readonly line: readonly [ShapePoint, ShapePoint]
    }

export const useTransform = create<{ readonly draft: TransformDraft | null }>(() => ({ draft: null }))

export const transforms = {
  get: (): TransformDraft | null => useTransform.getState().draft,
  set(draft: TransformDraft | null): void {
    useTransform.setState({ draft })
  }
}
