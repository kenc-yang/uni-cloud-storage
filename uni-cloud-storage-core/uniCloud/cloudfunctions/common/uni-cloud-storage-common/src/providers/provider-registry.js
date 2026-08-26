'use strict'

const { StorageError } = require('../contracts/errors')
const {
  SUPPORTED_PROVIDER_CODES,
  assertProviderAdapter,
  assertHealthResult
} = require('./provider-adapter')

function invalid(message) {
  return new StorageError('CONFIG_INVALID', message)
}

function createCompatibilityAdapter(adapter) {
  const proxyTarget = Object.create(
    Object.getPrototypeOf(adapter),
    Object.fromEntries(Reflect.ownKeys(adapter).map((property) => {
      const descriptor = Object.getOwnPropertyDescriptor(adapter, property)
      return [property, { ...descriptor, configurable: true }]
    }))
  )

  return new Proxy(proxyTarget, {
    get(target, property) {
      if (property === 'healthCheck' || property === 'testConnection') {
        const healthCheck = typeof adapter.healthCheck === 'function'
          ? adapter.healthCheck
          : adapter.testConnection
        return healthCheck.bind(adapter)
      }
      const value = Reflect.get(adapter, property, adapter)
      return typeof value === 'function' ? value.bind(adapter) : value
    }
  })
}

function createRegistry(codes, resolve) {
  const availableCodes = Object.freeze([...codes])
  function get(code) {
    if (!SUPPORTED_PROVIDER_CODES.includes(code)) {
      throw invalid(`Unsupported provider code: ${String(code || '')}`)
    }
    if (!availableCodes.includes(code)) {
      throw invalid(`Provider adapter is not registered: ${code}`)
    }
    const adapter = resolve(code)
    if (!adapter) throw invalid(`Provider adapter is not registered: ${code}`)
    return adapter
  }

  async function healthCheck(code, context) {
    return assertHealthResult(await get(code).healthCheck(context))
  }

  return Object.freeze({
    get,
    has(code) {
      return SUPPORTED_PROVIDER_CODES.includes(code) && availableCodes.includes(code)
    },
    codes() {
      return availableCodes
    },
    healthCheck,
    testConnection: healthCheck
  })
}

function createProviderRegistry(adapters = []) {
  if (!Array.isArray(adapters)) throw invalid('Provider adapters must be an array')
  const registered = new Map()

  for (const adapter of adapters) {
    assertProviderAdapter(adapter)
    if (registered.has(adapter.code)) {
      throw invalid(`Duplicate provider adapter: ${adapter.code}`)
    }
    registered.set(adapter.code, createCompatibilityAdapter(adapter))
  }

  return createRegistry(registered.keys(), (code) => registered.get(code))
}

function createDefaultRegistry({ clock = Date.now } = {}) {
  if (typeof clock !== 'function') {
    throw invalid('Provider registry clock must be a function')
  }
  const loaders = new Map([
    ['aliyun-oss', () => require('./aliyun-oss-adapter').createAliyunOssAdapter({ clock })],
    ['qiniu-kodo', () => require('./qiniu-kodo-adapter').createQiniuKodoAdapter({ clock })],
    ['tencent-cos', () => require('./tencent-cos-adapter').createTencentCosAdapter({ clock })]
  ])
  const registered = new Map()

  return createRegistry(loaders.keys(), (code) => {
    if (registered.has(code)) return registered.get(code)
    const adapter = loaders.get(code)()
    assertProviderAdapter(adapter)
    if (adapter.code !== code) {
      throw invalid(`Provider adapter code mismatch: ${code}`)
    }
    const compatible = createCompatibilityAdapter(adapter)
    registered.set(code, compatible)
    return compatible
  })
}

module.exports = {
  createProviderRegistry,
  createDefaultRegistry
}
