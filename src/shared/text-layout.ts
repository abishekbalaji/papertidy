/**
 * Line layout for added text (M8): wraps paragraphs to a width and places
 * each line for an alignment. Measuring is the caller's (the engine uses
 * the font's own advance widths, so layout matches what is written).
 */

export type TextAlign = 'left' | 'center' | 'right' | 'justify'

/** Distance between lines, and from the box's top to the first baseline, in multiples of the font size. */
export const LINE_HEIGHT = 1.2
export const FIRST_BASELINE = 0.9

export interface LaidLine {
  readonly text: string
  /** Offset from the box's left edge, in points. */
  readonly x: number
  /** The line's natural width, in points. */
  readonly width: number
  /** For justify: extra space after each space character, in points (0 otherwise). */
  readonly wordSpace: number
}

/**
 * Lays `text` out in lines no wider than `width` (points). Paragraphs are
 * kept (newlines); words wrap at spaces; a word wider than the line is
 * broken between characters. `measure` gives a string's width in points.
 * Justified lines are stretched, except each paragraph's last line.
 */
export function layoutText(
  text: string,
  width: number,
  align: TextAlign,
  measure: (s: string) => number
): LaidLine[] {
  const lines: { text: string; last: boolean }[] = []
  for (const para of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = para.split(' ')
    let line = ''
    const push = (s: string, last: boolean): void => {
      lines.push({ text: s, last })
    }
    for (let w = 0; w < words.length; w++) {
      let word = words[w] ?? ''
      const candidate = line === '' ? word : `${line} ${word}`
      if (measure(candidate) <= width || (line === '' && word === '')) {
        line = candidate
        continue
      }
      if (line !== '') push(line, false)
      // The word alone may still be too wide: break it between characters.
      while (measure(word) > width && Array.from(word).length > 1) {
        const chars = Array.from(word)
        let k = 1
        while (k < chars.length && measure(chars.slice(0, k + 1).join('')) <= width) k++
        push(chars.slice(0, k).join(''), false)
        word = chars.slice(k).join('')
      }
      line = word
    }
    push(line, true)
  }
  return lines.map(({ text: t, last }) => {
    const w = measure(t)
    const free = Math.max(0, width - w)
    const spaces = (t.match(/ /g) ?? []).length
    if (align === 'justify' && !last && spaces > 0)
      return { text: t, x: 0, width: w, wordSpace: free / spaces }
    const x = align === 'center' ? free / 2 : align === 'right' ? free : 0
    return { text: t, x, width: w, wordSpace: 0 }
  })
}
