import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useViews } from '../../view-store'
import { targetPages } from '../actions'
import { parseRanges, type RangeResult } from '@shared/pages/page-ranges'

export const pagesText = (pages: readonly number[]): string =>
  pages.length === 1 ? `page ${(pages[0] ?? 0) + 1}` : `${pages.length} pages`

type PageScope = 'pages' | 'all' | 'range'

/** The pages a dialog applies to: the current/selected ones, all, or typed ranges. */
export function usePageScope(docId: string): {
  readonly scope: PageScope
  readonly setScope: (s: PageScope) => void
  readonly ranges: string
  readonly setRanges: (r: string) => void
  readonly pages: RangeResult<number[]>
  readonly picker: React.JSX.Element
} {
  const count = useViews((s) => s.views[docId]?.sizes.length ?? 0)
  const [chosen] = useState(() => [...targetPages(docId)].sort((a, b) => a - b))
  const [scope, setScope] = useState<PageScope>('pages')
  const [ranges, setRanges] = useState('')
  const pages: RangeResult<number[]> =
    scope === 'pages'
      ? { ok: true, value: chosen }
      : scope === 'all'
        ? { ok: true, value: Array.from({ length: count }, (_, i) => i) }
        : parseRanges(ranges, count)
  const picker = (
    <div className="flex items-center gap-2">
      <Label htmlFor="scope" className="w-20">
        Pages
      </Label>
      <select
        id="scope"
        data-testid="page-scope"
        className="h-8 rounded-md border bg-background px-2"
        value={scope}
        onChange={(e) => {
          setScope(e.target.value as PageScope)
        }}
      >
        <option value="pages">
          {chosen.length === 1 ? `Page ${(chosen[0] ?? 0) + 1}` : `The ${chosen.length} selected pages`}
        </option>
        <option value="all">All pages</option>
        <option value="range">Pages…</option>
      </select>
      {scope === 'range' && (
        <Input
          aria-label="Page ranges"
          data-testid="scope-ranges"
          className="h-8 flex-1"
          placeholder="1-3, 5"
          value={ranges}
          onChange={(e) => {
            setRanges(e.target.value)
          }}
        />
      )}
    </div>
  )
  return { scope, setScope, ranges, setRanges, pages, picker }
}
