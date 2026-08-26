# uni-cloud-storage AI Vibe Coding 上下文

> 这是给 AI 编程助手、代码生成工具和业务开发者读取的统一上下文。它把 API、权限、数据边界、平台能力、错误处理和自定义规则集中到一个文件。安装、导入插件、合并页面路由等首次接入步骤仍以独立教程为准，不要用本文替代安装教程。

## 0. 先记住这些不可违反的规则

1. **业务表只保存 `fileId`**。不要保存厂商、Bucket、Region、objectKey、上传签名、访问 URL、AccessKey、SecretKey 或 grant token。
2. **客户端只提交业务场景和文件元数据**。客户端不得决定 Provider、Bucket、对象键、可见性、路由、额度或凭证。
3. **Admin 页面不是授权边界**。所有 Core/Admin 云对象方法都必须在服务端通过 uni-id 身份和精确权限再次校验。
4. **普通用户上传和运营上传是两条语义不同的 API**：`storage.upload()` 计入普通用户路由配额；`storage.uploadAsAdmin()` 只供开发者自己的运营业务页面使用，不新增对象存储插件菜单。
5. **“不限制运营上传”只代表不计普通用户日配额**，不代表绕过场景、路由、类型、大小、存储实例状态或防滥用频控。
6. **文件访问必须通过 `getAccessUrl`/`getAccessUrls`**。不要自行拼接厂商 URL 参数；私有 URL 是短期数据。
7. **不要为修复业务问题增加 Provider 分支到页面或业务代码**。厂商差异只能放在 Core Provider adapter。
8. **Android 正式上传必须使用包含当前 UTS/Kotlin 插件的自定义基座**。标准基座缺少原生桥时应返回 `PLATFORM_CAPABILITY_UNAVAILABLE`，不是 `NETWORK_ERROR`。
9. **主 owner 只有一个**：业务云对象、公共模块、维护函数和 `uc-storage-*` Schema 只从主 owner 项目部署；Admin 项目只承载管理 UI。
10. **不要修改或伪造测试通过结论**。真实 Provider、Android 真机和正式发布门禁必须保留实际证据。

## 1. 系统边界和目录

### 1.1 三个组成部分

| 模块 | 职责 | 是否新增运营上传菜单 |
| --- | --- | --- |
| `uni-cloud-storage-core` | 客户端 SDK、Core 云对象、公共服务、Provider adapter、文件/任务/额度 | 否 |
| `uni-cloud-storage-admin` | 现有存储实例、路由、文件、任务、清理、审计管理页面 | 否，保持现有菜单 |
| 业务项目自定义后台 | 商品、壁纸、文章、CMS 等业务页面，调用 Core API | 由业务开发者决定 |

关键源码位置：

```text
packages/uni-cloud-storage-core/
  js_sdk/                         客户端 API、远程代理、运行时平台装配
  index.d.ts                      TypeScript 公共类型
  docs/                           开发和平台文档
  uniCloud/cloudfunctions/
    uni-cloud-storage/            普通、运营、grant 上传和文件 API
    uni-cloud-storage-admin/      管理 API
    uni-cloud-storage-maintenance/定时清理和补偿
    common/uni-cloud-storage-common/服务、仓储、Provider adapter
  uniCloud/database/              uc-storage-* Schema 与索引
packages/uni-cloud-storage-admin/
  menu.json                       现有七组对象存储菜单，不要增加运营上传菜单
```

### 1.2 运行架构

```text
业务前台 / 自定义业务后台
        │  storage.upload / uploadAsAdmin / uploadWithGrant
        ▼
uni-cloud-storage 云对象
        │  Auth → Scene/Route → Provider → Task/File/Quota/Audit
        ▼
OSS / Kodo / COS

uni-admin 管理页 ──> uni-cloud-storage-admin 云对象 ──> 同一套 Core 数据和配置
维护定时器 ────────> uni-cloud-storage-maintenance ──> 过期、补偿、清理
```

唯一主 owner 负责部署 Core 云资源。Admin 项目可连接云端云函数，也可为了本地断点调试携带同版本 Core，但不能从 Admin 部署第二套对象存储资源。

## 2. 场景、路由和存储策略

### 2.1 场景目录

开发者在主 owner 的 `uni-config-center/uni-cloud-storage/config.json` 登记场景；前台使用固定常量，运营人员在 Admin 路由编辑页选择名称，二者通过稳定 ID 连接。

```json
{
  "strict": true,
  "scenes": [
    {
      "id": "product-image",
      "name": "商品图片",
      "description": "商品主图和详情图片",
      "enabled": true
    },
    {
      "id": "wallpaper-official",
      "name": "官方壁纸",
      "description": "运营后台导入并上架的壁纸",
      "enabled": true
    }
  ]
}
```

约束：`id` 是稳定 API 标识，不能随意改名；`name` 和 `description` 只供运营识别；`enabled: false` 会阻止新路由和新上传；严格模式拒绝未登记场景。前台不要从 Admin 动态拉取场景后临时拼字符串。

```js
import { defineStorageScenes } from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

export const STORAGE_SCENES = defineStorageScenes({
  PRODUCT_IMAGE: 'product-image',
  WALLPAPER_OFFICIAL: 'wallpaper-official'
})
```

### 2.2 路由匹配和限制

服务端按以下顺序匹配已发布路由：精确 `scene` → MIME → 扩展名 → 全局兜底；同类规则按优先级排序。路由冻结 Provider、Bucket、Region、对象键模板、可见性、文件白名单、单文件大小、分片阈值、分片大小、最大并发和普通用户配额。

Admin 普通模式固定创建场景路由。运营人员选择开发者登记的中文业务场景和用途模板，再确认存储位置、访问范围、文件范围及大小即可。四个内置模板是“用户头像、商品图片、视频、通用附件”；模板只填初始值，不创建或修改 `scene`，也不能在编辑时重新覆盖运营人员已调整的数据。普通新建路由省略 `routeId`，服务端生成内部编号，调用方必须读取 `saveRoute()` 的返回值后再发布。

备用存储实例是日常可用性策略，与主实例一起放在普通配置区，不属于高级设置。MIME、后缀、全局兜底、优先级、全部文件、分片、路径、配额和私有链接时效属于高级设置。管理 API 仍可创建 `scene` / `mime` / `extension` / `global` 高级路由，并可显式提供合法且不冲突的 `routeId`。

文件范围不变量：

