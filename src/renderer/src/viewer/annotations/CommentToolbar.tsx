import {
  Highlighter,
  MousePointer2,
  Strikethrough,
  Underline,
  WavesHorizontal,
  type LucideIcon
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { CommandBus } from '../../state/commands'
import type { RenderService } from '../render-service'
import { MARKUP_TOOLS, PALETTE, tools, useTools, type ToolId } from './tool-store'
import { markupSelection } from './markup'

const TOOLS: readonly {
  readonly id: ToolId
  readonly label: string
  readonly key: string
  readonly icon: LucideIcon
}[] = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'highlight', label: 'Highlight', key: 'H', icon: Highlighter },
  { id: 'underline', label: 'Underline', key: 'U', icon: Underline },
  { id: 'strikeout', label: 'Strikethrough', key: 'K', icon: Strikethrough },
  { id: 'squiggly', label: 'Squiggly underline', key: 'Q', icon: WavesHorizontal }
]

/** Single-key shortcuts (outside text fields), as shown in the buttons' titles. */
export const TOOL_KEYS: Readonly<Record<string, ToolId>> = Object.fromEntries(
  TOOLS.map((t) => [t.key.toLowerCase(), t.id])
)

const css = (c: readonly number[]): string =>
  `rgb(${Math.round((c[0] ?? 0) * 255)} ${Math.round((c[1] ?? 0) * 255)} ${Math.round((c[2] ?? 0) * 255)})`

/**
 * The Comment toolbar (View > Comment Toolbar): annotation tools and the
 * colour for the current one. With text selected, a markup tool marks it up
 * at once; otherwise it becomes the tool, and dragging over text marks it up.
 */
export function CommentToolbar({
  docId,
  render,
  commands
}: {
  docId: string
  render: RenderService
  commands: CommandBus
}): React.JSX.Element | null {
  const { tool, toolbarOpen, colors } = useTools()
  if (!toolbarOpen) return null
  const color = colors[tool]

  const pick = async (id: ToolId): Promise<void> => {
    const markup = MARKUP_TOOLS[id]
    // Selected text first: mark it up right away and stay in the select tool (Acrobat).
    if (markup && tool === 'select' && (await markupSelection(render, commands, docId, markup, id, true)))
      return
    tools.setTool(id)
  }

  return (
    <div
      className="flex h-10 shrink-0 items-center gap-1 border-b bg-muted/40 px-2 text-sm"
      role="toolbar"
      aria-label="Comment"
      data-testid="comment-toolbar"
    >
      {TOOLS.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="icon-sm"
          aria-label={t.label}
          aria-pressed={tool === t.id}
          title={`${t.label} (${t.key})`}
          data-testid={`tool-${t.id}`}
          className={cn(tool === t.id && 'bg-accent text-accent-foreground')}
          onMouseDown={(e) => {
            // Keep the text selection: the button must not take focus or clear it.
            e.preventDefault()
          }}
          onClick={() => void pick(t.id)}
        >
          <t.icon />
        </Button>
      ))}
      {tool !== 'select' && (
        <>
          <div className="mx-2 h-5 w-px bg-border" />
          <div className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
            {PALETTE.map((p) => {
              const on = p.color.every((v, i) => Math.abs(v - (color[i] ?? -1)) < 1e-3)
              return (
                <button
                  key={p.name}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={p.name}
                  title={p.name}
                  data-testid={`color-${p.name.toLowerCase()}`}
                  className={cn(
                    'size-5 rounded-full border border-black/20',
                    on && 'ring-2 ring-ring ring-offset-1 ring-offset-background'
                  )}
                  style={{ background: css(p.color) }}
                  onClick={() => {
                    tools.setColor(tool, p.color)
                  }}
                />
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
