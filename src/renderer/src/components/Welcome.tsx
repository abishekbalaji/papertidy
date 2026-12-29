import { useEffect, useState } from 'react'
import { FileText, FolderOpen, Pin, PinOff } from 'lucide-react'
import { toast } from 'sonner'
import type { RecentFile } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { type DocumentController } from '../state/documents'

export function Welcome({ docs }: { docs: DocumentController }): React.JSX.Element {
  const [recent, setRecent] = useState<readonly RecentFile[]>([])
  useEffect(() => {
    let live = true
    const load = (): void => {
      void window.papertidy.recent.list().then((l) => {
        if (live) setRecent(l)
      })
    }
    load()
    const off = window.papertidy.recent.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [])
  const open = (r: RecentFile): void => {
    void window.papertidy.files.openRecent(r.path).then((h) => {
      if (h) return docs.open([h])
      toast.error(`“${r.name}” is no longer available`)
      return undefined
    })
  }
  const pin = async (r: RecentFile, pinned: boolean): Promise<void> => {
    setRecent(await window.papertidy.recent.pin(r.path, pinned))
  }
  const menu = async (r: RecentFile): Promise<void> => {
    const choice = await window.papertidy.recent.contextMenu(r.path)
    if (choice === 'open') open(r)
    else if (choice === 'pin' || choice === 'unpin') await pin(r, choice === 'pin')
    else if (choice === 'remove') setRecent(await window.papertidy.recent.remove(r.path))
  }
  const pinned = recent.filter((r) => r.pinned)
  const others = recent.filter((r) => !r.pinned)
  const section = (title: string, list: readonly RecentFile[], testId: string): React.JSX.Element => (
    <section className="w-full" data-testid={testId} aria-label={title}>
      <h2 className="mb-2 text-sm font-medium text-muted-foreground">{title}</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
        {list.map((r) => (
          <RecentCard
            key={r.path}
            file={r}
            onOpen={() => {
              open(r)
            }}
            onPin={() => void pin(r, !r.pinned)}
            onMenu={() => void menu(r)}
          />
        ))}
      </ul>
    </section>
  )

  return (
    <div data-testid="welcome" className="flex h-full flex-col items-center gap-6 overflow-y-auto px-8 py-10">
      <div className="flex flex-col items-center gap-2">
        <FileText className="size-12 text-muted-foreground" aria-hidden />
        <h1 className="text-2xl font-semibold" data-testid="app-title">
          PaperTidy
        </h1>
        <p className="text-sm text-muted-foreground">Open a PDF, or drop one anywhere in this window.</p>
      </div>
      <Button onClick={() => void window.papertidy.files.openDialog().then((h) => docs.open(h))}>
        <FolderOpen /> Open PDF…
      </Button>
      <div className="flex w-full max-w-4xl flex-col gap-6">
        {pinned.length > 0 && section('Pinned', pinned, 'recent-pinned')}
        {others.length > 0 && section('Recent', others, 'recent-recent')}
      </div>
    </div>
  )
}

/** A recent file on the welcome screen: page 1, its name and folder, a pin (M19). */
function RecentCard({
  file,
  onOpen,
  onPin,
  onMenu
}: {
  file: RecentFile
  onOpen: () => void
  onPin: () => void
  onMenu: () => void
}): React.JSX.Element {
  const [thumb, setThumb] = useState<string | null>(null)
  useEffect(() => {
    let url: string | null = null
    let live = true
    void window.papertidy.recent.thumbnail(file.path).then((png) => {
      if (!live || !png) return
      url = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
      setThumb(url)
    })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [file.path])
  const folder = file.path.slice(0, Math.max(0, file.path.length - file.name.length - 1))
  return (
    <li
      className="group relative flex flex-col overflow-hidden rounded-md border bg-card"
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu()
      }}
    >
      <button
        type="button"
        data-testid="recent-item"
        className="flex flex-col text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        title={file.path}
        onClick={onOpen}
      >
        <span className="flex h-36 items-center justify-center overflow-hidden border-b bg-muted">
          {thumb ? (
            <img src={thumb} alt="" data-testid="recent-thumb" className="max-h-full max-w-full shadow-sm" />
          ) : (
            <FileText className="size-8 text-muted-foreground" aria-hidden />
          )}
        </span>
        <span className="truncate px-2 pt-1.5 text-sm">{file.name}</span>
        <span className="truncate px-2 pb-1.5 text-xs text-muted-foreground">{folder}</span>
      </button>
      <button
        type="button"
        data-testid="recent-pin"
        aria-pressed={file.pinned === true}
        aria-label={file.pinned ? `Unpin ${file.name}` : `Pin ${file.name}`}
        title={file.pinned ? 'Unpin' : 'Pin to the top'}
        className={cn(
          'absolute top-1 right-1 rounded bg-background/80 p-1 text-muted-foreground hover:text-foreground focus-visible:opacity-100',
          file.pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        )}
        onClick={onPin}
      >
        {file.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </button>
    </li>
  )
}
