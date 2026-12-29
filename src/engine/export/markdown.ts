import { mdEscape } from '@shared/convert/markdown'
import type { Block, ExportModel, Span } from './model'

/**
 * Markdown from the export model (M14, D-037): the title as "#", headings
 * a level below it, **bold** and *italic*, lists, and a rule between
 * pages. Images aren't written (Markdown has no way to hold them in one
 * file); "_[Image]_" marks where they were. Tables (X2) are pipe tables,
 * their first row the header; a merged cell's text is in its first cell.
 * Page columns are read one after the other.
 */

export const NO_TEXT_PAGE = '[No text on this page. It may be a scanned image.]'

function spans(list: readonly Span[]): string {
  return list
    .map((s) => {
      const t = mdEscape(s.text)
      if (t.trim() === '') return t
      // Markers hug the words: spaces stay outside them.
      const [, lead = '', body = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(t) ?? []
      const mark = s.bold && s.italic ? '***' : s.bold ? '**' : s.italic ? '*' : ''
      return `${lead}${mark}${body}${mark}${trail}`
    })
    .join('')
}

function table(b: Extract<Block, { kind: 'table' }>): string {
  const n = b.widths.length
  const line = (cells: (typeof b.rows)[number]): string =>
    `| ${Array.from({ length: n }, (_, k) => {
      const c = cells[k]
      return c ? spans(c.spans).trim() : ''
    }).join(' | ')} |`
  const [first, ...rest] = b.rows
  return [line(first ?? []), `|${' --- |'.repeat(n)}`, ...rest.map(line)].join('\n')
}

export function modelToMarkdown(model: ExportModel, fallbackTitle: string): string {
  const out: string[] = [`# ${mdEscape(model.title ?? fallbackTitle)}`]
  const shift = 1
  let pageHasContent = true
  let page = 0
  const endPage = (): void => {
    if (page > 0 && !pageHasContent) out.push(`_${NO_TEXT_PAGE}_`)
  }
  for (const b of model.blocks) {
    switch (b.kind) {
      case 'page':
        endPage()
        if (b.number > 1 || page > 0) out.push('---')
        page = b.number
        pageHasContent = false
        break
      case 'heading':
        out.push(`${'#'.repeat(Math.min(6, b.level + shift))} ${mdEscape(b.text)}`)
        pageHasContent = true
        break
      case 'paragraph':
        out.push(spans(b.spans))
        pageHasContent = true
        break
      case 'list':
        out.push(b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : '-'} ${spans(it)}`).join('\n'))
        pageHasContent = true
        break
      case 'image':
        out.push('_[Image]_')
        pageHasContent = true
        break
      case 'table':
        out.push(table(b))
        pageHasContent = true
        break
      case 'columns':
        break
    }
  }
  endPage()
  return `${out.join('\n\n')}\n`
}
