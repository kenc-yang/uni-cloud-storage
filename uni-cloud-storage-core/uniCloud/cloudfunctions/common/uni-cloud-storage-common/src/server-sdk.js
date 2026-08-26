'use strict'

const { StorageError } = require('./contracts/errors')

let registeredPrivateAccessAuthorizer = null

function grantService(receiver, trustedContext) {
  const services = (receiver && receiver.services) || (trustedContext && trustedContext.services)
  if (!services || !services.grant) {
    throw new StorageError('CONFIG_INVALID', 'Request-scoped storage services are required')
  }
  return services.grant
}

function issueUploadGrant(policy, trustedContext) {
  return grantService(this, trustedContext).issueUploadGrant(policy, trustedContext)
}

function claimUploadedFile(fileId, userId, trustedContext) {
  return grantService(this, trustedContext).claimUploadedFile(fileId, userId, trustedContext)
}

function revokeUploadGrant(grantId, trustedContext) {
  return grantService(this, trustedContext).revokeUploadGrant(grantId, trustedContext)
}

function registerPrivateAccessAuthorizer(authorizer) {
  if (typeof authorizer !== 'function') {
    throw new StorageError('CONFIG_INVALID', 'Private access authorizer must be a function')
  }
  registeredPrivateAccessAuthorizer = authorizer
  return function unregisterPrivateAccessAuthorizer() {
    if (registeredPrivateAccessAuthorizer === authorizer) registeredPrivateAccessAuthorizer = null
  }
}

const sdk = {
  issueUploadGrant,
  claimUploadedFile,
  revokeUploadGrant,
  registerPrivateAccessAuthorizer
}

Object.defineProperty(sdk, '_getPrivateAccessAuthorizer', {
  enumerable: false,
  value: function getPrivateAccessAuthorizer() { return registeredPrivateAccessAuthorizer }
})

module.exports = Object.freeze(sdk)
