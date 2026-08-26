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

function pick(input, fields) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  return Object.fromEntries(fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]))
}

function requestDependencies() {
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
    // 配置文件解析错误不能在 _before 直接抛成 SYS_ERR；目录服务会在实际使用时返回 CONFIG_INVALID。
    return { __loadError: true }
  }
}

async function prepareRequest(receiver) {
  const common = loadStorageCommon()
  const uniIdCommon = require('uni-id-common')
  const injected = requestDependencies()
  const clientInfo = typeof receiver.getClientInfo === 'function' ? receiver.getClientInfo() : {}
  const token = typeof receiver.getUniIdToken === 'function' ? await receiver.getUniIdToken() : null
  const database = injected.db || (globalThis.uniCloud && globalThis.uniCloud.database())
  receiver.services = common.createStorageServices({
    ...injected,
    db: database,
    keyring: injected.keyring || parseKeyring(),
    sceneCatalogConfig: loadSceneCatalogConfig(injected),
    uniIdFactory: injected.uniIdFactory || ((info) => uniIdCommon.createInstance({ clientInfo: info }))
  })
  receiver.requestContext = {
    clientInfo,
    token: typeof token === 'string' ? token : '',
    clientIP: clientInfo && (clientInfo.clientIP || clientInfo.clientIp || clientInfo.ip),
    requestId: clientInfo && (clientInfo.requestId || clientInfo.request_id),
    deviceFingerprintHash: clientInfo && clientInfo.deviceFingerprintHash,
    riskLevel: clientInfo && clientInfo.riskLevel
  }
}

const FILE_INPUT = ['scene', 'filename', 'originalFilename', 'mimeType', 'extension', 'size', 'idempotencyKey']

function taskCall(receiver, input, fields) {
  const safe = pick(input, [...fields, 'grantToken'])
  const context = safe.grantToken
    ? { ...receiver.requestContext, token: safe.grantToken }
    : receiver.requestContext
  delete safe.grantToken
  return { context, input: safe }
}

module.exports = {
  async _before() {
    await prepareRequest(this)
  },

  async _after(error, result) {
    const { cloudObjectAfter } = loadStorageCommon()
    return cloudObjectAfter(error, result)
  },

  async createUploadTask(input) {
    return this.services.upload.createUploadTask(this.requestContext, pick(input, FILE_INPUT))
  },

  async createAdminUploadTask(input) {
    return this.services.upload.createAdminUploadTask(this.requestContext, pick(input, FILE_INPUT))
  },

  async createGrantUploadTask(input) {
    const safe = pick(input, [...FILE_INPUT, 'grantToken'])
    const token = safe.grantToken || this.requestContext.token
    delete safe.grantToken
    return this.services.grant.consumeAndCreateTask(token, safe, this.requestContext)
  },

  async getUploadPlan(input) {
    const call = taskCall(this, input, ['taskId', 'completedPartNumbers', 'providerFailureCode'])
    return this.services.upload.getUploadPlan(call.context, call.input)
  },

  async completeUpload(input) {
    const call = taskCall(this, input, ['taskId'])
    return this.services.upload.completeUpload(call.context, call.input)
  },

  async pauseTask(input) {
    const call = taskCall(this, input, ['taskId'])
    return this.services.upload.pauseTask(call.context, call.input)
  },

  async resumeTask(input) {
    const call = taskCall(this, input, ['taskId'])
    return this.services.upload.resumeTask(call.context, call.input)
  },

  async cancelTask(input) {
    const call = taskCall(this, input, ['taskId'])
    return this.services.upload.cancelTask(call.context, call.input)
  },

  async getTask(input) {
    const call = taskCall(this, input, ['taskId'])
    return this.services.upload.getTask(call.context, call.input)
  },

  async getFile(input) {
    return this.services.file.getFile(this.requestContext, pick(input, ['fileId']))
  },

  async getAccessUrl(input) {
    return this.services.file.getAccessUrl(this.requestContext, pick(input, ['fileId', 'expiresIn', 'imageStyle']))
  },

  async getAccessUrls(input) {
    return this.services.file.getAccessUrls(this.requestContext, pick(input, ['fileIds', 'expiresIn', 'imageStyle']))
  },

  async deleteFile(input) {
    return this.services.file.deleteFile(this.requestContext, pick(input, ['fileId']))
  }
}
