import { defineConfig } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
export default defineConfig({
  root: 'apps/web',
  build: { outDir: '../../dist', emptyOutDir: true },
  plugins: [
    {
      name: 'record-bundled-modules',
      generateBundle(_, output) {
        const inputs = new Set<string>()
        for (const chunk of Object.values(output)) {
          if (chunk.type !== 'chunk') continue
          for (const id of Object.keys(chunk.modules))
            if (!id.startsWith('\0')) inputs.add(relative(process.cwd(), id).replaceAll('\\', '/'))
        }
        mkdirSync('lib', { recursive: true })
        writeFileSync('lib/web-inputs.json', JSON.stringify([...inputs]))
      },
    },
  ],
})
