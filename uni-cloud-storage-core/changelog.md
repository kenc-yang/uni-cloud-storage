## 0.1.0

### 安装与开发文档（2026-07-29）

- Core 新增 `scripts/generate-keyring.mjs`，安装者可在本地生成一次独立的 32 字节 AES-256-GCM 密钥环；命令只输出 JSON，不把秘密写入插件或项目文件。
- AI Vibe Coding 主文档补齐前后台接口契约、自定义运行时、服务端扩展、本地依赖及密钥环排障说明。
- AI 文档增加完整权限 ID、建议角色和重新登录步骤，并要求涉及上传时主动输出路由配置单、后台输入、权限及最小验证链路。

### 路由运营化与通配语义（2026-07-28）

- `saveRoute` 支持省略 `routeId`，由服务端生成安全且不冲突的内部规则编号，并在响应中返回。
- 增加明确的全部文件协议：`allowedMimeTypes: ['*/*']` 与 `allowedExtensions: ['*']` 必须成对出现，且只允许场景或全局路由使用。
- 服务端新增 MIME 路由、后缀路由与允许文件范围的一致性校验，拒绝新建互相矛盾的配置；已发布历史任务和配置无需迁移。
- 运行时路由服务支持扩展名 `*` 通配，并保持现有场景、MIME、后缀、全局匹配顺序兼容。

### 故障转移增强

- 上传路由支持 `fallbackProviderInstanceIds`，服务端会在实例不健康、容量不足或获取上传计划阶段的厂商网络/服务异常时按顺序切换备用实例。
- 任务冻结候选实例顺序并记录故障转移次数、来源、原因；旧 multipart 会话尝试中止，完成阶段不自动迁移历史文件。

### 修复（2026-07-28 插件查缺补漏）

- 修复管理云对象字段白名单遗漏：备用实例链和发布版本确认现在会真正保存，避免后台看似配置成功但运行时仍只有主实例。
- 发布路由要求主实例及全部备用实例逐一确认当前配置版本，防止检测后凭证、Bucket 或访问范围被并发修改。
- 统一公开/私有访问兼容校验：公开路由要求公开只读 Bucket 与 `publicDomain`，私有路由拒绝公开只读实例；备用实例同样校验。
- 故障切换清理改为持久化队列，旧 multipart 或不确定的单次对象清理失败会由维护函数逐项重试，并在每项成功后落检查点。
- 收窄客户端公开任务/文件 DTO，移除 Provider、Bucket、Region、对象键、分片 ETag 和版本号等物理存储字段；业务关联统一使用 `fileId`。
- 移除没有实际落库语义的公开 `UploadOptions.metadata`，业务元数据应由业务表以 `fileId` 关联保存。

### 初始能力

- 初始提供支付宝云主 owner 部署架构，以及 `uni-cloud-storage`、`uni-cloud-storage-admin`、`uni-cloud-storage-maintenance` 和 `uni-cloud-storage-common`。
- 增加阿里云 OSS、七牛云 Kodo、腾讯云 COS 的服务端适配器与统一错误映射。
- 增加存储实例草稿/检测/发布、上传路由、配额、任务、文件记录、清理和操作审计能力。
- 增加版本化 AES-256-GCM 凭证密钥环；运行环境使用 `UCSP_STORAGE_KEYRING`，不回显 SecretKey。
- 增加七牛官方 HTTP 测试域名的仅开发显式授权；其他 HTTP 域名继续拒绝。
- 云函数配置不固定 `runtime`，不包含 `"runtime": "Nodejs18"` 要求。
- 平台声明收窄为支付宝云、uni-app Vue 3、App Vue/Android；其他平台尚未声明支持。

### 首版破坏性变化与迁移

- `0.1.0` 是首个候选发布版本，没有可承诺向后兼容的稳定旧版；此前接入开发快照的项目应按当前 README 重新同步公共模块、云对象、维护函数、Schema 和索引，不能只覆盖客户端文件。
- 业务资源改为只由一个支付宝云主 owner 部署；曾在 Admin 或其他关联项目复制云函数/Schema 的开发环境，应保留主 owner 一套资源，并停止从其他项目重复部署。
- 凭证密钥环的公开配置字段统一为 `UCSP_STORAGE_KEYRING`。开发快照中使用其他字段名或明文凭证的环境必须迁移到版本化 AES-256-GCM 密钥环，并重新保存、检查和发布存储实例。
- 业务表只保存 `fileId`；曾保存 Provider、Bucket、对象键、上传 token 或签名 URL 的集成需要迁移，客户端调用也应改为统一 API。
- Android 能力明确为 `continuesWhenKilled: false`。曾把进程结束理解为后台继续上传的业务流程必须改为重启后由用户或业务显式调用 `resume(taskId)`，并满足文件、权限、登录态、路由和服务端任务仍有效等前提。

