# uni-cloud-storage 前台接入指南

本文面向 uni-app 业务前台，说明如何选择文件、上传、显示进度、访问和删除文件，以及 Android 自定义基座、H5 跨域和常见错误的处理方式。

## 1. 当前平台边界

| 平台 | 默认传输层 | 文件 `source` | 当前状态 |
| --- | --- | --- | --- |
| App Android | UTS/Kotlin 原生传输 | 本地路径或 `content://` URI | 正式支持，Android 8.0 / API 26+ |
| H5 | Fetch + `File`/`Blob` | 浏览器 `File` 或 `Blob` 对象 | 实验性支持，需配置 Bucket CORS |
| App iOS | 不由默认入口启用 | — | 未完成生产验收 |
| 微信小程序 | 不由默认入口启用 | — | 未完成生产验收 |
| HarmonyOS、uni-app x | 无 | — | 当前不支持 |

从本版本开始，默认导出的 `storage` 会自动完成平台装配：

- H5 自动使用 Web transport 和 uni 本地任务存储；
- App Android 自动导入本插件的 UTS 模块，使用原生 transport 和 SQLite 任务存储；
- 不再要求业务代码设置 `globalThis.__uniCloudStorageTransport`；
- 不支持的平台仍会安全返回 `PLATFORM_CAPABILITY_UNAVAILABLE`。

## 2. 前台接入前提

开始写页面前，先确认以下条件：

1. 业务项目的 `uni_modules/uni-cloud-storage-core` 是当前完整版本。
2. 业务项目已关联部署 Core 云端资源的同一个 uniCloud 服务空间。
3. `uni-cloud-storage` 云对象、公共模块和数据库 Schema 已由唯一主 owner 部署。
4. 普通上传用户已经通过 uni-id 登录；注册前上传则使用服务端签发的 grant。
5. Admin 后台至少有一个已发布、已启用、运行正常的存储实例。
6. Admin 后台存在能匹配前台 `scene` 的已发布上传路由。
7. Android 使用包含当前 Core 插件 UTS/Kotlin 代码的自定义基座。
8. H5 直传时，Bucket 已允许当前网站 Origin 的跨域上传请求。

前台只提交业务场景和本地文件，不应出现厂商名称、Bucket、AccessKey、SecretKey、对象路径或上传签名。

## 3. 导入与能力检查

页面或业务模块只需导入默认实例：

```js
import storage from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'
```

不需要手动导入 `createWebTransport`、`createAppAndroidTransport` 或 Android UTS bridge。

应用启动或上传页加载时可以检查当前能力：

```js
const capabilities = storage.getCapabilities()

console.log({
  verified: capabilities.verified,
  persistentResume: capabilities.persistentResume,
  continuesWhenKilled: capabilities.continuesWhenKilled,
  supportsSeekableUri: capabilities.supportsSeekableUri
})
```

预期结果：

- Android 自定义基座：`verified: true`、`persistentResume: true`；
- H5：`verified: false`、`requiresFileReselection: true`，表示该传输实现仍处于实验性支持范围；
- Android 标准基座或不支持的平台：首次读取/上传文件时返回 `PLATFORM_CAPABILITY_UNAVAILABLE`。

`verified` 不是服务端健康状态。存储实例、路由、登录态仍由真正的上传请求检查。

## 4. 正确选择文件

### 4.1 H5：必须保留 `File`/`Blob`

Web transport 需要对文件执行 `slice()`，所以 `source` 必须是浏览器 `File` 或 `Blob`。`blob:` 预览地址、临时路径字符串和文件名都不能替代原始对象。

```js
function isBlobLike(value) {
  return Boolean(value && typeof value === 'object' &&
    typeof value.slice === 'function' && Number.isFinite(value.size))
}

function firstBlob(item) {
  return [item, item && item.file, item && item.raw].find(isBlobLike) || null
}

function chooseH5Image() {
  return new Promise((resolve, reject) => {
    uni.chooseFile({
      count: 1,
      type: 'image',
      extension: ['.png', '.jpg', '.jpeg', '.webp'],
      success(result) {
        const item = result.tempFiles && result.tempFiles[0]
        const source = firstBlob(item)
        if (!source) {
          reject({ code: 'LOCAL_FILE_MISSING' })
          return
        }
        resolve({
          source,
          name: source.name || item.name || 'upload.bin',
          size: source.size,
          mimeType: source.type || item.type || 'application/octet-stream',
          previewUrl: item.path || result.tempFilePaths[0] || ''
        })
      },
      fail: reject
    })
  })
}
```

不要只保存 `previewUrl` 后丢弃 `source`。页面刷新后浏览器文件授权通常失效，应要求用户重新选择。

### 4.2 App Android：传路径或 URI

