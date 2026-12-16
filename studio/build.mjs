// Bundle everything into one HTML file.  The worker is built first
// and injected as a string, the kernel as base64.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { identity } from './source.mjs'

const ROOT = fileURLToPath(new URL('.', import.meta.url))

async function iife(entry, name, define) {
  const result = await build({
    root: ROOT,
    configFile: false,
    logLevel: 'warn',
    define,
    build: {
      write: false,
      target: 'es2022',
      lib: { entry, name, formats: ['iife'] },
      rollupOptions: { output: { inlineDynamicImports: true } }
    }
  })
  const files = [result].flat().flatMap(x => x.output)
  const script = files[0]
  if (files.length !== 1 || script.type !== 'chunk') {
    throw Error('Expected a single inline bundle for ' + entry)
  }
  if (script.imports.length || script.dynamicImports.length) {
    throw Error('Unexpected runtime imports in ' + entry)
  }
  return script.code
}

export async function bundle() {
  const wasm = await readFile(ROOT + 'kernel.wasm')
  const worker = await iife(
    ROOT + 'src/kernel/worker.ts', 'QuillWorker', {}
  )
  const main = await iife(ROOT + 'src/main.ts', 'Quill', {
    __WASM_B64__: JSON.stringify(wasm.toString('base64')),
    __WORKER_JS__: JSON.stringify(worker),
    ...identity()
  })
  const js = main.replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\!--')
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width">',
    '<title>QuILL 2D Quantum Studio</title></head><body>',
    '<script>', js, '</script></body></html>'
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = await bundle()
  await mkdir(ROOT + 'dist', { recursive: true })
  await writeFile(ROOT + 'dist/index.html', html)
  const hash = createHash('sha256').update(html).digest('hex')
  console.log('dist/index.html', Buffer.byteLength(html), 'bytes')
  console.log('sha256', hash)
}
