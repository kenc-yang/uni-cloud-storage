# uni-cloud-storage — 对象存储统一接入插件

面向 uni-app + uniCloud（支付宝云/阿里云）的对象存储统一接入方案：多供应商适配、上传路由、任务追踪、配额、清理与审计。

## 组成

- `uni-cloud-storage-core`：客户端 SDK + Core 云对象 + 公共服务 + Provider 适配器 + 文件/任务/配额
- `uni-cloud-storage-admin`：uni-admin 管理页面（概览/存储实例/路由/文件/任务/清理/审计）

## 特性

- **多供应商适配**：阿里云 OSS / 七牛云 Kodo / 腾讯云 COS / 华为云 OBS，统一 contract 适配
- **安全边界**：业务表只存 `fileId`，客户端不得决定 Provider/Bucket/凭证；Admin 页面不是授权边界，服务端 uni-id 精确权限二次校验
- **上传路由**：场景 → 路由 → 存储实例自动匹配；普通用户配额与运营上传分离
- **防滥用**：频控、类型/大小限制、存储实例状态门禁
- **文件访问**：统一 `getAccessUrl`/`getAccessUrls`，私有 URL 短期有效

## 快速开始

1. 选一个关联支付宝云服务空间的 uni-app 项目作为**唯一主 owner**
2. 在主 owner 安装 `uni-cloud-storage-core`，配置 `uni-id-common` 与 `uni-config-center/uni-id`
3. 从主 owner 上传公共模块 `uni-cloud-storage-common` + 三个云函数/云对象 + `uc-storage-*` Schema
4. 配置凭证密钥环环境变量
5. 需要管理界面时，在关联同一服务空间的 uni-admin 项目安装 `uni-cloud-storage-admin`

详见各模块 README 与 `docs/`（开发手册 / 前台接入 / 运营上传 / AI 编程上下文）。

## License

MIT
