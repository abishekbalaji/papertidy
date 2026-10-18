import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Props {
  readonly fileName: string
  readonly error: string | null
  readonly submitting: boolean
  readonly onSubmit: (password: string) => void
  readonly onCancel: () => void
}

export function PasswordDialog({
  fileName,
  error,
  submitting,
  onSubmit,
  onCancel
}: Props): React.JSX.Element {
  const [password, setPassword] = useState('')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (password) onSubmit(password)
          }}
        >
          <DialogHeader>
            <DialogTitle>Password required</DialogTitle>
            <DialogDescription>“{fileName}” is protected. Enter its password to open it.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="pdf-password">Password</Label>
            <Input
              id="pdf-password"
              data-testid="password-input"
              type="password"
              autoFocus
              autoComplete="off"
              value={password}
              aria-invalid={error !== null}
              onChange={(e) => {
                setPassword(e.target.value)
              }}
            />
            {error && (
              <p data-testid="password-error" className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" data-testid="password-submit" disabled={!password || submitting}>
              Open
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
