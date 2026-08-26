'use strict'

const { StorageError } = require('../contracts/errors')

function authRequired() {
  return new StorageError('AUTH_REQUIRED', 'Authentication is required')
}

function permissionDenied() {
  return new StorageError('PERMISSION_DENIED', 'Permission is required')
}

function createUniIdFactory(uniIdCommon) {
  if (!uniIdCommon || typeof uniIdCommon.createInstance !== 'function') {
    throw authRequired()
  }
  return (clientInfo) => uniIdCommon.createInstance({ clientInfo })
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function stringArray(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === 'string')
  }
  return typeof value === 'string' && value.length > 0 ? [value] : []
}

class AuthService {
  constructor({ uniIdFactory }) {
    if (typeof uniIdFactory !== 'function') {
      throw authRequired()
    }
    this.uniIdFactory = uniIdFactory
  }

  async requireUser(context) {
    try {
      if (!context || !isNonEmptyString(context.token)) {
        throw authRequired()
      }
      const uniId = this.uniIdFactory(context.clientInfo || {})
      if (!uniId || typeof uniId.checkToken !== 'function') {
        throw authRequired()
      }
      const result = await uniId.checkToken(context.token, { autoRefresh: false })
      if (!result || result.errCode || !isNonEmptyString(result.uid)) {
        throw authRequired()
      }
      return result
    } catch (_) {
      throw authRequired()
    }
  }

  async requirePermission(context, permission) {
    const user = await this.requireUser(context)
    if (!isNonEmptyString(permission)) {
      throw permissionDenied()
    }
    const roles = stringArray(user.role || user.roles)
    const permissions = stringArray(user.permission || user.permissions)
    if (roles.includes('admin') || permissions.includes(permission)) {
      return user
    }
    throw permissionDenied()
  }
}

module.exports = {
  AuthService,
  createUniIdFactory
}
