import { toast } from 'sonner'
import type { MarkupType, PageText } from '@shared/engine-types'
import { selectionQuads } from '@shared/markup'
import type { CommandBus } from '../../state/commands'
import { annotationAuthor } from '../../state/settings'
import type { RenderService } from '../render-service'
import { loadPageText, selection, useSelection } from '../selection/selection'
import { tools } from './tool-store'
import { annotSelection } from './annotation-store'

/**
 * Turns the current text selection into a markup annotation (one per page,
 * one undo step) in the tool's colour and clears the text selection. With
 * `select`, the new annotation becomes the selection (marking up from the
 * select tool); a markup tool keeps marking up instead. False if no text was selected.
 */
export async function markupSelection(
  render: RenderService,
  commands: CommandBus,
  docId: string,
  type: MarkupType,
  tool: Parameters<typeof tools.setColor>[0],
  select: boolean
): Promise<boolean> {
  const { docId: selDoc } = useSelection.getState()
  const range = selDoc === docId ? selection.range(docId) : null
  if (!range) return false
  const [start, end] = range
  const pages: PageText[] = []
  for (let p = start.page; p <= end.page; p++) pages.push(await loadPageText(render, docId, p))
  const quads = selectionQuads(pages, start, end)
  if (quads.length === 0) return false
  const spec = { author: annotationAuthor(), color: tools.get().colors[tool], opacity: 1 }
  selection.clear()
  const r = await commands.runEdit(docId, {
    kind: 'addAnnotations',
    items: quads.map((q) => ({ page: q.page, spec: { ...spec, type, quads: q.quads } }))
  })
  if (!r.ok) return true
  const first = r.value.created[0]
  const page = quads[0]?.page
  if (first === undefined || page === undefined) toast.message('Nothing to mark up in the selection.')
  else if (select) annotSelection.select(docId, page, first)
  return true
}
