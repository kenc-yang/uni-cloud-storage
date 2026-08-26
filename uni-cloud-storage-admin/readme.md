# uniCloud 对象存储管理插件

`uni-cloud-storage-admin` 为 `uni-cloud-storage-core` 提供 uni-admin 管理界面。首版包含概览、存储实例、上传路由、文件记录、上传任务、清理记录和操作审计七组页面。

业务场景由开发者在 `uni-config-center/uni-cloud-storage/config.json` 中注册。上传路由页面会读取该目录并让运营人员从下拉列表选择，生产环境无需记忆或手写前台 `scene`。配置格式、严格模式和迁移方法见 Core 的 [开发手册](../uni-cloud-storage-core/docs/developer-guide.md)。

## 使用前提

- 当前版本为 `0.1.0`。业务云对象、公共模块和数据库 Schema 只由关联支付宝云服务空间的主 owner 项目中的 `uni-cloud-storage-core` 部署。
- Admin 项目必须关联同一个 uniCloud 服务空间；本模块不包含、也不会复制第二套业务云函数或 Schema。
- 在 uni-admin 的“菜单管理”中添加 `menu.json` 提供的待添加菜单，并给角色分配相应的 `uni-cloud-storage.*` 权限。

主 owner 需要先完成以下云端资源：

- 安装并上传公共模块 `uni-cloud-storage-common`；
- 上传云对象 `uni-cloud-storage`、`uni-cloud-storage-admin`；
- 上传云函数 `uni-cloud-storage-maintenance`；
- 上传 `uc-storage-*` 数据库 Schema 与索引；
- 在三个云函数/云对象中配置同一个 `UCSP_STORAGE_KEYRING` 环境变量。

这里只列环境变量字段名，真实值不得写入 Admin 项目、页面、日志或发布包。云函数配置不固定 `runtime`，无需添加 `"runtime": "Nodejs18"`。

## 安装页面路由

`menu.json` 只负责让 uni-admin 在开发模式中发现“待添加菜单”，页面仍必须注册到宿主的 `pages.json`。

使用 HBuilderX 3.5.0+ 从插件包导入时，插件根目录的 `pages_init.json` 会弹出“合并页面路由”窗口。确认合并即可一次注册下面全部 11 个页面，不需要逐条手写；合并后可在宿主 `pages.json` 中搜索 `uni-cloud-storage-admin/pages/overview/index` 和 `uni-cloud-storage-admin/pages/audit/list` 确认首尾路由均已存在。`pages_init.json` 只参与导入，导入后不保留在宿主模块目录属于正常行为。

合并后必须继续让 uni-admin 原有首页（通常为 `pages/index/index`）保持在顶层 `pages` 数组第一项。uni-app 会把第一项作为应用入口；对象存储的 11 个路由应追加在原首页之后，不能把概览路由插到第一项，否则登录后会先展示对象存储概览。

如果使用低于 3.5.0 的 HBuilderX，或直接复制模块目录而没有经过 HBuilderX 导入流程，则将下面整个 `pages` 数组一次性合并到 uni-admin 宿主 `pages.json` 的顶层 `pages` 数组。保留宿主已有页面，不要用此片段覆盖整个文件，也不要改变原第一项首页的位置。

```jsonc
{
  "pages": [
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/overview/index",
      "style": { "navigationBarTitleText": "对象存储概览" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/providers/list",
      "style": { "navigationBarTitleText": "存储实例" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/providers/edit",
      "style": { "navigationBarTitleText": "编辑存储实例" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/routes/list",
      "style": { "navigationBarTitleText": "上传路由" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/routes/edit",
      "style": { "navigationBarTitleText": "编辑上传路由" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/files/list",
      "style": { "navigationBarTitleText": "文件记录" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/files/detail",
      "style": { "navigationBarTitleText": "文件详情" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/tasks/list",
      "style": { "navigationBarTitleText": "上传任务" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/tasks/detail",
      "style": { "navigationBarTitleText": "任务详情" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/cleanup/list",
      "style": { "navigationBarTitleText": "清理记录" }
    },
    {
      "path": "uni_modules/uni-cloud-storage-admin/pages/audit/list",
      "style": { "navigationBarTitleText": "操作审计" }
    }
  ]
}
```

其中 7 个列表/概览页对应菜单入口，`providers/edit`、`routes/edit`、`files/detail` 和 `tasks/detail` 是页面内导航所需路由，也必须一并注册。

## 运行模式

运行 uni-admin 后，可在 HBuilderX 前端控制台右上角选择以下任一模式：

