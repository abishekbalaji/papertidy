import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { sanitizeAction, type Action } from '@shared/automation/actions'
import { writeFileAtomic } from '../files/atomic-write'

/**
 * Saved Actions (M18, D-041) as JSON in `userData/actions.json`:
 * `{ "version": 1, "actions": [...] }`, the file the CLI reads for
 * `papertidy run-action <name>`. Every Action is checked on the way in and out.
 * Passwords are never part of an Action.
 */
export class ActionStore {
  private list: Action[] = []
  readonly file: string

  constructor(userDataDir: string) {
    this.file = join(userDataDir, 'actions.json')
  }

  async load(): Promise<Action[]> {
    try {
      const parsed = JSON.parse(await fsp.readFile(this.file, 'utf8')) as unknown
      const raw = Array.isArray(parsed) ? parsed : ((parsed as { actions?: unknown } | null)?.actions ?? [])
      this.list = (Array.isArray(raw) ? raw : []).map(sanitizeAction).filter((a): a is Action => a !== null)
    } catch {
      this.list = []
    }
    return this.list
  }

  get(): Action[] {
    return this.list
  }

  /** Adds or replaces (by id). Names stay unique: a taken name gets " (2)". */
  async save(raw: unknown): Promise<Action> {
    const a = sanitizeAction(raw)
    if (!a) throw new Error('That Action can’t be saved: a step’s settings are out of range.')
    const others = this.list.filter((x) => x.id !== a.id)
    let name = a.name
    for (let k = 2; others.some((x) => x.name.toLowerCase() === name.toLowerCase()); k++)
      name = `${a.name} (${k})`
    const saved: Action = { ...a, name }
    const at = this.list.findIndex((x) => x.id === a.id)
    this.list = at >= 0 ? this.list.map((x, i) => (i === at ? saved : x)) : [...this.list, saved]
    await this.persist()
    return saved
  }

  async remove(id: string): Promise<void> {
    this.list = this.list.filter((a) => a.id !== id)
    await this.persist()
  }

  private async persist(): Promise<void> {
    const text = `${JSON.stringify({ version: 1, actions: this.list }, null, 2)}\n`
    await writeFileAtomic(this.file, new TextEncoder().encode(text), { keepBackup: false })
  }
}