- `allowedMimeTypes: ['*/*']` 与 `allowedExtensions: ['*']` 必须成对出现，只表示“全部文件”，且仅允许 `scene` / `global` 路由使用；“其他文件”不是全部文件。
- MIME 路由的允许 MIME 必须覆盖其 `matchValue`，并且不能混选与该 MIME 无关的文件大类。
- 扩展名路由的允许扩展名必须包含其 `matchValue`，并选择可覆盖该扩展名的合理 MIME 大类做双重校验。
- 新配置出现匹配条件和允许范围矛盾时，客户端表单和服务端都应拒绝；旧配置不迁移，但再次保存或发布前必须修正。

- 新建任务只允许使用已发布、已启用且健康的存储实例。
- 公开路由要求实例具有 `publicDomain` 且 Bucket 为公开只读；私有路由不能绑定公开只读存储实例。
- 公开访问只改变读取方式，不自动取消普通用户上传配额。
- 公开路由不需要填写私有链接时效；私有路由的 `expiresIn` 受服务端上限约束（不超过 3600 秒）。
- 路由的每日文件数、每日字节数和活跃任务数为普通用户配额；值为 `0` 表示该项不限制。

### 2.3 AI 指导路由配置的固定输出

只要新增或修改的业务功能需要上传文件，AI 不能只写 `storage.upload*` 代码，也不能让使用者自己猜后台字段。AI 必须先读取或检查以下真实信息：

1. `uni-config-center/uni-cloud-storage/config.json` 中是否已有对应场景；
2. 前台 `defineStorageScenes()` 常量是否与场景 ID 一致；
3. Admin 中可选的存储实例名称、访问模式、发布/启用/健康状态；
4. 上传者是普通登录用户、内容运营人员还是注册前未登录用户；
5. 文件类型、最大大小、公开/私有访问和是否需要备用实例。

无法从代码或配置确认真实存储实例、公开/私有策略时，AI 应明确列出待确认值并询问，不能编造 Provider ID、Bucket、场景 ID 或域名。确认后，AI 的交付消息必须包含一张“路由配置单”，至少写清：

| 后台字段 | AI 必须给出的输入 |
| --- | --- |
| 业务场景 | 已登记的中文名称和稳定 ID，例如“商品图片 / `product-image`” |
| 用途模板 | 用户头像、商品图片、视频、通用附件之一；说明模板只填初始值 |
| 存储实例 | 实际实例名称；必须已发布、启用且运行正常 |
| 文件访问范围 | 公开访问或需要授权访问，并说明选择原因 |
| 备用存储实例 | 实际名称和切换顺序；没有则明确写“无” |
| 允许文件 | 文件大类、MIME/后缀；例如 JPG/JPEG/PNG/WebP |
| 最大文件大小 | 明确数值和单位 |
| 用户限制 | 每日文件数、每日总量、同时任务数；运营上传要注明不计普通用户日配额 |
| 私有链接时效 | 仅私有路由填写，默认 300 秒 |
| 高级设置 | 无特殊需求时明确“保持默认”，不要让运营人员自行猜分片和路径 |

内置模板初始值：

| 用途模板 | 文件范围 | 默认访问 | 单文件上限 | 每日文件数 | 每日总量 |
| --- | --- | --- | ---: | ---: | ---: |
| 用户头像 | JPG、JPEG、PNG、WebP | 公开 | 10 MB | 20 | 200 MB |
| 商品图片 | JPG、JPEG、PNG、WebP | 公开 | 20 MB | 200 | 4000 MB |
| 视频 | MP4、MOV、M4V、WebM | 需要授权 | 2 GB | 10 | 20 GB |
| 通用附件 | 常见文档和压缩包 | 需要授权 | 100 MB | 50 | 5000 MB |

AI 应主动给出实际点击步骤：

1. 若场景不存在，先把场景写入主 owner 的 `config.json`，同步前台常量并上传更新后的 `uni-config-center` 公共模块；
2. 使用具有 `uni-cloud-storage.route.write` 的账号登录 Admin；
3. 进入「对象存储 → 上传路由 → 新增」；
4. 按路由配置单填写普通区域；只有明确的匹配、性能、路径、配额或私有链接需求才展开高级设置；
5. 点击「保存草稿」，确认成功返回列表后再点击「发布」；
6. 发布时核对主实例和备用实例配置版本；发布后确认列表显示“已发布/已生效”；
7. 用目标账号上传一个最小测试文件，预期得到 `fileId`，并在文件记录和上传任务中确认状态。

`uploadAsAdmin()` 仍然必须存在已发布路由，且继续受场景、文件类型、大小和实例状态约束；它只是不占用普通用户的每日文件数和每日总量。若已有完全匹配的已发布路由，AI 应指导核对并复用，不能重复创建冲突路由。

### 2.4 路由故障转移

故障转移既覆盖生成上传计划时的 Provider 容量/健康异常，也覆盖直传返回的 HTTP 429、5xx/507。客户端只在明确拿到这些状态码时发送 `providerFailureCode: STORAGE_UNAVAILABLE` 提示；无状态码的断网、CORS 和本地网络异常仍走网络重试，不得据此切换云存储。

路由支持 `providerInstanceId` 主实例和按顺序排列、最多 3 个的 `fallbackProviderInstanceIds` 备用实例。发布时主/备用实例必须已发布、已启用且健康，满足公开/私有访问兼容性，并提交精确的配置版本确认。运行时先跳过状态不健康的实例；获取上传计划阶段遇到厂商网络/服务不可用或容量不足时，会清理旧实例并切换到下一个候选实例。清理失败会写入 `failover_cleanup_pending/failover_cleanup_items`，维护函数逐项重试并在每项成功后落检查点，避免重复中止已清理的 multipart。任务会冻结候选顺序并记录切换次数，不会在完成阶段自动复制历史文件。客户端 API 不增加 provider 参数；本功能没有原生代码变更，不要求重打自定义基座，但服务端公共模块、三个云端入口、Schema 与索引必须同步部署。

### 2.5 对象键和文件身份

对象键由服务端使用安全模板、场景、主体 ID、fileId、扩展名和时间生成。原始文件名不能直接成为对象键，客户端传入的 `provider`、`bucket`、`objectKey`、`visibility` 等字段会被丢弃。业务关联使用 `fileId`，不要依赖物理位置。

## 3. 客户端 API

默认入口：

```js
import storage from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'
```

### 3.1 API 总表