Android UTS 层会根据本地路径、`file://` 或 `content://` URI 读取文件并计算大小、修改时间和抽样指纹。

```js
function chooseAndroidImage() {
  return new Promise((resolve, reject) => {
    uni.chooseImage({
      count: 1,
      sizeType: ['original'],
      sourceType: ['album', 'camera'],
      success(result) {
        const item = result.tempFiles && result.tempFiles[0] || {}
        const source = item.path || item.tempFilePath || result.tempFilePaths[0]
        if (!source) {
          reject({ code: 'LOCAL_FILE_MISSING' })
          return
        }
        const name = item.name || source.replace(/\\/g, '/').split('/').pop()
        resolve({
          source,
          name,
          size: Number(item.size) || 0,
          mimeType: item.type || ''
        })
      },
      fail: reject
    })
  })
}
```

相册返回的临时 URI 可能在 App 重启后失效。需要可靠跨重启续传时，应确保 URI 的持久读取权限仍然存在；否则重新选择文件。

### 4.3 一个跨 H5/Android 的选择函数

```js
export function chooseUploadImage() {
  // #ifdef H5
  return chooseH5Image()
  // #endif

  // #ifdef APP-PLUS
  return chooseAndroidImage()
  // #endif

  return Promise.reject({ code: 'PLATFORM_CAPABILITY_UNAVAILABLE' })
}
```

条件编译后只会保留当前平台的分支。

## 5. 发起上传

`storage.upload(options)` 返回的是任务控制器；真正的最终文件结果需要等待 `controller.result`。

```js
import storage from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

export async function uploadAvatar(selectedFile) {
  const controller = await storage.upload({
    source: selectedFile.source,
    scene: 'avatar',
    fileName: selectedFile.name,
    mimeType: selectedFile.mimeType,
    networkPolicy: 'any',
    idempotencyKey: `avatar-${Date.now()}`,
    onProgress(event) {
      updateProgress({
        percent: event.percent,
        uploadedBytes: event.uploadedBytes,
        totalBytes: event.totalBytes,
        speedBps: event.speedBps,
        estimatedRemainingMs: event.estimatedRemainingMs
      })
    },
    onStatus(event) {
      updateStatus(event.status)
    },
    onError(error) {
      showSafeError(error.code)
    }
  })

  const file = await controller.result
  return file
}
```

成功结果中的关键字段：

```js
{
  fileId: '...',
  scene: 'avatar',
  originalFilename: 'avatar.jpg',
  mimeType: 'image/jpeg',
  size: 123456,
  visibility: 'public',
  status: 'available'
}
```

业务表只保存 `fileId`：

```js
const uploaded = await uploadAvatar(selectedFile)
await profileObject.updateAvatar({ avatarFileId: uploaded.fileId })
```

不要保存上传计划、签名 URL、厂商对象 key 或 `accessUrl`。

## 6. 上传进度与任务控制

可以使用传入 `upload()` 的回调，也可以在控制器上订阅事件：

```js
const stopProgress = controller.on('progress', (event) => {
  percent.value = event.percent
})

controller.on('status', (event) => {
  status.value = event.status
})

controller.on('error', (error) => {
  errorCode.value = error.code
})

await controller.pause()
await controller.resume()
await controller.cancel()

stopProgress()
```

页面已经离开但保留了 `taskId` 时，也可以调用：

```js
await storage.pause(taskId)
const resumed = await storage.resume(taskId)
const file = await resumed.result
await storage.cancel(taskId)
```

`continuesWhenKilled: false` 表示 App 进程被结束后，HTTP 连接不会在后台继续。Android 会保存安全的任务和已完成分片信息，但重新启动后必须由业务显式恢复：

```js
const pending = await storage.listTasks()

for (const task of pending) {
  if (['paused', 'waiting_network', 'failed'].includes(task.status)) {
    const controller = await storage.resume(task.taskId)
    controller.result.catch((error) => showSafeError(error.code))
  }
}
```

恢复时仍会检查登录态、服务端任务、路由、原文件一致性和新上传签名，不会复用本地旧签名。

## 7. 获取访问地址

显示文件前通过 `fileId` 获取当前有效地址：

```js
const access = await storage.getAccessUrl(fileId, {
  expiresIn: 300
})

imageUrl.value = access.url
```

图片样式参数示例：

```js
const access = await storage.getAccessUrl(fileId, {
  expiresIn: 300,
  imageStyle: {
    resize: { width: 800, height: 800 },
    quality: 85,
    format: 'webp'
  }
})
```

批量获取：

```js
const result = await storage.getAccessUrls(fileIds, { expiresIn: 300 })

for (const item of result.items) {
  if (item.url) renderFile(item.fileId, item.url)
  else showFileError(item.fileId, item.errorCode)
}
```

