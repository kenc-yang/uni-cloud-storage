# uniCloud 对象存储核心插件

`uni-cloud-storage-core` 提供统一的对象存储配置、上传路由、上传任务、文件记录、配额、清理与审计能力。当前版本为 `0.1.0`，云端部署目标是支付宝云；服务端已包含阿里云 OSS、七牛云 Kodo 和腾讯云 COS 适配器。

开发接入入口：

- [开发手册：场景目录、全部 API 与自定义扩展](./docs/developer-guide.md)
- [前台接入指南：选文件、上传、进度、访问与平台差异](./docs/frontend-integration.md)
- [运营后台上传：无插件菜单的商品、壁纸与 CMS 自定义接入](./docs/operations-upload.md)
- [AI Vibe Coding 统一上下文：API、权限、安全、平台与扩展规则](./docs/ai-vibe-coding.md)

## 架构与所有权

- 选择一个关联支付宝云服务空间的 uni-app 项目作为唯一主 owner。
- 只有主 owner 部署本插件的公共模块、三个云函数/云对象和数据库 Schema。
- uni-admin 项目只安装 `uni-cloud-storage-admin` 管理页面，并关联同一服务空间；不要从 Admin 项目再部署一套对象存储业务资源。
- 测试项目名称不属于插件契约；使用者只需选择自己的一个业务项目承担唯一 owner 部署职责。

## 安装与云端部署

1. 在主 owner 中安装 `uni-cloud-storage-core`，并确保项目已经配置 `uni-id-common` 与 `uni-config-center/uni-id`。
2. 在 `uniCloud/cloudfunctions/common/uni-cloud-storage-common` 安装公共模块依赖。依赖版本由该目录的 `package.json` 锁定，不要只在仓库根目录安装后假定云端会自动携带。
3. 从主 owner 上传公共模块 `uni-cloud-storage-common`。
4. 从主 owner 上传以下资源：
   - 云对象 `uni-cloud-storage`
   - 云对象 `uni-cloud-storage-admin`
   - 云函数 `uni-cloud-storage-maintenance`
   - `uniCloud/database` 下所有 `uc-storage-*` Schema 与索引
5. 为三个云函数/云对象配置相同的凭证密钥环环境变量，然后重新上传或更新云端配置。
6. 若需要管理界面，再在关联同一服务空间的 uni-admin 项目中安装 `uni-cloud-storage-admin`，按其 README 注册页面、菜单和权限。

插件的云函数配置没有固定 `runtime` 字段，也不要求添加 `"runtime": "Nodejs18"`。请保留包内现有的超时、内存、并发和定时触发器配置。公共模块及本地开发依赖的 Node.js 版本要求以各自 `package.json` 的 `engines` 为准，这与云函数配置是否固定运行时是两件事。

## 本地云函数调试

三个云端入口支持 HBuilderX 本地运行。入口优先按公共模块包名加载 `uni-cloud-storage-common`；如果本地运行器没有为同一个 Core 模块内部的公共模块建立包名映射，则回退到相邻的 `common/uni-cloud-storage-common`。生产部署仍使用公共模块依赖，不受该回退影响。

本地调试前确认：

- Core 源码、`uni-id-common` 和 `uni-config-center` 均存在于当前项目；
- `uniCloud/cloudfunctions/common/uni-cloud-storage-common` 已安装其 `package.json` 声明的依赖；
- `uni-cloud-storage`、`uni-cloud-storage-admin` 和 `uni-cloud-storage-maintenance` 三个目录都已配置同一份 `UCSP_STORAGE_KEYRING` 本地环境变量；本地值不会从云端控制台自动同步；
- Admin 工程若仅为本地断点调试而包含 Core，不要从该工程上传云对象、公共模块或 Schema。

## 环境变量

下列内容只列字段名。真实值不得写入插件源码、数据库、客户端代码、日志或发布包。

云函数/云对象运行环境：

```dotenv
UCSP_STORAGE_KEYRING=
```

Core 插件不会提供所有项目共用的默认密钥。首次安装时，在业务项目根目录运行：

```bash
node ./uni_modules/uni-cloud-storage-core/scripts/generate-keyring.mjs
```

命令只向终端输出一行新的密钥环 JSON，不写文件。把完整输出作为 `UCSP_STORAGE_KEYRING` 的值，分别配置到三个入口；首次保存厂商凭证后不要重新生成并覆盖现有值。

`UCSP_STORAGE_KEYRING` 是版本化 AES-256-GCM 密钥环 JSON，必须在 `uni-cloud-storage`、`uni-cloud-storage-admin` 和 `uni-cloud-storage-maintenance` 中保持一致。不要使用 `UNI_` 前缀；该前缀由 uniCloud 保留。缺少或无效时服务会拒绝处理存储配置。

