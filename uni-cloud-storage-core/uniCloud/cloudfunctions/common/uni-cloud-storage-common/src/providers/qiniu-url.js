'use strict'

const REGION_UPLOAD_ORIGINS = Object.freeze({
  z0: 'https://up.qiniup.com',
  z1: 'https://up-z1.qiniup.com',
  z2: 'https://up-z2.qiniup.com',
  na0: 'https://up-na0.qiniup.com',
  as0: 'https://up-as0.qiniup.com',
  'cn-east-2': 'https://up-cn-east-2.qiniup.com'
})

function encodeObjectKey(objectKey) {
  return Buffer.from(objectKey, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

function uploadOrigin(region) {
  return REGION_UPLOAD_ORIGINS[region] || null
}

function multipartUrl({ region, bucket, objectKey, uploadId, partNumber, marker }) {
  const origin = uploadOrigin(region)
  if (!origin) throw new Error('Unsupported Qiniu Kodo region')
  let path = `/buckets/${encodeURIComponent(bucket)}/objects/${encodeObjectKey(objectKey)}/uploads`
  if (uploadId !== undefined) path += `/${encodeURIComponent(uploadId)}`
  if (partNumber !== undefined) path += `/${partNumber}`
  const url = new URL(path, origin)
  if (marker) url.searchParams.set('marker', marker)
  return url.toString()
}

module.exports = {
  REGION_UPLOAD_ORIGINS,
  encodeObjectKey,
  uploadOrigin,
  multipartUrl
}
