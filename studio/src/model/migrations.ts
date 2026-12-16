// Bring an older saved project up to the present schema, then
// validate it as untrusted input.
import { STORIES } from './presets'
import { parseProject, SchemaError } from './schema'
import type { Project } from './schema'

type Raw = Record<string, unknown>

const isRaw = (x: unknown): x is Raw =>
  typeof x === 'object' && x !== null && !Array.isArray(x)

// Early builds of schema 1 had no choice of tuned resonance.
function addTuneTo(p: Raw): Raw {
  const i = p['intent']
  if (!isRaw(i) || 'tuneTo' in i) return p
  return { ...p, intent: { ...i, tuneTo: 'device' } }
}

export function openProject(x: unknown): Project {
  if (!isRaw(x)) throw new SchemaError('project must be an object')
  if (x['schema'] !== 1) {
    throw new SchemaError('This file uses schema ' +
      String(x['schema']) + '.  This build reads schema 1.')
  }
  const p = parseProject(addTuneTo(x))
  if (!STORIES.some(s => s.id === p.storyId)) {
    throw new SchemaError('This file belongs to an unknown story')
  }
  return p
}
