import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve, delimiter } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

async function freePort() {
  const s = createServer()
  await new Promise((ok, fail) => s.once('error', fail).listen(0, '127.0.0.1', ok))
  const port = s.address().port
  await new Promise((ok) => s.close(ok))
  return port
}
function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'task-map test-'))
  const home = join(dir, '데이터')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const env = {
    ...process.env,
    HOME: dir,
    USERPROFILE: dir,
    TASK_MAP_HOME: home,
    CLAUDE_CONFIG_DIR: join(dir, '.claude'),
    CODEX_HOME: join(dir, '.codex'),
    PATH: bin + delimiter + process.env.PATH,
  }
  const entry = process.env.TASK_MAP_TEST_CLI || resolve('bin/task-map.mjs')
  function invoke(...args) {
    const proc = spawnSync(process.execPath, [entry, ...args.map(String)], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 30000,
      env,
    })
    assert.ifError(proc.error)
    return proc
  }
  function cli(...args) {
    const proc = invoke(...args)
    assert.equal(proc.status, 0, proc.stderr + proc.stdout)
    return proc.stdout
  }
  t.after(() => {
    invoke('stop')
    rmSync(dir, { recursive: true, force: true })
  })
  return { cli, invoke, dir, home, bin }
}
async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args })
  const text = result.content[0].text
  assert.ok(!result.isError, text)
  return JSON.parse(text)
}

test('fresh CLI install, real Claude/Codex transports, web, restart and separate data', async (t) => {
  const { cli, home } = sandbox(t)
  const port = await freePort()
  const base = 'http://127.0.0.1:' + port
  assert.match(cli('setup', '--port', port, '--web-only', '--no-open'), /127\.0\.0\.1/)
  // spawnSync blocks pool cleanup when the daemon restarts at the same address.
  const state = async () => (await fetch(base + '/api/state', { headers: { connection: 'close' } })).json()
  assert.deepEqual((await state()).items, [])
  assert.match(await (await fetch(base)).text(), /<title>Task Map/)
  const running = JSON.parse(readFileSync(join(home, 'server.json')))
  cli('start')
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'server.json'))), running)
  const [claude, codex] = await Promise.all(
    ['claude', 'codex'].map(async (agent) => {
      const client = new Client({ name: agent, version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp/' + agent)))

      assert.equal((await client.listTools()).tools.length, 6)
      return client
    }),
  )
  const p = await call(claude, 'create_container', { kind: 'project', title: '샘플' })
  const work = await call(codex, 'create_container', { kind: 'work', parentId: p.id, title: '검색 개선' })
  const idea = await call(claude, 'capture_task', { parentId: work.id, title: '검증' })
  const updated = await call(codex, 'update_item', {
    id: idea.id,
    version: idea.version,
    status: 'todo',
    userConfirmed: true,
  })
  assert.equal(updated.updatedBy, 'Codex')
  assert.equal((await call(claude, 'get_item', { id: idea.id })).item.version, 2)
  const patch = await fetch(base + '/api/items/' + idea.id, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: 2, status: 'doing', assignee: '나' }),
  })
  assert.equal(patch.status, 200)
  const before = await state()
  assert.equal(before.items.at(-1).updatedBy, '나')
  await Promise.all([claude.close(), codex.close()])
  cli('stop')
  await new Promise((ok) => setTimeout(ok, 20))
  cli('start')
  assert.deepEqual((await state()).items, before.items)
  assert.deepEqual((await state()).changes, before.changes)
  cli('stop')
  assert.ok(existsSync(join(home, 'tasks.sqlite')))
  assert.match(cli('status'), /실행 안 됨/)
})
test('a second installation cannot attach to or stop a different server', async (t) => {
  const a = sandbox(t),
    b = sandbox(t)
  const port = await freePort()
  a.cli('start', '--port', port)
  const conflict = b.invoke('start', '--port', port)
  assert.equal(conflict.status, 1)
  assert.match(conflict.stderr, /포트/)
  assert.ok(!existsSync(join(b.home, 'tasks.sqlite')))
  b.cli('stop')
  assert.match(a.cli('status'), /실행 중/)
  assert.equal(a.invoke('start', '--port', '70000').status, 1)
  assert.equal(a.invoke('init', a.dir).status, 1)
})
test(
  'connection repeat and removal preserve user edits and other client settings',
  { skip: process.platform === 'win32' },
  async (t) => {
    const s = sandbox(t)
    // A hermetic fake CLI ensures this test cannot change any real MCP configuration.
    writeFileSync(
      join(s.bin, 'codex'),
      [
        '#!/usr/bin/env node',
        'const fs=require("node:fs"),file=process.env.HOME+"/codex.json"',
        'const [, , command,action,name,flag,url]=process.argv',
        'if(command==="--version")process.exit(0)',
        'if(name!=="task-map")process.exit(2)',
        'if(action==="add"){fs.writeFileSync(file,JSON.stringify({enabled:true,transport:{type:"streamable_http",url}}));process.exit(0)}',
        'if(action==="remove"){fs.unlinkSync(file);process.exit(0)}',
        `if(!fs.existsSync(file)){console.error("No MCP server named 'task-map' found.");process.exit(1)}`,
        'console.log(fs.readFileSync(file,"utf8"))',
      ].join('\n'),
      { mode: 0o755 },
    )
    writeFileSync(
      join(s.bin, 'claude'),
      [
        '#!/usr/bin/env node',
        'const fs=require("node:fs"),file=process.env.HOME+"/claude.txt"',
        'const [, , command,action]=process.argv',
        'if(command==="--version")process.exit(0)',
        'if(action==="add"){fs.writeFileSync(file,process.argv.at(-1));process.exit(0)}',
        'if(action==="remove"){fs.unlinkSync(file);process.exit(0)}',
        `if(!fs.existsSync(file)){console.error("No MCP server named 'task-map' found.");process.exit(1)}`,
        'console.log("Scope: User config");console.log("URL: "+fs.readFileSync(file,"utf8"))',
      ].join('\n'),
      { mode: 0o755 },
    )
    const port = await freePort()
    const run = () => s.invoke('setup', '--port', port, '--no-open')
    assert.equal(run().status, 0)
    assert.equal(run().status, 0)
    const skill = join(s.dir, '.agents/skills/task-map/SKILL.md')
    const dev = join(s.dir, '.agents/skills/task-map-dev/SKILL.md')
    const config = join(s.dir, 'codex.json')
    assert.ok(existsSync(skill) && existsSync(dev))
    for (const name of ['task-map', 'task-map-dev']) {
      const expected = readFileSync(join('skills', name, 'SKILL.md'), 'utf8')
      for (const base of ['.claude', '.agents'])
        assert.equal(readFileSync(join(s.dir, base, 'skills', name, 'SKILL.md'), 'utf8'), expected)
    }
    s.cli('disconnect', '--claude')
    assert.ok(!existsSync(join(s.dir, '.claude/skills/task-map/SKILL.md')))
    assert.ok(existsSync(skill))
    writeFileSync(skill, '사용자가 수정한 내용')
    assert.equal(run().status, 1)
    const other = JSON.stringify({
      enabled: true,
      transport: { type: 'streamable_http', url: 'http://127.0.0.1:5555/other' },
    })
    writeFileSync(config, other)
    assert.equal(run().status, 1)
    s.cli('disconnect', '--codex')
    assert.equal(readFileSync(skill, 'utf8'), '사용자가 수정한 내용')
    assert.equal(readFileSync(config, 'utf8'), other)
    assert.ok(!existsSync(dev))
  },
)
