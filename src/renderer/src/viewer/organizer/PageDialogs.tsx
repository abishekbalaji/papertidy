import type { CommandBus } from '../../state/commands'
import { organizer, useOrganizer } from '../core/organizer-store'
import type { EngineHost } from '../../engine-host/engine-host'
import type { DocumentController } from '../../state/documents'
import { MoveDialog } from './page-dialogs/MoveDialog'
import { InsertBlankDialog } from './page-dialogs/InsertBlankDialog'
import { InsertFileDialog } from './page-dialogs/InsertFileDialog'
import { ExtractDialog } from './page-dialogs/ExtractDialog'
import { SplitDialog } from './page-dialogs/SplitDialog'
import { CropDialog } from './page-dialogs/CropDialog'
import { ResizeDialog } from './page-dialogs/ResizeDialog'
import { NUpDialog } from './page-dialogs/NUpDialog'
import { LabelsDialog } from './page-dialogs/LabelsDialog'

/** The open page dialog, if any (Document menu or organizer toolbar). */
export function PageDialogs({
  commands,
  host,
  docs
}: {
  commands: CommandBus
  host: EngineHost
  docs: DocumentController
}): React.JSX.Element | null {
  const dialog = useOrganizer((s) => s.dialog)
  if (!dialog) return null
  const close = (): void => {
    organizer.closeDialog()
  }
  if (dialog.kind === 'crop')
    return (
      <CropDialog
        docId={dialog.docId}
        drawn={dialog.drawn}
        commands={commands}
        host={host}
        docs={docs}
        onClose={close}
      />
    )
  if (dialog.kind === 'labels')
    return <LabelsDialog docId={dialog.docId} commands={commands} onClose={close} />
  if (dialog.kind === 'resize')
    return <ResizeDialog docId={dialog.docId} commands={commands} onClose={close} />
  if (dialog.kind === 'nup') return <NUpDialog docId={dialog.docId} host={host} docs={docs} onClose={close} />
  if (dialog.kind === 'extract')
    return <ExtractDialog docId={dialog.docId} host={host} docs={docs} onClose={close} />
  if (dialog.kind === 'split')
    return <SplitDialog docId={dialog.docId} host={host} docs={docs} onClose={close} />
  if (dialog.kind === 'insertFile')
    return (
      <InsertFileDialog
        key={dialog.source.name}
        docId={dialog.docId}
        source={dialog.source}
        commands={commands}
        host={host}
        onClose={close}
      />
    )
  return dialog.kind === 'move' ? (
    <MoveDialog docId={dialog.docId} commands={commands} onClose={close} />
  ) : (
    <InsertBlankDialog docId={dialog.docId} commands={commands} onClose={close} />
  )
}
