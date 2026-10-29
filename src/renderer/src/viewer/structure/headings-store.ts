import { create } from 'zustand'

/** Document > Bookmarks from Headings… (M16): the dialog, for one document. */
export const useHeadingsDialog = create<{ readonly docId: string | null }>(() => ({ docId: null }))

export const headingsDialog = {
  open(docId: string): void {
    useHeadingsDialog.setState({ docId })
  },
  close(): void {
    useHeadingsDialog.setState({ docId: null })
  }
}