| API | 用途 | 鉴权/配额 |
| --- | --- | --- |
| `storage.upload(options)` | 已登录用户上传 | 需要 uni-id 登录；计入路由普通用户配额 |
| `storage.uploadAsAdmin(options)` | 自定义商品/壁纸/CMS 运营页面上传 | `admin` 角色或 `uni-cloud-storage.content.upload`；不计普通用户日配额 |
| `storage.uploadWithGrant(options)` | 注册前等未登录可信流程 | 一次性 grant；不使用登录用户配额，但受 grant 策略约束 |
| `storage.pause(taskId)` | 暂停远程和本地任务 | 任务所有者；运营任务还需运营上传权限 |
| `storage.resume(taskId)` | 重新取计划并恢复任务 | 同上；服务端以权威状态对账 |
| `storage.cancel(taskId)` | 取消并请求远端清理 | 同上；离线时本地先停止，维护任务补偿 |
| `storage.getTask(taskId)` | 获取脱敏的服务端任务状态 | 任务所有者或授权上下文 |
| `storage.listTasks(filter?)` | 列出本地可恢复任务 | 只读本地任务库 |
| `storage.getFile(fileId)` | 获取脱敏文件描述 | 文件访问策略 |
| `storage.getAccessUrl(fileId, options?)` | 获取单个访问地址 | 公开地址或私有短期签名 URL |
| `storage.getAccessUrls(fileIds, options?)` | 批量获取访问地址 | 单项失败不拖垮整批 |
| `storage.deleteFile(fileId)` | 普通用户删除自己文件 | 所有者；管理删除走 Admin 独立 API |
| `storage.getCapabilities()` | 查询当前传输能力 | 不发起上传 |

### 3.2 通用上传参数

```ts
interface UploadOptions {
  source: unknown
  scene: string
  fileName?: string
  mimeType?: string
  networkPolicy?: 'any' | 'wifi-only'
  idempotencyKey?: string
  onProgress?: (event: ProgressEvent) => void
  onStatus?: (event: StatusEvent) => void
  onError?: (error: StorageClientError) => void
}
```

上传接口不提供任意业务元数据透传。业务元数据在上传成功后以 `fileId` 为关联键写入自己的业务表。

```js
const controller = await storage.upload({
  source: selectedSource,
  scene: STORAGE_SCENES.PRODUCT_IMAGE,
  fileName: 'cover.png',
  mimeType: 'image/png',
  idempotencyKey: `product-${draftId}-cover`,
  onProgress: (event) => updatePercent(event.percent)
})

const file = await controller.result
await productObject.save({ id: draftId, imageFileId: file.fileId })
```

`uploadAsAdmin()` 使用相同参数，但不接受 `bypassQuota` 等特殊字段；权限和运营来源由服务端产生：

```js
const controller = await storage.uploadAsAdmin({
  source: selectedFile.path || selectedFile.file,
  scene: STORAGE_SCENES.WALLPAPER_OFFICIAL,
  fileName: selectedFile.name,
  mimeType: selectedFile.type,
  idempotencyKey: `wallpaper-${draftId}`
})
const file = await controller.result
await wallpaperObject.save({ id: draftId, imageFileId: file.fileId })
```

运营上传的 `creationSource` 是服务端固定的 `admin`；普通登录上传为 `authenticated`；grant 上传为 `grant`。运营任务会写 `admin_upload_task_create` 审计记录。

### 3.3 控制器和进度

`upload*()` 返回 `Promise<UploadTaskController>`，最终文件在 `controller.result` 中。进度事件包含：

```ts
{
  taskId, status,
  uploadedBytes, totalBytes, percent,
  speedBps?, estimatedRemainingMs?,
  partNumber?, completedParts?, totalParts?,
  canPause, canResume, canRetry
}
```

SDK 约 250ms 限频中间事件，末事件必达；当传输层没有速度数据时，SDK 按采样计算 `speedBps` 和 `estimatedRemainingMs`。不要用业务高频轮询替代事件。

任务状态：

```text
created → authorized → uploading ⇄ paused / waiting_network → completing → available
                                      ↘ failed（可重试）
                         cancelled / expired（终态）
```

Android 重启后不会自动发起网络请求，业务应先读取 `listTasks()`，确认原文件和登录态仍有效，再显式 `resume(taskId)`。进程被杀后不会后台继续上传（`continuesWhenKilled: false`）。

### 3.4 文件访问

```js
const { url, expiresAt } = await storage.getAccessUrl(fileId, {
  expiresIn: 300,
  imageStyle: {
    resize: { width: 800, height: 800 },
    quality: 85,
    format: 'webp'
  }
})
```

公开文件可返回稳定地址和 `expiresAt: null`；私有文件返回短期签名地址。URL 只放在当前展示/下载操作内存中，不写数据库、本地持久化、日志、审计或埋点。图片处理统一使用 `imageStyle`，不要拼接 OSS/Kodo/COS 专属参数。

### 3.5 客户端返回值契约

上传成功、文件查询和任务查询使用以下稳定 DTO。业务代码可以读取这些字段，但不得假设返回 Provider、Bucket、objectKey 或签名参数：

```ts
interface FileDescriptor {
  fileId: string
  taskId?: string
  scene: string
  originalFilename: string
  mimeType: string
  extension?: string
  size: number
  visibility: 'public' | 'private'
  status: 'pending' | 'processing' | 'available' | 'rejected' |
          'deleting' | 'deleted' | 'missing'
  accessUrl?: string
  createdAt: number
  completedAt?: number
}

interface TaskDescriptor {
  taskId: string
  fileId: string
  scene: string
  status: TaskState
  uploadMode: 'simple' | 'multipart'
  partSize?: number
  maxConcurrency: number
  totalParts: number
  confirmedPartNumbers?: number[]
  errorCode?: StorageErrorCode
  errorMessage?: string
  errorRetryable?: boolean
  retryCount: number
  expiresAt: number
  createdAt: number
  updatedAt: number
}

interface PlatformCapabilities {
  verified: boolean
  persistentResume: boolean
  continuesWhenKilled: boolean
  supportsSeekableUri: boolean
  requiresFileReselection?: boolean
}
```

`getAccessUrl()` 返回 `{ url, expiresAt }`；`getAccessUrls()` 返回
`{ items: Array<{fileId,url,expiresAt} | {fileId,errorCode}> }`，因此批量访问时要逐项判断
`errorCode`。`listTasks({ status?, scene? })` 读取本地可恢复任务，不等同于 Admin 的全局任务列表。

控制器同时支持 `controller.on('progress' | 'status' | 'error', listener)`；返回值是取消订阅函数。页面卸载时应取消监听，不要让旧页面继续更新状态。

### 3.6 H5 与 Android 选择文件

H5 上传必须把真实 `File`/`Blob` 作为 `source`，不能只传临时路径：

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
        if (!source) return reject({ code: 'LOCAL_FILE_MISSING' })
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

