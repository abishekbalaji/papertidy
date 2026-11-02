/** Describes every generated fixture so tests can assert against known facts. */

export const FIXTURE_VERSION = 23

export type Rect = [number, number, number, number]

export interface SecretSpec {
  readonly text: string
  /** Where it lives, for redaction tests (M10). */
  readonly kind:
    | 'text'
    | 'image-pixels'
    | 'vector'
    | 'metadata'
    | 'annotation'
    | 'hidden-text'
    | 'invisible-text'
    | 'off-page'
    | 'covered-text'
    | 'layer'
    | 'javascript'
    | 'attachment'
    | 'field'
  readonly page: number | null
  /** Area to redact, in MuPDF page space (top-left origin, y down, points). */
  readonly rect: Rect | null
}

export interface FixtureEntry {
  readonly file: string
  readonly description: string
  readonly pageCount: number
  readonly userPassword?: string
  readonly ownerPassword?: string
  /** Expected extracted text fragments, by page index. */
  readonly textByPage?: Readonly<Record<number, readonly string[]>>
  readonly secrets?: readonly SecretSpec[]
  /** Free-form expectations specific to the fixture. */
  readonly expect?: Readonly<Record<string, unknown>>
}

export interface FixtureManifest {
  readonly version: number
  readonly generatedAt: string
  readonly fixtures: Readonly<Record<string, FixtureEntry>>
}
