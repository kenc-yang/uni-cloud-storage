'use strict'

const SCENE_ID_PATTERN = /^[a-z][a-z0-9._-]{1,63}$/

export function defineStorageScenes(definitions) {
  if (!definitions || typeof definitions !== 'object' || Array.isArray(definitions)) {
    throw new TypeError('Storage scene definitions must be an object')
  }
  const entries = Object.entries(definitions)
  if (entries.length === 0) throw new TypeError('At least one storage scene is required')
  const ids = new Set()
  const output = {}
  for (const [name, value] of entries) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name) || typeof value !== 'string' || !SCENE_ID_PATTERN.test(value)) {
      throw new TypeError(`Invalid storage scene definition: ${String(name)}`)
    }
    if (ids.has(value)) throw new TypeError(`Duplicate storage scene id: ${value}`)
    ids.add(value)
    output[name] = value
  }
  return Object.freeze(output)
}
