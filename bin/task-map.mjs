#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs'
import { join, dirname, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import {
  start,
  stop,
  home,
  root,
  running,
  portNumber,
  openBrowser,
  version,
  defaultPort,
} from './service.mjs'
import { configure } from './agents.mjs'

process.umask(0o077)

function unpack(target) {
  const dest = resolve(target)
  if (existsSync(dest)) throw Error('이미 있는 폴더는 변경하지 않습니다. 새 폴더 이름을 지정하세요.')
  const source = join(root, 'lib', 'source.json.gz')
  if (!existsSync(source)) throw Error('소스가 들어 있는 설치 패키지에서 실행하세요.')
  const files = JSON.parse(gunzipSync(readFileSync(source)).toString('utf8'))
  mkdirSync(dest)
  for (const [file, text] of Object.entries(files)) {
    const path = resolve(dest, file)
    if (!path.startsWith(dest + sep)) throw Error('소스 경로가 올바르지 않습니다.')
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text, { flag: 'wx' })
    // Keep the parent private and restore source modes for reproducible npm packs.
    chmodSync(path, file === 'bin/task-map.mjs' ? 0o755 : 0o644)
  }
  const preview = join(dest, 'docs', 'preview.png')
  mkdirSync(dirname(preview), { recursive: true })
  writeFileSync(preview, readFileSync(join(root, 'docs', 'preview.png')), { flag: 'wx' })
  chmodSync(preview, 0o644)
  console.log('개발용 소스 준비 완료 · ' + dest + '\n이 폴더에서 npm ci 후 npm run verify 를 실행하세요.')
}
function usage() {
  console.log(
    'Task Map ' +
      version +
      '\n' +
      [
        '  task-map setup [--port 43127] [--web-only | --claude --codex] [--no-open]',
        '      웹을 시작하고 설치된 Claude Code와 Codex에 사용자 스킬과 MCP를 등록합니다.',
        '      --claude 또는 --codex 로 대상 선택, --web-only 로 웹만 시작합니다.',
        '  task-map start [--port 번호]    백그라운드 실행',
        '  task-map open                   실행 후 브라우저 열기',
        '  task-map status                 실행 상태와 데이터 위치',
        '  task-map stop                   이 설치본의 서버 종료',
        '  task-map disconnect [--claude --codex]   이 설치본이 추가한 연결과 스킬 해제',
        '  task-map init 새폴더             개발용 소스와 테스트 꺼내기',
        '  task-map --version              버전 확인',
      ].join('\n'),
  )
}
async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 13)) throw Error('Node.js 22.13 이상을 설치해 주세요.')
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      port: { type: 'string' },
      'web-only': { type: 'boolean' },
      'no-open': { type: 'boolean' },
      claude: { type: 'boolean' },
      codex: { type: 'boolean' },
    },
  })
  const [cmd, dir] = positionals
  if (values.version) return console.log(version)
  if (!cmd || cmd === 'help' || values.help) return usage()
  if (positionals.length !== (cmd === 'init' ? 2 : 1)) throw Error('인자를 확인하세요. task-map --help')
  const flags = {
    setup: ['port', 'web-only', 'no-open', 'claude', 'codex'],
    start: ['port'],
    disconnect: ['claude', 'codex'],
  }
  for (const key of Object.keys(values)) {
    if (!Object.hasOwn(flags, cmd) || !flags[cmd].includes(key))
      throw Error(cmd + '에서 지원하지 않는 옵션입니다. --' + key)
  }
  const selected = ['claude', 'codex'].filter((key) => values[key])
  if (selected.length && values['web-only']) throw Error('--web-only와 AI 선택 옵션은 함께 쓸 수 없습니다.')
  if (cmd === 'init') return unpack(dir)
  if (cmd === 'disconnect') return configure(selected)
  if (cmd === 'stop') return stop()
  if (cmd === 'status') {
    const live = await running()
    console.log(live ? '실행 중 · ' + live.url + ' · v' + live.version : '실행 안 됨 · 포트 ' + defaultPort())
    console.log('데이터 · ' + join(home, 'tasks.sqlite'))
    return
  }
  if (!['setup', 'start', 'open'].includes(cmd)) throw Error('알 수 없는 명령입니다. task-map --help')
  const live = await start(values.port === undefined ? undefined : portNumber(values.port))
  console.log('Task Map · ' + live.url)
  if (cmd === 'open' || (cmd === 'setup' && !values['no-open'])) openBrowser(live.url)
  if (cmd === 'setup' && !values['web-only']) configure(selected, live.url)
}
main().catch((e) => {
  console.error('Task Map · ' + e.message)
  process.exitCode = 1
})
