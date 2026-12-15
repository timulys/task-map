import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, lstatSync, unlinkSync, rmdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { root, home, read, save } from './service.mjs'

const clients = ['claude', 'codex']
const skillNames = ['task-map', 'task-map-dev']
const registry = join(home, 'connections.json')
const digest = (buffer) => createHash('sha256').update(buffer).digest('hex')
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })
const userRoot = (client) =>
  client === 'claude'
    ? resolve(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'skills')
    : join(homedir(), '.agents', 'skills')
function run(client, args) {
  return spawnSync(client, args, {
    cwd: home,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 18000,
    env: {
      ...process.env,
      NO_COLOR: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1',
    },
  })
}
function config(client) {
  const c = run(client, ['mcp', 'get', 'task-map', ...(client === 'codex' ? ['--json'] : [])])
  if (!c.error && c.status === 1 && /No MCP server named ['"]task-map['"]/.test(c.stderr + c.stdout))
    return null
  if (c.status !== 0)
    throw Error(client + ' MCP 설정을 확인하지 못했습니다. ' + client + ' mcp get task-map 으로 확인하세요.')
  if (client === 'claude') {
    const url = c.stdout.match(/^\s*URL:\s*(\S+)\s*$/m)?.[1]
    if (url && /^\s*Scope:\s*User config/m.test(c.stdout)) return url
  } else {
    const result = JSON.parse(c.stdout)
    if (result.enabled && result.transport?.type === 'streamable_http') return result.transport.url
  }
  throw Error(client + '에 사용자가 관리하는 task-map 설정이 있습니다. 변경하지 않았습니다.')
}
function apply(client, args) {
  const proc = run(client, ['mcp', ...args])
  if (proc.status !== 0)
    throw Error(client + ' mcp ' + args[0] + ' 실패. ' + client + ' mcp get task-map 으로 확인하세요.')
}
function skills(client, receipt) {
  const base = userRoot(client)
  const changes = []
  for (const name of skillNames) {
    const dir = join(base, name)
    if (client === 'codex') {
      const other = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'), 'skills', name)
      if (other !== dir && stat(other)) throw Error('기존 Codex 스킬을 유지했습니다. ' + other)
    }
    const files = client === 'codex' ? ['SKILL.md', 'agents/openai.yaml'] : ['SKILL.md']
    for (const file of files) {
      const path = join(dir, file)
      const previous = receipt?.files?.[path]
      const source = readFileSync(join(root, 'skills', name, file))
      if (
        stat(dir)?.isSymbolicLink() ||
        stat(dirname(path))?.isSymbolicLink() ||
        stat(path)?.isSymbolicLink()
      )
        throw Error('기존 스킬 연결을 유지했습니다. ' + dir)
      if (stat(path)) {
        const hash = digest(readFileSync(path))
        if (hash === digest(source)) continue
        if (!previous || hash !== previous) throw Error('기존 스킬을 유지했습니다. ' + path)
      }
      changes.push({ path, source, replace: !!stat(path) })
    }
  }
  return changes
}

function connect(client, url, records) {
  const previous = records[client]
  const current = config(client)
  if (current && current !== url)
    throw Error(client + '에 다른 task-map MCP 연결이 있습니다. 덮어쓰지 않았습니다.')
  const changes = skills(client, previous)
  const receipt = {
    url,
    owned: !current || (previous?.url === url && previous.owned),
    files: previous?.files || {},
  }
  if (!current) {
    const args =
      client === 'claude'
        ? ['add', '--scope', 'user', '--transport', 'http', 'task-map', url]
        : ['add', 'task-map', '--url', url]
    apply(client, args)
  }
  records[client] = receipt
  save(registry, records)
  if (config(client) !== url) throw Error(client + '의 연결 정보를 다시 확인해 주세요.')
  for (const { path, source, replace } of changes) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, source, { flag: replace ? 'w' : 'wx', mode: 0o600 })
    receipt.files[path] = digest(source)
    save(registry, records)
  }
  console.log(client + ' 연결 완료 · ' + url + ' · task-map, task-map-dev')
}

function disconnect(client, records) {
  const receipt = records[client]
  if (!receipt) return
  if (receipt.owned) {
    const current = config(client)
    if (current === receipt.url) {
      apply(client, client === 'claude' ? ['remove', '--scope', 'user', 'task-map'] : ['remove', 'task-map'])
      if (config(client) !== null) throw Error('MCP 해제를 확인하지 못했습니다.')
    } else if (current) console.log(client + '의 변경된 MCP 설정을 유지했습니다.')
  }
  for (const skill of skillNames) {
    const dir = join(userRoot(client), skill)
    if (stat(dir)?.isSymbolicLink()) continue
    for (const name of ['agents/openai.yaml', 'SKILL.md']) {
      const path = join(dir, name)
      if (!receipt.files[path] || !stat(path)) continue
      if (
        stat(dirname(path))?.isSymbolicLink() ||
        !stat(path)?.isFile() ||
        digest(readFileSync(path)) !== receipt.files[path]
      ) {
        console.log('변경된 파일 유지 · ' + path)
        continue
      }
      unlinkSync(path)
      try {
        rmdirSync(dirname(path))
      } catch {}
    }
  }
  delete records[client]
  save(registry, records)
  console.log(client + ' 연결 해제 완료')
}

export function configure(selected, url) {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const records = read(registry, {})
  let failed = false
  let count = 0
  for (const client of clients) {
    if (selected.length && !selected.includes(client)) continue
    if (!url && !records[client]) continue
    try {
      if (run(client, ['--version']).status !== 0) {
        if (selected.length || !url) throw Error(client + ' CLI를 실행할 수 없습니다.')
        console.log(client + ' CLI를 찾을 수 없어 건너뛰었습니다.')
        continue
      }
      if (url) connect(client, url + '/mcp/' + client, records)
      else disconnect(client, records)
      count++
    } catch (e) {
      failed = true
      console.error(client + ' · ' + e.message)
    }
  }
  if (failed) throw Error('일부 연결을 완료하지 못했습니다. 위 메시지를 확인하세요.')
  if (url && count) console.log('새 세션에서 Claude Code는 /task-map, Codex는 $task-map 으로 시작하세요.')
}
