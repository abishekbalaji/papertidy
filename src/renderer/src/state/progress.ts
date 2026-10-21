import { toast } from 'sonner'

/** Work that finishes sooner shows no progress at all (rule 5: over ~200 ms). */
export const PROGRESS_AFTER_MS = 200

/**
 * Runs long work with a "…" toast and a Cancel button once it takes longer
 * than PROGRESS_AFTER_MS. Cancel aborts the signal; `run` decides what that
 * means. `report` changes the toast's text (e.g. a percentage).
 */
export async function withProgress<T>(
  label: string,
  run: (signal: AbortSignal, report: (text: string) => void) => Promise<T>
): Promise<T> {
  const controller = new AbortController()
  let id: string | number | undefined
  let text = label
  const show = (): void => {
    id = toast.loading(text, {
      ...(id === undefined ? {} : { id }),
      duration: Infinity,
      action: {
        label: 'Cancel',
        onClick: () => {
          controller.abort()
        }
      }
    })
  }
  const timer = window.setTimeout(show, PROGRESS_AFTER_MS)
  const report = (t: string): void => {
    text = t
    if (id !== undefined) show()
  }
  try {
    return await run(controller.signal, report)
  } finally {
    window.clearTimeout(timer)
    if (id !== undefined) toast.dismiss(id)
  }
}
