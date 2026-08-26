import {
  ERROR_CODES,
  StorageClientError,
  toStorageClientError
} from './errors.js'

export const REMOTE_METHODS = Object.freeze([
  'createUploadTask',
  'createAdminUploadTask',
  'createGrantUploadTask',
  'getUploadPlan',
  'completeUpload',
  'pauseTask',
  'resumeTask',
  'cancelTask',
  'getTask',
  'getFile',
  'getAccessUrl',
  'getAccessUrls',
  'deleteFile'
])

export function createUniCloudRemote({
  uniCloud,
  objectName = 'uni-cloud-storage'
} = {}) {
  if (typeof objectName !== 'string' || objectName.length === 0) {
    throw new StorageClientError(ERROR_CODES.CONFIG_INVALID, 'Cloud object name is invalid')
  }
  let objectProxy

  function cloudObject() {
    if (!objectProxy) {
      const runtime = uniCloud || globalThis.uniCloud
      if (!runtime || typeof runtime.importObject !== 'function') {
        throw new StorageClientError(
          ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
          'uniCloud.importObject is unavailable'
        )
      }
      objectProxy = runtime.importObject(objectName)
    }
    return objectProxy
  }

  async function call(method, input) {
    try {
      const object = cloudObject()
      if (!object || typeof object[method] !== 'function') {
        throw new StorageClientError(
          ERROR_CODES.PLATFORM_CAPABILITY_UNAVAILABLE,
          `Cloud object method is unavailable: ${method}`
        )
      }
      const result = await object[method](input)
      // 云端 _after 把业务错误转成 {errCode, errMsg} 响应对象;部分 uniCloud 客户端
      // SDK 版本会原样返回而非转抛,这里统一还原成结构化错误。
      if (result && typeof result === 'object' && typeof result.errCode === 'string' && result.errCode) {
        throw toStorageClientError(result, { code: ERROR_CODES.NETWORK_ERROR })
      }
      return result
    } catch (error) {
      throw toStorageClientError(error, {
        code: ERROR_CODES.NETWORK_ERROR,
        retryable: true
      })
    }
  }

  return Object.freeze(Object.fromEntries(
    REMOTE_METHODS.map((method) => [method, (input) => call(method, input)])
  ))
}