若使用本仓库的测试宿主同步脚本，根 `.env` 还会使用以下字段生成主 owner 的 uni-id 配置：

```dotenv
UCSP_UNI_ID_PASSWORD_SECRET=
UCSP_UNI_ID_TOKEN_SECRET=
```

这些字段是仓库开发脚本约定，不应由客户端读取，也不要在文档中填写真实值。

## 配置存储实例

存储实例采用“保存草稿 → 检查配置 → 发布实例”的流程。凭证只在服务端加密保存，管理端不会回显 SecretKey。

七牛云官方测试域名可能是 HTTP。只有同时满足以下条件时才允许使用：

- Provider 为七牛云 Kodo；
- 域名属于七牛官方测试域名范围；
- 管理端显式开启“允许七牛官方 HTTP 测试域名（仅开发）”。

该开关只用于开发验证，不应作为生产环境放宽 HTTPS 的方式。自定义 HTTP 域名、伪造相似后缀、带路径的域名或其他 Provider 均不会因此获准。

## 已声明平台

下表与本包 `package.json` 的 `uni_modules.platforms` 保持一致；未列为支持的平台不应根据源码中存在占位 transport 推断为可用。

| 范围 | 当前声明 |
| --- | --- |
| uniCloud | 支付宝云 |
| uni-app 框架 | Vue 3 |
| App | Vue、Android |
| 未声明支持 | 阿里云 uniCloud、腾讯云 uniCloud、Vue 2、Web、iOS、HarmonyOS、微信小程序、uni-app x |

这里的“支付宝云”是 uniCloud 运行平台；阿里云 OSS、七牛云 Kodo、腾讯云 COS 是插件连接的对象存储 Provider，两者不是同一维度。

## Android 传输与恢复边界

Android 原生桥报告的能力包含 `persistentResume: true` 和 `continuesWhenKilled: false`。其中 `continuesWhenKilled: false` 是硬边界：App 进程被系统结束、被用户强制停止或崩溃后，当前 HTTP 连接会终止，插件不会作为后台服务继续上传，也不承诺进程常驻。

普通登录上传可以把安全的任务与分片状态保存在本地，但“持久化任务”不等于“杀进程后自动续传”。重启后只有同时满足下列前提，业务才能重新调用 `resume(taskId)`：

- 原文件或 `content://` URI 仍可读取，持久化访问授权没有丢失；
- 文件大小、修改时间和内容指纹仍与创建任务时一致；
- 用户登录态仍有效，已发布路由和存储实例仍可用；
- 客户端能重新向服务端取得上传计划和短期签名，不能复用旧签名；
- 服务端任务尚未完成、取消或过期。

grant token 只保存在进程内存中，grant 上传在进程结束后不能通过当前公开 API 恢复。相册临时 URI 也可能在重启后失效。详细调用方式和限制见仓库的 `docs/setup/api-usage.md`。

## 前台接入

普通业务页直接导入默认实例，H5 与 App Android 的传输层由入口自动装配：

```js
import storage from '@/uni_modules/uni-cloud-storage-core/js_sdk/index.js'
```

H5 的 `source` 必须是浏览器 `File`/`Blob`；Android 的 `source` 是本地路径或 `content://` URI。Android 仍必须使用包含本插件 UTS/Kotlin 代码的自定义基座。完整选择文件、上传、进度、断点恢复、访问、删除、H5 CORS 与排错说明见 [前台接入指南](./docs/frontend-integration.md)。

当前仅完成 Android 模拟器上的七牛 Kodo 私有空间小文件 simple 链路验证（上传、获取访问和删除）。Android 真机、多 GiB 文件、multipart、暂停、断网、进程结束与重启恢复，以及 OSS/COS 的真实 Bucket 生命周期尚未形成发布证据；这些项目完成前，本版本不得据此宣称已通过正式生产发布验收。

## 安全注意事项

- 客户端只调用 `uni-cloud-storage` 云对象，不持有对象存储长期凭证。
- 管理写操作通过 `uni-cloud-storage-admin` 云对象执行 uni-id 权限校验；配置发布、启停、删除、取消等敏感操作记录安全审计信息。
- 私有空间访问、上传授权和删除操作必须使用服务端签发或执行的能力；不要在客户端拼接长期有效的签名 URL。
- 发布前确认数据库中没有明文 AccessKey/SecretKey，日志和错误响应中没有 Authorization、token 或签名查询参数。
