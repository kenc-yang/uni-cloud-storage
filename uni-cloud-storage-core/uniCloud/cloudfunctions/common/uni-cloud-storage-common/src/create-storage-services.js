'use strict'

const { StorageError } = require('./contracts/errors')
const { AuthService } = require('./services/auth-service')
const { SceneCatalogService } = require('./services/scene-catalog-service')
const { RouteService } = require('./services/route-service')
const { QuotaService } = require('./services/quota-service')
const { RateLimitService } = require('./services/rate-limit-service')
const { ConfigService } = require('./services/config-service')
const { createCredentialCrypto } = require('./services/credential-crypto')
const { UploadService } = require('./services/upload-service')
const { FileService } = require('./services/file-service')
const { GrantService } = require('./services/grant-service')
const { AdminService } = require('./services/admin-service')
const { MaintenanceService } = require('./services/maintenance-service')
const { createProviderRepository } = require('./repositories/provider-repository')
const { createConfigMetaRepository } = require('./repositories/config-meta-repository')
const { createRouteRepository } = require('./repositories/route-repository')
const { createUsageRepository } = require('./repositories/usage-repository')
const { createFileRepository } = require('./repositories/file-repository')
const { createTaskRepository } = require('./repositories/task-repository')
const { createGrantRepository } = require('./repositories/grant-repository')
const { createAuditRepository } = require('./repositories/audit-repository')
const { createAdminQueryRepository } = require('./repositories/admin-query-repository')
const { createCleanupRepository } = require('./repositories/cleanup-repository')
const { createDefaultRegistry } = require('./providers/provider-registry')
const { assertHealthResult } = require('./providers/provider-adapter')
const serverSdk = require('./server-sdk')

