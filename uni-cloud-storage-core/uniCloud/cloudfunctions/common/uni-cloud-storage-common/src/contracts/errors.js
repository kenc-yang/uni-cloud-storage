'use strict'

const { ERROR_CODES } = require('./constants')

class StorageError extends Error {
  constructor(code, message, retryable = false, details) {
    super(message)
    this.name = 'StorageError'
    this.code = code
    this.retryable = retryable
    Object.defineProperty(this, 'details', {
      value: details,
      enumerable: false,
      writable: false,
      configurable: false
    })
  }

  toResponse(taskId) {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      taskId
    }
  }
}

// uniCloud 云对象协议:throw 出去的任何错误(含带 errCode 的 Error)都会被运行时
// 吃成 SYS_ERR;结构化业务错误必须由 _after 转成「return {errCode, errMsg}」响应,
// 客户端 SDK 才能还原错误码。无 code 的系统错误保持 throw(维持 SYS_ERR 语义)。
function cloudObjectAfter(error, result) {
  if (error) {
    const code = error.errCode || error.code
    if (typeof code === 'string' && code.length > 0) {
      // retryable 必须随响应传递:客户端凭它区分「稍后重试」与「永久失败」,
      // 协议层丢失会让 STORAGE_UNAVAILABLE 等可重试语义在客户端退化。
      return {
        errCode: code,
        errMsg: String(error.errMsg || error.message || ''),
        retryable: error.retryable === true
      }
    }
    throw error
  }
  return result
}

module.exports = {
  StorageError,
  ERROR_CODES,
  cloudObjectAfter
}
