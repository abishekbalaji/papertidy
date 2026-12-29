import type { SaveErrorCode } from '@shared/ipc'

/** Maps fs errors from a save to a code and a message the user can act on. */
export function describeSaveError(err: unknown): { code: SaveErrorCode; message: string } {
  const code = (err as NodeJS.ErrnoException | undefined)?.code
  switch (code) {
    case 'EPERM':
    case 'EBUSY':
      return {
        code: 'LOCKED',
        message: 'The file is in use by another program. Close it there and try again.'
      }
    case 'EACCES':
    case 'EROFS':
      return {
        code: 'NO_PERMISSION',
        message: "PaperTidy doesn't have permission to write to this location."
      }
    case 'ENOSPC':
      return { code: 'NO_SPACE', message: 'The disk is full.' }
    default:
      return {
        code: 'IO_ERROR',
        message: err instanceof Error ? err.message : 'The file could not be saved.'
      }
  }
}
