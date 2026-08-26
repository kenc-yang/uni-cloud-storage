# uni-cloud-storage 开发手册

本文面向接入插件的业务开发者，说明业务场景目录、前台 API、服务端扩展点、Admin 配置、部署和升级约定。页面选文件与 Android/H5 平台差异另见 [前台接入指南](./frontend-integration.md)。

## 1. 核心约定

`scene` 是开发者定义的稳定 API 标识，不是运营人员临时填写的文案。

推荐链路：

1. 开发者在 `uni-config-center` 注册业务场景；
2. 前台用同一组只读常量调用上传 API；
3. 运营人员在 Admin 的“上传路由”页面从场景下拉列表选择，不再记忆或手输标识；
4. 服务端按场景目录和已发布路由共同校验；
5. 业务数据库只保存插件返回的 `fileId`。

客户端不能决定存储厂商、Bucket、对象路径、公开/私有或配额。它只提交业务场景和文件信息，所有存储策略均由服务端路由决定。

## 2. 注册业务场景

### 2.1 配置位置

在承担唯一云端部署职责的主 owner 项目中创建：

```text
uni_modules/uni-config-center/
└─ uniCloud/cloudfunctions/common/uni-config-center/
   └─ uni-cloud-storage/
      └─ config.json
```

可从 Core 公共模块中的 `scene-catalog.example.json` 复制起步：

```json
{
  "strict": true,
  "scenes": [
    {
      "id": "user-avatar",
      "name": "用户头像",
      "description": "登录用户修改个人头像",
      "enabled": true
    },
    {
      "id": "registration-avatar",
      "name": "注册头像",
      "description": "注册前通过一次性 upload grant 上传头像",
      "enabled": true
    },
    {
      "id": "article-image",
      "name": "内容图片",
      "description": "文章或动态正文中的公开图片",
      "enabled": true
    },
    {
      "id": "private-document",
      "name": "私密文档",
      "description": "仅所有者或业务授权用户可访问的文档",
      "enabled": true
    }
  ]
}
```

字段规则：

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `strict` | 否 | `false` 为兼容模式；`true` 为生产推荐的严格模式 |
| `scenes` | 是 | 1～100 项，`id` 不得重复 |
| `scenes[].id` | 是 | 2～64 位；小写字母开头；仅允许小写字母、数字、点、下划线、短横线 |
| `scenes[].name` | 是 | 1～64 字符，供运营人员识别，不参与接口匹配 |
| `scenes[].description` | 否 | 最多 240 字符，说明业务用途和访问范围 |
| `scenes[].enabled` | 否 | 默认 `true`；`false` 禁止新路由选择和新上传 |

### 2.2 兼容模式和严格模式

- 没有配置文件时，插件自动提供 `default` 场景并使用兼容模式；旧项目继续允许自定义场景。
- `strict: false` 时，Admin 下拉框会显示已注册场景，同时保留“高级自定义标识”。
- `strict: true` 时，Admin 只能选择已注册且启用的场景；客户端提交未知或停用场景会返回 `ROUTE_NOT_FOUND`。
- 正式项目完成场景登记和路由迁移后应开启严格模式。它能阻止拼写错误，也能防止客户端用任意场景穿过 MIME、扩展名或全局兜底路由建立独立配额维度。

场景 `id` 发布后应视为不可变。要改名时只改 `name`；确需替换 ID，应先新增场景和对应路由，发布兼容两者的客户端，最后再停用旧场景，不能原地改 ID。

## 3. 前台场景常量

建议只在一个业务模块定义场景，页面不得散落字符串字面量：

```js
// common/storage-scenes.js
import { defineStorageScenes } from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

export const STORAGE_SCENES = defineStorageScenes({
  USER_AVATAR: 'user-avatar',
  REGISTRATION_AVATAR: 'registration-avatar',
  ARTICLE_IMAGE: 'article-image',
  PRIVATE_DOCUMENT: 'private-document'
})
```

`defineStorageScenes()` 会在开发阶段检查常量名、场景格式和重复 ID，并返回冻结对象。它不会从 Admin 动态获取场景，也不会让运营配置改变前台业务语义。

业务层再封装具体用途：

```js
import storage from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'
import { STORAGE_SCENES } from '@/common/storage-scenes.js'

export async function uploadUserAvatar(selectedFile, onProgress) {
  const controller = await storage.upload({
    source: selectedFile.source,
    scene: STORAGE_SCENES.USER_AVATAR,
    fileName: selectedFile.name,
    mimeType: selectedFile.mimeType,
    onProgress
  })
  return controller.result
}
```

