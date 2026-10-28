/**
 * PDF dates (ISO 32000-2 §7.9.4): "D:YYYYMMDDHHmmSSOHH'mm'", where every
 * part after the year is optional and O is +, - or Z. XMP uses ISO 8601.
 */

export interface PdfDate {
  /** The instant. */
  readonly date: Date
  /** The writer's offset from UTC in minutes (east positive), or null when the date gave none. */
  readonly offset: number | null
}

const RE =
  /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([+\-Zz])(?:(\d{2})'?(?:(\d{2})'?)?)?)?\s*$/

/** Parses a PDF date; null when it isn't one (or isn't a real date). */
export function parsePdfDate(s: string): PdfDate | null {
  const m = RE.exec(s.trim())
  if (!m) return null
  const n = (i: number, d: number): number => (m[i] === undefined ? d : Number(m[i]))
  const [y, mo, d, h, mi, se] = [n(1, 0), n(2, 1), n(3, 1), n(4, 0), n(5, 0), n(6, 0)]
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null
  const sign = m[7]
  const offset =
    sign === undefined
      ? null
      : sign === 'Z' || sign === 'z'
        ? 0
        : (sign === '-' ? -1 : 1) * (n(8, 0) * 60 + n(9, 0))
  const utc = Date.UTC(y, mo - 1, d, h, mi, se) - (offset ?? 0) * 60_000
  const date = new Date(utc)
  // Rejects 31 February and the like.
  const back = new Date(utc + (offset ?? 0) * 60_000)
  if (back.getUTCDate() !== d || back.getUTCMonth() !== mo - 1) return null
  return { date, offset }
}

const pad = (n: number, w = 2): string => String(Math.abs(n)).padStart(w, '0')

/** "D:20261028103000+01'00'" for `date` at `offset` minutes east of UTC. */
export function formatPdfDate(date: Date, offset: number): string {
  const local = new Date(date.getTime() + offset * 60_000)
  const sign = offset < 0 ? '-' : '+'
  return (
    `D:${local.getUTCFullYear()}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}` +
    `${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}${pad(local.getUTCSeconds())}` +
    `${sign}${pad(Math.trunc(Math.abs(offset) / 60))}'${pad(Math.abs(offset) % 60)}'`
  )
}

/** The same instant as XMP wants it: "2026-10-28T10:30:00+01:00". */
export function formatXmpDate(date: Date, offset: number): string {
  const local = new Date(date.getTime() + offset * 60_000)
  const sign = offset < 0 ? '-' : '+'
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${sign}${pad(Math.trunc(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  )
}

/** This machine's offset from UTC now, in minutes east. */
export const localOffset = (d = new Date()): number => -d.getTimezoneOffset()
