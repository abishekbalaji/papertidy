import { create } from 'zustand'

/** The annotation under the pointer (select tool), for the outline and tooltip. */
export const useAnnotHover = create<{
  readonly docId: string | null
  readonly page: number
  readonly id: number
}>(() => ({ docId: null, page: -1, id: -1 }))

export function setAnnotHover(docId: string | null, page = -1, id = -1): void {
  const s = useAnnotHover.getState()
  if (s.docId !== docId || s.page !== page || s.id !== id) useAnnotHover.setState({ docId, page, id })
}
