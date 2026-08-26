'use strict'

import { safeMessage } from './safe-format.js'

const ERROR_MESSAGES = Object.freeze({
  AUTH_REQUIRED: '请登录后再进行此操作',
  PERMISSION_DENIED: '当前账号没有执行此操作的权限',
  CONFIG_INVALID: '配置内容无效，请检查填写项',
  STORAGE_UNAVAILABLE: '存储服务暂不可用，请稍后重试',
  NETWORK_ERROR: '网络连接异常，请检查网络后重试',
  QUOTA_EXCEEDED: '当前用户的上传限额已用完',
  FILE_TOO_LARGE: '文件超过当前规则允许的大小',
  FILE_TYPE_NOT_ALLOWED: '当前规则不允许上传此类文件',
  ROUTE_NOT_FOUND: '没有找到可用的上传规则',
  REVISION_CONFLICT: '配置已被其他操作更新，请刷新后重试'
})

export const ADMIN_METHODS = Object.freeze([
  'getDashboard',
  'listProviderInstances',
  'saveProviderDraft',
  'testProviderConfiguration',
  'publishProvider',
  'setProviderEnabled',
  'forceDisableProvider',
  'listSceneCatalog',
  'listRoutes',
  'saveRoute',
  'publishRoute',
  'listFiles',
  'deleteFileAsAdmin',
  'listTasks',
  'cancelTaskAsAdmin',
  'listCleanupLogs',
  'listAuditLogs'
])

export class StorageError extends Error {
  constructor(code, message, retryable = false) {
    super(safeMessage(message))
    this.name = 'StorageError'
    this.code = typeof code === 'string' && code ? code : 'STORAGE_UNAVAILABLE'
    this.retryable = retryable === true
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable
    }
  }
}

export function toStorageError(error, fallback = {}) {
  if (error instanceof StorageError) return error
  const source = error && typeof error === 'object' ? error : {}
  const code = source.code || source.errCode || fallback.code || 'STORAGE_UNAVAILABLE'
  const message = ERROR_MESSAGES[String(code)] || source.message || source.errMsg || fallback.message || '对象存储管理操作失败'
  return new StorageError(String(code), message, source.retryable === true || fallback.retryable === true)
}

export function createAdminRemote({ uniCloud, objectName = 'uni-cloud-storage-admin' } = {}) {
  if (typeof objectName !== 'string' || objectName.length === 0) {
    throw new StorageError('CONFIG_INVALID', '管理云对象名称无效')
  }

  let objectProxy

  function cloudObject() {
    if (!objectProxy) {
      const runtime = uniCloud || globalThis.uniCloud
      if (!runtime || typeof runtime.importObject !== 'function') {
        throw new StorageError('PLATFORM_CAPABILITY_UNAVAILABLE', 'uniCloud.importObject 不可用')
      }
      objectProxy = runtime.importObject(objectName)
    }
    return objectProxy
  }

  async function call(method, input) {
    try {
      const object = cloudObject()
      if (!object || typeof object[method] !== 'function') {
        throw new StorageError(
          'PLATFORM_CAPABILITY_UNAVAILABLE',
          `管理云对象方法不可用：${method}`
        )
      }
      const result = await object[method](input)
      if (result && typeof result === 'object' && result.errCode) {
        throw toStorageError(result)
      }
      return result
    } catch (error) {
      throw toStorageError(error, {
        code: 'STORAGE_UNAVAILABLE',
        message: '对象存储管理服务暂不可用',
        retryable: true
      })
    }
  }

  return Object.freeze(Object.fromEntries(
    ADMIN_METHODS.map((method) => [method, (input) => call(method, input)])
  ))
}

export const adminRemote = createAdminRemote()
