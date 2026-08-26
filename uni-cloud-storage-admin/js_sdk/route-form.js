'use strict'

export const MIB = 1024 * 1024
export const GIB = 1024 * MIB
export const MIN_PART_SIZE = 5 * MIB
export const ROUTE_TYPES = Object.freeze(['scene', 'mime', 'extension', 'global'])
export const MATCH_ORDER = Object.freeze(['scene', 'mime', 'extension', 'global'])
export const PATH_PLACEHOLDERS = Object.freeze(['scene', 'yyyy', 'MM', 'dd', 'subjectId', 'fileId', 'ext'])
export const FILE_TYPE_PRESETS = Object.freeze([
  Object.freeze({
    value: 'image',
    label: '图片',
    mimeTypes: Object.freeze(['image/*']),
    extensions: Object.freeze(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'heif'])
  }),
  Object.freeze({
    value: 'video',
    label: '视频',
    mimeTypes: Object.freeze(['video/*']),
    extensions: Object.freeze(['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'flv', 'wmv'])
  }),
  Object.freeze({
    value: 'audio',
    label: '音频',
    mimeTypes: Object.freeze(['audio/*']),
    extensions: Object.freeze(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'wma'])
  }),
  Object.freeze({
    value: 'document',
    label: '文档',
    mimeTypes: Object.freeze([
      'application/pdf',
      'text/plain',
      'text/csv',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ]),
    extensions: Object.freeze(['pdf', 'txt', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'])
  }),
  Object.freeze({
    value: 'archive',
    label: '压缩包',
    mimeTypes: Object.freeze(['application/zip', 'application/x-rar-compressed', 'application/vnd.rar', 'application/x-7z-compressed', 'application/gzip', 'application/x-tar']),
    extensions: Object.freeze(['zip', 'rar', '7z', 'gz', 'tar'])
  }),
  Object.freeze({
    value: 'other',
    label: '其他文件',
    mimeTypes: Object.freeze(['application/octet-stream']),
    extensions: Object.freeze(['bin'])
  })
])
export const FILE_TYPE_MATCH_PRESETS = Object.freeze([
  Object.freeze({ label: '图片', value: 'image/*' }),
  Object.freeze({ label: '视频', value: 'video/*' }),
  Object.freeze({ label: '音频', value: 'audio/*' }),
  Object.freeze({ label: 'PDF 文档', value: 'application/pdf' }),
  Object.freeze({ label: '自定义文件类型', value: '' })
])
export const ROUTE_PURPOSE_PRESETS = Object.freeze([
  Object.freeze({
    value: 'avatar',
    label: '用户头像',
    description: '适合用户头像、个人资料头像等公开图片',
    fileTypePresets: Object.freeze(['image']),
    extensions: Object.freeze(['jpg', 'jpeg', 'png', 'webp']),
    visibility: 'public',
    maxFileSize: 10 * MIB,
    dailyFileLimit: 20,
    dailyByteLimit: 200 * MIB,
    maxActiveTasks: 2
  }),
  Object.freeze({
    value: 'product-image',
    label: '商品图片',
    description: '适合商品主图、详情图和内容配图',
    fileTypePresets: Object.freeze(['image']),
    extensions: Object.freeze(['jpg', 'jpeg', 'png', 'webp']),
    visibility: 'public',
    maxFileSize: 20 * MIB,
    dailyFileLimit: 200,
    dailyByteLimit: 4000 * MIB,
    maxActiveTasks: 3
  }),
  Object.freeze({
    value: 'video',
    label: '视频',
    description: '适合需要授权访问的视频内容',
    fileTypePresets: Object.freeze(['video']),
    extensions: Object.freeze(['mp4', 'mov', 'm4v', 'webm']),
    visibility: 'private',
    maxFileSize: 2 * GIB,
    dailyFileLimit: 10,
    dailyByteLimit: 20 * GIB,
    maxActiveTasks: 2
  }),
  Object.freeze({
    value: 'attachment',
    label: '通用附件',
    description: '适合常见文档和压缩包，默认需要授权访问',
    fileTypePresets: Object.freeze(['document', 'archive']),
    extensions: Object.freeze(['pdf', 'txt', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rar', '7z', 'gz', 'tar']),
    visibility: 'private',
    maxFileSize: 100 * MIB,
    dailyFileLimit: 50,
    dailyByteLimit: 5000 * MIB,
    maxActiveTasks: 3
  })
])
export const PATH_PRESETS = Object.freeze([
  Object.freeze({ label: '按业务、日期和用户分类（推荐）', value: '{scene}/{yyyy}/{MM}/{dd}/{subjectId}/{fileId}.{ext}' }),
  Object.freeze({ label: '按业务和日期分类', value: '{scene}/{yyyy}/{MM}/{dd}/{fileId}.{ext}' }),
  Object.freeze({ label: '按日期和用户分类', value: '{yyyy}/{MM}/{dd}/{subjectId}/{fileId}.{ext}' }),
  Object.freeze({ label: '仅按日期分类', value: '{yyyy}/{MM}/{dd}/{fileId}.{ext}' }),
  Object.freeze({ label: '高级自定义', value: '' })
])
export const PRIVATE_LINK_TTL_PRESETS = Object.freeze([
  Object.freeze({ label: '5 分钟（推荐）', value: 300 }),
  Object.freeze({ label: '10 分钟', value: 600 }),
  Object.freeze({ label: '15 分钟', value: 900 }),
  Object.freeze({ label: '30 分钟', value: 1800 }),
  Object.freeze({ label: '1 小时', value: 3600 }),
  Object.freeze({ label: '高级自定义', value: null })
])

export function isProviderAvailable(provider) {
  return Boolean(provider && provider.configStatus === 'published' &&
    provider.enabled === true && provider.healthStatus === 'healthy')
}
const PATH_PLACEHOLDER_SET = new Set(PATH_PLACEHOLDERS)
const MIME_PATTERN = /^[a-z0-9.+*-]+\/[a-z0-9.+*-]+$/i
const EXTENSION_PATTERN = /^(?:\*|[a-z0-9]+)$/
const SCENE_ID_PATTERN = /^[a-z][a-z0-9._-]{1,63}$/
const MAX_FALLBACK_PROVIDERS = 3
const MIME_FILE_CATEGORIES = Object.freeze({
  'application/pdf': 'document',
  'text/plain': 'document',
  'text/csv': 'document',
  'application/msword': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
  'application/vnd.ms-excel': 'document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'document',
  'application/vnd.ms-powerpoint': 'document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'document',
  'application/zip': 'archive',
  'application/x-rar-compressed': 'archive',
  'application/vnd.rar': 'archive',
  'application/x-7z-compressed': 'archive',
  'application/gzip': 'archive',
  'application/x-tar': 'archive',
  'application/octet-stream': 'other'
})
const EXTENSION_FILE_CATEGORIES = Object.freeze(Object.fromEntries(
  FILE_TYPE_PRESETS.flatMap((preset) => preset.extensions.map((extension) => [extension, preset.value]))
))

export function createDefaultRoute() {
  return {
    routeId: '',
    routeType: 'scene',
    matchValue: '',
    priority: 100,
    providerInstanceId: '',
    fallbackProviderInstanceIds: [],
    visibility: 'private',
    purposePreset: '',
    allowAllFiles: false,
    extensionMode: 'replace',
    fileTypePresets: ['other'],
    customMimeText: '',
    customExtensionText: 'bin',
    maxFileSize: 1024 * MIB,
    simpleUploadThreshold: 32 * MIB,
    partSize: 8 * MIB,
    maxConcurrency: 3,
    pathTemplate: '{scene}/{yyyy}/{MM}/{dd}/{subjectId}/{fileId}.{ext}',
    privateUrlTTL: 300,
    dailyFileLimit: 0,
    dailyByteLimit: 0,
    maxActiveTasks: 3
  }
}

export function applyRoutePurposePreset(input = {}, presetValue) {
  const preset = ROUTE_PURPOSE_PRESETS.find((item) => item.value === presetValue)
  if (!preset) return { ...input, purposePreset: '' }
  return {
    ...input,
    purposePreset: preset.value,
    allowAllFiles: false,
    extensionMode: 'replace',
    fileTypePresets: [...preset.fileTypePresets],
    customMimeText: '',
    customExtensionText: preset.extensions.join(', '),
    visibility: preset.visibility,
    maxFileSize: preset.maxFileSize,
    simpleUploadThreshold: 32 * MIB,
    partSize: 8 * MIB,
    maxConcurrency: 3,
    pathTemplate: '{scene}/{yyyy}/{MM}/{dd}/{subjectId}/{fileId}.{ext}',
    privateUrlTTL: 300,
    fallbackProviderInstanceIds: [],
    dailyFileLimit: preset.dailyFileLimit,
    dailyByteLimit: preset.dailyByteLimit,
    maxActiveTasks: preset.maxActiveTasks
  }
}

export function extensionsForFileTypePresets(presetValues) {
  return unique(valuesFromFileTypePresets(presetValues, 'extensions'))
}

function unique(values) {
  return [...new Set(values)]
}

function listFrom(value) {
  const source = Array.isArray(value) ? value : String(value || '').split(/[\s,;，；]+/)
  return unique(source
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean))
}

function normalizeExtension(value) {
  return String(value || '').trim().toLowerCase().replace(/^\.+/, '')
}

function normalizeMime(value) {
  return String(value || '').trim().toLowerCase()
}

function valuesFromFileTypePresets(presetValues, field) {
  const selected = new Set(Array.isArray(presetValues) ? presetValues : [])
  return FILE_TYPE_PRESETS
    .filter((preset) => selected.has(preset.value))
    .flatMap((preset) => preset[field])
}

function splitFileTypeValues(mimeTypes, extensions) {
  const remainingMimeTypes = [...mimeTypes]
  const remainingExtensions = [...extensions]
  const fileTypePresets = []

  for (const preset of FILE_TYPE_PRESETS) {
    const hasAllMimeTypes = preset.mimeTypes.every((value) => remainingMimeTypes.includes(value))
    if (!hasAllMimeTypes) continue
    fileTypePresets.push(preset.value)
    preset.mimeTypes.forEach((value) => remainingMimeTypes.splice(remainingMimeTypes.indexOf(value), 1))
  }

  return { fileTypePresets, remainingMimeTypes, remainingExtensions }
}

function toSafeInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN
  if (typeof value !== 'string' || value.trim() === '') return NaN
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : NaN
}

export function buildRoutePayload(input = {}) {
  const routeType = ROUTE_TYPES.includes(input.routeType) ? input.routeType : input.routeType
  let matchValue = String(input.matchValue || '').trim()
  if (routeType === 'mime') matchValue = normalizeMime(matchValue)
  if (routeType === 'extension') matchValue = normalizeExtension(matchValue)
  if (routeType === 'global') matchValue = '*'

  const usesLegacyMimeInput = input.mimeText !== undefined
  const usesLegacyExtensionInput = input.extensionText !== undefined
  let allowedMimeTypes = usesLegacyMimeInput
    ? listFrom(input.mimeText).map(normalizeMime)
    : unique([
        ...valuesFromFileTypePresets(input.fileTypePresets, 'mimeTypes'),
        ...listFrom(input.customMimeText !== undefined ? input.customMimeText : input.allowedMimeTypes)
          .map(normalizeMime)
      ])
  let allowedExtensions = usesLegacyExtensionInput
    ? listFrom(input.extensionText).map(normalizeExtension)
    : input.extensionMode === 'replace'
      ? listFrom(input.customExtensionText !== undefined
        ? input.customExtensionText
        : input.allowedExtensions).map(normalizeExtension)
      : unique([
          ...valuesFromFileTypePresets(input.fileTypePresets, 'extensions'),
          ...listFrom(input.customExtensionText !== undefined
            ? input.customExtensionText
            : input.allowedExtensions).map(normalizeExtension)
        ])

  if (input.allowAllFiles === true) {
    allowedMimeTypes = ['*/*']
    allowedExtensions = ['*']
  }

  return {
    routeId: String(input.routeId || '').trim(),
    routeType,
    matchValue,
    priority: toSafeInteger(input.priority),
    providerInstanceId: String(input.providerInstanceId || '').trim(),
    fallbackProviderInstanceIds: unique((Array.isArray(input.fallbackProviderInstanceIds)
      ? input.fallbackProviderInstanceIds
      : []).map((item) => String(item || '').trim()).filter(Boolean)),
    visibility: input.visibility,
    allowedMimeTypes,
    allowedExtensions,
    maxFileSize: toSafeInteger(input.maxFileSize),
    simpleUploadThreshold: toSafeInteger(input.simpleUploadThreshold),
    partSize: toSafeInteger(input.partSize),
    maxConcurrency: toSafeInteger(input.maxConcurrency),
    pathTemplate: String(input.pathTemplate || '').trim(),
    // 公开资源不生成临时授权链接；保留安全默认值以兼容服务端统一字段校验。
    privateUrlTTL: input.visibility === 'public' ? 300 : toSafeInteger(input.privateUrlTTL),
    dailyFileLimit: toSafeInteger(input.dailyFileLimit),
    dailyByteLimit: toSafeInteger(input.dailyByteLimit),
    maxActiveTasks: toSafeInteger(input.maxActiveTasks)
  }
}

function validatePathTemplate(template) {
  const errors = []
  const placeholders = [...String(template || '').matchAll(/\{([^{}]+)\}/g)].map((match) => match[1])
  const unsupported = unique(placeholders.filter((name) => !PATH_PLACEHOLDER_SET.has(name)))
  if (unsupported.length > 0) return `不支持占位符 ${unsupported.join('、')}`
  if (!placeholders.includes('fileId')) errors.push('路径必须包含 {fileId}')

  const plain = String(template || '').replace(/\{[^{}]+\}/g, '')
  if (!template || plain.includes('{') || plain.includes('}') || template.includes('\\') ||
      template.startsWith('/') || template.endsWith('/') || template.includes('//') ||
      template.split('/').some((segment) => segment === '.' || segment === '..')) {
    errors.push('路径模板格式无效')
  }
  return unique(errors).join('；')
}

export function validateRoute(input = {}, provider, options = {}) {
  const route = buildRoutePayload(input)
  const errors = {}

  if (!(options.allowAutoRouteId === true && route.routeId === '') &&
      !/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(route.routeId)) {
    errors.routeId = '路由 ID 需为 3–64 位字母、数字、点、下划线或短横线'
  }
  if (!ROUTE_TYPES.includes(route.routeType)) errors.routeType = '请选择有效的路由类型'
  if (route.routeType !== 'global' && !route.matchValue) errors.matchValue = '请输入匹配值'
  if (route.routeType === 'scene' && route.matchValue && !SCENE_ID_PATTERN.test(route.matchValue)) {
    errors.matchValue = '场景标识需为 2–64 位小写字母、数字、点、下划线或短横线，并以字母开头'
  }
  if (route.routeType === 'scene' && options.sceneCatalog && options.sceneCatalog.strict === true) {
    const registered = Array.isArray(options.sceneCatalog.items) && options.sceneCatalog.items.some((item) =>
      item && item.id === route.matchValue && item.enabled === true)
    if (!registered) errors.matchValue = '请选择开发人员已注册并启用的业务场景'
  }
  if (route.routeType === 'mime' && !MIME_PATTERN.test(route.matchValue)) {
    errors.matchValue = '自定义文件类型格式无效，例如 image/*'
  }
  if (route.routeType === 'extension' && !EXTENSION_PATTERN.test(route.matchValue)) {
    errors.matchValue = '扩展名只能包含字母和数字，无需输入点号'
  }
  if (!Number.isSafeInteger(route.priority) || route.priority < 0) {
    errors.priority = '优先级必须为大于等于 0 的整数'
  }
  if (!route.providerInstanceId) {
    errors.providerInstanceId = '请选择存储实例'
  } else if (!provider || provider.providerId !== route.providerInstanceId) {
    errors.providerInstanceId = '所选存储实例不存在，请刷新后重试'
  } else if (!isProviderAvailable(provider)) {
    errors.providerInstanceId = '请选择已发布、已启用且运行正常的存储实例'
  } else if (route.visibility === 'private' && ['public', 'public-read'].includes(provider.bucketAccessMode)) {
    errors.providerInstanceId = '私有路由不能使用 public-read 存储空间'
  } else if (route.visibility === 'public' && !['public', 'public-read'].includes(provider.bucketAccessMode)) {
    errors.providerInstanceId = '公开路由必须使用已设为公开读取的存储空间'
  } else if (options.requirePublishable === true && route.visibility === 'public' &&
      !String(provider.publicDomain || '').trim()) {
    errors.providerInstanceId = '公开路由只能发布到已配置公开访问域名的实例'
  } else if (options.requirePublishable === true &&
      (provider.configStatus !== 'published' || provider.enabled !== true ||
      provider.healthStatus !== 'healthy')) {
    errors.providerInstanceId = '发布仅支持已发布、已启用且健康的存储实例'
  }
  if (!['public', 'private'].includes(route.visibility)) errors.visibility = '请选择访问可见性'
  if (route.fallbackProviderInstanceIds.includes(route.providerInstanceId)) {
    errors.fallbackProviderInstanceIds = '备用实例不能与主实例重复'
  }
  if (new Set(route.fallbackProviderInstanceIds).size !== route.fallbackProviderInstanceIds.length) {
    errors.fallbackProviderInstanceIds = '备用实例不能重复'
  }
  if (route.fallbackProviderInstanceIds.length > MAX_FALLBACK_PROVIDERS) {
    errors.fallbackProviderInstanceIds = `最多选择 ${MAX_FALLBACK_PROVIDERS} 个备用实例`
  }
  if (Array.isArray(options.fallbackProviders)) {
    const fallbackMap = new Map(options.fallbackProviders.map((item) => [item && item.providerId, item]))
    for (const providerId of route.fallbackProviderInstanceIds) {
      const fallback = fallbackMap.get(providerId)
      if (!fallback || !isProviderAvailable(fallback)) {
        errors.fallbackProviderInstanceIds = '备用实例必须已发布、已启用且运行正常'
        break
      }
      if (route.visibility === 'private' && ['public', 'public-read'].includes(fallback.bucketAccessMode)) {
        errors.fallbackProviderInstanceIds = '私有路由不能使用 public-read 备用实例'
        break
      }
      if (route.visibility === 'public' && !['public', 'public-read'].includes(fallback.bucketAccessMode)) {
        errors.fallbackProviderInstanceIds = '公开路由的备用实例必须设为公开读取'
        break
      }
      if (options.requirePublishable === true && route.visibility === 'public' && !String(fallback.publicDomain || '').trim()) {
        errors.fallbackProviderInstanceIds = '公开路由的备用实例必须配置公开访问域名'
        break
      }
    }
  }
  if (route.allowedMimeTypes.length === 0 ||
      route.allowedMimeTypes.some((item) => !MIME_PATTERN.test(item))) {
    errors.mimeText = '请至少选择一个文件大类，或在高级设置中填写有效类型'
  }
  if (route.allowedExtensions.length === 0 ||
      route.allowedExtensions.some((item) => !EXTENSION_PATTERN.test(item))) {
    errors.extensionText = '至少填写一个有效扩展名；无需输入点号'
  }
  const allowsEveryMime = route.allowedMimeTypes.includes('*/*')
  const allowsEveryExtension = route.allowedExtensions.includes('*')
  if (allowsEveryMime !== allowsEveryExtension ||
      (allowsEveryMime && (route.allowedMimeTypes.length !== 1 || route.allowedExtensions.length !== 1))) {
    errors.mimeText = '“全部文件”不能与其他文件类型或后缀同时使用'
  } else if (allowsEveryMime && !['scene', 'global'].includes(route.routeType)) {
    errors.mimeText = '“全部文件”仅适用于业务场景或其他情况兜底规则'
  } else if (hasKnownFileRangeConflict(route.allowedMimeTypes, route.allowedExtensions)) {
    errors.extensionText = '允许的文件后缀与所选文件类型不一致'
  }
  if (route.routeType === 'mime' && !route.allowedMimeTypes.some((item) => mimePatternsOverlap(route.matchValue, item))) {
    errors.mimeText = '允许上传的文件类型与路由匹配条件不一致'
  }
  if (route.routeType === 'extension' &&
      !route.allowedExtensions.includes(route.matchValue) && !allowsEveryExtension) {
    errors.extensionText = '允许上传的文件后缀必须包含路由匹配的后缀'
  }
  if (!Number.isSafeInteger(route.maxFileSize) || route.maxFileSize <= 0) {
    errors.maxFileSize = '最大文件大小必须大于 0'
  }
  if (!Number.isSafeInteger(route.simpleUploadThreshold) || route.simpleUploadThreshold <= 0) {
    errors.simpleUploadThreshold = '简单上传阈值必须大于 0'
  } else if (Number.isSafeInteger(route.partSize) && route.simpleUploadThreshold < route.partSize) {
    errors.simpleUploadThreshold = '简单上传阈值不得小于分片大小'
  }
  if (!Number.isSafeInteger(route.partSize) || route.partSize < MIN_PART_SIZE) {
    errors.partSize = '分片大小不得小于 5 MiB'
  }
  if (!Number.isSafeInteger(route.maxConcurrency) || route.maxConcurrency < 1 || route.maxConcurrency > 6) {
    errors.maxConcurrency = '并发数必须为 1–6 的整数'
  }
  const pathError = validatePathTemplate(route.pathTemplate)
  if (pathError) errors.pathTemplate = pathError
  if (route.visibility === 'private' &&
      (!Number.isSafeInteger(route.privateUrlTTL) || route.privateUrlTTL < 1 || route.privateUrlTTL > 3600)) {
    errors.privateUrlTTL = '授权访问链接的有效时长必须为 1–3600 秒'
  }
  for (const [field, label] of [
    ['dailyFileLimit', '每日文件限额'],
    ['dailyByteLimit', '每日字节限额'],
    ['maxActiveTasks', '最大活跃任务数']
  ]) {
    if (!Number.isSafeInteger(route[field]) || route[field] < 0) errors[field] = `${label}必须为非负整数`
  }
  return errors
}

export function toRouteForm(route = {}) {
  const mimeTypes = listFrom(route.allowedMimeTypes).map(normalizeMime)
  const extensions = listFrom(route.allowedExtensions).map(normalizeExtension)
  const split = splitFileTypeValues(mimeTypes, extensions)
  return {
    ...createDefaultRoute(),
    ...route,
    purposePreset: '',
    allowAllFiles: mimeTypes.length === 1 && mimeTypes[0] === '*/*' &&
      extensions.length === 1 && extensions[0] === '*',
    extensionMode: 'replace',
    fileTypePresets: split.fileTypePresets,
    customMimeText: split.remainingMimeTypes.join(', '),
    customExtensionText: extensions.filter((item) => item !== '*').join(', ')
  }
}

export function fileTypeLabelsForRoute(route = {}) {
  const mimeTypes = listFrom(route.allowedMimeTypes).map(normalizeMime)
  const extensions = listFrom(route.allowedExtensions).map(normalizeExtension)
  if (mimeTypes.includes('*/*') && extensions.includes('*')) return ['全部文件']
  const split = splitFileTypeValues(mimeTypes, extensions)
  const labels = split.fileTypePresets
    .map((value) => FILE_TYPE_PRESETS.find((preset) => preset.value === value))
    .filter(Boolean)
    .map((preset) => preset.label)
  if (split.remainingMimeTypes.length > 0) labels.push('自定义类型')
  return unique(labels)
}

function mimePatternsOverlap(left, right) {
  const a = normalizeMime(left)
  const b = normalizeMime(right)
  if (a === '*/*' || b === '*/*') return true
  const [aType, aSubtype] = a.split('/')
  const [bType, bSubtype] = b.split('/')
  if (!aType || !aSubtype || !bType || !bSubtype || aType !== bType) return false
  return aSubtype === '*' || bSubtype === '*' || aSubtype === bSubtype
}

function mimeFileCategory(value) {
  const mime = normalizeMime(value)
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  return MIME_FILE_CATEGORIES[mime] || ''
}

function hasKnownFileRangeConflict(mimeTypes, extensions) {
  if (mimeTypes.includes('*/*') || extensions.includes('*')) return false
  const knownMimeCategories = new Set(mimeTypes.map(mimeFileCategory).filter(Boolean))
  const hasCustomMime = mimeTypes.some((mime) => !mimeFileCategory(mime))
  if (hasCustomMime) return false
  return extensions.some((extension) => {
    const category = EXTENSION_FILE_CATEGORIES[extension]
    return category && !knownMimeCategories.has(category)
  })
}

export function fileTypeMatchLabel(value) {
  const normalized = normalizeMime(value)
  const preset = FILE_TYPE_MATCH_PRESETS.find((item) => item.value === normalized)
  return preset && preset.value ? preset.label : '自定义文件类型'
}

export function groupRoutes(routes) {
  const source = Array.isArray(routes) ? routes : []
  return MATCH_ORDER.map((type, index) => ({
    type,
    order: index + 1,
    items: source
      .filter((route) => route && route.routeType === type)
      .sort((left, right) => {
        const priority = Number(right.priority || 0) - Number(left.priority || 0)
        return priority || String(left.routeId || '').localeCompare(String(right.routeId || ''))
      })
  }))
}

export function getProviderRevisionConflict(expectedRevision, currentRevision) {
  return expectedRevision === currentRevision ? null : { expectedRevision, currentRevision }
}
