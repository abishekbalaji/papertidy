export const NO_TEXT_NOTE = '[No text on this page. It may be a scanned image.]'

/** Escapes characters that would turn plain lines into Markdown syntax. */
export function mdEscape(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/([\\`*_[\]<>|])/g, '\\$1')
        // Line starts that Markdown would read as headings or lists ("2\." for numbers).
        .replace(/^(\s*)(#|-|\+)(\s)/, '$1\\$2$3')
        .replace(/^(\s*)(\d+)\.(\s)/, '$1$2\\.$3')
    )
    .join('\n')
}

export function formatText(pages: readonly string[], kind: 'txt' | 'md', title: string): string {
  if (kind === 'txt') {
    return pages.map((t, i) => `--- Page ${i + 1} ---\n\n${t || NO_TEXT_NOTE}\n`).join('\n')
  }
  const body = pages
    .map((t, i) => `## Page ${i + 1}\n\n${t ? mdEscape(t) : `_${NO_TEXT_NOTE}_`}\n`)
    .join('\n')
  return `# ${mdEscape(title)}\n\n${body}`
}
