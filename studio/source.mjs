// The version and a digest of everything that shapes the build.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('.', import.meta.url))

function files(dir) {
  return readdirSync(ROOT + dir, { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? files(dir + '/' + e.name)
      : [dir + '/' + e.name])
}

export function identity() {
  const hash = createHash('sha256')
  const list = [...files('assembly'), ...files('src'),
    'asconfig.json', 'build.mjs', 'layout.mjs',
    'package-lock.json', 'source.mjs', 'tsconfig.json'].sort()
  for (const name of list) {
    const data = readFileSync(ROOT + name)
    hash.update(name + '\0' + data.length + '\0')
    hash.update(data)
  }
  const { version } = JSON.parse(
    readFileSync(ROOT + 'package.json', 'utf8'))
  return {
    __BUILD_ID__: JSON.stringify(version),
    __BUILD_DIGEST__: JSON.stringify(hash.digest('hex'))
  }
}
