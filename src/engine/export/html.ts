import type { ExportModel, Span } from './model'

/**
 * HTML from the export model (M14, D-037): one self-contained file:
 * semantic headings, paragraphs, lists, bold and italic, images embedded
 * as data URLs, and a rule between pages. Reflowed, not positioned.
 */

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function spans(list: readonly Span[]): string {
  return list
    .map((s) => {
      let t = esc(s.text)
      if (s.italic) t = `<em>${t}</em>`
      if (s.bold) t = `<strong>${t}</strong>`
      return t
    })
    .join('')
}

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function modelToHtml(model: ExportModel, fallbackTitle: string): string {
  const title = model.title ?? fallbackTitle
  const body: string[] = [`<h1>${esc(title)}</h1>`]
  let page = 0
  for (const b of model.blocks) {
    switch (b.kind) {
      case 'page':
        if (page > 0) body.push(`<hr class="page" data-page="${b.number}">`)
        page = b.number
        break
      case 'heading':
        body.push(`<h${b.level + 1}>${esc(b.text)}</h${b.level + 1}>`)
        break
      case 'paragraph':
        body.push(`<p>${spans(b.spans)}</p>`)
        break
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul'
        body.push(`<${tag}>${b.items.map((it) => `<li>${spans(it)}</li>`).join('')}</${tag}>`)
        break
      }
      case 'image':
        body.push(
          `<figure><img src="data:${b.mime};base64,${base64(b.data)}" width="${Math.round((b.width * 96) / 72)}" alt=""></figure>`
        )
        break
    }
  }
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
body { font-family: Georgia, serif; max-width: 42em; margin: 2em auto; padding: 0 1em; line-height: 1.5; }
h1, h2, h3, h4 { font-family: system-ui, sans-serif; line-height: 1.2; }
hr.page { border: none; border-top: 1px dashed #bbb; margin: 2em 0; }
figure { margin: 1em 0; } img { max-width: 100%; height: auto; }
</style>
</head>
<body>
${body.join('\n')}
</body>
</html>
`
}
