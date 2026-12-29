import { mdEscape } from '@shared/convert/markdown'

export { mdEscape }

export const NO_TEXT_NOTE = '[No text on this page. It may be a scanned image.]'

export function formatText(pages: readonly string[], kind: 'txt' | 'md', title: string): string {
  if (kind === 'txt') {
    return pages.map((t, i) => `--- Page ${i + 1} ---\n\n${t || NO_TEXT_NOTE}\n`).join('\n')
  }
  const body = pages
    .map((t, i) => `## Page ${i + 1}\n\n${t ? mdEscape(t) : `_${NO_TEXT_NOTE}_`}\n`)
    .join('\n')
  return `# ${mdEscape(title)}\n\n${body}`
}
