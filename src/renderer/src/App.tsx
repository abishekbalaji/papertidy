import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function App(): React.JSX.Element {
  return (
    <main className="flex h-screen flex-col items-center justify-center gap-4 bg-background text-foreground">
      <FileText className="size-12 text-muted-foreground" aria-hidden />
      <h1 className="text-2xl font-semibold" data-testid="app-title">
        Folio
      </h1>
      <Button disabled>Open PDF…</Button>
    </main>
  )
}
