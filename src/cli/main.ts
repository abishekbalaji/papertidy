import { runCli } from './commands'

// `folio <command>` (M18, D-041): see commands.ts. Built to out/cli/folio.mjs
// (pnpm build:cli); from source with `pnpm folio`.
void runCli(process.argv.slice(2), {
  out: (t) => process.stdout.write(t),
  err: (t) => process.stderr.write(t)
}).then((code) => {
  process.exitCode = code
})
