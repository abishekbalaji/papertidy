import { printJobs } from '../services/print'
import { sanitizePrintOptions } from '@shared/pages/print'
import { type Ipc, IpcArgError, expectString } from './context'

/** Printing. */
export function registerPrint({ handle }: Ipc): void {
  handle('print:printers', (event) => printJobs.printers(event.sender))
  handle('print:begin', () => printJobs.begin())
  handle('print:page', async (_e, job, index, kind, data, width, height) => {
    if (kind !== 'svg' && kind !== 'png') throw new IpcArgError('Expected svg or png')
    if (typeof data !== 'string' && !(data instanceof ArrayBuffer))
      throw new IpcArgError('Expected page data')
    if (typeof index !== 'number' || typeof width !== 'number' || typeof height !== 'number')
      throw new IpcArgError('Expected numbers')
    await printJobs.page(expectString(job), index, kind, data, width, height)
    return undefined
  })
  handle('print:run', (_e, job, options, system) =>
    printJobs.run(expectString(job), sanitizePrintOptions(options), system === true)
  )
  handle('print:cancel', (_e, job) => {
    printJobs.cancel(expectString(job))
    return undefined
  })
}
