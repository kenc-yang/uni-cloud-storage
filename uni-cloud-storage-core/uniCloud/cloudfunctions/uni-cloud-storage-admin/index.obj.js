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

const PERMISSIONS = Object.freeze({
  getDashboard: 'uni-cloud-storage.dashboard.read',
  listProviderInstances: 'uni-cloud-storage.provider.read',
  saveProviderDraft: 'uni-cloud-storage.provider.write',
  testProviderConfiguration: 'uni-cloud-storage.provider.write',
  publishProvider: 'uni-cloud-storage.provider.write',
  setProviderEnabled: 'uni-cloud-storage.provider.write',
  forceDisableProvider: 'uni-cloud-storage.provider.force-disable',
  listSceneCatalog: 'uni-cloud-storage.route.read',
  listRoutes: 'uni-cloud-storage.route.read',
  saveRoute: 'uni-cloud-storage.route.write',
  publishRoute: 'uni-cloud-storage.route.write',
  listFiles: 'uni-cloud-storage.file.read',
  deleteFileAsAdmin: 'uni-cloud-storage.file.delete',
  listTasks: 'uni-cloud-storage.task.read',
  cancelTaskAsAdmin: 'uni-cloud-storage.task.cancel',
  listCleanupLogs: 'uni-cloud-storage.cleanup.read',
  listAuditLogs: 'uni-cloud-storage.audit.read'
})

const ADMIN_FIELDS = [
  'providerId', 'providerInstanceId', 'routeId', 'fileId', 'taskId', 'name', 'provider',
  'bucket', 'region', 'endpoint', 'publicDomain', 'allowHttpTestDomain', 'bucketAccessMode',
  'refererWhitelist', 'allowEmptyReferer', 'credentials', 'enabled',
  'routeType', 'matchValue', 'priority', 'fallbackProviderInstanceIds', 'visibility',
  'allowedMimeTypes', 'allowedExtensions',
  'maxFileSize', 'simpleUploadThreshold', 'partSize', 'maxConcurrency', 'pathTemplate',
  'privateUrlTTL', 'dailyFileLimit', 'dailyByteLimit', 'maxActiveTasks', 'page', 'pageSize',
  'cursor', 'status', 'configStatus', 'healthStatus', 'scene', 'userId', 'from', 'to',
  'cleanupType', 'targetType', 'targetId', 'result', 'actorId', 'permission', 'action',
  'includePhysicalLocation', 'reason', 'confirmRevision', 'confirmRevisions'
]

function pick(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  return Object.fromEntries(ADMIN_FIELDS.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]))
}

function dependencies() {
  return globalThis.__uniCloudStorageDependencies && typeof globalThis.__uniCloudStorageDependencies === 'object'
    ? globalThis.__uniCloudStorageDependencies
    : {}
}

function parseKeyring() {
  const serialized = process.env.UCSP_STORAGE_KEYRING || process.env.UNI_CLOUD_STORAGE_KEYRING
  if (serialized) {
    // 畸形 JSON 不能在 _before 抛 SyntaxError(运行时会吃成 SYS_ERR):交给
    // createStorageServices 的惰性密钥环,在实际用密钥时报 CONFIG_INVALID。
    try {
      return JSON.parse(serialized)
    } catch {
      return undefined
    }
  }
  const key = process.env.UCSP_STORAGE_MASTER_KEY || process.env.UNI_CLOUD_STORAGE_MASTER_KEY
  return key ? { currentVersion: 'v1', keys: { v1: key } } : undefined
}

function loadSceneCatalogConfig(injected) {
  if (Object.prototype.hasOwnProperty.call(injected, 'sceneCatalogConfig')) {
    return injected.sceneCatalogConfig
  }
  try {
    const createConfig = require('uni-config-center')
    return createConfig({ pluginId: 'uni-cloud-storage', cache: false }).config()
  } catch (error) {
    if (isDirectModuleMissing(error, 'uni-config-center')) return undefined
    return { __loadError: true }
  }
}

async function invoke(receiver, method, input) {
  const facade = receiver.services && receiver.services.admin
  if (!facade || typeof facade[method] !== 'function') {
    const { StorageError } = loadStorageCommon()
    throw new StorageError('CONFIG_INVALID', `Admin facade method is unavailable: ${method}`)
  }
  return facade[method](receiver.requestContext, pick(input))
}

module.exports = {
  async _before() {
    const common = loadStorageCommon()
    const uniIdCommon = require('uni-id-common')
    const injected = dependencies()
    const clientInfo = typeof this.getClientInfo === 'function' ? this.getClientInfo() : {}
    const token = typeof this.getUniIdToken === 'function' ? await this.getUniIdToken() : null
    this.services = common.createStorageServices({
      ...injected,
      db: injected.db || (globalThis.uniCloud && globalThis.uniCloud.database()),
      keyring: injected.keyring || parseKeyring(),
      sceneCatalogConfig: loadSceneCatalogConfig(injected),
      uniIdFactory: injected.uniIdFactory || ((info) => uniIdCommon.createInstance({ clientInfo: info }))
    })
    const method = typeof this.getMethodName === 'function' ? this.getMethodName() : ''
    const permission = PERMISSIONS[method]
    if (!permission) {
      const { StorageError } = common
      throw new StorageError('PERMISSION_DENIED', 'Admin method is not allowed')
    }
    const baseContext = { clientInfo, token: typeof token === 'string' ? token : '' }
    const user = await this.services.auth.requirePermission(baseContext, permission)
    this.requestContext = { ...baseContext, user, permission }
  },

  async _after(error, result) {
    const { cloudObjectAfter } = loadStorageCommon()
    return cloudObjectAfter(error, result)
  },

  async getDashboard(input) { return invoke(this, 'getDashboard', input) },
  async listProviderInstances(input) { return invoke(this, 'listProviderInstances', input) },
  async saveProviderDraft(input) { return invoke(this, 'saveProviderDraft', input) },
  async testProviderConfiguration(input) { return invoke(this, 'testProviderConfiguration', input) },
  async publishProvider(input) { return invoke(this, 'publishProvider', input) },
  async setProviderEnabled(input) { return invoke(this, 'setProviderEnabled', input) },
  async forceDisableProvider(input) { return invoke(this, 'forceDisableProvider', input) },
  async listSceneCatalog(input) { return invoke(this, 'listSceneCatalog', input) },
  async listRoutes(input) { return invoke(this, 'listRoutes', input) },
  async saveRoute(input) { return invoke(this, 'saveRoute', input) },
  async publishRoute(input) { return invoke(this, 'publishRoute', input) },
  async listFiles(input) { return invoke(this, 'listFiles', input) },
  async deleteFileAsAdmin(input) { return invoke(this, 'deleteFileAsAdmin', input) },
  async listTasks(input) { return invoke(this, 'listTasks', input) },
  async cancelTaskAsAdmin(input) { return invoke(this, 'cancelTaskAsAdmin', input) },
  async listCleanupLogs(input) { return invoke(this, 'listCleanupLogs', input) },
  async listAuditLogs(input) { return invoke(this, 'listAuditLogs', input) }
}
