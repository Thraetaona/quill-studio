import { elliptic } from './probe'
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate'

async function run(): Promise<void> {
  const value = await elliptic(0.5)
  if (Math.abs(value - 1.685750354812596) > 1e-14) {
    throw Error('AGM result')
  }
  const msg = 'QuILL build probe passed.  K(0.5) = ' + value
  const zip = zipSync({ 'test.txt': strToU8(msg) })
  const bytes = unzipSync(zip)['test.txt']
  if (!bytes || strFromU8(bytes) !== msg) throw Error('zip')
  document.body.textContent = msg
}

run().catch((e: unknown) => {
  document.body.textContent = String(e)
})
