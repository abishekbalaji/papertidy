import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { IpcChannel } from '@shared/ipc'
import { APP_ORIGIN } from '../security/security-policy'
import type { Handler, Ipc, IpcDeps } from './context'
import { registerFiles } from './files'
import { registerAutomation } from './automation'
import { registerExports } from './exports'
import { registerConvert } from './convert'
import { registerPrint } from './print'
import { registerSignatures } from './signatures'
import { registerIdentities } from './identities'
import { registerResources } from './resources'
import { registerRecovery } from './recovery'
import { registerRecent } from './recent'
import { registerWindow } from './window'

/** Everything the renderer may ask main for, by area. Arguments are checked in each handler: the renderer is untrusted. */
export function registerIpcHandlers(deps: IpcDeps): void {
  function handle<C extends IpcChannel>(channel: C, fn: Handler<C>): void {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event, deps.devOrigin)) throw new Error(`Untrusted IPC sender for ${channel}`)
      return fn(event, ...args)
    })
  }

  const ipc: Ipc = { deps, handle }
  registerFiles(ipc)
  registerAutomation(ipc)
  registerExports(ipc)
  registerConvert(ipc)
  registerPrint(ipc)
  registerSignatures(ipc)
  registerIdentities(ipc)
  registerResources(ipc)
  registerRecovery(ipc)
  registerRecent(ipc)
  registerWindow(ipc)
}

function isTrustedSender(event: IpcMainInvokeEvent, devOrigin: string | undefined): boolean {
  const url = event.senderFrame?.url ?? ''
  return url.startsWith(APP_ORIGIN + '/') || (devOrigin !== undefined && url.startsWith(devOrigin + '/'))
}
