import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import {
  isSignatureKind,
  isSignatureSource,
  MAX_SIGNATURES,
  validatePayload,
  type SignatureEntry,
  type SignatureKind,
  type SignatureLibrary,
  type SignaturePayload,
  type SignatureSource
} from '@shared/signing/signatures'
import { writeFileAtomic } from '../files/atomic-write'

/**
 * Seals text with the OS keychain (Electron's safeStorage: DPAPI on
 * Windows, Keychain on macOS, libsecret/kwallet on Linux). Injected, so the
 * store can be tested without Electron.
 */
export interface Sealer {
  available(): boolean | Promise<boolean>
  seal(text: string): Buffer | Promise<Buffer>
  open(sealed: Buffer): string | Promise<string>
}

const HEADER_PLAIN = 'FOLIOSIG1 plain\n'
const HEADER_SEALED = 'FOLIOSIG1 sealed\n'
const ID = /^[0-9a-f-]{36}$/

interface Index {
  readonly entries: readonly SignatureEntry[]
}

/** An index entry from disk, checked. */
function isEntry(e: unknown): e is SignatureEntry {
  if (e === null || typeof e !== 'object') return false
  const r = e as Record<string, unknown>
  return (
    typeof r['id'] === 'string' &&
    ID.test(r['id']) &&
    isSignatureKind(r['kind']) &&
    isSignatureSource(r['source']) &&
    typeof r['created'] === 'number' &&
    typeof r['aspect'] === 'number' &&
    Number.isFinite(r['aspect']) &&
    r['aspect'] > 0
  )
}

/** On disk, the PNG of an image payload is base64. */
type StoredPayload = Omit<SignaturePayload, 'png'> & { png?: string }

/**
 * The signature library (M7) in `userData/signatures`: `index.sig` lists
 * the entries, `<id>.sig` holds each one. Every file is either plain JSON
 * or JSON sealed by the OS keychain, as the "Encrypt signatures" setting
 * says (when the OS can seal at all). Changing the setting rewrites every
 * file. Calls run one at a time.
 */
export class SignatureStore {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly dir: string,
    private readonly sealer: Sealer,
    private wantEncrypted: boolean
  ) {}

  private async encrypting(): Promise<boolean> {
    return this.wantEncrypted && (await this.sealer.available())
  }

  /** Runs `fn` after every earlier call has finished. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async write(file: string, value: unknown): Promise<void> {
    const json = JSON.stringify(value)
    const text = (await this.encrypting())
      ? HEADER_SEALED + (await this.sealer.seal(json)).toString('base64')
      : HEADER_PLAIN + json
    await fsp.mkdir(this.dir, { recursive: true })
    await writeFileAtomic(join(this.dir, file), Buffer.from(text, 'utf8'), { keepBackup: false })
  }

  /** The file's JSON; null when it is missing; throws 'locked' when it is sealed and can't be opened here. */
  private async readFile(file: string): Promise<unknown> {
    let text: string
    try {
      text = await fsp.readFile(join(this.dir, file), 'utf8')
    } catch {
      return null
    }
    let json: string
    if (text.startsWith(HEADER_PLAIN)) json = text.slice(HEADER_PLAIN.length)
    else if (text.startsWith(HEADER_SEALED)) {
      if (!(await this.sealer.available())) throw new Error('locked')
      try {
        json = await this.sealer.open(Buffer.from(text.slice(HEADER_SEALED.length), 'base64'))
      } catch {
        throw new Error('locked')
      }
    } else return null
    try {
      return JSON.parse(json) as unknown
    } catch {
      return null
    }
  }

  private async index(): Promise<Index> {
    const raw = await this.readFile('index.sig')
    const list = raw !== null && typeof raw === 'object' ? (raw as { entries?: unknown }).entries : null
    if (!Array.isArray(list)) return { entries: [] }
    const entries = list.filter(isEntry)
    return { entries }
  }

  list(): Promise<SignatureLibrary> {
    return this.serial(async () => {
      const status = {
        encrypted: await this.encrypting(),
        encryptionAvailable: await this.sealer.available()
      }
      try {
        return { ...status, entries: (await this.index()).entries, locked: false }
      } catch {
        return { ...status, entries: [], locked: true }
      }
    })
  }

  add(kind: SignatureKind, source: SignatureSource, raw: unknown): Promise<SignatureEntry> {
    return this.serial(async () => {
      const payload = validatePayload(raw)
      if (!payload) throw new Error('That signature can’t be stored (damaged or too large).')
      const { entries } = await this.index()
      if (entries.length >= MAX_SIGNATURES)
        throw new Error('The signature library is full. Delete one first.')
      const entry: SignatureEntry = {
        id: randomUUID(),
        kind,
        source,
        created: Date.now(),
        aspect: payload.width / payload.height
      }
      const stored: StoredPayload =
        payload.type === 'image' ? { ...payload, png: Buffer.from(payload.png).toString('base64') } : payload
      await this.write(`${entry.id}.sig`, stored)
      await this.write('index.sig', { entries: [...entries, entry] })
      return entry
    })
  }

  read(id: string): Promise<SignaturePayload> {
    return this.serial(async () => {
      if (!ID.test(id)) throw new Error('Unknown signature')
      const raw = await this.readFile(`${id}.sig`)
      const stored = raw as StoredPayload | null
      const payload = validatePayload(
        stored?.type === 'image' && typeof stored.png === 'string'
          ? { ...stored, png: new Uint8Array(Buffer.from(stored.png, 'base64')) }
          : stored
      )
      if (!payload) throw new Error('That signature is missing or damaged.')
      return payload
    })
  }

  remove(id: string): Promise<void> {
    return this.serial(async () => {
      if (!ID.test(id)) return
      const { entries } = await this.index()
      await this.write('index.sig', { entries: entries.filter((e) => e.id !== id) })
      await fsp.rm(join(this.dir, `${id}.sig`), { force: true })
    })
  }

  /** Deletes everything (offered when the library is locked and can't be opened). */
  clear(): Promise<void> {
    return this.serial(async () => {
      await fsp.rm(this.dir, { recursive: true, force: true })
    })
  }

  /**
   * The "Encrypt signatures" setting changed: rewrite every file the new way.
   * A locked library is left as it is.
   */
  setEncrypted(on: boolean): Promise<void> {
    return this.serial(async () => {
      if (on === this.wantEncrypted) return
      let index: Index
      const payloads: [string, unknown][] = []
      try {
        index = await this.index()
        for (const e of index.entries) payloads.push([`${e.id}.sig`, await this.readFile(`${e.id}.sig`)])
      } catch {
        this.wantEncrypted = on
        return
      }
      this.wantEncrypted = on
      for (const [file, value] of payloads) if (value !== null) await this.write(file, value)
      if (index.entries.length > 0 || payloads.length > 0) await this.write('index.sig', index)
    })
  }
}