这样运营人员只选择“用户头像”，开发者只引用 `STORAGE_SCENES.USER_AVATAR`，两边由配置目录连接，不需要口头约定字符串。

## 4. 客户端 API

默认导入是按当前运行平台自动装配的单例：

```js
import storage from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'
```

### 4.1 上传与任务

| API | 返回值 | 用途 |
| --- | --- | --- |
| `storage.upload(options)` | `Promise<UploadTaskController>` | 已登录用户创建并启动上传 |
| `storage.uploadAsAdmin(options)` | `Promise<UploadTaskController>` | 自定义运营后台上传，要求独立权限且不计普通用户路由配额 |
| `storage.uploadWithGrant(options)` | `Promise<UploadTaskController>` | 注册前等未登录可信流程，必须传一次性 `grantToken` |
| `storage.pause(taskId)` | `Promise<void>` | 暂停任务 |
| `storage.resume(taskId)` | `Promise<UploadTaskController>` | 恢复本地持久化任务 |
| `storage.cancel(taskId)` | `Promise<void>` | 取消任务并请求服务端清理 |
| `storage.getTask(taskId)` | `Promise<TaskDescriptor>` | 获取服务端权威任务状态 |
| `storage.listTasks(filter?)` | `Promise<LocalTaskRecord[]>` | 查询本地可恢复任务 |
| `storage.getCapabilities()` | `PlatformCapabilities` | 检查当前平台传输和恢复能力 |

`upload(options)` 主要参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `source` | 是 | Android 为本地路径、`file://` 或 `content://`；H5 必须是 `File`/`Blob` |
| `scene` | 是 | 使用 `STORAGE_SCENES` 中的固定值 |
| `fileName` | 否 | 平台不能识别文件名时补充 |
| `mimeType` | 否 | 平台不能识别 MIME 时补充；服务端仍会验证 |
| `networkPolicy` | 否 | `'any'` 或 `'wifi-only'`，默认 `'any'` |
| `idempotencyKey` | 否 | 相同用户和相同键重复调用时复用任务；不传由 SDK 生成 |
| `onProgress` | 否 | 接收百分比、已上传字节、速度、预计剩余时间等安全字段 |
| `onStatus` | 否 | 接收任务状态变化 |
| `onError` | 否 | 接收标准 `StorageClientError` |

`storage.upload()` 返回控制器，不是最终文件：

```js
const controller = await storage.upload(options)
controller.on('progress', (event) => updatePercent(event.percent))
const file = await controller.result
await businessObject.saveFileId({ fileId: file.fileId })
```

#### uni-admin 页面上传与限额

在 uni-admin 自定义页面中调用 `storage.upload()`，仍属于普通登录用户上传。服务端按当前 uni-id 用户编号、UTC 日期和 `scene` 统计路由上的每日文件数、每日容量与同时上传任务数；管理员角色不会自动免除限额。公开资源也必须保留这些上传限额，因为“公开”只改变读取方式，不代表允许无限写入。

壁纸、商品图片、CMS 素材等官方内容使用 `storage.uploadAsAdmin()`。该接口要求 `admin` 角色或精确权限 `uni-cloud-storage.content.upload`，不计入普通用户的每日文件、每日容量和活跃任务配额，但仍执行场景、路由、文件类型、单文件大小、实例健康与防滥用频控，并写入标准文件/任务记录和操作审计。插件不会为它新增菜单或页面，开发者在自己的业务后台中接入。完整示例、权限配置和部署说明见 [运营后台上传接入指南](./operations-upload.md)。

`storage.uploadWithGrant()` 不使用登录用户的路由日限额，而受一次性 grant 的允许场景、文件类型、单文件大小、文件数和有效期约束。grant 用于注册前等一次性可信流程，不应用作后台运营权限的替代品。

### 4.2 文件 API

| API | 用途 |
| --- | --- |
| `storage.getFile(fileId)` | 获取脱敏文件描述 |
| `storage.getAccessUrl(fileId, options?)` | 获取一个当前有效访问地址；私有文件返回短期签名 URL |
| `storage.getAccessUrls(fileIds, options?)` | 批量获取访问地址，单项失败不会中断整批 |
| `storage.deleteFile(fileId)` | 删除当前用户拥有的文件 |

图片样式示例：