Android 自定义基座把本地路径、`file://` 或 `content://` URI 作为 `source`：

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
        if (!source) return reject({ code: 'LOCAL_FILE_MISSING' })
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

跨端页面使用条件编译分别调用两段选择逻辑；不要为了统一代码把 H5 的 `Blob` 转成路径，也不要把 Android 临时路径当成浏览器 `Blob`：

```js
let selected
// #ifdef H5
selected = await chooseH5Image()
// #endif
// #ifdef APP-ANDROID
selected = await chooseAndroidImage()
// #endif

const controller = await storage.upload({
  source: selected.source,
  scene: STORAGE_SCENES.PRODUCT_IMAGE,
  fileName: selected.name,
  mimeType: selected.mimeType
})
```

### 3.7 自定义客户端运行时

默认导入已经自动装配 uniCloud 远程代理、H5/Android transport 和本地任务库。只有在更换远程调用层、任务持久化或实现新平台 transport 时才使用高级工厂：

```js
import {
  createRuntimeStorage,
  createStorageClient,
  createUniCloudRemote,
  createUniStorageTaskStore
} from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

const customStorage = createRuntimeStorage({
  platform: 'h5',
  remote: createUniCloudRemote({ objectName: 'uni-cloud-storage' }),
  taskStore: createUniStorageTaskStore({ key: 'my-storage-tasks' }),
  transport: myPlatformTransport
})
```

`createStorageClient({ remote, transport, taskStore, clock? })` 用于完全依赖注入。自定义实现必须满足 `index.d.ts` 中的合同：

- `StorageRemote` 实现创建任务、取计划、完成、暂停/恢复/取消、文件与访问地址方法；
- `PlatformTransport` 实现能力声明、源文件检查、批量传输、暂停和取消；
- `TaskStore` 实现 `getTask/updateTask/deleteTask/listTasks`；
- `clock` 只用于可控时间和测试，不得用来绕过计划过期校验。

新增平台 transport 时，先让 `getCapabilities()` 如实返回能力，再补合同测试；不能把尚未验证的平台标成 `verified: true`。

## 4. 运营上传权限：uni-admin 实际配置

运营上传接口不自动创建对象存储菜单。当前 uni-admin 的实际授权顺序是：

1. 「系统管理 → 权限管理 → 新增权限」；
2. 权限 ID 填 `uni-cloud-storage.content.upload`；
3. 权限名称填 `运营内容上传`，备注可填“商品/壁纸/CMS 官方内容上传”；
4. 「系统管理 → 角色管理 → 编辑角色」；
5. 在权限多选框勾选“运营内容上传”并保存；
6. 「系统管理 → 用户管理」确认用户已关联该角色；
7. 让用户退出并重新登录，使 uni-id token 重新携带权限。

服务端 `AuthService.requirePermission()` 只接受精确权限字符串或 `admin` 角色，不接受模糊前缀。页面按钮可以用宿主提供的 `$hasPermission('uni-cloud-storage.content.upload')` 隐藏，但按钮隐藏不是安全边界；直接调用没有权限也必须返回 `PERMISSION_DENIED`。

对象存储插件现有管理权限（不包含运营上传权限）：

```text
uni-cloud-storage.dashboard.read
uni-cloud-storage.provider.read
uni-cloud-storage.provider.write
uni-cloud-storage.provider.force-disable
uni-cloud-storage.route.read
uni-cloud-storage.route.write
uni-cloud-storage.file.read
uni-cloud-storage.file.delete
uni-cloud-storage.task.read
uni-cloud-storage.task.cancel
uni-cloud-storage.cleanup.read
uni-cloud-storage.audit.read
```

权限 ID 与建议名称：

| 权限 ID | 建议权限名称 | 风险级别 |
| --- | --- | --- |
| `uni-cloud-storage.dashboard.read` | 对象存储概览查看 | 只读 |
| `uni-cloud-storage.provider.read` | 存储实例查看 | 只读 |
| `uni-cloud-storage.provider.write` | 存储实例配置 | 配置写入 |
| `uni-cloud-storage.provider.force-disable` | 强制停用存储实例 | 高危 |
| `uni-cloud-storage.route.read` | 上传路由查看 | 只读 |
| `uni-cloud-storage.route.write` | 上传路由配置 | 配置写入 |
| `uni-cloud-storage.file.read` | 文件记录查看 | 只读 |
| `uni-cloud-storage.file.delete` | 文件管理删除 | 高危 |
| `uni-cloud-storage.task.read` | 上传任务查看 | 只读 |
| `uni-cloud-storage.task.cancel` | 上传任务取消 | 高危 |
| `uni-cloud-storage.cleanup.read` | 清理记录查看 | 只读 |
| `uni-cloud-storage.audit.read` | 操作审计查看 | 只读 |
| `uni-cloud-storage.content.upload` | 运营内容上传 | 业务写入 |

AI 在功能需要权限时必须主动给出以下操作，而不是只报告权限字符串：

1. 进入「系统管理 → 权限管理」搜索精确权限 ID；不存在则点击「新增权限」，填写表中的权限 ID、建议名称和业务备注；
2. 进入「系统管理 → 角色管理 → 编辑角色」勾选权限；
3. 进入「系统管理 → 用户管理」确认用户已关联该角色；
4. 保存后要求该用户退出并重新登录；
5. 用该用户执行一次最小操作；预期成功，未授权账号预期返回 `PERMISSION_DENIED`。

建议角色：

- **存储只读人员**：全部 `.read` 权限；
- **存储配置人员**：只读权限 + `provider.write` + `route.write`；
- **存储运维管理员**：按职责额外增加 `task.cancel`、`file.delete`、`provider.force-disable`；
- **内容运营人员**：`content.upload` + 业务自身菜单权限，通常不授予对象存储配置权限。

AI 不得建议给所有运营账号直接授予 `admin` 角色，也不得因为页面按钮隐藏就省略服务端权限配置。

运营上传权限是 Core API 权限，可挂到业务自己的菜单或按钮，不要为了它修改对象存储插件 `menu.json`。

## 5. 注册前 grant 和服务端扩展

未登录注册流程不能调用 `upload()`，应由可信业务云对象在完成验证码/风控后通过公共模块签发一次性 grant：

```js
const { serverSdk } = require('uni-cloud-storage-common')

const grant = await serverSdk.issueUploadGrant({
  allowedScenes: ['registration-avatar'],
  allowedMimeTypes: ['image/jpeg', 'image/png'],
  allowedExtensions: ['jpg', 'jpeg', 'png'],
  maxFileSize: 5 * 1024 * 1024,
  maxFileCount: 1,
  objectKeyPrefix: 'registration/avatars',
  expiresIn: 10 * 60
}, { services, serviceId: 'registration-service' })
```

