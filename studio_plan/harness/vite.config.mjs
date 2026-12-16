import { readFileSync } from 'node:fs'

export default {
  define: {
    __WASM_B64__: JSON.stringify(
      readFileSync('kernel.wasm').toString('base64')
    )
  },
  test: { environment: 'node' },
  server: { host: '127.0.0.1' }
}
