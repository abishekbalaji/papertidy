import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { PaperTidyApi } from '@shared/api'
import { TEST_HOOKS_FLAG } from '@shared/constants'
import type { ExternalChange, FileHandle, IpcChannel, IpcContract, MenuCommand, Settings } from '@shared/ipc'
import type { KeyPress } from '@shared/shortcuts'

// The only bridge between renderer and main. Typed and minimal: the renderer
// can call the channels in IpcContract and nothing else.

function invoke<C extends IpcChannel>(
  channel: C,
  ...args: IpcContract[C]['args']
): Promise<IpcContract[C]['result']> {
  return ipcRenderer.invoke(channel, ...args) as Promise<IpcContract[C]['result']>
}

const api: PaperTidyApi = {
  platform: process.platform,
  testHooks: process.argv.includes(TEST_HOOKS_FLAG),
  files: {
    chooseMergeInputs: (title) => invoke('files:chooseMergeInputs', title),
    reveal: (fileId) => invoke('files:reveal', fileId),
    openDialog: () => invoke('files:openDialog'),
    takePending: () => invoke('files:takePending'),
    grantDropped: (file, asSource = false) => {
      // Empty for File objects that don't come from disk (e.g. created in JS).
      const path = webUtils.getPathForFile(file)
      return path ? invoke('files:grantDropped', path, asSource) : Promise.resolve(null)
    },
    choosePdfs: (title, multiple) => invoke('files:choosePdfs', title, multiple),
    chooseImages: (title) => invoke('files:chooseImages', title),
    chooseAttachments: (title) => invoke('files:chooseAttachments', title),
    chooseAttachmentPath: (name) => invoke('files:chooseAttachmentPath', name),
    grantDroppedAttachment: (file) => {
      const path = webUtils.getPathForFile(file)
      return path ? invoke('files:grantDroppedAttachment', path) : Promise.resolve(null)
    },
    openAttachment: (name, bytes) => invoke('files:openAttachment', name, bytes),
    chooseFolder: (title) => invoke('files:chooseFolder', title),
    writeParts: (folderId, files) => invoke('files:writeParts', folderId, files),
    openRecent: (path) => invoke('files:openRecent', path),
    read: (id) => invoke('files:read', id),
    save: (id, bytes, opts) => invoke('files:save', id, bytes, opts),
    chooseSavePath: (currentId, purpose, suggestedName) =>
      invoke('files:chooseSavePath', currentId, purpose, suggestedName),
    watch: (fileIds) => invoke('files:watch', fileIds),
    onChangedOnDisk: (listener) => {
      const wrapped = (_e: IpcRendererEvent, p: { fileId: string; change: ExternalChange }): void => {
        listener(p.fileId, p.change)
      }
      ipcRenderer.on('files:changedOnDisk', wrapped)
      return () => {
        ipcRenderer.removeListener('files:changedOnDisk', wrapped)
      }
    },
    chooseTextPath: (name, kind) => invoke('files:chooseTextPath', name, kind),
    writeTextTo: (id, text) => invoke('files:writeTextTo', id, text),
    writeBytesTo: (id, bytes) => invoke('files:writeBytesTo', id, bytes),
    openXfdf: () => invoke('files:openXfdf'),
    openFormData: () => invoke('files:openFormData'),
    onOpenRequested: (listener) => {
      const wrapped = (_e: IpcRendererEvent, files: FileHandle[]): void => {
        listener(files)
      }
      ipcRenderer.on('files:openRequested', wrapped)
      return () => {
        ipcRenderer.removeListener('files:openRequested', wrapped)
      }
    }
  },
  onMenuCommand: (listener) => {
    const wrapped = (_e: IpcRendererEvent, cmd: MenuCommand): void => {
      listener(cmd)
    }
    ipcRenderer.on('menu:command', wrapped)
    return () => {
      ipcRenderer.removeListener('menu:command', wrapped)
    }
  },
  clipboard: {
    writeText: (text) => invoke('clipboard:writeText', text),
    readImage: () => invoke('clipboard:readImage')
  },
  shell: {
    openExternal: (url) => invoke('shell:openExternal', url)
  },
  recent: {
    list: () => invoke('recent:list'),
    clear: () => invoke('recent:clear'),
    pin: (path, pinned) => invoke('recent:pin', path, pinned),
    remove: (path) => invoke('recent:remove', path),
    thumbnail: (path) => invoke('recent:thumbnail', path),
    setThumbnail: (fileId, png) => invoke('recent:setThumbnail', fileId, png),
    contextMenu: (path) => invoke('recent:contextMenu', path),
    onChanged: (listener) => {
      const wrapped = (): void => {
        listener()
      }
      ipcRenderer.on('recent:changed', wrapped)
      return () => {
        ipcRenderer.removeListener('recent:changed', wrapped)
      }
    }
  },
  app: {
    makeDefault: () => invoke('app:makeDefault')
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    onChanged: (listener) => {
      const wrapped = (_e: IpcRendererEvent, s: Settings): void => {
        listener(s)
      }
      ipcRenderer.on('settings:changed', wrapped)
      return () => {
        ipcRenderer.removeListener('settings:changed', wrapped)
      }
    }
  },
  window: {
    setFullScreen: (on) => invoke('window:setFullScreen', on),
    setDirty: (dirty) => invoke('window:setDirty', dirty),
    onCloseRequested: (listener) => {
      const wrapped = (): void => {
        listener()
      }
      ipcRenderer.on('window:closeRequested', wrapped)
      return () => {
        ipcRenderer.removeListener('window:closeRequested', wrapped)
      }
    },
    closeResponse: (proceed) => invoke('window:closeResponse', proceed)
  },
  stamps: {
    list: () => invoke('stamps:list'),
    add: () => invoke('stamps:add'),
    read: (id) => invoke('stamps:read', id),
    remove: (id) => invoke('stamps:remove', id)
  },
  content: {
    pickImage: () => invoke('content:pickImage')
  },
  fonts: {
    system: () => invoke('fonts:system'),
    read: (path) => invoke('fonts:read', path)
  },
  signatures: {
    list: () => invoke('signatures:list'),
    add: (kind, source, payload) => invoke('signatures:add', kind, source, payload),
    read: (id) => invoke('signatures:read', id),
    remove: (id) => invoke('signatures:remove', id),
    clear: () => invoke('signatures:clear'),
    pickImage: () => invoke('signatures:pickImage')
  },
  signing: {
    trustRoots: () => invoke('signing:trustRoots'),
    sign: (id, prepared, signingTime) => invoke('signing:sign', id, prepared, signingTime)
  },
  identities: {
    list: () => invoke('identities:list'),
    create: (spec) => invoke('identities:create', spec),
    pickFile: () => invoke('identities:pickFile'),
    import: (token, passphrase, remember) => invoke('identities:import', token, passphrase, remember),
    unlock: (id, passphrase, remember) => invoke('identities:unlock', id, passphrase, remember),
    forget: (id) => invoke('identities:forget', id),
    remove: (id) => invoke('identities:remove', id),
    exportCertificate: (id) => invoke('identities:exportCertificate', id)
  },
  convert: {
    officeFileToPdf: (jobId, fileId) => invoke('convert:officeFileToPdf', jobId, fileId),
    htmlToPdf: (jobId, source, options) => invoke('convert:htmlToPdf', jobId, source, options),
    officeAvailable: () => invoke('convert:officeAvailable'),
    officeToPdf: (jobId) => invoke('convert:officeToPdf', jobId),
    cancel: (jobId) => invoke('convert:cancel', jobId)
  },
  batch: {
    chooseInputs: (kind, recursive) => invoke('batch:chooseInputs', kind, recursive),
    existing: (folderId, names) => invoke('batch:existing', folderId, names),
    write: (folderId, name, bytes, replace) => invoke('batch:write', folderId, name, bytes, replace),
    writeLog: (folderId, text, which) => invoke('batch:writeLog', folderId, text, which),
    openFolder: (folderId) => invoke('batch:openFolder', folderId)
  },
  watch: {
    start: (folderId, outputFolderId, includeExisting) =>
      invoke('watch:start', folderId, outputFolderId, includeExisting),
    stop: () => invoke('watch:stop'),
    onFile: (listener) => {
      const wrapped = (_e: IpcRendererEvent, f: { handle: FileHandle; where: string }): void => {
        listener(f)
      }
      ipcRenderer.on('watch:file', wrapped)
      return () => {
        ipcRenderer.removeListener('watch:file', wrapped)
      }
    }
  },
  actions: {
    list: () => invoke('actions:list'),
    save: (action) => invoke('actions:save', action),
    remove: (id) => invoke('actions:remove', id),
    import: () => invoke('actions:import'),
    export: (id) => invoke('actions:export', id)
  },
  print: {
    printers: () => invoke('print:printers'),
    begin: () => invoke('print:begin'),
    page: (job, index, kind, data, width, height) =>
      invoke('print:page', job, index, kind, data, width, height),
    run: (job, options, system) => invoke('print:run', job, options, system),
    cancel: (job) => invoke('print:cancel', job)
  },
  ocr: {
    listModels: () => invoke('ocr:listModels'),
    importModel: () => invoke('ocr:importModel'),
    removeModel: (code) => invoke('ocr:removeModel', code)
  },
  recovery: {
    write: (fileId, bytes, name) => invoke('recovery:write', fileId, bytes, name),
    remove: (fileId) => invoke('recovery:remove', fileId),
    pending: () => invoke('recovery:pending'),
    restore: (id) => invoke('recovery:restore', id),
    discard: (id) => invoke('recovery:discard', id)
  },
  snapshots: {
    create: (bytes) => invoke('snapshot:create', bytes),
    read: (id) => invoke('snapshot:read', id),
    delete: (id) => invoke('snapshot:delete', id)
  },
  dialog: {
    confirmUnsaved: (names) => invoke('dialog:confirmUnsaved', names),
    confirmExternalChange: (name) => invoke('dialog:confirmExternalChange', name),
    confirmBreakSignatures: (name, action, count, rewrite) =>
      invoke('dialog:confirmBreakSignatures', name, action, count, rewrite)
  },
  menu: {
    setState: (state) => invoke('menu:setState', state),
    snapshot: () => invoke('menu:snapshot'),
    run: (key) => invoke('menu:run', key),
    record: (on) => invoke('shortcuts:record', on),
    onPressed: (listener) => {
      const wrapped = (_e: IpcRendererEvent, p: KeyPress): void => {
        listener(p)
      }
      ipcRenderer.on('shortcuts:pressed', wrapped)
      return () => {
        ipcRenderer.removeListener('shortcuts:pressed', wrapped)
      }
    }
  },
  viewState: {
    get: (id) => invoke('viewState:get', id),
    set: (id, view) => invoke('viewState:set', id, view)
  }
}

contextBridge.exposeInMainWorld('papertidy', api)
