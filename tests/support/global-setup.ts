import { ensureFixtures } from './fixtures'

export default async function setup(): Promise<void> {
  await ensureFixtures()
}
