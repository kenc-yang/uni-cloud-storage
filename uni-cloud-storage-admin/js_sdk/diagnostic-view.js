'use strict'

import { safeMessage, safeUrl } from './safe-format.js'

const ALWAYS_HIDDEN_KEYS = new Set([
  'authorization',
  'credentials',
  'credential',
  'errormessage',
  'headers',
  'multipartid',
  'multipartuploadid',
  'plan',
  'signedurl',
  'token',
  'uploadplan',
  'url'
])
const PHYSICAL_KEYS = new Set(['bucket', 'objectkey', 'physicallocation'])

const FILE_FIELDS = Object.freeze([
  'fileId', 'userId', 'grantId', 'scene', 'originalFilename', 'mimeType', 'extension',
  'size', 'providerInstanceId', 'visibility', 'checksumAlgorithm', 'checksumValue',
  'etag', 'providerVersionId', 'status', 'rejectionCode', 'createdAt', 'updatedAt',
  'claimedAt', 'completedAt', 'deletedAt'
])
const TASK_FIELDS = Object.freeze([
  'taskId', 'fileId', 'userId', 'routeId', 'providerInstanceId', 'uploadMode', 'status',
  'uploadedBytes', 'confirmedPartCount', 'totalParts', 'retryCount', 'errorCode',
  'providerFailoverCount', 'providerFailoverFrom', 'providerFailoverErrorCode',
  'cleanupPending', 'failoverCleanupPending', 'updatedAt', 'expiresAt'
])
const CLEANUP_FIELDS = Object.freeze([
  'id', 'cleanupType', 'action', 'targetType', 'targetId', 'providerInstanceId',
  'result', 'errorCode', 'durationMs', 'requestId', 'createdAt'
])
const AUDIT_FIELDS = Object.freeze([
  'id', 'actorId', 'permission', 'action', 'targetType', 'targetId',
  'beforeRevision', 'afterRevision', 'beforeCredentialHint', 'afterCredentialHint',
  'result', 'errorCode', 'requestId', 'createdAt'
])

function copyFields(source, fields) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {}
  return Object.fromEntries(
    fields
      .filter((field) => source[field] !== undefined)
      .map((field) => [field, source[field]])
  )
}

function safeString(value) {
  if (/^(?:https?:\/\/|\/)/i.test(value) || /[?&](?:x-amz-[^=]*|signature|token|credential|api[-_]?key)=/i.test(value)) {
    return safeUrl(value)
  }
  return safeMessage(value, '')
}

function sanitize(value, options, seen) {
  if (typeof value === 'string') return safeString(value)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return undefined
  seen.add(value)

  if (Array.isArray(value)) {
    const output = value
      .map((item) => sanitize(item, options, seen))
      .filter((item) => item !== undefined)
    seen.delete(value)
    return output
  }

  const output = {}
  for (const [key, item] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase()
    if (ALWAYS_HIDDEN_KEYS.has(normalizedKey)) continue
    if (!options.canSeePhysicalLocation && PHYSICAL_KEYS.has(normalizedKey)) continue
    const safeItem = sanitize(item, options, seen)
    if (safeItem !== undefined) output[key] = safeItem
  }
  seen.delete(value)
  return output
}

export function toSafeDiagnostic(record, { canSeePhysicalLocation = false } = {}) {
  return sanitize(record, { canSeePhysicalLocation: canSeePhysicalLocation === true }, new Set()) || {}
}

export function toFileDiagnostic(record, { canSeePhysicalLocation = false } = {}) {
  const view = toSafeDiagnostic(copyFields(record, FILE_FIELDS))
  if (canSeePhysicalLocation === true && record) {
    const source = record.physicalLocation || {
      providerInstanceId: record.providerInstanceId,
      bucket: record.bucket,
      objectKey: record.objectKey
    }
    const location = toSafeDiagnostic(source, { canSeePhysicalLocation: true })
    if (Object.keys(location).length > 0) view.physicalLocation = location
  }
  return view
}

export function toTaskDiagnostic(record) {
  return toSafeDiagnostic(copyFields(record, TASK_FIELDS))
}

export function toCleanupDiagnostic(record) {
  return toSafeDiagnostic(copyFields(record, CLEANUP_FIELDS))
}

function credentialSummary(hint, revision) {
  const output = {}
  if (typeof hint === 'string' && hint) output.hint = safeString(hint)
  if (Number.isSafeInteger(revision) && revision >= 0) output.revision = revision
  return output
}

export function toAuditDiagnostic(record) {
  const view = toSafeDiagnostic(copyFields(record, AUDIT_FIELDS))
  const before = credentialSummary(view.beforeCredentialHint, view.beforeRevision)
  const after = credentialSummary(view.afterCredentialHint, view.afterRevision)
  if (Object.keys(before).length > 0) view.beforeCredential = before
  if (Object.keys(after).length > 0) view.afterCredential = after
  delete view.beforeCredentialHint
  delete view.afterCredentialHint
  return view
}