### 修复（2026-07-27）

- 新增开发者业务场景目录：从 `uni-config-center/uni-cloud-storage/config.json` 读取场景名称、说明和启停状态；兼容模式保留旧项目行为，严格模式会在路由匹配前拒绝未知或停用场景。
- 新增前台 `defineStorageScenes()` 只读常量辅助函数，并提供覆盖客户端 API、服务端扩展、自定义装配、部署和场景迁移的开发手册。

- 修复七牛 HTTP 测试域名对刚上传的私有对象执行匿名访问校验时，响应连接被提前复位而误报 `NETWORK_ERROR`；访问策略探针现在显式使用一次性连接，并对可重试网络错误执行固定上限的短重试，稳定识别私有空间返回的 401/403。
- 修复大对象 `HEAD` 被控制面 64 KiB 响应体上限误拒绝：`HEAD` 的 `Content-Length` 仅表示目标对象大小，实际响应无正文；真实正文的逐块上限校验保持不变。
- 修复 HBuilderX 本地运行时未将同包 `uni-cloud-storage-common` 挂载为包名依赖而导致云对象 `_after` 报 `MODULE_NOT_FOUND`；三个云端入口现在仅在包名本身缺失时回退到相邻公共模块，并停止引用公共模块内部 `src` 子路径。
- 修复客户端错误归一化：uniCloud 客户端 SDK 把云端 `_after` 响应转抛为异常时，业务错误码不再被网络兜底判为可重试（此前 `FILE_TOO_LARGE`、`TASK_EXPIRED` 等永久失败会滞留 `waiting_network`，`controller.result` 永不结束且远端任务不清理）。
- 云对象 `_after` 错误响应新增 `retryable` 字段（`{errCode, errMsg, retryable}`），`STORAGE_UNAVAILABLE` 等可重试语义端到端保留；自建云对象复用公共模块 `cloudObjectAfter` 翻译器即可获得同样行为。
- 修复 `completeUpload` 并发竞态：完成时条件更新输给并发调用方不再触发空指针（表现为 SYS_ERR），以重读后的权威任务状态返回同一结果。
- 修复客户端 `cancelTask` 清理泄漏：取消流程与管理端一致，先落 `cleanup_pending` 补偿标记再执行远端 multipart 中止与配额释放；清理失败不阻塞调用方，由维护任务或再次取消接续补偿，不再遗留厂商侧 multipart 孤儿与配额虚占。

### 修复（2026-07-27 第二批：审计次级缺陷清扫）

- 修复默认 `storage` 只查找未注册全局 transport，导致普通页面直接调用必然返回 `PLATFORM_CAPABILITY_UNAVAILABLE`；默认入口现在为 H5 自动选择 Web transport，为 App Android 自动接入 UTS 桥、原生 transport 和 SQLite 任务库，同时保留显式/全局 transport 注入的高优先级。
- 新增完整前台接入指南，明确 H5 必须传 `File`/`Blob`、Android 必须使用自定义基座，并覆盖上传、进度、恢复、访问、删除、CORS、安全边界与错误排查。
- 客户端批内签名过期改为反应式自动重取上传计划（有界重试）：慢网大分片跨过签名过期点不再以错误冒给业务或滞留 `waiting_network`，兑现「签名过期由 SDK 自动刷新」的文档承诺；本地致命错误不触发重取。
- 进度事件全平台统一补齐 `percent`、`canPause/canResume/canRetry`，并在传输层未提供时按采样计算 `speedBps/estimatedRemainingMs`；按 250ms 限频（末事件必达），兑现规格 §19 与 API 文档表述。
- `pause/cancel` 离线可用：云端不可达（网络类错误）时仍停住本地传输并落地本地状态；非网络类错误保持原样抛出。
- `index.d.ts` 对齐实现：`StorageRemote.getAccessUrl/getAccessUrls` 入参补 `imageStyle`；`getTask` 移除不真实的 `| null`；`listTasks` 返回类型改为 `LocalTaskRecord[]`。
- 密钥环配置错误不再表现为 SYS_ERR：云对象入口对畸形 `UCSP_STORAGE_KEYRING` 与结构非法密钥环改为惰性失败，实际使用密钥时经 `_after` 返回结构化 `CONFIG_INVALID`。
- grant 任务在 `getUploadPlan/completeUpload` 上按 grant 维度消费限流，不再因无 userId 被整体绕过。
- 新签发 grant 跨云对象立即消费时，token hash 记录尚未对读取可见不再被误判为永久无效；仅对“记录
  不存在”按 50/150/300ms 有界重读，已用、过期、策略或可信上下文不符仍立即返回
  `UPLOAD_GRANT_INVALID`，保持一次性语义。
