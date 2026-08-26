const providerRegistry = require('./src/providers/provider-registry')
const errors = require('./src/contracts/errors')

function createAliyunOssAdapter(...args) {
  return require('./src/providers/aliyun-oss-adapter').createAliyunOssAdapter(...args)
}

function createQiniuKodoAdapter(...args) {
  return require('./src/providers/qiniu-kodo-adapter').createQiniuKodoAdapter(...args)
}

function createTencentCosAdapter(...args) {
  return require('./src/providers/tencent-cos-adapter').createTencentCosAdapter(...args)
}

module.exports = {
  createStorageServices: require('./src/create-storage-services'),
  createProviderRegistry: providerRegistry.createProviderRegistry,
  createDefaultRegistry: providerRegistry.createDefaultRegistry,
  createAliyunOssAdapter,
  createQiniuKodoAdapter,
  createTencentCosAdapter,
  providerAdapter: require('./src/providers/provider-adapter'),
  providerErrorMapper: require('./src/providers/error-mapper'),
  createHttpControlClient: require('./src/providers/http-control-client').createHttpControlClient,
  StorageError: errors.StorageError,
  ERROR_CODES: errors.ERROR_CODES,
  cloudObjectAfter: errors.cloudObjectAfter,
  serverSdk: require('./src/server-sdk'),
  SceneCatalogService: require('./src/services/scene-catalog-service').SceneCatalogService,
  MaintenanceService: require('./src/services/maintenance-service').MaintenanceService
}
