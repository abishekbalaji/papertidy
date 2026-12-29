import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import {
  certificateCurrent,
  checkNewId,
  type CertificateSummary,
  type DigitalId,
  type DigitalIdList,
  type IdentityResult,
  type NewDigitalId
} from '../../shared/signing/digital-signatures'
import { writeFileAtomic } from '../files/atomic-write'
import type { Sealer } from './signature-store'
import { createSelfSignedIdentity, readIdentity, signPrepared } from '../services/signing'

/**
 * Digital IDs (M9) in `userData/identities`: `<id>.p12` holds each one,
 * encrypted with its own passphrase as PKCS#12 files are; `index.json`
 * lists them with their certificates. A passphrase is held in memory for
 * the session once typed; with "Remember" (when the OS keychain can seal)
 * it is stored sealed in the index. Private keys and passphrases never
 * leave the main process. Calls run one at a time.
 */

const ID = /^[0-9a-f-]{36}$/
const MAX_P12_BYTES = 1024 * 1024

interface Entry {
  readonly id: string
  readonly certificate: CertificateSummary
  readonly chain: readonly CertificateSummary[]
  readonly source: 'created' | 'imported'
  readonly added: number
  /** The certificate, DER in base64 (public: it goes into every signature). */
  readonly der: string
  /** Base64 of the passphrase sealed by the OS keychain. */
  readonly sealed?: string
}

function isSummary(c: unknown): c is CertificateSummary {
  if (c === null || typeof c !== 'object') return false
  const r = c as Record<string, unknown>
  return (
    typeof r['commonName'] === 'string' &&
    typeof r['issuer'] === 'string' &&
    typeof r['serial'] === 'string' &&
    typeof r['notBefore'] === 'string' &&
    typeof r['notAfter'] === 'string' &&
    typeof r['fingerprint'] === 'string' &&
    typeof r['selfSigned'] === 'boolean'
  )
}

function isEntry(e: unknown): e is Entry {
  if (e === null || typeof e !== 'object') return false
  const r = e as Record<string, unknown>
  return (
    typeof r['id'] === 'string' &&
    ID.test(r['id']) &&
    isSummary(r['certificate']) &&
    Array.isArray(r['chain']) &&
    r['chain'].every(isSummary) &&
    (r['source'] === 'created' || r['source'] === 'imported') &&
    typeof r['added'] === 'number' &&
    typeof r['der'] === 'string' &&
    (r['sealed'] === undefined || typeof r['sealed'] === 'string')
  )
}

export class IdentityStore {
  private queue: Promise<unknown> = Promise.resolve()
  /** Passphrases typed this session, by ID. */
  private readonly session = new Map<string, string>()

  constructor(
    private readonly dir: string,
    private readonly sealer: Sealer
  ) {}

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async entries(): Promise<Entry[]> {
    try {
      const raw = JSON.parse(await fsp.readFile(join(this.dir, 'index.json'), 'utf8')) as unknown
      const list = raw !== null && typeof raw === 'object' ? (raw as { entries?: unknown }).entries : null
      return Array.isArray(list) ? list.filter(isEntry) : []
    } catch {
      return []
    }
  }