私有文件返回短期签名地址，只在当前展示操作的内存中使用。不要写入数据库、本地持久化、日志、埋点或错误上报。

## 8. 删除文件

```js
await storage.deleteFile(fileId)
```

普通客户端只能删除当前用户拥有的文件。删除成功后同时清理业务表里的 `fileId` 引用；管理端强制删除使用独立权限，不应从客户端模拟。

## 9. 普通登录与注册前 grant

普通上传使用 `storage.upload()`，要求有效 uni-id 登录态。未登录会返回 `AUTH_REQUIRED`。

后台路由选择“公开访问”只表示上传成功后的对象允许匿名读取，不代表任何人都能创建上传任务；不要用公开路由绕过 uni-id 登录或 grant。

注册前头像等场景不能把 `upload()` 改成匿名放行。可信业务云对象应先完成验证码、风控和场景判断，再签发一次性 grant；前台使用：

```js
const controller = await storage.uploadWithGrant({
  source: selectedFile.source,
  scene: 'registration-avatar',
  fileName: selectedFile.name,
  mimeType: selectedFile.mimeType,
  grantToken: grant.token
})

const file = await controller.result
await registrationObject.claimAvatar({ fileId: file.fileId })
```

grant token 只保存在当前内存中，不记录、不放 URL、不写本地存储。当前 grant 任务不支持进程结束后的公开恢复。

这条链路需要的接口插件都已提供：前台使用 `storage.upload()` / `storage.uploadWithGrant()`；可信业务云对象通过公共模块的 `common.serverSdk.issueUploadGrant()`、`claimUploadedFile()` 和 `revokeUploadGrant()` 管理注册授权。文件字节仍由客户端依据短期上传计划直传对象存储，业务云对象只做校验、签发和认领，不接收文件流。完整服务端示例见仓库 `docs/tutorial/api-reference.md` 第 7.1 节。

注意，官方 `uni-id-pages` 自带的头像组件默认调用 `uni-id-co.getUploadFileOptions` 后走 `uniCloud.uploadFile()` / `uni.uploadFile()`，不会自动改走本插件的 `scene` 路由。要让注册头像进入本插件管理的 OSS/Kodo/COS，需在业务层替换该上传步骤，并把返回的 `fileId` 保存到自定义用户资料字段；展示时调用 `storage.getAccessUrl(fileId)`。不要把插件 `fileId` 直接塞进原组件按 uniCloud 文件地址解析的 `avatar_file.url`。

## 10. Android 自定义基座

Core 包含 UTS/Kotlin 原生代码，标准运行基座不包含它。Android 调试步骤：

1. 将完整 Core 插件放入业务项目 `uni_modules/uni-cloud-storage-core`。
2. 在 HBuilderX 打开业务项目。
3. 选择“运行 → 运行到手机或模拟器 → 制作自定义调试基座”。
4. 云端打包成功后，选择“使用自定义基座运行”。
5. 打开上传页，检查 `storage.getCapabilities().verified === true`。

以下变化后必须重新制作基座：

- `utssdk/` 下的 UTS 文件变化；
- Android Kotlin/Java 文件变化；
- UTS 插件原生依赖或权限变化；
- HBuilderX 版本变化导致基座不兼容。

只修改页面 JS、CSS、云对象或后台配置时通常不需要重新制作基座。

## 11. H5 Bucket CORS

H5 是浏览器直接向对象存储发起请求，Bucket 必须允许业务网站 Origin。至少根据实际上传计划允许：

- `PUT` 和/或 `POST`；
- 预检 `OPTIONS`；
- 上传计划中要求的请求头；
- 业务站点的精确 Origin，生产环境不要长期使用任意 `*`；
- 如界面需要读取 ETag 等响应头，应在厂商 CORS 配置中暴露对应响应头。

浏览器报 CORS、预检失败或 Fetch `NETWORK_ERROR` 时，先在开发者工具 Network 面板检查失败的是 `OPTIONS` 还是实际上传请求。Admin 的“检查配置”由服务端发起，检查通过不代表浏览器 CORS 已配置。

## 12. 后台路由与前台 `scene`

