'use strict'

export const PROVIDER_OPTIONS = Object.freeze([
  Object.freeze({ value: 'aliyun-oss', label: '阿里云 OSS', accessKeyLabel: '访问密钥编号（AccessKey ID）', secretKeyLabel: '访问密钥（AccessKey Secret）', bucketLabel: '存储空间名称' }),
  Object.freeze({ value: 'qiniu-kodo', label: '七牛云 Kodo', accessKeyLabel: '访问密钥编号（AccessKey）', secretKeyLabel: '访问密钥（SecretKey）', bucketLabel: '存储空间名称' }),
  Object.freeze({ value: 'tencent-cos', label: '腾讯云 COS', accessKeyLabel: '访问密钥编号（SecretId）', secretKeyLabel: '访问密钥（SecretKey）', bucketLabel: '存储空间名称（含账号编号）' })
])

const PROVIDER_VALUES = Object.freeze(PROVIDER_OPTIONS.map((item) => item.value))
export const ACCESS_MODES = Object.freeze(['private', 'public'])
const MODEL_FIELDS = Object.freeze([
  'providerId', 'name', 'provider', 'bucket', 'region', 'endpoint', 'publicDomain',
  'allowHttpTestDomain', 'bucketAccessMode', 'refererWhitelistText', 'allowEmptyReferer',
  'accessKey', 'secretKey', 'credentialHint', 'configStatus',
  'enabled', 'healthStatus', 'healthErrorCode', 'healthCheckedAt', 'configRevision',
  'updatedAt'
])
const REFERER_DOMAIN_PATTERN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i
const MAX_REFERER_ENTRIES = 20

export function parseRefererWhitelistText(value) {
  return text(value)
    .split(/[\n,，;；]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0)
}

function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function createProviderEditModel(overrides = {}) {
  const model = {
    providerId: '',
    name: '',
    provider: 'aliyun-oss',
    bucket: '',
    region: '',
    endpoint: '',
    publicDomain: '',
    allowHttpTestDomain: false,
    bucketAccessMode: 'private',
    refererWhitelistText: '',
    allowEmptyReferer: true,
    accessKey: '',
    secretKey: '',
    credentialHint: '',
    configStatus: 'draft',
    enabled: false,
    healthStatus: 'unchecked',
    healthErrorCode: '',
    healthCheckedAt: 0,
    configRevision: 0,
    updatedAt: 0
  }
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return model
  for (const field of MODEL_FIELDS) {
    if (overrides[field] !== undefined) model[field] = overrides[field]
  }
  return model
}

export function toProviderEditModel(provider) {
  const source = provider && typeof provider === 'object' && !Array.isArray(provider) ? provider : {}
  return createProviderEditModel({
    providerId: text(source.providerId),
    name: text(source.name),
    provider: PROVIDER_VALUES.includes(source.provider) ? source.provider : 'aliyun-oss',
    bucket: text(source.bucket),
    region: text(source.region),
    endpoint: text(source.endpoint),
    publicDomain: text(source.publicDomain),
    allowHttpTestDomain: source.allowHttpTestDomain === true,
    bucketAccessMode: ACCESS_MODES.includes(source.bucketAccessMode) ? source.bucketAccessMode : 'private',
    refererWhitelistText: Array.isArray(source.refererWhitelist)
      ? source.refererWhitelist.join('\n')
      : '',
    allowEmptyReferer: source.allowEmptyReferer !== false,
    accessKey: '',
    secretKey: '',
    credentialHint: text(source.credentialHint),
    configStatus: source.configStatus === 'published' ? 'published' : 'draft',
    enabled: source.enabled === true,
    healthStatus: ['healthy', 'unhealthy', 'unchecked'].includes(source.healthStatus) ? source.healthStatus : 'unchecked',
    healthErrorCode: text(source.healthErrorCode),
    healthCheckedAt: Number.isFinite(source.healthCheckedAt) ? source.healthCheckedAt : 0,
    configRevision: Number.isSafeInteger(source.configRevision) && source.configRevision >= 0 ? source.configRevision : 0,
    updatedAt: Number.isFinite(source.updatedAt) ? source.updatedAt : 0
  })
}

function parseUrl(value) {
  try {
    const parsed = new URL(value)
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null
    return parsed
  } catch (_) {
    return null
  }
}

function isUnsafeHost(hostname) {
  const host = text(hostname).toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host === '::1' || host === '0:0:0:0:0:0:0:1') return true
  const parts = host.split('.').map((item) => Number(item))
  if (parts.length !== 4 || parts.some((item) => !Number.isInteger(item) || item < 0 || item > 255)) return false
  return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) || parts[0] >= 224
}

function validEndpoint(value) {
  if (!text(value)) return true
  const parsed = parseUrl(text(value))
  return !!parsed && parsed.protocol === 'https:' && !isUnsafeHost(parsed.hostname)
}

const QINIU_TEST_DOMAIN_SUFFIXES = Object.freeze([
  'clouddn.com',
  'qiniucdn.com',
  'qiniudn.com',
  'qnssl.com',
  'qbox.me'
])