客户端调用 `storage.uploadWithGrant({ ...options, grantToken: grant.token })`。服务端随后只能通过已验证业务结果调用：

```js
serverSdk.claimUploadedFile(fileId, verifiedUserId, { services, serviceId })
serverSdk.revokeUploadGrant(grantId, { services, serviceId })
```

grant token 只保存在进程内存，不能写数据库、日志或本地任务库；进程结束后不能通过公开 API 恢复 grant 上传。官方 `uni-id-pages` 默认头像组件不会自动切换到本插件，需在业务层替换上传步骤并保存 `fileId`。

私有文件跨业务成员访问可在服务端注册 `serverSdk.registerPrivateAccessAuthorizer(fn)`；钩子只接收文件和已鉴权用户，返回布尔值，不应返回 URL 或物理位置。

### 5.1 在业务云对象中装配服务

签发 grant、认领文件、撤销 grant 和注册私有访问授权器都属于服务端能力。业务云对象需要使用同一主 owner 的公共模块、数据库和密钥环：

```js
const common = require('uni-cloud-storage-common')
const { createInstance } = require('uni-id-common')

function createServices(clientInfo) {
  return common.createStorageServices({
    db: uniCloud.database(),
    keyring: JSON.parse(process.env.UCSP_STORAGE_KEYRING),
    uniIdFactory: info => createInstance({ clientInfo: info || clientInfo }),
    sceneCatalogConfig: require('uni-config-center')({
      pluginId: 'uni-cloud-storage'
    }).config(),
    postUploadHooks: [
      async ({ file, task, context }) => {
        // 只触发自己的异步业务处理；不要修改插件任务状态。
      }
    ]
  })
}
```

常规自定义项只有 `db`、`keyring`、`uniIdFactory`、`privateAccessAuthorizer`、`postUploadHooks` 和 `sceneCatalogConfig`。`providerRegistry`、`clock`、`randomBytes` 主要用于 Provider 扩展或测试注入；仓储和内部 service 不属于稳定业务 API，不要从 `src/` 深层路径直接引用。

自定义云对象也要把插件错误转换成统一云对象响应，否则前端可能只收到原始异常：

```js
module.exports = {
  _before() {
    this.services = createServices(this.getClientInfo())
  },
  _after(error, result) {
    return common.cloudObjectAfter(error, result)
  }
}
```

必须从包根导入 `require('uni-cloud-storage-common')`。不要写
`require('uni-cloud-storage-common/src/contracts/errors')`；HBuilderX 本地调试和云端打包对深层子路径的解析方式可能不同。

### 5.2 grant 可信上下文与业务绑定

`trustedContext` 的调用者身份可使用 `actorId`、`userId`、`uid` 或 `serviceId`，其中至少一项必须来自服务端可信流程，不能照抄客户端提交值。注册会话还可以绑定：

```js
{
  services,
  serviceId: 'registration-service',
  registrationSessionId,
  trustedTransactionId,
  deviceFingerprintHash,
  riskLevel
}
```

若签发时提供了这些绑定字段，认领或撤销时必须带相同可信值。验证码验证成功只代表可以签发受限 grant，不代表允许客户端指定任意场景、文件类型、数量或路径。

`postUploadHooks` 适合病毒扫描、图片审核、转码队列和业务事件通知。钩子失败不能伪造上传成功，也不能把密钥、签名 URL 或物理 objectKey写入业务日志；需要强一致业务状态时，在业务表中单独维护审核/处理状态。

## 6. Admin 管理 API

Admin 管理云对象是独立于 Core 客户端 API 的操作面，不要让普通业务客户端调用。公开方法及权限：

| 方法 | 权限 |
| --- | --- |
| `getDashboard` | `uni-cloud-storage.dashboard.read` |
| `listProviderInstances` | `uni-cloud-storage.provider.read` |
| `saveProviderDraft` / `testProviderConfiguration` / `publishProvider` / `setProviderEnabled` | `uni-cloud-storage.provider.write` |
| `forceDisableProvider` | `uni-cloud-storage.provider.force-disable` |
| `listSceneCatalog` / `listRoutes` | `uni-cloud-storage.route.read` |
| `saveRoute` / `publishRoute` | `uni-cloud-storage.route.write` |
| `listFiles` | `uni-cloud-storage.file.read` |
| `deleteFileAsAdmin` | `uni-cloud-storage.file.delete` |
| `listTasks` | `uni-cloud-storage.task.read` |
| `cancelTaskAsAdmin` | `uni-cloud-storage.task.cancel` |
| `listCleanupLogs` | `uni-cloud-storage.cleanup.read` |
| `listAuditLogs` | `uni-cloud-storage.audit.read` |

Admin 页面只管理存储实例、上传路由、文件记录、上传任务、清理和审计；官方内容上传仍由开发者自己的业务页面调用 `storage.uploadAsAdmin()`。

`saveRoute` 的普通运营调用可以省略 `routeId`，响应会返回服务端生成的内部编号；高级集成可以显式传入符合 `^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$` 的编号。发布必须使用保存响应中的实际 `routeId` 和 revision。管理页面仍执行“保存草稿 → 发布”两步，不得合并成无确认的即时发布。

### 6.1 调用协议和分页

只在已登录的 uni-admin 或受信任的自定义运营页面调用管理对象：

```js
const adminStorage = uniCloud.importObject('uni-cloud-storage-admin')
const result = await adminStorage.listFiles({ page: 1, pageSize: 20 })

if (result && result.errCode) {
  throw new Error(`${result.errCode}: ${result.errMsg}`)
}
```

结构化业务错误为 `{ errCode, errMsg, retryable }`；成功时直接返回各方法 DTO，不额外包装 `data`。未知系统错误仍由 uniCloud 按系统异常处理。所有列表默认 `page: 1, pageSize: 20`，`pageSize` 被限制为 1～100，统一返回：

```ts
interface PageResult<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}
```

### 6.2 存储实例字段与工作流

支持的 Provider 代码和凭证字段：

| Provider | `provider` | `credentials` |
| --- | --- | --- |
| 阿里云 OSS | `aliyun-oss` | `{ accessKeyId, accessKeySecret }` |
| 七牛云 Kodo | `qiniu-kodo` | `{ accessKey, secretKey }` |
| 腾讯云 COS | `tencent-cos` | `{ secretId, secretKey }` |

保存草稿和检测配置接受：

