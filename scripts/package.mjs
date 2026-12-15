import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, lstatSync, renameSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

// Include exactly the reviewed source tree. A local database, .env or build log must never be packed.
const skills = ['task-map', 'task-map-dev'].flatMap((n) =>
  ['SKILL.md', 'agents/openai.yaml'].map((f) => 'skills/' + n + '/' + f),
)
const cli = ['bin/task-map.mjs', 'bin/agents.mjs', 'bin/service.mjs']
const sources = [
  'README.md',
  'AGENTS.md',
  'CLAUDE.md',
  '.gitignore',
  '.prettierrc',
  '.prettierignore',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'apps/api/index.ts',
  'apps/api/http.ts',
  'apps/api/store.ts',
  'apps/mcp/server.ts',
  'packages/shared/model.ts',
  ...[
    'Editor.tsx',
    'Notes.tsx',
    'TaskGraph.tsx',
    'index.html',
    'main.tsx',
    'noteSections.ts',
    'public/mark.svg',
    'style.css',
    'ui.tsx',
    'useBranchFolds.ts',
  ].map((n) => 'apps/web/' + n),
  ...[
    'browser.ts',
    'helpers.ts',
    'integration.test.ts',
    'noteSections.test.ts',
    'notes.browser.ts',
    'store.test.ts',
    'cli.test.mjs',
  ].map((n) => 'tests/' + n),
  'scripts/package.mjs',
  'scripts/bundle.mjs',
  ...cli,
  ...skills,
].sort()
const source = {}
for (const name of sources) {
  if (!lstatSync(name).isFile()) throw Error('Only ordinary source files can be packaged: ' + name)
  const content = readFileSync(name, 'utf8')
  if (
    /(?:\/Users\/[^/]+\/|\/home\/[^/]+\/|-----BEGIN [^-\n]*PRIVATE KEY-----|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})/.test(
      content,
    )
  )
    throw Error('Review sensitive data in ' + name)
  source[name] = content
}
const pkg = JSON.parse(source['package.json'])
const lock = JSON.parse(source['package-lock.json'])
assert.equal(pkg.private, true)
assert.equal(pkg.version, lock.packages[''].version)
assert.ok(!pkg.dependencies && !pkg.optionalDependencies && !pkg.peerDependencies)
assert.ok(!pkg.scripts?.postinstall && !pkg.scripts?.install && !pkg.scripts?.preinstall)
writeFileSync('lib/source.json.gz', gzipSync(JSON.stringify(source), { level: 9 }))
mkdirSync('release', { recursive: true })
const npm = process.env.npm_execpath
assert.ok(npm, 'Use npm run package:local')
const [pack] = JSON.parse(
  execFileSync(
    process.execPath,
    [npm, 'pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', 'release'],
    { encoding: 'utf8' },
  ),
)
const archive = join('release', pack.filename)
const assets = readdirSync('dist/assets').map((f) => 'dist/assets/' + f)
try {
  for (const a of assets)
    assert.match(a, /^dist\/assets\/(?:index-[\w-]+\.(?:js|css)|PretendardVariable-[\w-]+\.woff2)$/)
  const expected = [
    'package.json',
    'README.md',
    'lib/api/server.cjs',
    'lib/source.json.gz',
    'THIRD_PARTY_NOTICES.txt',
    'docs/preview.png',
    'dist/index.html',
    'dist/mark.svg',
    ...assets,
    ...skills,
    ...cli,
  ]
  assert.deepEqual(pack.files.map((f) => f.path).sort(), expected.sort())
  assert.equal(pack.bundled.length, 0)
} catch (e) {
  rmSync(archive, { force: true })
  throw e
}
const hash = createHash('sha256').update(readFileSync(archive)).digest('hex')
renameSync(archive, 'release/task-map.tgz')
writeFileSync('release/SHA256SUMS', hash + '  task-map.tgz\n')
console.log('release/task-map.tgz ·', pack.size, 'bytes ·', sources.length, 'source files · sha256', hash)