function isQiniuTestDomain(hostname) {
  const normalized = text(hostname).toLowerCase().replace(/\.$/, '')
  return QINIU_TEST_DOMAIN_SUFFIXES.some((suffix) =>
    normalized === suffix || normalized.endsWith(`.${suffix}`)
  )
}

function validPublicDomain(value, provider, allowHttpTestDomain) {
  if (!text(value)) return true
  const parsed = parseUrl(text(value))
  if (!parsed || isUnsafeHost(parsed.hostname)) return false
  if (parsed.protocol === 'https:') return true
  return provider === 'qiniu-kodo' && parsed.protocol === 'http:' &&
    allowHttpTestDomain === true && isQiniuTestDomain(parsed.hostname) &&
    ['', '/'].includes(parsed.pathname)
}

export function validateProviderEditModel(model) {
  const source = model && typeof model === 'object' && !Array.isArray(model) ? model : {}
  const errors = {}
  if (!text(source.providerId)) errors.providerId = '请输入实例编号'
  if (!text(source.name)) errors.name = '请输入实例名称'
  if (!PROVIDER_VALUES.includes(source.provider)) errors.provider = '请选择支持的存储厂商'
  if (!text(source.bucket)) errors.bucket = source.provider === 'tencent-cos' ? '请输入含账号编号的存储空间名称' : '请输入存储空间名称'
  if (!text(source.region)) errors.region = '请输入所在区域代码'
  if (!ACCESS_MODES.includes(source.bucketAccessMode)) errors.bucketAccessMode = '请选择空间访问方式'
  if (!text(source.accessKey)) errors.accessKey = '请输入新的访问密钥标识'
  if (!text(source.secretKey)) errors.secretKey = '请输入新的访问密钥'
  if (!validEndpoint(source.endpoint)) errors.endpoint = '自定义接口地址必须是安全的 HTTPS 基础地址'
  const publicDomain = text(source.publicDomain)
  const parsedPublicDomain = publicDomain ? parseUrl(publicDomain) : null
  const usesHttp = !!parsedPublicDomain && parsedPublicDomain.protocol === 'http:'
  if (source.allowHttpTestDomain === true &&
      !(source.provider === 'qiniu-kodo' && usesHttp && isQiniuTestDomain(parsedPublicDomain.hostname))) {
    errors.allowHttpTestDomain = '此开关仅适用于七牛官方 HTTP 测试域名'
  } else if (usesHttp && source.provider === 'qiniu-kodo' && source.allowHttpTestDomain !== true) {
    errors.allowHttpTestDomain = '使用七牛官方 HTTP 测试域名前必须明确开启开发测试开关'
  }
  if (!validPublicDomain(source.publicDomain, source.provider, source.allowHttpTestDomain)) {
    errors.publicDomain = source.provider === 'qiniu-kodo'
      ? '访问域名必须是 HTTPS，或已明确允许的七牛官方 HTTP 测试域名'
      : '访问域名必须是 HTTPS 基础地址'
  }
  const refererEntries = parseRefererWhitelistText(source.refererWhitelistText)
  if (refererEntries.length > MAX_REFERER_ENTRIES) {
    errors.refererWhitelistText = `防盗链白名单最多 ${MAX_REFERER_ENTRIES} 个域名`
  } else if (refererEntries.some((entry) => !REFERER_DOMAIN_PATTERN.test(entry))) {
    errors.refererWhitelistText = '防盗链白名单只能填写域名（支持 *.example.com 通配），每行一个'
  } else if (refererEntries.length > 0 && source.bucketAccessMode !== 'public') {
    errors.refererWhitelistText = '防盗链白名单仅对公开访问模式的空间生效'
  }
  return errors
}

function credentialsFor(model) {
  const accessKey = text(model.accessKey)
  const secretKey = text(model.secretKey)
  if (model.provider === 'qiniu-kodo') return { accessKey, secretKey }
  if (model.provider === 'tencent-cos') return { secretId: accessKey, secretKey }
  return { accessKeyId: accessKey, accessKeySecret: secretKey }
}

export function toProviderDraftInput(model) {
  const source = model && typeof model === 'object' && !Array.isArray(model) ? model : {}
  return {
    providerId: text(source.providerId),
    name: text(source.name),
    provider: source.provider,
    bucket: text(source.bucket),
    region: text(source.region),
    endpoint: text(source.endpoint) || undefined,
    publicDomain: text(source.publicDomain) || undefined,
    allowHttpTestDomain: source.allowHttpTestDomain === true,
    bucketAccessMode: source.bucketAccessMode,
    ...(parseRefererWhitelistText(source.refererWhitelistText).length > 0
      ? {
          refererWhitelist: parseRefererWhitelistText(source.refererWhitelistText),
          allowEmptyReferer: source.allowEmptyReferer !== false
        }
      : {}),
    credentials: credentialsFor(source)
  }
}

export function toProviderTestInput(model) {
  const draft = toProviderDraftInput(model)
  delete draft.providerId
  return draft
}

export function clearProviderSecrets(model) {
  if (model && typeof model === 'object' && !Array.isArray(model)) {
    model.accessKey = ''
    model.secretKey = ''
  }
  return model
}

export function providerMeta(provider) {
  return PROVIDER_OPTIONS.find((item) => item.value === provider) || PROVIDER_OPTIONS[0]
}