- 七牛 Kodo 分片 1 MiB 下限校验改按文件终分片判定（原以批为界，恢复上传时批末的中部小分片会漏检到厂商完成阶段才失败）。
- `uc-storage-upload-tasks` Schema 的 `required` 移除条件字段 `part_size`（simple 任务不写该字段）。
- Android：本地任务库单条坏记录只跳过不再废掉整个 `listTasks`；UTS 事件泵逐条转发状态翻转/错误事件且完成时补发尾部事件（原每 tick 只转发最后一条并丢弃尾批）；原生插件为长传输启用独立线程池，上传期间任务库操作不再排队；真机确认原生传输完成后 `CompletableFuture.whenComplete` 仍可能无法跨 UTS 回调，完成结果现改由原生一次性 JSON 邮箱随事件泵轮询取回（.kt/.uts 改动需再次重打自定义基座验证）。
- Admin：发布上传路由增加 danger-confirm 二次确认（输入路由标识）；存储实例列表「检测 / 发布」快捷入口在编辑页落地为流程提示。
- 适配器契约 `PROVIDER_ADAPTER_METHODS` 补必填 `mapError`，合同测试移除静默回退。
- 七牛 Kodo 完成校验不再调用缺少短超时入口的 `BucketManager.stat`；改用私有签名下载地址与
  SSRF 防护控制面客户端执行有界 `HEAD`，单次请求上限 15 秒并保留 100/300/600ms 的
  短暂一致性重试，避免 `completeUpload` 在云函数中悬挂数分钟。

### 已知限制与发布门禁

- 当前实测证据覆盖支付宝云、七牛 Kodo 私有空间、阿里云 OSS 公开读测试空间和 Android 新基座：
  基础套件 6/6、auth-grant 11/11，合计 17/17。新基座已确认轮询邮箱能够把原生完成结果交回 JS；公共模块与云对象部署后，
  真实 PNG 的端到端上传已通过，任务进入 `available`，证明七牛有界签名 `HEAD` 已关闭此前的
  `completeUpload` 悬挂；OSS 公开路由的匿名读取也已通过。这不证明其他 uniCloud 平台或其他客户端平台可用。
- Android 真机、多 GiB 文件、multipart、并发、暂停、取消、断网、锁屏、进程结束与重启恢复矩阵尚未完成。`persistentResume: true` 只描述实现能力，不能替代这些验收。
- grant/claim、公私访问与测试授权钩子的基础矩阵已通过；配置热切换、更大规模维护补偿与配额幂等仍缺少完整真实环境证据。
- 三家 Provider 的真实测试 Bucket 合同测试（含健康探针）已于 2026-07-26 通过；Admin 七区域三角色权限/脱敏/审计矩阵及正式发布签署尚未完成。全部门禁关闭前，本版本只应作为开发候选版本使用。

### 修复（2026-07-28）

- Android 原生桥未装入当前基座时统一返回 `PLATFORM_CAPABILITY_UNAVAILABLE`，不再把缺少 UTS/原生模块误报为 `NETWORK_ERROR` 或存储实例故障。
- 前台接入文档明确“公开访问”只控制上传后的读取权限，普通 `upload()` 仍要求 uni-id 登录；注册前头像使用 `uploadWithGrant()`，服务端签发、认领和撤销接口均由公共模块提供，并说明官方 `uni-id-pages` 默认头像组件不会自动改走本插件路由。
- 修复上传路由的零值限额语义：Admin 标注为“0 表示不限制”的每日文件数、每日字节数和活跃任务数现在由服务端一致按无限制处理，不再让默认新路由的首个上传误报 `QUOTA_EXCEEDED`。
- 新增无菜单的运营内容上传接口 `storage.uploadAsAdmin()`：通过 `uni-cloud-storage.content.upload` 独立权限接入开发者自定义的商品、壁纸和 CMS 页面；不计普通用户路由配额，但保留路由/文件安全校验、运营频控、标准任务记录与审计，并同步维护任务的额度结算边界。