```js
const { url } = await storage.getAccessUrl(fileId, {
  expiresIn: 300,
  imageStyle: {
    resize: { width: 800, height: 800 },
    quality: 85,
    format: 'webp'
  }
})
```

业务表只保存 `fileId`。不要保存对象 key、上传计划、签名 URL 或临时访问 URL。

### 4.3 错误处理

只根据 `error.code` 和 `error.retryable` 分支：

```js
try {
  const controller = await storage.upload(options)
  return await controller.result
} catch (error) {
  if (error.code === 'AUTH_REQUIRED') return goToLogin()
  if (error.code === 'ROUTE_NOT_FOUND') return showToast('该业务场景尚未配置上传路由')
  if (error.code === 'FILE_TYPE_NOT_ALLOWED') return showToast('不支持这种文件类型')
  if (error.code === 'FILE_TOO_LARGE') return showToast('文件超过允许大小')
  if (error.code === 'QUOTA_EXCEEDED') return showToast('今日上传额度已用完')
  if (error.code === 'PLATFORM_CAPABILITY_UNAVAILABLE') return showToast('当前运行基座不支持上传')
  return showToast(error.retryable ? '网络或存储服务异常，请重试' : '上传失败')
}
```

## 5. Admin 场景目录 API

Admin SDK 新增：

```js
const result = await adminRemote.listSceneCatalog()
```

返回：

```js
{
  strict: true,
  items: [
    {
      id: 'user-avatar',
      name: '用户头像',
      description: '登录用户修改个人头像',
      enabled: true
    }
  ]
}
```

该接口复用 `uni-cloud-storage.route.read` 权限，不增加新的角色权限点。它只返回经过校验的场景元数据，不返回凭证和路由存储位置。普通业务客户端不应调用 Admin 云对象。

运行时路由匹配顺序仍是：场景精确匹配 → MIME 匹配 → 扩展名匹配 → 全局兜底。严格模式会在进入这条匹配链之前先验证 `scene`，因此未知场景不能借兜底路由上传。

### 5.1 运营配置与高级路由

Admin 新建路由默认使用“按业务场景匹配”。运营人员只需从开发者登记的目录选择业务场景和用途模板，再确认存储实例、访问范围、允许文件与单文件上限，保存草稿并发布。

用途模板只在被选择时填入初始值，不会修改 `scene`，也不会在重新打开页面时覆盖已经人工调整的配置：

| 模板 | 默认文件 | 默认访问 | 单文件上限 | 每日文件数 | 每日总量 |
| --- | --- | --- | ---: | ---: | ---: |
| 用户头像 | JPG、JPEG、PNG、WebP | 公开 | 10 MB | 20 | 200 MB |
| 商品图片 | JPG、JPEG、PNG、WebP | 公开 | 20 MB | 200 | 4000 MB |
| 视频 | MP4、MOV、M4V、WebM | 授权访问 | 2 GB | 10 | 20 GB |
| 通用附件 | 常见文档和压缩包 | 授权访问 | 100 MB | 50 | 5000 MB |

普通新建时 `routeId` 由服务端生成；旧路由继续使用原编号。安全默认值为 32 MB 直接上传阈值、8 MB 分片、并发数 3、推荐路径模板、私有链接 5 分钟和无备用实例。

“高级设置”保留完整路由模型：

- `scene`、`mime`、`extension`、`global` 四类规则和同类优先级；
- 自定义 MIME、扩展名、全局兜底、分片参数、路径、普通用户限额和私有链接时效；备用存储实例属于日常容灾配置，与主实例一起直接展示；
- “全部文件”使用成对通配符：`allowedMimeTypes: ['*/*']` 与 `allowedExtensions: ['*']`，且只允许场景或全局路由使用；
- MIME 路由的允许 MIME 必须与匹配 MIME 重叠，扩展名路由的允许扩展名必须包含匹配扩展名；MIME、扩展名及文件范围矛盾时服务端拒绝保存；
- 历史配置不迁移且继续服务已有任务；不规范旧路由重新编辑、保存或发布前必须修正。

直接调用管理接口创建高级路由时可以显式传入 `routeId`；省略时同样由服务端生成。调用方应使用 `saveRoute()` 返回的 `routeId` 继续执行发布，不要自己推测生成值。

## 6. 服务端业务扩展 API

可信业务云对象通过公共模块使用以下 API：