  private async writeIndex(entries: readonly Entry[]): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true })
    await writeFileAtomic(join(this.dir, 'index.json'), Buffer.from(JSON.stringify({ entries }), 'utf8'), {
      keepBackup: false
    })
  }

  private p12Path(id: string): string {
    return join(this.dir, `${id}.p12`)
  }

  /** The stored passphrase, unsealed; null if there is none or the keychain can't open it here. */
  private async remembered(e: Entry): Promise<string | null> {
    if (e.sealed === undefined || !(await this.sealer.available())) return null
    try {
      return await this.sealer.open(Buffer.from(e.sealed, 'base64'))
    } catch {
      return null
    }
  }

  private async view(e: Entry): Promise<DigitalId> {
    return {
      id: e.id,
      certificate: e.certificate,
      chain: e.chain,
      source: e.source,
      added: e.added,
      remembered: e.sealed !== undefined,
      unlocked: this.session.has(e.id) || (await this.remembered(e)) !== null
    }
  }

  private async seal(passphrase: string, remember: boolean): Promise<string | undefined> {
    if (!remember || !(await this.sealer.available())) return undefined
    return (await this.sealer.seal(passphrase)).toString('base64')
  }

  list(): Promise<DigitalIdList> {
    return this.serial(async () => ({
      ids: await Promise.all((await this.entries()).map((e) => this.view(e))),
      canRemember: await this.sealer.available()
    }))
  }

  /** A new self-signed ID. Throws with a readable message if the details are wrong. */
  create(n: NewDigitalId, now = new Date()): Promise<DigitalId> {
    return this.serial(async () => {
      const problem = checkNewId(n)
      if (problem) throw new Error(problem)
      const made = await createSelfSignedIdentity(
        {
          name: n.name.trim(),
          ...(n.email.trim() ? { email: n.email.trim() } : {}),
          ...(n.organization.trim() ? { organization: n.organization.trim() } : {}),
          years: n.years,
          passphrase: n.passphrase
        },
        now
      )
      return this.add(
        made.p12,
        made.certificate,
        made.certificateDer,
        [],
        'created',
        n.passphrase,
        n.remember,
        now
      )
    })
  }

  /** Adds a .p12/.pfx file's ID after checking it opens with `passphrase` and can sign. */
  import(p12: Uint8Array, passphrase: string, remember: boolean, now = new Date()): Promise<IdentityResult> {
    return this.serial(async () => {
      if (p12.length > MAX_P12_BYTES) return { ok: false, problem: 'NOT_PKCS12' }
      const read = readIdentity(p12, passphrase)
      if (!read.ok) return read
      if (!certificateCurrent(read.certificate, now.getTime())) return { ok: false, problem: 'EXPIRED' }
      const existing = (await this.entries()).find(
        (e) => e.certificate.fingerprint === read.certificate.fingerprint
      )
      if (existing) {
        this.session.set(existing.id, passphrase)
        return { ok: true, id: await this.view(existing) }
      }
      const id = await this.add(
        p12,
        read.certificate,
        read.certificateDer,
        read.chain,
        'imported',
        passphrase,
        remember,
        now
      )
      return { ok: true, id }
    })
  }

  private async add(
    p12: Uint8Array,
    certificate: CertificateSummary,
    der: Uint8Array,
    chain: readonly CertificateSummary[],
    source: Entry['source'],
    passphrase: string,
    remember: boolean,
    now: Date
  ): Promise<DigitalId> {
    const id = randomUUID()
    const sealed = await this.seal(passphrase, remember)
    const entry: Entry = {
      id,
      certificate,
      chain,
      source,
      added: now.getTime(),
      der: Buffer.from(der).toString('base64'),
      ...(sealed ? { sealed } : {})
    }
    await fsp.mkdir(this.dir, { recursive: true })
    await writeFileAtomic(this.p12Path(id), Buffer.from(p12), { keepBackup: false })
    await this.writeIndex([...(await this.entries()), entry])
    this.session.set(id, passphrase)
    return this.view(entry)
  }

  /** Checks a typed passphrase and keeps it for the session (and sealed, with `remember`). */
  unlock(id: string, passphrase: string, remember: boolean): Promise<IdentityResult> {
    return this.serial(async () => {
      const entries = await this.entries()
      const e = entries.find((x) => x.id === id)
      if (!e) throw new Error('That Digital ID is gone.')
      const read = readIdentity(await this.readP12(id), passphrase)
      if (!read.ok) return read
      this.session.set(id, passphrase)
      const sealed = await this.seal(passphrase, remember)
      const next: Entry = sealed ? { ...e, sealed } : e
      if (sealed) await this.writeIndex(entries.map((x) => (x.id === id ? next : x)))
      return { ok: true, id: await this.view(next) }
    })
  }

  /** Forgets the passphrase: the stored one and this session's. */
  forget(id: string): Promise<void> {
    return this.serial(async () => {
      this.session.delete(id)
      const entries = await this.entries()
      await this.writeIndex(
        entries.map((e) => {
          if (e.id !== id) return e
          const kept: Entry = {
            id: e.id,
            certificate: e.certificate,
            chain: e.chain,
            source: e.source,
            added: e.added,
            der: e.der
          }
          return kept
        })
      )
    })
  }

  remove(id: string): Promise<void> {
    return this.serial(async () => {
      if (!ID.test(id)) return
      this.session.delete(id)
      await this.writeIndex((await this.entries()).filter((e) => e.id !== id))
      await fsp.rm(this.p12Path(id), { force: true })
    })
  }

  private async readP12(id: string): Promise<Uint8Array> {
    if (!ID.test(id)) throw new Error('That Digital ID is gone.')
    try {
      return new Uint8Array(await fsp.readFile(this.p12Path(id)))
    } catch {
      throw new Error('That Digital ID’s file is missing.')
    }
  }

  /** The certificate (DER) to give to people who check your signatures; null if the ID is gone. */
  certificate(id: string): Promise<{ der: Uint8Array; name: string } | null> {
    return this.serial(async () => {
      const e = (await this.entries()).find((x) => x.id === id)
      return e ? { der: new Uint8Array(Buffer.from(e.der, 'base64')), name: e.certificate.commonName } : null
    })
  }

  private async passphraseOf(id: string): Promise<string | null> {
    const typed = this.session.get(id)
    if (typed !== undefined) return typed
    const e = (await this.entries()).find((x) => x.id === id)
    return e ? this.remembered(e) : null
  }

  /**
   * Signs bytes the engine prepared. Null when the passphrase isn't known
   * (the renderer asks for it and calls unlock first).
   */
  sign(id: string, prepared: Uint8Array, signingTime: Date): Promise<Uint8Array | null> {
    return this.serial(async () => {
      const passphrase = await this.passphraseOf(id)
      if (passphrase === null) return null
      const e = (await this.entries()).find((x) => x.id === id)
      if (!e) throw new Error('That Digital ID is gone.')
      if (!certificateCurrent(e.certificate, signingTime.getTime()))
        throw new Error('This Digital ID has expired (or is not valid yet), so it can’t sign.')
      return signPrepared(prepared, await this.readP12(id), passphrase, signingTime)
    })
  }
}
