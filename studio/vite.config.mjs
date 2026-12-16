import { readFileSync } from 'node:fs'
import { identity } from './source.mjs'

export default {
  define: {
    __WASM_B64__: JSON.stringify(
      readFileSync('kernel.wasm').toString('base64')
    ),
    // Tests and the dev server use the main-thread executor.
    __WORKER_JS__: JSON.stringify(''),
    ...identity()
  },
  test: { environment: 'node', testTimeout: 60000 },
  server: { host: '127.0.0.1' }
}