| API | 用途 |
| --- | --- |
| `serverSdk.issueUploadGrant(policy, trustedContext)` | 为注册前等流程签发一次性上传授权 |
| `serverSdk.claimUploadedFile(fileId, userId, trustedContext)` | 成功注册后把未认领文件绑定到用户 |
| `serverSdk.revokeUploadGrant(grantId, trustedContext)` | 取消未使用或未完成的授权 |
| `serverSdk.registerPrivateAccessAuthorizer(fn)` | 自定义“非所有者访问私有文件”的业务鉴权 |

注册头像示例中的场景也应复用服务端常量：

```js
const STORAGE_SCENES = Object.freeze({
  REGISTRATION_AVATAR: 'registration-avatar'
})

return common.serverSdk.issueUploadGrant({
  allowedScenes: [STORAGE_SCENES.REGISTRATION_AVATAR],
  allowedMimeTypes: ['image/jpeg', 'image/png'],
  allowedExtensions: ['jpg', 'jpeg', 'png'],
  maxFileSize: 5 * 1024 * 1024,
  maxFileCount: 1,
  objectKeyPrefix: 'avatar/registration',
  expiresIn: 600
}, trustedContext)
```

`createStorageServices(options)` 的常用扩展项：

| 选项 | 用途 |
| --- | --- |
| `sceneCatalogConfig` | 测试或自定义入口显式注入场景目录；标准云对象自动从 `uni-config-center` 读取 |
| `privateAccessAuthorizer` | 直接注入私有文件跨用户鉴权函数 |
| `postUploadHooks` | 上传校验后执行审核、病毒扫描或业务加工；存在钩子时文件先进入 `processing` |
| `providerRegistry` | 测试注入；正式包只支持内置 OSS、Kodo、COS 三个经过契约验证的适配器 |
| `clock` / `randomBytes` | 单元测试注入，不应用于改变生产安全行为 |

## 7. 自定义客户端装配

普通页面使用默认 `storage`。只有测试、宿主适配或自研传输层才使用：

```js
import {
  createRuntimeStorage,
  createStorageClient
} from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

const runtimeStorage = createRuntimeStorage({
  platform: 'h5',
  transport: myTransport,
  taskStore: myTaskStore,
  remote: myRemote
})

const fullyInjected = createStorageClient({
  remote: myRemote,
  transport: myTransport,
  taskStore: myTaskStore
})
```

自定义实现必须遵守 `index.d.ts` 中的 `StorageRemote`、`PlatformTransport` 和 `TaskStore` 契约。不要通过自定义 transport 绕过 HTTPS、请求字段白名单、文件范围读取或签名过期检查。

## 8. 开发、部署和变更流程

新增场景：

1. 在 `config.json` 增加场景，先保持 `enabled: true`；
2. 在前台和可信业务云对象的场景常量中增加同一 ID；
3. 从主 owner 上传 `uni-config-center`；
4. 上传 `uni-cloud-storage-common`，并覆盖上传 `uni-cloud-storage` 与 `uni-cloud-storage-admin`；
5. 运营人员在 Admin 场景下拉框选择该场景，保存并发布路由；
6. 最后发布调用该场景的客户端代码。

仅修改 `name` 或 `description`：上传 `uni-config-center` 并重新打开 Admin 页面即可。仅修改 JS、云对象、Admin 页面或场景配置不需要重打 Android 自定义基座；只有 `utssdk`、Kotlin/Java、原生依赖或相关权限改变时才需要重新制作基座。

本地云函数调试时，主 owner 或调试用 Admin 工程都要包含同版本 `uni-config-center`、`uni-id-common` 和 Core，并安装公共模块依赖。生产部署仍只能由唯一主 owner 执行，不能从 Admin 工程部署第二套公共模块、云对象或 Schema。

## 9. 验收清单

- `config.json` 中的 ID 与前台常量逐项一致；
- 正式环境已开启 `strict: true`；
- Admin 新建场景路由时显示下拉列表而非要求运营记忆 ID；
- Admin 新建路由只允许选择已发布、已启用且健康的存储实例；
- 公开路由仍配置上传限额，但不要求运营填写私有链接有效时长；
- 场景路由已发布，目标实例已发布、启用且健康；
- 未知场景返回 `ROUTE_NOT_FOUND`，已停用场景不能创建新上传；
- 普通登录上传、grant 上传、公开访问、私有访问和配额错误均已验证；
- 业务表只保存 `fileId`，日志不包含 grant token、上传签名或私有 URL；
- Android 使用自定义基座时 `storage.getCapabilities().verified === true`。