```ts
interface ProviderDraftInput {
  providerId?: string
  name: string
  provider: 'aliyun-oss' | 'qiniu-kodo' | 'tencent-cos'
  bucket: string
  region: string
  endpoint?: string
  publicDomain?: string
  allowHttpTestDomain?: boolean
  bucketAccessMode: 'private' | 'public'
  refererWhitelist?: string[]
  allowEmptyReferer?: boolean
  credentials: Record<string, string>
}
```

`endpoint` 只允许 HTTPS；`allowHttpTestDomain` 只用于符合规则的七牛官方 HTTP 测试域名，不是生产 HTTP 总开关；防盗链字段只用于公开访问实例。再次编辑实例时，凭证输入为空表示保留原密文，填写后才覆盖，服务端永远不回显密钥。

安全响应只包含：`providerId/name/provider/bucket/region/endpoint/publicDomain/allowHttpTestDomain/bucketAccessMode/refererWhitelist/allowEmptyReferer/credentialHint/credentialKeyVersion/configStatus/enabled/healthStatus/healthErrorCode/healthCheckedAt/configRevision/createdBy/updatedBy/createdAt/updatedAt`。

实例方法契约：

| 方法 | 输入 | 主要输出 |
| --- | --- | --- |
| `listProviderInstances` | `{page,pageSize,configStatus?,enabled?,healthStatus?,provider?}`；`status` 兼容映射到 `configStatus` | `PageResult<SafeProvider>` |
| `saveProviderDraft` | `ProviderDraftInput` | `SafeProvider` |
| `testProviderConfiguration` | 不含 `providerId` 的完整待测配置 | `{ok,errorCode?,capabilities?}` |
| `publishProvider` | `{providerId}` | 最新 `SafeProvider` |
| `setProviderEnabled` | `{providerId,enabled}` | 最新 `SafeProvider` |
| `forceDisableProvider` | `{providerId}` | `SafeProvider` 加 `cancelledTasks/failedTasks/batches/limitReached` |

`capabilities` 只含布尔值 `upload/head/multipart/publicAccess/delete`。正确流程是“保存草稿 → 检测 → 发布 → 启用”；配置变更后必须重新检测和发布。普通停用会保护活跃任务，强制停用才会分批取消或标记关联任务，并写审计。

### 6.3 上传路由字段与发布

完整路由输入：

```ts
interface RouteInput {
  routeId?: string
  routeType: 'scene' | 'mime' | 'extension' | 'global'
  matchValue: string
  priority: number
  providerInstanceId: string
  fallbackProviderInstanceIds?: string[] // 最多 3 个，按顺序故障转移
  visibility: 'public' | 'private'
  allowedMimeTypes: string[]
  allowedExtensions: string[]
  maxFileSize: number
  simpleUploadThreshold: number
  partSize: number
  maxConcurrency: number
  pathTemplate: string
  privateUrlTTL: number
  dailyFileLimit: number
  dailyByteLimit: number
  maxActiveTasks: number
}
```

普通模式的安全默认值：32 MB 直接上传阈值、8 MB 分片、并发 3、私有链接 300 秒、无备用实例，路径模板为：

```text
{scene}/{yyyy}/{MM}/{dd}/{subjectId}/{fileId}.{ext}
```

可用占位符只有 `scene/yyyy/MM/dd/subjectId/fileId/ext`，模板必须包含 `{fileId}`。`partSize` 不小于 5 MiB；`maxConcurrency` 为 1～6；`privateUrlTTL` 为 1～3600 秒；三个配额字段必须是大于等于 0 的整数。`0` 只表示相应普通用户配额不限，不改变频控和安全校验。

路由方法契约：

| 方法 | 输入 | 主要输出 |
| --- | --- | --- |
| `listSceneCatalog` | `{}` | `{strict,items:[{id,name,description,enabled}]}` |
| `listRoutes` | `{page,pageSize,routeType?,visibility?,enabled?,providerInstanceId?}` | `PageResult<SafeRoute>` |
| `saveRoute` | `RouteInput` | 含实际 `routeId`、`configStatus`、`configRevision` 的 `SafeRoute` |
| `publishRoute` | `{routeId,confirmRevision,confirmRevisions?}` | 已发布 `SafeRoute` |

发布路由时，`confirmRevision` 必须等于主实例当前 `configRevision`。使用备用实例时，还必须提供：

```js
await adminStorage.publishRoute({
  routeId: saved.routeId,
  confirmRevision: primary.configRevision,
  confirmRevisions: {
    [primary.providerId]: primary.configRevision,
    [backup.providerId]: backup.configRevision
  }
})
```

`confirmRevisions` 必须覆盖主实例和每个备用实例，防止运营人员在实例配置变化后误发布旧确认结果。

### 6.4 文件、任务、清理与审计查询

| 方法 | 输入 |
| --- | --- |
| `listFiles` | `{page,pageSize,fileId?,userId?,providerInstanceId?,scene?,visibility?,status?,from?,to?,includePhysicalLocation?}` |
| `deleteFileAsAdmin` | `{fileId}` |
| `listTasks` | `{page,pageSize,taskId?,fileId?,userId?,providerInstanceId?,routeId?,status?,from?,to?}` |
| `cancelTaskAsAdmin` | `{taskId}` |
| `listCleanupLogs` | `{page,pageSize,cleanupType?,targetType?,result?,status?,providerInstanceId?,targetId?,from?,to?}` |
| `listAuditLogs` | `{page,pageSize,actorId?,userId?,permission?,action?,targetType?,targetId?,result?,status?,from?,to?}` |
| `getDashboard` | `{}` |

`from/to` 使用时间戳并由服务端作为查询边界。文件列表默认不返回 `bucket/objectKey`；只有显式传 `includePhysicalLocation: true`，且调用者具有 `admin` 角色或 `uni-cloud-storage.file.delete` 权限时才返回物理位置。即便拿到物理位置，业务代码仍然只能保存 `fileId`。

任务响应会返回 `confirmedPartCount`；当每个已确认分片都有可靠大小时，还返回 `uploadedBytes`。简单上传成功任务可能没有逐分片记录，管理页应结合任务状态显示完成，不能仅凭 `confirmedPartCount` 把已完成任务显示成 0%。

清理与审计响应保留技术字段用于排障，但界面默认显示中文动作、对象和结果。所有响应都必须经过脱敏；禁止为了排障把凭证、签名 URL、Authorization 或 grant token 加进 DTO。

## 7. 平台能力和文件 source

