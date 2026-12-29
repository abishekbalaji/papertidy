import { ShieldAlert, ShieldCheck, ShieldX, Signature } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  signatureVerdict,
  type CertificateSummary,
  type SignatureField,
  type SignedInfo,
  type VerdictLevel
} from '@shared/signing/digital-signatures'
import type { RenderService } from '../render-service'
import { useViews, views } from '../view-store'
import { useSignatureReport } from './signature-report'
import { certSign } from './cert-sign'

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export function VerdictIcon({
  level,
  className
}: {
  level: VerdictLevel
  className?: string
}): React.JSX.Element {
  const Icon = level === 'valid' ? ShieldCheck : level === 'caution' ? ShieldAlert : ShieldX
  return (
    <Icon
      aria-hidden
      className={cn(
        'size-4 shrink-0',
        level === 'valid' ? 'text-green-600' : level === 'caution' ? 'text-amber-600' : 'text-red-600',
        className
      )}
    />
  )
}

function Row({ label, value }: { label: string; value: string | null }): React.JSX.Element | null {
  if (!value) return null
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </>
  )
}

function Certificate({ c, title }: { c: CertificateSummary; title: string }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <div className="font-medium">{title}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
        <Row label="Name" value={c.commonName} />
        <Row label="Email" value={c.email} />
        <Row label="Organization" value={c.organization} />
        <Row label="Issued by" value={c.selfSigned ? `${c.issuer} (self-signed)` : c.issuer} />
        <Row
          label="Valid"
          value={`${day.format(new Date(c.notBefore))} to ${day.format(new Date(c.notAfter))}`}
        />
        <Row label="Serial" value={c.serial} />
        <Row label="SHA-256" value={c.fingerprint.replace(/(..)(?!$)/g, '$1:').toUpperCase()} />
      </dl>
    </div>
  )
}

function SignedCard({
  field,
  info,
  docId
}: {
  field: SignatureField
  info: SignedInfo
  docId: string
}): React.JSX.Element {
  const v = signatureVerdict(info)
  return (
    <li
      className="flex flex-col gap-1.5 rounded-md border bg-background p-2 text-xs"
      data-testid="signature-card"
      data-level={v.level}
      data-signer={info.signerName}
    >
      <div className="flex items-start gap-1.5">
        <VerdictIcon level={v.level} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium" data-testid="signature-headline">
            {v.headline}
          </div>
          <div>
            Signed by <span className="font-medium">{info.signerName}</span>
            {info.signingTime && <> on {when.format(new Date(info.signingTime))}</>}
          </div>
          <div className="text-muted-foreground">
            Revision {info.revision}
            {info.coversWholeFile ? ' (the latest)' : ''} · {field.name}
          </div>
        </div>
      </div>
      {(info.reason || info.location) && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2">
          <Row label="Reason" value={info.reason} />
          <Row label="Location" value={info.location} />
          <Row label="Contact" value={info.contactInfo} />
        </dl>
      )}
      <ul className="flex list-disc flex-col gap-0.5 pl-4" data-testid="signature-lines">
        {v.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      {info.certificate && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">Certificate details</summary>
          <div className="mt-1 flex flex-col gap-2">
            <Certificate c={info.certificate} title="Signer" />
            {info.chain.map((c) => (
              <Certificate key={c.fingerprint} c={c} title="Also in the signature" />
            ))}
          </div>
        </details>
      )}
      {field.page !== null && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => {
            views.jumpTo(docId, field.page ?? 0, field.rect?.[0] ?? null, field.rect?.[1] ?? null)
          }}
        >
          Show on page {field.page + 1}
        </Button>
      )}
    </li>
  )
}

/** The sidebar's Signatures tab (M9): each signature's verification, and the empty fields. */
export function SignaturesPanel({
  docId,
  render
}: {
  docId: string
  render: RenderService
}): React.JSX.Element {
  const version = useViews((s) => s.views[docId]?.version ?? 0)
  const fields = useSignatureReport(render.host, docId, version)
  if (!fields) return <p className="p-3 text-xs text-muted-foreground">Checking signatures…</p>
  const signed = fields.filter((f) => f.signed !== null)
  const empty = fields.filter((f) => f.signed === null)
  return (
    <div className="flex h-full flex-col gap-2 overflow-y-auto p-2" data-testid="signatures-panel">
      <Button
        variant="outline"
        size="sm"
        data-testid="signatures-sign"
        onClick={() => {
          certSign.draw(docId)
        }}
      >
        Sign with Certificate…
      </Button>
      {fields.length === 0 && (
        <p className="p-1 text-xs text-muted-foreground" data-testid="signatures-none">
          This document has no signature fields.
        </p>
      )}
      {signed.length > 0 && (
        <ul className="flex flex-col gap-2">
          {signed.map((f) =>
            f.signed ? <SignedCard key={f.name} field={f} info={f.signed} docId={docId} /> : null
          )}
        </ul>
      )}
      {empty.length > 0 && (
        <ul className="flex flex-col gap-1">
          {empty.map((f) => (
            <li
              key={f.name}
              className="flex items-center gap-1.5 rounded-md border border-dashed bg-background p-2 text-xs"
              data-testid="signature-empty"
            >
              <Signature aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                Empty signature field <span className="font-medium">{f.name}</span>
              </span>
              {f.page !== null && f.widget !== null && (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="signature-empty-sign"
                  onClick={() => {
                    views.jumpTo(docId, f.page ?? 0, f.rect?.[0] ?? null, f.rect?.[1] ?? null)
                    certSign.open(docId, { kind: 'field', page: f.page ?? 0, widget: f.widget ?? 0 })
                  }}
                >
                  Sign…
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {signed.length > 0 && (
        <p className="px-1 text-[11px] text-muted-foreground">
          Checked on this computer for the file as it was opened. Trust uses the certificate authorities built
          into PaperTidy (Mozilla’s list); PaperTidy doesn’t go online, so revoked certificates aren’t
          detected.
        </p>
      )}
    </div>
  )
}
