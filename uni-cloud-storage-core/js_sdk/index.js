import { createRuntimeStorage } from './runtime-storage.js'

// The UTS module must be imported from the uni_modules root. The conditional
// import is removed from non-App builds by the uni-app compiler.
// #ifdef APP-PLUS
import * as androidBridge from '@/uni_modules/uni-cloud-storage-core'
// #endif

export { ERROR_CODES, StorageClientError, toStorageClientError } from './errors.js'
export {
  TASK_STATES,
  UPLOAD_PLAN_FIELDS,
  UPLOAD_REQUEST_FIELDS,
  validateUploadPlan
} from './protocol.js'
export { UploadTaskController } from './task-controller.js'
export { createStorageClient, StorageClient } from './storage-client.js'
export { createUniCloudRemote, REMOTE_METHODS } from './remote.js'
export { createRuntimeStorage } from './runtime-storage.js'
export { defineStorageScenes } from './scenes.js'
export {
  TASK_STORAGE_KEY,
  createUniStorageTaskStore
} from './task-store/uni-storage-task-store.js'
export {
  MemoryTaskStore,
  sanitizeTaskRecord
} from './task-store/task-store.js'
export {
  UNAVAILABLE_CAPABILITIES,
  createUnavailableTransport,
  normalizeCapabilities
} from './capabilities.js'

let defaultRuntime = { platform: 'unsupported' }

// #ifdef H5
defaultRuntime = { platform: 'h5' }
// #endif

// This package currently declares App Android support only. Android builds
// receive the UTS bridge and native task database automatically.
// #ifdef APP-PLUS
defaultRuntime = { platform: 'app-android', bridge: androidBridge }
// #endif

export const storage = createRuntimeStorage(defaultRuntime)

export default storage