| 平台 | source | 当前声明 |
| --- | --- | --- |
| H5/Web Chrome | 浏览器 `File` 或 `Blob` | Web transport；需要 Bucket CORS |
| App Android 自定义基座 | 本地路径、`file://` 或 `content://` URI | `verified: true`，支持 SQLite 任务和断点计划恢复 |
| App Android 标准基座 | 同上 | 缺少原生桥，返回 `PLATFORM_CAPABILITY_UNAVAILABLE` |
| iOS、微信小程序、其他未声明平台 | 以运行时 transport 能力为准 | 不得按“代码能运行”推断为正式支持 |

能力检查：

```js
const capabilities = storage.getCapabilities()
if (!capabilities.verified) {
  // 仅提示能力或引导切换自定义基座，不要把它当作 Provider 配置错误
}
```

H5 的 CORS 是浏览器直传配置，Admin 的服务端连接检测通过不代表浏览器 CORS 已通过。七牛开发 HTTP 域名只能在明确开启官方测试域名开关且域名符合官方后缀时使用；生产应使用 HTTPS。

## 8. 错误码和处理策略

所有客户端错误统一为 `StorageClientError`：`{ code, message, retryable, taskId?, details? }`。业务只依赖 `code` 和 `retryable`，不依赖厂商原始消息。

| 错误码 | 含义 | 常见处理 |
| --- | --- | --- |
| `AUTH_REQUIRED` | 未登录或 token 失效 | 引导登录 |
| `UPLOAD_GRANT_INVALID` | grant 不存在、过期、已用或策略不符 | 重新走可信业务流程 |
| `PERMISSION_DENIED` | 没有操作权限或不是文件/任务所有者 | 检查角色、权限和归属 |
| `ROUTE_NOT_FOUND` | 场景未登记、停用或无匹配已发布路由 | 检查场景配置和路由发布 |
| `FILE_TYPE_NOT_ALLOWED` | MIME/扩展名不在路由白名单 | 修正白名单或文件 |
| `FILE_TOO_LARGE` | 超过单文件大小 | 压缩或调整路由限制 |
| `QUOTA_EXCEEDED` | 普通用户日配额不足 | 稍后重试或调整普通路由配额 |
| `TOO_MANY_ACTIVE_TASKS` | 普通用户活跃任务超过上限 | 等待已有任务结束 |
| `RATE_LIMITED` | 接口防滥用频控 | 按 `retryable` 和 `retryAfterMs` 重试 |
| `STORAGE_UNAVAILABLE` | Provider 未发布/停用/不健康或厂商异常 | 检查实例健康和凭证 |
| `NETWORK_ERROR` | 网络、超时或浏览器 CORS | 检查网络、CORS、域名和代理 |
| `PLATFORM_CAPABILITY_UNAVAILABLE` | 没有可用 transport/原生桥 | Android 切换自定义基座 |
| `LOCAL_FILE_MISSING` | 本地文件/临时 URI 失效 | 重新选择文件 |
| `LOCAL_FILE_CHANGED` | 断点源文件被修改 | 重新上传 |
| `TASK_EXPIRED` | 任务超过 24 小时 | 重新创建任务 |
| `UPLOAD_VERIFY_FAILED` | 厂商对象与申报大小/MIME 不一致 | 排查传输和文件源 |
| `TASK_STATE_INVALID` | 当前状态不允许操作 | 以 `getTask` 权威状态为准 |
| `CONFIG_INVALID` | 主密钥、路由、Provider 或依赖配置错误 | 先修服务端配置 |

可重试错误不能被永久错误改写为 `waiting_network`；`FILE_TOO_LARGE`、`TASK_EXPIRED`、`PERMISSION_DENIED` 等业务错误应直接失败。

## 9. 安全与 Provider 规则

- AccessKey/SecretKey 只在服务端加密存储，Admin 仅显示脱敏 hint；SecretKey 只能覆盖不能回显。
- Provider 账号只授予目标 Bucket/前缀所需的上传、multipart、查询、签名访问和删除最小权限。
- 原始 Authorization、签名 query、token、凭证、objectKey 不得进入前端展示、日志、审计和业务表。
- 公开文件应使用独立文件域/路由并限制文件类型，不能因为 public-read 而允许任意写入。
- 控制面健康检查只能访问插件刚创建的随机探针对象；不得把管理员输入的任意 URL 作为 SSRF 请求目标。
- 所有 `uc-storage-*` 集合禁止客户端 clientDB 直接读写；必须经过云对象。
- Admin 危险操作（删除、强制停用、取消任务、发布）由服务端权限和审计保护，页面二次确认只是额外交互保护。

## 10. 数据和任务不变量

主要集合：

```text
uc-storage-provider-instances  存储实例
uc-storage-upload-routes       上传路由
uc-storage-files               文件记录
uc-storage-upload-tasks        上传任务
uc-storage-upload-grants       一次性 grant
uc-storage-usage-counters      普通用户配额/频控
uc-storage-audit-logs          操作审计
uc-storage-cleanup-logs        维护清理记录
uc-storage-config-meta         配置版本和运行状态
```

任务必须保留创建时的 route/provider/候选实例/并发快照；后续配置发布不能改变旧任务的物理位置。自动故障转移只发生在获取上传计划阶段，并且必须通过任务条件更新、清理旧 multipart 会话后再切换。任务状态迁移必须通过状态机和条件更新，完成必须由 Provider HEAD/分片校验确认，不能只相信客户端“上传成功”。取消、过期、维护补偿和配额操作应具备幂等性。

运营任务 `creationSource: 'admin'` 不产生普通用户额度 reservation/commit/release；普通任务和旧任务的额度语义不能被改变。

## 11. 本地调试、云端部署和版本同步

### 11.1 本地云对象调试

HBuilderX 本地调试不会自动使用云端公共模块的 `node_modules`，也不会自动继承云端环境变量。携带 Core 做本地调试的项目中，应确认公共模块目录为：

```text
uni_modules/uni-cloud-storage-core/uniCloud/cloudfunctions/common/
  uni-cloud-storage-common/
    package.json
    index.js
    node_modules/
      ali-oss/
      qiniu/
      cos-nodejs-sdk-v5/
```

在 `uni-cloud-storage-common` 目录执行 `npm install`。若连接云端正常、本地检测七牛实例却返回：

```text
Cannot find module 'qiniu'
```

这表示当前本地公共模块没有安装 Provider npm 依赖，不是七牛凭证错误。阿里云和腾讯云对应检查 `ali-oss`、`cos-nodejs-sdk-v5`。不要通过修改 adapter 或删除 `require` 来掩盖缺包。

HBuilderX 5.08 及以上可在云函数/云对象目录右键配置本地运行环境变量。`uni-cloud-storage`、`uni-cloud-storage-admin`、`uni-cloud-storage-maintenance` 必须使用完全相同的 `UCSP_STORAGE_KEYRING`。密钥环结构示例只说明格式，真实值不能提交到仓库：

