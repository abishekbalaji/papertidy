/** An IPC rejection's own message, without Electron's "Error invoking remote method…" prefix. */
export function ipcMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
}
