import { mkdir, writeFile } from 'node:fs/promises'
import { build } from 'vite'

const result = await build({
  build: {
    write: false,
    target: 'es2022',
    lib: {
      entry: 'src/main.ts',
      name: 'Quill',
      formats: ['iife']
    },
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
})
const files = [result].flat().flatMap(x => x.output)
const script = files[0]
if (files.length !== 1 || script.type !== 'chunk') {
  throw Error('Expected a single inline bundle')
}
const js = script.code.replace(/<\/script/gi, '<\\/script')
const html = [
  '<!doctype html><html lang="en"><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width">',
  '<title>QuILL 2D Quantum Studio</title><body>',
  '<script>', js, '</script></body></html>'
].join('\n')
await mkdir('dist', { recursive: true })
await writeFile('dist/index.html', html)
