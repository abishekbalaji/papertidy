// A stand-in for LibreOffice's soffice (M14 tests; PAPERTIDY_SOFFICE points here).
// Takes soffice's arguments, and writes <outdir>/<input name>.pdf: one page
// saying "Converted <file name>". A file whose name contains "fail" exits
// with code 2; one containing "slow" waits a minute (to test Cancel).
'use strict'
const { writeFileSync } = require('node:fs')
const { basename, extname, join } = require('node:path')

const args = process.argv.slice(2)
const outdir = args[args.indexOf('--outdir') + 1]
const input = args[args.length - 1]
if (
  !outdir ||
  !input ||
  !args.includes('--headless') ||
  !args.some((a) => a.startsWith('-env:UserInstallation='))
)
  process.exit(3)
const name = basename(input)
if (name.includes('fail')) process.exit(2)
if (name.includes('slow')) {
  setTimeout(() => process.exit(0), 60_000)
  return
}

const text = `Converted ${name}`.replace(/[\\()]/g, (c) => `\\${c}`)
const content = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
]
let out = '%PDF-1.7\n'
const offsets = []
objects.forEach((o, i) => {
  offsets.push(out.length)
  out += `${i + 1} 0 obj\n${o}\nendobj\n`
})
const xref = out.length
out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
writeFileSync(join(outdir, `${basename(input, extname(input))}.pdf`), out, 'latin1')