`scene` 应由开发者集中注册并作为稳定 API 常量使用，运营人员在 Admin 下拉列表选择同一场景。完整配置见 [开发手册：注册业务场景](./developer-guide.md#2-注册业务场景)。

推荐写法：

```js
import storage, { defineStorageScenes } from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

const STORAGE_SCENES = defineStorageScenes({
  USER_AVATAR: 'user-avatar'
})

storage.upload({ source, scene: STORAGE_SCENES.USER_AVATAR })
```

未配置场景目录时插件使用兼容模式并提供 `default`；正式项目完成迁移后应在 `uni-config-center` 开启 `strict: true`。后台必须存在能匹配该场景的已发布路由。检查：

- 路由已发布而不只是保存草稿；
- 目标实例已发布、启用且运行正常；
- 场景已在开发者目录中注册、启用，且常量值完全一致；
- MIME、扩展名和文件大小在路由允许范围内；
- 路由公开/私有范围与实例访问模式兼容；
- 同类规则优先级符合预期。

路由中的每日文件数、每日上传总容量和同时进行任务数填 `0` 均表示不限制；填写正整数时才启用对应配额。

后台普通配置可使用“用户头像、商品图片、视频、通用附件”用途模板，但模板只负责填充路由初始值，前台仍必须提交开发者固定注册的 `scene`。不要在前台根据模板名称动态拼接场景。若后台高级设置启用“全部文件”，服务端使用成对的 `*/*` MIME 与 `*` 扩展名通配；这不会绕过登录、场景、大小、实例状态或接口频控。

路由只决定服务端授权和存储位置，不会修复客户端平台传输层。因此 `PLATFORM_CAPABILITY_UNAVAILABLE` 发生时，调整路由无效。

## 13. 错误处理

只根据标准 `error.code` 和 `error.retryable` 决策，不向用户展示厂商原始响应：

```js
try {
  const controller = await storage.upload(options)
  return await controller.result
} catch (error) {
  switch (error.code) {
    case 'AUTH_REQUIRED':
      return goToLogin()
    case 'ROUTE_NOT_FOUND':
      return showMessage('当前业务场景尚未配置上传路由')
    case 'FILE_TYPE_NOT_ALLOWED':
      return showMessage('不支持这种文件类型')
    case 'FILE_TOO_LARGE':
      return showMessage('文件超过允许的大小')
    case 'PLATFORM_CAPABILITY_UNAVAILABLE':
      return showMessage('当前平台或运行基座没有可用上传能力')
    default:
      return showMessage(error.retryable ? '网络或存储服务异常，请重试' : '上传失败')
  }
}
```

常见错误：

| 错误码 | 常见原因 | 处理 |
| --- | --- | --- |
| `PLATFORM_CAPABILITY_UNAVAILABLE` | Android 原生桥未装入当前基座，或当前平台没有可用传输层 | Android 制作并选择包含当前插件的自定义基座；其他平台检查 capability |
| `LOCAL_FILE_MISSING` | H5 传了路径而不是 `File/Blob`；临时文件或 URI 已失效 | 按平台传正确 `source`，重新选择文件 |
| `LOCAL_FILE_CHANGED` | 恢复任务时大小、修改时间或指纹变化 | 放弃旧任务，重新选择并上传 |
| `AUTH_REQUIRED` | 未登录或 token 已过期 | 重新登录 |
| `ROUTE_NOT_FOUND` | `scene` 无已发布匹配路由 | 检查后台场景和发布状态 |
| `FILE_TYPE_NOT_ALLOWED` | MIME/扩展名不在白名单 | 调整文件或路由 |
| `FILE_TOO_LARGE` | 超过路由上限 | 压缩文件或调整路由 |
| `STORAGE_UNAVAILABLE` | 实例未启用、健康状态异常或厂商暂时不可用 | 检查实例状态和服务端日志 |
| `NETWORK_ERROR` | 网络中断、H5 CORS、上传域名不可达 | 检查 Network 面板、Bucket CORS 和设备网络 |
| `CONFIG_INVALID` | 服务端配置、协议数据或凭证密钥环异常 | 检查 Admin 配置及云函数环境变量 |

## 14. 安全边界

- 客户端不得保存或接收对象存储长期 AK/SK。
- 客户端不得自行决定 Bucket、Provider、objectKey 或公开/私有策略。
- 上传签名、grant token、私有访问 URL 不写日志、不做埋点、不持久化。
- 业务表只保存 `fileId`。
- 服务端和 Admin 的原始厂商错误不要直接展示给普通用户。
- 不要为了绕过 `PLATFORM_CAPABILITY_UNAVAILABLE` 而把长期密钥放进前端，或改为前端直接初始化厂商 SDK。

## 15. 高级自定义装配

默认导出已覆盖普通业务接入。只有测试注入或自研 transport 时才使用工厂：

```js
import {
  createRuntimeStorage
} from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

const customStorage = createRuntimeStorage({
  platform: 'h5',
  transport: myTransport,
  taskStore: myTaskStore,
  remote: myRemote
})
```

显式 `transport` 的优先级高于自动平台选择；已有的 `globalThis.__uniCloudStorageTransport` 注入也继续兼容。但业务项目通常不应依赖全局注入，因为初始化时序错误会重新产生平台能力不可用问题。