- **连接云端云函数（推荐的集成验证方式）**：调用主 owner 已部署到同一服务空间的 `uni-cloud-storage-admin` 云对象。独立 Admin 项目无需安装 Core。
- **连接本地云函数**：用于断点调试。Admin 项目需另外包含同版本 `uni-cloud-storage-core`、`uni-id-common`/`uni-config-center`，并在 Core 的 `uni-cloud-storage-common` 目录安装其 `package.json` 依赖。本地运行不会上传资源，但仍禁止从 Admin 项目部署第二套 Core 云对象、公共模块或 Schema。

本地进程不会自动继承云端控制台环境变量。Core 的 `uni-cloud-storage`、`uni-cloud-storage-admin` 和 `uni-cloud-storage-maintenance` 必须分别配置与云端相同的 `UCSP_STORAGE_KEYRING` 本地值；HBuilderX 5.08+ 可在云函数目录右键选择“配置云函数环境变量”。`.env` 含敏感密钥环，只能用于本地运行且必须加入忽略规则，不能提交、发布或记录到日志。

`.hbuilderx/launch.json` 中 `launchtype: "remote"` 表示云端，`launchtype: "local"` 表示本地，两者均受支持。新版 Core 在本地运行器没有挂载包名依赖时，会安全回退到同包内的 `uni-cloud-storage-common`；如果仍出现 `Cannot find module 'uni-cloud-storage-common/...'`，请更新 Core 并检查公共模块目录的 `node_modules`。

若五项存储探针通过后返回 `CONFIG_INVALID: Storage credential configuration is invalid`，表示 Provider 连接正常，但本地主密钥环缺失或无效，导致新凭证无法加密保存；按上一段配置本地环境变量后重启本地运行。

## 存储实例配置

存储实例按“保存草稿 → 检查配置 → 发布实例”操作。AccessKey/SecretKey 只提交给管理云对象，SecretKey 不会回显。

使用七牛云官方 HTTP 测试域名时，必须在编辑页显式开启“允许七牛官方 HTTP 测试域名（仅开发）”。该开关只允许七牛 Kodo 的官方测试域名用于开发验证，不会放行自定义 HTTP 域名、相似后缀、带路径的地址或其他 Provider；生产配置应使用 HTTPS 自定义域名。

## 上传路由配置

普通运营配置不要求理解底层路由模型：选择开发者登记的业务场景和用途模板，再确认存储实例、访问范围、允许文件与最大文件大小，保存草稿并发布即可。用途模板只填入初始值，不会创建或修改场景，也不会在再次编辑时覆盖人工修改。

新建普通路由的内部编号由服务端生成；旧规则继续保留原编号。默认使用推荐路径、32 MB 直接上传阈值、8 MB 分片、并发数 3、私有链接 5 分钟且不配置备用实例。

备用存储实例与主实例一起直接展示，可按顺序选择最多 3 个，它属于日常容灾配置。“高级设置”集中提供 MIME/后缀/全局兜底、优先级、全部文件、分片、路径、用户限额、私有链接时效和技术版本。全部文件使用成对的 `*/*` 与 `*` 通配，仅允许场景或全局路由使用；它与“其他文件”含义不同。高级配置产生矛盾时服务端会拒绝保存。已发布旧路由不会被迁移，若旧配置不规范，编辑页会要求修正后才能重新发布。

路由配置始终保持“保存草稿 → 发布”两步。保存或发布成功后返回路由列表；发布只影响新任务，已有任务继续使用创建时冻结的配置快照。

## 安全边界

- 页面只通过 `uni-cloud-storage-admin` 云对象读写数据，不使用 clientDB 直连业务集合。
- 管理代理只暴露核心插件已发布的管理方法，并在首次调用时延迟执行 `uniCloud.importObject()`。
- SecretKey 永不回显；AccessKey 仅可显示服务端返回的 `credentialHint`。
- URL 查询参数及 Authorization、token、signature、credential 等敏感 header 在显示前会被移除。
- 前端不记录原始云对象响应；危险操作仍需页面二次确认并由服务端执行权限校验和审计。

## 兼容性

页面使用 Vue Options API 和 uni-ui 公共组件。当前 `package.json` 只声明支付宝云、uni-app Vue 3 和 Web Chrome；腾讯云 uniCloud、阿里云 uniCloud、Vue 2、Safari 以及其他未列平台均标记为不支持。这里的平台声明只描述当前发布范围，不应根据 Options API 语法或浏览器相似性推断为已兼容。

管理插件只承载 UI，云端对象存储业务资源仍以 Core 包声明的支付宝云主 owner 为唯一部署入口。当前已完成关联同一服务空间的 Admin 页面基本操作验证，但七组管理区域在三类角色下的完整权限、危险操作二次确认、凭证脱敏和审计闭环尚未形成正式发布证据；这些门禁关闭前，不应把页面存在等同于管理端已完成生产验收。
