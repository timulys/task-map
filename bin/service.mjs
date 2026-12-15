import { spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:net'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const home = resolve(process.env.TASK_MAP_HOME || join(homedir(), '.task-map'))
export const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
export const address = (port) => 'http://127.0.0.1:' + port
const run = join(home, 'server.json')
const config = join(home, 'config.json')
export const read = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback)
export function save(file, data) {
  const temp = file + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(temp, file)
}
export function portNumber(value) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1024 || Number(value) > 65535)
    throw Error('포트 번호는 1024에서 65535 사이의 정수여야 합니다.')
  return Number(value)
}
export const defaultPort = () => portNumber(read(config, {}).port ?? 43127)
export async function running(state = read(run, null)) {
  if (!state || !Number.isSafeInteger(state.pid) || state.pid < 2 || !state.id) return null
  const url = address(portNumber(state.port))
  try {
    const response = await fetch(url + '/api/health', {
      signal: AbortSignal.timeout(1400),
      redirect: 'error',
    })
    if (!response.ok) return null
    const h = await response.json()
    if (h.service === 'task-map' && h.instance === state.id && h.pid === state.pid)
      return { ...state, version: h.version, url }
  } catch {}
  return null
}
async function checkPort(port) {
  await new Promise((ok, fail) => {
    const probe = createServer()
    probe.on('error', () =>
      fail(
        Error(
          port +
            ' 포트를 사용할 수 없습니다. 다른 서버에 연결하지 않았습니다. task-map setup --port 43227 처럼 빈 포트를 지정하세요.',
        ),
      ),
    )
    probe.listen(port, '127.0.0.1', () => probe.close(ok))
  })
}
export async function start(requested) {
  const port = requested ?? defaultPort()
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const live = await running()
  if (live) {
    if (live.port !== port)
      throw Error(
        '이 설치본은 ' + live.url + ' 에서 실행 중입니다. 포트를 바꾸기 전에 task-map stop 을 실행하세요.',
      )
    if (live.version !== version)
      throw Error('버전 변경을 적용하려면 task-map stop 후 task-map setup 을 실행하세요.')
    return live
  }
  const entry = join(root, 'lib/api/server.cjs')
  if (!existsSync(entry)) throw Error('빌드가 없습니다. 소스 폴더에서 npm run build 를 먼저 실행하세요.')
  await checkPort(port)
  const log = join(home, 'server.log')
  const out = openSync(log, 'a', 0o600)
  const id = randomUUID()
  let child
  try {
    child = spawn(process.execPath, [entry], {
      cwd: home,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', out, out],
      env: {
        // The local server needs no CLI credentials or npm configuration.
        TZ: process.env.TZ,
        LANG: process.env.LANG,
        SystemRoot: process.env.SystemRoot,
        PATH: process.env.PATH,
        TASK_MAP_PORT: String(port),
        TASK_MAP_DB: join(home, 'tasks.sqlite'),
        TASK_MAP_INSTANCE: id,
      },
    })
  } finally {
    closeSync(out)
  }
  let failed = false
  child.once('error', () => {
    failed = true
  })
  child.unref()
  const state = { port, pid: child.pid, id }
  for (let i = 0; i < 100 && !failed && child.exitCode === null; i++) {
    await wait(120)
    const healthy = await running(state)
    if (healthy) {
      try {
        save(run, state)
        save(config, { port })
      } catch (e) {
        child.kill('SIGTERM')
        throw e
      }
      return healthy
    }
  }
  if (!failed && child.exitCode === null) child.kill('SIGTERM')
  throw Error('서버를 시작하지 못했습니다. 로그를 확인하세요. ' + log)
}
export async function stop() {
  const live = await running()
  if (!live) {
    console.log('이 설치본에서 실행 중인 서버가 없습니다.')
    return
  }
  process.kill(live.pid, 'SIGTERM')
  for (let i = 0; i < 75; i++) {
    await wait(100)
    if (!(await running(live))) {
      if (read(run, null)?.id === live.id) rmSync(run, { force: true })
      console.log('Task Map을 종료했습니다. 데이터는 유지됩니다.')
      return
    }
  }
  throw Error('서버 종료를 확인하지 못했습니다.')
}
export function openBrowser(url) {
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open'
  const child = spawn(command, [url], { stdio: 'ignore', detached: true })
  child.once('error', () => console.log('브라우저에서 직접 열어 주세요. ' + url))
  child.unref()
}
