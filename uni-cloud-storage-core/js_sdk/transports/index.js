import { createWebTransport } from './web.js'
import { createAppAndroidTransport } from './app-android.js'
import { createAppIosTransport } from './app-ios.js'
import { createMpWeixinTransport } from './mp-weixin.js'
import { createUnsupportedTransport } from './unsupported.js'

export {
  createWebTransport,
  createAppAndroidTransport,
  createAppIosTransport,
  createMpWeixinTransport,
  createUnsupportedTransport
}

export function selectTransport(platform, options = {}) {
  switch (platform) {
    case 'web':
    case 'h5':
      return createWebTransport(options.web || options)
    case 'app-android':
    case 'android':
      return createAppAndroidTransport(options.android || options)
    case 'app-ios':
    case 'ios':
      return createAppIosTransport(options.ios || options)
    case 'mp-weixin':
    case 'weixin':
      return createMpWeixinTransport(options.weixin || options)
    default:
      return createUnsupportedTransport(platform)
  }
}
