import { useState } from 'react'
import { ChevronDown, Plus, Signature, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { SignatureEntry, SignatureKind } from '@shared/signing/signatures'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SignatureDialog } from './SignatureDialog'
import { signatureLibrary, useSignatureLibrary } from './signature-library'
import { SignaturePreview } from './SignaturePreview'

/**
 * Fill & Sign's "Sign" menu (M7): the saved signatures and initials, to
 * place one; add new ones; delete old ones.
 */
export function SignMenu({
  onPick,
  active
}: {
  onPick: (entry: SignatureEntry) => void
  /** The entry being placed, shown pressed. */
  active: string | null
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [making, setMaking] = useState<SignatureKind | null>(null)
  const library = useSignatureLibrary((s) => s.library)

  const remove = async (entry: SignatureEntry): Promise<void> => {
    const payload = await signatureLibrary.payload(entry.id).catch(() => null)
    await signatureLibrary.remove(entry.id)
    const what = entry.kind === 'initials' ? 'Initials' : 'Signature'
    toast(`${what} deleted`, {
      ...(payload
        ? {
            action: {
              label: 'Undo',
              onClick: () => void signatureLibrary.add(entry.kind, entry.source, payload)
            }
          }
        : {})
    })
  }

  const section = (kind: SignatureKind, title: string): React.JSX.Element => {
    const list = (library?.entries ?? []).filter((e) => e.kind === kind)
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">{title}</p>
        {list.map((e) => (
          <div key={e.id} className="group flex items-center gap-1">
            <button
              type="button"
              data-testid="sig-entry"
              data-kind={kind}
              aria-label={`Place this ${kind === 'initials' ? 'set of initials' : 'signature'}`}
              aria-pressed={active === e.id}
              className="h-14 flex-1 rounded-md border bg-white px-2 hover:border-primary aria-pressed:border-primary"
              onClick={() => {
                setOpen(false)
                onPick(e)
              }}
            >
              <SignaturePreview id={e.id} className="mx-auto h-12 w-full" />
            </button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Delete"
              title="Delete"
              data-testid="sig-entry-delete"
              onClick={() => void remove(e)}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          data-testid={`sig-add-${kind}`}
          onClick={() => {
            setOpen(false)
            setMaking(kind)
          }}
        >
          <Plus /> {kind === 'initials' ? 'Add initials…' : 'Add a signature…'}
        </Button>
      </div>
    )
  }

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o)
          if (o) void signatureLibrary.refresh()
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" data-testid="sign-menu" aria-pressed={active !== null}>
            <Signature /> Sign <ChevronDown />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="flex w-80 flex-col gap-3" data-testid="sign-menu-content">
          {library?.locked ? (
            <p className="text-sm text-muted-foreground">
              Your saved signatures can’t be opened on this system. See Edit &gt; Preferences.
            </p>
          ) : (
            <>
              {section('signature', 'Signatures')}
              {section('initials', 'Initials')}
            </>
          )}
        </PopoverContent>
      </Popover>
      {making && (
        <SignatureDialog
          kind={making}
          onClose={() => {
            setMaking(null)
          }}
          onCreated={onPick}
        />
      )}
    </>
  )
}
