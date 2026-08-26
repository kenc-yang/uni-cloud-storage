import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const KEY_VERSION = 'v1'
const KEY_BYTES = 32

export function generateStorageKeyring(randomSource = randomBytes) {
  if (typeof randomSource !== 'function') {
    throw new TypeError('randomSource must be a function')
  }

  const bytes = Buffer.from(randomSource(KEY_BYTES))
  if (bytes.length !== KEY_BYTES) {
    throw new Error(`randomSource must return exactly ${KEY_BYTES} bytes`)
  }

  return Object.freeze({
    currentVersion: KEY_VERSION,
    keys: Object.freeze({
      [KEY_VERSION]: bytes.toString('base64url')
    })
  })
}

export function serializeStorageKeyring(keyring = generateStorageKeyring()) {
  return JSON.stringify(keyring)
}

function isMainModule() {
  if (!process.argv[1]) return false
  return pathToFileURL(process.argv[1]).href === import.meta.url
}

if (isMainModule()) {
  process.stdout.write(`${serializeStorageKeyring()}\n`)
}
