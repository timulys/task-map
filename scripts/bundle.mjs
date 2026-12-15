import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

mkdirSync('lib', { recursive: true })
const result = await build({
  entryPoints: ['apps/api/index.ts'],
  platform: 'node',
  target: 'node22.13',
  outfile: 'lib/api/server.cjs',
  bundle: true,
  format: 'cjs',
  metafile: true,
  define: { 'import.meta.url': 'entryUrl' },
  banner: { js: 'var entryUrl = require("node:url").pathToFileURL(__filename).href;' },
  legalComments: 'inline',
})
const browser = JSON.parse(readFileSync('lib/web-inputs.json', 'utf8'))
const rootDirs = new Set(['node_modules/pretendard'])
for (const name of [...Object.keys(result.metafile.inputs), ...browser]) {
  if (!name.includes('node_modules/')) continue
  for (let folder = dirname(name); folder !== dirname(folder); folder = dirname(folder)) {
    const manifest = join(folder, 'package.json')
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name) {
      rootDirs.add(folder)
      break
    }
  }
}
const notices = new Map()
for (const folder of rootDirs) {
  const pkg = JSON.parse(readFileSync(join(folder, 'package.json')))
  if (!pkg.name || pkg.name === 'task-map-local') continue
  const files = readdirSync(folder).filter((s) => /^(licen[sc]e|copyright|notice)(\..*)?$/i.test(s))
  if (pkg.name === 'pretendard') files.push('dist/LICENSE.txt')
  if (!files.length) throw Error('Missing third party license for ' + pkg.name + ' at ' + folder)
  const heading = pkg.name + '@' + pkg.version
  notices.set(
    heading,
    heading +
      ' (' +
      pkg.license +
      ')\n\n' +
      files.map((f) => readFileSync(join(folder, f), 'utf8').trim()).join('\n\n'),
  )
}
if (
  !['react', 'express', '@modelcontextprotocol/sdk', 'pretendard', '@xyflow/react'].every((name) =>
    [...notices.keys()].some((k) => k.startsWith(name + '@')),
  )
)
  throw Error('Incomplete license information.')
writeFileSync(
  'THIRD_PARTY_NOTICES.txt',
  [...notices.values()].sort().join('\n\n-----------------------------------\n\n') + '\n',
)
console.log('Third-party notices:', notices.size)
