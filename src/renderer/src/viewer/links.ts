import { create } from 'zustand'
import { toast } from 'sonner'
import type { LinkTarget, PageLink } from '@shared/engine-types'
import { openableExternalUrl } from '@shared/constants'
import type { RenderService } from './render-service'
import { navigation } from './view-actions'

/** The external URL waiting for the user's confirmation, if any. */
export const useLinkPrompt = create<{ url: string | null }>(() => ({ url: null }))

/**
 * Follows a link or outline target: internal targets jump (with history),
 * external ones ask before opening, anything else is refused with a message.
 * PDF JavaScript is never run (rule 8).
 */
export function activateTarget(docId: string, target: LinkTarget): void {
  switch (target.kind) {
    case 'page':
      navigation.goTo(docId, target.page, target.x, target.y)
      return
    case 'invalid':
      toast.error('This link points to a place that doesn’t exist in this document.')
      return
    case 'uri': {
      const url = openableExternalUrl(target.uri)
      if (url) useLinkPrompt.setState({ url })
      else
        toast.error('This link can’t be opened.', {
          description: 'PaperTidy only opens web and email links.'
        })
    }
  }
}

export async function confirmOpenExternal(): Promise<void> {
  const { url } = useLinkPrompt.getState()
  useLinkPrompt.setState({ url: null })
  if (url && !(await window.papertidy.shell.openExternal(url))) toast.error('This link can’t be opened.')
}

export function cancelOpenExternal(): void {
  useLinkPrompt.setState({ url: null })
}

const cache = new Map<string, Promise<readonly PageLink[]>>()

/** Links of a page, fetched once per document and page. */
export function pageLinks(render: RenderService, docId: string, page: number): Promise<readonly PageLink[]> {
  const key = `${docId}|${page}`
  let p = cache.get(key)
  if (!p) {
    p = render.host.pageLinks(docId, page).then((r) => (r.ok ? r.value : []))
    cache.set(key, p)
  }
  return p
}

/** Forgets cached links of a document (or only of `pages`). */
export function forgetLinks(docId: string, pages?: readonly number[]): void {
  const only = pages ? new Set(pages.map((p) => `${docId}|${p}`)) : null
  for (const k of [...cache.keys()]) if (only ? only.has(k) : k.startsWith(`${docId}|`)) cache.delete(k)
}

/** Tooltip for a link. */
export function describeTarget(target: LinkTarget): string {
  switch (target.kind) {
    case 'page':
      return `Go to page ${target.page + 1}`
    case 'uri':
      return target.uri
    case 'invalid':
      return 'Broken link'
  }
}