module.exports = function createStorageServices(options = {}) {
  const {
    db,
    keyring,
    uniIdFactory,
    providerRegistry,
    clock = Date.now,
    randomBytes,
    privateAccessAuthorizer,
    postUploadHooks,
    sceneCatalogConfig,
    repositories = {},
    services = {}
  } = options
  const resolvedProviderRegistry = providerRegistry || createDefaultRegistry({ clock })

  if (typeof clock !== 'function' ||
      !resolvedProviderRegistry || typeof resolvedProviderRegistry.get !== 'function') {
    throw new StorageError('CONFIG_INVALID', 'Storage service dependencies are invalid')
  }

  function repository(name, factory) {
    if (options[`${name}Repo`]) return options[`${name}Repo`]
    if (repositories[name]) return repositories[name]
    return db ? factory(db) : undefined
  }

  const providerRepo = repository('provider', createProviderRepository)
  const configMetaRepo = repository('configMeta', createConfigMetaRepository)
  const routeRepo = repository('route', createRouteRepository)
  const usageRepo = repository('usage', createUsageRepository)
  const fileRepo = repository('file', createFileRepository)
  const taskRepo = repository('task', createTaskRepository)
  const grantRepo = repository('grant', createGrantRepository)
  const auditRepo = repository('audit', createAuditRepository)
  const adminQueryRepo = repository('adminQuery', createAdminQueryRepository)
  const cleanupRepo = repository('cleanup', createCleanupRepository)

  // 维护函数等无身份上下文可不配 uni-id:装配保持成功,任何鉴权请求都安全拒绝。
  const failClosedUniIdFactory = () => ({
    async checkToken() {
      return { errCode: 'AUTH_REQUIRED' }
    }
  })
  const auth = options.auth || services.auth || new AuthService({
    uniIdFactory: uniIdFactory || failClosedUniIdFactory
  })
  const sceneCatalog = options.sceneCatalog || services.sceneCatalog || new SceneCatalogService({
    config: sceneCatalogConfig
  })
  // _before 阶段抛错会被 uniCloud 运行时吃成 SYS_ERR(_after 不执行,见 contracts/errors.js):
  // 密钥环无效时装配保持成功,把 CONFIG_INVALID 推迟到 encrypt/decrypt 实际使用点,
  // 让错误经方法体 → _after 变成结构化 errCode 响应。
  function lazyCredentialCrypto(value) {
    try {
      return createCredentialCrypto(value)
    } catch (error) {
      const fail = () => { throw error }
      return Object.freeze({ encrypt: fail, decrypt: fail })
    }
  }
  const suppliedConfig = options.config || services.config
  const crypto = options.credentialCrypto || options.crypto || services.crypto ||
    (suppliedConfig ? undefined : lazyCredentialCrypto(keyring))
  const healthChecker = options.healthChecker || (async (providerConfig) => {
    const adapter = resolvedProviderRegistry.get(providerConfig.provider)
    if (typeof adapter.validateConfig === 'function') adapter.validateConfig(providerConfig)
    if (typeof resolvedProviderRegistry.testConnection === 'function') {
      return assertHealthResult(
        await resolvedProviderRegistry.testConnection(providerConfig.provider, {
          config: providerConfig
        })
      )
    }
    const healthCheck = typeof adapter.healthCheck === 'function'
      ? adapter.healthCheck.bind(adapter)
      : adapter.testConnection.bind(adapter)
    return assertHealthResult(await healthCheck({ config: providerConfig }))
  })
  const config = suppliedConfig || new ConfigService({
    repo: providerRepo, configMetaRepo, crypto, healthChecker, clock
  })
  const route = options.route || services.route || new RouteService({ repo: routeRepo, sceneCatalog })
  const quota = options.quota || services.quota || new QuotaService({ repo: usageRepo, clock })
  const rateLimit = options.rateLimit || services.rateLimit || new RateLimitService({ repo: usageRepo, clock })
  const upload = options.upload || services.upload || new UploadService({
    auth,
    routeService: route,
    quota,
    rateLimit,
    taskRepo,
    fileRepo,
    grantRepo,
    auditRepo,
    providerRegistry: resolvedProviderRegistry,
    providerRepo,
    configService: config,
    clock,
    randomBytes,
    postUploadHooks
  })
  const file = options.file || services.file || new FileService({
    auth,
    fileRepo,
    providerRegistry: resolvedProviderRegistry,
    providerRepo,
    configService: config,
    privateAccessAuthorizer: privateAccessAuthorizer || serverSdk._getPrivateAccessAuthorizer(),
    rateLimit,
    clock
  })
  const grant = options.grant || services.grant || new GrantService({
    grantRepo, fileRepo, auditRepo, upload, clock, randomBytes
  })
  const suppliedAdmin = options.admin || services.admin
  const admin = suppliedAdmin || new AdminService({
    providerRepo,
    routeRepo,
    fileRepo,
    taskRepo,
    auditRepo,
    queryRepo: adminQueryRepo,
    configService: config,
    configMetaRepo,
    providerRegistry: resolvedProviderRegistry,
    sceneCatalog,
    quota,
    clock
  })
  const suppliedMaintenance = options.maintenance || services.maintenance
  const maintenance = suppliedMaintenance || (
    taskRepo && fileRepo && grantRepo && cleanupRepo && quota
      ? new MaintenanceService({
          taskRepo,
          fileRepo,
          grantRepo,
          cleanupRepo,
          quota,
          providerRepo,
          auditRepo,
          providerRegistry: resolvedProviderRegistry,
          credentialCrypto: crypto,
          clock
        })
      : undefined
  )

  return Object.freeze({
    auth,
    sceneCatalog,
    config,
    route,
    quota,
    rateLimit,
    upload,
    file,
    grant,
    admin,
    maintenance,
    repositories: Object.freeze({
      provider: providerRepo,
      configMeta: configMetaRepo,
      route: routeRepo,
      usage: usageRepo,
      file: fileRepo,
      task: taskRepo,
      grant: grantRepo,
      audit: auditRepo,
      adminQuery: adminQueryRepo,
      cleanup: cleanupRepo
    })
  })
}
