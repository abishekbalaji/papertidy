import { TriangleAlert } from 'lucide-react'

export function ErrorPanel({
  title,
  message,
  actions
}: {
  title: string
  message: string
  actions: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-testid="tab-error"
      className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      role="alert"
    >
      <TriangleAlert className="size-10 text-destructive" aria-hidden />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{message}</p>
      <div className="flex gap-2">{actions}</div>
    </div>
  )
}