```bash
node ./uni_modules/uni-cloud-storage-core/scripts/generate-keyring.mjs
```

生成器只输出一行随机 JSON，不写文件。首次安装时生成一次并把完整输出填入三个入口；已有存储实例凭证后不得重新生成并直接覆盖，否则旧密文无法解密。

```json
{
  "currentVersion": "v1",
  "keys": {
    "v1": "这里必须是解码后恰好32字节的base64url密钥"
  }
}
```

`Storage credential configuration is invalid` / `CONFIG_INVALID` 通常表示：环境变量缺失或 JSON 格式错误、`currentVersion` 不存在、当前版本不在 `keys`、密钥不是 32 字节，或换了密钥后无法解密数据库中已有凭证。先让三个入口使用原来加密实例时的同一密钥环；不要反复覆盖实例凭证来猜测问题，也不要把密钥打印到控制台。

如果 Admin 项目为了本地断点调试复制 Core，它只是本地运行依赖；前台项目只需使用主 owner 中同版本的客户端 Core。关联项目不要各自部署一套公共模块、Schema 和云对象，否则会形成两套配置和数据。

### 11.2 云端部署顺序

从唯一主 owner 项目部署：

1. `uni-cloud-storage-common` 公共模块；
2. `uni-cloud-storage` 云对象；
3. `uni-cloud-storage-admin` 云对象；
4. `uni-cloud-storage-maintenance` 云函数；
5. 全部 `uc-storage-*` Schema 与索引。

云端三个入口也必须使用同一 `UCSP_STORAGE_KEYRING`。出现 `Cannot find module 'uni-cloud-storage-common/src/...'` 时，说明调用方引用了公共模块内部路径或混用了旧版本；同步同版本 Core 并改为包根导入。官方入口只在包名本身缺失时回退相邻 common，不会回退内部 `src` 路径。

运营上传接口更新后，至少重新部署 Core 公共模块和 `uni-cloud-storage` 云对象；Admin 菜单、页面路由和 Admin UI 不需要新增内容。客户端 SDK、云对象和 common 必须保持同一版本。

### 11.3 修改类型与最小部署范围

| 修改内容 | 必须同步/部署 |
| --- | --- |
| 客户端 JS API、H5 transport | Core 客户端目录；重新运行前端 |
| Android UTS/Kotlin 原生桥 | Core 客户端目录；重新制作并选择自定义基座 |
| 普通/运营/grant 上传服务 | common + `uni-cloud-storage` |
| 存储实例、路由、文件/任务管理 API | common + `uni-cloud-storage-admin` |
| 清理、补偿、故障转移维护逻辑 | common + `uni-cloud-storage-maintenance` |
| Schema 或索引 | 对应数据库 Schema/索引；按变更说明确认数据兼容性 |
| Admin 页面和文案 | Admin 插件；不要求重打 Android 基座 |

发布前确保源码、`dist/uni-cloud-storage-core`、`dist/uni-cloud-storage-admin` 和 ZIP 来自同一次构建。不要手工只替换 dist 内单个文件；这会让版本、文档、依赖和校验清单失配。

## 12. AI 修改代码时的推荐流程

1. 先确认需求属于普通上传、运营上传、grant、访问、删除、Admin 管理还是 Provider adapter；不要把运营上传塞进 Admin 菜单。
2. 先查 `index.d.ts`、`js_sdk/remote.js`、`uni-cloud-storage/index.obj.js` 和对应 service，再修改 UI。
3. 新增服务端输入时使用白名单 `pick`/规范化函数；绝不接受客户端物理存储字段或 `bypassQuota`。
4. 涉及任务状态、配额或维护补偿时，同时检查正常路径、取消、过期、失败恢复、并发和幂等路径。
5. 涉及权限时，增加 exact permission 检查、无权限测试、token 刷新说明和 UI 非安全边界说明。
6. 涉及 Provider 时，只改 adapter 合同和对应合同测试，不在业务页面写 Provider 分支。
7. 更新文档中的 API、类型、错误码、部署要求和限制；不要只更新示例而遗漏 `index.d.ts`。
8. 至少运行 `npm run test:unit`、`npm run release:verify`；修改发布包后同步测试宿主和 `dist`，再检查新接口的云对象方法列表。

## 13. 当前验证状态

当前仓库最近一次自动验证（2026-07-29）：

- 单元测试：370/370 通过；
- Core/Admin 发布包校验通过；
- 运营上传接口覆盖权限、无普通用户额度、审计、任务来源、客户端远程方法和云对象契约测试；
- Android 自定义基座、Provider 真实 Bucket、Admin 全角色正式验收仍以独立测试记录为准，不能仅凭单元测试宣称生产完成。

当 AI 需要进一步了解安装、页面路由合并或真实 HBuilderX 操作时，读取独立安装教程；当需要写业务代码、扩展 API 或排查权限/额度问题时，以本文为首要上下文。

## 14. AI 交付时必须主动汇报的内容

代码完成后，AI 不应只说“已完成”或只给文档链接。必须主动向项目负责人汇报：

1. 改了哪些接口、服务、类型、页面或 Schema；
2. 实际操作链路：后台从哪个菜单进入、创建什么权限、给哪个角色勾选、用户是否需要重新登录；
3. 是否需要重新部署公共模块、云对象、维护函数、Schema、客户端或自定义基座；
4. 如何做最小验证，以及预期看到的结果和错误码；
5. 哪些行为保持不变、哪些配额/权限/平台边界仍然存在；
6. 自动化测试、发布校验和真实环境验证分别通过了什么，尚未验证什么。
7. 只要功能涉及上传，必须附上实际“路由配置单”：业务场景 ID、用途模板、主/备用实例、访问范围、文件范围、大小、限额、链接时效、保存/发布步骤；同时列出需要创建和分配的精确权限。不得只让负责人“去后台配置路由”。

AI 的交付应明确区分三类输入：已经从代码确认的值、需要负责人从现有实例中选择的值、必须由负责人提供的外部信息。对后两类给出具体查看位置或问题，不得编造填充值。

以本接口为例，交付消息必须直接告诉使用者：进入「系统管理 → 权限管理」创建
`uni-cloud-storage.content.upload`，到「角色管理」勾选该权限，到「用户管理」确认角色，
然后让账号重新登录；主 owner 重新部署 Core common 和 `uni-cloud-storage` 云对象；最后在自定义
业务后台调用 `storage.uploadAsAdmin()` 上传一张小图并检查 fileId、文件记录、任务来源和审计记录。
