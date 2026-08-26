# 运营后台上传接入指南

运营后台上传用于壁纸导入、商品图片、文章素材等“官方内容”写入。它是 `uni-cloud-storage-core` 提供的开发接口，不属于插件自带管理页面：插件不会新增上传菜单、上传表单或业务素材库，开发者应在自己的商品、壁纸、CMS 等 uni-admin 页面中调用。

## 1. 接口与安全边界

接口：

```js
storage.uploadAsAdmin(options)
```

调用者必须满足以下任一条件：

- 当前 uni-id 用户拥有 `admin` 角色；
- 当前 uni-id 用户拥有精确权限 `uni-cloud-storage.content.upload`。

该接口与普通 `storage.upload()` 共用上传路由和文件校验，但用途不同：

| 约束 | 普通用户 `upload` | 运营后台 `uploadAsAdmin` |
| --- | --- | --- |
| 登录鉴权 | 必须 | 必须 |
| 独立权限 | 不需要 | `uni-cloud-storage.content.upload` |
| 已注册且启用的场景 | 检查 | 检查 |
| 已发布路由 | 检查 | 检查 |
| 文件类型、扩展名、单文件大小 | 检查 | 检查 |
| 存储实例已发布、启用且健康 | 检查 | 检查 |
| 用户每日文件数、每日容量、活跃任务数 | 检查 | **不计入** |
| 接口防滥用频控 | 检查 | 检查，使用较高的运营频控 |
| 文件和任务记录 | 生成 | 生成 |
| 操作审计 | 普通任务记录 | 任务记录 + `admin_upload_task_create` 审计 |

“不限制上传”指不消耗普通用户的路由日配额，并不表示可以绕过文件安全规则、路由或服务端频控。客户端没有 `bypassQuota`、Bucket、objectKey、公开/私有等特权参数；这些均由服务端决定。

## 2. 权限接入

插件自身的 `menu.json` 不会注册运营上传菜单。开发者在自己的业务后台中处理权限：

1. 给业务上传页面或按钮使用权限点 `uni-cloud-storage.content.upload`；
2. 在 uni-id 的角色配置中把该权限授予“内容运营”“商品编辑”等角色；
3. `admin` 角色无需额外配置即可调用；
4. 不要把此权限授予普通 App 用户，也不要在面向公众的页面调用 `uploadAsAdmin()`。

在当前 uni-admin 中的实际操作顺序是：

1. 进入「系统管理 → 权限管理 → 新增权限」；
2. 权限 ID 填 `uni-cloud-storage.content.upload`，名称填“运营内容上传”；
3. 进入「系统管理 → 角色管理」，编辑“内容运营”“商品编辑”等角色；
4. 勾选“运营内容上传”并保存；
5. 在「用户管理」中确认用户已关联该角色；
6. 让用户退出并重新登录，以刷新 uni-id token 中的权限。

`admin` 角色不需要单独配置此权限。权限管理中创建的权限记录只是供角色选择，不会生成对象存储插件菜单；运营上传页面仍由开发者自己实现。

如果业务页面通过 `menu.json` 导入，可以把权限挂到自己的业务菜单，而不是对象存储插件菜单：

```json
{
  "menu_id": "wallpaper-create",
  "name": "新增壁纸",
  "url": "/pages/wallpaper/edit",
  "permission": ["uni-cloud-storage.content.upload"],
  "enable": true
}
```

如果宿主项目采用自定义角色编辑或初始化脚本，则把同一权限字符串写入对应角色的 permission 列表。页面可见性只是交互层控制，服务端仍会独立鉴权；隐藏按钮不能替代权限配置。

## 3. 场景与路由

运营上传仍须使用开发者登记的稳定场景标识。建议为官方内容建立明确场景，例如：

```json
{
  "strict": true,
  "scenes": [
    {
      "id": "wallpaper-official",
      "name": "官方壁纸",
      "description": "运营后台导入并上架的官方壁纸",
      "enabled": true
    },
    {
      "id": "product-image",
      "name": "商品图片",
      "description": "商品主图与详情图片",
      "enabled": true
    }
  ]
}
```

然后在对象存储后台为这些场景创建并发布路由。公开壁纸或商品图可选择公开访问；订单附件、内部素材等应选择授权访问。是否公开只影响读取方式，不影响类型、大小和上传来源校验。

## 4. 故障转移：主实例满了或异常时自动切换

除服务端生成上传计划时的容量/健康检查外，直传遇到明确的 HTTP 429 或 5xx（包括 507 存储空间不足）时，SDK 会把 `STORAGE_UNAVAILABLE` 故障提示带回云对象；云对象据此切换到下一个备用实例并重新生成上传计划。普通断网、CORS 或没有 HTTP 状态码的本地网络错误不会误切换实例，而是按原有网络重试策略处理。

一条路由可以配置一个主存储实例和最多三个备用实例。系统按配置顺序尝试：

1. 创建任务时优先使用主实例；如果主实例已停用、未通过健康检查，直接选择第一个健康备用实例。
2. 获取上传计划时，如果服务端到主实例的请求返回网络/服务不可用，或厂商错误被识别为容量不足，会清理旧 multipart 会话并切换到下一个健康备用实例。
3. 切换会写入任务的 `providerFailoverCount`、最近来源和原因，并写入 `upload_provider_failover` 审计记录。

后台配置方式：编辑上传路由，在主存储实例下方的“备用存储实例（可选）”中按优先顺序勾选最多 3 个已发布、已启用且健康的实例，然后保存草稿并发布。容灾属于普通配置，不需要展开高级设置。备用实例必须与路由访问范围兼容：公开路由要求实例具有公开访问域名且 Bucket 为公开只读，私有路由不能使用公开只读存储空间。发布时会锁定主实例和每个备用实例的当前配置版本，避免检测后配置被悄然替换。

