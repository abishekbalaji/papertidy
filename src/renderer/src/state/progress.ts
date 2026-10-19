import { toast } from 'sonner'

/** Work that finishes sooner shows no progress at all (rule 5: over ~200 ms). */
export const PROGRESS_AFTER_MS = 200

/**
 * Runs long work with a "…" toast and a Cancel button once it takes longer
 * than PROGRESS_AFTER_MS. Cancel aborts the signal; `run` decides what that means.
 */
export async function withProgress<T>(label: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  let id: string | number | undefined
  const timer = window.setTimeout(() => {
    id = toast.loading(label, {
      duration: Infinity,
      action: {
        label: 'Cancel',
        onClick: () => {
          controller.abort()
        }
      }
    })
  }, PROGRESS_AFTER_MS)
  try {
    return await run(controller.signal)
  } finally {
    window.clearTimeout(timer)
    if (id !== undefined) toast.dismiss(id)
  }
}
