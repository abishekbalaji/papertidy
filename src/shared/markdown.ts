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