故障转移的边界：

- 已经上传完成并进入 `completing` 的任务不会自动复制或改写存储位置，避免同一文件出现两个不确定副本。
- 已上传到旧实例的分片会尝试 abort，单次直传则会幂等删除可能存在的旧对象；旧厂商暂时不可达时，残留位置会持久化到任务清理队列，由维护任务逐项重试并在后台清理记录中展示。
- 启用故障转移后必须同步部署新版公共模块、客户端云对象、管理云对象、维护函数，以及上传任务/清理日志 Schema 和索引；只更新前端 JS 不足以启用这条链路。
- 客户端无需重新打包；路由配置发布后只影响新任务和下一次获取上传计划。
- 自动切换不代表跨厂商历史数据迁移；如需迁移旧文件，应由业务侧编写离线迁移任务并逐文件校验。

## 5. 自定义 uni-admin 页面示例

页面选到文件后调用 Core SDK：

```js
import storage, { defineStorageScenes } from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'

const STORAGE_SCENES = defineStorageScenes({
  WALLPAPER_OFFICIAL: 'wallpaper-official',
  PRODUCT_IMAGE: 'product-image'
})

export async function uploadWallpaper(selectedFile, draftId, onProgress) {
  const controller = await storage.uploadAsAdmin({
    source: selectedFile.path || selectedFile.file,
    scene: STORAGE_SCENES.WALLPAPER_OFFICIAL,
    fileName: selectedFile.name,
    mimeType: selectedFile.type,
    idempotencyKey: `wallpaper-${draftId}`,
    onProgress
  })

  return controller.result
}
```

业务保存时只记录 `fileId`：

```js
const file = await uploadWallpaper(selectedFile, form._id, (event) => {
  form.uploadPercent = event.percent
})

await wallpaperObject.save({
  id: form._id,
  title: form.title,
  imageFileId: file.fileId
})
```

商品多图应逐个或按业务限定并发上传，并保存 fileId 数组：

```js
const imageFileIds = []
for (let index = 0; index < selectedFiles.length; index += 1) {
  const controller = await storage.uploadAsAdmin({
    source: selectedFiles[index].path || selectedFiles[index].file,
    scene: STORAGE_SCENES.PRODUCT_IMAGE,
    fileName: selectedFiles[index].name,
    mimeType: selectedFiles[index].type,
    idempotencyKey: `product-${productDraftId}-${index}`
  })
  const file = await controller.result
  imageFileIds.push(file.fileId)
}
```

不要把上传地址、签名 URL、objectKey 或厂商响应保存到商品/壁纸表中。业务表只保存 `fileId`，展示时调用 `getAccessUrl()` 或批量 `getAccessUrls()`。

## 6. 参数与返回值

`uploadAsAdmin(options)` 与 `upload(options)` 使用相同的文件参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `source` | 是 | Android 为本地路径、`file://`、`content://`；H5 为 `File`/`Blob` |
| `scene` | 是 | 已登记且有已发布路由的业务场景 |
| `fileName` | 否 | 平台无法识别文件名时补充 |
| `mimeType` | 否 | 平台无法识别 MIME 时补充，服务端仍会复核 |
| `networkPolicy` | 否 | `'any'` 或 `'wifi-only'` |
| `idempotencyKey` | 否 | 推荐使用业务草稿编号组成的稳定键，避免重复创建 |
| `onProgress` | 否 | 上传进度回调 |
| `onStatus` | 否 | 状态变化回调 |
| `onError` | 否 | 标准错误回调 |

返回 `Promise<UploadTaskController>`；`controller.result` 才是最终的 `FileDescriptor`。暂停、恢复、取消与普通上传使用同一控制器。运营任务恢复和完成时会再次校验运营上传权限。

## 7. 错误处理

常见错误：

| 错误码 | 含义 |
| --- | --- |
| `AUTH_REQUIRED` | 后台登录失效或未登录 |
| `PERMISSION_DENIED` | 没有 `uni-cloud-storage.content.upload` 权限 |
| `ROUTE_NOT_FOUND` | 场景未登记、已停用或没有已发布路由 |
| `FILE_TYPE_NOT_ALLOWED` | MIME 或扩展名不在路由白名单 |
| `FILE_TOO_LARGE` | 超过路由单文件大小限制 |
| `STORAGE_UNAVAILABLE` | 实例停用、未发布或存储服务不可用 |
| `RATE_LIMITED` | 触发运营接口防滥用频控，稍后重试 |
| `NETWORK_ERROR` | 网络或存储请求异常，可按 `retryable` 决定重试 |

运营上传正常情况下不会返回普通用户的 `QUOTA_EXCEEDED` 或 `TOO_MANY_ACTIVE_TASKS`；若业务调用的是 `storage.upload()` 而不是 `storage.uploadAsAdmin()`，仍会受到普通用户配额限制。

## 8. 部署与验证

新增接口位于 Core 的 `uni-cloud-storage` 云对象中。更新插件后必须从唯一 owner 项目重新上传：

1. 公共模块 `uni-cloud-storage-common`；
2. 云对象 `uni-cloud-storage`。

Admin 插件不需要新增或合并页面，也不要新增对象存储菜单。自定义业务页面只需导入 Core SDK，并关联与 owner 相同的服务空间。

验证顺序：先用无权限账号确认返回 `PERMISSION_DENIED`，再给运营角色授权并上传一张小图；确认业务表只保存 fileId、对象存储文件记录中出现该文件、上传任务来源为 `admin`，且操作审计中出现“创建运营上传任务”。
