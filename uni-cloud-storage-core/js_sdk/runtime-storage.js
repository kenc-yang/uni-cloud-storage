import { createStorageClient } from './storage-client.js'
import { createUniCloudRemote } from './remote.js'
import { resolveDefaultTransport } from './capabilities.js'
import { selectTransport } from './transports/index.js'
import { createUniStorageTaskStore } from './task-store/uni-storage-task-store.js'
import { createAndroidTaskStore } from './task-store/android-task-store.js'

const SUPPORTED_RUNTIME_PLATFORMS = new Set([
  'h5',
  'web',
  'app-android',
  'android',
  'app-ios',
  'ios',
  'mp-weixin',
  'weixin'
])

function runtimePlatform(value) {
  return typeof value === 'string' && SUPPORTED_RUNTIME_PLATFORMS.has(value)
    ? value
    : 'unsupported'
}

function isAndroid(platform) {
  return platform === 'app-android' || platform === 'android'
}

/**
 * Assemble a storage client for a known uni-app runtime.
 *
 * The default entry calls this after uni-app conditional compilation has
 * selected the platform and, on Android, imported the UTS bridge. Keeping the
 * assembly here also gives advanced integrations a testable explicit factory.
 */
export function createRuntimeStorage({
  platform: platformInput,
  bridge,
  nativeModule,
  transport,
  taskStore,
  remote,
  clock
} = {}) {
  const platform = runtimePlatform(platformInput)
  const nativeBridge = nativeModule || bridge
  const platformTransport = selectTransport(platform, {
    bridge: nativeBridge,
    nativeModule: nativeBridge
  })
  const selectedTransport = transport || resolveDefaultTransport(platformTransport)
  const selectedTaskStore = taskStore || (isAndroid(platform)
    ? createAndroidTaskStore({ bridge: nativeBridge, nativeModule: nativeBridge })
    : createUniStorageTaskStore())

  return createStorageClient({
    remote: remote || createUniCloudRemote(),
    transport: selectedTransport,
    taskStore: selectedTaskStore,
    ...(typeof clock === 'function' ? { clock } : {})
  })
}
