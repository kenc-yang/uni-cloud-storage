'use strict'

function isDirectModuleMissing(error, moduleId) {
  return Boolean(
    error
    && error.code === 'MODULE_NOT_FOUND'
    && typeof error.message === 'string'
    && error.message.includes(`Cannot find module '${moduleId}'`)
  )
}

function loadStorageCommon() {
  try {
    return require('uni-cloud-storage-common')
  } catch (error) {
    if (!isDirectModuleMissing(error, 'uni-cloud-storage-common')) throw error
    return require('../common/uni-cloud-storage-common')
  }
}

const { createStorageServices, createDefaultRegistry } = loadStorageCommon()

function configError() {
  const error = new Error('Storage maintenance runtime is not configured')
  error.code = 'CONFIG_INVALID'
  return error
}

function parseKeyring(value) {
  if (typeof value !== 'string' || value.length === 0) throw configError()
  try {
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') throw configError()
    return parsed
  } catch (_) {
    throw configError()
  }
}

function createHandler({
  db,
  providerRegistry,
  credentialCrypto,
  keyring,
  createServices = createStorageServices,
  clock = Date.now
} = {}) {
  return async function maintenanceHandler() {
    const registry = providerRegistry || createDefaultRegistry({ clock })
    if (!db || !registry || typeof registry.get !== 'function') throw configError()
    const services = createServices({
      db,
      providerRegistry: registry,
      credentialCrypto,
      keyring: credentialCrypto ? keyring : (keyring || parseKeyring(
        process.env.UCSP_STORAGE_KEYRING || process.env.UNI_CLOUD_STORAGE_KEYRING
      )),
      clock
    })
    if (!services.maintenance) throw configError()
    return services.maintenance.runMaintenance({ batchSize: 50, now: clock() })
  }
}

// uniCloud 通过 require(fn).main 调用普通云函数,main 必须是模块属性而非模块本身。
exports.main = async function main() {
  const runtime = global.__UNI_CLOUD_STORAGE_MAINTENANCE__
  const database = runtime && runtime.db
    ? runtime.db
    : (typeof uniCloud !== 'undefined' && uniCloud && typeof uniCloud.database === 'function'
        ? uniCloud.database()
        : null)
  return createHandler({
    ...(runtime || {}),
    db: database,
    keyring: runtime && runtime.keyring
  })()
}

exports.createHandler = createHandler
