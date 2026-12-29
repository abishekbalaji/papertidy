import { create } from 'zustand'
import type {
  SignatureEntry,
  SignatureKind,
  SignatureLibrary,
  SignaturePayload,
  SignatureSource
} from '@shared/signing/signatures'

/** The signature library as the renderer knows it (M7); main holds the files. */
export const useSignatureLibrary = create<{ readonly library: SignatureLibrary | null }>(() => ({
  library: null
}))

/** Payloads by id: they never change once made. */
const payloads = new Map<string, Promise<SignaturePayload>>()

export const signatureLibrary = {
  async refresh(): Promise<SignatureLibrary> {
    const library = await window.papertidy.signatures.list()
    useSignatureLibrary.setState({ library })
    return library
  },
  async add(
    kind: SignatureKind,
    source: SignatureSource,
    payload: SignaturePayload
  ): Promise<SignatureEntry> {
    const entry = await window.papertidy.signatures.add(kind, source, payload)
    payloads.set(entry.id, Promise.resolve(payload))
    await signatureLibrary.refresh()
    return entry
  },
  async remove(id: string): Promise<void> {
    await window.papertidy.signatures.remove(id)
    payloads.delete(id)
    await signatureLibrary.refresh()
  },
  payload(id: string): Promise<SignaturePayload> {
    let p = payloads.get(id)
    if (!p) {
      p = window.papertidy.signatures.read(id)
      // A failed read is tried again next time.
      p.catch(() => payloads.delete(id))
      payloads.set(id, p)
    }
    return p
  }
}
