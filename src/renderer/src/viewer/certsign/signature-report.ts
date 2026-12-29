import { useEffect, useState } from 'react'
import type { SignatureField } from '@shared/signing/digital-signatures'
import type { EngineHost } from '../../engine-host/engine-host'

/**
 * Signature reports for the bar and the Signatures panel (M9). The engine
 * verifies a document's signatures once per opening; asking again (after
 * an edit) only re-reads where the fields are.
 */

let roots: Promise<Uint8Array[]> | null = null

/** The trusted roots from main, fetched once per run. */
export function trustRoots(): Promise<Uint8Array[]> {
  roots ??= window.papertidy.signing.trustRoots().then((list) => list.map((b) => new Uint8Array(b)))
  return roots
}

/** The document's signature fields, refreshed when `version` changes; null until known. */
export function useSignatureReport(
  host: EngineHost,
  docId: string,
  version: number
): SignatureField[] | null {
  const [fields, setFields] = useState<{ docId: string; list: SignatureField[] } | null>(null)
  useEffect(() => {
    let live = true
    void trustRoots()
      .then((r) => host.signatures(docId, r))
      .then((res) => {
        if (live) setFields({ docId, list: res.ok ? res.value : [] })
      })
    return () => {
      live = false
    }
  }, [host, docId, version])
  return fields?.docId === docId ? fields.list : null
}
